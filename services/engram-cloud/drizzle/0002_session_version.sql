-- T-P3-04 — Per-account session version counter for revocation.
-- Bumped by "Log out everywhere" and by password / 2FA changes.
-- Session cookies include a `session_version` claim; the validator
-- compares it against this column and rejects mismatches.
--
-- Hand-written migration. Apply via:
--   psql "$DATABASE_URL" -f services/engram-cloud/drizzle/0002_session_version.sql
--
-- This migration is additive and backward-compatible. Old code ignores the
-- new column. New code reads the column on every requireUser() call; old
-- cookies (without the claim) treat the missing claim as version 1.

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1;
