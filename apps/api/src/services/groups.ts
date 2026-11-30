import { Types } from 'mongoose';
import type { TenantModels } from '../models/tenant.js';

/**
 * Keeps only ids of this workspace's groups, deduplicated. Ids of groups that
 * were deleted (or never existed here) are dropped, so a screen with a stale
 * group list can still save.
 */
export async function resolveGroupIds(db: TenantModels, ids: string[]): Promise<Types.ObjectId[]> {
  const unique = [...new Set(ids)].filter((id) => Types.ObjectId.isValid(id));
  if (unique.length === 0) return [];
  const found = await db.Group.find({ _id: { $in: unique } }, { _id: 1 }).lean();
  const known = new Set(found.map((g) => String(g._id)));
  return unique.filter((id) => known.has(id)).map((id) => new Types.ObjectId(id));
}

/**
 * The groups that play a song: its own selection, or every group in the
 * program when it has none. Empty means the program does not use groups.
 */
export function songGroupIds(
  song: { groupIds?: Types.ObjectId[] },
  season: { groupIds?: Types.ObjectId[] },
): string[] {
  const own = (song.groupIds ?? []).map(String);
  return own.length > 0 ? own : (season.groupIds ?? []).map(String);
}

/** Per song in the program, the groups that play it (see `songGroupIds`). */
export async function programSongGroups(
  db: TenantModels,
  seasonId: string,
): Promise<Map<string, string[]>> {
  const [season, songs] = await Promise.all([
    db.Season.findById(seasonId, { groupIds: 1 }).lean(),
    db.Song.find({ seasonId: new Types.ObjectId(seasonId) }, { groupIds: 1 }).lean(),
  ]);
  if (!season) return new Map();
  return new Map(songs.map((song) => [String(song._id), songGroupIds(song, season)]));
}

/**
 * Per song, the musicians allowed to play it. Songs whose program uses no
 * groups are absent, so every active musician stays eligible for them.
 */
export function eligibleMusiciansBySong(
  groupsBySong: Map<string, string[]>,
  musicians: { _id: Types.ObjectId; groupIds?: Types.ObjectId[] }[],
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const [songId, groupIds] of groupsBySong) {
    const groups = new Set(groupIds);
    if (groups.size === 0) continue;
    result.set(
      songId,
      new Set(
        musicians
          .filter((m) => (m.groupIds ?? []).some((g) => groups.has(String(g))))
          .map((m) => String(m._id)),
      ),
    );
  }
  return result;
}
