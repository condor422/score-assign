import { randomInt } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import argon2 from 'argon2';
import type { HydratedDocument, Types } from 'mongoose';
import rateLimit from 'express-rate-limit';
import {
  acceptInviteSchema,
  forgotPasswordSchema,
  invitePreviewSchema,
  loginSchema,
  passwordSchema,
  resendVerificationSchema,
  reservedSlugs,
  resetPasswordSchema,
  signupSchema,
  verifyEmailSchema,
} from '@score-assign/shared';
import { config, isBootstrapAdminEmail } from '../config.js';
import { getBaseConnection } from '../db/connection.js';
import { platformModels, type PlatformUserDoc, type TenantDoc } from '../models/platform.js';
import { asyncRoute, badRequest, conflict, unauthorized } from '../middleware/errors.js';
import { requireAuth, tenantSlugFromRequest } from '../middleware/context.js';
import { effectiveLimits, isTrialExpired } from '../middleware/entitlements.js';
import { provisionTenant } from '../services/provisioning.js';
import {
  emailProvider,
  passwordResetEmail,
  verificationEmail,
  welcomeEmail,
  type EmailMessage,
} from '../services/email.js';
import { logger } from '../logger.js';
import {
  createOpaqueToken,
  hashToken,
  signAccessToken,
  type AccessTokenClaims,
} from '../services/tokens.js';

const REFRESH_COOKIE = 'sa_refresh';

const limiter = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.AUTH_RATE_LIMIT,
    standardHeaders: true,
    legacyHeaders: false,
  });
const authLimiter = limiter();
// Separate budgets so verifying, resetting, or previewing an invite does not eat into sign-in/accept attempts.
const verifyLimiter = limiter();
const emailLimiter = limiter();
const invitePreviewLimiter = limiter();

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;

function verificationCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Delivery failures are logged, never surfaced: they must not undo or reveal anything. */
async function sendQuietly(message: EmailMessage): Promise<void> {
  try {
    await emailProvider().send(message);
  } catch (error) {
    logger.error({ err: error, subject: message.subject }, 'email delivery failed');
  }
}

/** Waits until `minMs` has passed since `startedAt`, so fast and slow paths look alike. */
async function padResponseTime(startedAt: number, minMs = config.AUTH_EMAIL_MIN_RESPONSE_MS): Promise<void> {
  const remaining = minMs - (Date.now() - startedAt);
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}

/** Throws 409 when the email already owns a workspace or the slug is unavailable. */
async function assertSignupAvailable(email: string, slug: string): Promise<void> {
  const { PlatformUser, Tenant } = platformModels(getBaseConnection());
  const existing = await PlatformUser.findOne({ email }, { memberships: 1 }).lean();
  if (existing && existing.memberships.length > 0) {
    // An existing operator may open a second workspace, but not by
    // re-registering with a different password.
    throw conflict('That email already has an account. Sign in and create the workspace there.');
  }
  if (reservedSlugs.has(slug)) throw conflict(`"${slug}" is reserved`);
  if (await Tenant.exists({ slug })) throw conflict(`Workspace "${slug}" is already taken`);
}

export const authRouter = Router();

function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax' as const,
    path: '/api/v1/auth',
    // Shared by the root domain and every workspace subdomain, so signing up on
    // scoreassign.com carries the session over to <slug>.scoreassign.com.
    ...(config.isProduction ? { domain: config.APP_ROOT_DOMAIN } : {}),
    maxAge: config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

/**
 * Older production cookies were host-only. Browsers keep them next to the
 * shared cookie and may send them first, so expire them whenever we write one.
 */
function clearHostOnlyRefreshCookie(res: Response): void {
  if (!config.isProduction) return;
  const { httpOnly, secure, sameSite, path } = refreshCookieOptions();
  res.clearCookie(REFRESH_COOKIE, { httpOnly, secure, sameSite, path });
}

function setRefreshCookie(res: Response, token: string): void {
  clearHostOnlyRefreshCookie(res);
  res.cookie(REFRESH_COOKIE, token, refreshCookieOptions());
}

