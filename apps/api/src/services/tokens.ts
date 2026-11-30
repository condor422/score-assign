import { createHash, randomBytes } from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { config } from '../config.js';
import { SESSION_IDLE_MINUTES, type TenantRole } from '@score-assign/shared';

/**
 * Every session token, including the refresh token, lives one idle window past
 * its last renewal. The browser renews on activity at most once a minute and
 * signs out after exactly SESSION_IDLE_MINUTES, so the extra minute only
 * covers that throttle; the server still ends idle sessions on its own.
 */
export const SESSION_TTL_MS = (SESSION_IDLE_MINUTES + 1) * 60 * 1000;
const SESSION_TTL = `${SESSION_IDLE_MINUTES + 1}m`;

export interface AccessTokenClaims {
  sub: string;
  email: string;
  /** Tenant the session is scoped to. Never read from the request body. */
  tenantId: string;
  tenantSlug: string;
  role: TenantRole;
  isPlatformAdmin: boolean;
}

export interface MusicianTokenClaims {
  sub: string;
  tenantId: string;
  scope: 'musician';
}

/** The TTLs come from configuration, which jsonwebtoken types as a literal union. */
function signOptions(ttl: string): SignOptions {
  return { expiresIn: ttl as SignOptions['expiresIn'], issuer: 'score-assign' };
}

export function signAccessToken(claims: AccessTokenClaims): string {
  return jwt.sign(claims, config.JWT_ACCESS_SECRET, signOptions(SESSION_TTL));
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  return jwt.verify(token, config.JWT_ACCESS_SECRET, {
    issuer: 'score-assign',
    maxAge: SESSION_TTL,
  }) as AccessTokenClaims;
}

export function signMusicianToken(claims: MusicianTokenClaims): string {
  return jwt.sign(claims, config.JWT_ACCESS_SECRET, signOptions(SESSION_TTL));
}

export function verifyMusicianToken(token: string): MusicianTokenClaims {
  // maxAge also rejects longer-lived tokens issued before the idle timeout existed.
  const claims = jwt.verify(token, config.JWT_ACCESS_SECRET, {
    issuer: 'score-assign',
    maxAge: SESSION_TTL,
  }) as MusicianTokenClaims;
  if (claims.scope !== 'musician') throw new Error('wrong token scope');
  return claims;
}

/**
 * Opaque refresh tokens are stored only as digests, so a database leak cannot
 * be replayed as a session.
 */
export function createOpaqueToken(): { token: string; hash: string } {
  const token = randomBytes(48).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
