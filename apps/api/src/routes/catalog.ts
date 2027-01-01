import { Router, type Request } from 'express';
import { Types } from 'mongoose';
import {
  groupSchema,
  musicianGroupsSchema,
  musicianSchema,
  ordinalPartLabel,
  partOrderSchema,
  partSchema,
  partUpdateSchema,
  partsBulkSchema,
  seasonSchema,
  seasonUpdateSchema,
  songFromLibrarySchema,
  songSchema,
  songUpdateSchema,
} from '@score-assign/shared';
import { requireAnyRole, requireAuth, requireRole, tenantContext } from '../middleware/context.js';
import { asyncRoute, badRequest, conflict, notFound } from '../middleware/errors.js';
import { assertCapacity, currentUsage, effectiveLimits } from '../middleware/entitlements.js';
import { resolveGroupIds } from '../services/groups.js';
import { alignGroupPreferences, fallbackRanking } from '../services/preferences.js';
import type { TenantModels } from '../models/tenant.js';

/**
 * A part must belong to a song of the same program; otherwise it is stored
 * under a program that never shows it (e.g. a stale song picked after
 * switching programs or removing the song).
 */
async function assertPartTarget(
  db: TenantModels,
  seasonId: string,
  songId: string,
  instrumentId: string,
): Promise<void> {
  const validIds = [seasonId, songId].every((id) => Types.ObjectId.isValid(id));
  if (!validIds || !(await db.Song.exists({ _id: songId, seasonId }))) {
    throw badRequest('That song is not in this program');
  }
  if (
    !Types.ObjectId.isValid(instrumentId) ||
    !(await db.Instrument.exists({ _id: instrumentId, active: { $ne: false } }))
  ) {
    throw badRequest('Unknown instrument');
  }
}

export const catalogRouter = Router();
catalogRouter.use(requireAuth);

catalogRouter.get(
  '/instruments',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const instruments = await db.Instrument.find({ active: { $ne: false } }).sort({ order: 1 }).lean();
    res.json(instruments.map((i) => ({ id: String(i._id), name: i.name, key: i.key, active: i.active })));
  }),
);

const isDuplicateKey = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: number }).code === 11000;

catalogRouter.post(
  '/instruments',
  requireRole('admin'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const name = String(req.body?.name ?? '').trim();
    if (!name) throw badRequest('An instrument name is required');
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!key) throw badRequest('Instrument name must include letters or numbers');
    const last = await db.Instrument.findOne({ active: { $ne: false } }).sort({ order: -1 }).lean();
    const nextOrder = (last?.order ?? 0) + 1;
    const existing = await db.Instrument.findOne({ key });
    if (existing) {
      if (existing.active !== false) {
        throw badRequest(`An instrument named "${name}" already exists`);
      }
      existing.name = name;
      existing.active = true;
      existing.order = nextOrder;
      await existing.save();
      res.status(201).json({ id: String(existing._id), name: existing.name, key: existing.key });
      return;
    }
    try {
      const created = await db.Instrument.create({
        key,
        name,
        order: nextOrder,
        active: true,
      });
      res.status(201).json({ id: String(created._id), name: created.name, key: created.key });
    } catch (error) {
      if (isDuplicateKey(error)) throw badRequest(`An instrument named "${name}" already exists`);
      throw error;
    }
  }),
);

/**
 * Soft-deletes an instrument (`active: false`) when no parts, library songs, or
 * song files reference it, so startup default seeding does not re-add deleted defaults.
 */
