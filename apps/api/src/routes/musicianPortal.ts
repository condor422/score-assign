import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { Types } from 'mongoose';
import {
  confirmAssignmentSchema,
  musicianLoginRequestSchema,
  musicianTokenSchema,
  ordinalPartLabel,
} from '@score-assign/shared';
import { requireMusician, resolvePublicTenant, tenantContext } from '../middleware/context.js';
import { asyncRoute, notFound, unauthorized } from '../middleware/errors.js';
import { emailProvider, magicLinkEmail } from '../services/email.js';
import { objectStorage } from '../services/storage.js';
import type { SongFileDoc, TenantModels } from '../models/tenant.js';
import { songGroupIds } from '../services/groups.js';
import { createOpaqueToken, hashToken, signMusicianToken } from '../services/tokens.js';

const linkLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 });

/**
 * Musicians sign in with an emailed one-time link rather than a password:
 * they interact with the app once or twice per season, so there is no reason
 * to make them hold a credential.
 */
export const musicianAuthRouter = Router();
musicianAuthRouter.use(resolvePublicTenant);

musicianAuthRouter.post(
  '/request-link',
  linkLimiter,
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    const input = musicianLoginRequestSchema.parse(req.body);
    const musician = await db.Musician.findOne({ email: input.email });

    // Always reports success so the endpoint cannot be used to test whether an
    // address is registered with a choir.
    if (musician) {
      const { token, hash } = createOpaqueToken();
      await db.MusicianLoginToken.create({
        musicianId: musician._id,
        tokenHash: hash,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      });
      await emailProvider().send(
        magicLinkEmail({ to: musician.email, tenantSlug: tenant.slug, token }),
      );
    }

    res.status(202).json({ ok: true });
  }),
);

musicianAuthRouter.post(
  '/verify',
  linkLimiter,
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    const input = musicianTokenSchema.parse(req.body);
    const record = await db.MusicianLoginToken.findOne({ tokenHash: hashToken(input.token) });
    if (!record || record.usedAt || record.expiresAt <= new Date()) {
      throw unauthorized('That sign-in link is no longer valid');
    }
    record.usedAt = new Date();
    await record.save();

    const musician = await db.Musician.findById(record.musicianId);
    if (!musician) throw unauthorized('That sign-in link is no longer valid');

    res.json({
      accessToken: signMusicianToken({
        sub: String(musician._id),
        tenantId: String(tenant._id),
        scope: 'musician',
      }),
      musician: { id: String(musician._id), name: musician.name, email: musician.email },
      tenant: { name: tenant.name, slug: tenant.slug },
    });
  }),
);

/** The library PDFs for the parts these assignments hold, each tagged with the matching part ids. */
async function heldFiles(
  db: TenantModels,
  assignments: { partId: Types.ObjectId }[],
): Promise<(SongFileDoc & { partIds: string[] })[]> {
  const parts = await db.Part.find({ _id: { $in: assignments.map((a) => a.partId) } }).lean();
  const songs = await db.Song.find({ _id: { $in: parts.map((p) => p.songId) }, librarySongId: { $ne: null } }).lean();
  const librarySongBySong = new Map(songs.map((s) => [String(s._id), String(s.librarySongId)]));
  const keyOf = (librarySongId: string, instrumentId: Types.ObjectId, partNumber: number) =>
    `${librarySongId}:${String(instrumentId)}:${partNumber}`;
  const partIdsByKey = new Map<string, string[]>();
  for (const part of parts) {
    const librarySongId = librarySongBySong.get(String(part.songId));
    if (!librarySongId) continue;
    const key = keyOf(librarySongId, part.instrumentId, part.partNumber);
    partIdsByKey.set(key, [...(partIdsByKey.get(key) ?? []), String(part._id)]);
  }
  const files = await db.SongFile.find({ librarySongId: { $in: songs.map((s) => s.librarySongId) } })
    .sort({ createdAt: 1 })
    .lean();
  return files.flatMap((file) => {
    const partIds = partIdsByKey.get(keyOf(String(file.librarySongId), file.instrumentId, file.partNumber));
    return partIds ? [{ ...file, partIds }] : [];
  });
}

