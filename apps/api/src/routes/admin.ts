import { Router, type Request } from 'express';
import { Types } from 'mongoose';
import {
  adminPlanPatchSchema,
  adminTenantPatchSchema,
  discountCodeInputSchema,
  discountCodePatchSchema,
  planKeySchema,
  planKeys,
} from '@score-assign/shared';
import { getBaseConnection } from '../db/connection.js';
import { platformModels } from '../models/platform.js';
import { requireAuth, requirePlatformAdmin } from '../middleware/context.js';
import { asyncRoute, badRequest, notFound } from '../middleware/errors.js';
import { recordAudit } from '../services/audit.js';

/**
 * Platform-staff surface for plans, tenants, discount codes and the
 * verification queue for codes that require proof (student ID, teaching post,
 * 501c3 letter).
 */
export const adminRouter = Router();
adminRouter.use(requireAuth, requirePlatformAdmin);

adminRouter.get(
  '/plans',
  asyncRoute(async (_req: Request, res) => {
    const { Plan } = platformModels(getBaseConnection());
    const plans = await Plan.find({}).lean();
    const order = new Map<string, number>(planKeys.map((k, i) => [k, i]));
    plans.sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99));
    res.json(
      plans.map((p) => ({
        key: p.key,
        name: p.name,
        priceCents: p.priceCents,
        interval: p.interval,
        limits: p.limits,
        active: p.active,
      })),
    );
  }),
);

adminRouter.patch(
  '/plans/:key',
  asyncRoute(async (req: Request, res) => {
    const parsedKey = planKeySchema.safeParse(req.params.key);
    if (!parsedKey.success) throw notFound('Plan not found');
    const input = adminPlanPatchSchema.parse(req.body);
    const { Plan } = platformModels(getBaseConnection());
    const updated = await Plan.findOneAndUpdate(
      { key: parsedKey.data },
      { $set: input },
      { new: true },
    ).lean();
    if (!updated) throw notFound('Plan not found');

    await recordAudit({
      tenantId: null,
      actorUserId: new Types.ObjectId(req.auth!.sub),
      action: 'admin.plan_updated',
      targetType: 'plan',
      targetId: updated.key,
      meta: { changes: input },
      ip: req.ip ?? null,
    });

    res.json({
      key: updated.key,
      name: updated.name,
      priceCents: updated.priceCents,
      interval: updated.interval,
      limits: updated.limits,
      active: updated.active,
    });
  }),
);

adminRouter.get(
  '/discount-codes',
  asyncRoute(async (_req: Request, res) => {
    const { DiscountCode } = platformModels(getBaseConnection());
    const codes = await DiscountCode.find({}).sort({ createdAt: -1 }).lean();
    res.json(
      codes.map((c) => ({
        id: String(c._id),
        code: c.code,
        label: c.label,
        category: c.category,
        type: c.type,
        value: c.value,
        appliesToPlanKeys: c.appliesToPlanKeys,
        maxRedemptions: c.maxRedemptions,
        redemptionCount: c.redemptionCount,
        requiresVerification: c.requiresVerification,
        validFrom: c.validFrom,
        validUntil: c.validUntil,
        active: c.active,
      })),
    );
  }),
);

adminRouter.post(
  '/discount-codes',
  asyncRoute(async (req: Request, res) => {
    const input = discountCodeInputSchema.parse(req.body);
    const { DiscountCode } = platformModels(getBaseConnection());
    const created = await DiscountCode.create({ ...input, redemptionCount: 0 });
    res.status(201).json({ id: String(created._id), code: created.code });
  }),
);

adminRouter.patch(
  '/discount-codes/:id',
  asyncRoute(async (req: Request, res) => {
    if (!req.params.id || !Types.ObjectId.isValid(req.params.id)) throw notFound('Discount code not found');
    const input = discountCodePatchSchema.parse(req.body);
    const { DiscountCode } = platformModels(getBaseConnection());
    const updated = await DiscountCode.findByIdAndUpdate(
      req.params.id,
      { $set: input },
      { new: true },
    );
    if (!updated) throw notFound('Discount code not found');
    res.json({ id: String(updated._id), code: updated.code, active: updated.active });
  }),
);

adminRouter.get(
  '/tenants',
  asyncRoute(async (_req: Request, res) => {
    const { Tenant } = platformModels(getBaseConnection());
    const tenants = await Tenant.find({}).sort({ createdAt: -1 }).limit(500).lean();
    res.json(
      tenants.map((t) => ({
        id: String(t._id),
        slug: t.slug,
        name: t.name,
        status: t.status,
        plan: t.plan,
        trialEndsAt: t.trialEndsAt,
        currentPeriodEnd: t.currentPeriodEnd,
        pendingVerification: t.pendingVerification,
      })),
    );
  }),
);

