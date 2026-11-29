import { Types } from 'mongoose';
import type { TenantModels } from '../models/tenant.js';
import { badRequest } from '../middleware/errors.js';

/** Validates group ids from a request and returns them deduplicated. */
export async function resolveGroupIds(db: TenantModels, ids: string[]): Promise<Types.ObjectId[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  if (!unique.every((id) => Types.ObjectId.isValid(id))) throw badRequest('Unknown group');
  const found = await db.Group.countDocuments({ _id: { $in: unique } });
  if (found !== unique.length) throw badRequest('Unknown group');
  return unique.map((id) => new Types.ObjectId(id));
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

/**
 * Per song, the musicians allowed to play it. Songs whose program uses no
 * groups are absent, so every active musician stays eligible for them.
 */
export async function eligibleMusiciansBySong(
  db: TenantModels,
  seasonId: string,
  musicians: { _id: Types.ObjectId; groupIds?: Types.ObjectId[] }[],
): Promise<Map<string, Set<string>>> {
  const [season, songs] = await Promise.all([
    db.Season.findById(seasonId, { groupIds: 1 }).lean(),
    db.Song.find({ seasonId: new Types.ObjectId(seasonId) }, { groupIds: 1 }).lean(),
  ]);
  const result = new Map<string, Set<string>>();
  if (!season) return result;
  for (const song of songs) {
    const groups = new Set(songGroupIds(song, season));
    if (groups.size === 0) continue;
    result.set(
      String(song._id),
      new Set(
        musicians
          .filter((m) => (m.groupIds ?? []).some((g) => groups.has(String(g))))
          .map((m) => String(m._id)),
      ),
    );
  }
  return result;
}