catalogRouter.delete(
  '/instruments/:instrumentId',
  requireRole('admin'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const instrumentId = req.params.instrumentId ?? '';
    if (!Types.ObjectId.isValid(instrumentId)) throw notFound('Instrument not found');
    const instrument = await db.Instrument.findOne({ _id: instrumentId, active: { $ne: false } });
    if (!instrument) throw notFound('Instrument not found');

    const [partInUse, libraryInUse, fileInUse] = await Promise.all([
      db.Part.exists({ instrumentId: instrument._id }),
      db.LibrarySong.exists({ 'parts.instrumentId': instrument._id }),
      db.SongFile.exists({ instrumentId: instrument._id }),
    ]);
    if (partInUse || libraryInUse || fileInUse) {
      throw conflict(
        `Cannot delete "${instrument.name}" while it is used by existing parts or library songs. Remove those parts first.`,
      );
    }

    await db.Instrument.updateOne({ _id: instrument._id }, { $set: { active: false } });
    const idStr = String(instrument._id);
    await Promise.all([
      db.Musician.updateMany(
        { 'instruments.instrumentId': idStr },
        { $pull: { instruments: { instrumentId: idStr } } },
      ),
      db.Musician.updateMany(
        { 'groupPreferences.instruments.instrumentId': idStr },
        { $pull: { 'groupPreferences.$[].instruments': { instrumentId: idStr } } },
      ),
    ]);
    res.status(204).end();
  }),
);

catalogRouter.get(
  '/groups',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const groups = await db.Group.find({}).collation({ locale: 'en' }).sort({ name: 1 }).lean();
    res.json(groups.map((g) => ({ id: String(g._id), name: g.name })));
  }),
);

catalogRouter.post(
  '/groups',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const { name } = groupSchema.parse(req.body);
    try {
      const created = await db.Group.create({ name });
      res.status(201).json({ id: String(created._id), name: created.name });
    } catch (error) {
      if (isDuplicateKey(error)) throw badRequest(`A group named "${name}" already exists`);
      throw error;
    }
  }),
);

catalogRouter.patch(
  '/groups/:groupId',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const { name } = groupSchema.parse(req.body);
    try {
      const updated = await db.Group.findByIdAndUpdate(req.params.groupId, { $set: { name } }, { new: true });
      if (!updated) throw notFound('Group not found');
      res.json({ id: String(updated._id), name: updated.name });
    } catch (error) {
      if (isDuplicateKey(error)) throw badRequest(`A group named "${name}" already exists`);
      throw error;
    }
  }),
);

/** Deleting a group removes it from every musician, program and song. */
catalogRouter.delete(
  '/groups/:groupId',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const group = await db.Group.findByIdAndDelete(req.params.groupId);
    if (!group) throw notFound('Group not found');
    const pull = { $pull: { groupIds: group._id } };
    await Promise.all([
      db.Musician.updateMany({ groupIds: group._id }, pull),
      db.Season.updateMany({ groupIds: group._id }, pull),
      db.Song.updateMany({ groupIds: group._id }, pull),
    ]);
    res.status(204).end();
  }),
);

catalogRouter.get(
  '/seasons',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const seasons = await db.Season.find({}).sort({ createdAt: -1 }).lean();
    res.json(
      seasons.map((s) => ({
        id: String(s._id),
        name: s.name,
        status: s.status,
        concertDate: s.concertDate,
        venue: s.venue,
        intakeFormId: s.intakeFormId ? String(s.intakeFormId) : null,
        groupIds: (s.groupIds ?? []).map(String),
      })),
    );
  }),
);

catalogRouter.post(
  '/seasons',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const input = seasonSchema.parse(req.body);
    const created = await db.Season.create({
      name: input.name,
      concertDate: input.concertDate ?? null,
      venue: input.venue ?? null,
      notes: input.notes ?? null,
      groupIds: await resolveGroupIds(db, input.groupIds ?? []),
    });
    res.status(201).json({ id: String(created._id), name: created.name });
  }),
);

