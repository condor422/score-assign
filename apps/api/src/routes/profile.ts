import { Router, type Request } from 'express';
import argon2 from 'argon2';
import rateLimit from 'express-rate-limit';
import { changePasswordSchema, updateProfileSchema } from '@score-assign/shared';
import { config } from '../config.js';
import { getBaseConnection } from '../db/connection.js';
import { platformModels } from '../models/platform.js';
import { requireAuth } from '../middleware/context.js';
import { asyncRoute, badRequest, unauthorized } from '../middleware/errors.js';
import { effectiveLimits, isTrialExpired } from '../middleware/entitlements.js';

const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.AUTH_RATE_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
});

export const profileRouter = Router();
profileRouter.use(requireAuth);

profileRouter.get(
  '/',
  asyncRoute(async (req: Request, res) => {
    const { PlatformUser, Tenant, Subscription } = platformModels(getBaseConnection());
    const user = await PlatformUser.findById(req.auth!.sub).lean();
    if (!user || !req.tenant) throw unauthorized();

    const tenantIds = user.memberships.map((m) => m.tenantId);
    const [tenants, subscription] = await Promise.all([
      Tenant.find({ _id: { $in: tenantIds } }, { slug: 1, name: 1 }).lean(),
      Subscription.findOne({ tenantId: req.tenant._id }).sort({ createdAt: -1 }).lean(),
    ]);

    const tenantById = new Map(tenants.map((t) => [String(t._id), t]));
    const memberships = user.memberships.map((m) => {
      const t = tenantById.get(String(m.tenantId));
      return {
        tenantId: String(m.tenantId),
        slug: t?.slug ?? '',
        name: t?.name ?? '',
        role: m.role,
      };
    });

    res.json({
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        role: req.auth!.role,
        isPlatformAdmin: Boolean(user.isPlatformAdmin),
        emailVerifiedAt: user.emailVerifiedAt,
        lastLoginAt: user.lastLoginAt,
        memberships,
      },
      tenant: {
        name: req.tenant.name,
        slug: req.tenant.slug,
        status: req.tenant.status,
        plan: req.tenant.plan,
        trialEndsAt: req.tenant.trialEndsAt,
        trialExpired: isTrialExpired(req.tenant),
        limits: effectiveLimits(req.tenant),
      },
      subscription: subscription
        ? {
            id: String(subscription._id),
            planKey: subscription.planKey,
            status: subscription.status,
            listPriceCents: subscription.listPriceCents,
            discountCents: subscription.discountCents,
            amountCents: subscription.amountCents,
            currentPeriodEnd: subscription.currentPeriodEnd,
          }
        : null,
    });
  }),
);

/** Updates display name only; any email field in the payload is ignored. */
profileRouter.patch(
  '/',
  asyncRoute(async (req: Request, res) => {
    const input = updateProfileSchema.parse(req.body);
    const { PlatformUser } = platformModels(getBaseConnection());
    const user = await PlatformUser.findById(req.auth!.sub);
    if (!user) throw unauthorized();

    user.name = input.name;
    await user.save();

    res.json({ id: String(user._id), name: user.name, email: user.email });
  }),
);

/**
 * Changes the signed-in user's password and revokes all active refresh tokens
 * (mirroring `/auth/reset-password`). All other sessions are invalidated
 * immediately, and the current session will be prompted to sign in again when
 * it next refreshes.
 */
profileRouter.post(
  '/change-password',
  passwordChangeLimiter,
  asyncRoute(async (req: Request, res) => {
    const input = changePasswordSchema.parse(req.body);
    const { PlatformUser, RefreshToken } = platformModels(getBaseConnection());
    const user = await PlatformUser.findById(req.auth!.sub);
    if (!user) throw unauthorized();

    if (!(await argon2.verify(user.passwordHash, input.currentPassword))) {
      throw badRequest('Current password is incorrect');
    }

    user.passwordHash = await argon2.hash(input.newPassword, { type: argon2.argon2id });
    await user.save();
    await RefreshToken.updateMany(
      { userId: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );

    res.status(204).end();
  }),
);
