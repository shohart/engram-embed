/**
 * Shared UI constants used across inquiry surfaces (table, detail page,
 * event diff drawer). Extracted to avoid duplication that previously
 * lived in three different files where any change had to be made three
 * times — and the inquiry-table copy had an extra archived key the
 * other copies were silently missing.
 *
 * The compact change-history pane in inspector-drawer.tsx uses its own
 * shorter ACTION_LABELS variant (Created instead of Node created)
 * intentionally — the drawer is width-constrained.
 */

/** Status pill colors for inquiry status. */
export const INQUIRY_STATUS_STYLES: Record<string, string> = {
  completed: "bg-mint/15 text-mint",
  failed: "bg-c-red/15 text-c-red",
  partial: "bg-warning/15 text-warning",
  needs_review: "bg-warning/15 text-warning",
  corrected: "bg-accent-muted text-accent",
  archived: "bg-white/[0.08] text-cream-dim",
}

/**
 * Full action labels used in the change history table and event diff
 * drawer. Keys must match the action strings emitted by the server in
 * events rows.
 */
export const EVENT_ACTION_LABELS: Record<string, string> = {
  node_created: "Node created",
  node_updated: "Node updated",
  node_status_changed: "Status changed",
  edge_created: "Edge created",
  edge_removed: "Edge removed",
  edge_restored: "Edge restored",
  edge_type_changed: "Edge type changed",
  edge_updated: "Edge updated",
  edge_rerouted: "Edge rerouted",
  truth_merged: "Claims merged",
  truth_split: "Claim split",
  truth_disputed: "Claim disputed",
  truth_approved: "Claim approved",
  claim_corrected: "Claim corrected",
  answer_regenerated: "Answer regenerated",
  source_resynced: "Source resynced",
  layout_changed: "Layout changed",
  version_reverted: "Version reverted",
}
