import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import {
  pgTable,
  uuid,
  text,
  bigint,
  integer,
  timestamp,
  unique,
  numeric,
  jsonb,
} from 'drizzle-orm/pg-core'

// ── Schema ──────────────────────────────────────────────────────────────────

export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  stripeCustomerId: text('stripe_customer_id').unique(),
  sessionVersion: integer('session_version').notNull().default(1),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  stripeSubscriptionId: text('stripe_subscription_id').notNull().unique(),
  stripePriceId: text('stripe_price_id').notNull(),
  plan: text('plan').notNull().default('trial'),
  status: text('status').notNull().default('active'),
  trialEnd: timestamp('trial_end'),
  currentPeriodStart: timestamp('current_period_start'),
  currentPeriodEnd: timestamp('current_period_end'),
  canceledAt: timestamp('canceled_at'),
  pastDueSince: timestamp('past_due_since'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  qdrantCollection: text('qdrant_collection').unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    prefix: text('prefix').notNull(),
    hash: text('hash').notNull().unique(),
    name: text('name').notNull().default('Default'),
    status: text('status').notNull().default('active'),
    revokedAt: timestamp('revoked_at'),
    lastUsedAt: timestamp('last_used_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    uniqWorkspacePrefix: unique('api_keys_workspace_prefix').on(
      t.workspaceId,
      t.prefix
    ),
  })
)

export const usage = pgTable(
  'usage',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    period: text('period').notNull(),
    memoryOps: bigint('memory_ops', { mode: 'number' }).notNull().default(0),
    storageBytes: bigint('storage_bytes', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    uniqWorkspacePeriod: unique('usage_workspace_period').on(
      t.workspaceId,
      t.period
    ),
  })
)

export const stripeEvents = pgTable('stripe_events', {
  eventId: text('event_id').primaryKey(),
  type: text('type').notNull(),
  processedAt: timestamp('processed_at').notNull().defaultNow(),
})

// ── Truth Canvas tables ─────────────────────────────────────────────────────