catalogRouter.patch(
  '/seasons/:seasonId',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const input = seasonUpdateSchema.parse(req.body);
    const set: Record<string, unknown> = {};
    if (input.name !== undefined) set.name = input.name;
    if (input.concertDate !== undefined) set.concertDate = input.concertDate;
    if (input.venue !== undefined) set.venue = input.venue;
    if (input.groupIds !== undefined) set.groupIds = await resolveGroupIds(db, input.groupIds);
    const updated = await db.Season.findByIdAndUpdate(req.params.seasonId, { $set: set }, { new: true });
    if (!updated) throw notFound('Program not found');
    if (input.groupIds !== undefined) {
      // A song cannot keep a group that is no longer in its program.
      await db.Song.updateMany(
        { seasonId: updated._id },
        { $pull: { groupIds: { $nin: updated.groupIds } } },
      );
    }
    res.json({ id: String(updated._id), name: updated.name });
  }),
);

catalogRouter.get(
  '/seasons/:seasonId/songs',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const songs = await db.Song.find({ seasonId: req.params.seasonId }).sort({ order: 1 }).lean();
    res.json(
      songs.map((s) => ({
        id: String(s._id),
        title: s.title,
        composer: s.composer,
        arranger: s.arranger,
        order: s.order,
        groupIds: (s.groupIds ?? []).map(String),
        librarySongId: s.librarySongId ? String(s.librarySongId) : null,
      })),
    );
  }),
);

catalogRouter.post(
  '/seasons/:seasonId/songs',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    // `librarySongId: null` means a plain new song, not a library copy.
    if (req.body?.librarySongId !== undefined && req.body.librarySongId !== null) {
      const fromLibrary = songFromLibrarySchema.parse(req.body);
      const library = Types.ObjectId.isValid(fromLibrary.librarySongId)
        ? await db.LibrarySong.findById(fromLibrary.librarySongId).lean()
        : null;
      if (!library) throw notFound('Library song not found');
      await assertCapacity(tenant, db, 'songs');
      if (library.parts.length > 0) await assertCapacity(tenant, db, 'parts', library.parts.length);
      const season = await db.Season.findById(req.params.seasonId, { groupIds: 1 }).lean();
      if (!season) throw notFound('Program not found');
      const groupIds = await songGroupsWithin(db, fromLibrary.groupIds ?? [], season.groupIds ?? []);
      const seasonId = new Types.ObjectId(req.params.seasonId);
      const [count, partCount] = await Promise.all([
        db.Song.countDocuments({ seasonId }),
        db.Part.countDocuments({ seasonId }),
      ]);
      const created = await db.Song.create({
        seasonId,
        title: library.title,
        composer: fromLibrary.composer !== undefined ? fromLibrary.composer : library.composer,
        arranger: library.arranger,
        notes: library.notes,
        order: fromLibrary.order ?? count,
        groupIds,
        librarySongId: library._id,
      });
      // The program gets its own copy, so tweaks here never touch the library.
      if (library.parts.length > 0) {
        await db.Part.insertMany(
          library.parts.map((p, index) => ({
            seasonId,
            songId: created._id,
            instrumentId: p.instrumentId,
            partNumber: p.partNumber,
            difficulty: p.difficulty,
            minPlayers: p.minPlayers,
            maxPlayers: p.maxPlayers,
            notes: p.notes,
            order: partCount + index,
          })),
        );
      }
      res.status(201).json({
        id: String(created._id),
        title: created.title,
        librarySongId: String(library._id),
        partsCopied: library.parts.length,
      });
      return;
    }
    const input = songSchema.parse(req.body);
    await assertCapacity(tenant, db, 'songs');
    const season = await db.Season.findById(req.params.seasonId, { groupIds: 1 }).lean();
    if (!season) throw notFound('Program not found');
    const groupIds = await songGroupsWithin(db, input.groupIds ?? [], season.groupIds ?? []);
    const count = await db.Song.countDocuments({ seasonId: req.params.seasonId });
    // A new song also starts a library entry, which holds its PDFs.
    const library = await db.LibrarySong.create({
      title: input.title,
      composer: input.composer ?? null,
      arranger: input.arranger ?? null,
      notes: input.notes ?? null,
      parts: [],
    });
    const created = await db.Song.create({
      seasonId: new Types.ObjectId(req.params.seasonId),
      title: input.title,
      composer: input.composer ?? null,
      arranger: input.arranger ?? null,
      notes: input.notes ?? null,
      order: input.order ?? count,
      groupIds,
      librarySongId: library._id,
    });
    res.status(201).json({
      id: String(created._id),
      title: created.title,
      librarySongId: String(library._id),
    });
  }),
);

