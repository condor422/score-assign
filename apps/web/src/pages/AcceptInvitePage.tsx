import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { roleLabels, type TenantRole } from '@score-assign/shared';
import { useSession } from '../auth/SessionContext';
import { api, ApiError } from '../lib/api';
import { Logo } from '../components/Logo';

interface InvitePreview {
  email: string;
  tenantName: string;
  role: TenantRole;
  existingAccount: boolean;
}

/** Target of the emailed team invitation link (`/accept-invite?token=...`). */
export function AcceptInvitePage(): JSX.Element {
  const { acceptInvite } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token')?.trim() ?? '';

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(Boolean(token));

  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setLoadingPreview(false);
      return;
    }
    let cancelled = false;
    setLoadingPreview(true);
    setPreviewError(null);
    api<InvitePreview>('/auth/invite-preview', { method: 'POST', body: { token } })
      .then((data) => {
        if (!cancelled) setPreview(data);
      })
      .catch((caught) => {
        if (!cancelled) {
          setPreviewError(
            caught instanceof ApiError ? caught.message : 'This invitation is no longer valid',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!preview) return;
    if (!preview.existingAccount) {
      const trimmedName = name.trim();
      if (trimmedName.length < 2) {
        setError('Please enter your name (at least 2 characters)');
        return;
      }
      if (password !== confirm) {
        setError('The passwords do not match');
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await acceptInvite(
        preview.existingAccount
          ? { token, password }
          : { token, name: name.trim(), password },
      );
      navigate('/', { replace: true });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not accept this invitation');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-maroon px-4 py-10">
      <Logo className="h-40" />
      <div className="card w-full max-w-sm space-y-4">
        <h1 className="text-lg font-semibold">Accept workspace invitation</h1>
        {!token ? (
          <p className="text-sm text-red-600">
            This invitation link is incomplete. Ask your workspace owner or admin to send a new
            invitation, or{' '}
            <Link className="underline" to="/sign-in">
              sign in
            </Link>
            .
          </p>
        ) : loadingPreview ? (
          <p className="text-sm text-slate-500">Checking invitation…</p>
        ) : previewError || !preview ? (
          <p className="text-sm text-red-600">
            {previewError ?? 'This invitation is no longer valid.'} Ask your workspace owner or
            admin for a new invitation.
          </p>
        ) : (
          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
              <p>
                Join <span className="font-semibold">{preview.tenantName}</span> as{' '}
                <span className="font-semibold">{roleLabels[preview.role]}</span>
              </p>
              <p className="mt-1 text-xs text-slate-500">Account: {preview.email}</p>
            </div>

            {preview.existingAccount ? (
              <>
                <p className="hint">
                  An account already exists for {preview.email}. Enter your existing password to
                  join this workspace.
                </p>
                <div>
                  <label className="label" htmlFor="invite-password">
                    Existing password
                  </label>
                  <input
                    id="invite-password"
                    className="input"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
                <p className="hint">
                  <Link className="underline" to="/forgot-password">
                    Forgot your password?
                  </Link>
                </p>
              </>
            ) : (
              <>
                <p className="hint">
                  Enter your name and choose a password to create your account and join this
                  workspace.
                </p>
                <div>
                  <label className="label" htmlFor="invite-name">
                    Your name
                  </label>
                  <input
                    id="invite-name"
                    className="input"
                    type="text"
                    autoComplete="name"
                    minLength={2}
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="label" htmlFor="invite-password">
                    Password
                  </label>
                  <input
                    id="invite-password"
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <p className="hint">
                    At least 12 characters, with upper case, lower case and a digit.
                  </p>
                </div>
                <div>
                  <label className="label" htmlFor="invite-confirm">
                    Confirm password
                  </label>
                  <input
                    id="invite-confirm"
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    required
                  />
                </div>
              </>
            )}

            {error ? <p className="text-sm text-red-600">{error}</p> : null}
            <button className="btn-primary w-full" type="submit" disabled={busy}>
              {busy ? 'Joining workspace…' : 'Accept invitation'}
            </button>
          </form>
        )}
        <p className="hint">
          Already have access?{' '}
          <Link className="underline" to="/sign-in">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
