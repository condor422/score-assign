import {
  difficultyRank,
  experienceRank,
  type Difficulty,
  type ExperienceLevel,
} from './domain.js';

/** A musician as the engine sees them: capability plus stated preferences. */
export interface EngineMusician {
  id: string;
  /** instrumentId -> rank (1 = most preferred). Only instruments they play. */
  preferences: { instrumentId: string; rank: number }[];
  /**
   * false means "keep me on one instrument for the whole concert" -- extra
   * parts on that same instrument stay allowed.
   */
  willingToDouble: boolean | null;
  /** Optional target percentage share per instrument when doubling (sums to 100). */
  doublingSplit?: { instrumentId: string; percent: number }[];
  experienceLevel: ExperienceLevel | null;
  difficultyPreference: Difficulty | null;
  /** Optional hard cap on parts for this musician, counted per group. */
  maxAssignments?: number;
  /** Groups the musician plays in. */
  groupIds?: string[];
  /**
   * Rankings the musician gave for each group. A part is scored with the
   * ranking for the group playing it; `preferences` covers groups without one.
   */
  groupPreferences?: { groupId: string; preferences: { instrumentId: string; rank: number }[] }[];
}

export interface EnginePart {
  id: string;
  songId: string;
  instrumentId: string;
  partNumber: number;
  difficulty: Difficulty;
  /** Players needed to consider the part covered. */
  minPlayers: number;
  /** Players the part can hold at most (divisi / section doubling). */
  maxPlayers: number;
  /** Display order, used only to keep output stable. */
  order: number;
  /** Musicians in the groups playing this song; absent means anyone may play. */
  eligibleMusicianIds?: ReadonlySet<string>;
  /**
   * Groups playing this song. Workload is balanced, and capped, separately for
   * each group, so a musician in two groups carries a full share in each.
   */
  groupIds?: string[];
}

export interface EngineAssignment {
  partId: string;
  musicianId: string;
  instrumentId: string;
  /** Pre-existing assignments the director pinned before the run. */
  locked: boolean;
  /** Optional song id for manual-move conflict checks when parts list is omitted. */
  songId?: string;
}

export interface AssignmentWeights {
  /** Reward for landing a musician on a highly ranked instrument. */
  preference: number;
  /** Reward for matching the part difficulty to what they asked for. */
  difficultyMatch: number;
  /** Reward for experience that suits the part's difficulty. */
  experienceFit: number;
  /** Penalty per part already held -- this is what produces even spread. */
  load: number;
  /** Penalty for putting a musician on a second distinct instrument. */
  secondInstrument: number;
  /** Bonus/penalty steering a doubler's instrument distribution toward their declared split. */
  doublingSplit: number;
}

export const defaultWeights: AssignmentWeights = {
  preference: 100,
  difficultyMatch: 30,
  experienceFit: 20,
  load: 45,
  secondInstrument: 15,
  doublingSplit: 40,
};

export interface AssignmentRunOptions {
  weights?: Partial<AssignmentWeights>;
  /** Ceiling on parts per musician when none is set on the musician. */
  defaultMaxAssignments?: number;
  /** Fill parts beyond minPlayers when musicians are still under-loaded. */
  fillToMaxPlayers?: boolean;
}

export type WarningCode =
  | 'part_unfilled'
  | 'part_no_candidates'
  | 'musician_unassigned'
  | 'doubling_declined'
  | 'over_capacity'
  | 'instrument_mismatch'
  | 'outside_groups'
  | 'experience_exceeded'
  | 'same_song_instrument_conflict';

export interface AssignmentWarning {
  code: WarningCode;
  message: string;
  partId?: string;
  musicianId?: string;
}

export interface AssignmentRunResult {
  assignments: EngineAssignment[];
  warnings: AssignmentWarning[];
  stats: {
    musiciansConsidered: number;
    musiciansAssigned: number;
    partsTotal: number;
    partsFilled: number;
    partsUnfilled: number;
    assignmentsCreated: number;
    minAssignmentsPerMusician: number;
    maxAssignmentsPerMusician: number;
    avgAssignmentsPerMusician: number;
    /** Share of assignments landing on the musician's top-ranked instrument. */
    topPreferenceSatisfiedPct: number;
  };
}

