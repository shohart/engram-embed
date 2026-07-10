import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { pgTable, uuid, text, integer, bigint, timestamp, unique, numeric, jsonb } from 'drizzle-orm/pg-core'

const connectionString = process.env.DATABASE_URL!
const client = postgres(connectionString)
export const db = drizzle(client)

// Schema — must match the live Postgres schema exactly.
// engram-cloud owns migrations; engram-api is read-path only.

export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').unique().notNull(),
  stripeCustomerId: text('stripe_customer_id').unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  sessionVersion: integer('session_version').notNull().default(1),
})

export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  stripeSubscriptionId: text('stripe_subscription_id'),
  stripePriceId: text('stripe_price_id'),
  plan: text('plan').notNull(),
  status: text('status').notNull(),
  trialEnd: timestamp('trial_end', { withTimezone: true }),
  currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  canceledAt: timestamp('canceled_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  pastDueSince: timestamp('past_due_since', { withTimezone: true }),
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
})

export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  name: text('name').notNull(),
  slug: text('slug').unique().notNull(),
  qdrantCollection: text('qdrant_collection'),
  status: text('status').default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
})

export const apiKeys = pgTable('api_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  prefix: text('prefix').notNull(),
  hash: text('hash').notNull(),
  name: text('name').notNull().default('Default'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  keyHash: text('key_hash'),
  status: text('status').default('active'),
})

export const usage = pgTable('usage', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  period: text('period').notNull(),
  memoryOps: bigint('memory_ops', { mode: 'number' }).default(0),
  storageBytes: bigint('storage_bytes', { mode: 'number' }).default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  uniq: unique().on(t.workspaceId, t.period),
}))

// ---------------------------------------------------------------------------
// Truth Canvas tables
// ---------------------------------------------------------------------------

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
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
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
  createdBy: text('created_by').notNull(),
  createdByType: text('created_by_type').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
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
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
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
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
})

export const graphLayouts = pgTable('graph_layouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  inquiryId: uuid('inquiry_id').notNull().references(() => inquiries.id),
  userId: uuid('user_id'),
  nodePositions: jsonb('node_positions').default({}),
  zoom: numeric('zoom').default('1'),
  panX: numeric('pan_x').default('0'),
  panY: numeric('pan_y').default('0'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  uniqUserInquiry: unique().on(t.inquiryId, t.userId),
}))
