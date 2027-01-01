import { Link } from 'react-router-dom';
import { useSession } from '../auth/SessionContext';

/** Surfaces the trial countdown and the free-tier fallback after it lapses. */
export function TrialBanner(): JSX.Element | null {
  const { session } = useSession();
  if (!session) return null;

  const { tenant } = session;
  const isOwner = session.user.role === 'owner';
  if (tenant.plan !== 'free' && tenant.status === 'active') return null;

  if (tenant.trialExpired) {
    return (
      <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        Your trial has ended. The free plan allows {tenant.limits.maxParts} parts and{' '}
        {tenant.limits.maxMusicians} musicians — your existing data is safe.
        {isOwner ? (
          <>
            {' '}
            <Link className="font-semibold underline" to="/billing">
              Upgrade from $12/month
            </Link>
          </>
        ) : null}
      </div>
    );
  }

  if (tenant.status === 'trialing' && tenant.trialEndsAt) {
    const days = Math.max(
      0,
      Math.ceil((new Date(tenant.trialEndsAt).getTime() - Date.now()) / 86_400_000),
    );
    return (
      <div className="mb-4 rounded-md border border-slate-300 bg-white px-4 py-3 text-sm">
        {days} day{days === 1 ? '' : 's'} left in your trial.
        {isOwner ? (
          <>
            {' '}
            <Link className="font-semibold underline" to="/billing">
              See plans
            </Link>
          </>
        ) : null}
      </div>
    );
  }

  return null;
}
