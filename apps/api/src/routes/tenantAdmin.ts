import { Router, type Request } from 'express';
import { Types } from 'mongoose';
import { inviteSchema, updateMemberRoleSchema } from '@score-assign/shared';
import { getBaseConnection } from '../db/connection.js';
import { platformModels, type TenantDoc } from '../models/platform.js';
import type { TenantModels } from '../models/tenant.js';
import { requireAnyRole, requireAuth, tenantContext } from '../middleware/context.js';
import { asyncRoute, forbidden, notFound, paymentRequired } from '../middleware/errors.js';
import { effectiveLimits } from '../middleware/entitlements.js';
import { createOpaqueToken } from '../services/tokens.js';
import { emailProvider } from '../services/email.js';
import { recordAudit } from '../services/audit.js';
import { config } from '../config.js';

/**
 * Counts seats used by members and pending invites who are also registered as
 * musicians in the tenant. Staff-only accounts (who aren't musicians) do not
 * consume seats.
 */
export async function countMusicianSeats(
  tenant: TenantDoc,
  db: TenantModels,
): Promise<{ seatsUsed: number; pendingSeats: number; musicianEmails: Set<string> }> {
  const { PlatformUser, Invite } = platformModels(getBaseConnection());
  const now = new Date();
  const [users, invites, musicians] = await Promise.all([
    PlatformUser.find({ 'memberships.tenantId': tenant._id }, { email: 1 }).lean(),
    Invite.find({ tenantId: tenant._id, acceptedAt: null, expiresAt: { $gt: now } }, { email: 1 }).lean(),
    db.Musician.find({}, { email: 1 }).lean(),
  ]);

  const musicianEmails = new Set(musicians.map((m) => m.email.toLowerCase()));
  const seatsUsed = users.filter((u) => musicianEmails.has(u.email.toLowerCase())).length;
  const pendingSeats = invites.filter((i) => musicianEmails.has(i.email.toLowerCase())).length;
  return { seatsUsed, pendingSeats, musicianEmails };
}

export async function listTenantMembers(tenant: TenantDoc, db: TenantModels) {
  const { PlatformUser, Invite } = platformModels(getBaseConnection());
  const now = new Date();
  const [users, invites, musicians] = await Promise.all([
    PlatformUser.find({ 'memberships.tenantId': tenant._id }).lean(),
    Invite.find({ tenantId: tenant._id, acceptedAt: null, expiresAt: { $gt: now } })
      .sort({ createdAt: -1 })
      .lean(),
    db.Musician.find({}, { email: 1 }).lean(),
  ]);
  const musicianEmails = new Set(musicians.map((m) => m.email.toLowerCase()));
  const seatsUsed = users.filter((u) => musicianEmails.has(u.email.toLowerCase())).length;
  const pendingSeats = invites.filter((i) => musicianEmails.has(i.email.toLowerCase())).length;

  return {
    members: users.map((u) => ({
      id: String(u._id),
      name: u.name,
      email: u.email,
      role: u.memberships.find((m) => String(m.tenantId) === String(tenant._id))?.role ?? 'viewer',
      isMusician: musicianEmails.has(u.email.toLowerCase()),
    })),
    pendingInvites: invites.map((i) => ({
      id: String(i._id),
      email: i.email,
      role: i.role,
      expiresAt: i.expiresAt,
    })),
    seats: {
      used: seatsUsed + pendingSeats,
      limit: effectiveLimits(tenant).maxSeats,
    },
  };
}

export async function createTenantInvite(req: Request) {
  const { tenant, db } = tenantContext(req);
  const input = inviteSchema.parse(req.body);
  const { Invite } = platformModels(getBaseConnection());

  const { seatsUsed, pendingSeats, musicianEmails } = await countMusicianSeats(tenant, db);
  const maxSeats = effectiveLimits(tenant).maxSeats;
  const consumesSeat = musicianEmails.has(input.email.toLowerCase());
  if (consumesSeat && seatsUsed + pendingSeats + 1 > maxSeats) {
    throw paymentRequired(`Your plan includes ${maxSeats} seat(s).`, {
      resource: 'seats',
      limit: maxSeats,
      used: seatsUsed + pendingSeats,
    });
  }

  const { token, hash } = createOpaqueToken();
  const created = await Invite.create({
    tenantId: tenant._id,
    email: input.email,
    role: input.role,
    tokenHash: hash,
    invitedBy: req.auth!.sub,
    expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
  });

  const url = `https://${tenant.slug}.${config.APP_ROOT_DOMAIN}/accept-invite?token=${token}`;
  await emailProvider().send({
    to: input.email,
    subject: `You have been invited to ${tenant.name} on ScoreAssign`,
    text: `Accept the invitation (valid 14 days):\n\n${url}\n`,
  });

  await recordAudit({
    tenantId: tenant._id,
    actorUserId: new Types.ObjectId(req.auth!.sub),
    action: 'tenant_admin.invite_created',
    targetType: 'invite',
    targetId: String(created._id),
    meta: { email: input.email, role: input.role },
    ip: req.ip ?? null,
  });

  return { id: String(created._id), email: created.email, role: created.role, ok: true };
}

