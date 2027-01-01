import { NavLink, Outlet, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import { roleLabels } from '@score-assign/shared';
import { useSession } from '../auth/SessionContext';
import type { HelpTopic } from '../lib/help';
import { AppFooter } from './AppFooter';
import { HelpButton } from './HelpButton';
import { Logo } from './Logo';
import { TrialBanner } from './TrialBanner';

const baseNavItems = [
  { to: '/', label: 'Overview' },
  { to: '/program', label: 'Program' },
  { to: '/library', label: 'Library' },
  { to: '/musicians', label: 'Musicians' },
  { to: '/assignments', label: 'Assignments' },
  { to: '/form', label: 'Intake form' },
  { to: '/billing', label: 'Plan' },
  { to: '/profile', label: 'Profile' },
];

const topicByPath: Record<string, HelpTopic> = {
  '/program': 'program',
  '/library': 'library',
  '/musicians': 'musicians',
  '/assignments': 'assignments',
  '/form': 'form',
  '/team': 'team',
  '/billing': 'billing',
  '/profile': 'profile',
  '/contact': 'contact',
  '/admin': 'admin',
};

export function AppLayout(): JSX.Element {
  const { session, signOut } = useSession();
  const { pathname } = useLocation();
  const role = session?.user.role;
  const isOwner = role === 'owner';
  const canManageTeam = role === 'owner' || role === 'admin';
  const navItems = [
    ...baseNavItems.filter((item) => item.to !== '/billing' || isOwner),
    ...(canManageTeam ? [{ to: '/team', label: 'Team' }] : []),
    ...(session?.user.isPlatformAdmin ? [{ to: '/admin', label: 'Admin' }] : []),
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b-2 border-gold bg-maroon text-ivory">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-4">
            <Logo className="h-14" />
            <div className="border-l border-gold/40 pl-4">
              <p className="text-sm font-semibold">{session?.tenant.name}</p>
              <p className="text-xs text-champagne/80">
                {session?.tenant.slug}.scoreassign.com · {role ? roleLabels[role] : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {session ? (
              <NavLink
                to="/profile"
                className={({ isActive }) =>
                  clsx(
                    'rounded-md px-3 py-1.5 text-right transition',
                    isActive ? 'bg-white/15 ring-1 ring-gold/60' : 'hover:bg-white/10',
                  )
                }
                title="Profile"
              >
                <p className="text-sm font-medium leading-tight text-ivory">{session.user.name}</p>
                <p className="text-xs leading-tight text-champagne/80">{session.user.email}</p>
              </NavLink>
            ) : null}
            <button
              type="button"
              className="btn border border-gold/60 text-champagne hover:bg-white/10"
              onClick={() => void signOut()}
            >
              Sign out
            </button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-7xl flex-wrap gap-1 px-4 pb-2 text-sm">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                clsx(
                  'rounded-md px-3 py-1.5',
                  isActive ? 'bg-gold font-medium text-maroon' : 'text-champagne/90 hover:bg-white/10',
                )
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        <TrialBanner />
        <Outlet />
      </main>
      <AppFooter />
      <HelpButton topic={topicByPath[pathname.replace(/\/+$/, '')] ?? 'overview'} />
    </div>
  );
}