export const musicianPortalRouter = Router();
musicianPortalRouter.use(requireMusician);

musicianPortalRouter.get(
  '/my-parts',
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    const musicianId = new Types.ObjectId(req.musicianAuth!.musicianId);
    const musician = await db.Musician.findById(musicianId).lean();
    if (!musician) throw notFound('Musician not found');

    const assignments = await db.Assignment.find({ musicianId }).lean();
    const [parts, songs, instruments, seasons, groups, files] = await Promise.all([
      db.Part.find({ _id: { $in: assignments.map((a) => a.partId) } }).lean(),
      db.Song.find({}).lean(),
      db.Instrument.find({}).lean(),
      db.Season.find({}).lean(),
      db.Group.find({}).sort({ name: 1 }).lean(),
      heldFiles(db, assignments),
    ]);
    const partById = new Map(parts.map((p) => [String(p._id), p]));
    const songById = new Map(songs.map((s) => [String(s._id), s]));
    const instrumentById = new Map(instruments.map((i) => [String(i._id), i]));
    const seasonById = new Map(seasons.map((s) => [String(s._id), s]));
    const myGroupIds = (musician.groupIds ?? []).map(String);

    // The groups a part is played for: the song's groups this musician is in,
    // or all of the song's groups if they were placed from outside them.
    const groupsFor = (songId: string, seasonId: string): string[] => {
      const song = songById.get(songId);
      const season = seasonById.get(seasonId);
      if (!song || !season) return [];
      const playing = songGroupIds(song, season);
      const mine = playing.filter((g) => myGroupIds.includes(g));
      return mine.length > 0 ? mine : playing;
    };

    const rows = assignments
      .map((a) => {
        const part = partById.get(String(a.partId));
        if (!part) return null;
        return {
          id: String(a._id),
          seasonName: seasonById.get(String(a.seasonId))?.name ?? null,
          songTitle: songById.get(String(part.songId))?.title ?? 'Unknown song',
          instrumentName: instrumentById.get(String(part.instrumentId))?.name ?? 'Unknown',
          partLabel: ordinalPartLabel(part.partNumber),
          confirmation: a.confirmation.status,
          groupIds: groupsFor(String(part.songId), String(a.seasonId)),
          files: files
            .filter((f) => f.partIds.includes(String(part._id)))
            .map((f) => ({ id: String(f._id), filename: f.filename })),
        };
      })
      .filter((a): a is NonNullable<typeof a> => a !== null);
    const shown = new Set([...myGroupIds, ...rows.flatMap((r) => r.groupIds)]);

    res.json({
      tenant: { name: tenant.name, slug: tenant.slug },
      musician: {
        id: String(musician._id),
        name: musician.name,
        email: musician.email,
        groupIds: myGroupIds,
      },
      groups: groups
        .filter((g) => shown.has(String(g._id)))
        .map((g) => ({ id: String(g._id), name: g.name })),
      assignments: rows,
    });
  }),
);

/** Part PDFs for an assigned part; e.g. when they were too large to email. */
musicianPortalRouter.get(
  '/files/:fileId/download',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const musicianId = new Types.ObjectId(req.musicianAuth!.musicianId);
    const files = await heldFiles(db, await db.Assignment.find({ musicianId }).lean());
    const file = files.find((f) => String(f._id) === req.params.fileId);
    if (!file) throw notFound('File not found');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename.replace(/["\\\r\n]/g, '')}"`);
    const stream = objectStorage().stream(file.objectKey);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }),
);

musicianPortalRouter.post(
  '/confirm',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const input = confirmAssignmentSchema.parse(req.body);
    const musicianId = new Types.ObjectId(req.musicianAuth!.musicianId);

    // Scoped by musicianId so a musician can only answer for their own part.
    const assignment = await db.Assignment.findOneAndUpdate(
      { _id: input.assignmentId, musicianId },
      {
        $set: {
          confirmation: {
            status: input.accepted ? 'accepted' : 'declined',
            respondedAt: new Date(),
            note: input.note ?? null,
          },
        },
      },
      { new: true },
    );
    if (!assignment) throw notFound('Assignment not found');
    res.json({ id: String(assignment._id), confirmation: assignment.confirmation.status });
  }),
);
