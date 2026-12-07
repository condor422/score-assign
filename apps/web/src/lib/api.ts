/**
 * Thin fetch wrapper. The access token lives in memory only; the refresh
 * token is an httpOnly cookie the browser sends automatically, so a script
 * injected into the page cannot read a long-lived credential.
 */
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

let onUnauthorized: (() => Promise<boolean>) | null = null;

/**
 * Called when the stored session token is rejected, e.g. after it expired.
 * Resolves true once the session is renewed, and the request is retried.
 */
export function setUnauthorizedHandler(handler: (() => Promise<boolean>) | null): void {
  onUnauthorized = handler;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** True when the request failed only because the plan is too small. */
  get isPlanLimit(): boolean {
    return this.status === 402;
  }
}

/**
 * The tenant is normally implied by the subdomain. In development the site is
 * often served from plain localhost, so the slug is echoed in a header as a
 * fallback -- the API only trusts it for public, unauthenticated routes.
 */
export function tenantSlugFromHost(): string | null {
  const host = window.location.hostname.toLowerCase();
  if (/^\d+(\.\d+){3}$/.test(host)) return null;
  const labels = host.split('.');
  // <slug>.localhost in development, <slug>.<root domain> in production; the
  // bare root domain (scoreassign.com) names no tenant.
  const isTenantHost = labels.length >= 3 || (labels.length === 2 && labels[1] === 'localhost');
  if (!isTenantHost) return null;
  const first = labels[0]!;
  if (first === 'www' || first === 'app') return null;
  return first;
}

/** Root URL of a workspace, on the same root domain as the current page. */
export function workspaceUrl(slug: string): string {
  const { protocol, hostname, port } = window.location;
  const labels = hostname.toLowerCase().split('.');
  const onSubdomain = tenantSlugFromHost() !== null || labels[0] === 'www' || labels[0] === 'app';
  const root = onSubdomain ? labels.slice(1).join('.') : labels.join('.');
  return `${protocol}//${slug}.${root}${port ? `:${port}` : ''}/`;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  token?: string | null;
}

function authHeaders(token: string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const slug = tenantSlugFromHost();
  if (slug) headers['x-tenant-slug'] = slug;
  return headers;
}

async function failure(response: Response): Promise<ApiError> {
  const text = await response.text();
  const payload = text ? (JSON.parse(text) as { error?: { code?: string; message?: string; details?: unknown } }) : null;
  const error = payload?.error;
  return new ApiError(response.status, error?.code ?? 'error', error?.message ?? 'Request failed', error?.details);
}

/** Sends one file as multipart/form-data. */
export async function apiUpload<T>(path: string, file: File): Promise<T> {
  const body = new FormData();
  body.append('file', file);
  const response = await fetch(`/api/v1${path}`, {
    method: 'POST',
    headers: authHeaders(accessToken),
    credentials: 'include',
    body,
  });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

/** Fetches an authenticated file download. */
export async function apiBlob(path: string): Promise<Blob> {
  const response = await fetch(`/api/v1${path}`, { headers: authHeaders(accessToken), credentials: 'include' });
  if (!response.ok) throw await failure(response);
  return response.blob();
}

/** Routes that do not use the director session, so a 401 there says nothing about it. */
const PUBLIC_PREFIXES = ['/auth/', '/musician-auth/', '/public/'];

export async function api<T>(path: string, options: RequestOptions = {}, retried = false): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...authHeaders(options.token ?? accessToken),
  };

  const response = await fetch(`/api/v1${path}`, {
    method: options.method ?? 'GET',
    headers,
    credentials: 'include',
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as unknown) : null;

  if (
    response.status === 401 &&
    !retried &&
    options.token === undefined &&
    accessToken &&
    onUnauthorized &&
    !PUBLIC_PREFIXES.some((prefix) => path.startsWith(prefix)) &&
    (await onUnauthorized())
  ) {
    return api<T>(path, options, true);
  }

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string; details?: unknown } })
      ?.error;
    throw new ApiError(
      response.status,
      error?.code ?? 'error',
      error?.message ?? 'Request failed',
      error?.details,
    );
  }

  return payload as T;
}
