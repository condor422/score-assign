import { NavLink } from 'react-router-dom';
import clsx from 'clsx';
import pkg from '../../package.json';

export function AppFooter(): JSX.Element {
  const year = new Date().getFullYear();

  return (
    <footer className="mt-auto border-t border-slate-200 bg-white/60 text-xs text-slate-500">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>© {year} ScoreAssign</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span>v{pkg.version}</span>
        </div>
        <NavLink
          to="/contact"
          className={({ isActive }) =>
            clsx(
              'font-medium transition hover:text-maroon hover:underline',
              isActive ? 'text-maroon underline' : 'text-slate-600',
            )
          }
        >
          Contact us
        </NavLink>
      </div>
    </footer>
  );
}
