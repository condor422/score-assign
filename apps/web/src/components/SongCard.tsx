import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ApiError, api } from '../lib/api';
import type { BoardPart, Group, Instrument, Song } from '../lib/types';
import { ConfirmDialog } from './ConfirmDialog';
import { GroupPicker } from './GroupPicker';
import { SongFiles } from './SongFiles';
import { useSession } from '../auth/SessionContext';
import { ArrowUpRightIcon, ChevronIcon, GripIcon, PencilIcon, TrashIcon } from './Icons';

type Difficulty = BoardPart['difficulty'];

interface Props {
  programId: string;
  song: Song;
  parts: BoardPart[];
  instruments: Instrument[];
  /** Groups performing in the song's program. */
  groups: Group[];
  expanded: boolean;
  /** Part ID to scroll into view, focus, and briefly highlight. */
  focusedPartId?: string | null;
  onToggle(): void;
  /** Refetches parts after a change has been saved. */
  onChanged(): void;
}

interface Draft {
  instrumentId: string;
  partNumber: number;
  difficulty: Difficulty;
  minPlayers: number;
  maxPlayers: number;
}

const difficultyLabel: Record<Difficulty, string> = {
  easier: 'Easier',
  moderate: 'Moderate',
  challenging: 'Challenging',
};

function playersNeeded(part: Pick<BoardPart, 'minPlayers' | 'maxPlayers'>): string {
  return part.minPlayers === part.maxPlayers ? String(part.minPlayers) : `${part.minPlayers}–${part.maxPlayers}`;
}