export const tenantAdminRouter = Router();
tenantAdminRouter.use(requireAuth, requireAnyRole('owner', 'admin'));

tenantAdminRouter.get(
  '/members',
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    res.json(await listTenantMembers(tenant, db));
  }),
);

tenantAdminRouter.post(
  '/invites',
  asyncRoute(async (req: Request, res) => {
    const result = await createTenantInvite(req);
    res.status(201).json(result);
  }),
);

tenantAdminRouter.patch(
  '/members/:userId',
  asyncRoute(async (req: Request, res) => {
    const { tenant } = tenantContext(req);
    const input = updateMemberRoleSchema.parse(req.body);
    const userId = req.params.userId ?? '';
    if (!Types.ObjectId.isValid(userId)) throw notFound('Member not found');

    const { PlatformUser } = platformModels(getBaseConnection());
    const target = await PlatformUser.findOne({ _id: userId, 'memberships.tenantId': tenant._id });
    if (!target) throw notFound('Member not found');

    const membership = target.memberships.find((m) => String(m.tenantId) === String(tenant._id));
    if (!membership) throw notFound('Member not found');

    if (membership.role === 'owner') {
      throw forbidden('Cannot modify the workspace owner');
    }
    if ((membership.role === 'admin' || input.role === 'admin') && req.auth!.role !== 'owner') {
      throw forbidden('Only the workspace owner can grant or revoke admin access');
    }

    const previousRole = membership.role;
    membership.role = input.role;
    await target.save();

    await recordAudit({
      tenantId: tenant._id,
      actorUserId: new Types.ObjectId(req.auth!.sub),
      action: 'tenant_admin.member_role_updated',
      targetType: 'user',
      targetId: String(target._id),
      meta: { previousRole, role: input.role },
      ip: req.ip ?? null,
    });

    res.json({
      id: String(target._id),
      name: target.name,
      email: target.email,
      role: membership.role,
    });
  }),
);

tenantAdminRouter.delete(
  '/members/:userId',
  asyncRoute(async (req: Request, res) => {
    const { tenant } = tenantContext(req);
    const userId = req.params.userId ?? '';
    if (!Types.ObjectId.isValid(userId)) throw notFound('Member not found');

    const { PlatformUser } = platformModels(getBaseConnection());
    const target = await PlatformUser.findOne({ _id: userId, 'memberships.tenantId': tenant._id });
    if (!target) throw notFound('Member not found');

    const membership = target.memberships.find((m) => String(m.tenantId) === String(tenant._id));
    if (!membership) throw notFound('Member not found');

    if (membership.role === 'owner') {
      throw forbidden('Cannot remove the workspace owner');
    }
    if (membership.role === 'admin' && req.auth!.role !== 'owner') {
      throw forbidden('Only the workspace owner can remove an admin');
    }

    target.memberships = target.memberships.filter((m) => String(m.tenantId) !== String(tenant._id));
    await target.save();

    await recordAudit({
      tenantId: tenant._id,
      actorUserId: new Types.ObjectId(req.auth!.sub),
      action: 'tenant_admin.member_removed',
      targetType: 'user',
      targetId: String(target._id),
      meta: { email: target.email, role: membership.role },
      ip: req.ip ?? null,
    });

    res.status(204).end();
  }),
);

tenantAdminRouter.delete(
  '/invites/:inviteId',
  asyncRoute(async (req: Request, res) => {
    const { tenant } = tenantContext(req);
    const inviteId = req.params.inviteId ?? '';
    if (!Types.ObjectId.isValid(inviteId)) throw notFound('Pending invite not found');

    const { Invite } = platformModels(getBaseConnection());
    const deleted = await Invite.findOneAndDelete({
      _id: inviteId,
      tenantId: tenant._id,
      acceptedAt: null,
    });
    if (!deleted) throw notFound('Pending invite not found');

    await recordAudit({
      tenantId: tenant._id,
      actorUserId: new Types.ObjectId(req.auth!.sub),
      action: 'tenant_admin.invite_revoked',
      targetType: 'invite',
      targetId: String(deleted._id),
      meta: { email: deleted.email, role: deleted.role },
      ip: req.ip ?? null,
    });

    res.status(204).end();
  }),
);