async function applyBootstrapAdmin(user: HydratedDocument<PlatformUserDoc>): Promise<void> {
  if (!user.isPlatformAdmin && isBootstrapAdminEmail(user.email)) {
    user.isPlatformAdmin = true;
    await user.save();
  }
}

function sessionPayload(
  user: PlatformUserDoc,
  tenant: TenantDoc,
  claims: AccessTokenClaims,
  accessToken: string = signAccessToken(claims),
) {
  return {
    accessToken,
    user: {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: claims.role,
      isPlatformAdmin: Boolean(user.isPlatformAdmin),
    },
    tenant: {
      id: String(tenant._id),
      slug: tenant.slug,
      name: tenant.name,
      status: tenant.status,
      plan: tenant.plan,
      trialEndsAt: tenant.trialEndsAt,
      trialExpired: isTrialExpired(tenant),
      limits: effectiveLimits(tenant),
    },
  };
}

async function issueRefreshToken(userId: Types.ObjectId): Promise<string> {
  const { RefreshToken } = platformModels(getBaseConnection());
  const { token, hash } = createOpaqueToken();
  await RefreshToken.create({
    userId,
    tokenHash: hash,
    expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
  });
  return token;
}

/**
 * Starts a signup. Nothing is provisioned yet: the details wait in a
 * PendingSignup until the emailed link or code proves the address.
 */
authRouter.post(
  '/signup',
  authLimiter,
  asyncRoute(async (req: Request, res) => {
    const input = signupSchema.parse(req.body);
    await assertSignupAvailable(input.email, input.slug);

    const { PendingSignup } = platformModels(getBaseConnection());
    const { token, hash } = createOpaqueToken();
    const code = verificationCode();
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);
    // Signing up again with the same email replaces the earlier attempt.
    await PendingSignup.findOneAndUpdate(
      { email: input.email },
      {
        $set: {
          name: input.name,
          passwordHash: await argon2.hash(input.password, { type: argon2.argon2id }),
          organizationName: input.organizationName,
          slug: input.slug,
          tokenHash: hash,
          codeHash: hashToken(code),
          codeAttempts: 0,
          expiresAt,
        },
      },
      { upsert: true, setDefaultsOnInsert: true },
    );

    await emailProvider().send(verificationEmail({ to: input.email, name: input.name, token, code }));
    res.status(202).json({ status: 'pending_verification', email: input.email, expiresAt });
  }),
);

/** Finishes a signup: provisions the workspace and owner, then signs them in. */
authRouter.post(
  '/verify-email',
  verifyLimiter,
  asyncRoute(async (req: Request, res) => {
    const input = verifyEmailSchema.parse(req.body);
    const { PendingSignup, PlatformUser } = platformModels(getBaseConnection());
    const invalid = () => badRequest('This verification link or code is invalid or has expired');

    let pending;
    if ('token' in input) {
      pending = await PendingSignup.findOne({ tokenHash: hashToken(input.token) });
    } else {
      pending = await PendingSignup.findOne({ email: input.email });
      if (pending && pending.codeAttempts >= MAX_CODE_ATTEMPTS) {
        throw badRequest('Too many wrong codes. Request a new verification email.');
      }
      if (pending && pending.codeHash !== hashToken(input.code)) {
        await PendingSignup.updateOne({ _id: pending._id }, { $inc: { codeAttempts: 1 } });
        throw invalid();
      }
    }
    if (!pending || pending.expiresAt <= new Date()) throw invalid();

    try {
      // Another signup may have claimed the slug or email since this one started.
      await assertSignupAvailable(pending.email, pending.slug);
    } catch (error) {
      await PendingSignup.deleteOne({ _id: pending._id });
      throw error;
    }

    const { tenant } = await provisionTenant({
      name: pending.organizationName,
      slug: pending.slug,
      contactEmail: pending.email,
    });

    const membership = { tenantId: tenant._id, role: 'owner' as const };
    const existing = await PlatformUser.findOne({ email: pending.email });
    let user: HydratedDocument<PlatformUserDoc>;
    if (existing) {
      // An account left with no workspaces (e.g. removed from a team) is reused.
      existing.name = pending.name;
      existing.passwordHash = pending.passwordHash;
      existing.memberships = [membership];
      existing.emailVerifiedAt = new Date();
      await existing.save();
      user = existing;
    } else {
      user = await PlatformUser.create({
        email: pending.email,
        name: pending.name,
        passwordHash: pending.passwordHash,
        memberships: [membership],
        emailVerifiedAt: new Date(),
      });
    }
    await PendingSignup.deleteOne({ _id: pending._id });

    await sendQuietly(
      welcomeEmail({ to: user.email, name: user.name, tenantName: tenant.name, tenantSlug: tenant.slug }),
    );

    await applyBootstrapAdmin(user);

    const refresh = await issueRefreshToken(user._id);
    setRefreshCookie(res, refresh);
    res.status(201).json(
      sessionPayload(user, tenant, {
        sub: String(user._id),
        email: user.email,
        tenantId: String(tenant._id),
        tenantSlug: tenant.slug,
        role: 'owner',
        isPlatformAdmin: user.isPlatformAdmin,
      }),
    );
  }),
);

