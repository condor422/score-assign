import { randomUUID } from 'node:crypto';
import { PassThrough, type Readable } from 'node:stream';
import { Router, type Request } from 'express';
import busboy from 'busboy';
import { Types } from 'mongoose';
import {
  librarySongSchema,
  librarySongUpdateSchema,
  libraryPartsFromSongSchema,
  ordinalPartLabel,
  songFileTagSchema,
} from '@score-assign/shared';
import { requireAnyRole, requireAuth, tenantContext } from '../middleware/context.js';
import { asyncRoute, badRequest, conflict, notFound } from '../middleware/errors.js';
import type { LibrarySongDoc, TenantModels } from '../models/tenant.js';
import { objectStorage } from '../services/storage.js';

export const libraryRouter = Router();
libraryRouter.use(requireAuth);

const PDF_MAGIC = Buffer.from('%PDF');

function serializeLibrarySong(song: LibrarySongDoc, usedBy = 0) {
  return {
    id: String(song._id),
    title: song.title,
    composer: song.composer,
    arranger: song.arranger,
    notes: song.notes,
    parts: song.parts.map((p) => ({
      instrumentId: String(p.instrumentId),
      partNumber: p.partNumber,
      partLabel: ordinalPartLabel(p.partNumber),
      difficulty: p.difficulty,
      minPlayers: p.minPlayers,
      maxPlayers: p.maxPlayers,
      notes: p.notes,
    })),
    usedBy,
  };
}

async function assertInstruments(db: TenantModels, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.some((id) => !Types.ObjectId.isValid(id))) throw badRequest('Unknown instrument');
  const found = await db.Instrument.countDocuments({ _id: { $in: unique }, active: { $ne: false } });
  if (found !== unique.length) throw badRequest('Unknown instrument');
}

function toLibraryParts(parts: { instrumentId: string; partNumber: number; difficulty: LibrarySongDoc['parts'][number]['difficulty']; minPlayers: number; maxPlayers: number; notes?: string | null }[]) {
  const seen = new Set<string>();
  return parts.map((p) => {
    if (p.maxPlayers < p.minPlayers) throw badRequest('maxPlayers cannot be lower than minPlayers');
    const key = `${p.instrumentId}:${p.partNumber}`;
    if (seen.has(key)) throw badRequest('Each instrument part may appear only once');
    seen.add(key);
    return { ...p, instrumentId: new Types.ObjectId(p.instrumentId), notes: p.notes ?? null };
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

libraryRouter.get(
  '/library/songs',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const filter = search ? { title: { $regex: escapeRegExp(search), $options: 'i' } } : {};
    const [songs, usage] = await Promise.all([
      db.LibrarySong.find(filter).collation({ locale: 'en', strength: 2 }).sort({ title: 1 }).lean(),
      db.Song.aggregate<{ _id: Types.ObjectId; count: number }>([
        { $match: { librarySongId: { $ne: null } } },
        { $group: { _id: '$librarySongId', count: { $sum: 1 } } },
      ]),
    ]);
    const usedBy = new Map(usage.map((u) => [String(u._id), u.count]));
    res.json(songs.map((s) => serializeLibrarySong(s, usedBy.get(String(s._id)) ?? 0)));
  }),
);

const requireLibraryWrite = requireAnyRole('owner', 'admin', 'librarian');
const requireLibraryFileRead = requireAnyRole('owner', 'admin', 'director', 'assistant', 'librarian');

libraryRouter.post(
  '/library/songs',
  requireLibraryWrite,
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const input = librarySongSchema.parse(req.body);
    await assertInstruments(db, input.parts.map((p) => p.instrumentId));
    const created = await db.LibrarySong.create({
      title: input.title,
      composer: input.composer ?? null,
      arranger: input.arranger ?? null,
      notes: input.notes ?? null,
      parts: toLibraryParts(input.parts),
    });
    res.status(201).json(serializeLibrarySong(created.toObject()));
  }),
);

libraryRouter.get(
  '/library/songs/:id',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const song = await db.LibrarySong.findById(req.params.id).lean();
    if (!song) throw notFound('Library song not found');
    res.json(serializeLibrarySong(song, await db.Song.countDocuments({ librarySongId: song._id })));
  }),
);

