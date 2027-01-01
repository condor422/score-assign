import type { Board, BoardAssignment, BoardPart, Instrument, InstrumentRanking, Musician } from './types';

export interface InstrumentTotal {
  instrumentId: string;
  instrumentName: string;
  count: number;
}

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

/**
 * Counts how many active roster musicians will play each workspace instrument
 * regardless of priority rank. When `programGroupIds` is non-empty, only
 * selections for those groups are counted (using per-group preferences when
 * present, or fallback `instruments` when a musician belongs to a program group
 * without a group-specific preference). Every workspace instrument is returned,
 * including those with 0 musicians.
 */
export function buildInstrumentTotals(
  roster: Pick<Board['roster'][number], 'id' | 'groupIds'>[],
  musicians: Musician[],
  instruments: Instrument[],
  programGroupIds: string[],
): InstrumentTotal[] {
  const musicianById = new Map(musicians.map((m) => [m.id, m]));
  const counts = new Map<string, number>(instruments.map((inst) => [inst.id, 0]));
  const programGroups = new Set(programGroupIds);

  for (const entry of roster) {
    const musician = musicianById.get(entry.id);
    if (!musician) continue;

    const playable = new Set<string>();
    if (programGroups.size > 0) {
      const prefByGroup = new Map(musician.groupPreferences.map((gp) => [gp.groupId, gp.instruments]));
      const memberGroups = musician.groupIds.filter((gid) => programGroups.has(gid));
      for (const gid of memberGroups) {
        const list = prefByGroup.get(gid) ?? musician.instruments;
        for (const item of list) playable.add(item.instrumentId);
      }
    } else {
      for (const item of musician.instruments) playable.add(item.instrumentId);
      for (const gp of musician.groupPreferences) {
        for (const item of gp.instruments) playable.add(item.instrumentId);
      }
    }

    for (const instId of playable) {
      if (counts.has(instId)) {
        counts.set(instId, (counts.get(instId) ?? 0) + 1);
      }
    }
  }

  return instruments.map((inst) => ({
    instrumentId: inst.id,
    instrumentName: inst.name,
    count: counts.get(inst.id) ?? 0,
  }));
}