export interface MusicianState {
  musician: EngineMusician;
  /** Fallback ranking, used for groups the musician gave no ranking for. */
  rankByInstrument: Map<string, number>;
  /** groupId -> instrumentId -> rank. */
  rankByGroup: Map<string, Map<string, number>>;
  assignedPartIds: Set<string>;
  /** `${songId}:${instrumentId}` keys already held by this musician. */
  assignedSongInstrumentKeys: Set<string>;
  instrumentsPlayed: Set<string>;
  /** Number of assigned parts held per instrument. */
  countByInstrument: Map<string, number>;
  /** Parts held per workload group (see `loadGroups`). */
  loadByGroup: Map<string, number>;
}

const MAX_DIFFICULTY_RANK = Math.max(...Object.values(difficultyRank));

function songInstrumentKey(songId: string, instrumentId: string): string {
  return `${songId}:${instrumentId}`;
}

function exceedsExperience(experience: ExperienceLevel | null, difficulty: Difficulty): boolean {
  if (!experience) return false;
  return difficultyRank[difficulty] > Math.min(experienceRank[experience], MAX_DIFFICULTY_RANK);
}

/** Workload bucket for parts of songs whose program does not use groups. */
const ANY_GROUP = '*';

/**
 * The groups a part counts toward for a musician: the song's groups the
 * musician belongs to. A part in a combined song counts in each of them.
 */
function loadGroups(state: MusicianState, part: EnginePart): string[] {
  if (!part.groupIds || part.groupIds.length === 0) return [ANY_GROUP];
  const mine = new Set(state.musician.groupIds ?? []);
  const shared = part.groupIds.filter((g) => mine.has(g));
  return shared.length > 0 ? shared : [ANY_GROUP];
}

/**
 * The musician's rank for a part's instrument, read from the ranking for the
 * group the part is played for. For a song shared by several of the musician's
 * groups, that is the group currently being balanced: the one where the
 * musician carries the most parts (ties go to the song's group order). The
 * other shared groups are consulted only if that group does not list the
 * instrument. Undefined means the musician does not play it for this part.
 */
export function rankFor(state: MusicianState, part: EnginePart): number | undefined {
  const groups = loadGroups(state, part).filter((g) => state.rankByGroup.has(g));
  if (groups.length === 0) return state.rankByInstrument.get(part.instrumentId);
  const balancing = groups.reduce((best, g) =>
    (state.loadByGroup.get(g) ?? 0) > (state.loadByGroup.get(best) ?? 0) ? g : best,
  );
  const primary = state.rankByGroup.get(balancing)!.get(part.instrumentId);
  if (primary !== undefined) return primary;
  const others = groups
    .map((g) => state.rankByGroup.get(g)!.get(part.instrumentId))
    .filter((r): r is number => r !== undefined);
  return others.length > 0 ? Math.min(...others) : undefined;
}

/** The musician's busiest workload among the groups this part counts toward. */
export function groupLoad(state: MusicianState, part: EnginePart): number {
  return Math.max(...loadGroups(state, part).map((g) => state.loadByGroup.get(g) ?? 0));
}

function holdPart(state: MusicianState, part: EnginePart): void {
  state.assignedPartIds.add(part.id);
  state.assignedSongInstrumentKeys.add(songInstrumentKey(part.songId, part.instrumentId));
  state.countByInstrument.set(
    part.instrumentId,
    (state.countByInstrument.get(part.instrumentId) ?? 0) + 1,
  );
  for (const g of loadGroups(state, part)) {
    state.loadByGroup.set(g, (state.loadByGroup.get(g) ?? 0) + 1);
  }
}

function releasePart(state: MusicianState, part: EnginePart): void {
  state.assignedPartIds.delete(part.id);
  state.assignedSongInstrumentKeys.delete(songInstrumentKey(part.songId, part.instrumentId));
  const nextCount = (state.countByInstrument.get(part.instrumentId) ?? 1) - 1;
  if (nextCount <= 0) state.countByInstrument.delete(part.instrumentId);
  else state.countByInstrument.set(part.instrumentId, nextCount);
  for (const g of loadGroups(state, part)) {
    state.loadByGroup.set(g, (state.loadByGroup.get(g) ?? 1) - 1);
  }
}