export const inquiries = pgTable('inquiries', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  text: text('text').notNull(),
  channel: text('channel').notNull(),
  sourceApp: text('source_app'),
  actorId: uuid('actor_id'),
  serviceAccountLabel: text('service_account_label'),
  status: text('status').notNull().default('completed'),
  confidence: numeric('confidence'),
  answerNodeId: uuid('answer_node_id'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const graphNodes = pgTable('graph_nodes', {
  id: uuid('id').primaryKey().defaultRandom(),
  inquiryId: uuid('inquiry_id').notNull().references(() => inquiries.id),
  type: text('type').notNull(),
  label: text('label').notNull(),
  body: text('body'),
  metadata: jsonb('metadata').default({}),
  status: text('status').notNull().default('active'),
  confidence: numeric('confidence'),
  // PRD addendum §1: corrections preserve the original claim. Original gets
  // status='superseded' and supersededByNodeId pointing at the corrected
  // claim. Reverse pointer correctedFromNodeId on the new node is for fast
  // reverse lookup without scanning the table.
  supersededByNodeId: uuid('superseded_by_node_id'),
  correctedFromNodeId: uuid('corrected_from_node_id'),
  createdBy: text('created_by').notNull(),
  createdByType: text('created_by_type').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const graphEdges = pgTable('graph_edges', {
  id: uuid('id').primaryKey().defaultRandom(),
  inquiryId: uuid('inquiry_id').notNull().references(() => inquiries.id),
  sourceNodeId: uuid('source_node_id').notNull().references(() => graphNodes.id),
  targetNodeId: uuid('target_node_id').notNull().references(() => graphNodes.id),
  type: text('type').notNull(),
  status: text('status').notNull().default('active'),
  confidence: numeric('confidence'),
  metadata: jsonb('metadata').default({}),
  createdBy: text('created_by').notNull(),
  createdByType: text('created_by_type').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

// PRD addendum §6: workspace-scoped roles. Existing workspace owners are
// backfilled to 'admin' in the same migration. Future workspace members
// (invited collaborators) get a row inserted here at invite-accept time.
export const accountWorkspaceRoles = pgTable(
  'account_workspace_roles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('viewer'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    uniqAccountWorkspace: unique('account_workspace_unique').on(t.accountId, t.workspaceId),
  }),
)

// Phase 3 — per-workspace invitations. An admin invites a collaborator by
// email; the random `token` travels in the accept URL and is one-shot. On
// accept we insert a row into account_workspace_roles and stamp
// accepted_at. Revoking sets revoked_at. Expired / accepted / revoked
// invites all fail the redeem check at /api/invites/[token]/accept.
export const workspaceInvites = pgTable('workspace_invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  role: text('role').notNull().default('viewer'),
  token: text('token').notNull().unique(),
  invitedBy: uuid('invited_by')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at').notNull(),
  acceptedAt: timestamp('accepted_at'),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const graphEvents = pgTable('graph_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  inquiryId: uuid('inquiry_id').notNull().references(() => inquiries.id),
  actorId: text('actor_id').notNull(),
  actorType: text('actor_type').notNull(),
  action: text('action').notNull(),
  nodeId: uuid('node_id'),
  edgeId: uuid('edge_id'),
  before: jsonb('before'),
  after: jsonb('after'),
  reason: text('reason'),
  version: integer('version').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const graphLayouts = pgTable('graph_layouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  inquiryId: uuid('inquiry_id').notNull().references(() => inquiries.id),
  userId: uuid('user_id'),
  nodePositions: jsonb('node_positions').default({}),
  zoom: numeric('zoom').default('1'),
  panX: numeric('pan_x').default('0'),
  panY: numeric('pan_y').default('0'),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  uniqUserInquiry: unique().on(t.inquiryId, t.userId),
}))

// ── Client ──────────────────────────────────────────────────────────────────

let _client: ReturnType<typeof postgres> | null = null
let _db: ReturnType<typeof drizzle> | null = null

function getClient() {
  if (!_client) {
    _client = postgres(process.env.DATABASE_URL!, {
      max: 10,
      idle_timeout: 20,
      connect_timeout: 10,
    })
  }
  return _client
}

export function getDb() {
  if (!_db) {
    _db = drizzle(getClient(), {
      schema: {
        accounts, subscriptions, workspaces, apiKeys, usage, stripeEvents,
        inquiries, graphNodes, graphEdges, graphEvents, graphLayouts,
        accountWorkspaceRoles, workspaceInvites,
      },
    })
  }
  return _db
}

export const db = new Proxy({} as ReturnType<typeof drizzle>, {
  get(_, prop) {
    return (getDb() as any)[prop]
  },
})

// ── Helpers ──────────────────────────────────────────────────────────────────

export function currentPeriod(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

// ── DDL for local dev ────────────────────────────────────────────────────────

export async function createTables(): Promise<void> {
  const sql = getClient()
  await sql`
    CREATE TABLE IF NOT EXISTS accounts (
      id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email              TEXT NOT NULL UNIQUE,
      stripe_customer_id TEXT UNIQUE,
      session_version    INTEGER NOT NULL DEFAULT 1,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS subscriptions (
      id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      account_id              UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      stripe_subscription_id  TEXT NOT NULL UNIQUE,
      stripe_price_id         TEXT NOT NULL,
      plan                    TEXT NOT NULL DEFAULT 'trial',
      status                  TEXT NOT NULL DEFAULT 'active',
      trial_end               TIMESTAMPTZ,
      current_period_start    TIMESTAMPTZ,
      current_period_end      TIMESTAMPTZ,
      canceled_at             TIMESTAMPTZ,
      past_due_since          TIMESTAMPTZ,
      created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS workspaces (
      id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      account_id          UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      name                TEXT NOT NULL,
      slug                TEXT NOT NULL UNIQUE,
      qdrant_collection   TEXT UNIQUE,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS api_keys (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id  UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      prefix        TEXT NOT NULL,
      hash          TEXT NOT NULL UNIQUE,
      name          TEXT NOT NULL DEFAULT 'Default',
      status        TEXT NOT NULL DEFAULT 'active',
      revoked_at    TIMESTAMPTZ,
      last_used_at  TIMESTAMPTZ,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(workspace_id, prefix)
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS usage (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      period          TEXT NOT NULL,
      memory_ops      BIGINT NOT NULL DEFAULT 0,
      storage_bytes   BIGINT NOT NULL DEFAULT 0,
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(workspace_id, period)
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS stripe_events (
      event_id      TEXT PRIMARY KEY,
      type          TEXT NOT NULL,
      processed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS inquiries (
      id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_id           UUID NOT NULL REFERENCES workspaces(id),
      text                   TEXT NOT NULL,
      channel                TEXT NOT NULL,
      source_app             TEXT,
      actor_id               UUID,
      service_account_label  TEXT,
      status                 TEXT NOT NULL DEFAULT 'completed',
      confidence             NUMERIC,
      answer_node_id         UUID,
      created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS graph_nodes (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      inquiry_id      UUID NOT NULL REFERENCES inquiries(id),
      type            TEXT NOT NULL,
      label           TEXT NOT NULL,
      body            TEXT,
      metadata        JSONB DEFAULT '{}',
      status          TEXT NOT NULL DEFAULT 'active',
      confidence      NUMERIC,
      created_by      TEXT NOT NULL,
      created_by_type TEXT NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS graph_edges (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      inquiry_id      UUID NOT NULL REFERENCES inquiries(id),
      source_node_id  UUID NOT NULL REFERENCES graph_nodes(id),
      target_node_id  UUID NOT NULL REFERENCES graph_nodes(id),
      type            TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'active',
      confidence      NUMERIC,
      metadata        JSONB DEFAULT '{}',
      created_by      TEXT NOT NULL,
      created_by_type TEXT NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS graph_events (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      inquiry_id  UUID NOT NULL REFERENCES inquiries(id),
      actor_id    TEXT NOT NULL,
      actor_type  TEXT NOT NULL,
      action      TEXT NOT NULL,
      node_id     UUID,
      edge_id     UUID,
      before      JSONB,
      after       JSONB,
      reason      TEXT,
      version     INTEGER NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS graph_layouts (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      inquiry_id      UUID NOT NULL REFERENCES inquiries(id),
      user_id         UUID,
      node_positions  JSONB DEFAULT '{}',
      zoom            NUMERIC DEFAULT 1,
      pan_x           NUMERIC DEFAULT 0,
      pan_y           NUMERIC DEFAULT 0,
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(inquiry_id, user_id)
    )
  `
}