function PartRow({
  song,
  part,
  instruments,
  editing,
  highlighted,
  onEdit,
  onCancel,
  onSave,
  onDelete,
  onGoToAssignments,
  saving,
}: {
  song: Song;
  part: BoardPart;
  instruments: Instrument[];
  editing: boolean;
  highlighted: boolean;
  onEdit(): void;
  onCancel(): void;
  onSave(draft: Draft): void;
  onDelete(): void;
  onGoToAssignments(): void;
  saving: boolean;
}): JSX.Element {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: part.id,
    disabled: editing,
  });
  const rowRef = useRef<HTMLTableRowElement | null>(null);
  const setRowRef = useCallback(
    (node: HTMLTableRowElement | null) => {
      rowRef.current = node;
      setNodeRef(node);
    },
    [setNodeRef],
  );
  useEffect(() => {
    if (!highlighted) return;
    const frame = window.requestAnimationFrame(() => {
      rowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      rowRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [highlighted]);
  const [draft, setDraft] = useState<Draft>({
    instrumentId: part.instrumentId,
    partNumber: part.partNumber,
    difficulty: part.difficulty,
    minPlayers: part.minPlayers,
    maxPlayers: part.maxPlayers,
  });
  useEffect(() => {
    if (editing) {
      setDraft({
        instrumentId: part.instrumentId,
        partNumber: part.partNumber,
        difficulty: part.difficulty,
        minPlayers: part.minPlayers,
        maxPlayers: part.maxPlayers,
      });
    }
    // Only reset the draft when editing starts, not on every refetch.
  }, [editing]);
  const invalid = draft.maxPlayers < draft.minPlayers;

  return (
    <tr
      ref={setRowRef}
      tabIndex={-1}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={clsx(
        // Shadows go on the cells: a filter on a table row renders a seam between cells.
        'bg-white focus:outline-none [&>td]:border-b-2 [&>td]:border-gold [&>td]:shadow-[0_4px_6px_-3px_rgba(34,37,42,0.35)] [&>td]:transition-colors [&>td:first-child]:rounded-l [&>td:first-child]:border-l-4 [&>td:first-child]:shadow-[-3px_4px_6px_-3px_rgba(34,37,42,0.35)] [&>td:last-child]:pr-2',
        highlighted && '[&>td]:bg-amber-50 [&>td:first-child]:border-l-teal',
        isDragging && 'relative z-10 [&>td]:bg-champagne/30',
      )}
    >
      <td className="w-8 py-2 pl-1">
        <button
          type="button"
          className={clsx(
            'touch-none rounded p-1 text-slate-400',
            editing ? 'cursor-not-allowed opacity-40' : 'cursor-grab hover:bg-slate-100 hover:text-charcoal',
          )}
          aria-label={`Reorder ${part.instrumentName} ${part.partLabel}`}
          disabled={editing}
          {...attributes}
          {...listeners}
        >
          <GripIcon />
        </button>
      </td>
      <td className="py-2 pr-2">{song.title}</td>
      {editing ? (
        <>
          <td className="py-1 pr-2">
            <select
              className="input py-1"
              aria-label="Instrument"
              value={draft.instrumentId}
              onChange={(e) => setDraft((d) => ({ ...d, instrumentId: e.target.value }))}
            >
              {instruments.map((instrument) => (
                <option key={instrument.id} value={instrument.id}>
                  {instrument.name}
                </option>
              ))}
            </select>
          </td>
          <td className="py-1 pr-2">
            <input
              className="input w-16 py-1"
              type="number"
              aria-label="Part number"
              min={1}
              max={99}
              value={draft.partNumber}
              onChange={(e) => setDraft((d) => ({ ...d, partNumber: Number(e.target.value) }))}
            />
          </td>
          <td className="py-1 pr-2">
            <select
              className="input py-1"
              aria-label="Difficulty"
              value={draft.difficulty}
              onChange={(e) => setDraft((d) => ({ ...d, difficulty: e.target.value as Difficulty }))}
            >
              {Object.entries(difficultyLabel).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </td>
          <td className="py-1 pr-2">
            <div className="flex items-center gap-1">
              <input
                className={clsx('input w-14 py-1', invalid && 'border-red-400')}
                type="number"
                aria-label="Minimum players"
                min={1}
                max={50}
                value={draft.minPlayers}
                onChange={(e) => setDraft((d) => ({ ...d, minPlayers: Number(e.target.value) }))}
              />
              <span className="text-slate-400">–</span>
              <input
                className={clsx('input w-14 py-1', invalid && 'border-red-400')}
                type="number"
                aria-label="Maximum players"
                min={1}
                max={50}
                value={draft.maxPlayers}
                onChange={(e) => setDraft((d) => ({ ...d, maxPlayers: Number(e.target.value) }))}
              />
            </div>
            {invalid ? <p className="mt-1 text-xs text-red-700">Max must be at least min.</p> : null}
          </td>
          <td className="py-1 text-right">
            <div className="flex justify-end gap-1">
              <button
                type="button"
                className="btn-primary px-2 py-1 text-xs"
                disabled={invalid || saving}
                onClick={() => onSave(draft)}
              >
                Save
              </button>
              <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={onCancel}>
                Cancel
              </button>
            </div>
          </td>
        </>
      ) : (
        <>
          <td className="py-2 pr-2">{part.instrumentName}</td>
          <td className="py-2 pr-2">{part.partLabel}</td>
          <td className="py-2 pr-2">{difficultyLabel[part.difficulty]}</td>
          <td className="py-2 pr-2">
            <div>{playersNeeded(part)}</div>
            {part.assignments.length > 0 ? (
              <div className="text-xs text-slate-500">
                {part.assignments.map((a) => a.musicianName).join(', ')}
              </div>
            ) : (
              <div className="text-xs text-slate-400">Not assigned</div>
            )}
          </td>
          <td className="py-2 text-right">
            <div className="flex justify-end gap-1">
              <button
                type="button"
                className="rounded p-1.5 text-slate-500 hover:bg-champagne/50 hover:text-teal"
                aria-label={`Go to Assignments for ${part.instrumentName} ${part.partLabel}`}
                title="Go to Assignments"
                onClick={onGoToAssignments}
              >
                <ArrowUpRightIcon />
              </button>
              <button
                type="button"
                className="rounded p-1.5 text-slate-500 hover:bg-champagne/50 hover:text-teal"
                aria-label={`Edit ${part.instrumentName} ${part.partLabel}`}
                title="Edit"
                onClick={onEdit}
              >
                <PencilIcon />
              </button>
              <button
                type="button"
                className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                aria-label={`Delete ${part.instrumentName} ${part.partLabel}`}
                title="Delete"
                onClick={onDelete}
              >
                <TrashIcon />
              </button>
            </div>
          </td>
        </>
      )}
    </tr>
  );
}

/** One song in the program; expands into its sortable part distribution. */
export function SongCard({
  programId,
  song,
  parts,
  instruments,
  groups,
  expanded,
  focusedPartId = null,
  onToggle,
  onChanged,
}: Props): JSX.Element {
  const navigate = useNavigate();
  const [order, setOrder] = useState(parts.map((p) => p.id));
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { session } = useSession();
  const role = session?.user.role;
  const isDirector = Boolean(role && ['owner', 'admin', 'director', 'assistant'].includes(role));
  const canViewFiles = Boolean(role && role !== 'viewer');
  const canManageLibrary = Boolean(role && ['owner', 'admin', 'librarian'].includes(role));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const songGroups = (song.groupIds ?? []).filter((id) => groups.some((g) => g.id === id));
  const updateGroups = useMutation({
    mutationFn: (groupIds: string[]) => api(`/songs/${song.id}`, { method: 'PATCH', body: { groupIds } }),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['songs'] });
    },
    onError: (caught: unknown) => setError(caught instanceof ApiError ? caught.message : 'Could not save groups'),
  });
  const partsKey = parts.map((p) => p.id).join(',');
  useEffect(() => setOrder(partsKey ? partsKey.split(',') : []), [partsKey]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const fail = (caught: unknown): void =>
    setError(caught instanceof ApiError ? caught.message : 'Something went wrong');

  const reorder = useMutation({
    mutationFn: (partIds: string[]) =>
      api(`/songs/${song.id}/part-order`, { method: 'PUT', body: { partIds } }),
    onSuccess: () => {
      setError(null);
      onChanged();
    },
    onError: (caught) => {
      setOrder(parts.map((p) => p.id));
      fail(caught);
    },
  });
  const update = useMutation({
    mutationFn: ({ id, draft }: { id: string; draft: Draft }) =>
      api(`/parts/${id}`, { method: 'PATCH', body: draft }),
    onSuccess: () => {
      setEditingId(null);
      setError(null);
      onChanged();
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/parts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      onChanged();
    },
    onError: fail,
  });

  const removeSong = useMutation({
    mutationFn: () => api(`/seasons/${programId}/songs/${song.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setConfirmRemove(false);
      void queryClient.invalidateQueries({ queryKey: ['songs'] });
      void queryClient.invalidateQueries({ queryKey: ['library-songs'] });
      onChanged();
    },
    onError: (caught) => {
      setConfirmRemove(false);
      fail(caught);
    },
  });
  const saveToLibrary = useMutation({
    mutationFn: () =>
      api(`/library/songs/${song.librarySongId}/parts`, { method: 'PUT', body: { fromSongId: song.id } }),
    onSuccess: () => {
      setError(null);
      setNotice('Saved these parts to the library. Programs that add this song from now on get them.');
      void queryClient.invalidateQueries({ queryKey: ['library-songs'] });
    },
    onError: fail,
  });

  const byId = new Map(parts.map((p) => [p.id, p]));
  const ordered = order.map((id) => byId.get(id)).filter((p): p is BoardPart => Boolean(p));
  const assigned = parts.reduce((sum, p) => sum + p.assignments.length, 0);
  const minNeeded = parts.reduce((sum, p) => sum + p.minPlayers, 0);

  function handleDragEnd(event: DragEndEvent): void {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const next = arrayMove(order, order.indexOf(String(active.id)), order.indexOf(String(over.id)));
    setOrder(next);
    reorder.mutate(next);
  }

  return (
    <div className={clsx('card p-0', expanded && 'md:col-span-2 xl:col-span-3')}>
      <button
        type="button"
        className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-champagne/20"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <div>
          <h3 className="font-semibold text-charcoal">{song.title}</h3>
          {song.composer ? <p className="text-xs text-slate-500">{song.composer}</p> : null}
          {groups.length > 0 ? (
            <p className="mt-1 flex flex-wrap gap-1">
              {(songGroups.length === 0 ? ['All groups'] : groups.filter((g) => songGroups.includes(g.id)).map((g) => g.name)).map(
                (name) => (
                  <span key={name} className="rounded-full bg-teal/10 px-2 py-0.5 text-xs font-medium text-teal">
                    {name}
                  </span>
                ),
              )}
            </p>
          ) : null}
          <p className="mt-1 text-xs text-slate-600">
            {parts.length} part{parts.length === 1 ? '' : 's'} · {minNeeded} player
            {minNeeded === 1 ? '' : 's'} needed · {assigned} assigned
          </p>
        </div>
        <ChevronIcon className={clsx('mt-1 h-4 w-4 shrink-0 text-slate-400 transition', expanded && 'rotate-180')} />
      </button>

      {expanded ? (
        <div className="border-t border-slate-200 px-4 pb-4 pt-2">
          {error ? (
            <div className="mb-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </div>
          ) : null}
          {groups.length > 0 ? (
            <div className="mb-3">
              <span className="label">Played by</span>
              <GroupPicker
                groups={groups}
                value={songGroups}
                onChange={(next) => updateGroups.mutate(next)}
                allLabel="All groups"
                disabled={updateGroups.isPending}
              />
            </div>
          ) : null}
          {ordered.length === 0 ? (
            <p className="py-3 text-sm text-slate-500">No parts yet. Use “Add parts” above.</p>
          ) : (
            <div className="overflow-x-auto">
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={order} strategy={verticalListSortingStrategy}>
                  <table className="w-full border-separate border-spacing-y-2 text-sm">
                    <thead className="text-left text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2">
                          <span className="sr-only">Reorder</span>
                        </th>
                        <th className="py-2">Song</th>
                        <th className="py-2">Instrument</th>
                        <th className="py-2">Part</th>
                        <th className="py-2">Difficulty</th>
                        <th className="py-2">Players</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ordered.map((part) => (
                        <PartRow
                          key={part.id}
                          song={song}
                          part={part}
                          instruments={instruments}
                          editing={editingId === part.id}
                          highlighted={focusedPartId === part.id}
                          saving={update.isPending}
                          onEdit={() => setEditingId(part.id)}
                          onCancel={() => setEditingId(null)}
                          onSave={(draft) => update.mutate({ id: part.id, draft })}
                          onGoToAssignments={() =>
                            navigate(
                              `/assignments?songId=${encodeURIComponent(song.id)}&partId=${encodeURIComponent(part.id)}`,
                            )
                          }
                          onDelete={() => {
                            if (
                              window.confirm(
                                `Delete ${part.instrumentName} ${part.partLabel} from “${song.title}”? Any players assigned to it are unassigned.`,
                              )
                            ) {
                              remove.mutate(part.id);
                            }
                          }}
                        />
                      ))}
                    </tbody>
                  </table>
                </SortableContext>
              </DndContext>
            </div>
          )}
          {song.librarySongId && canViewFiles ? (
            <SongFiles librarySongId={song.librarySongId} parts={parts} canEdit={canManageLibrary} />
          ) : null}
          {notice ? <p className="mt-3 text-sm text-emerald-700">{notice}</p> : null}
          {isDirector || canManageLibrary ? (
            <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-3">
              {song.librarySongId && canManageLibrary ? (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={saveToLibrary.isPending || parts.length === 0}
                  title="Make these parts the library version of this song"
                  onClick={() => saveToLibrary.mutate()}
                >
                  Save parts to library
                </button>
              ) : null}
              {isDirector ? (
                <button
                  type="button"
                  className="rounded-md border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
                  onClick={() => setConfirmRemove(true)}
                >
                  Remove from program
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {confirmRemove ? (
        <ConfirmDialog
          title={`Remove “${song.title}” from this program?`}
          confirmLabel="Remove song"
          busy={removeSong.isPending}
          onConfirm={() => removeSong.mutate()}
          onCancel={() => setConfirmRemove(false)}
        >
          <p>
            This deletes its {parts.length} part{parts.length === 1 ? '' : 's'} in this program
            {assigned > 0 ? (
              <>
                {' '}and <strong>{assigned} assignment{assigned === 1 ? '' : 's'}</strong>
              </>
            ) : null}
            . This cannot be undone.
          </p>
          <p className="mt-2">The song stays in your library with its PDFs, so you can add it again later.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