function buildState(musicians: EngineMusician[]): Map<string, MusicianState> {
  const states = new Map<string, MusicianState>();
  for (const musician of musicians) {
    states.set(musician.id, {
      musician,
      rankByInstrument: new Map(musician.preferences.map((p) => [p.instrumentId, p.rank])),
      rankByGroup: new Map(
        (musician.groupPreferences ?? []).map((g) => [
          g.groupId,
          new Map(g.preferences.map((p) => [p.instrumentId, p.rank])),
        ]),
      ),
      assignedPartIds: new Set(),
      assignedSongInstrumentKeys: new Set(),
      instrumentsPlayed: new Set(),
      countByInstrument: new Map(),
      loadByGroup: new Map(),
    });
  }
  return states;
}

function maxAssignmentsFor(state: MusicianState, fallback: number): number {
  return state.musician.maxAssignments ?? fallback;
}

/**
 * Whether a musician may take a part at all. Capability and consent are hard
 * constraints; everything softer is expressed through the score instead.
 */
function isEligible(state: MusicianState, part: EnginePart, defaultMax: number): boolean {
  if (rankFor(state, part) === undefined) return false;
  if (part.eligibleMusicianIds && !part.eligibleMusicianIds.has(state.musician.id)) return false;
  if (state.assignedPartIds.has(part.id)) return false;
  if (state.assignedSongInstrumentKeys.has(songInstrumentKey(part.songId, part.instrumentId))) {
    return false;
  }
  if (exceedsExperience(state.musician.experienceLevel, part.difficulty)) return false;
  if (groupLoad(state, part) >= maxAssignmentsFor(state, defaultMax)) return false;
  const wouldBeNewInstrument = !state.instrumentsPlayed.has(part.instrumentId);
  if (
    wouldBeNewInstrument &&
    state.instrumentsPlayed.size > 0 &&
    state.musician.willingToDouble === false
  ) {
    return false;
  }
  return true;
}

export function scoreCandidate(
  state: MusicianState,
  part: EnginePart,
  weights: AssignmentWeights,
): number {
  const rank = rankFor(state, part);
  if (rank === undefined) return Number.NEGATIVE_INFINITY;

  // Rank 1 scores full preference weight and each step down decays.
  let score = weights.preference / rank;

  const wanted = state.musician.difficultyPreference;
  if (wanted) {
    const gap = Math.abs(difficultyRank[wanted] - difficultyRank[part.difficulty]);
    score += weights.difficultyMatch - gap * weights.difficultyMatch;
  }

  const experience = state.musician.experienceLevel;
  if (experience) {
    // Experience at or above the part's demand is fine; below it is penalised.
    const headroom = experienceRank[experience] - difficultyRank[part.difficulty];
    score += headroom >= 0 ? weights.experienceFit : headroom * weights.experienceFit;
  }

  score -= groupLoad(state, part) * weights.load;

  if (state.instrumentsPlayed.size > 0 && !state.instrumentsPlayed.has(part.instrumentId)) {
    score -= weights.secondInstrument;
  }

  const split = state.musician.doublingSplit;
  if (
    split &&
    split.length > 0 &&
    state.musician.willingToDouble !== false &&
    weights.doublingSplit > 0
  ) {
    const entry = split.find((s) => s.instrumentId === part.instrumentId);
    if (entry) {
      const targetShare = entry.percent / 100;
      const totalAssigned = state.assignedPartIds.size;
      const currentShare =
        totalAssigned > 0
          ? (state.countByInstrument.get(part.instrumentId) ?? 0) / totalAssigned
          : 0;
      score += (targetShare - currentShare) * weights.doublingSplit;
    }
  }

  return score;
}

/**
 * Distributes musicians across parts as evenly as possible. Intended to be
 * invoked only by an explicit director action -- nothing here schedules itself.
 *
 * Strategy: fill scarce parts first (fewest capable musicians), pick the
 * highest scoring eligible musician for each slot, then run swap-based
 * rebalancing passes until the load spread cannot be narrowed further.
 * Deterministic for a given input, so re-runs are diffable.
 */
