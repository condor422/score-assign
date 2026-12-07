import type { Group, Instrument } from '../lib/types';
import { InstrumentRanker } from './InstrumentRanker';

/** Instrument ids, most preferred first, for each group id. */
export type RankingsByGroup = Record<string, string[]>;

interface Props {
  /** The groups to rank for, in display order. */
  groups: Pick<Group, 'id' | 'name'>[];
  instruments: Pick<Instrument, 'id' | 'name'>[];
  value: RankingsByGroup;
  onChange(next: RankingsByGroup): void;
}

/** One drag-and-drop instrument ranking per group. */
export function GroupRankings({ groups, instruments, value, onChange }: Props): JSX.Element {
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.id} className="rounded-md border border-slate-200 p-3">
          <p className="mb-2 text-sm font-semibold">
            {group.name}
            <span className="ml-2 text-xs font-normal text-slate-500">most preferred first</span>
          </p>
          <InstrumentRanker
            instruments={instruments}
            value={value[group.id] ?? []}
            onChange={(next) => onChange({ ...value, [group.id]: next })}
          />
        </section>
      ))}
    </div>
  );
}

/** Keeps only the selected groups, starting a new group from `seed`. */
export function alignRankings(value: RankingsByGroup, groupIds: string[], seed: string[]): RankingsByGroup {
  return Object.fromEntries(groupIds.map((id) => [id, value[id] ?? seed]));
}
