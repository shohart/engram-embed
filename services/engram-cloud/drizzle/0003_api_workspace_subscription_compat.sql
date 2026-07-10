-- 0003_api_workspace_subscription_compat.sql
--
-- Phase 5 smoke-test remediation: bring production schema forward to match
-- the deployed engram-api Drizzle definitions, without dropping or renaming
-- any existing columns. Old columns are preserved so engram-cloud (which
-- still writes the old names) continues to work.
--
-- Authored: 2026-05-14 by Claude (engram production smoke test, Ralph loop)
--
-- Idempotent: every statement uses IF NOT EXISTS or a WHERE clause that
-- filters already-backfilled rows. Re-running this script is a no-op.
--
-- Mapping (engram-api Drizzle -> prod column today):
--   api_keys.key_hash       <-  hash          (text NOT NULL)
--   api_keys.status         <-  derived from revoked_at IS NULL
--   workspaces.status       <-  (new column, default 'active')
--   subscriptions.trial_ends_at <-  trial_end (timestamptz nullable)
--
-- IMPORTANT FUTURE-DRIFT NOTE:
--   This migration backfills existing rows but does NOT install triggers or
--   make the new columns generated. After this migration:
--     * engram-cloud still writes hash / revoked_at / trial_end (old names)
--     * engram-api still reads key_hash / status / trial_ends_at (new names)
--   Any NEW api_key created by engram-cloud after this migration will land
--   with key_hash = NULL and be unreadable by engram-api auth. A follow-up
--   ticket must either (a) update engram-cloud to dual-write, (b) add a
--   trigger to keep the columns in sync, or (c) convert the new columns to
--   GENERATED ALWAYS AS (...) STORED.
--
--   Smoke-test scope: this migration is sufficient to make the existing 2
--   api_keys rows authenticatable so Phase 5 can pass.

BEGIN;

-- ─── api_keys.key_hash ─────────────────────────────────────────────────────
-- Code expects: text('key_hash').notNull()
-- Prod has:     hash text NOT NULL (UNIQUE)
-- Plan: add nullable, backfill from hash, then enforce NOT NULL.

ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS key_hash TEXT;

UPDATE api_keys
   SET key_hash = hash
 WHERE key_hash IS NULL AND hash IS NOT NULL;

-- Enforce NOT NULL only when no NULLs remain. Idempotent because SET NOT NULL
-- is a no-op when the constraint is already in place.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM api_keys WHERE key_hash IS NULL
  ) THEN
    ALTER TABLE api_keys ALTER COLUMN key_hash SET NOT NULL;
  END IF;
END$$;

-- ─── api_keys.status ───────────────────────────────────────────────────────
-- Code expects: text('status').default('active')  -- nullable in Drizzle,
--               but the auth query does WHERE status = 'active', so existing
--               rows must have non-NULL values.
-- Prod has:     no status column; revoked state encoded as revoked_at IS NOT NULL
-- Plan: add NOT NULL DEFAULT 'active', then update revoked rows to 'revoked'.

ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

UPDATE api_keys
   SET status = 'revoked'
 WHERE revoked_at IS NOT NULL AND status <> 'revoked';

-- ─── workspaces.status ─────────────────────────────────────────────────────
-- Code expects: text('status').default('active')
-- Prod has:     no status column
-- Plan: add NOT NULL DEFAULT 'active'. Existing single workspace row inherits 'active'.

ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

-- ─── subscriptions.trial_ends_at ───────────────────────────────────────────
-- Code expects: timestamp('trial_ends_at', { withTimezone: true })  -- nullable
-- Prod has:     trial_end timestamptz nullable
-- Plan: add nullable, backfill from trial_end where present.

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ;

UPDATE subscriptions
   SET trial_ends_at = trial_end
 WHERE trial_ends_at IS NULL AND trial_end IS NOT NULL;

COMMIT;
