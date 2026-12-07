import { useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ApiError, api } from '../lib/api';
import { formatProgramDate, useCurrentProgram } from '../lib/program';
import type { Board, BoardAssignment, BoardPart, RunStats, RunWarning } from '../lib/types';

const POOL_ID = 'pool';

interface DragData {
  assignmentId: string | null;
  musicianId: string;
  musicianName: string;
}

function MusicianChip({
  label,
  dragId,
  data,
  locked,
  confirmation,
  count,
}: {
  label: string;
  dragId: string;
  data: DragData;
  locked?: boolean;
  confirmation?: BoardAssignment['confirmation'];
  /** Parts the musician holds, shown as a badge on roster chips. */
  count?: number;
}): JSX.Element {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: dragId, data });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={clsx(
        'flex cursor-grab touch-none items-center gap-2 rounded-md border px-2 py-1.5 text-sm',
        isDragging ? 'opacity-30' : 'bg-white',
        locked ? 'border-amber-400' : 'border-slate-300',
      )}
    >
      <span className="flex-1 truncate">{label}</span>
      {locked ? <span title="Locked">🔒</span> : null}
      {confirmation === 'accepted' ? <span title="Confirmed">✓</span> : null}
      {confirmation === 'declined' ? <span title="Declined">✕</span> : null}
      {count !== undefined ? (
        <span
          title={`${count} part${count === 1 ? '' : 's'} held`}
          className={clsx(
            'min-w-[1.5rem] rounded-full px-1.5 text-center text-xs font-semibold',
            count === 0 ? 'bg-slate-200 text-slate-600' : 'bg-ink text-white',
          )}
        >
          {count}
        </span>
      ) : null}
    </div>
  );
}

