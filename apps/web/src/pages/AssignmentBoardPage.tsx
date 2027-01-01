import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useSession } from '../auth/SessionContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ChevronIcon, ListIcon } from '../components/Icons';
import { MusicianAssignmentGrid } from '../components/MusicianAssignmentGrid';
import { RosterGrid } from '../components/RosterGrid';
import { ApiError, api, apiBlob } from '../lib/api';
import { formatProgramDate, useCurrentProgram } from '../lib/program';
import type { Board, BoardAssignment, BoardPart, Group, Musician, RunStats, RunWarning } from '../lib/types';

const POOL_ID = 'pool';

/** Restrict mouse drags to the primary button so middle-button autoscroll cannot drag chips. */
class PrimaryMouseSensor extends MouseSensor {
  static override activators: typeof MouseSensor.activators = [
    {
      eventName: 'onMouseDown',
      handler: ({ nativeEvent: event }, { onActivation }) => {
        if (event.button !== 0) return false;
        onActivation?.({ event });
        return true;
      },
    },
  ];
}

/** Use the live viewport rect for the sticky roster so scrolling during a drag cannot shift its drop zone. */
const boardCollisionDetection: CollisionDetection = (args) => {
  const poolNode = args.droppableContainers.find((c) => c.id === POOL_ID)?.node.current;
  if (!poolNode) return pointerWithin(args);
  const rect = poolNode.getBoundingClientRect();
  const droppableRects = new Map(args.droppableRects);
  droppableRects.set(POOL_ID, {
    top: rect.top,
    bottom: rect.bottom,
    left: rect.left,
    right: rect.right,
    width: rect.width,
    height: rect.height,
  });
  return pointerWithin({ ...args, droppableRects });
};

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
  selected,
}: {
  label: string;
  dragId: string;
  data: DragData;
  locked?: boolean;
  confirmation?: BoardAssignment['confirmation'];
  /** Parts the musician holds, shown as a badge on roster chips. */
  count?: number;
  selected?: boolean;
}): JSX.Element {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: dragId, data });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={clsx(
        'flex cursor-grab select-none items-center gap-2 rounded-md border px-2 py-1.5 text-sm',
        isDragging ? 'opacity-30' : selected ? 'bg-champagne/40' : 'bg-white',
        selected
          ? 'border-maroon ring-2 ring-maroon/30'
          : locked
            ? 'border-amber-400'
            : 'border-slate-300',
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
  highlighted,
  onLock,
  onRemove,
  onGoToPartsList,
}: {
  part: BoardPart;
  highlighted: boolean;
  onLock(assignment: BoardAssignment): void;
  onRemove(assignment: BoardAssignment): void;
  onGoToPartsList(): void;
}): JSX.Element {
  const { setNodeRef, isOver } = useDroppable({ id: part.id });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const setCardRef = useCallback(
    (node: HTMLDivElement | null) => {
      cardRef.current = node;
      setNodeRef(node);
    },
    [setNodeRef],
  );
  useEffect(() => {
    if (!highlighted) return;
    const frame = window.requestAnimationFrame(() => {
      cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      cardRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [highlighted]);
  const short = part.assignments.length < part.minPlayers;

  return (
    <div
      ref={setCardRef}
      tabIndex={-1}
      className={clsx(
        'w-64 shrink-0 rounded-lg border p-3 transition-colors focus:outline-none',
        isOver
          ? 'border-ink bg-slate-50'
          : highlighted
            ? 'border-gold bg-amber-50/70 ring-2 ring-gold'
            : 'border-slate-200 bg-white',
      )}
    >
      <div className="mb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {part.instrumentName} {part.partLabel}
            </p>
            <p className="hint">{part.songTitle}</p>
          </div>
          <button
            type="button"
            className="shrink-0 rounded p-1 text-slate-400 hover:bg-champagne/50 hover:text-teal"
            aria-label={`Go to Parts List for ${part.instrumentName} ${part.partLabel}`}
            title="Go to Parts List"
            onClick={onGoToPartsList}
          >
            <ListIcon />
          </button>
        </div>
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
function Pool({
  board,
  selectedMusicianId,
  onSelectMusician,
  onOpenRosterGrid,
}: {
  board: Board;
  selectedMusicianId: string | null;
  onSelectMusician(musicianId: string): void;
  onOpenRosterGrid(): void;
}): JSX.Element {
  const { setNodeRef, isOver } = useDroppable({ id: POOL_ID });
  const idle = board.roster.filter((m) => m.assignedCount === 0).length;

  return (
    <div
      ref={setNodeRef}
      className={clsx(
        'sticky top-4 max-h-[calc(100vh-2rem)] w-64 shrink-0 self-start overflow-y-auto rounded-lg border p-3',
        isOver ? 'border-ink bg-slate-50' : 'border-slate-200 bg-slate-100',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">Roster ({board.roster.length})</p>
        <button
          type="button"
          className="btn-secondary px-2 py-0.5 text-xs"
          onClick={onOpenRosterGrid}
        >
          Roster Grid
        </button>
      </div>
      <p className="hint mb-2">
        Click a musician to view their parts. Drag onto a part to add it. Drop a part here to remove it.
        {idle > 0 ? ` ${idle} without a part.` : ''}
      </p>
      <div className="space-y-2">
        {board.roster.map((musician) => (
          <div
            key={musician.id}
            className="rounded-md"
            onClick={() => onSelectMusician(musician.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelectMusician(musician.id);
              }
            }}
          >
            <MusicianChip
              dragId={`pool-${musician.id}`}
              label={musician.name}
              count={musician.assignedCount}
              selected={selectedMusicianId === musician.id}
              data={{ assignmentId: null, musicianId: musician.id, musicianName: musician.name }}
            />
          </div>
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

function SongPanel({
  title,
  groupNames,
  parts,
  uncovered,
  expanded,
  highlightedPartId,
  locking,
  unassigning,
  onToggle,
  onLockAll,
  onUnassignAll,
  onLock,
  onRemove,
  onGoToPartsList,
}: {
  title: string;
  groupNames: string[];
  parts: BoardPart[];
  uncovered: Board['roster'];
  expanded: boolean;
  highlightedPartId: string | null;
  locking: boolean;
  unassigning: boolean;
  onToggle(): void;
  onLockAll(locked: boolean): void;
  onUnassignAll(): void;
  onLock(assignment: BoardAssignment): void;
  onRemove(assignment: BoardAssignment): void;
  onGoToPartsList(part: BoardPart): void;
}): JSX.Element {
  const filledParts = parts.filter((p) => p.assignments.length >= p.minPlayers).length;
  const totalParts = parts.length;
  const allAssignments = parts.flatMap((p) => p.assignments);
  const hasAssignments = allAssignments.length > 0;
  const allLocked = hasAssignments && allAssignments.every((a) => a.locked);

  return (
    <div className="card p-0">
      <div className="flex items-center justify-between gap-2 px-4 py-3 hover:bg-champagne/20">
        <button
          type="button"
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left"
          aria-expanded={expanded}
          onClick={onToggle}
        >
          <h2 className="font-semibold text-charcoal">{title}</h2>
          {groupNames.map((name) => (
            <span key={name} className="rounded-full bg-teal/10 px-2 py-0.5 text-xs font-medium text-teal">
              {name}
            </span>
          ))}
          <span
            className={clsx(
              'badge',
              filledParts < totalParts ? 'bg-red-100 text-red-800' : 'bg-green-100 text-green-800',
            )}
          >
            {filledParts}/{totalParts} filled
          </span>
          {uncovered.length > 0 ? (
            <span
              className="badge bg-amber-100 text-amber-800"
              title="Musicians in this song's groups with no part in it"
            >
              ⚠ {uncovered.length} {uncovered.length === 1 ? 'musician' : 'musicians'} uncovered
            </span>
          ) : (
            <span className="text-xs text-emerald-700" title="Everyone in this song's groups has a part">
              ✓ Everyone covered
            </span>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-2">
          {hasAssignments ? (
            <button
              type="button"
              className="btn-secondary px-2 py-1 text-xs"
              disabled={locking}
              onClick={() => onLockAll(!allLocked)}
            >
              {allLocked ? 'Unlock all' : 'Lock all'}
            </button>
          ) : null}
          <button
            type="button"
            className="rounded-md border border-red-300 bg-white px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!hasAssignments || unassigning}
            onClick={onUnassignAll}
          >
            Unassign All Parts
          </button>
          <button
            type="button"
            className="p-1 text-slate-400 hover:text-slate-600"
            aria-label={expanded ? `Collapse ${title}` : `Expand ${title}`}
            onClick={onToggle}
          >
            <ChevronIcon className={clsx('h-4 w-4 transition', expanded && 'rotate-180')} />
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="border-t border-slate-200 p-4">
          {uncovered.length > 0 ? (
            <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <span className="font-semibold">Uncovered in {title}:</span>{' '}
              {uncovered.map((m) => m.name).join(', ')}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-4">
            {parts.map((part) => (
              <PartColumn
                key={part.id}
                part={part}
                highlighted={highlightedPartId === part.id}
                onLock={onLock}
                onRemove={onRemove}
                onGoToPartsList={() => onGoToPartsList(part)}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AssignmentBoardPage(): JSX.Element {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [dragging, setDragging] = useState<DragData | null>(null);
  const [selectedMusicianId, setSelectedMusicianId] = useState<string | null>(null);
  const [rosterGridOpen, setRosterGridOpen] = useState(false);
  const [highlightedPartId, setHighlightedPartId] = useState<string | null>(null);
  const draggedRef = useRef(false);
  const [notice, setNotice] = useState<{ tone: 'warn' | 'info' | 'error'; text: string } | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const sensors = useSensors(
    useSensor(PrimaryMouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
  );

  const { programs, program, setProgramId } = useCurrentProgram();
  const seasonId = program?.id ?? null;

  const allGroups = useQuery({ queryKey: ['groups'], queryFn: () => api<Group[]>('/groups') });
  const programGroups = useMemo(
    () => (allGroups.data ?? []).filter((g) => program?.groupIds.includes(g.id)),
    [allGroups.data, program?.groupIds],
  );

  const board = useQuery({
    queryKey: ['board', seasonId],
    queryFn: () => api<Board>(`/seasons/${seasonId}/board`),
    enabled: Boolean(seasonId),
  });

  useEffect(() => {
    const targetSongId = searchParams.get('songId');
    const targetPartId = searchParams.get('partId');
    if (!targetSongId && !targetPartId) return;
    if (!board.data) return;

    const resolvedSongId =
      targetSongId ?? board.data.parts.find((p) => p.id === targetPartId)?.songId ?? null;
    if (resolvedSongId) {
      setCollapsedIds((prev) => {
        if (!prev.has(resolvedSongId)) return prev;
        const next = new Set(prev);
        next.delete(resolvedSongId);
        return next;
      });
    }
    if (targetPartId && board.data.parts.some((p) => p.id === targetPartId)) {
      setHighlightedPartId(targetPartId);
    }

    const next = new URLSearchParams(searchParams);
    next.delete('songId');
    next.delete('partId');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, board.data]);

  useEffect(() => {
    if (!highlightedPartId) return;
    const timer = window.setTimeout(() => setHighlightedPartId(null), 2500);
    return () => window.clearTimeout(timer);
  }, [highlightedPartId]);

  const { session } = useSession();
  const isDirector = Boolean(
    session?.user.role && ['owner', 'admin', 'director', 'assistant'].includes(session.user.role),
  );
  const musicians = useQuery({
    queryKey: ['musicians', seasonId],
    queryFn: () => api<Musician[]>(seasonId ? `/musicians?seasonId=${seasonId}` : '/musicians'),
    enabled: Boolean(seasonId),
  });

  const selectedRosterMusician = useMemo(
    () => board.data?.roster.find((m) => m.id === selectedMusicianId) ?? null,
    [board.data, selectedMusicianId],
  );
  const selectedMusicianDetail = useMemo(
    () => musicians.data?.find((m) => m.id === selectedMusicianId),
    [musicians.data, selectedMusicianId],
  );

  const handleSelectMusician = useCallback((musicianId: string): void => {
    if (draggedRef.current) return;
    setRosterGridOpen(false);
    setSelectedMusicianId((prev) => (prev === musicianId ? null : musicianId));
  }, []);

  const handleOpenRosterGrid = useCallback((): void => {
    setSelectedMusicianId(null);
    setRosterGridOpen(true);
  }, []);

  const handleCloseMusicianGrid = useCallback((): void => {
    setSelectedMusicianId(null);
  }, []);

  const handleCloseRosterGrid = useCallback((): void => {
    setRosterGridOpen(false);
  }, []);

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
    onSuccess: () => {
      invalidate();
      setNotice(null);
    },
  });

  const lock = useMutation({
    mutationFn: (input: { assignmentId: string; locked: boolean }) =>
      api(`/assignments/${input.assignmentId}/lock`, {
        method: 'POST',
        body: { locked: input.locked },
      }),
    onSuccess: invalidate,
  });

  const [pendingUnlockSong, setPendingUnlockSong] = useState<{
    songId: string;
    title: string;
  } | null>(null);

  const [pendingUnassignSong, setPendingUnassignSong] = useState<{
    songId: string;
    title: string;
  } | null>(null);

  const lockSong = useMutation({
    mutationFn: (input: { songId: string; locked: boolean }) =>
      api<{ updated: number; locked: boolean }>(`/seasons/${seasonId}/songs/${input.songId}/lock`, {
        method: 'POST',
        body: { locked: input.locked },
      }),
    onSuccess: () => {
      setPendingUnlockSong(null);
      invalidate();
    },
    onError: (error) =>
      setNotice({
        tone: 'error',
        text: error instanceof ApiError ? error.message : 'Could not update song locks',
      }),
  });

  const unassignSong = useMutation({
    mutationFn: (input: { songId: string; includeLocked: boolean }) =>
      api<{ deleted: number }>(`/seasons/${seasonId}/songs/${input.songId}/assignments`, {
        method: 'DELETE',
        body: { includeLocked: input.includeLocked },
      }),
    onSuccess: () => {
      setPendingUnassignSong(null);
      invalidate();
    },
    onError: (error) =>
      setNotice({
        tone: 'error',
        text: error instanceof ApiError ? error.message : 'Could not unassign parts',
      }),
  });

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'zip' | null>(null);

  async function downloadPrintedParts(format: 'csv' | 'zip'): Promise<void> {
    if (!seasonId) return;
    setExportMenuOpen(false);
    setExporting(format);
    try {
      const blob = await apiBlob(`/seasons/${seasonId}/printed-parts.${format}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `printed-parts.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setNotice({
        tone: 'error',
        text: error instanceof ApiError ? error.message : 'Could not export printed parts',
      });
    } finally {
      setExporting(null);
    }
  }

  const notify = useMutation({
    mutationFn: () => api<{ notified: number }>(`/seasons/${seasonId}/notify`, { method: 'POST' }),
    onSuccess: (result) =>
      setNotice({ tone: 'info', text: `Emailed ${result.notified} musician(s) their parts.` }),
  });

  const grouped = useMemo(() => {
    const map = new Map<string, BoardPart[]>();
    for (const part of board.data?.parts ?? []) {
      const bucket = map.get(part.songId) ?? [];
      bucket.push(part);
      map.set(part.songId, bucket);
    }
    return [...map.entries()].sort(([, a], [, b]) =>
      a[0]!.songTitle.localeCompare(b[0]!.songTitle),
    );
  }, [board.data]);

  const toggleSong = (songId: string): void => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(songId)) next.delete(songId);
      else next.add(songId);
      return next;
    });
  };

  const groupNamesFor = (songId: string): string[] => {
    const song = board.data?.songs.find((s) => s.id === songId);
    const ids = song?.groupIds ?? [];
    if (programGroups.length > 0) {
      const matched = programGroups.filter((g) => ids.includes(g.id));
      return matched.length === 0 || (programGroups.length > 1 && matched.length === programGroups.length)
        ? ['All groups']
        : matched.map((g) => g.name);
    }
    return (allGroups.data ?? []).filter((g) => ids.includes(g.id)).map((g) => g.name);
  };

  const allExpanded = grouped.every(([songId]) => !collapsedIds.has(songId));
  const allCollapsed = grouped.length > 0 && grouped.every(([songId]) => collapsedIds.has(songId));

  function handleDragStart(event: DragStartEvent): void {
    draggedRef.current = true;
    setDragging((event.active.data.current as DragData | undefined) ?? null);
  }

  function handleDragCancel(): void {
    setDragging(null);
    setTimeout(() => {
      draggedRef.current = false;
    }, 0);
  }

  function handleDragEnd(event: DragEndEvent): void {
    setDragging(null);
    setTimeout(() => {
      draggedRef.current = false;
    }, 0);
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
        <div className="flex flex-wrap gap-2">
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
          <div className="relative">
            <button
              className="btn-secondary"
              type="button"
              disabled={exporting !== null}
              aria-expanded={exportMenuOpen}
              onClick={() => setExportMenuOpen((open) => !open)}
            >
              {exporting ? `Exporting ${exporting.toUpperCase()}…` : 'Export Printed Parts List ▾'}
            </button>
            {exportMenuOpen ? (
              <div className="absolute right-0 z-20 mt-1 w-56 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
                <button
                  type="button"
                  className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-100"
                  onClick={() => void downloadPrintedParts('csv')}
                >
                  Download CSV list
                  <span className="block text-xs text-slate-500">Musician names and parts</span>
                </button>
                {isDirector ? (
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-100"
                    onClick={() => void downloadPrintedParts('zip')}
                  >
                    Download ZIP of PDFs
                    <span className="block text-xs text-slate-500">Part PDFs plus manifest CSV</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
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
          collisionDetection={boardCollisionDetection}
          onDragStart={handleDragStart}
          onDragCancel={handleDragCancel}
          onDragEnd={handleDragEnd}
        >
          <div className="flex gap-4 pb-4">
            <Pool
              board={board.data}
              selectedMusicianId={selectedMusicianId}
              onSelectMusician={handleSelectMusician}
              onOpenRosterGrid={handleOpenRosterGrid}
            />
            <div className="min-w-0 flex-1 space-y-3">
              {grouped.length > 0 ? (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-slate-500">
                    {grouped.length} {grouped.length === 1 ? 'song' : 'songs'} (sorted A–Z)
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn-secondary px-2.5 py-1 text-xs"
                      disabled={allExpanded}
                      onClick={() => setCollapsedIds(new Set())}
                    >
                      Expand all
                    </button>
                    <button
                      type="button"
                      className="btn-secondary px-2.5 py-1 text-xs"
                      disabled={allCollapsed}
                      onClick={() => setCollapsedIds(new Set(grouped.map(([id]) => id)))}
                    >
                      Collapse all
                    </button>
                  </div>
                </div>
              ) : null}
              {grouped.map(([songId, parts]) => (
                <SongPanel
                  key={songId}
                  title={parts[0]!.songTitle}
                  groupNames={groupNamesFor(songId)}
                  parts={parts}
                  uncovered={uncoveredMusicians(board.data!, songId, parts)}
                  expanded={!collapsedIds.has(songId)}
                  highlightedPartId={highlightedPartId}
                  locking={lockSong.isPending}
                  unassigning={unassignSong.isPending}
                  onToggle={() => toggleSong(songId)}
                  onLockAll={(nextLocked) => {
                    const hasLocked = parts.some((p) => p.assignments.some((a) => a.locked));
                    if (!nextLocked && hasLocked) {
                      setPendingUnlockSong({ songId, title: parts[0]!.songTitle });
                      return;
                    }
                    lockSong.mutate({ songId, locked: nextLocked });
                  }}
                  onUnassignAll={() => setPendingUnassignSong({ songId, title: parts[0]!.songTitle })}
                  onLock={(assignment) =>
                    lock.mutate({ assignmentId: assignment.id, locked: !assignment.locked })
                  }
                  onRemove={(assignment) => remove.mutate(assignment.id)}
                  onGoToPartsList={(part) =>
                    navigate(
                      `/program?songId=${encodeURIComponent(part.songId)}&partId=${encodeURIComponent(part.id)}`,
                    )
                  }
                />
              ))}
              {board.data.parts.length === 0 ? (
                <p className="hint py-4">Add songs and parts first.</p>
              ) : null}
            </div>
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

      {board.data && selectedRosterMusician ? (
        <MusicianAssignmentGrid
          musicianId={selectedRosterMusician.id}
          musicianName={selectedRosterMusician.name}
          musician={selectedMusicianDetail}
          instruments={board.data.instruments}
          parts={board.data.parts}
          onClose={handleCloseMusicianGrid}
        />
      ) : null}

      {board.data && rosterGridOpen ? (
        <RosterGrid
          roster={board.data.roster}
          musicians={musicians.data ?? []}
          instruments={board.data.instruments}
          programGroupIds={program?.groupIds ?? []}
          parts={board.data.parts}
          onClose={handleCloseRosterGrid}
        />
      ) : null}

      {pendingUnlockSong ? (
        <ConfirmDialog
          title={`Unlock ${pendingUnlockSong.title}?`}
          confirmLabel="Yes, Unlock"
          busy={lockSong.isPending}
          onConfirm={() => lockSong.mutate({ songId: pendingUnlockSong.songId, locked: false })}
          onCancel={() => setPendingUnlockSong(null)}
        >
          These parts have been manually locked, are you sure you want to unlock?
        </ConfirmDialog>
      ) : null}

      {pendingUnassignSong ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 px-4"
          role="presentation"
          onClick={() => setPendingUnassignSong(null)}
          onKeyDown={(event) => event.key === 'Escape' && setPendingUnassignSong(null)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="unassign-song-title"
            className="card w-full max-w-lg space-y-3"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="unassign-song-title" className="text-lg font-semibold">
              Unassign parts for {pendingUnassignSong.title}?
            </h2>
            <p className="text-sm text-slate-700">
              Remove part assignments for this song? Locked parts can be kept or cleared.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPendingUnassignSong(null)}
                autoFocus
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-md border border-red-300 bg-white px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                disabled={unassignSong.isPending}
                onClick={() =>
                  unassignSong.mutate({ songId: pendingUnassignSong.songId, includeLocked: false })
                }
              >
                Unassign Unlocked Parts
              </button>
              <button
                type="button"
                className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
                disabled={unassignSong.isPending}
                onClick={() =>
                  unassignSong.mutate({ songId: pendingUnassignSong.songId, includeLocked: true })
                }
              >
                Unassign All Parts
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
