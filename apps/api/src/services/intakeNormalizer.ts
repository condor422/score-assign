import {
  difficultySchema,
  doublingSplitSchema,
  experienceLevelSchema,
  type Difficulty,
  type DoublingSplitEntry,
  type ExperienceLevel,
  type FieldRole,
  type FormField,
  type InstrumentPreference,
  mergeGroupRankings,
} from '@score-assign/shared';
import { badRequest } from '../middleware/errors.js';
import type { IntakeFormDoc, InstrumentDoc } from '../models/tenant.js';

export interface NormalizedIntake {
  name: string;
  email: string;
  phone: string | null;
  instruments: InstrumentPreference[];
  /** Per-group rankings; present only when the form asked for groups. */
  groupPreferences?: { groupId: string; instruments: InstrumentPreference[] }[];
  willingToDouble: boolean | null;
  doublingSplit?: DoublingSplitEntry[];
  experienceLevel: ExperienceLevel | null;
  difficultyPreference: Difficulty | null;
  notes: string | null;
  needsPrintedPart: boolean | null;
  /** Present only when the form asks which groups the musician plays in. */
  groupIds?: string[];
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function truthy(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  const text = asString(value)?.toLowerCase();
  if (!text) return null;
  if (['yes', 'true', '1'].includes(text)) return true;
  if (['no', 'false', '0'].includes(text)) return false;
  return null;
}

/**
 * Validates a submission against its form definition and derives the fields
 * the assignment engine needs. The raw answers are stored untouched alongside
 * this projection.
 */
export function validateAndNormalize(
  form: Pick<IntakeFormDoc, 'fields'>,
  answers: Record<string, unknown>,
  instruments: Pick<InstrumentDoc, '_id' | 'name'>[],
  groups: { _id: unknown; name?: string }[] = [],
): NormalizedIntake {
  const fields = [...form.fields].sort((a, b) => a.order - b.order);
  const known = new Set(fields.map((f) => f.key));
  known.add('doublingSplit');
  for (const key of Object.keys(answers)) {
    if (!known.has(key)) throw badRequest(`Unknown field "${key}"`);
  }

  for (const field of fields) {
    if (field.enabled === false) continue;
    const value = answers[field.key];
    const empty =
      value === undefined ||
      value === null ||
      value === '' ||
      (Array.isArray(value) && value.length === 0);
    // The page hides the groups question while the workspace has no groups.
    const answerable = field.role !== 'groups' || groups.length > 0;
    if (field.required && empty && answerable) throw badRequest(`"${field.label}" is required`);
    if (empty) continue;
    assertFieldShape(field, value);
  }

  const byRole = new Map<FieldRole, string>();
  for (const field of fields) {
    if (field.enabled === false) continue;
    if (field.role) byRole.set(field.role, field.key);
  }
  const read = (role: FieldRole): unknown => {
    const key = byRole.get(role);
    return key === undefined ? undefined : answers[key];
  };

  const name = asString(read('name'));
  const email = asString(read('email'))?.toLowerCase() ?? null;
  if (!name) throw badRequest('A name field is required on this form');
  if (!email) throw badRequest('An email field is required on this form');

  const validIds = new Set(instruments.map((i) => String(i._id)));
  const groupIds = byRole.has('groups') ? normalizeGroups(read('groups'), groups) : undefined;
  const rawInstruments = read('instruments');
  let ranked: InstrumentPreference[];
  let groupPreferences: NormalizedIntake['groupPreferences'];
  if (isRankingByGroup(rawInstruments)) {
    // One ranking per selected group, keyed by group id.
    groupPreferences = (groupIds ?? []).map((groupId) => {
      const ranking = normalizeInstruments(rawInstruments[groupId], validIds);
      if (ranking.length === 0) {
        const name = groups.find((g) => String(g._id) === groupId)?.name ?? 'each group';
        throw badRequest(`Rank at least one instrument for ${name}`);
      }
      return { groupId, instruments: ranking };
    });
    ranked = mergeGroupRankings(groupPreferences);
  } else {
    ranked = normalizeInstruments(rawInstruments, validIds);
    // A single ranking applies to every group the musician picked.
    if (groupIds) groupPreferences = groupIds.map((groupId) => ({ groupId, instruments: ranked }));
  }
  if (ranked.length === 0) throw badRequest('Select at least one instrument you can play');

  const experienceRaw = asString(read('experience'));
  const difficultyRaw = asString(read('difficulty'));
  const willingToDouble = ranked.length > 1 ? truthy(read('doubling')) : null;
  const doublingSplit =
    willingToDouble === true && ranked.length > 1
      ? normalizeDoublingSplit(answers.doublingSplit, ranked)
      : undefined;

  return {
    name,
    email,
    phone: asString(read('phone')),
    instruments: ranked,
    willingToDouble,
    ...(doublingSplit ? { doublingSplit } : {}),
    experienceLevel: experienceLevelSchema.safeParse(experienceRaw).data ?? null,
    difficultyPreference: difficultySchema.safeParse(difficultyRaw).data ?? null,
    notes: asString(read('notes')),
    needsPrintedPart: truthy(read('printed_part')),
    ...(groupIds ? { groupIds, groupPreferences: groupPreferences ?? [] } : {}),
  };
}

function normalizeDoublingSplit(
  value: unknown,
  ranked: InstrumentPreference[],
): DoublingSplitEntry[] | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = doublingSplitSchema.safeParse(value);
  if (!parsed.success) {
    throw badRequest('Doubling split must list whole-number percentages between 0 and 100');
  }
  if (parsed.data.length === 0) return undefined;
  const rankedIds = new Set(ranked.map((r) => r.instrumentId));
  const seen = new Set<string>();
  let total = 0;
  for (const entry of parsed.data) {
    if (!rankedIds.has(entry.instrumentId)) {
      throw badRequest('Doubling split includes an instrument that was not ranked');
    }
    if (seen.has(entry.instrumentId)) {
      throw badRequest('Doubling split lists the same instrument more than once');
    }
    seen.add(entry.instrumentId);
    total += entry.percent;
  }
  if (total !== 100) {
    throw badRequest('Doubling percentages must total 100%');
  }
  return parsed.data;
}

