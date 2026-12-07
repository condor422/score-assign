import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { GroupPicker } from '../components/GroupPicker';
import { alignRankings, GroupRankings, type RankingsByGroup } from '../components/GroupRankings';
import { InstrumentRanker } from '../components/InstrumentRanker';
import { MusicianCard } from '../components/MusicianCard';
import { useCurrentProgram } from '../lib/program';
import type { Group, Instrument, Musician } from '../lib/types';

export function MusiciansPage(): JSX.Element {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emptyForm = {
    name: '',
    email: '',
    phone: '',
    ranked: [] as string[],
    groupIds: [] as string[],
    rankings: {} as RankingsByGroup,
  };
  const [form, setForm] = useState(emptyForm);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { program } = useCurrentProgram();
  const musiciansKey = ['musicians', program?.id ?? null];

  const instruments = useQuery({
    queryKey: ['instruments'],
    queryFn: () => api<Instrument[]>('/instruments'),
  });
  // Assigned-part counts are for the current program.
  const musicians = useQuery({
    queryKey: musiciansKey,
    queryFn: () => api<Musician[]>(program ? `/musicians?seasonId=${program.id}` : '/musicians'),
  });
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api<Group[]>('/groups') });

  const add = useMutation({
    mutationFn: () =>
      api<{ id: string }>('/musicians', {
        method: 'POST',
        body: {
          name: form.name,
          email: form.email,
          ...(form.phone ? { phone: form.phone } : {}),
          instruments: form.groupIds.length > 0 ? [] : toRanking(form.ranked),
          groupIds: form.groupIds,
          groupPreferences: form.groupIds.map((groupId) => ({
            groupId,
            instruments: toRanking(form.rankings[groupId] ?? []),
          })),
        },
      }),
    onSuccess: () => {
      setForm(emptyForm);
      setOpen(false);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['musicians'] });
      void queryClient.invalidateQueries({ queryKey: ['usage'] });
    },
    onError: (caught) =>
      setError(caught instanceof ApiError ? caught.message : 'Could not add that musician'),
  });

  const selectedGroups = (groups.data ?? []).filter((g) => form.groupIds.includes(g.id));
  const canSave =
    selectedGroups.length > 0
      ? selectedGroups.every((g) => (form.rankings[g.id] ?? []).length > 0)
      : form.ranked.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Musicians</h1>
          <p className="hint">
            Registrations arrive here automatically. Add anyone who signed up on paper.
          </p>
        </div>
        <button className="btn-primary" type="button" onClick={() => setOpen((prev) => !prev)}>
          {open ? 'Cancel' : 'Add musician'}
        </button>
      </div>

      {error ? (
        <div className="rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      {open ? (
        <form
          className="card space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate();
          }}
        >
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="label" htmlFor="m-name">
                Name
              </label>
              <input
                id="m-name"
                className="input"
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="m-email">
                Email
              </label>
              <input
                id="m-email"
                className="input"
                type="email"
                value={form.email}
                onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="m-phone">
                Phone
              </label>
              <input
                id="m-phone"
                className="input"
                value={form.phone}
                onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))}
              />
            </div>
          </div>
          {groups.data && groups.data.length > 0 ? (
            <div>
              <p className="label">Groups</p>
              <GroupPicker
                groups={groups.data}
                value={form.groupIds}
                onChange={(groupIds) =>
                  setForm((prev) => ({ ...prev, groupIds, rankings: alignRankings(prev.rankings, groupIds, []) }))
                }
              />
            </div>
          ) : null}
          <div>
            <p className="label">
              {selectedGroups.length > 0 ? 'Instruments for each group' : 'Instruments, most preferred first'}
            </p>
            {selectedGroups.length > 0 ? (
              <GroupRankings
                groups={selectedGroups}
                instruments={instruments.data ?? []}
                value={form.rankings}
                onChange={(rankings) => setForm((prev) => ({ ...prev, rankings }))}
              />
            ) : (
              <InstrumentRanker
                instruments={instruments.data ?? []}
                value={form.ranked}
                onChange={(ranked) => setForm((prev) => ({ ...prev, ranked }))}
              />
            )}
          </div>
          <button className="btn-primary" type="submit" disabled={add.isPending || !canSave}>
            Save musician
          </button>
        </form>
      ) : null}

      {musicians.data?.length === 0 ? (
        <p className="card text-sm text-slate-500">No musicians yet — share your intake form link.</p>
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {musicians.data?.map((musician) => (
            <MusicianCard
              key={musician.id}
              musician={musician}
              instruments={instruments.data ?? []}
              groups={groups.data ?? []}
              expanded={expandedId === musician.id}
              onToggle={() => setExpandedId((id) => (id === musician.id ? null : musician.id))}
              onSaved={() => void queryClient.invalidateQueries({ queryKey: ['musicians'] })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const toRanking = (list: string[]) => list.map((instrumentId, index) => ({ instrumentId, rank: index + 1 }));