/**
 * Removes a song from one program with its parts and their assignments. The
 * library song and its PDFs stay for other programs.
 */
catalogRouter.delete(
  '/seasons/:seasonId/songs/:songId',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    if (!Types.ObjectId.isValid(req.params.songId!)) throw notFound('Song not found');
    const song = await db.Song.findOneAndDelete({
      _id: req.params.songId,
      seasonId: req.params.seasonId,
    });
    if (!song) throw notFound('Song not found');
    const parts = await db.Part.find({ songId: song._id }, { _id: 1 }).lean();
    const partIds = parts.map((p) => p._id);
    const [assignments] = await Promise.all([
      db.Assignment.deleteMany({ partId: { $in: partIds } }),
      db.Part.deleteMany({ songId: song._id }),
    ]);
    res.json({ removed: String(song._id), partsDeleted: partIds.length, assignmentsDeleted: assignments.deletedCount });
  }),
);

async function songGroupsWithin(
  db: TenantModels,
  ids: string[],
  programGroups: Types.ObjectId[],
): Promise<Types.ObjectId[]> {
  const resolved = await resolveGroupIds(db, ids);
  const allowed = new Set(programGroups.map(String));
  if (resolved.some((id) => !allowed.has(String(id)))) {
    throw badRequest('A song can only use groups that perform in its program');
  }
  return resolved;
}

catalogRouter.patch(
  '/songs/:songId',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const input = songUpdateSchema.parse(req.body);
    const song = await db.Song.findById(req.params.songId);
    if (!song) throw notFound('Song not found');
    if (input.title !== undefined) song.title = input.title;
    if (input.composer !== undefined) song.composer = input.composer;
    if (input.groupIds !== undefined) {
      const season = await db.Season.findById(song.seasonId, { groupIds: 1 }).lean();
      song.groupIds = await songGroupsWithin(db, input.groupIds, season?.groupIds ?? []);
    }
    await song.save();
    res.json({ id: String(song._id), title: song.title, groupIds: song.groupIds.map(String) });
  }),
);

/** Parts joined with song and instrument names, ready for the board UI. */
catalogRouter.get(
  '/seasons/:seasonId/parts',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const seasonId = new Types.ObjectId(req.params.seasonId);
    const [parts, songs, instruments] = await Promise.all([
      db.Part.find({ seasonId }).sort({ order: 1, partNumber: 1 }).lean(),
      db.Song.find({ seasonId }).lean(),
      db.Instrument.find({}).lean(),
    ]);
    const songById = new Map(songs.map((s) => [String(s._id), s]));
    const instrumentById = new Map(instruments.map((i) => [String(i._id), i]));

    res.json(
      parts.map((p) => ({
        id: String(p._id),
        songId: String(p.songId),
        songTitle: songById.get(String(p.songId))?.title ?? 'Unknown song',
        instrumentId: String(p.instrumentId),
        instrumentName: instrumentById.get(String(p.instrumentId))?.name ?? 'Unknown instrument',
        partNumber: p.partNumber,
        partLabel: ordinalPartLabel(p.partNumber),
        difficulty: p.difficulty,
        minPlayers: p.minPlayers,
        maxPlayers: p.maxPlayers,
        order: p.order,
      })),
    );
  }),
);

