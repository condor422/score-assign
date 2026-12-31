import type { BoardAssignment, BoardPart, Instrument, InstrumentRanking, Musician } from './types';

export interface SongColumn {
  songId: string;
  songTitle: string;
}

export interface GridCellAssignment {
  id: string;
  label: string;
  locked: boolean;
  confirmation: BoardAssignment['confirmation'];
}

const experienceLabel: Record<string, string> = {
  intermediate: 'Intermediate',
  intermediate_advanced: 'Intermediate to Advanced',
  advanced: 'Advanced',
  collegiate: 'Collegiate',
  graduate_professional: 'Graduate / professional',
};

/** One column per song present in `parts`, sorted A–Z to match the board. */
export function buildSongColumns(parts: BoardPart[]): SongColumn[] {
  const byId = new Map<string, string>();
  for (const part of parts) {
    if (!byId.has(part.songId)) {
      byId.set(part.songId, part.songTitle);
    }
  }
  return [...byId.entries()]
    .map(([songId, songTitle]) => ({ songId, songTitle }))
    .sort((a, b) => a.songTitle.localeCompare(b.songTitle));
}

/** Map of musicianId -> (songId -> assigned parts) derived from `board.parts`. */
export function buildAssignmentMatrix(parts: BoardPart[]): Map<string, Map<string, GridCellAssignment[]>> {
  const matrix = new Map<string, Map<string, GridCellAssignment[]>>();
  for (const part of parts) {
    const label = `${part.instrumentName} ${part.partLabel}`;
    for (const assignment of part.assignments) {
      let bySong = matrix.get(assignment.musicianId);
      if (!bySong) {
        bySong = new Map();
        matrix.set(assignment.musicianId, bySong);
      }
      const list = bySong.get(part.songId) ?? [];
      list.push({
        id: assignment.id,
        label,
        locked: assignment.locked,
        confirmation: assignment.confirmation,
      });
      bySong.set(part.songId, list);
    }
  }
  return matrix;
}

function collectInstrumentNames(musician: Musician, instruments: Instrument[]): string[] {
  const byId = new Map(instruments.map((inst) => [inst.id, inst.name]));
  const seen = new Set<string>();
  const names: string[] = [];

  const addRanking = (ranking: InstrumentRanking[]): void => {
    const sorted = [...ranking].sort((a, b) => a.rank - b.rank);
    for (const entry of sorted) {
      if (seen.has(entry.instrumentId)) continue;
      const name = byId.get(entry.instrumentId);
      if (name) {
        seen.add(entry.instrumentId);
        names.push(name);
      }
    }
  };

  addRanking(musician.instruments);
  for (const pref of musician.groupPreferences) {
    addRanking(pref.instruments);
  }
  return names;
}

/** Formats "Flute · Piccolo · Advanced · Willing to double" for the per-musician grid subtitle. */
export function formatMusicianSubtitle(musician: Musician | undefined, instruments: Instrument[]): string | null {
  if (!musician) return null;
  const parts: string[] = [...collectInstrumentNames(musician, instruments)];
  if (musician.experienceLevel) {
    parts.push(experienceLabel[musician.experienceLevel] ?? musician.experienceLevel);
  }
  if (musician.willingToDouble === true) {
    parts.push('Willing to double');
  } else if (musician.willingToDouble === false) {
    parts.push('Not willing to double');
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