/** Sends a fresh link and code. Always 204, so it cannot reveal pending signups. */
authRouter.post(
  '/resend-verification',
  emailLimiter,
  asyncRoute(async (req: Request, res) => {
    const startedAt = Date.now();
    const input = resendVerificationSchema.parse(req.body);
    const { PendingSignup } = platformModels(getBaseConnection());
    const pending = await PendingSignup.findOne({ email: input.email });
    if (pending) {
      const { token, hash } = createOpaqueToken();
      const code = verificationCode();
      // Earlier links and codes stop working.
      pending.tokenHash = hash;
      pending.codeHash = hashToken(code);
      pending.codeAttempts = 0;
      pending.expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);
      await pending.save();
      await sendQuietly(verificationEmail({ to: pending.email, name: pending.name, token, code }));
    }
    await padResponseTime(startedAt);
    res.status(204).end();
  }),
);

/** Emails a reset link when the account exists. Always 204 (no account enumeration). */
authRouter.post(
  '/forgot-password',
  emailLimiter,
  asyncRoute(async (req: Request, res) => {
    const startedAt = Date.now();
    const input = forgotPasswordSchema.parse(req.body);
    const { PlatformUser, PasswordResetToken } = platformModels(getBaseConnection());
    const user = await PlatformUser.findOne({ email: input.email });
    if (user) {
      const { token, hash } = createOpaqueToken();
      await PasswordResetToken.create({
        userId: user._id,
        tokenHash: hash,
        expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
      });
      await sendQuietly(passwordResetEmail({ to: user.email, name: user.name, token }));
    }
    await padResponseTime(startedAt);
    res.status(204).end();
  }),
);

/** Sets a new password and signs the account out everywhere. */
authRouter.post(
  '/reset-password',
  verifyLimiter,
  asyncRoute(async (req: Request, res) => {
    const input = resetPasswordSchema.parse(req.body);
    const { PlatformUser, PasswordResetToken, RefreshToken } = platformModels(getBaseConnection());
    const now = new Date();
    // Claimed atomically, so a token works once even under concurrent requests.
    const record = await PasswordResetToken.findOneAndUpdate(
      { tokenHash: hashToken(input.token), usedAt: null, expiresAt: { $gt: now } },
      { $set: { usedAt: now } },
    );
    const user = record ? await PlatformUser.findById(record.userId) : null;
    if (!record || !user) throw badRequest('This reset link is invalid or has expired');

    user.passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    await user.save();
    await Promise.all([
      RefreshToken.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: now } }),
      // Any other outstanding reset links die with this one.
      PasswordResetToken.updateMany({ userId: user._id, usedAt: null }, { $set: { usedAt: now } }),
    ]);
    res.status(204).end();
  }),
);

