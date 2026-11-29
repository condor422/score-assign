import clsx from 'clsx';
import logoUrl from '../assets/logo.png';

export function Logo({ className }: { className?: string }): JSX.Element {
  return <img src={logoUrl} alt="ScoreAssign" className={clsx('w-auto select-none', className)} />;
}
