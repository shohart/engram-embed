-- 0004_api_keys_key_hash_trigger.sql
--
-- Follow-up to 0003: 0003 added api_keys.key_hash as NOT NULL with a one-time
-- backfill. But engram-cloud's INSERT path (lib/provisioning.ts) writes only
-- prefix/hash/name and has no awareness of key_hash. Every new api_key insert
-- after 0003 fails with NOT NULL violation, silently breaking the dashboard
-- "create workspace" flow (workspace gets created, key insert throws, key row
-- is missing).
--
-- This migration resolves the future-drift problem 0003 flagged:
--   1. Drop the NOT NULL on api_keys.key_hash so inserts succeed without it.
--   2. Add a BEFORE INSERT trigger that auto-sets key_hash := hash whenever
--      key_hash is NULL on the new row. Also fires on UPDATE OF hash so any
--      future hash change keeps key_hash in sync.
--   3. Idempotent backfill (no-op now since 0003 already covered it).
--
-- After this, engram-api auth can still WHERE key_hash = $1 successfully on
-- newly-created keys without engram-cloud being modified.
--
-- Authored: 2026-05-14 by Claude (Phase 5 smoke remediation, follow-up to 0003)

BEGIN;

-- 1. Drop NOT NULL constraint.
ALTER TABLE api_keys ALTER COLUMN key_hash DROP NOT NULL;

-- 2. Trigger function: copy hash into key_hash when key_hash isn't provided.
CREATE OR REPLACE FUNCTION api_keys_sync_key_hash() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.key_hash IS NULL THEN
    NEW.key_hash := NEW.hash;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 3. Wire trigger BEFORE INSERT (catch all inserts) and BEFORE UPDATE OF hash
--    (catch rotations). DROP IF EXISTS first for idempotency.
DROP TRIGGER IF EXISTS api_keys_sync_key_hash_trigger ON api_keys;
CREATE TRIGGER api_keys_sync_key_hash_trigger
BEFORE INSERT OR UPDATE OF hash ON api_keys
FOR EACH ROW EXECUTE FUNCTION api_keys_sync_key_hash();

-- 4. Idempotent backfill (zero rows expected since 0003 handled them).
UPDATE api_keys SET key_hash = hash WHERE key_hash IS NULL;

COMMIT;