authRouter.post(
  '/login',
  authLimiter,
  asyncRoute(async (req: Request, res) => {
    const input = loginSchema.parse(req.body);
    const { PlatformUser, Tenant } = platformModels(getBaseConnection());

    const user = await PlatformUser.findOne({ email: input.email });
    // Same message either way so the endpoint cannot enumerate accounts.
    if (!user || !(await argon2.verify(user.passwordHash, input.password))) {
      throw unauthorized('Invalid email or password');
    }

    const slug = input.tenantSlug ?? tenantSlugFromRequest(req);
    const tenant = slug
      ? await Tenant.findOne({ slug })
      : await Tenant.findById(user.memberships[0]?.tenantId);
    if (!tenant) throw unauthorized('Invalid email or password');

    const membership = user.memberships.find((m) => String(m.tenantId) === String(tenant._id));
    if (!membership) throw unauthorized('Invalid email or password');

    user.lastLoginAt = new Date();
    await user.save();
    await applyBootstrapAdmin(user);

    const refresh = await issueRefreshToken(user._id);
    setRefreshCookie(res, refresh);
    res.json(
      sessionPayload(user, tenant, {
        sub: String(user._id),
        email: user.email,
        tenantId: String(tenant._id),
        tenantSlug: tenant.slug,
        role: membership.role,
        isPlatformAdmin: user.isPlatformAdmin,
      }),
    );
  }),
);

/** Rotates the refresh token on every use so a stolen token is single-shot. */
authRouter.post(
  '/refresh',
  asyncRoute(async (req: Request, res) => {
    const presented = req.cookies?.[REFRESH_COOKIE];
    clearHostOnlyRefreshCookie(res);
    if (typeof presented !== 'string') throw unauthorized('No refresh token');

    const { RefreshToken, PlatformUser, Tenant } = platformModels(getBaseConnection());
    const record = await RefreshToken.findOne({ tokenHash: hashToken(presented) });
    if (!record || record.revokedAt || record.expiresAt <= new Date()) {
      throw unauthorized('Refresh token is no longer valid');
    }

    record.revokedAt = new Date();
    await record.save();

    const user = await PlatformUser.findById(record.userId);
    if (!user) throw unauthorized('Account no longer exists');

    const slug = tenantSlugFromRequest(req);
    const tenant = slug
      ? await Tenant.findOne({ slug })
      : await Tenant.findById(user.memberships[0]?.tenantId);
    const membership = tenant
      ? user.memberships.find((m) => String(m.tenantId) === String(tenant._id))
      : undefined;
    if (!tenant || !membership) throw unauthorized('No access to this workspace');

    await applyBootstrapAdmin(user);

    const refresh = await issueRefreshToken(user._id);
    setRefreshCookie(res, refresh);
    res.json(
      sessionPayload(user, tenant, {
        sub: String(user._id),
        email: user.email,
        tenantId: String(tenant._id),
        tenantSlug: tenant.slug,
        role: membership.role,
        isPlatformAdmin: user.isPlatformAdmin,
      }),
    );
  }),
);

authRouter.post(
  '/logout',
  asyncRoute(async (req: Request, res) => {
    const presented = req.cookies?.[REFRESH_COOKIE];
    if (typeof presented === 'string') {
      const { RefreshToken } = platformModels(getBaseConnection());
      await RefreshToken.updateOne(
        { tokenHash: hashToken(presented) },
        { $set: { revokedAt: new Date() } },
      );
    }
    clearHostOnlyRefreshCookie(res);
    res.clearCookie(REFRESH_COOKIE, { ...refreshCookieOptions(), maxAge: undefined });
    res.status(204).end();
  }),
);

authRouter.get(
  '/me',
  requireAuth,
  asyncRoute(async (req: Request, res) => {
    const { PlatformUser } = platformModels(getBaseConnection());
    const user = await PlatformUser.findById(req.auth!.sub);
    if (!user || !req.tenant) throw unauthorized();
    // Return the caller's existing bearer token so /me refreshes user/tenant
    // state without extending the access token's lifetime.
    const token = req.headers.authorization!.slice('Bearer '.length).trim();
    res.json(sessionPayload(user, req.tenant, req.auth!, token));
  }),
);

