import { useMemo, useRef } from 'react';
import { buildAssignmentMatrix, buildInstrumentTotals, buildSongColumns } from '../lib/assignmentGrid';
import type { Board, BoardPart, Instrument, Musician } from '../lib/types';
import { AssignmentCell, GridLegend, useDialogFocusTrap } from './MusicianAssignmentGrid';

interface RosterGridProps {
  roster: Board['roster'];
  musicians: Musician[];
  instruments: Instrument[];
  programGroupIds: string[];
  parts: BoardPart[];
  onClose(): void;
}

export function RosterGrid({
  roster,
  musicians,
  instruments,
  programGroupIds,
  parts,
  onClose,
}: RosterGridProps): JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useDialogFocusTrap(dialogRef, closeRef, onClose);

  const songs = useMemo(() => buildSongColumns(parts), [parts]);
  const matrix = useMemo(() => buildAssignmentMatrix(parts), [parts]);
  const sortedRoster = useMemo(
    () => [...roster].sort((a, b) => a.name.localeCompare(b.name)),
    [roster],
  );
  const instrumentTotals = useMemo(
    () => buildInstrumentTotals(roster, musicians, instruments, programGroupIds),
    [roster, musicians, instruments, programGroupIds],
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
        aria-labelledby="roster-grid-title"
        className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-lg bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <h2 id="roster-grid-title" className="text-base font-semibold text-charcoal">
            Roster Grid
          </h2>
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

        <div className="flex min-h-0 flex-1 flex-col p-5">
          {sortedRoster.length === 0 ? (
            <p className="text-sm text-slate-500">No active musicians yet.</p>
          ) : songs.length === 0 ? (
            <p className="text-sm text-slate-500">No songs or parts in this program yet.</p>
          ) : (
            <div
              tabIndex={0}
              aria-label="Roster assignments"
              className="overflow-auto rounded border border-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
            >
              <table className="w-full border-separate border-spacing-0 text-left text-sm">
                <thead>
                  <tr>
                    <th
                      scope="col"
                      className="sticky left-0 top-0 z-20 min-w-[10rem] border-b border-r border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-charcoal"
                    >
                      Musician
                    </th>
                    {songs.map((song) => (
                      <th
                        key={song.songId}
                        scope="col"
                        className="sticky top-0 z-10 min-w-[9rem] border-b border-r border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-charcoal last:border-r-0"
                      >
                        {song.songTitle}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedRoster.map((musician) => {
                    const bySong = matrix.get(musician.id);
                    return (
                      <tr key={musician.id} className="group">
                        <th
                          scope="row"
                          className="sticky left-0 z-10 border-b border-r border-slate-200 bg-white px-3 py-2 font-medium text-charcoal group-last:border-b-0"
                        >
                          {musician.name}
                        </th>
                        {songs.map((song) => (
                          <td
                            key={song.songId}
                            className="border-b border-r border-slate-200 bg-white px-3 py-2 align-top text-slate-800 last:border-r-0 group-last:border-b-0"
                          >
                            <AssignmentCell entries={bySong?.get(song.songId) ?? []} />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {instrumentTotals.length > 0 ? (
            <div
              aria-label="Available players by instrument"
              className="mt-4 rounded border border-slate-200 bg-slate-50 px-3 py-2.5"
            >
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Available by instrument
              </p>
              <div className="flex flex-wrap gap-2">
                {instrumentTotals.map((item) => (
                  <span
                    key={item.instrumentId}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${
                      item.count === 0
                        ? 'border-slate-200 bg-white text-slate-400'
                        : 'border-slate-300 bg-white text-charcoal'
                    }`}
                  >
                    <span>{item.instrumentName}</span>
                    <span className="font-semibold tabular-nums">{item.count}</span>
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          <GridLegend />
        </div>
      </div>
    </div>
  );
}
