import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { Logo } from '../components/Logo';

export function ForgotPasswordPage(): JSX.Element {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: { email } });
      setSent(true);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not send the reset email');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-maroon px-4 py-10">
      <Logo className="h-40" />
      <div className="card w-full max-w-sm space-y-4">
        <h1 className="text-lg font-semibold">Reset your password</h1>
        {sent ? (
          <p className="text-sm text-slate-700">
            If an account exists for <strong>{email}</strong>, we sent a link to reset its password. The link works
            for one hour.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <p className="hint">Enter your email and we will send you a reset link.</p>
            <div>
              <label className="label" htmlFor="forgot-email">
                Email
              </label>
              <input
                id="forgot-email"
                className="input"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            {error ? <p className="text-sm text-red-600">{error}</p> : null}
            <button className="btn-primary w-full" type="submit" disabled={busy}>
              {busy ? 'Sending…' : 'Send reset link'}
            </button>
          </form>
        )}
        <p className="hint">
          <Link className="underline" to="/sign-in">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
