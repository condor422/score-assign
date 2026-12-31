import { useEffect, useMemo, useRef, type RefObject } from 'react';
import {
  buildAssignmentMatrix,
  buildSongColumns,
  formatMusicianSubtitle,
  type GridCellAssignment,
} from '../lib/assignmentGrid';
import type { BoardPart, Instrument, Musician } from '../lib/types';

export function useDialogFocusTrap(
  dialogRef: RefObject<HTMLDivElement>,
  closeRef: RefObject<HTMLButtonElement>,
  onClose: () => void,
): void {
  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialogRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialogRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, [dialogRef, closeRef, onClose]);
}

export function AssignmentCell({ entries }: { entries: GridCellAssignment[] }): JSX.Element {
  if (entries.length === 0) {
    return <span className="text-slate-400">—</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      {entries.map((entry, idx) => (
        <span key={entry.id} className="inline-flex items-center gap-0.5">
          <span>
            {entry.label}
            {idx < entries.length - 1 ? ',' : ''}
          </span>
          {entry.locked ? <span title="Locked">🔒</span> : null}
          {entry.confirmation === 'accepted' ? (
            <span title="Confirmed" className="text-emerald-700">
              ✓
            </span>
          ) : null}
          {entry.confirmation === 'declined' ? (
            <span title="Declined" className="text-red-600">
              ✕
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

export function GridLegend(): JSX.Element {
  return (
    <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
      <span>🔒 locked</span>
      <span>
        <span className="text-emerald-700">✓</span> confirmed
      </span>
      <span>
        <span className="text-red-600">✕</span> declined
      </span>
      <span>— not assigned</span>
    </p>
  );
}

interface MusicianAssignmentGridProps {
  musicianId: string;
  musicianName: string;
  musician?: Musician;
  instruments: Instrument[];
  parts: BoardPart[];
  onClose(): void;
}

export function MusicianAssignmentGrid({
  musicianId,
  musicianName,
  musician,
  instruments,
  parts,
  onClose,
}: MusicianAssignmentGridProps): JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useDialogFocusTrap(dialogRef, closeRef, onClose);

  const songs = useMemo(() => buildSongColumns(parts), [parts]);
  const bySong = useMemo(() => buildAssignmentMatrix(parts).get(musicianId), [parts, musicianId]);
  const subtitle = useMemo(
    () => formatMusicianSubtitle(musician, instruments),
    [musician, instruments],
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="musician-grid-title"
        className="w-full max-w-4xl rounded-lg bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 id="musician-grid-title" className="text-base font-semibold text-charcoal">
              {musicianName} — Assignments
            </h2>
            {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
          </div>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close"
            className="rounded px-2 py-0.5 text-sm text-slate-500 hover:bg-slate-100 hover:text-charcoal"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="p-5">
          {songs.length > 0 ? (
            <div
              tabIndex={0}
              aria-label={`${musicianName} assignments`}
              className="overflow-x-auto rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
            >
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="bg-slate-50">
                    {songs.map((song) => (
                      <th
                        key={song.songId}
                        scope="col"
                        className="min-w-[9rem] border border-slate-200 px-3 py-2 font-semibold text-charcoal"
                      >
                        {song.songTitle}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    {songs.map((song) => (
                      <td
                        key={song.songId}
                        className="border border-slate-200 px-3 py-2.5 align-top text-slate-800"
                      >
                        <AssignmentCell entries={bySong?.get(song.songId) ?? []} />
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-slate-500">No songs or parts in this program yet.</p>
          )}
          <GridLegend />
        </div>
      </div>
    </div>
  );
}
