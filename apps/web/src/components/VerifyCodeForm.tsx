import { useState } from 'react';
import { useSession } from '../auth/SessionContext';
import { api, ApiError } from '../lib/api';

/** Lets someone who signed up type the emailed 6-digit code or ask for a new one. */
export function VerifyCodeForm({ initialEmail = '' }: { initialEmail?: string }): JSX.Element {
  const { verifyEmail } = useSession();
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await verifyEmail({ email, code: code.trim() });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not verify the code');
    } finally {
      setBusy(false);
    }
  }

  async function resend(): Promise<void> {
    setError(null);
    setNotice(null);
    try {
      await api('/auth/resend-verification', { method: 'POST', body: { email } });
      setNotice(`If a signup is waiting for ${email}, a new link and code are on the way.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not send a new code');
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {initialEmail ? null : (
        <div>
          <label className="label" htmlFor="verify-email">
            Email
          </label>
          <input
            id="verify-email"
            className="input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
      )}
      <div>
        <label className="label" htmlFor="verify-code">
          Verification code
        </label>
        <input
          id="verify-code"
          className="input tracking-widest"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="123456"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          required
        />
      </div>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {notice ? <p className="text-sm text-green-700">{notice}</p> : null}
      <button className="btn-primary w-full" type="submit" disabled={busy || code.length !== 6}>
        {busy ? 'Verifying…' : 'Verify and create workspace'}
      </button>
      <p className="hint">
        No email?{' '}
        <button type="button" className="underline" onClick={() => void resend()} disabled={!email}>
          Send a new code
        </button>
      </p>
    </form>
  );
}
