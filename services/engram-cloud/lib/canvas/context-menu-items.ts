// Pure helpers that translate a right-clicked node or edge into a list of
// context-menu items. Kept as a separate module from the React component so it
// can be unit-tested without a DOM.
//
// The component renders these items as buttons. Each item has an `action`
// discriminator that the component maps to a fetch call. Keeping the action
// taxonomy here (not in the component) means new actions can be added by
// editing this file + the component's dispatch switch, in lockstep.

export type NodeMenuActionKind =
  | 'dispute'
  | 'approve'
  | 'mark-needs-review'
  | 'correct'
  | 'merge'
  | 'split'
  | 'regenerate-answer'
  | 'open-inspector'
  | 'copy-id'

export type EdgeMenuActionKind =
  | 'edge-remove'
  | 'edge-restore'
  | 'edge-mark-needs-review'
  | 'edge-mark-disputed'
  | 'edge-approve'
  | 'edge-reroute'
  | 'edge-open-inspector'
  | 'copy-id'

export type MenuActionKind = NodeMenuActionKind | EdgeMenuActionKind

/**
 * A single row in the context menu. The component renders one button per
 * item; disabled items render muted and are not clickable; separators render
 * as a thin horizontal rule.
 *
 * `iconName` is a string key the component maps to a lucide-react icon —
 * carrying the icon as a string keeps this module React-free so it can be
 * tested in the node-only vitest config.
 */
export interface MenuItem {
  action: MenuActionKind
  label: string
  iconName: MenuIconName
  disabled?: boolean
  /** Render as a "dangerous" item (red accent). */
  danger?: boolean
  /** Render as the "active" affirmative item (mint accent). */
  primary?: boolean
}

export type MenuIconName =
  | 'alert-triangle'
  | 'check-circle-2'
  | 'pencil'
  | 'eye'
  | 'rotate-cw'
  | 'refresh-cw'
  | 'trash-2'
  | 'rotate-ccw'
  | 'copy'
  | 'info'
  | 'git-merge'
  | 'git-fork'
  | 'shuffle'

// Status taxonomy as documented in the Phase 4 spec. Kept loose (string) so
// the server can introduce new statuses without breaking the UI build.
const TERMINAL_NODE_STATUSES = new Set(['superseded', 'corrected', 'removed'])

export interface NodeForMenu {
  id: string
  type: string
  status: string
}

export interface EdgeForMenu {
  id: string
  status: string
}

/**
 * Build the right-click menu for a node. Item visibility/disabling is
 * driven by node.type + node.status. The "Open in inspector" + "Copy ID"
 * rows are universal — every node gets them.
 *
 * Hidden vs disabled:
 *   - Hidden: action doesn't apply at all (e.g. "Approve" on a node that's
 *     already active — the spec says "hidden if already active").
 *   - Disabled: action exists for this node type but isn't legal right now
 *     (e.g. status changes on terminal nodes like superseded).
 */
