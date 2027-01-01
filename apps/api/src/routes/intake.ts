import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { Types } from 'mongoose';
import { intakeSubmissionSchema, musicianTokenSchema } from '@score-assign/shared';
import { resolvePublicTenant, tenantContext } from '../middleware/context.js';
import { asyncRoute, forbidden, notFound, unauthorized } from '../middleware/errors.js';
import { assertCapacity } from '../middleware/entitlements.js';
import { emailProvider, registrationUpdateEmail } from '../services/email.js';
import { resolveGroupIds } from '../services/groups.js';
import { alignGroupPreferences } from '../services/preferences.js';
import { validateAndNormalize } from '../services/intakeNormalizer.js';
import { createOpaqueToken, hashToken } from '../services/tokens.js';
import type { IntakeResponseDoc, TenantModels } from '../models/tenant.js';

/** Public endpoint: unauthenticated and internet-facing, so tightly limited. */
const submitLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20 });
const confirmLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 });

const CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;

/** Copies a submission's answers onto the musician it belongs to. */
async function applyToMusician(
  db: TenantModels,
  musicianId: Types.ObjectId,
  response: Pick<IntakeResponseDoc, '_id' | 'formId' | 'normalized'>,
) {
  const normalized = response.normalized;
  const form = await db.IntakeForm.findById(response.formId, { fields: 1 }).lean();
  const enabledRoles = form
    ? new Set<string>(form.fields.filter((f) => f.enabled !== false && f.role).map((f) => f.role!))
    : null;
  const hasRole = (role: string): boolean => !enabledRoles || enabledRoles.has(role);
  // A pending update can wait a day, so drop groups deleted in the meantime.
  const groupIds = normalized.groupIds
    ? await resolveGroupIds(db, normalized.groupIds.map(String))
    : undefined;
  const groupPreferences = groupIds
    ? alignGroupPreferences(groupIds, normalized.groupPreferences ?? [], normalized.instruments)
    : undefined;
  return db.Musician.findOneAndUpdate(
    { _id: musicianId },
    {
      $set: {
        name: normalized.name,
        ...(hasRole('phone') ? { phone: normalized.phone } : {}),
        instruments: normalized.instruments,
        ...(hasRole('doubling')
          ? {
              willingToDouble: normalized.willingToDouble,
              doublingSplit: normalized.doublingSplit ?? [],
            }
          : {}),
        ...(hasRole('experience') ? { experienceLevel: normalized.experienceLevel } : {}),
        ...(hasRole('difficulty') ? { difficultyPreference: normalized.difficultyPreference } : {}),
        ...(hasRole('notes') ? { notes: normalized.notes } : {}),
        ...(hasRole('printed_part') ? { needsPrintedPart: normalized.needsPrintedPart } : {}),
        active: true,
        ...(groupIds ? { groupIds, groupPreferences } : {}),
      },
      $addToSet: { sourceResponseIds: response._id },
    },
    { new: true },
  );
}

export const publicIntakeRouter = Router();

publicIntakeRouter.use(resolvePublicTenant);

/** Form definition plus the tenant's instrument list, for rendering. */
publicIntakeRouter.get(
  '/forms/:slug',
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    const form = await db.IntakeForm.findOne({ slug: req.params.slug?.toLowerCase() }).lean();
    if (!form) throw notFound('Form not found');
    if (form.status !== 'open') throw forbidden('This form is not currently accepting responses');

    const now = new Date();
    if (form.opensAt && form.opensAt > now) throw forbidden('This form is not open yet');
    if (form.closesAt && form.closesAt < now) throw forbidden('This form has closed');

    const [instruments, groups] = await Promise.all([
      db.Instrument.find({ active: true }).sort({ order: 1 }).lean(),
      db.Group.find({}).collation({ locale: 'en' }).sort({ name: 1 }).lean(),
    ]);
    res.json({
      tenant: { name: tenant.name, slug: tenant.slug },
      form: {
        id: String(form._id),
        title: form.title,
        slug: form.slug,
        description: form.description,
        fields: form.fields
          .filter((f) => f.enabled !== false)
          .sort((a, b) => a.order - b.order)
          .map((f) => ({ ...f, enabled: true })),
      },
      instruments: instruments.map((i) => ({ id: String(i._id), name: i.name })),
      groups: groups.map((g) => ({ id: String(g._id), name: g.name })),
    });
  }),
);

