import clsx from 'clsx';
import type { Group } from '../lib/types';

interface Props {
  groups: Group[];
  value: string[];
  onChange(next: string[]): void;
  /** When set, an empty selection is shown as this "everyone" chip. */
  allLabel?: string;
  disabled?: boolean;
}

/** Toggle chips for choosing any number of groups. */
export function GroupPicker({ groups, value, onChange, allLabel, disabled }: Props): JSX.Element {
  const selected = new Set(value);
  const chip = (active: boolean): string =>
    clsx(
      'rounded-full border px-3 py-1 text-xs font-medium transition',
      active
        ? 'border-teal bg-teal text-white'
        : 'border-slate-300 bg-white text-slate-700 hover:border-teal',
      disabled && 'cursor-not-allowed opacity-60',
    );

  if (groups.length === 0) return <p className="hint">No groups yet.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {allLabel ? (
        <button
          type="button"
          className={chip(value.length === 0)}
          aria-pressed={value.length === 0}
          disabled={disabled}
          onClick={() => onChange([])}
        >
          {allLabel}
        </button>
      ) : null}
      {groups.map((group) => (
        <button
          key={group.id}
          type="button"
          className={chip(selected.has(group.id))}
          aria-pressed={selected.has(group.id)}
          disabled={disabled}
          onClick={() =>
            onChange(
              selected.has(group.id) ? value.filter((id) => id !== group.id) : [...value, group.id],
            )
          }
        >
          {group.name}
        </button>
      ))}
    </div>
  );
}
