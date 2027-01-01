import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import clsx from 'clsx';
import { difficulties, experienceLevels } from '@score-assign/shared';
import { ApiError, api } from '../lib/api';
import type { Group, Instrument, InstrumentRanking, Musician } from '../lib/types';
import { GroupPicker } from './GroupPicker';
import { alignRankings, GroupRankings, type RankingsByGroup } from './GroupRankings';
import { InstrumentRanker } from './InstrumentRanker';
import { ChevronIcon, NoteIcon } from './Icons';

interface Props {
  musician: Musician;
  instruments: Instrument[];
  groups: Group[];
  expanded: boolean;
  onToggle(): void;
  onSaved(): void;
}

const experienceLabel: Record<string, string> = {
  intermediate: 'Intermediate',
  intermediate_advanced: 'Intermediate to Advanced',
  advanced: 'Advanced',
  collegiate: 'Collegiate',
  graduate_professional: 'Graduate / professional',
};

const difficultyLabel: Record<string, string> = {
  easier: 'Easier',
  moderate: 'Moderate',
  challenging: 'Challenging',
};

const ids = (ranking: InstrumentRanking[]): string[] =>
  [...ranking].sort((a, b) => a.rank - b.rank).map((p) => p.instrumentId);
const toRanking = (list: string[]): InstrumentRanking[] =>
  list.map((instrumentId, index) => ({ instrumentId, rank: index + 1 }));

function draftFrom(musician: Musician) {
  const fallback = ids(musician.instruments);
  const byGroup: RankingsByGroup = Object.fromEntries(
    musician.groupPreferences.map((p) => [p.groupId, ids(p.instruments)]),
  );
  return {
    groupIds: musician.groupIds,
    rankings: alignRankings(byGroup, musician.groupIds, fallback),
    fallback,
    willingToDouble: musician.willingToDouble,
    experienceLevel: musician.experienceLevel,
    difficultyPreference: musician.difficultyPreference,
    notes: musician.notes ?? '',
  };
}

