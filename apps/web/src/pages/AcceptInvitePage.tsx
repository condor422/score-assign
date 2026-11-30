import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSession } from '../auth/SessionContext';
import { ApiError } from '../lib/api';
import { clearLinkToken, readLinkToken } from '../lib/linkToken';
import { Logo } from '../components/Logo';

/** Landing page for the emailed team invitation link. */
export function AcceptInvitePage(): JSX.Element {
  const { acceptInvite } = useSession();
  const navigate = useNavigate();
  const [token] = useState(readLinkToken);
  useEffect(clearLinkToken, []);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await acceptInvite({ token, name, password });
      navigate('/', { replace: true });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not accept the invitation');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-maroon px-4 py-10">
      <Logo className="h-40" />
      {token ? (
        <form onSubmit={submit} className="card w-full max-w-md space-y-4">
          <div>
            <h1 className="text-lg font-semibold">Join your team</h1>
            <p className="hint">
              Set up your account to accept the invitation. If you already have a ScoreAssign account,
              the workspace is added to it and your existing password stays the same.
            </p>
          </div>
          <div>
            <label className="label" htmlFor="invite-name">
              Your name
            </label>
            <input
              id="invite-name"
              className="input"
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
            <p className="hint">At least 12 characters, with upper case, lower case and a digit.</p>
          </div>
          {error ? <p className="text-sm text-red-600">{error}</p> : null}
          <button className="btn-primary w-full" type="submit" disabled={busy}>
            {busy ? 'Joining…' : 'Accept invitation'}
          </button>
        </form>
      ) : (
        <div className="card w-full max-w-md space-y-2 text-center">
          <h1 className="text-lg font-semibold">Link not valid</h1>
          <p className="text-sm text-slate-600">
            This invitation link is incomplete. Open it again from the email, or ask for a new invitation.
          </p>
          <Link className="underline" to="/sign-in">
            Sign in
          </Link>
        </div>
      )}
    </div>
  );
}
