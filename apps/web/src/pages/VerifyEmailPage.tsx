import { useEffect, useRef, useState } from 'react';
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
  const [busy, setBusy] = useState(Boolean(token));
  // The token is single-use, so StrictMode's double effect must not send it twice.
  const sent = useRef(false);

  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    verifyEmail({ token })
      .catch((caught) => {
        setError(caught instanceof ApiError ? caught.message : 'Could not verify your email');
      })
      .finally(() => setBusy(false));
  }, [token, verifyEmail]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-maroon px-4 py-10">
      <Logo className="h-40" />
      <div className="card w-full max-w-sm space-y-4">
        <h1 className="text-lg font-semibold">Confirm your email</h1>
        {busy ? (
          <p className="text-sm text-slate-600">Creating your workspace…</p>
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
