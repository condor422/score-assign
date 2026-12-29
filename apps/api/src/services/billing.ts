import { randomUUID } from 'node:crypto';
import {
  planCatalog,
  quotePrice,
  type PaidPlanKey,
  type PlanKey,
  type PlanLimits,
  type PriceQuote,
} from '@score-assign/shared';
import { config } from '../config.js';
import { getBaseConnection } from '../db/connection.js';
import { logger } from '../logger.js';
import { badRequest } from '../middleware/errors.js';
import { platformModels } from '../models/platform.js';

export interface CheckoutRequest {
  tenantId: string;
  tenantSlug: string;
  customerEmail: string;
  planKey: PaidPlanKey;
  listPriceCents: number;
  discount?: {
    code: string;
    label: string;
    type: 'percent' | 'fixed';
    value: number;
  } | null;
}

export interface CheckoutSession {
  provider: string;
  sessionId: string;
  /** Where the client sends the user to pay. */
  checkoutUrl: string;
  quote: PriceQuote;
  /** True when no money moved and the subscription was activated locally. */
  simulated: boolean;
}

/**
 * Payment provider boundary. The application never depends on a specific
 * processor: swapping in Stripe means implementing this interface and setting
 * BILLING_PROVIDER, with no changes to routes or the entitlement logic.
 */
export interface BillingProvider {
  readonly name: string;
  createCheckoutSession(request: CheckoutRequest): Promise<CheckoutSession>;
  cancelSubscription(subscriptionId: string): Promise<void>;
}

/**
 * Development stand-in: prices the plan with the same discount rules a real
 * processor would apply, then reports the subscription as paid so the rest of
 * the product (entitlements, limits, renewal dates) can be exercised without
 * a payment account.
 */
class StubBillingProvider implements BillingProvider {
  readonly name = 'stub';

  async createCheckoutSession(request: CheckoutRequest): Promise<CheckoutSession> {
    const quote = quotePrice(request.listPriceCents, request.discount ?? null, request.planKey);
    const sessionId = `stub_${randomUUID()}`;
    logger.info(
      { tenantId: request.tenantId, sessionId, totalCents: quote.totalCents },
      'stub checkout session created',
    );
    return {
      provider: this.name,
      sessionId,
      checkoutUrl: `${config.WEB_ORIGIN}/billing/stub-checkout?session=${sessionId}`,
      quote,
      simulated: true,
    };
  }

  async cancelSubscription(subscriptionId: string): Promise<void> {
    logger.info({ subscriptionId }, 'stub subscription canceled');
  }
}

/** List price for a paid plan; overridable per environment. */
export function listPriceCents(planKey: PaidPlanKey): number {
  return planKey === 'monthly' ? config.MONTHLY_PRICE_CENTS : config.ANNUAL_PRICE_CENTS;
}

export interface ResolvedPlan {
  key: PlanKey;
  name: string;
  priceCents: number;
  interval: 'month' | 'year';
  limits: PlanLimits;
}

/** Reads the Plan document from the platform DB, rejecting inactive plans and falling back to planCatalog only when no doc exists. */
export async function resolvePlan(planKey: PlanKey): Promise<ResolvedPlan> {
  const { Plan } = platformModels(getBaseConnection());
  const doc = await Plan.findOne({ key: planKey }).lean();
  const fallback = planCatalog.find((p) => p.key === planKey)!;
  if (doc && !doc.active) {
    throw badRequest('That plan is not currently available');
  }
  if (!doc) return fallback;
  return {
    key: doc.key,
    name: doc.name,
    priceCents: doc.priceCents,
    interval: doc.interval ?? fallback.interval,
    limits: {
      maxParts: doc.limits.maxParts,
      maxMusicians: doc.limits.maxMusicians,
      maxSongs: doc.limits.maxSongs,
      maxSeats: doc.limits.maxSeats,
    },
  };
}

export function billingProvider(): BillingProvider {
  switch (config.BILLING_PROVIDER) {
    case 'stub':
    default:
      return new StubBillingProvider();
  }
}