function PartColumn({
  part,
  onLock,
  onRemove,
}: {
  part: BoardPart;
  onLock(assignment: BoardAssignment): void;
  onRemove(assignment: BoardAssignment): void;
}): JSX.Element {
  const { setNodeRef, isOver } = useDroppable({ id: part.id });
  const short = part.assignments.length < part.minPlayers;

  return (
    <div
      ref={setNodeRef}
      className={clsx(
        'w-64 shrink-0 rounded-lg border p-3',
        isOver ? 'border-ink bg-slate-50' : 'border-slate-200 bg-white',
      )}
    >
      <div className="mb-2">
        <p className="text-sm font-semibold">
          {part.instrumentName} {part.partLabel}
        </p>
        <p className="hint">{part.songTitle}</p>
        <p className="mt-1 flex items-center gap-2">
          <span className="badge bg-slate-100 text-slate-700">{part.difficulty}</span>
          <span
            className={clsx(
              'badge',
              short ? 'bg-red-100 text-red-800' : 'bg-green-100 text-green-800',
            )}
          >
            {part.assignments.length}/{part.maxPlayers}
          </span>
        </p>
      </div>
      <div className="space-y-2">
        {part.assignments.map((assignment) => (
          <div key={assignment.id} className="group">
            <MusicianChip
              dragId={assignment.id}
              label={assignment.musicianName}
              locked={assignment.locked}
              confirmation={assignment.confirmation}
              data={{
                assignmentId: assignment.id,
                musicianId: assignment.musicianId,
                musicianName: assignment.musicianName,
              }}
            />
            <div className="mt-0.5 hidden gap-2 px-1 text-xs text-slate-500 group-hover:flex">
              <button type="button" className="underline" onClick={() => onLock(assignment)}>
                {assignment.locked ? 'Unlock' : 'Lock'}
              </button>
              <button type="button" className="underline" onClick={() => onRemove(assignment)}>
                Remove
              </button>
            </div>
          </div>
        ))}
        {part.assignments.length === 0 ? (
          <p className="rounded border border-dashed border-slate-300 px-2 py-3 text-center text-xs text-slate-400">
            Drop a musician here
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The full roster: dragging from here always adds a part, never moves one. */
function Pool({ board }: { board: Board }): JSX.Element {
  const { setNodeRef, isOver } = useDroppable({ id: POOL_ID });
  const idle = board.roster.filter((m) => m.assignedCount === 0).length;

  return (
    <div
      ref={setNodeRef}
      className={clsx(
        'w-64 shrink-0 rounded-lg border p-3',
        isOver ? 'border-ink bg-slate-50' : 'border-slate-200 bg-slate-100',
      )}
    >
      <p className="text-sm font-semibold">Roster ({board.roster.length})</p>
      <p className="hint mb-2">
        Drag onto a part to add it. Drop a part here to remove it.
        {idle > 0 ? ` ${idle} without a part.` : ''}
      </p>
      <div className="space-y-2">
        {board.roster.map((musician) => (
          <MusicianChip
            key={musician.id}
            dragId={`pool-${musician.id}`}
            label={musician.name}
            count={musician.assignedCount}
            data={{ assignmentId: null, musicianId: musician.id, musicianName: musician.name }}
          />
        ))}
        {board.roster.length === 0 ? <p className="hint">No active musicians yet.</p> : null}
      </div>
    </div>
  );
}

/** Musicians in the song's groups who hold no part in it. */
function uncoveredMusicians(board: Board, songId: string, parts: BoardPart[]): Board['roster'] {
  const songGroups = board.songs.find((s) => s.id === songId)?.groupIds ?? [];
  const covered = new Set(parts.flatMap((p) => p.assignments.map((a) => a.musicianId)));
  return board.roster.filter(
    (m) =>
      !covered.has(m.id) &&
      (songGroups.length === 0 || m.groupIds.some((g) => songGroups.includes(g))),
  );
}

function SongHeader({
  title,
  uncovered,
}: {
  title: string;
  uncovered: Board['roster'];
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative mb-2 flex items-center gap-2">
      <h2 className="truncate text-sm font-semibold">{title}</h2>
      {uncovered.length > 0 ? (
        <button
          type="button"
          className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 hover:bg-amber-200"
          title="Musicians in this song's groups with no part in it"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          ⚠ {uncovered.length} without a part
        </button>
      ) : (
        <span className="text-xs text-emerald-700" title="Everyone in this song's groups has a part">
          ✓ Everyone covered
        </span>
      )}
      {open && uncovered.length > 0 ? (
        <div className="absolute left-0 top-full z-10 mt-1 w-64 rounded-md border border-amber-300 bg-white p-3 shadow-lg">
          <p className="mb-1 text-xs font-semibold text-amber-800">No part in {title}</p>
          <ul className="max-h-60 space-y-0.5 overflow-y-auto text-sm">
            {uncovered.map((m) => (
              <li key={m.id}>{m.name}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function AssignmentBoardPage(): JSX.Element {
  const queryClient = useQueryClient();
  const [dragging, setDragging] = useState<DragData | null>(null);
  const [notice, setNotice] = useState<{ tone: 'warn' | 'info' | 'error'; text: string } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const { programs, program, setProgramId } = useCurrentProgram();
  const seasonId = program?.id ?? null;

  const board = useQuery({
    queryKey: ['board', seasonId],
    queryFn: () => api<Board>(`/seasons/${seasonId}/board`),
    enabled: Boolean(seasonId),
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['board', seasonId] });
  };

  const describe = (warnings: RunWarning[]): void => {
    setNotice(
      warnings.length > 0
        ? { tone: 'warn', text: warnings.map((w) => w.message).join(' · ') }
        : null,
    );
  };

  const run = useMutation({
    mutationFn: () =>
      api<{ runId: string; stats: RunStats; warnings: RunWarning[] }>(`/seasons/${seasonId}/runs`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (result) => {
      invalidate();
      setNotice(
        result.warnings.length > 0
          ? { tone: 'warn', text: `${result.warnings.length} warning(s) — see below.` }
          : { tone: 'info', text: 'Every part is filled.' },
      );
    },
    onError: (error) =>
      setNotice({ tone: 'error', text: error instanceof ApiError ? error.message : 'Run failed' }),
  });

  const move = useMutation({
    mutationFn: (input: { assignmentId: string; partId: string; musicianId: string }) =>
      api<{ warnings: RunWarning[] }>(`/assignments/${input.assignmentId}`, {
        method: 'PATCH',
        body: { partId: input.partId, musicianId: input.musicianId },
      }),
    onSuccess: (result) => {
      invalidate();
      describe(result.warnings);
    },
    onError: (error) =>
      setNotice({ tone: 'error', text: error instanceof ApiError ? error.message : 'Move failed' }),
  });

  const place = useMutation({
    mutationFn: (input: { partId: string; musicianId: string }) =>
      api<{ warnings: RunWarning[] }>(`/seasons/${seasonId}/assignments`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: (result) => {
      invalidate();
      describe(result.warnings);
    },
    onError: (error) =>
      setNotice({ tone: 'error', text: error instanceof ApiError ? error.message : 'Could not place' }),
  });

  const remove = useMutation({
    mutationFn: (assignmentId: string) => api(`/assignments/${assignmentId}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });

  const lock = useMutation({
    mutationFn: (input: { assignmentId: string; locked: boolean }) =>
      api(`/assignments/${input.assignmentId}/lock`, {
        method: 'POST',
        body: { locked: input.locked },
      }),
    onSuccess: invalidate,
  });

  const notify = useMutation({
    mutationFn: () => api<{ notified: number; failed: string[] }>(`/seasons/${seasonId}/notify`, { method: 'POST' }),
    onSuccess: (result) =>
      setNotice(
        result.failed.length > 0
          ? {
              tone: 'warn',
              text: `Emailed ${result.notified} musician(s). Could not email: ${result.failed.join(', ')}.`,
            }
          : { tone: 'info', text: `Emailed ${result.notified} musician(s) their parts.` },
      ),
  });

  const grouped = useMemo(() => {
    const map = new Map<string, BoardPart[]>();
    for (const part of board.data?.parts ?? []) {
      const bucket = map.get(part.songId) ?? [];
      bucket.push(part);
      map.set(part.songId, bucket);
    }
    return [...map.entries()];
  }, [board.data]);

  function handleDragStart(event: DragStartEvent): void {
    setDragging((event.active.data.current as DragData | undefined) ?? null);
  }

  function handleDragEnd(event: DragEndEvent): void {
    setDragging(null);
    const data = event.active.data.current as DragData | undefined;
    const target = event.over?.id ? String(event.over.id) : null;
    if (!data || !target) return;

    if (target === POOL_ID) {
      if (data.assignmentId) remove.mutate(data.assignmentId);
      return;
    }
    if (data.assignmentId) {
      move.mutate({ assignmentId: data.assignmentId, partId: target, musicianId: data.musicianId });
    } else {
      place.mutate({ partId: target, musicianId: data.musicianId });
    }
  }

  if (!seasonId) return <p className="hint">Loading season…</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Assignments</h1>
          <p className="hint">
            Nothing is assigned until you run it. Drag a card to move a musician; locked cards survive a
            re-run.
          </p>
          {programs && programs.length > 1 ? (
            <select
              className="input mt-2 max-w-xs"
              aria-label="Program"
              value={program?.id ?? ''}
              onChange={(e) => setProgramId(e.target.value)}
            >
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {formatProgramDate(p.concertDate)}
                </option>
              ))}
            </select>
          ) : program ? (
            <p className="mt-1 text-sm text-slate-700">
              {program.name} — {formatProgramDate(program.concertDate)}
            </p>
          ) : null}
        </div>
        <div className="flex gap-2">
          <button className="btn-primary" type="button" disabled={run.isPending} onClick={() => run.mutate()}>
            {run.isPending ? 'Assigning…' : 'Assign parts now'}
          </button>
          <button
            className="btn-secondary"
            type="button"
            disabled={notify.isPending}
            onClick={() => notify.mutate()}
          >
            Email parts
          </button>
        </div>
      </div>

      {notice ? (
        <div
          className={clsx(
            'rounded-md border px-4 py-2 text-sm',
            notice.tone === 'error' && 'border-red-300 bg-red-50 text-red-800',
            notice.tone === 'warn' && 'border-amber-300 bg-amber-50 text-amber-900',
            notice.tone === 'info' && 'border-slate-300 bg-white text-slate-700',
          )}
        >
          {notice.text}
        </div>
      ) : null}

      {board.data?.lastRun ? (
        <div className="card">
          <p className="text-sm font-semibold">Last run</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-4">
            <div>
              <dt className="hint">Parts filled</dt>
              <dd>
                {board.data.lastRun.stats.partsFilled}/{board.data.lastRun.stats.partsTotal}
              </dd>
            </div>
            <div>
              <dt className="hint">Musicians placed</dt>
              <dd>
                {board.data.lastRun.stats.musiciansAssigned}/{board.data.lastRun.stats.musiciansConsidered}
              </dd>
            </div>
            <div>
              <dt className="hint">Parts per musician</dt>
              <dd>
                {board.data.lastRun.stats.minAssignmentsPerMusician}–
                {board.data.lastRun.stats.maxAssignmentsPerMusician} (avg{' '}
                {board.data.lastRun.stats.avgAssignmentsPerMusician})
              </dd>
            </div>
            <div>
              <dt className="hint">Got first choice</dt>
              <dd>{board.data.lastRun.stats.topPreferenceSatisfiedPct}%</dd>
            </div>
          </dl>
          {board.data.lastRun.warnings.length > 0 ? (
            <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-amber-800">
              {board.data.lastRun.warnings.map((warning, index) => (
                <li key={`${warning.code}-${index}`}>{warning.message}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {board.data ? (
        <DndContext
          sensors={sensors}
          collisionDetection={pointerWithin}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="flex gap-4 overflow-x-auto pb-4">
            <Pool board={board.data} />
            {grouped.map(([songId, parts]) => (
              <div key={songId} className="shrink-0">
                <SongHeader
                  title={parts[0]!.songTitle}
                  uncovered={uncoveredMusicians(board.data!, songId, parts)}
                />
                <div className="flex gap-4">
                {parts.map((part) => (
                  <PartColumn
                    key={part.id}
                    part={part}
                    onLock={(assignment) =>
                      lock.mutate({ assignmentId: assignment.id, locked: !assignment.locked })
                    }
                    onRemove={(assignment) => remove.mutate(assignment.id)}
                  />
                ))}
                </div>
              </div>
            ))}
            {board.data.parts.length === 0 ? (
              <p className="hint self-center">Add songs and parts first.</p>
            ) : null}
          </div>
          <DragOverlay>
            {dragging ? (
              <div className="rounded-md border border-ink bg-white px-2 py-1.5 text-sm shadow-lg">
                {dragging.musicianName}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      ) : null}
    </div>
  );
}