catalogRouter.post(
  '/seasons/:seasonId/parts',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    const input = partSchema.parse(req.body);
    if (input.maxPlayers < input.minPlayers) {
      throw badRequest('maxPlayers cannot be lower than minPlayers');
    }
    await assertPartTarget(db, req.params.seasonId!, input.songId, input.instrumentId);
    await assertCapacity(tenant, db, 'parts');
    const count = await db.Part.countDocuments({ seasonId: req.params.seasonId });
    const created = await db.Part.create({
      seasonId: new Types.ObjectId(req.params.seasonId),
      songId: new Types.ObjectId(input.songId),
      instrumentId: new Types.ObjectId(input.instrumentId),
      partNumber: input.partNumber,
      difficulty: input.difficulty,
      minPlayers: input.minPlayers,
      maxPlayers: input.maxPlayers,
      notes: input.notes ?? null,
      order: count,
    });
    res.status(201).json({ id: String(created._id), partLabel: ordinalPartLabel(created.partNumber) });
  }),
);

/** Creates parts 1..count for one instrument, how a score is normally entered. */
catalogRouter.post(
  '/seasons/:seasonId/parts/bulk',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    const input = partsBulkSchema.parse(req.body);
    if (input.maxPlayers < input.minPlayers) {
      throw badRequest('maxPlayers cannot be lower than minPlayers');
    }
    await assertPartTarget(db, req.params.seasonId!, input.songId, input.instrumentId);
    const songId = new Types.ObjectId(input.songId);
    const instrumentId = new Types.ObjectId(input.instrumentId);
    // Part numbers this song already has for the instrument are kept, so
    // asking for "4" after entering 1st and 2nd adds just 3rd and 4th.
    const taken = new Set(
      (await db.Part.find({ songId, instrumentId }, { partNumber: 1 }).lean()).map((p) => p.partNumber),
    );
    const partNumbers = Array.from({ length: input.count }, (_, index) => index + 1).filter(
      (n) => !taken.has(n),
    );
    if (partNumbers.length === 0) throw conflict('This song already has those parts for that instrument');
    await assertCapacity(tenant, db, 'parts', partNumbers.length);

    const existing = await db.Part.countDocuments({ seasonId: req.params.seasonId });
    const docs = partNumbers.map((partNumber, index) => ({
      seasonId: new Types.ObjectId(req.params.seasonId),
      songId,
      instrumentId,
      partNumber,
      difficulty: input.difficulty,
      minPlayers: input.minPlayers,
      maxPlayers: input.maxPlayers,
      notes: null,
      order: existing + index,
    }));
    const created = await db.Part.insertMany(docs);
    res.status(201).json({ created: created.length, skipped: input.count - partNumbers.length });
  }),
);

catalogRouter.patch(
  '/parts/:partId',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const input = partUpdateSchema.parse(req.body);
    const part = await db.Part.findById(req.params.partId);
    if (!part) throw notFound('Part not found');
    if (
      input.instrumentId &&
      (!Types.ObjectId.isValid(input.instrumentId) ||
        !(await db.Instrument.exists({ _id: input.instrumentId, active: { $ne: false } })))
    ) {
      throw badRequest('Unknown instrument');
    }
    const minPlayers = input.minPlayers ?? part.minPlayers;
    const maxPlayers = input.maxPlayers ?? part.maxPlayers;
    if (maxPlayers < minPlayers) throw badRequest('maxPlayers cannot be lower than minPlayers');

    const set: Record<string, unknown> = {};
    if (input.instrumentId) set.instrumentId = new Types.ObjectId(input.instrumentId);
    if (input.partNumber !== undefined) set.partNumber = input.partNumber;
    if (input.difficulty) set.difficulty = input.difficulty;
    if (input.minPlayers !== undefined) set.minPlayers = input.minPlayers;
    if (input.maxPlayers !== undefined) set.maxPlayers = input.maxPlayers;
    // Checked against the stored values in the same write, so two edits to
    // opposite bounds cannot combine into min > max.
    const updated = await db.Part.findOneAndUpdate(
      {
        _id: part._id,
        $expr: {
          $lte: [input.minPlayers ?? '$minPlayers', input.maxPlayers ?? '$maxPlayers'],
        },
      },
      { $set: set },
      { new: true },
    );
    if (!updated) throw badRequest('maxPlayers cannot be lower than minPlayers');

    const instrumentChanged = String(updated.instrumentId) !== String(part.instrumentId);
    if (instrumentChanged || updated.partNumber !== part.partNumber) {
      // Players confirmed a different line, so they need to confirm again.
      await db.Assignment.updateMany(
        { partId: part._id },
        {
          $set: {
            instrumentId: updated.instrumentId,
            confirmation: { status: 'pending', respondedAt: null, note: null },
          },
        },
      );
    }
    res.json({ id: String(updated._id), partLabel: ordinalPartLabel(updated.partNumber) });
  }),
);

