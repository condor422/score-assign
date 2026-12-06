import { Types } from 'mongoose';
import {
  defaultInstruments,
  defaultIntakeForm,
  freeLimits,
  planCatalog,
  reservedSlugs,
  seedDiscountCodes,
} from '@score-assign/shared';
import { config } from '../config.js';
import { getBaseConnection } from '../db/connection.js';
import { listPriceCents } from './billing.js';
import { getTenantModels, tenantDbName } from '../db/tenantRegistry.js';
import { platformModels, type TenantDoc } from '../models/platform.js';
import type { TenantModels } from '../models/tenant.js';
import { conflict } from '../middleware/errors.js';
import { logger } from '../logger.js';
import { migrateTenantData } from './preferences.js';

/** Idempotently loads the plan and launch discount catalogue. */
export async function ensurePlatformCatalog(): Promise<void> {
  const { Plan, DiscountCode } = platformModels(getBaseConnection());
  for (const plan of planCatalog) {
    await Plan.updateOne(
      { key: plan.key },
      {
        $setOnInsert: {
          key: plan.key,
          name: plan.name,
          priceCents: plan.key === 'free' ? plan.priceCents : listPriceCents(plan.key),
          currency: 'usd',
          interval: plan.interval,
          limits: plan.limits,
          active: true,
        },
      },
      { upsert: true },
    );
  }
  for (const code of seedDiscountCodes) {
    await DiscountCode.updateOne(
      { code: code.code },
      { $setOnInsert: { ...code, redemptionCount: 0 } },
      { upsert: true },
    );
  }
  // Launch codes created before the monthly plan existed applied to annual
  // only. Widen them once; later admin edits must survive restarts.
  const marker = await getBaseConnection()
    .collection<{ _id: string; appliedAt: Date }>('migrations')
    .updateOne(
      { _id: 'launch-codes-monthly' },
      { $setOnInsert: { appliedAt: new Date() } },
      { upsert: true },
    );
  if (marker.upsertedCount === 1) {
    await DiscountCode.updateMany(
      { code: { $in: seedDiscountCodes.map((c) => c.code) }, appliesToPlanKeys: ['annual'] },
      { $set: { appliesToPlanKeys: ['monthly', 'annual'] } },
    );
  }
}

export interface ProvisionResult {
  tenant: TenantDoc;
  db: TenantModels;
}

/**
 * Creates a tenant plus its dedicated database, seeded with the flute-choir
 * instrument list, a first season and a draft intake form so the workspace is
 * immediately usable.
 */
export async function provisionTenant(params: {
  name: string;
  slug: string;
  contactEmail: string;
}): Promise<ProvisionResult> {
  const { Tenant } = platformModels(getBaseConnection());
  const slug = params.slug.toLowerCase();
  if (reservedSlugs.has(slug)) throw conflict(`"${slug}" is reserved`);
  if (await Tenant.exists({ slug })) throw conflict(`Workspace "${slug}" is already taken`);

  const tenantId = new Types.ObjectId();
  const trialEndsAt = new Date(Date.now() + config.TRIAL_DAYS * 24 * 60 * 60 * 1000);

  const tenant = await Tenant.create({
    _id: tenantId,
    slug,
    name: params.name,
    contactEmail: params.contactEmail,
    dbName: tenantDbName(String(tenantId)),
    // Trials start with paid capacity and fall back to free limits on expiry.
    status: 'trialing',
    plan: 'free',
    limits: freeLimits,
    trialEndsAt,
    currentPeriodEnd: null,
  });

  const db = getTenantModels(tenant.dbName);
  await seedTenantData(db);
  return { tenant, db };
}

export async function seedTenantData(db: TenantModels): Promise<void> {
  await ensureDefaultInstruments(db);

  let season = await db.Season.findOne({});
  if (!season) {
    season = await db.Season.create({ name: currentSeasonName(), status: 'planning' });
  }

  const form = await db.IntakeForm.findOne({});
  if (!form) {
    const template = defaultIntakeForm();
    const created = await db.IntakeForm.create({
      ...template,
      seasonId: season._id,
      fields: template.fields.map((f) => ({ ...f, helpText: f.helpText ?? null, role: f.role ?? null })),
    });
    season.intakeFormId = created._id;
    await season.save();
  }
}

/**
 * Adds any default instrument a workspace is missing, slotted in right after
 * the default instrument that precedes it, so catalog additions reach
 * existing tenants without disturbing their own instruments.
 */
export async function ensureDefaultInstruments(db: TenantModels): Promise<void> {
  const existing = await db.Instrument.find({}).lean();
  if (existing.length === 0) {
    // Upserts, so signup seeding and the startup upgrade can safely overlap.
    await db.Instrument.bulkWrite(
      defaultInstruments.map((i) => ({
        updateOne: {
          filter: { key: i.key },
          update: { $setOnInsert: { key: i.key, name: i.name, order: i.order, active: true } },
          upsert: true,
        },
      })),
    );
    return;
  }

  const byKey = new Map(existing.map((i) => [i.key, { order: i.order }]));
  const names = new Set(existing.map((i) => i.name.trim().toLowerCase()));
  for (const [index, instrument] of defaultInstruments.entries()) {
    if (byKey.has(instrument.key) || names.has(instrument.name.toLowerCase())) continue;
    const previous = defaultInstruments
      .slice(0, index)
      .reverse()
      .map((d) => byKey.get(d.key))
      .find((d) => d !== undefined);
    const order = (previous?.order ?? 0) + 1;
    await db.Instrument.updateMany({ order: { $gte: order } }, { $inc: { order: 1 } });
    await db.Instrument.updateOne(
      { key: instrument.key },
      { $setOnInsert: { key: instrument.key, name: instrument.name, order, active: true } },
      { upsert: true },
    );
    // A concurrent signup seed may have shifted or inserted it, so trust the stored order.
    const stored = await db.Instrument.findOne({ key: instrument.key }, { order: 1 }).lean();
    byKey.set(instrument.key, { order: stored?.order ?? order });
  }
}

/** Brings every existing workspace's instruments and data up to the current shape. */
export async function upgradeExistingTenants(): Promise<void> {
  const { Tenant } = platformModels(getBaseConnection());
  const tenants = await Tenant.find({}, { dbName: 1, slug: 1 }).lean();
  for (const tenant of tenants) {
    try {
      const db = getTenantModels(tenant.dbName);
      await ensureDefaultInstruments(db);
      await migrateTenantData(db);
    } catch (error) {
      logger.error({ err: error, tenant: tenant.slug }, 'failed to upgrade tenant data');
    }
  }
}

function currentSeasonName(now: Date = new Date()): string {
  const month = now.getMonth();
  const term = month >= 6 ? 'Fall' : month >= 3 ? 'Summer' : 'Spring';
  return `${term} ${now.getFullYear()}`;
}
