/**
 * Plan + PLAN_CAPS — single source of truth lives in @cartisien/engram-shared.
 *
 * Ticket: T-P2-01.
 *
 * This file keeps the cloud-specific `PLANS` config (display copy, Stripe
 * price IDs, marketing features) but imports the canonical `Plan` union +
 * `PLAN_CAPS` from the shared package so quotas can never drift between
 * marketing, Stripe webhook, dashboard, and the hosted API.
 */

import {
  type Plan,
  type LegacyPlan,
  type AnyPlan,
  PLAN_CAPS,
  PLAN_ORDER,
  PLAN_DISPLAY_NAMES,
  normalizePlan,
} from '@cartisien/engram-shared/plans'

export {
  type Plan,
  type LegacyPlan,
  type AnyPlan,
  PLAN_CAPS,
  PLAN_ORDER,
  PLAN_DISPLAY_NAMES,
  normalizePlan,
}

export interface PlanConfig {
  name: string
  price: number | null
  workspaces: number
  memoryOps: number
  seats: number
  stripePriceId: string | null
  description: string
  features: string[]
  popular?: boolean
}

// PLANS keeps the cloud-specific marketing copy and Stripe price IDs.
// Quotas (workspaces / memoryOps / seats) are sourced from PLAN_CAPS so
// they cannot drift from the API enforcement layer.
export const PLANS: Record<Plan, PlanConfig> = {
  trial: {
    name: PLAN_DISPLAY_NAMES.trial,
    price: 0,
    workspaces: PLAN_CAPS.trial.workspaces,
    memoryOps: PLAN_CAPS.trial.memoryOpsPerMonth,
    seats: PLAN_CAPS.trial.seats,
    stripePriceId: null,
    description: '14-day free trial to explore Engram Cloud.',
    features: [
      '1 workspace',
      '10,000 memory ops / month',
      'REST API + MCP server',
      'Community support',
    ],
  },
  personal: {
    name: PLAN_DISPLAY_NAMES.personal,
    price: 99,
    workspaces: PLAN_CAPS.personal.workspaces,
    memoryOps: PLAN_CAPS.personal.memoryOpsPerMonth,
    seats: PLAN_CAPS.personal.seats,
    stripePriceId: process.env.STRIPE_PRICE_PERSONAL ?? null,
    description: 'For solo developers building AI agents.',
    features: [
      '3 workspaces',
      '250,000 memory ops / month',
      'REST API + MCP server',
      'Email support',
      'Usage analytics',
    ],
  },
  business: {
    name: PLAN_DISPLAY_NAMES.business,
    price: 150,
    workspaces: PLAN_CAPS.business.workspaces,
    memoryOps: PLAN_CAPS.business.memoryOpsPerMonth,
    seats: PLAN_CAPS.business.seats,
    stripePriceId: process.env.STRIPE_PRICE_BUSINESS ?? null,
    description: 'For teams shipping production AI products.',
    features: [
      '10 workspaces',
      '1,000,000 memory ops / month',
      '5 seats',
      'REST API + MCP server',
      'Priority support',
      'Usage analytics',
      'Webhook events',
    ],
    popular: true,
  },
  custom: {
    name: PLAN_DISPLAY_NAMES.custom,
    price: null,
    workspaces: PLAN_CAPS.custom.workspaces,
    memoryOps: PLAN_CAPS.custom.memoryOpsPerMonth,
    seats: PLAN_CAPS.custom.seats,
    stripePriceId: null,
    description: 'Custom contracts starting at $1,000/month — SLAs, dedicated infrastructure, SSO.',
    features: [
      'Unlimited workspaces',
      'Unlimited memory ops',
      'Unlimited seats',
      'Dedicated infrastructure option',
      'Custom SLA',
      'SSO / SAML',
      'Audit logs',
      'White-glove onboarding',
    ],
  },
}

export function getPlanFromPriceId(priceId: string): Plan | null {
  for (const [plan, config] of Object.entries(PLANS)) {
    if (config.stripePriceId === priceId) {
      return plan as Plan
    }
  }
  return null
}

export function formatOps(n: number): string {
  if (n === Infinity) return 'Unlimited'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`
  return n.toLocaleString()
}