/**
 * Reorders one song's parts. The song's parts take the new sequence in the
 * positions they already held, and the season is renumbered 0..n so other
 * songs' parts keep their relative order.
 */
catalogRouter.put(
  '/songs/:songId/part-order',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const { partIds } = partOrderSchema.parse(req.body);
    const song = await db.Song.findById(req.params.songId, { seasonId: 1 }).lean();
    if (!song) throw notFound('Song not found');
    const seasonParts = await db.Part.find({ seasonId: song.seasonId }, { order: 1, songId: 1 })
      .sort({ order: 1, partNumber: 1, _id: 1 })
      .lean();
    const known = new Set(
      seasonParts.filter((p) => String(p.songId) === String(song._id)).map((p) => String(p._id)),
    );
    if (
      partIds.length !== known.size ||
      new Set(partIds).size !== partIds.length ||
      !partIds.every((id) => known.has(id))
    ) {
      throw badRequest('partIds must list every part of the song exactly once');
    }
    let next = 0;
    const sequence = seasonParts.map((p) => (known.has(String(p._id)) ? partIds[next++]! : String(p._id)));
    const currentOrder = new Map(seasonParts.map((p) => [String(p._id), p.order]));
    const writes = sequence
      .map((id, order) => ({ id, order }))
      .filter(({ id, order }) => currentOrder.get(id) !== order)
      .map(({ id, order }) => ({
        updateOne: { filter: { _id: new Types.ObjectId(id) }, update: { $set: { order } } },
      }));
    if (writes.length > 0) await db.Part.bulkWrite(writes);
    res.status(204).end();
  }),
);

catalogRouter.delete(
  '/parts/:partId',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const part = await db.Part.findByIdAndDelete(req.params.partId);
    if (!part) throw notFound('Part not found');
    await db.Assignment.deleteMany({ partId: part._id });
    res.status(204).end();
  }),
);

catalogRouter.get(
  '/musicians',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const seasonId = typeof req.query.seasonId === 'string' && Types.ObjectId.isValid(req.query.seasonId)
      ? new Types.ObjectId(req.query.seasonId)
      : null;
    const [musicians, counts] = await Promise.all([
      db.Musician.find({}).sort({ name: 1 }).lean(),
      db.Assignment.aggregate<{ _id: Types.ObjectId; count: number }>([
        ...(seasonId ? [{ $match: { seasonId } }] : []),
        { $group: { _id: '$musicianId', count: { $sum: 1 } } },
      ]),
    ]);
    const countByMusician = new Map(counts.map((c) => [String(c._id), c.count]));
    res.json(
      musicians.map((m) => ({
        id: String(m._id),
        name: m.name,
        email: m.email,
        phone: m.phone,
        instruments: m.instruments,
        groupPreferences: (m.groupPreferences ?? []).map((g) => ({
          groupId: String(g.groupId),
          instruments: g.instruments,
        })),
        assignedCount: countByMusician.get(String(m._id)) ?? 0,
        willingToDouble: m.willingToDouble,
        doublingSplit: m.doublingSplit ?? [],
        experienceLevel: m.experienceLevel,
        difficultyPreference: m.difficultyPreference,
        notes: m.notes ?? null,
        needsPrintedPart: m.needsPrintedPart ?? null,
        maxAssignments: m.maxAssignments,
        active: m.active,
        groupIds: (m.groupIds ?? []).map(String),
      })),
    );
  }),
);