/** Edits the library entry only; songs already in programs keep their copies. */
libraryRouter.patch(
  '/library/songs/:id',
  requireLibraryWrite,
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const input = librarySongUpdateSchema.parse(req.body);
    const song = await db.LibrarySong.findById(req.params.id);
    if (!song) throw notFound('Library song not found');
    if (input.title !== undefined) song.title = input.title;
    if (input.composer !== undefined) song.composer = input.composer ?? null;
    if (input.arranger !== undefined) song.arranger = input.arranger ?? null;
    if (input.notes !== undefined) song.notes = input.notes ?? null;
    if (input.parts !== undefined) {
      await assertInstruments(db, input.parts.map((p) => p.instrumentId));
      song.set('parts', toLibraryParts(input.parts));
    }
    await song.save();
    res.json(serializeLibrarySong(song.toObject()));
  }),
);

/** Saves a program copy's current parts back to the library song it came from. */
libraryRouter.put(
  '/library/songs/:id/parts',
  requireLibraryWrite,
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const { fromSongId } = libraryPartsFromSongSchema.parse(req.body);
    const song = await db.LibrarySong.findById(req.params.id);
    if (!song) throw notFound('Library song not found');
    const programSong = await db.Song.findOne({ _id: fromSongId, librarySongId: song._id }).lean();
    if (!programSong) throw badRequest('That program song was not added from this library song');
    const parts = await db.Part.find({ songId: programSong._id }).sort({ order: 1, partNumber: 1 }).lean();
    song.set(
      'parts',
      parts.map((p) => ({
        instrumentId: p.instrumentId,
        partNumber: p.partNumber,
        difficulty: p.difficulty,
        minPlayers: p.minPlayers,
        maxPlayers: p.maxPlayers,
        notes: p.notes,
      })),
    );
    await song.save();
    res.json(serializeLibrarySong(song.toObject()));
  }),
);

libraryRouter.delete(
  '/library/songs/:id',
  requireLibraryWrite,
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const song = await db.LibrarySong.findById(req.params.id);
    if (!song) throw notFound('Library song not found');
    if (await db.Song.exists({ librarySongId: song._id })) {
      throw conflict('Remove this song from every program before deleting it from the library');
    }
    const files = await db.SongFile.find({ librarySongId: song._id }).lean();
    const storage = objectStorage();
    await Promise.all(files.map((f) => storage.remove(f.objectKey)));
    await db.SongFile.deleteMany({ librarySongId: song._id });
    await song.deleteOne();
    res.status(204).end();
  }),
);

function serializeFile(file: { _id: Types.ObjectId; instrumentId: Types.ObjectId; partNumber: number; filename: string; size: number; createdAt: Date }) {
  return {
    id: String(file._id),
    instrumentId: String(file.instrumentId),
    partNumber: file.partNumber,
    partLabel: ordinalPartLabel(file.partNumber),
    filename: file.filename,
    size: file.size,
    createdAt: file.createdAt,
  };
}

libraryRouter.get(
  '/library/songs/:id/files',
  requireLibraryFileRead,
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const files = await db.SongFile.find({ librarySongId: req.params.id })
      .sort({ instrumentId: 1, partNumber: 1, createdAt: 1 })
      .lean();
    res.json(files.map(serializeFile));
  }),
);

/**
 * A tag must name a part this song really has: in the library definition or
 * in any program's copy of it.
 */
async function assertPartTag(db: TenantModels, song: LibrarySongDoc, instrumentId: string, partNumber: number) {
  if (
    !Types.ObjectId.isValid(instrumentId) ||
    !(await db.Instrument.exists({ _id: instrumentId, active: { $ne: false } }))
  ) {
    throw badRequest('Unknown instrument');
  }
  const inLibrary = song.parts.some(
    (p) => String(p.instrumentId) === instrumentId && p.partNumber === partNumber,
  );
  if (inLibrary) return;
  const copies = await db.Song.find({ librarySongId: song._id }, { _id: 1 }).lean();
  const inProgram = await db.Part.exists({
    songId: { $in: copies.map((c) => c._id) },
    instrumentId: new Types.ObjectId(instrumentId),
    partNumber,
  });
  if (!inProgram) throw badRequest('This song has no such part to attach a PDF to');
}

