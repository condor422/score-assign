import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '../auth/SessionContext';
import { ApiError, api } from '../lib/api';
import { formatProgramDate } from '../lib/program';
import type { Group, Instrument, Season } from '../lib/types';
import { GroupPicker } from './GroupPicker';
import { TrashIcon } from './Icons';

interface Props {
  programs: Season[];
  program: Season | null;
  onSelect(id: string): void;
}

const dateInput = (value: string | null): string => (value ? value.slice(0, 10) : '');

/** Choose, create and edit programs, and manage the workspace's groups. */
export function ProgramSettings({ programs, program, onSelect }: Props): JSX.Element {
  const { session } = useSession();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ name: '', concertDate: '' });
  const [details, setDetails] = useState({ name: '', concertDate: '' });
  const [newGroup, setNewGroup] = useState('');
  const [newInstrument, setNewInstrument] = useState('');
  const canManageInstruments = session?.user.role === 'owner' || session?.user.role === 'admin';

  useEffect(() => {
    setDetails({ name: program?.name ?? '', concertDate: dateInput(program?.concertDate ?? null) });
  }, [program?.id, program?.name, program?.concertDate]);

  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api<Group[]>('/groups') });
  const instruments = useQuery({
    queryKey: ['instruments'],
    queryFn: () => api<Instrument[]>('/instruments'),
  });
  const fail = (caught: unknown): void =>
    setError(caught instanceof ApiError ? caught.message : 'Something went wrong');
  const refresh = (): void => {
    setError(null);
    void queryClient.invalidateQueries({ queryKey: ['seasons'] });
    void queryClient.invalidateQueries({ queryKey: ['songs'] });
  };

  const create = useMutation({
    mutationFn: () =>
      api<{ id: string }>('/seasons', {
        method: 'POST',
        body: {
          name: draft.name,
          ...(draft.concertDate ? { concertDate: draft.concertDate } : {}),
        },
      }),
    onSuccess: (created) => {
      setCreating(false);
      setDraft({ name: '', concertDate: '' });
      onSelect(created.id);
      refresh();
    },
    onError: fail,
  });

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/seasons/${program?.id}`, { method: 'PATCH', body }),
    onSuccess: refresh,
    onError: fail,
  });

  const addGroup = useMutation({
    mutationFn: () => api<Group>('/groups', { method: 'POST', body: { name: newGroup } }),
    onSuccess: () => {
      setNewGroup('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['groups'] });
    },
    onError: fail,
  });

  const deleteGroup = useMutation({
    mutationFn: (id: string) => api(`/groups/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['groups'] });
      void queryClient.invalidateQueries({ queryKey: ['musicians'] });
      refresh();
    },
    onError: fail,
  });

  const addInstrument = useMutation({
    mutationFn: () => api<Instrument>('/instruments', { method: 'POST', body: { name: newInstrument } }),
    onSuccess: () => {
      setNewInstrument('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['instruments'] });
    },
    onError: fail,
  });

  const deleteInstrument = useMutation({
    mutationFn: (id: string) => api(`/instruments/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['instruments'] });
      void queryClient.invalidateQueries({ queryKey: ['musicians'] });
    },
    onError: fail,
  });

  return (
    <div className="space-y-4">
      {error ? (
        <div className="rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800">{error}</div>
      ) : null}

      <div className="card space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[14rem] flex-1">
            <label className="label" htmlFor="program-select">
              Program
            </label>
            <select
              id="program-select"
              className="input"
              value={program?.id ?? ''}
              onChange={(e) => onSelect(e.target.value)}
            >
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {formatProgramDate(p.concertDate)}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="btn-secondary" onClick={() => setCreating((v) => !v)}>
            {creating ? 'Cancel' : 'New program'}
          </button>
        </div>

        {creating ? (
          <form
            className="grid gap-2 border-t border-slate-200 pt-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate();
            }}
          >
            <div>
              <label className="label" htmlFor="new-program-name">
                Program name
              </label>
              <input
                id="new-program-name"
                className="input"
                placeholder="Christmas 2026"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="new-program-date">
                Concert date
              </label>
              <input
                id="new-program-date"
                className="input"
                type="date"
                value={draft.concertDate}
                onChange={(e) => setDraft((d) => ({ ...d, concertDate: e.target.value }))}
              />
            </div>
            <button className="btn-primary" type="submit" disabled={create.isPending}>
              Create
            </button>
          </form>
        ) : null}

        {program ? (
          <div className="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-[1fr_12rem]">
            <div>
              <label className="label" htmlFor="program-name">
                Name
              </label>
              <input
                id="program-name"
                className="input"
                value={details.name}
                onChange={(e) => setDetails((d) => ({ ...d, name: e.target.value }))}
                onBlur={() => {
                  if (details.name.trim() && details.name !== program.name) update.mutate({ name: details.name });
                }}
              />
            </div>
            <div>
              <label className="label" htmlFor="program-date">
                Concert date
              </label>
              <input
                id="program-date"
                className="input"
                type="date"
                value={details.concertDate}
                onChange={(e) => {
                  setDetails((d) => ({ ...d, concertDate: e.target.value }));
                  update.mutate({ concertDate: e.target.value || null });
                }}
              />
            </div>
            <div className="sm:col-span-2">
              <span className="label">Groups performing</span>
              <GroupPicker
                groups={groups.data ?? []}
                value={program.groupIds}
                onChange={(groupIds) => update.mutate({ groupIds })}
                disabled={update.isPending}
              />
              <p className="hint mt-1">
                Leave every group off if this program doesn’t use groups; then anyone can be assigned.
              </p>
            </div>
          </div>
        ) : null}
      </div>

      <details className="card">
        <summary className="cursor-pointer text-sm font-semibold">Workspace groups ({groups.data?.length ?? 0})</summary>
        <p className="hint mt-2">
          Groups such as Chamber, Monday or Wednesday are shared by every program. Set who plays in each group
          on the Musicians page.
        </p>
        <ul className="mt-3 divide-y divide-slate-100">
          {groups.data?.map((group) => (
            <li key={group.id} className="flex items-center justify-between py-2 text-sm">
              <span>{group.name}</span>
              <button
                type="button"
                className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
                aria-label={`Delete ${group.name}`}
                title="Delete group"
                onClick={() => {
                  if (window.confirm(`Delete the ${group.name} group? It is removed from every musician, program and song.`)) {
                    deleteGroup.mutate(group.id);
                  }
                }}
              >
                <TrashIcon className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
        <form
          className="mt-2 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            addGroup.mutate();
          }}
        >
          <input
            className="input"
            aria-label="New group name"
            placeholder="New group name"
            value={newGroup}
            onChange={(e) => setNewGroup(e.target.value)}
            required
          />
          <button className="btn-primary" type="submit" disabled={addGroup.isPending}>
            Add group
          </button>
        </form>
      </details>

      <details className="card">
        <summary className="cursor-pointer text-sm font-semibold">
          Workspace instruments ({instruments.data?.length ?? 0})
        </summary>
        <p className="hint mt-2">
          Instruments appear on your intake form, musician rankings, and parts. An instrument in use by existing
          parts or library songs must be removed from those songs before it can be deleted.
        </p>
        <ul className="mt-3 divide-y divide-slate-100">
          {instruments.data?.map((instrument) => (
            <li key={instrument.id} className="flex items-center justify-between py-2 text-sm">
              <span>{instrument.name}</span>
              {canManageInstruments ? (
                <button
                  type="button"
                  className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
                  aria-label={`Delete ${instrument.name}`}
                  title="Delete instrument"
                  disabled={deleteInstrument.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Delete ${instrument.name}? Any musician rankings for this instrument will be removed.`,
                      )
                    ) {
                      deleteInstrument.mutate(instrument.id);
                    }
                  }}
                >
                  <TrashIcon className="h-4 w-4" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {canManageInstruments ? (
          <form
            className="mt-2 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              addInstrument.mutate();
            }}
          >
            <input
              className="input"
              aria-label="New instrument name"
              placeholder="New instrument name"
              value={newInstrument}
              onChange={(e) => setNewInstrument(e.target.value)}
              required
            />
            <button className="btn-primary" type="submit" disabled={addInstrument.isPending}>
              Add instrument
            </button>
          </form>
        ) : null}
      </details>
    </div>
  );
}