publicIntakeRouter.post(
  '/forms/:slug/responses',
  submitLimiter,
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    const body = intakeSubmissionSchema.parse(req.body);
    // A filled honeypot means a bot; accept silently so it learns nothing.
    if (body.honeypot) {
      res.status(202).json({ ok: true });
      return;
    }

    const form = await db.IntakeForm.findOne({ slug: req.params.slug?.toLowerCase() });
    if (!form) throw notFound('Form not found');
    if (form.status !== 'open') throw forbidden('This form is not currently accepting responses');

    const [instruments, groups] = await Promise.all([
      db.Instrument.find({ active: true }).lean(),
      db.Group.find({}, { _id: 1, name: 1 }).lean(),
    ]);
    const validated = validateAndNormalize(form, body.answers, instruments, groups);
    const groupIds = validated.groupIds?.map((id) => new Types.ObjectId(id));
    const normalized = {
      ...validated,
      ...(validated.groupPreferences
        ? {
            groupPreferences: validated.groupPreferences.map((p) => ({
              groupId: new Types.ObjectId(p.groupId),
              instruments: p.instruments,
            })),
          }
        : {}),
    };

    const existingMusician = await db.Musician.findOne({ email: normalized.email });
    if (!existingMusician) {
      await assertCapacity(tenant, db, 'musicians');
    }

    const message =
      form.confirmationMessage ?? 'Thanks for registering. Your parts will be emailed to you.';

    // Anyone can submit this form, so answers for an email that is already
    // registered only take effect once its owner confirms from their inbox.
    // The reply is identical either way, so it does not reveal who is registered.
    if (existingMusician) {
      const { token, hash } = createOpaqueToken();
      await db.IntakeResponse.create({
        formId: form._id,
        submittedAt: new Date(),
        ip: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
        answers: body.answers,
        normalized: { ...normalized, groupIds },
        musicianId: existingMusician._id,
        status: 'pending',
        confirmTokenHash: hash,
        confirmExpiresAt: new Date(Date.now() + CONFIRM_TTL_MS),
      });
      await emailProvider().send(
        registrationUpdateEmail({
          to: existingMusician.email,
          musicianName: existingMusician.name,
          tenantName: tenant.name,
          tenantSlug: tenant.slug,
          token,
        }),
      );
      res.status(201).json({ ok: true, message });
      return;
    }

    // The raw submission is preserved as its own immutable document; the
    // musician record is the deduplicated projection the engine consumes.
    const response = await db.IntakeResponse.create({
      formId: form._id,
      submittedAt: new Date(),
      ip: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
      answers: body.answers,
      normalized: { ...normalized, groupIds },
      status: 'new',
    });

    const musician = await db.Musician.create({
      name: normalized.name,
      email: normalized.email,
      phone: normalized.phone,
      instruments: normalized.instruments,
      willingToDouble: normalized.willingToDouble,
      doublingSplit: normalized.doublingSplit ?? [],
      experienceLevel: normalized.experienceLevel,
      difficultyPreference: normalized.difficultyPreference,
      notes: normalized.notes,
      needsPrintedPart: normalized.needsPrintedPart,
      groupIds: groupIds ?? [],
      groupPreferences: normalized.groupPreferences ?? [],
      sourceResponseIds: [response._id],
    });

    response.musicianId = musician._id;
    response.status = 'linked';
    await response.save();

    res.status(201).json({
      ok: true,
      message,
    });
  }),
);

/** Applies a pending update once the musician opens the link we emailed them. */
publicIntakeRouter.post(
  '/registration/confirm',
  confirmLimiter,
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const { token } = musicianTokenSchema.parse(req.body);
    const confirmTokenHash = hashToken(token);
    // Claiming the token atomically makes the link single-use.
    const response = await db.IntakeResponse.findOneAndUpdate(
      { confirmTokenHash, status: 'pending', confirmExpiresAt: { $gt: new Date() } },
      { $set: { status: 'linked', confirmTokenHash: null, confirmExpiresAt: null } },
    );
    if (!response?.musicianId) throw unauthorized('That confirmation link is no longer valid');

    let musician;
    try {
      musician = await applyToMusician(db, response.musicianId, response);
    } catch (err) {
      // Hand the link back so the musician can retry it.
      await db.IntakeResponse.updateOne(
        { _id: response._id },
        {
          $set: {
            status: 'pending',
            confirmTokenHash,
            confirmExpiresAt: response.confirmExpiresAt,
          },
        },
      );
      throw err;
    }
    if (!musician) throw notFound('That musician is no longer registered');
    res.json({ ok: true, name: musician.name });
  }),
);