export function runAssignment(
  musicians: EngineMusician[],
  parts: EnginePart[],
  existing: EngineAssignment[] = [],
  options: AssignmentRunOptions = {},
): AssignmentRunResult {
  const weights = { ...defaultWeights, ...options.weights };
  const defaultMax = options.defaultMaxAssignments ?? Number.MAX_SAFE_INTEGER;
  const states = buildState(musicians);
  const warnings: AssignmentWarning[] = [];

  const assignments: EngineAssignment[] = [];
  const partLoad = new Map<string, number>(parts.map((p) => [p.id, 0]));
  const partById = new Map(parts.map((p) => [p.id, p]));

  // Locked assignments are preserved verbatim and count toward every budget.
  const lockedSongInstruments = new Map<string, Set<string>>();
  for (const locked of existing.filter((a) => a.locked)) {
    const state = states.get(locked.musicianId);
    const part = partById.get(locked.partId);
    if (!state || !part) continue;
    const key = songInstrumentKey(part.songId, part.instrumentId);
    const seen = lockedSongInstruments.get(locked.musicianId) ?? new Set<string>();
    if (seen.has(key)) {
      warnings.push({
        code: 'same_song_instrument_conflict',
        musicianId: locked.musicianId,
        partId: part.id,
        message: 'Musician is locked onto multiple parts for the same instrument in this song.',
      });
    }
    seen.add(key);
    lockedSongInstruments.set(locked.musicianId, seen);
    assignments.push(locked);
    holdPart(state, part);
    state.instrumentsPlayed.add(locked.instrumentId);
    partLoad.set(part.id, (partLoad.get(part.id) ?? 0) + 1);
  }

  const candidateCount = (part: EnginePart): number => {
    let count = 0;
    for (const state of states.values()) {
      if (rankFor(state, part) === undefined) continue;
      if (part.eligibleMusicianIds && !part.eligibleMusicianIds.has(state.musician.id)) continue;
      if (exceedsExperience(state.musician.experienceLevel, part.difficulty)) continue;
      count += 1;
    }
    return count;
  };

  // Scarcity first: a part only three people can play must be filled before
  // those three get consumed by parts everyone can cover.
  const orderedParts = [...parts].sort((a, b) => {
    const scarcity = candidateCount(a) - candidateCount(b);
    if (scarcity !== 0) return scarcity;
    if (a.difficulty !== b.difficulty) {
      return difficultyRank[b.difficulty] - difficultyRank[a.difficulty];
    }
    return a.order - b.order || a.partNumber - b.partNumber;
  });

  const fillPass = (target: (part: EnginePart) => number): void => {
    for (const part of orderedParts) {
      while ((partLoad.get(part.id) ?? 0) < target(part)) {
        let best: MusicianState | null = null;
        let bestScore = Number.NEGATIVE_INFINITY;
        for (const state of states.values()) {
          if (!isEligible(state, part, defaultMax)) continue;
          const score = scoreCandidate(state, part, weights);
          // Ties break on id so runs are reproducible.
          if (
            score > bestScore ||
            (score === bestScore && best !== null && state.musician.id < best.musician.id)
          ) {
            best = state;
            bestScore = score;
          }
        }
        if (!best) break;
        assignments.push({
          partId: part.id,
          musicianId: best.musician.id,
          instrumentId: part.instrumentId,
          locked: false,
        });
        holdPart(best, part);
        best.instrumentsPlayed.add(part.instrumentId);
        partLoad.set(part.id, (partLoad.get(part.id) ?? 0) + 1);
      }
    }
  };

  fillPass((part) => part.minPlayers);

  // Only widen parts past minPlayers once every part has its minimum, so
  // surplus players get seated rather than left out.
  if (options.fillToMaxPlayers !== false) {
    const anyUnfilled = parts.some((p) => (partLoad.get(p.id) ?? 0) < p.minPlayers);
    if (!anyUnfilled) {
      const idle = [...states.values()].filter((s) => s.assignedPartIds.size === 0);
      if (idle.length > 0) fillPass((part) => part.maxPlayers);
    }
  }

  rebalance(states, assignments, partById, partLoad, weights, defaultMax);

  for (const part of parts) {
    const load = partLoad.get(part.id) ?? 0;
    if (load >= part.minPlayers) continue;
    const capable = candidateCount(part);
    warnings.push(
      capable === 0
        ? {
            code: 'part_no_candidates',
            partId: part.id,
            message: `No musician plays the instrument required for part ${part.partNumber}.`,
          }
        : {
            code: 'part_unfilled',
            partId: part.id,
            message: `Part ${part.partNumber} has ${load} of ${part.minPlayers} players.`,
          },
    );
  }

  const canPlayAny = (state: MusicianState): boolean =>
    parts.some(
      (p) => !p.eligibleMusicianIds || p.eligibleMusicianIds.has(state.musician.id),
    );
  for (const state of states.values()) {
    // Musicians outside every group in this program are not expected to play.
    if (state.assignedPartIds.size === 0 && canPlayAny(state)) {
      warnings.push({
        code: 'musician_unassigned',
        musicianId: state.musician.id,
        message: 'Musician was not placed on any part.',
      });
    }
  }

  return { assignments, warnings, stats: buildStats(states, assignments, parts, partLoad) };
}