function isRankingByGroup(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeGroups(value: unknown, groups: { _id: unknown }[]): string[] {
  if (!Array.isArray(value)) return [];
  const valid = new Set(groups.map((g) => String(g._id)));
  return [...new Set(value.map(String))].filter((id) => valid.has(id));
}

function assertFieldShape(field: FormField | IntakeFormDoc['fields'][number], value: unknown): void {
  switch (field.type) {
    case 'checkbox':
      if (!Array.isArray(value)) throw badRequest(`"${field.label}" expects a list`);
      break;
    case 'instrument_ranking':
      // A list, or one list per group keyed by group id.
      if (
        !Array.isArray(value) &&
        !(isRankingByGroup(value) && Object.values(value).every((v) => Array.isArray(v)))
      ) {
        throw badRequest(`"${field.label}" expects a list`);
      }
      break;
    case 'boolean':
      if (truthy(value) === null) throw badRequest(`"${field.label}" expects yes or no`);
      break;
    case 'radio': {
      const allowed = field.options.map((o) => o.value);
      if (allowed.length > 0 && !allowed.includes(String(value))) {
        throw badRequest(`"${field.label}" has an unexpected answer`);
      }
      break;
    }
    case 'email':
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(value))) {
        throw badRequest(`"${field.label}" must be a valid email address`);
      }
      break;
    default:
      if (typeof value !== 'string' && typeof value !== 'number') {
        throw badRequest(`"${field.label}" expects text`);
      }
  }
}

/**
 * The ranking field arrives as an ordered array of instrument ids (drag order,
 * most preferred first). A plain checkbox list is accepted too, in which case
 * selection order becomes the ranking.
 */
function normalizeInstruments(value: unknown, validIds: Set<string>): InstrumentPreference[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: InstrumentPreference[] = [];
  for (const entry of value) {
    const id =
      typeof entry === 'string'
        ? entry
        : typeof entry === 'object' && entry !== null
          ? asString((entry as { instrumentId?: unknown }).instrumentId)
          : null;
    if (!id) continue;
    if (!validIds.has(id)) throw badRequest('Unknown instrument selected');
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({ instrumentId: id, rank: result.length + 1 });
  }
  return result;
}
