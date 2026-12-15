import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { Logo } from '../components/Logo';

/** Target of the emailed reset link. */
export function ResetPasswordPage(): JSX.Element {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (password !== confirm) {
      setError('The passwords do not match');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password } });
      setDone(true);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not reset the password');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-maroon px-4 py-10">
      <Logo className="h-40" />
      <div className="card w-full max-w-sm space-y-4">
        <h1 className="text-lg font-semibold">Choose a new password</h1>
        {done ? (
          <p className="text-sm text-slate-700">
            Your password was changed and you were signed out everywhere.{' '}
            <Link className="underline" to="/sign-in">
              Sign in
            </Link>{' '}
            with the new password.
          </p>
        ) : !token ? (
          <p className="text-sm text-red-600">
            This reset link is incomplete.{' '}
            <Link className="underline" to="/forgot-password">
              Request a new one
            </Link>
            .
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="label" htmlFor="reset-password">
                New password
              </label>
              <input
                id="reset-password"
                className="input"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <p className="hint">At least 12 characters, with upper case, lower case and a digit.</p>
            </div>
            <div>
              <label className="label" htmlFor="reset-confirm">
                Confirm new password
              </label>
              <input
                id="reset-confirm"
                className="input"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
              />
            </div>
            {error ? (
              <p className="text-sm text-red-600">
                {error}{' '}
                <Link className="underline" to="/forgot-password">
                  Request a new link
                </Link>
              </p>
            ) : null}
            <button className="btn-primary w-full" type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Set new password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