adminRouter.get(
  '/tenants/:id',
  asyncRoute(async (req: Request, res) => {
    if (!req.params.id || !Types.ObjectId.isValid(req.params.id)) throw notFound('Tenant not found');
    const { Tenant, DiscountCode, Subscription, Redemption } = platformModels(getBaseConnection());
    const tenant = await Tenant.findById(req.params.id).lean();
    if (!tenant) throw notFound('Tenant not found');

    const [subscriptions, redemptions] = await Promise.all([
      Subscription.find({ tenantId: tenant._id }).sort({ createdAt: -1 }).lean(),
      Redemption.find({ tenantId: tenant._id }).sort({ createdAt: -1 }).lean(),
    ]);

    const codeIds = new Set<string>();
    if (tenant.discountCodeId) codeIds.add(String(tenant.discountCodeId));
    for (const r of redemptions) codeIds.add(String(r.discountCodeId));

    const codeDocs =
      codeIds.size > 0
        ? await DiscountCode.find({ _id: { $in: [...codeIds].map((id) => new Types.ObjectId(id)) } }).lean()
        : [];
    const codeMap = new Map(codeDocs.map((c) => [String(c._id), c]));
    const tenantCode = tenant.discountCodeId ? codeMap.get(String(tenant.discountCodeId)) ?? null : null;

    res.json({
      id: String(tenant._id),
      slug: tenant.slug,
      name: tenant.name,
      contactEmail: tenant.contactEmail,
      status: tenant.status,
      plan: tenant.plan,
      limits: tenant.limits,
      trialEndsAt: tenant.trialEndsAt,
      currentPeriodEnd: tenant.currentPeriodEnd,
      discountCodeId: tenant.discountCodeId ? String(tenant.discountCodeId) : null,
      discountCode: tenantCode
        ? { id: String(tenantCode._id), code: tenantCode.code, label: tenantCode.label }
        : null,
      pendingVerification: tenant.pendingVerification,
      verificationNotes: tenant.verificationNotes ?? null,
      subscriptions: subscriptions.map((s) => ({
        id: String(s._id),
        planKey: s.planKey,
        provider: s.provider,
        status: s.status,
        listPriceCents: s.listPriceCents,
        discountCents: s.discountCents,
        amountCents: s.amountCents,
        currentPeriodStart: s.currentPeriodStart,
        currentPeriodEnd: s.currentPeriodEnd,
        createdAt: s.createdAt,
      })),
      redemptions: redemptions.map((r) => {
        const doc = codeMap.get(String(r.discountCodeId));
        return {
          id: String(r._id),
          discountCodeId: String(r.discountCodeId),
          code: doc?.code ?? null,
          label: doc?.label ?? null,
          createdAt: r.createdAt,
        };
      }),
    });
  }),
);

adminRouter.patch(
  '/tenants/:id',
  asyncRoute(async (req: Request, res) => {
    if (!req.params.id || !Types.ObjectId.isValid(req.params.id)) throw notFound('Tenant not found');
    const input = adminTenantPatchSchema.parse(req.body);
    if (input.status === 'suspended' && req.params.id === req.auth!.tenantId) {
      throw badRequest('Cannot suspend the workspace you are currently signed into');
    }
    const { Tenant } = platformModels(getBaseConnection());
    const updated = await Tenant.findByIdAndUpdate(
      req.params.id,
      { $set: input },
      { new: true },
    ).lean();
    if (!updated) throw notFound('Tenant not found');

    await recordAudit({
      tenantId: updated._id,
      actorUserId: new Types.ObjectId(req.auth!.sub),
      action: 'admin.tenant_updated',
      targetType: 'tenant',
      targetId: String(updated._id),
      meta: { changes: input },
      ip: req.ip ?? null,
    });

    res.json({
      id: String(updated._id),
      slug: updated.slug,
      name: updated.name,
      contactEmail: updated.contactEmail,
      status: updated.status,
      plan: updated.plan,
      limits: updated.limits,
      trialEndsAt: updated.trialEndsAt,
      currentPeriodEnd: updated.currentPeriodEnd,
      discountCodeId: updated.discountCodeId ? String(updated.discountCodeId) : null,
      pendingVerification: updated.pendingVerification,
      verificationNotes: updated.verificationNotes ?? null,
    });
  }),
);

/** Clears the verification hold once eligibility evidence has been reviewed. */
adminRouter.post(
  '/tenants/:id/verify-discount',
  asyncRoute(async (req: Request, res) => {
    if (!req.params.id || !Types.ObjectId.isValid(req.params.id)) throw notFound('Tenant not found');
    const { Tenant } = platformModels(getBaseConnection());
    const tenant = await Tenant.findByIdAndUpdate(
      req.params.id,
      { $set: { pendingVerification: false } },
      { new: true },
    );
    if (!tenant) throw notFound('Tenant not found');
    res.json({ id: String(tenant._id), pendingVerification: tenant.pendingVerification });
  }),
);
