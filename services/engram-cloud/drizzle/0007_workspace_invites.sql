-- 0007_workspace_invites.sql
--
-- Per-workspace member invitations. Phase 3 of the Evidence Graph backlog.
--
-- An admin on a workspace can invite a collaborator by email + role. The
-- invite is identified by a high-entropy token that travels in the accept
-- URL. Accepting the invite inserts a row into account_workspace_roles
-- and stamps accepted_at on the invite. Pending invites can be revoked,
-- which sets revoked_at; revoked / accepted / expired invites all fail
-- the same "is this redeemable?" predicate at /api/invites/[token]/accept.
--
-- This table is intentionally separate from the legacy waitlist `invites`
-- table (which is keyed on waitlist_id and used by the public sign-up
-- flow). The two never share rows.

CREATE TABLE IF NOT EXISTS workspace_invites (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email        TEXT NOT NULL,
  role         TEXT NOT NULL DEFAULT 'viewer',
  token        TEXT NOT NULL UNIQUE,
  invited_by   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at   TIMESTAMPTZ NOT NULL,
  accepted_at  TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS workspace_invites_workspace_idx
  ON workspace_invites(workspace_id);

-- Lookups by email for "is there an open invite for this account?" — used
-- when a user signs in to discover workspaces they have pending access to.
CREATE INDEX IF NOT EXISTS workspace_invites_email_idx
  ON workspace_invites(email);
