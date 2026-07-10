-- T-P2-02 — Track when a subscription first entered the `past_due` state.
-- Set by the Stripe webhook on `customer.subscription.updated`. Cleared
-- (set to NULL) when status returns to `active` / `trialing`.
--
-- Hand-written rather than drizzle-kit generated because the source schema in
-- lib/db.ts must stay consistent and the live DB is the source of truth
-- for the migration generator. Apply via:
--   psql "$DATABASE_URL" -f services/engram-cloud/drizzle/0001_past_due_since.sql
--
-- This migration is additive and backward-compatible. Old code ignores the
-- new column.

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS past_due_since TIMESTAMPTZ NULL;

-- Index isn't strictly needed (selectivity is low) but the auth middleware
-- reads this column on every authenticated request, so a partial index for
-- the only rows we care about is cheap.
CREATE INDEX IF NOT EXISTS subscriptions_past_due_since_idx
  ON subscriptions (past_due_since)
  WHERE past_due_since IS NOT NULL;
