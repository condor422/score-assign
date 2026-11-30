import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../auth/SessionContext';
import { ApiError } from '../lib/api';
import { SESSION_IDLE_MINUTES } from '@score-assign/shared';
import { Logo } from '../components/Logo';

export function SignInPage(): JSX.Element {
  const { signIn, timedOut } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Sign in failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-maroon px-4 py-10">
      <Logo className="h-40" />
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4">
        <div>
          <h1 className="text-lg font-semibold">Sign in to ScoreAssign</h1>
          <p className="hint">Part assignment for flute choirs and ensembles.</p>
        </div>
        {timedOut ? (
          <p className="rounded bg-amber-50 p-2 text-sm text-amber-900" role="status">
            You were signed out after {SESSION_IDLE_MINUTES} minutes without activity. Sign in again
            to continue.
          </p>
        ) : null}
        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            className="input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        <button className="btn-primary w-full" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="hint">
          New here?{' '}
          <Link className="underline" to="/sign-up">
            Create a workspace
          </Link>
        </p>
      </form>
    </div>
  );
}