/** A musician summary that expands into an editor, styled like SongCard. */
export function MusicianCard({ musician, instruments, groups, expanded, onToggle, onSaved }: Props): JSX.Element {
  const [draft, setDraft] = useState(() => draftFrom(musician));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!expanded) setDraft(draftFrom(musician));
  }, [musician, expanded]);

  const nameFor = (id: string): string => instruments.find((i) => i.id === id)?.name ?? 'Unknown';
  const memberOf = groups.filter((g) => musician.groupIds.includes(g.id));
  const firstChoice = (groupId: string): string | null => {
    const own = musician.groupPreferences.find((p) => p.groupId === groupId);
    const first = ids(own?.instruments ?? musician.instruments)[0];
    return first ? nameFor(first) : null;
  };
  const selectedGroups = groups.filter((g) => draft.groupIds.includes(g.id));

  const save = useMutation({
    mutationFn: () =>
      api(`/musicians/${musician.id}`, {
        method: 'PUT',
        body: {
          name: musician.name,
          email: musician.email,
          instruments: selectedGroups.length > 0 ? [] : toRanking(draft.fallback),
          groupIds: draft.groupIds,
          groupPreferences: selectedGroups
            .filter((g) => (draft.rankings[g.id] ?? []).length > 0)
            .map((g) => ({ groupId: g.id, instruments: toRanking(draft.rankings[g.id]!) })),
          willingToDouble: draft.willingToDouble,
          experienceLevel: draft.experienceLevel,
          difficultyPreference: draft.difficultyPreference,
          notes: draft.notes.trim() || null,
          maxAssignments: musician.maxAssignments,
          active: musician.active,
        },
      }),
    onSuccess: () => {
      setError(null);
      onSaved();
    },
    onError: (caught) => setError(caught instanceof ApiError ? caught.message : 'Could not save this musician'),
  });

  const missingRanking = selectedGroups.some((g) => (draft.rankings[g.id] ?? []).length === 0);
  const nothingRanked = selectedGroups.length === 0 && draft.fallback.length === 0;

  return (
    <div className={clsx('card p-0', expanded && 'md:col-span-2 xl:col-span-3')}>
      <button
        type="button"
        className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-champagne/20"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate font-semibold text-charcoal">{musician.name}</h3>
            {musician.notes?.trim() ? (
              <span
                className="shrink-0 text-amber-600"
                title={musician.notes}
                aria-label="Has notes"
              >
                <NoteIcon className="h-3.5 w-3.5" />
              </span>
            ) : null}
          </div>
          <p className="truncate text-xs text-slate-500">{musician.email}</p>
          {memberOf.length > 0 ? (
            <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
              {memberOf.map((g) => (
                <li key={g.id}>
                  <span className="rounded-full bg-teal/10 px-2 py-0.5 font-medium text-teal">{g.name}</span>{' '}
                  {firstChoice(g.id) ?? '—'}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-xs text-slate-700">
              {musician.instruments.length > 0 ? `1st choice: ${nameFor(ids(musician.instruments)[0]!)}` : 'No instruments'}
            </p>
          )}
          <p className="mt-1 text-xs text-slate-600">
            {musician.assignedCount} part{musician.assignedCount === 1 ? '' : 's'} assigned
          </p>
        </div>
        <ChevronIcon className={clsx('mt-1 h-4 w-4 shrink-0 text-slate-400 transition', expanded && 'rotate-180')} />
      </button>

      {expanded ? (
        <form
          className="space-y-4 border-t border-slate-200 px-4 pb-4 pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          {error ? (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>
          ) : null}
          {musician.phone ? <p className="text-sm text-slate-600">Phone: {musician.phone}</p> : null}
          {groups.length > 0 ? (
            <div>
              <p className="label">Groups</p>
              <GroupPicker
                groups={groups}
                value={draft.groupIds}
                onChange={(groupIds) =>
                  setDraft((prev) => ({
                    ...prev,
                    groupIds,
                    rankings: alignRankings(prev.rankings, groupIds, prev.fallback),
                  }))
                }
              />
            </div>
          ) : null}
          <div>
            <p className="label">Instruments per group</p>
            {selectedGroups.length > 0 ? (
              <GroupRankings
                groups={selectedGroups}
                instruments={instruments}
                value={draft.rankings}
                onChange={(rankings) => setDraft((prev) => ({ ...prev, rankings }))}
              />
            ) : (
              <InstrumentRanker
                instruments={instruments}
                value={draft.fallback}
                onChange={(fallback) => setDraft((prev) => ({ ...prev, fallback }))}
              />
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor={`double-${musician.id}`}>
                Willing to double
              </label>
              <select
                id={`double-${musician.id}`}
                className="input"
                value={draft.willingToDouble === null ? '' : String(draft.willingToDouble)}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    willingToDouble: e.target.value === '' ? null : e.target.value === 'true',
                  }))
                }
              >
                <option value="">Not specified</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor={`experience-${musician.id}`}>
                Experience
              </label>
              <select
                id={`experience-${musician.id}`}
                className="input"
                value={draft.experienceLevel ?? ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, experienceLevel: e.target.value || null }))}
              >
                <option value="">Not specified</option>
                {experienceLevels.map((level) => (
                  <option key={level} value={level}>
                    {experienceLabel[level] ?? level}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor={`difficulty-${musician.id}`}>
                Difficulty preference
              </label>
              <select
                id={`difficulty-${musician.id}`}
                className="input"
                value={draft.difficultyPreference ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, difficultyPreference: e.target.value || null }))
                }
              >
                <option value="">Not specified</option>
                {difficulties.map((level) => (
                  <option key={level} value={level}>
                    {difficultyLabel[level] ?? level}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor={`notes-${musician.id}`}>
              Notes
            </label>
            <textarea
              id={`notes-${musician.id}`}
              className="input min-h-20"
              value={draft.notes}
              onChange={(e) => setDraft((prev) => ({ ...prev, notes: e.target.value }))}
            />
          </div>
          <div className="flex items-center gap-3">
            <button className="btn-primary" type="submit" disabled={save.isPending || missingRanking || nothingRanked}>
              Save changes
            </button>
            {missingRanking ? <span className="hint">Rank at least one instrument for each group.</span> : null}
          </div>
        </form>
      ) : null}
    </div>
  );
}
