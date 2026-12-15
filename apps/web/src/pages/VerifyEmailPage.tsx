import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useSession } from '../auth/SessionContext';
import { ApiError } from '../lib/api';
import { Logo } from '../components/Logo';
import { VerifyCodeForm } from '../components/VerifyCodeForm';

/** Target of the emailed verification link; falls back to typing the code. */
export function VerifyEmailPage(): JSX.Element {
  const { verifyEmail } = useSession();
  const [params] = useSearchParams();
  const token = params.get('token');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Confirmed with a click rather than on load, so a link opened by someone
  // who never signed up (or by a mail scanner) does not create a workspace.
  async function confirm(): Promise<void> {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await verifyEmail({ token });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not verify your email');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-maroon px-4 py-10">
      <Logo className="h-40" />
      <div className="card w-full max-w-sm space-y-4">
        <h1 className="text-lg font-semibold">Confirm your email</h1>
        {token && !error ? (
          <>
            <p className="hint">
              Confirm that you signed up for ScoreAssign to create your workspace. If you did not, ignore this
              page.
            </p>
            <button type="button" className="btn-primary w-full" onClick={() => void confirm()} disabled={busy}>
              {busy ? 'Creating your workspace…' : 'Confirm and create workspace'}
            </button>
          </>
        ) : (
          <>
            {error ? <p className="text-sm text-red-600">{error}</p> : null}
            <p className="hint">Enter the 6-digit code from your verification email.</p>
            <VerifyCodeForm />
          </>
        )}
        <p className="hint">
          <Link className="underline" to="/sign-up">
            Start over
          </Link>{' '}
          ·{' '}
          <Link className="underline" to="/sign-in">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
