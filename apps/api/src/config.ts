import { config as loadEnv } from 'dotenv';
import { z } from 'zod';

loadEnv();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(8080),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017'),
  PLATFORM_DB_NAME: z.string().min(1).default('sa_platform'),
  TENANT_DB_PREFIX: z.string().min(1).default('sa_tenant_'),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-only-access-secret-change-me'),
  JWT_REFRESH_SECRET: z.string().min(16).default('dev-only-refresh-secret-change-me'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
  // Comma-separated emails auto-granted platform-admin access on sign-in or refresh.
  PLATFORM_ADMIN_EMAILS: z.string().default(''),
  APP_ROOT_DOMAIN: z.string().default('scoreassign.com'),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  // Proxies in front of the API that append to X-Forwarded-For: 1 for Cloud Run
  // alone, 2 behind the external HTTPS load balancer.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  EXTRA_CORS_ORIGINS: z.string().default(''),
  BILLING_PROVIDER: z.enum(['stub']).default('stub'),
  MONTHLY_PRICE_CENTS: z.coerce.number().int().default(1200),
  ANNUAL_PRICE_CENTS: z.coerce.number().int().default(9600),
  TRIAL_DAYS: z.coerce.number().int().default(7),
  // Requests per IP per 15 minutes on each sign-in, signup and email-sending auth route.
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).default(30),
  // Floor for forgot-password/resend responses so timing does not reveal registered emails.
  AUTH_EMAIL_MIN_RESPONSE_MS: z.coerce.number().int().min(0).default(1500),
  // "log" writes emails to stdout; "sendgrid" sends them (falls back to log without a key).
  EMAIL_PROVIDER: z.enum(['log', 'sendgrid']).default('log'),
  EMAIL_FROM: z.string().default('no-reply@scoreassign.com'),
  SUPPORT_EMAIL: z.string().default('info@scoreassign.com'),
  SENDGRID_API_KEY: z.string().default(''),
  // Part PDFs above this total are linked from the musician portal instead of attached
  // (SendGrid caps a message at 30 MB after base64 encoding).
  EMAIL_MAX_ATTACHMENT_BYTES: z.coerce.number().int().min(0).default(20 * 1024 * 1024),
  // Part PDFs. "local" keeps them on disk (development only); "gcs" uses a
  // Cloud Storage bucket, see deploy/setup-storage.sh.
  STORAGE_PROVIDER: z.enum(['local', 'gcs']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('.uploads'),
  GCS_BUCKET: z.string().default(''),
  /** Service-account key JSON; when empty, Application Default Credentials are used. */
  GCS_CREDENTIALS_JSON: z.string().default(''),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
}

const env = parsed.data;

export const config = {
  ...env,
  isProduction: env.NODE_ENV === 'production',
  corsOrigins: [
    env.WEB_ORIGIN,
    ...env.EXTRA_CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  ],
  platformAdminEmails: new Set(
    env.PLATFORM_ADMIN_EMAILS.split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  ),
};

export function isBootstrapAdminEmail(email: string): boolean {
  return config.platformAdminEmails.has(email.trim().toLowerCase());
}

/**
 * Secrets must never fall back to development defaults in production, or a
 * misconfigured deploy would silently ship a forgeable token signer.
 */
if (config.isProduction) {
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
    if (config[key].startsWith('dev-only-')) {
      throw new Error(`${key} must be set to a real secret in production`);
    }
  }
}

if (config.isProduction && config.STORAGE_PROVIDER === 'local') {
  throw new Error('STORAGE_PROVIDER must be "gcs" in production');
}

export type Config = typeof config;