authRouter.post(
  '/invite-preview',
  invitePreviewLimiter,
  asyncRoute(async (req: Request, res) => {
    const { token } = invitePreviewSchema.parse(req.body);
    const { Invite, PlatformUser, Tenant } = platformModels(getBaseConnection());

    const invite = await Invite.findOne({
      tokenHash: hashToken(token),
      acceptedAt: null,
      expiresAt: { $gt: new Date() },
    }).lean();
    if (!invite) {
      throw badRequest('This invitation is no longer valid');
    }
    const [tenant, existingUser] = await Promise.all([
      Tenant.findById(invite.tenantId, { name: 1 }).lean(),
      PlatformUser.exists({ email: invite.email }),
    ]);
    if (!tenant) {
      throw badRequest('This workspace no longer exists');
    }

    res.json({
      email: invite.email,
      tenantName: tenant.name,
      role: invite.role,
      existingAccount: Boolean(existingUser),
    });
  }),
);

authRouter.post(
  '/accept-invite',
  authLimiter,
  asyncRoute(async (req: Request, res) => {
    const input = acceptInviteSchema.parse(req.body);
    const { Invite, PlatformUser, Tenant } = platformModels(getBaseConnection());

    const tokenHash = hashToken(input.token);
    const existingInvite = await Invite.findOne({
      tokenHash,
      acceptedAt: null,
      expiresAt: { $gt: new Date() },
    }).lean();
    if (!existingInvite) {
      throw badRequest('This invitation is no longer valid');
    }
    const [tenant, existingUser] = await Promise.all([
      Tenant.findById(existingInvite.tenantId),
      PlatformUser.findOne({ email: existingInvite.email }),
    ]);
    if (!tenant) throw badRequest('This workspace no longer exists');

    let passwordHash: string | null = null;
    let newUserName: string | null = null;
    if (existingUser) {
      const ok = await argon2.verify(existingUser.passwordHash, input.password);
      if (!ok) {
        throw unauthorized('Incorrect password for your existing account');
      }
    } else {
      if (!input.name) {
        throw badRequest('Name is required to create your account');
      }
      newUserName = input.name;
      passwordSchema.parse(input.password);
      passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    }

    const claimedAt = new Date();
    const invite = await Invite.findOneAndUpdate(
      { _id: existingInvite._id, acceptedAt: null, expiresAt: { $gt: claimedAt } },
      { $set: { acceptedAt: claimedAt } },
      { new: true },
    );
    if (!invite) {
      throw badRequest('This invitation is no longer valid');
    }

    let user;
    try {
      if (existingUser) {
        user = existingUser;
        if (!user.memberships.some((m) => String(m.tenantId) === String(tenant._id))) {
          user.memberships.push({ tenantId: tenant._id, role: invite.role });
          await user.save();
        }
      } else {
        user = await PlatformUser.create({
          email: invite.email,
          name: newUserName!,
          passwordHash: passwordHash!,
          memberships: [{ tenantId: tenant._id, role: invite.role }],
          // The invite link reached this inbox, which proves the address.
          emailVerifiedAt: new Date(),
        });
      }
    } catch (error) {
      await Invite.updateOne({ _id: invite._id, acceptedAt: claimedAt }, { $set: { acceptedAt: null } });
      throw error;
    }

    await sendQuietly(
      welcomeEmail({ to: user.email, name: user.name, tenantName: tenant.name, tenantSlug: tenant.slug }),
    );

    await applyBootstrapAdmin(user);

    const refresh = await issueRefreshToken(user._id);
    setRefreshCookie(res, refresh);
    res.status(201).json(
      sessionPayload(user, tenant, {
        sub: String(user._id),
        email: user.email,
        tenantId: String(tenant._id),
        tenantSlug: tenant.slug,
        role: invite.role,
        isPlatformAdmin: user.isPlatformAdmin,
      }),
    );
  }),
);
