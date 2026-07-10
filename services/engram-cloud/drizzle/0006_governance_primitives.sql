-- 0006_governance_primitives.sql
--
-- PRD addendum: claim correction model + per-workspace role scoping.
--
-- Adds:
--   1. graph_nodes.superseded_by_node_id — original claim points at its
--      corrected replacement. NULL for active nodes.
--   2. graph_nodes.corrected_from_node_id — corrected claim points back at
--      the original it replaced. NULL for non-correction nodes.
--   3. account_workspace_roles table — per-workspace role membership.
--      Existing workspace owners are backfilled to 'admin'.
--
-- Status enum on graph_nodes remains free-form text. Application code
-- enforces the addendum's allowed values:
--   active | needs_review | proposed | disputed | approved | corrected |
--   superseded | deprecated | rejected
--
-- Status enum on graph_edges similarly remains text and gains 'needs_review'.

ALTER TABLE graph_nodes
  ADD COLUMN IF NOT EXISTS superseded_by_node_id UUID
  REFERENCES graph_nodes(id) ON DELETE SET NULL;

ALTER TABLE graph_nodes
  ADD COLUMN IF NOT EXISTS corrected_from_node_id UUID
  REFERENCES graph_nodes(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS account_workspace_roles (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'viewer',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT account_workspace_unique UNIQUE (account_id, workspace_id)
);

-- Backfill: every existing workspace owner becomes 'admin' on that workspace.
-- ON CONFLICT DO NOTHING makes this safe to re-run.
INSERT INTO account_workspace_roles (account_id, workspace_id, role)
SELECT account_id, id, 'admin'
FROM workspaces
ON CONFLICT (account_id, workspace_id) DO NOTHING;
