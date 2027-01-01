import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useSession } from '../auth/SessionContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ChevronIcon, TrashIcon } from '../components/Icons';
import { SongFiles, type SongFilePartTag } from '../components/SongFiles';
import { ApiError, api } from '../lib/api';
import type { Instrument, LibraryPart, LibrarySong } from '../lib/types';

type Difficulty = LibraryPart['difficulty'];

const difficultyLabel: Record<Difficulty, string> = {
  easier: 'Easier',
  moderate: 'Moderate',
  challenging: 'Challenging',
};

function playersNeeded(part: Pick<LibraryPart, 'minPlayers' | 'maxPlayers'>): string {
  return part.minPlayers === part.maxPlayers ? String(part.minPlayers) : `${part.minPlayers}–${part.maxPlayers}`;
}

interface LibrarySongCardProps {
  song: LibrarySong;
  instruments: Instrument[];
  expanded: boolean;
  canManageLibrary: boolean;
  canViewFiles: boolean;
  onToggle(): void;
  onChanged(): Promise<void>;
}

function LibrarySongCard({
  song,
  instruments,
  expanded,
  canManageLibrary,
  canViewFiles,
  onToggle,
  onChanged,
}: LibrarySongCardProps): JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [meta, setMeta] = useState({
    title: song.title,
    composer: song.composer ?? '',
    arranger: song.arranger ?? '',
    notes: song.notes ?? '',
  });
  const [partForm, setPartForm] = useState({
    instrumentId: instruments[0]?.id ?? '',
    partNumber: 1,
    difficulty: 'moderate' as Difficulty,
    minPlayers: 1,
    maxPlayers: 1,
  });

  useEffect(() => {
    setMeta({
      title: song.title,
      composer: song.composer ?? '',
      arranger: song.arranger ?? '',
      notes: song.notes ?? '',
    });
  }, [song.title, song.composer, song.arranger, song.notes]);

  useEffect(() => {
    if (!partForm.instrumentId && instruments[0]?.id) {
      setPartForm((prev) => ({ ...prev, instrumentId: instruments[0]!.id }));
    }
  }, [instruments, partForm.instrumentId]);

  const instrumentById = useMemo(
    () => new Map(instruments.map((inst) => [inst.id, inst.name])),
    [instruments],
  );

  const filePartTags: SongFilePartTag[] = useMemo(
    () =>
      song.parts.map((p) => ({
        id: `${p.instrumentId}:${p.partNumber}`,
        instrumentId: p.instrumentId,
        instrumentName: instrumentById.get(p.instrumentId) ?? 'Instrument',
        partNumber: p.partNumber,
        partLabel: p.partLabel,
      })),
    [song.parts, instrumentById],
  );

  const fail = (caught: unknown): void =>
    setError(caught instanceof ApiError ? caught.message : 'Something went wrong');

  const saveMeta = useMutation({
    mutationFn: () =>
      api<LibrarySong>(`/library/songs/${song.id}`, {
        method: 'PATCH',
        body: {
          title: meta.title.trim(),
          composer: meta.composer.trim() || null,
          arranger: meta.arranger.trim() || null,
          notes: meta.notes.trim() || null,
        },
      }),
    onSuccess: async () => {
      setError(null);
      await onChanged();
    },
    onError: fail,
  });

  const saveParts = useMutation({
    mutationFn: (parts: Omit<LibraryPart, 'partLabel'>[]) =>
      api<LibrarySong>(`/library/songs/${song.id}`, {
        method: 'PATCH',
        body: { parts },
      }),
    onSuccess: async () => {
      setError(null);
      await onChanged();
    },
    onError: fail,
  });

  const deleteSong = useMutation({
    mutationFn: () => api(`/library/songs/${song.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setConfirmDelete(false);
      setError(null);
      await onChanged();
    },
    onError: (caught) => {
      setConfirmDelete(false);
      fail(caught);
    },
  });

  function handleAddPart(event: React.FormEvent): void {
    event.preventDefault();
    if (!partForm.instrumentId) return;
    if (partForm.maxPlayers < partForm.minPlayers) {
      setError('Max players cannot be lower than min players.');
      return;
    }
    const existing = song.parts.map((p) => ({
      instrumentId: p.instrumentId,
      partNumber: p.partNumber,
      difficulty: p.difficulty,
      minPlayers: p.minPlayers,
      maxPlayers: p.maxPlayers,
      notes: p.notes ?? null,
    }));
    saveParts.mutate([
      ...existing,
      {
        instrumentId: partForm.instrumentId,
        partNumber: partForm.partNumber,
        difficulty: partForm.difficulty,
        minPlayers: partForm.minPlayers,
        maxPlayers: partForm.maxPlayers,
        notes: null,
      },
    ]);
  }

  function handleRemovePart(target: LibraryPart): void {
    const next = song.parts
      .filter((p) => !(p.instrumentId === target.instrumentId && p.partNumber === target.partNumber))
      .map((p) => ({
        instrumentId: p.instrumentId,
        partNumber: p.partNumber,
        difficulty: p.difficulty,
        minPlayers: p.minPlayers,
        maxPlayers: p.maxPlayers,
        notes: p.notes ?? null,
      }));
    saveParts.mutate(next);
  }

  const subtitle = [song.composer, song.arranger ? `arr. ${song.arranger}` : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className={clsx('card p-0', expanded && 'md:col-span-2 xl:col-span-3')}>
      <button
        type="button"
        className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-champagne/20"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <div className="min-w-0">
          <h3 className="truncate font-semibold text-charcoal">{song.title}</h3>
          {subtitle ? <p className="truncate text-xs text-slate-500">{subtitle}</p> : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
            <span className="badge bg-slate-100 text-slate-700">
              {song.parts.length} {song.parts.length === 1 ? 'part' : 'parts'}
            </span>
            <span className="badge bg-teal/10 text-teal">
              Used in {song.usedBy} {song.usedBy === 1 ? 'program' : 'programs'}
            </span>
          </div>
        </div>
        <ChevronIcon className={clsx('mt-1 h-4 w-4 shrink-0 text-slate-400 transition', expanded && 'rotate-180')} />
      </button>

      {expanded ? (
        <div className="space-y-4 border-t border-slate-200 px-4 pb-4 pt-3">
          {error ? (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </div>
          ) : null}

          {canManageLibrary ? (
            <form
              className="grid gap-3 md:grid-cols-3"
              onSubmit={(event) => {
                event.preventDefault();
                saveMeta.mutate();
              }}
            >
              <div>
                <label className="label" htmlFor={`lib-title-${song.id}`}>
                  Title
                </label>
                <input
                  id={`lib-title-${song.id}`}
                  className="input"
                  value={meta.title}
                  onChange={(e) => setMeta((prev) => ({ ...prev, title: e.target.value }))}
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor={`lib-composer-${song.id}`}>
                  Composer
                </label>
                <input
                  id={`lib-composer-${song.id}`}
                  className="input"
                  value={meta.composer}
                  onChange={(e) => setMeta((prev) => ({ ...prev, composer: e.target.value }))}
                />
              </div>
              <div>
                <label className="label" htmlFor={`lib-arranger-${song.id}`}>
                  Arranger
                </label>
                <input
                  id={`lib-arranger-${song.id}`}
                  className="input"
                  value={meta.arranger}
                  onChange={(e) => setMeta((prev) => ({ ...prev, arranger: e.target.value }))}
                />
              </div>
              <div className="md:col-span-3">
                <label className="label" htmlFor={`lib-notes-${song.id}`}>
                  Notes
                </label>
                <textarea
                  id={`lib-notes-${song.id}`}
                  className="input"
                  rows={2}
                  value={meta.notes}
                  onChange={(e) => setMeta((prev) => ({ ...prev, notes: e.target.value }))}
                />
              </div>
              <div className="md:col-span-3">
                <button className="btn-primary" type="submit" disabled={saveMeta.isPending || !meta.title.trim()}>
                  {saveMeta.isPending ? 'Saving…' : 'Save details'}
                </button>
              </div>
            </form>
          ) : song.notes ? (
            <p className="text-sm text-slate-600">{song.notes}</p>
          ) : null}

          <div className="border-t border-slate-200 pt-3">
            <p className="label">Saved parts</p>
            <p className="hint mb-2">Copied into any program that adds this song from the library.</p>
            {song.parts.length === 0 ? (
              <p className="hint mb-2">No saved parts yet.</p>
            ) : (
              <div className="mb-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-1.5 pr-3">Instrument</th>
                      <th className="py-1.5 pr-3">Part</th>
                      <th className="py-1.5 pr-3">Difficulty</th>
                      <th className="py-1.5 pr-3">Players</th>
                      {canManageLibrary ? <th className="py-1.5 text-right">Actions</th> : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {song.parts.map((part) => (
                      <tr key={`${part.instrumentId}:${part.partNumber}`}>
                        <td className="py-1.5 pr-3">{instrumentById.get(part.instrumentId) ?? 'Instrument'}</td>
                        <td className="py-1.5 pr-3">{part.partLabel}</td>
                        <td className="py-1.5 pr-3">{difficultyLabel[part.difficulty]}</td>
                        <td className="py-1.5 pr-3">{playersNeeded(part)}</td>
                        {canManageLibrary ? (
                          <td className="py-1.5 text-right">
                            <button
                              type="button"
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                              aria-label={`Remove ${instrumentById.get(part.instrumentId) ?? 'Instrument'} ${part.partLabel}`}
                              title="Remove part"
                              disabled={saveParts.isPending}
                              onClick={() => handleRemovePart(part)}
                            >
                              <TrashIcon />
                            </button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {canManageLibrary && instruments.length > 0 ? (
              <form className="flex flex-wrap items-end gap-2" onSubmit={handleAddPart}>
                <div>
                  <label className="label" htmlFor={`lib-inst-${song.id}`}>
                    Instrument
                  </label>
                  <select
                    id={`lib-inst-${song.id}`}
                    className="input"
                    value={partForm.instrumentId}
                    onChange={(e) => setPartForm((prev) => ({ ...prev, instrumentId: e.target.value }))}
                  >
                    {instruments.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {inst.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor={`lib-partnum-${song.id}`}>
                    Part #
                  </label>
                  <input
                    id={`lib-partnum-${song.id}`}
                    className="input w-20"
                    type="number"
                    min={1}
                    max={99}
                    value={partForm.partNumber}
                    onChange={(e) => setPartForm((prev) => ({ ...prev, partNumber: Number(e.target.value) }))}
                  />
                </div>
                <div>
                  <label className="label" htmlFor={`lib-diff-${song.id}`}>
                    Difficulty
                  </label>
                  <select
                    id={`lib-diff-${song.id}`}
                    className="input"
                    value={partForm.difficulty}
                    onChange={(e) => setPartForm((prev) => ({ ...prev, difficulty: e.target.value as Difficulty }))}
                  >
                    {Object.entries(difficultyLabel).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor={`lib-min-${song.id}`}>
                    Min
                  </label>
                  <input
                    id={`lib-min-${song.id}`}
                    className="input w-16"
                    type="number"
                    min={1}
                    max={50}
                    value={partForm.minPlayers}
                    onChange={(e) => setPartForm((prev) => ({ ...prev, minPlayers: Number(e.target.value) }))}
                  />
                </div>
                <div>
                  <label className="label" htmlFor={`lib-max-${song.id}`}>
                    Max
                  </label>
                  <input
                    id={`lib-max-${song.id}`}
                    className="input w-16"
                    type="number"
                    min={1}
                    max={50}
                    value={partForm.maxPlayers}
                    onChange={(e) => setPartForm((prev) => ({ ...prev, maxPlayers: Number(e.target.value) }))}
                  />
                </div>
                <button className="btn-secondary" type="submit" disabled={saveParts.isPending}>
                  Add part
                </button>
              </form>
            ) : null}
          </div>

          {canViewFiles ? (
            <SongFiles librarySongId={song.id} parts={filePartTags} canEdit={canManageLibrary} />
          ) : null}

          {canManageLibrary ? (
            <div className="flex justify-end border-t border-slate-200 pt-3">
              <button
                type="button"
                className="btn-secondary text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={song.usedBy > 0 || deleteSong.isPending}
                title={
                  song.usedBy > 0
                    ? 'Remove this song from every program before deleting it from the library'
                    : 'Delete this song from the library'
                }
                onClick={() => setConfirmDelete(true)}
              >
                Delete from library
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title={`Delete “${song.title}” from the library?`}
          confirmLabel="Delete song"
          busy={deleteSong.isPending}
          onConfirm={() => deleteSong.mutate()}
          onCancel={() => setConfirmDelete(false)}
        >
          This permanently removes the library song and all of its uploaded part PDFs.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

export function LibraryPage(): JSX.Element {
  const { session } = useSession();
  const queryClient = useQueryClient();
  const role = session?.user.role;
  const canManageLibrary = Boolean(role && ['owner', 'admin', 'librarian'].includes(role));
  const canViewFiles = Boolean(role && role !== 'viewer');

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: '',
    composer: '',
    arranger: '',
    notes: '',
  });

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  const instruments = useQuery({
    queryKey: ['instruments'],
    queryFn: () => api<Instrument[]>('/instruments'),
  });

  const songs = useQuery({
    queryKey: ['library-songs', debouncedSearch],
    queryFn: () =>
      api<LibrarySong[]>(
        debouncedSearch
          ? `/library/songs?search=${encodeURIComponent(debouncedSearch)}`
          : '/library/songs',
      ),
  });

  const createSong = useMutation({
    mutationFn: () =>
      api<LibrarySong>('/library/songs', {
        method: 'POST',
        body: {
          title: form.title.trim(),
          ...(form.composer.trim() ? { composer: form.composer.trim() } : {}),
          ...(form.arranger.trim() ? { arranger: form.arranger.trim() } : {}),
          ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
          parts: [],
        },
      }),
    onSuccess: (created) => {
      setForm({ title: '', composer: '', arranger: '', notes: '' });
      setShowAddForm(false);
      setError(null);
      setExpandedId(created.id);
      void queryClient.invalidateQueries({ queryKey: ['library-songs'] });
    },
    onError: (caught) =>
      setError(caught instanceof ApiError ? caught.message : 'Could not add that library song'),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Music Library</h1>
          <p className="hint">
            Master catalog of songs, saved part templates, and part PDFs shared across programs.
          </p>
        </div>
        {canManageLibrary ? (
          <button
            className="btn-primary"
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
          >
            {showAddForm ? 'Cancel' : 'Add library song'}
          </button>
        ) : null}
      </div>

      {error ? (
        <div className="rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      {canManageLibrary && showAddForm ? (
        <form
          className="card space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            createSong.mutate();
          }}
        >
          <h2 className="text-sm font-semibold">New library song</h2>
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="label" htmlFor="new-lib-title">
                Title
              </label>
              <input
                id="new-lib-title"
                className="input"
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="new-lib-composer">
                Composer
              </label>
              <input
                id="new-lib-composer"
                className="input"
                value={form.composer}
                onChange={(e) => setForm((prev) => ({ ...prev, composer: e.target.value }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="new-lib-arranger">
                Arranger
              </label>
              <input
                id="new-lib-arranger"
                className="input"
                value={form.arranger}
                onChange={(e) => setForm((prev) => ({ ...prev, arranger: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="new-lib-notes">
              Notes
            </label>
            <textarea
              id="new-lib-notes"
              className="input"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
            />
          </div>
          <button
            className="btn-primary"
            type="submit"
            disabled={createSong.isPending || !form.title.trim()}
          >
            {createSong.isPending ? 'Adding…' : 'Save song'}
          </button>
        </form>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          type="search"
          className="input max-w-sm"
          placeholder="Search library by title…"
          aria-label="Search library by title"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <p className="hint">
          {songs.data ? `${songs.data.length} ${songs.data.length === 1 ? 'song' : 'songs'}` : ''}
        </p>
      </div>

      {songs.isLoading ? (
        <p className="text-sm text-slate-500">Loading library…</p>
      ) : songs.data?.length === 0 ? (
        <div className="card text-sm text-slate-500">
          {debouncedSearch
            ? `No library songs matching “${debouncedSearch}”.`
            : 'No songs in the library yet.'}
        </div>
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {songs.data?.map((song) => (
            <LibrarySongCard
              key={song.id}
              song={song}
              instruments={instruments.data ?? []}
              expanded={expandedId === song.id}
              canManageLibrary={canManageLibrary}
              canViewFiles={canViewFiles}
              onToggle={() => setExpandedId((id) => (id === song.id ? null : song.id))}
              onChanged={() => queryClient.invalidateQueries({ queryKey: ['library-songs'] })}
            />
          ))}
        </div>
      )}
    </div>
  );
}