/** Manual entry for a musician who registered by phone or paper. */
catalogRouter.post(
  '/musicians',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    const { groupIds, groupPreferences, ...input } = musicianSchema.parse(req.body);
    await assertCapacity(tenant, db, 'musicians');
    const resolved = await resolveGroupIds(db, groupIds ?? []);
    const created = await db.Musician.create({
      ...input,
      ...musicianRankings(resolved, groupPreferences, input.instruments),
      phone: input.phone ?? null,
      doublingSplit: input.doublingSplit ?? [],
      notes: input.notes ?? null,
      needsPrintedPart: input.needsPrintedPart ?? null,
      groupIds: resolved,
      sourceResponseIds: [],
    });
    res.status(201).json({ id: String(created._id), name: created.name });
  }),
);

catalogRouter.put(
  '/musicians/:id',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const { groupIds, groupPreferences, ...input } = musicianSchema.parse(req.body);
    const existing = await db.Musician.findById(req.params.id).lean();
    if (!existing) throw notFound('Musician not found');
    const resolved = groupIds !== undefined ? await resolveGroupIds(db, groupIds) : existing.groupIds;
    const rankings = musicianRankings(
      resolved,
      groupPreferences ?? existing.groupPreferences ?? [],
      input.instruments.length > 0 || groupPreferences ? input.instruments : existing.instruments,
    );
    const { doublingSplit, notes, needsPrintedPart, ...rest } = input;
    const updated = await db.Musician.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          ...rest,
          ...rankings,
          ...(rest.phone !== undefined ? { phone: rest.phone } : {}),
          ...(doublingSplit !== undefined ? { doublingSplit } : {}),
          ...(notes !== undefined ? { notes } : {}),
          ...(needsPrintedPart !== undefined ? { needsPrintedPart } : {}),
          groupIds: resolved,
        },
      },
      { new: true },
    );
    if (!updated) throw notFound('Musician not found');
    res.json({ id: String(updated._id), name: updated.name });
  }),
);

catalogRouter.put(
  '/musicians/:id/groups',
  requireAnyRole('owner', 'admin', 'director', 'assistant'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const { groupIds } = musicianGroupsSchema.parse(req.body);
    const musician = await db.Musician.findById(req.params.id, {
      instruments: 1,
      groupPreferences: 1,
    }).lean();
    if (!musician) throw notFound('Musician not found');
    const resolved = await resolveGroupIds(db, groupIds);
    // A newly joined group starts from the musician's fallback ranking.
    const updated = await db.Musician.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          groupIds: resolved,
          groupPreferences: alignGroupPreferences(
            resolved,
            musician.groupPreferences ?? [],
            musician.instruments,
          ),
        },
      },
      { new: true },
    );
    if (!updated) throw notFound('Musician not found');
    res.json({ id: String(updated._id), groupIds: updated.groupIds.map(String) });
  }),
);

/**
 * Per-group rankings aligned to the musician's groups, plus the fallback
 * ranking. At least one instrument must be ranked somewhere.
 */
function musicianRankings(
  groupIds: Types.ObjectId[],
  groupPreferences: { groupId: unknown; instruments: { instrumentId: string; rank: number }[] }[] | undefined,
  instruments: { instrumentId: string; rank: number }[],
) {
  const aligned = alignGroupPreferences(groupIds, groupPreferences ?? [], instruments);
  const fallback = fallbackRanking(instruments, aligned);
  if (fallback.length === 0) throw badRequest('Rank at least one instrument');
  return { instruments: fallback, groupPreferences: aligned };
}

/** Live usage against the tenant's effective plan limits, for the UI meters. */
catalogRouter.get(
  '/usage',
  asyncRoute(async (req: Request, res) => {
    const { tenant, db } = tenantContext(req);
    const usage = await currentUsage(db);
    res.json({ usage, limits: effectiveLimits(tenant), plan: tenant.plan, status: tenant.status });
  }),
);
