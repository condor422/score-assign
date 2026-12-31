import type { Readable } from 'node:stream';
import { Router, type Request } from 'express';
import { Types } from 'mongoose';
import { ZipArchive } from 'archiver';
import { ordinalPartLabel } from '@score-assign/shared';
import { requireAuth, requireRole, tenantContext } from '../middleware/context.js';
import { asyncRoute, notFound } from '../middleware/errors.js';
import { objectStorage, type ObjectStorage } from '../services/storage.js';
import type { TenantModels } from '../models/tenant.js';

export const exportsRouter = Router();
exportsRouter.use(requireAuth);

interface PrintedPartRow {
  musicianName: string;
  songId: string;
  librarySongId: string | null;
  songTitle: string;
  instrumentId: string;
  instrumentName: string;
  partNumber: number;
  partLabel: string;
  partName: string;
}

function csvCell(value: string): string {
  // Neutralize spreadsheet formula prefixes (=, +, -, @, tab, CR) so exported names cannot execute formulas.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function csvLine(cells: string[]): string {
  return cells.map(csvCell).join(',');
}

function safeFilePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'file';
}

function openReadable(storage: ObjectStorage, key: string): Promise<Readable | null> {
  return new Promise((resolve) => {
    const stream = storage.stream(key);
    const onReadable = (): void => {
      stream.off('error', onError);
      stream.off('end', onEnd);
      resolve(stream);
    };
    const onEnd = (): void => {
      stream.off('error', onError);
      stream.off('readable', onReadable);
      resolve(stream);
    };
    const onError = (): void => {
      stream.off('readable', onReadable);
      stream.off('end', onEnd);
      stream.destroy();
      resolve(null);
    };
    stream.once('readable', onReadable);
    stream.once('end', onEnd);
    stream.once('error', onError);
  });
}

async function loadPrintedPartRows(
  db: TenantModels,
  seasonId: Types.ObjectId,
): Promise<PrintedPartRow[]> {
  const season = await db.Season.findById(seasonId, { _id: 1 }).lean();
  if (!season) throw notFound('Season not found');

  const [musicians, assignments, parts, songs, instruments] = await Promise.all([
    db.Musician.find({ needsPrintedPart: true }, { _id: 1, name: 1 }).lean(),
    db.Assignment.find({ seasonId }).lean(),
    db.Part.find({ seasonId }).lean(),
    db.Song.find({ seasonId }).lean(),
    db.Instrument.find({}).lean(),
  ]);

  const musicianById = new Map(musicians.map((m) => [String(m._id), m]));
  const partById = new Map(parts.map((p) => [String(p._id), p]));
  const songById = new Map(songs.map((s) => [String(s._id), s]));
  const instrumentById = new Map(instruments.map((i) => [String(i._id), i]));

  const rows: PrintedPartRow[] = [];
  for (const assignment of assignments) {
    const musician = musicianById.get(String(assignment.musicianId));
    if (!musician) continue;
    const part = partById.get(String(assignment.partId));
    if (!part) continue;
    const song = songById.get(String(part.songId));
    const songTitle = song?.title ?? 'Unknown song';
    const instrumentName = instrumentById.get(String(part.instrumentId))?.name ?? 'Unknown';
    const partLabel = ordinalPartLabel(part.partNumber);
    rows.push({
      musicianName: musician.name,
      songId: String(part.songId),
      librarySongId: song?.librarySongId ? String(song.librarySongId) : null,
      songTitle,
      instrumentId: String(part.instrumentId),
      instrumentName,
      partNumber: part.partNumber,
      partLabel,
      partName: `${songTitle} — ${instrumentName} ${partLabel}`,
    });
  }

  rows.sort(
    (a, b) =>
      a.musicianName.localeCompare(b.musicianName) ||
      a.songTitle.localeCompare(b.songTitle) ||
      a.instrumentName.localeCompare(b.instrumentName) ||
      a.partNumber - b.partNumber,
  );
  return rows;
}