/** Streams one multipart PDF to storage; tags come from the query string. */
libraryRouter.post(
  '/library/songs/:id/files',
  requireLibraryWrite,
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const tag = songFileTagSchema.parse(req.query);
    const song = await db.LibrarySong.findById(req.params.id).lean();
    if (!song) throw notFound('Library song not found');
    await assertPartTag(db, song, tag.instrumentId, tag.partNumber);
    if (!req.is('multipart/form-data')) throw badRequest('Upload the PDF as multipart/form-data');

    const objectKey = `library/${String(song._id)}/${tag.instrumentId}/${tag.partNumber}/${randomUUID()}.pdf`;
    const storage = objectStorage();
    let received: { filename: string; size: number };
    try {
      received = await receivePdf(req, (body) => storage.put(objectKey, body, 'application/pdf'));
    } catch (error) {
      await storage.remove(objectKey).catch(() => undefined);
      throw error;
    }
    const { filename, size } = received;

    const file = await db.SongFile.create({
      librarySongId: song._id,
      instrumentId: new Types.ObjectId(tag.instrumentId),
      partNumber: tag.partNumber,
      objectKey,
      filename,
      contentType: 'application/pdf',
      size,
      uploadedBy: req.auth?.email ?? null,
    });
    res.status(201).json(serializeFile(file));
  }),
);

/**
 * Reads the first file field of a multipart request, rejecting anything that
 * is not declared as a PDF or does not start with the %PDF signature, and
 * streams the rest straight through to `store` without buffering it.
 */
function receivePdf(
  req: Request,
  store: (body: Readable) => Promise<number>,
): Promise<{ filename: string; size: number }> {
  return new Promise((resolve, reject) => {
    let handled = false;
    let body: PassThrough | null = null;
    let parser: busboy.Busboy;
    try {
      parser = busboy({ headers: req.headers, limits: { files: 1 } });
    } catch {
      reject(badRequest('Upload the PDF as multipart/form-data'));
      return;
    }
    parser.on('file', (_field, stream, info) => {
      if (handled) {
        stream.resume();
        return;
      }
      handled = true;
      const filename = (info.filename || 'part.pdf').slice(0, 200);
      if (info.mimeType !== 'application/pdf') {
        stream.resume();
        reject(badRequest('Only PDF files can be uploaded'));
        return;
      }
      let head = Buffer.alloc(0);
      let upload: Promise<number> | null = null;
      stream.on('data', (chunk: Buffer) => {
        if (body) return;
        head = Buffer.concat([head, chunk]);
        if (head.length < PDF_MAGIC.length) return;
        stream.removeAllListeners('data');
        stream.pause();
        if (!head.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
          stream.resume();
          reject(badRequest('That file is not a valid PDF'));
          return;
        }
        body = new PassThrough();
        upload = store(body);
        body.write(head);
        stream.pipe(body);
        upload.then((size) => resolve({ filename, size }), reject);
      });
      stream.on('end', () => {
        if (!body) reject(badRequest('That file is not a valid PDF'));
      });
      stream.on('error', reject);
    });
    parser.on('close', () => {
      if (!handled) reject(badRequest('Attach a PDF file'));
    });
    parser.on('error', () => reject(badRequest('Could not read the upload')));
    req.on('close', () => {
      if (req.complete) return;
      const cancelled = badRequest('The upload was cancelled');
      body?.destroy(cancelled);
      parser.destroy();
      reject(cancelled);
    });
    req.pipe(parser);
  });
}

libraryRouter.get(
  '/library/songs/:id/files/:fileId/download',
  requireLibraryFileRead,
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const file = await db.SongFile.findOne({ _id: req.params.fileId, librarySongId: req.params.id }).lean();
    if (!file) throw notFound('File not found');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename.replace(/["\\\r\n]/g, '')}"`);
    const stream = objectStorage().stream(file.objectKey);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }),
);

libraryRouter.delete(
  '/library/songs/:id/files/:fileId',
  requireLibraryWrite,
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const file = await db.SongFile.findOneAndDelete({ _id: req.params.fileId, librarySongId: req.params.id });
    if (!file) throw notFound('File not found');
    await objectStorage().remove(file.objectKey);
    res.status(204).end();
  }),
);