export function buildNodeMenuItems(node: NodeForMenu): MenuItem[] {
  const items: MenuItem[] = []
  const isTerminal = TERMINAL_NODE_STATUSES.has(node.status)

  if (node.type === 'truth') {
    // For claim nodes: full dispute/approve/correct/needs-review controls.
    if (!isTerminal && node.status !== 'disputed') {
      items.push({
        action: 'dispute',
        label: 'Dispute',
        iconName: 'alert-triangle',
        danger: true,
      })
    }
    if (!isTerminal && node.status !== 'active') {
      items.push({
        action: 'approve',
        label: 'Approve',
        iconName: 'check-circle-2',
        primary: true,
      })
    }
    if (!isTerminal) {
      items.push({
        action: 'correct',
        label: 'Correct…',
        iconName: 'pencil',
      })
      // Merge + split are only meaningful on active truth claims. The
      // server enforces both conditions too — this just keeps the menu
      // tidy for terminal nodes.
      if (node.status === 'active') {
        items.push({
          action: 'merge',
          label: 'Merge with…',
          iconName: 'git-merge',
        })
        items.push({
          action: 'split',
          label: 'Split…',
          iconName: 'git-fork',
        })
      }
      if (node.status !== 'needs_review') {
        items.push({
          action: 'mark-needs-review',
          label: 'Mark needs review',
          iconName: 'info',
        })
      }
    }
  } else if (node.type === 'evidence_chunk') {
    if (!isTerminal && node.status !== 'needs_review') {
      items.push({
        action: 'mark-needs-review',
        label: 'Mark needs review',
        iconName: 'info',
      })
    }
    if (!isTerminal && node.status !== 'disputed') {
      items.push({
        action: 'dispute',
        label: 'Dispute',
        iconName: 'alert-triangle',
        danger: true,
      })
    }
    if (!isTerminal && node.status !== 'active') {
      items.push({
        action: 'approve',
        label: 'Approve',
        iconName: 'check-circle-2',
        primary: true,
      })
    }
  } else if (node.type === 'answer') {
    items.push({
      action: 'regenerate-answer',
      label: 'Regenerate',
      iconName: 'refresh-cw',
      primary: true,
    })
  }

  // Universal footer. We always include these so the right-click menu is
  // useful even on node types we don't have actions for (inquiry, source).
  items.push({
    action: 'open-inspector',
    label: 'Open in inspector',
    iconName: 'eye',
  })
  items.push({
    action: 'copy-id',
    label: 'Copy node ID',
    iconName: 'copy',
  })

  return items
}

/**
 * Build the right-click menu for an edge. Restore is only shown when the
 * edge is currently removed; Remove is hidden when already removed. The
 * remaining status transitions (needs_review / disputed / active) are
 * always available so users can flip an edge to any state from the menu.
 */
export function buildEdgeMenuItems(edge: EdgeForMenu): MenuItem[] {
  const items: MenuItem[] = []
  const isRemoved = edge.status === 'removed'

  if (!isRemoved) {
    items.push({
      action: 'edge-remove',
      label: 'Remove',
      iconName: 'trash-2',
      danger: true,
    })
  } else {
    items.push({
      action: 'edge-restore',
      label: 'Restore',
      iconName: 'rotate-ccw',
      primary: true,
    })
  }

  if (edge.status !== 'needs_review') {
    items.push({
      action: 'edge-mark-needs-review',
      label: 'Mark needs review',
      iconName: 'info',
      disabled: isRemoved,
    })
  }
  if (edge.status !== 'disputed') {
    items.push({
      action: 'edge-mark-disputed',
      label: 'Mark disputed',
      iconName: 'alert-triangle',
      danger: true,
      disabled: isRemoved,
    })
  }
  if (edge.status !== 'active') {
    items.push({
      action: 'edge-approve',
      label: 'Approve',
      iconName: 'check-circle-2',
      primary: true,
      disabled: isRemoved,
    })
  }
  // Reroute is only meaningful on active edges — a removed edge has no
  // target to redirect from. Server enforces the same condition.
  if (edge.status === 'active') {
    items.push({
      action: 'edge-reroute',
      label: 'Reroute to…',
      iconName: 'shuffle',
    })
  }

  items.push({
    action: 'edge-open-inspector',
    label: 'Open in inspector',
    iconName: 'eye',
  })
  items.push({
    action: 'copy-id',
    label: 'Copy edge ID',
    iconName: 'copy',
  })

  return items
}

/**
 * Clamp a desired menu origin (cursor coords) so the menu rectangle stays
 * inside the viewport. Returns the upper-left corner to use for absolute
 * positioning. Both arguments are pixel-valued in viewport space.
 */
export function clampMenuPosition(
  cursor: { x: number; y: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  padding = 8,
): { x: number; y: number } {
  // Prefer placing the menu to the right of / below the cursor — but flip
  // direction if there isn't room. This mirrors how OS context menus behave
  // near a screen edge.
  let x = cursor.x
  let y = cursor.y
  if (x + menu.width + padding > viewport.width) {
    x = Math.max(padding, viewport.width - menu.width - padding)
  }
  if (y + menu.height + padding > viewport.height) {
    y = Math.max(padding, viewport.height - menu.height - padding)
  }
  if (x < padding) x = padding
  if (y < padding) y = padding
  return { x, y }
}
