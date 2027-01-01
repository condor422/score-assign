import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useSession } from '../auth/SessionContext';
import type { ProfileResponse } from '../lib/types';

const money = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString();
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Not recorded yet';
  return new Date(iso).toLocaleString();
}

function extractApiError(caught: unknown, fallback: string): string {
  if (!(caught instanceof ApiError)) return fallback;
  if (caught.code === 'validation_failed' && Array.isArray(caught.details) && caught.details.length > 0) {
    const first = caught.details[0] as { message?: string } | undefined;
    if (first?.message) return first.message;
  }
  return caught.message;
}

export function ProfilePage(): JSX.Element {
  const queryClient = useQueryClient();
  const { session, refresh, signOut } = useSession();

  const profile = useQuery({
    queryKey: ['profile', session?.user.id, session?.tenant.id],
    queryFn: () => api<ProfileResponse>('/profile'),
    enabled: Boolean(session),
  });

  const [name, setName] = useState(session?.user.name ?? '');
  const [nameMessage, setNameMessage] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  useEffect(() => {
    if (profile.data?.user.name) {
      setName(profile.data.user.name);
    }
  }, [profile.data?.user.name]);

  const updateName = useMutation({
    mutationFn: (nextName: string) =>
      api<{ id: string; name: string; email: string }>('/profile', {
        method: 'PATCH',
        body: { name: nextName },
      }),
    onSuccess: async () => {
      setNameError(null);
      setNameMessage('Display name updated.');
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
      await refresh().catch(() => undefined);
    },
    onError: (caught) => {
      setNameMessage(null);
      setNameError(extractApiError(caught, 'Could not update display name'));
    },
  });

  const changePassword = useMutation({
    mutationFn: () =>
      api<void>('/profile/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      }),
    onSuccess: () => {
      setPasswordError(null);
      setPasswordMessage(
        'Password updated. Other sessions have been signed out, and you will be asked to sign in again when this session refreshes.',
      );
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    },
    onError: (caught) => {
      setPasswordMessage(null);
      setPasswordError(extractApiError(caught, 'Could not update password'));
    },
  });

  function handleNameSubmit(event: FormEvent): void {
    event.preventDefault();
    setNameMessage(null);
    setNameError(null);
    updateName.mutate(name);
  }

  function handlePasswordSubmit(event: FormEvent): void {
    event.preventDefault();
    setPasswordMessage(null);
    setPasswordError(null);
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    changePassword.mutate();
  }

  const data = profile.data;
  const user = data?.user;
  const tenant = data?.tenant;
  const subscription = data?.subscription ?? null;
  const currentPlan = tenant?.plan ?? session?.tenant.plan ?? 'free';
  const limits = tenant?.limits ?? session?.tenant.limits;

  let trialLabel = 'Not on trial';
  if (tenant?.status === 'trialing' && tenant.trialEndsAt) {
    trialLabel = tenant.trialExpired
      ? `Trial expired on ${formatDate(tenant.trialEndsAt)}`
      : `Trial active until ${formatDate(tenant.trialEndsAt)}`;
  } else if (tenant?.trialEndsAt && new Date(tenant.trialEndsAt) <= new Date()) {
    trialLabel = `Trial ended ${formatDate(tenant.trialEndsAt)}`;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Profile</h1>
        <p className="hint">Manage your account details, workspace plan summary, and password.</p>
      </div>

      {profile.isError ? (
        <div className="rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800">
          {extractApiError(profile.error, 'Could not load profile')}
        </div>
      ) : null}

      {/* Account */}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-base font-semibold">Account</h2>
          <div className="flex items-center gap-2">
            <span className="badge bg-champagne text-maroon capitalize">
              {user?.role ?? session?.user.role}
            </span>
            {user ? (
              user.emailVerifiedAt ? (
                <span className="badge bg-green-100 text-green-800">Email verified</span>
              ) : (
                <span className="badge bg-amber-100 text-amber-800">Email not verified</span>
              )
            ) : null}
          </div>
        </div>

        <form className="space-y-4" onSubmit={handleNameSubmit}>
          <div>
            <label className="label" htmlFor="profile-name">
              Name
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="profile-name"
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={2}
                maxLength={120}
                required
              />
              <button
                type="submit"
                className="btn-primary whitespace-nowrap"
                disabled={updateName.isPending || name.trim().length < 2}
              >
                {updateName.isPending ? 'Saving…' : 'Save name'}
              </button>
            </div>
          </div>

          {nameError ? (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
              {nameError}
            </div>
          ) : null}
          {nameMessage ? (
            <div className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">
              {nameMessage}
            </div>
          ) : null}
        </form>

        <div>
          <label className="label" htmlFor="profile-email">
            Email
          </label>
          <input
            id="profile-email"
            className="input bg-slate-50 text-slate-600"
            value={user?.email ?? session?.user.email ?? ''}
            readOnly
            disabled
          />
          <p className="hint">Email address is read-only and cannot be changed here.</p>
        </div>

        <dl className="grid gap-3 border-t border-slate-100 pt-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Email verification</dt>
            <dd className="mt-0.5 text-slate-800">
              {user
                ? user.emailVerifiedAt
                  ? `Verified on ${formatDate(user.emailVerifiedAt)}`
                  : 'Not verified'
                : 'Loading…'}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Last login</dt>
            <dd className="mt-0.5 text-slate-800">
              {user ? formatDateTime(user.lastLoginAt) : 'Loading…'}
            </dd>
          </div>
        </dl>

        {user && user.memberships.length > 1 ? (
          <div className="border-t border-slate-100 pt-3">
            <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Workspaces</h3>
            <ul className="mt-2 space-y-1 text-sm">
              {user.memberships.map((m) => (
                <li key={m.tenantId} className="flex items-center justify-between rounded bg-slate-50 px-3 py-1.5">
                  <span>
                    <span className="font-medium text-slate-800">{m.name || m.slug}</span>{' '}
                    <span className="text-xs text-slate-500">({m.slug}.scoreassign.com)</span>
                  </span>
                  <span className="badge bg-champagne text-maroon capitalize">{m.role}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {/* Workspace / Plan */}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-base font-semibold">Workspace &amp; Plan</h2>
          {session?.user.role === 'owner' ? (
            <Link to="/billing" className="text-sm font-medium text-teal hover:underline">
              Manage plan
            </Link>
          ) : null}
        </div>

        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Workspace</dt>
            <dd className="mt-0.5 font-medium text-slate-800">
              {tenant?.name ?? session?.tenant.name}
            </dd>
            <dd className="text-xs text-slate-500">
              {tenant?.slug ?? session?.tenant.slug}.scoreassign.com
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Current plan</dt>
            <dd className="mt-0.5 flex items-center gap-2 font-medium capitalize text-slate-800">
              <span>{currentPlan}</span>
              <span className="badge bg-slate-100 text-slate-700 capitalize">
                {tenant?.status ?? session?.tenant.status}
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Trial status</dt>
            <dd className="mt-0.5 text-slate-800">{tenant ? trialLabel : 'Loading…'}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Subscription</dt>
            <dd className="mt-0.5 text-slate-800">
              {profile.isLoading ? (
                'Loading…'
              ) : subscription ? (
                <span>
                  <span className="capitalize">{subscription.status}</span> ·{' '}
                  <span className="capitalize">{subscription.planKey}</span> (
                  {money(subscription.amountCents)})
                  {subscription.currentPeriodEnd
                    ? ` · renews ${formatDate(subscription.currentPeriodEnd)}`
                    : ''}
                </span>
              ) : (
                'No active subscription'
              )}
            </dd>
          </div>
        </dl>

        {limits ? (
          <div className="border-t border-slate-100 pt-3">
            <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Usage limits</h3>
            <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-md bg-slate-50 px-3 py-2">
                <dt className="text-xs text-slate-500">Max parts</dt>
                <dd className="text-base font-semibold text-slate-800">{limits.maxParts.toLocaleString()}</dd>
              </div>
              <div className="rounded-md bg-slate-50 px-3 py-2">
                <dt className="text-xs text-slate-500">Max musicians</dt>
                <dd className="text-base font-semibold text-slate-800">
                  {limits.maxMusicians.toLocaleString()}
                </dd>
              </div>
              <div className="rounded-md bg-slate-50 px-3 py-2">
                <dt className="text-xs text-slate-500">Max songs</dt>
                <dd className="text-base font-semibold text-slate-800">{limits.maxSongs.toLocaleString()}</dd>
              </div>
              <div className="rounded-md bg-slate-50 px-3 py-2">
                <dt className="text-xs text-slate-500">Max seats</dt>
                <dd className="text-base font-semibold text-slate-800">{limits.maxSeats.toLocaleString()}</dd>
              </div>
            </dl>
          </div>
        ) : null}
      </section>

      {/* Security */}
      <section className="card space-y-4">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-base font-semibold">Security</h2>
        </div>

        <form className="space-y-3" onSubmit={handlePasswordSubmit}>
          <div>
            <label className="label" htmlFor="current-password">
              Current password
            </label>
            <input
              id="current-password"
              type="password"
              className="input"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="new-password">
                New password
              </label>
              <input
                id="new-password"
                type="password"
                className="input"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={12}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="confirm-password">
                Confirm new password
              </label>
              <input
                id="confirm-password"
                type="password"
                className="input"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={12}
                required
              />
            </div>
          </div>
          <p className="hint">
            Use at least 12 characters with upper case, lower case, and a digit. Changing your password
            invalidates all other active sessions.
          </p>

          {passwordError ? (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
              {passwordError}
            </div>
          ) : null}
          {passwordMessage ? (
            <div className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">
              {passwordMessage}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="submit"
              className="btn-primary"
              disabled={changePassword.isPending || !currentPassword || !newPassword || !confirmPassword}
            >
              {changePassword.isPending ? 'Updating…' : 'Change password'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void signOut()}
            >
              Sign out
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