exportsRouter.get(
  '/seasons/:seasonId/printed-parts.csv',
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const seasonId = new Types.ObjectId(req.params.seasonId);
    const rows = await loadPrintedPartRows(db, seasonId);

    const lines = [
      csvLine(['Musician Name', 'Part Name', 'Song Title', 'Instrument', 'Part Label']),
      ...rows.map((r) =>
        csvLine([r.musicianName, r.partName, r.songTitle, r.instrumentName, r.partLabel]),
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="printed-parts.csv"');
    res.send(`${lines.join('\r\n')}\r\n`);
  }),
);

exportsRouter.get(
  '/seasons/:seasonId/printed-parts.zip',
  requireRole('director'),
  asyncRoute(async (req: Request, res) => {
    const { db } = tenantContext(req);
    const seasonId = new Types.ObjectId(req.params.seasonId);
    const rows = await loadPrintedPartRows(db, seasonId);

    const librarySongIds = [
      ...new Set(rows.map((r) => r.librarySongId).filter((id): id is string => Boolean(id))),
    ].map((id) => new Types.ObjectId(id));

    const songFiles =
      librarySongIds.length > 0
        ? await db.SongFile.find({ librarySongId: { $in: librarySongIds } })
            .sort({ createdAt: 1 })
            .lean()
        : [];

    const filesByKey = new Map<string, typeof songFiles>();
    for (const file of songFiles) {
      const key = `${String(file.librarySongId)}:${String(file.instrumentId)}:${file.partNumber}`;
      filesByKey.set(key, [...(filesByKey.get(key) ?? []), file]);
    }

    const storage = objectStorage();
    const includedByFileId = new Map<string, string | null>();
    const usedZipNames = new Set<string>(['manifest.csv']);

    const uniqueZipName = (songTitle: string, filename: string): string => {
      const base = `${safeFilePart(songTitle)}/${safeFilePart(filename)}`;
      if (!usedZipNames.has(base)) {
        usedZipNames.add(base);
        return base;
      }
      let suffix = 2;
      while (usedZipNames.has(`${safeFilePart(songTitle)}/${suffix}_${safeFilePart(filename)}`)) {
        suffix += 1;
      }
      const next = `${safeFilePart(songTitle)}/${suffix}_${safeFilePart(filename)}`;
      usedZipNames.add(next);
      return next;
    };

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="printed-parts.zip"');

    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('error', (err: Error) => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy(err);
    });
    archive.pipe(res);

    // Stream each distinct matching PDF once; missing/unreadable files are flagged in the manifest.
    const manifestLines = [
      csvLine([
        'Musician Name',
        'Part Name',
        'Song Title',
        'Instrument',
        'Part Label',
        'Filename',
        'Missing File',
      ]),
    ];

    for (const row of rows) {
      const key = row.librarySongId
        ? `${row.librarySongId}:${row.instrumentId}:${row.partNumber}`
        : null;
      const matches = key ? filesByKey.get(key) ?? [] : [];
      const includedNames: string[] = [];

      for (const file of matches) {
        const fileId = String(file._id);
        let zipName = includedByFileId.get(fileId);
        if (zipName === undefined) {
          const stream = await openReadable(storage, file.objectKey);
          if (stream) {
            const entryName = uniqueZipName(row.songTitle, file.filename);
            zipName = entryName;
            if (stream.readableEnded) {
              archive.append(Buffer.alloc(0), { name: entryName });
            } else {
              await new Promise<void>((resolve, reject) => {
                stream.once('end', resolve);
                stream.once('error', reject);
                archive.append(stream, { name: entryName });
              });
            }
          } else {
            zipName = null;
          }
          includedByFileId.set(fileId, zipName);
        }
        if (zipName) includedNames.push(zipName);
      }

      const missing = includedNames.length === 0;
      manifestLines.push(
        csvLine([
          row.musicianName,
          row.partName,
          row.songTitle,
          row.instrumentName,
          row.partLabel,
          includedNames.join('; '),
          missing ? 'yes' : 'no',
        ]),
      );
    }

    archive.append(`${manifestLines.join('\r\n')}\r\n`, { name: 'manifest.csv' });
    await archive.finalize();
  }),
);
