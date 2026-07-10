/**
 * Plan + PLAN_CAPS — re-exports from @cartisien/engram-shared.
 *
 * Ticket: T-P2-01 — single source of truth lives in engram-shared.
 * This file is kept so existing imports `from './lib/plans.js'` continue
 * to work without touching every call site.
 */

export {
  type Plan,
  type LegacyPlan,
  type AnyPlan,
  type PlanCap,
  PLAN_CAPS,
  PLAN_ORDER,
  PLAN_DISPLAY_NAMES,
  LEGACY_PLAN_ALIAS,
  normalizePlan,
} from '@cartisien/engram-shared/plans';
