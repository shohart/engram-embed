/**
 * Plan + PLAN_CAPS — single source of truth for tier names and quotas.
 *
 * Ticket: T-P2-01 — Plan enum used to diverge across marketing, Stripe, API,
 * and cloud. This module is the canonical definition; every other component
 * re-exports from here.
 *
 * Plan IDs map 1:1 with Stripe price slots (configured via env in cloud):
 *   trial    — no price; 14-day free trial
 *   personal — STRIPE_PRICE_PERSONAL  ($99/mo, replaces "Hobby")
 *   business — STRIPE_PRICE_BUSINESS  ($150/mo, replaces "Pro"/"Team")
 *   custom   — no price; enterprise contracts ($1000+/mo)
 *
 * The legacy API-side plans (`dev`, `team`, `pro`, `enterprise`) are
 * preserved as aliases so existing rows in `subscriptions.plan` continue
 * to resolve. New rows should write `personal | business | custom`.
 */

export type Plan = 'trial' | 'personal' | 'business' | 'custom';

/** Aliases for legacy plan ids that may exist in older DB rows. */
export type LegacyPlan = 'dev' | 'team' | 'pro' | 'enterprise';

/** Anything we might read from the database. */
export type AnyPlan = Plan | LegacyPlan;

/** Map a legacy plan id to its current equivalent. Used at the read path. */
export const LEGACY_PLAN_ALIAS: Record<LegacyPlan, Plan> = {
  dev: 'personal',
  team: 'business',
  pro: 'business',
  enterprise: 'custom',
};

/** Normalize a plan id (legacy or current) to the canonical Plan id. */
export function normalizePlan(raw: string | null | undefined): Plan {
  if (!raw) return 'trial';
  if (raw === 'trial' || raw === 'personal' || raw === 'business' || raw === 'custom') {
    return raw;
  }
  if (raw in LEGACY_PLAN_ALIAS) {
    return LEGACY_PLAN_ALIAS[raw as LegacyPlan];
  }
  // Unknown plan — fall back to trial so we don't grant unbounded quota.
  return 'trial';
}

export interface PlanCap {
  /** Number of workspaces allowed. Infinity for custom. */
  workspaces: number;
  /** Memory operations per month. Infinity for custom. */
  memoryOpsPerMonth: number;
  /** Storage bytes (per workspace). Infinity for custom. */
  storageBytes: number;
  /** Seats / team members. Infinity for custom. */
  seats: number;
  /** API rate limit (requests per minute) per API key. */
  rateLimitRpm: number;
}

export const PLAN_CAPS: Record<Plan, PlanCap> = {
  trial: {
    workspaces: 1,
    memoryOpsPerMonth: 10_000,
    storageBytes: 100 * 1024 * 1024,
    seats: 1,
    rateLimitRpm: 60,
  },
  personal: {
    workspaces: 3,
    memoryOpsPerMonth: 250_000,
    storageBytes: 1024 * 1024 * 1024,
    seats: 1,
    rateLimitRpm: 600,
  },
  business: {
    workspaces: 10,
    memoryOpsPerMonth: 1_000_000,
    storageBytes: 5 * 1024 * 1024 * 1024,
    seats: 5,
    rateLimitRpm: 600,
  },
  custom: {
    workspaces: Infinity,
    memoryOpsPerMonth: Infinity,
    storageBytes: Infinity,
    seats: Infinity,
    rateLimitRpm: 6000,
  },
};

/** List of all current plans, in display order (low → high). */
export const PLAN_ORDER: Plan[] = ['trial', 'personal', 'business', 'custom'];

/** Public-facing display names for plans (marketing landing, dashboard). */
export const PLAN_DISPLAY_NAMES: Record<Plan, string> = {
  trial: 'Trial',
  personal: 'Personal',
  business: 'Business',
  custom: 'Custom',
};
