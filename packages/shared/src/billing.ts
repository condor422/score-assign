import { z } from 'zod';
import { planKeySchema, tenantStatusSchema, type PaidPlanKey, type PlanKey } from './domain.js';

/** Caps enforced by the entitlements middleware on every create/import. */
export interface PlanLimits {
  maxParts: number;
  maxMusicians: number;
  maxSongs: number;
  maxSeats: number;
}

export const planLimitsSchema = z.object({
  maxParts: z.number().int().min(1),
  maxMusicians: z.number().int().min(1),
  maxSongs: z.number().int().min(1),
  maxSeats: z.number().int().min(1),
});

export const adminPlanPatchSchema = z.object({
  limits: planLimitsSchema.optional(),
  priceCents: z.number().int().min(0).optional(),
  active: z.boolean().optional(),
});
export type AdminPlanPatch = z.infer<typeof adminPlanPatchSchema>;

export const adminTenantPatchSchema = z.object({
  status: tenantStatusSchema.optional(),
  plan: planKeySchema.optional(),
  limits: planLimitsSchema.optional(),
  currentPeriodEnd: z.coerce.date().nullable().optional(),
  pendingVerification: z.boolean().optional(),
  verificationNotes: z.string().max(2000).nullable().optional(),
});
export type AdminTenantPatch = z.infer<typeof adminTenantPatchSchema>;

export const UNLIMITED = 1_000_000;

/** Free tier is deliberately just big enough to run one tiny piece. */
export const freeLimits: PlanLimits = {
  maxParts: 3,
  maxMusicians: 10,
  maxSongs: 1,
  maxSeats: 1,
};

export const annualLimits: PlanLimits = {
  maxParts: UNLIMITED,
  maxMusicians: UNLIMITED,
  maxSongs: UNLIMITED,
  maxSeats: 25,
};

export const MONTHLY_PRICE_CENTS = 1200;
export const ANNUAL_PRICE_CENTS = 9600;
export const TRIAL_DAYS = 7;

export const planCatalog = [
  {
    key: 'free' as const,
    name: 'Free',
    priceCents: 0,
    interval: 'year' as const,
    limits: freeLimits,
  },
  {
    key: 'monthly' as const,
    name: 'Monthly',
    priceCents: MONTHLY_PRICE_CENTS,
    interval: 'month' as const,
    limits: annualLimits,
  },
  {
    key: 'annual' as const,
    name: 'Annual',
    priceCents: ANNUAL_PRICE_CENTS,
    interval: 'year' as const,
    limits: annualLimits,
  },
];

export const discountCategories = ['student', 'teacher', 'nonprofit', 'promo'] as const;
export const discountCategorySchema = z.enum(discountCategories);
export type DiscountCategory = z.infer<typeof discountCategorySchema>;

export const discountTypes = ['percent', 'fixed'] as const;
export const discountTypeSchema = z.enum(discountTypes);

/** Exposed unrefined so callers can build a partial schema for PATCH bodies. */
export const discountCodeFieldsSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(3)
    .max(32)
    .regex(/^[A-Z0-9-]+$/, 'uppercase letters, digits and hyphens only'),
  label: z.string().min(1).max(120),
  category: discountCategorySchema,
  type: discountTypeSchema,
  /** Percent (1-100) when type is percent, otherwise cents off. */
  value: z.number().int().min(1),
  appliesToPlanKeys: z.array(planKeySchema).default(['monthly', 'annual']),
  maxRedemptions: z.number().int().min(1).nullable().default(null),
  perTenantLimit: z.number().int().min(1).default(1),
  /** Student / teacher / 501c3 status must be reviewed before it applies. */
  requiresVerification: z.boolean().default(false),
  validFrom: z.coerce.date().nullable().default(null),
  validUntil: z.coerce.date().nullable().default(null),
  active: z.boolean().default(true),
});

const percentCap = (c: { type?: 'percent' | 'fixed'; value?: number }): boolean =>
  c.type !== 'percent' || c.value === undefined || c.value <= 100;
const percentCapIssue = {
  message: 'percent discounts cannot exceed 100',
  path: ['value'],
};

export const discountCodeInputSchema = discountCodeFieldsSchema.refine(percentCap, percentCapIssue);
export const discountCodePatchSchema = discountCodeFieldsSchema
  .partial()
  .refine(percentCap, percentCapIssue);
export type DiscountCodeInput = z.infer<typeof discountCodeInputSchema>;

/** Discount codes seeded for the pricing tiers the product launches with. */
export const seedDiscountCodes: DiscountCodeInput[] = [
  {
    code: 'STUDENT30',
    label: 'Student',
    category: 'student',
    type: 'percent',
    value: 30,
    appliesToPlanKeys: ['monthly', 'annual'],
    maxRedemptions: null,
    perTenantLimit: 1,
    requiresVerification: true,
    validFrom: null,
    validUntil: null,
    active: true,
  },
  {
    code: 'TEACHER40',
    label: 'Teacher',
    category: 'teacher',
    type: 'percent',
    value: 40,
    appliesToPlanKeys: ['monthly', 'annual'],
    maxRedemptions: null,
    perTenantLimit: 1,
    requiresVerification: true,
    validFrom: null,
    validUntil: null,
    active: true,
  },
  {
    code: 'NONPROFIT50',
    label: '501(c)(3) Non-profit',
    category: 'nonprofit',
    type: 'percent',
    value: 50,
    appliesToPlanKeys: ['monthly', 'annual'],
    maxRedemptions: null,
    perTenantLimit: 1,
    requiresVerification: true,
    validFrom: null,
    validUntil: null,
    active: true,
  },
];

export interface PriceQuote {
  planKey: PlanKey;
  listPriceCents: number;
  discountCents: number;
  totalCents: number;
  code?: string;
  label?: string;
}

/** Never lets a discount push the total below zero. */
export function quotePrice(
  listPriceCents: number,
  discount?: { code: string; label: string; type: 'percent' | 'fixed'; value: number } | null,
  planKey: PaidPlanKey = 'annual',
): PriceQuote {
  if (!discount) {
    return {
      planKey,
      listPriceCents,
      discountCents: 0,
      totalCents: listPriceCents,
    };
  }
  const raw =
    discount.type === 'percent'
      ? Math.round((listPriceCents * discount.value) / 100)
      : discount.value;
  const discountCents = Math.min(raw, listPriceCents);
  return {
    planKey,
    listPriceCents,
    discountCents,
    totalCents: listPriceCents - discountCents,
    code: discount.code,
    label: discount.label,
  };
}

/** What a year on the annual plan saves over twelve monthly payments. */
export function annualSavings(
  monthlyCents: number,
  annualCents: number,
): { cents: number; percent: number } {
  const yearOfMonthly = monthlyCents * 12;
  const cents = Math.max(0, yearOfMonthly - annualCents);
  return { cents, percent: yearOfMonthly > 0 ? Math.round((cents / yearOfMonthly) * 100) : 0 };
}
