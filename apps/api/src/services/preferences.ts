import type { Types } from 'mongoose';
import {
  defaultIntakeForm,
  mergeGroupRankings,
  type InstrumentPreference,
} from '@score-assign/shared';
import type { FormFieldDoc, GroupPreferenceDoc, TenantModels } from '../models/tenant.js';

const ranked = (instruments: InstrumentPreference[]): InstrumentPreference[] =>
  [...instruments]
    .sort((a, b) => a.rank - b.rank)
    .map((p, index) => ({ instrumentId: String(p.instrumentId), rank: index + 1 }));

/**
 * Lines up a musician's per-group rankings with the groups they belong to:
 * keeps rankings for those groups only and gives every other group a copy of
 * the fallback ranking, so a musician always has a ranking in each group.
 */
export function alignGroupPreferences(
  groupIds: Types.ObjectId[],
  preferences: { groupId: unknown; instruments: InstrumentPreference[] }[],
  fallback: InstrumentPreference[],
): GroupPreferenceDoc[] {
  const byGroup = new Map(preferences.map((p) => [String(p.groupId), p.instruments]));
  return groupIds
    .map((groupId) => {
      const own = byGroup.get(String(groupId));
      const instruments = ranked(own && own.length > 0 ? own : fallback);
      return { groupId, instruments };
    })
    .filter((p) => p.instruments.length > 0);
}

/** The single ranking kept beside per-group rankings for groupless songs. */
export function fallbackRanking(
  instruments: InstrumentPreference[],
  groupPreferences: { instruments: InstrumentPreference[] }[],
): InstrumentPreference[] {
  return instruments.length > 0 ? ranked(instruments) : mergeGroupRankings(groupPreferences);
}

/**
 * One-time upgrade of data written before per-group rankings and the song
 * library existed. Safe to run on every start: it only touches records that
 * still lack the new fields.
 */
export async function migrateTenantData(db: TenantModels): Promise<void> {
  // Existing global rankings are copied to every group the musician is in.
  const musicians = await db.Musician.find(
    { 'groupIds.0': { $exists: true } },
    { groupIds: 1, instruments: 1, groupPreferences: 1 },
  ).lean();
  for (const musician of musicians) {
    const current = musician.groupPreferences ?? [];
    const covered = new Set(current.map((p) => String(p.groupId)));
    if (musician.groupIds.every((g) => covered.has(String(g)))) continue;
    await db.Musician.updateOne(
      { _id: musician._id },
      {
        $set: {
          groupPreferences: alignGroupPreferences(musician.groupIds, current, musician.instruments),
        },
      },
    );
  }

  // Every program song is backed by a library song holding a copy of its parts.
  const unlinked = await db.Song.find({ librarySongId: null }).lean();
  for (const song of unlinked) {
    const parts = await db.Part.find({ songId: song._id }).sort({ order: 1, partNumber: 1 }).lean();
    const library = await db.LibrarySong.create({
      title: song.title?.trim() || 'Untitled song',
      composer: song.composer,
      arranger: song.arranger,
      notes: song.notes,
      parts: parts.map((p) => ({
        instrumentId: p.instrumentId,
        partNumber: p.partNumber,
        difficulty: p.difficulty,
        minPlayers: p.minPlayers,
        maxPlayers: p.maxPlayers,
        notes: p.notes,
      })),
    });
    await db.Song.updateOne({ _id: song._id, librarySongId: null }, { $set: { librarySongId: library._id } });
  }

  await migrateIntakeForms(db);
}

/**
 * Ensures every intake form has the mandatory `printed_part` question, places
 * `instruments` above `doubling`, and includes `intermediate_advanced` in the
 * experience options. Idempotent and safe on every start.
 */
export async function migrateIntakeForms(db: TenantModels): Promise<void> {
  const defaultPrintedPart = defaultIntakeForm().fields.find((f) => f.role === 'printed_part');
  const forms = await db.IntakeForm.find({}).lean();
  for (const form of forms) {
    let changed = false;
    const fields: FormFieldDoc[] = form.fields.map((f) => ({
      ...f,
      options: f.options.map((o) => ({ ...o })),
    }));

    const printed = fields.find((f) => f.role === 'printed_part');
    if (!printed && defaultPrintedPart) {
      const maxOrder = fields.reduce((max, f) => Math.max(max, f.order), 0);
      const usedKeys = new Set(fields.map((f) => f.key));
      let key = defaultPrintedPart.key;
      for (let suffix = 2; usedKeys.has(key); suffix += 1) {
        key = `${defaultPrintedPart.key}_${suffix}`;
      }
      fields.push({
        key,
        label: defaultPrintedPart.label,
        helpText: defaultPrintedPart.helpText ?? null,
        type: defaultPrintedPart.type,
        role: 'printed_part',
        required: defaultPrintedPart.required,
        enabled: true,
        options: defaultPrintedPart.options.map((o) => ({ ...o })),
        order: maxOrder + 1,
      });
      changed = true;
    } else if (printed && printed.enabled === false) {
      printed.enabled = true;
      changed = true;
    }

    const instrumentsField = fields.find((f) => f.role === 'instruments');
    const doublingField = fields.find((f) => f.role === 'doubling');
    if (instrumentsField && doublingField && instrumentsField.order > doublingField.order) {
      const prevOrder = instrumentsField.order;
      instrumentsField.order = doublingField.order;
      doublingField.order = prevOrder;
      changed = true;
    }

    const expField = fields.find((f) => f.role === 'experience');
    if (
      expField &&
      expField.options.some((o) => o.value === 'intermediate') &&
      !expField.options.some((o) => o.value === 'intermediate_advanced')
    ) {
      const idx = expField.options.findIndex((o) => o.value === 'intermediate');
      expField.options.splice(idx + 1, 0, {
        value: 'intermediate_advanced',
        label: 'Intermediate to Advanced',
      });
      changed = true;
    }

    if (changed) {
      await db.IntakeForm.updateOne({ _id: form._id }, { $set: { fields } });
    }
  }
}