/**
 * Evens out workload by moving parts between musicians. Each move must lower
 * the sum of squared per-group loads, which narrows the spread inside every
 * group at once (a combined part changes several groups together) and
 * guarantees the passes end. A move must also not cost more score than the
 * load penalty it removes.
 */
function rebalance(
  states: Map<string, MusicianState>,
  assignments: EngineAssignment[],
  partById: Map<string, EnginePart>,
  partLoad: Map<string, number>,
  weights: AssignmentWeights,
  defaultMax: number,
): void {
  const receivers = [...states.values()].sort((a, b) => a.musician.id.localeCompare(b.musician.id));
  const loadChange = (state: MusicianState, part: EnginePart, step: 1 | -1): number =>
    loadGroups(state, part).reduce((sum, g) => {
      const load = state.loadByGroup.get(g) ?? 0;
      return sum + (load + step) ** 2 - load ** 2;
    }, 0);

  const maxPasses = 1000;
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let best: { assignment: EngineAssignment; receiver: MusicianState; gain: number } | null = null;
    for (const assignment of assignments) {
      if (assignment.locked) continue;
      const donor = states.get(assignment.musicianId);
      const part = partById.get(assignment.partId);
      if (!donor || !part) continue;
      const released = loadChange(donor, part, -1);
      const before = scoreCandidate(donor, part, weights);
      for (const receiver of receivers) {
        if (receiver === donor || !isEligible(receiver, part, defaultMax)) continue;
        const gain = -(released + loadChange(receiver, part, 1));
        if (gain <= 0 || (best && gain <= best.gain)) continue;
        // Accept any move whose score loss is smaller than the load penalty it removes.
        if (scoreCandidate(receiver, part, weights) + weights.load < before) continue;
        best = { assignment, receiver, gain };
      }
    }
    if (!best) return;

    const { assignment, receiver } = best;
    const donor = states.get(assignment.musicianId)!;
    const part = partById.get(assignment.partId)!;
    assignment.musicianId = receiver.musician.id;
    releasePart(donor, part);
    holdPart(receiver, part);
    recomputeInstruments(donor, assignments, partById);
    recomputeInstruments(receiver, assignments, partById);
  }
}

function recomputeInstruments(
  state: MusicianState,
  assignments: EngineAssignment[],
  partById: Map<string, EnginePart>,
): void {
  const instrumentsPlayed = new Set<string>();
  const assignedSongInstrumentKeys = new Set<string>();
  const countByInstrument = new Map<string, number>();
  for (const a of assignments) {
    if (a.musicianId !== state.musician.id) continue;
    const part = partById.get(a.partId);
    if (!part) continue;
    instrumentsPlayed.add(part.instrumentId);
    assignedSongInstrumentKeys.add(songInstrumentKey(part.songId, part.instrumentId));
    countByInstrument.set(part.instrumentId, (countByInstrument.get(part.instrumentId) ?? 0) + 1);
  }
  state.instrumentsPlayed = instrumentsPlayed;
  state.assignedSongInstrumentKeys = assignedSongInstrumentKeys;
  state.countByInstrument = countByInstrument;
}

function buildStats(
  states: Map<string, MusicianState>,
  assignments: EngineAssignment[],
  parts: EnginePart[],
  partLoad: Map<string, number>,
): AssignmentRunResult['stats'] {
  const loads = [...states.values()].map((s) => s.assignedPartIds.size);
  const assigned = loads.filter((l) => l > 0).length;
  const partsFilled = parts.filter((p) => (partLoad.get(p.id) ?? 0) >= p.minPlayers).length;
  const partById = new Map(parts.map((p) => [p.id, p]));

  let topPreference = 0;
  for (const assignment of assignments) {
    const state = states.get(assignment.musicianId);
    const part = partById.get(assignment.partId);
    if (state && part && rankFor(state, part) === 1) topPreference += 1;
  }

  return {
    musiciansConsidered: states.size,
    musiciansAssigned: assigned,
    partsTotal: parts.length,
    partsFilled,
    partsUnfilled: parts.length - partsFilled,
    assignmentsCreated: assignments.length,
    minAssignmentsPerMusician: loads.length ? Math.min(...loads) : 0,
    maxAssignmentsPerMusician: loads.length ? Math.max(...loads) : 0,
    avgAssignmentsPerMusician: loads.length
      ? Number((loads.reduce((a, b) => a + b, 0) / loads.length).toFixed(2))
      : 0,
    topPreferenceSatisfiedPct: assignments.length
      ? Math.round((topPreference / assignments.length) * 100)
      : 0,
  };
}

/**
 * Validates a director's manual drag-and-drop move. Returns advisory warnings
 * rather than rejections: the director always outranks the engine.
 */
export function validateManualMove(
  musician: EngineMusician,
  part: EnginePart,
  currentAssignments: EngineAssignment[],
  allParts?: EnginePart[],
): AssignmentWarning[] {
  const warnings: AssignmentWarning[] = [];
  const [state] = buildState([musician]).values();
  const plays = rankFor(state!, part) !== undefined;
  if (!plays) {
    warnings.push({
      code: 'instrument_mismatch',
      musicianId: musician.id,
      partId: part.id,
      message: 'Musician did not list this instrument on their intake form.',
    });
  }

  if (exceedsExperience(musician.experienceLevel, part.difficulty)) {
    warnings.push({
      code: 'experience_exceeded',
      musicianId: musician.id,
      partId: part.id,
      message: "Part difficulty is above the musician's stated experience.",
    });
  }

  if (part.eligibleMusicianIds && !part.eligibleMusicianIds.has(musician.id)) {
    warnings.push({
      code: 'outside_groups',
      musicianId: musician.id,
      partId: part.id,
      message: 'Musician is not in any of the groups playing this song.',
    });
  }

  const held = currentAssignments.filter((a) => a.musicianId === musician.id);
  const partById = new Map((allParts ?? []).map((p) => [p.id, p]));
  const hasSameSongInstrument = held.some((a) => {
    if (a.partId === part.id) return false;
    const songId = a.songId ?? partById.get(a.partId)?.songId;
    return songId === part.songId && a.instrumentId === part.instrumentId;
  });
  if (hasSameSongInstrument) {
    warnings.push({
      code: 'same_song_instrument_conflict',
      musicianId: musician.id,
      partId: part.id,
      message: 'Musician is already assigned to another part for this instrument in this song.',
    });
  }
  const otherInstruments = new Set(
    held.filter((a) => a.partId !== part.id).map((a) => a.instrumentId),
  );
  if (
    musician.willingToDouble === false &&
    otherInstruments.size > 0 &&
    !otherInstruments.has(part.instrumentId)
  ) {
    warnings.push({
      code: 'doubling_declined',
      musicianId: musician.id,
      partId: part.id,
      message: 'Musician asked to stay on a single instrument for the concert.',
    });
  }

  const onPart = currentAssignments.filter(
    (a) => a.partId === part.id && a.musicianId !== musician.id,
  ).length;
  if (onPart + 1 > part.maxPlayers) {
    warnings.push({
      code: 'over_capacity',
      partId: part.id,
      message: `Part holds at most ${part.maxPlayers} player(s).`,
    });
  }

  return warnings;
}
