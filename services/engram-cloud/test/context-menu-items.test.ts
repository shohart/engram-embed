import { describe, it, expect } from 'vitest'
import {
  buildNodeMenuItems,
  buildEdgeMenuItems,
  clampMenuPosition,
} from '@/lib/canvas/context-menu-items'

describe('buildNodeMenuItems', () => {
  // ---- truth (claim) nodes ---------------------------------------------

  it('builds dispute/approve/correct/needs-review for an active truth node', () => {
    const items = buildNodeMenuItems({
      id: 'n1',
      type: 'truth',
      status: 'active',
    })
    const actions = items.map((i) => i.action)
    // Active means "Approve" is hidden per spec (already active) but
    // Dispute / Correct / Mark needs review are all visible.
    expect(actions).toContain('dispute')
    expect(actions).not.toContain('approve')
    expect(actions).toContain('correct')
    expect(actions).toContain('mark-needs-review')
    // Universal footer rows.
    expect(actions).toContain('open-inspector')
    expect(actions).toContain('copy-id')
  })

  it('hides dispute on already-disputed truth and shows approve', () => {
    const items = buildNodeMenuItems({
      id: 'n2',
      type: 'truth',
      status: 'disputed',
    })
    const actions = items.map((i) => i.action)
    expect(actions).not.toContain('dispute')
    expect(actions).toContain('approve')
  })

  it('hides all status transitions on a superseded truth', () => {
    const items = buildNodeMenuItems({
      id: 'n3',
      type: 'truth',
      status: 'superseded',
    })
    const actions = items.map((i) => i.action)
    // Superseded is terminal — no dispute/approve/correct/needs-review.
    expect(actions).not.toContain('dispute')
    expect(actions).not.toContain('approve')
    expect(actions).not.toContain('correct')
    expect(actions).not.toContain('mark-needs-review')
    // But the universal footer still appears.
    expect(actions).toContain('open-inspector')
    expect(actions).toContain('copy-id')
  })

  // ---- evidence_chunk nodes --------------------------------------------

  it('builds review/dispute/approve for an active evidence_chunk', () => {
    const items = buildNodeMenuItems({
      id: 'n4',
      type: 'evidence_chunk',
      status: 'active',
    })
    const actions = items.map((i) => i.action)
    expect(actions).toContain('mark-needs-review')
    expect(actions).toContain('dispute')
    expect(actions).not.toContain('approve') // hidden — already active
    expect(actions).not.toContain('correct') // correction only on claims
  })

  it('shows approve on a disputed evidence_chunk', () => {
    const items = buildNodeMenuItems({
      id: 'n5',
      type: 'evidence_chunk',
      status: 'disputed',
    })
    const actions = items.map((i) => i.action)
    expect(actions).toContain('approve')
    expect(actions).not.toContain('dispute')
  })

  // ---- answer + annotation ---------------------------------------------

  it('builds regenerate for an answer node', () => {
    const items = buildNodeMenuItems({
      id: 'n6',
      type: 'answer',
      status: 'active',
    })
    const actions = items.map((i) => i.action)
    expect(actions).toContain('regenerate-answer')
    expect(actions).toContain('open-inspector')
  })

  it('builds only inspector + copy for an annotation node', () => {
    const items = buildNodeMenuItems({
      id: 'n7',
      type: 'annotation',
      status: 'active',
    })
    const actions = items.map((i) => i.action)
    expect(actions).toEqual(['open-inspector', 'copy-id'])
  })

  it('always includes a copy-id row regardless of node type', () => {
    for (const type of ['inquiry', 'source', 'evidence_chunk', 'truth', 'answer', 'annotation']) {
      const items = buildNodeMenuItems({ id: 'x', type, status: 'active' })
      expect(items.some((i) => i.action === 'copy-id')).toBe(true)
    }
  })
})

describe('buildEdgeMenuItems', () => {
  it('builds remove + status transitions for an active edge', () => {
    const items = buildEdgeMenuItems({ id: 'e1', status: 'active' })
    const actions = items.map((i) => i.action)
    expect(actions).toContain('edge-remove')
    expect(actions).not.toContain('edge-restore') // not removed
    expect(actions).toContain('edge-mark-needs-review')
    expect(actions).toContain('edge-mark-disputed')
    // "Approve" hidden when already active.
    expect(actions).not.toContain('edge-approve')
    expect(actions).toContain('edge-open-inspector')
    expect(actions).toContain('copy-id')
  })

  it('builds restore (not remove) for a removed edge and disables transitions', () => {
    const items = buildEdgeMenuItems({ id: 'e2', status: 'removed' })
    const restore = items.find((i) => i.action === 'edge-restore')
    expect(restore).toBeDefined()
    expect(restore?.disabled).toBeFalsy()

    // Status transitions are shown but disabled — user must restore first.
    const review = items.find((i) => i.action === 'edge-mark-needs-review')
    const disputed = items.find((i) => i.action === 'edge-mark-disputed')
    const approve = items.find((i) => i.action === 'edge-approve')
    expect(review?.disabled).toBe(true)
    expect(disputed?.disabled).toBe(true)
    expect(approve?.disabled).toBe(true)

    expect(items.map((i) => i.action)).not.toContain('edge-remove')
  })

  it('hides the current-status row (no Approve on active, no needs-review on needs_review)', () => {
    const review = buildEdgeMenuItems({ id: 'e3', status: 'needs_review' })
    expect(review.map((i) => i.action)).not.toContain('edge-mark-needs-review')
    expect(review.map((i) => i.action)).toContain('edge-approve')

    const disputed = buildEdgeMenuItems({ id: 'e4', status: 'disputed' })
    expect(disputed.map((i) => i.action)).not.toContain('edge-mark-disputed')
    expect(disputed.map((i) => i.action)).toContain('edge-approve')
  })
})

describe('clampMenuPosition', () => {
  const viewport = { width: 1000, height: 800 }
  const menu = { width: 200, height: 240 }

  it('returns the cursor coords when the menu fits in place', () => {
    const out = clampMenuPosition({ x: 100, y: 100 }, menu, viewport)
    expect(out).toEqual({ x: 100, y: 100 })
  })

  it('flips x when the menu would overflow the right edge', () => {
    const out = clampMenuPosition({ x: 950, y: 100 }, menu, viewport)
    // 1000 - 200 - 8 = 792
    expect(out.x).toBe(792)
    expect(out.y).toBe(100)
  })

  it('flips y when the menu would overflow the bottom edge', () => {
    const out = clampMenuPosition({ x: 100, y: 750 }, menu, viewport)
    // 800 - 240 - 8 = 552
    expect(out.y).toBe(552)
    expect(out.x).toBe(100)
  })

  it('clamps to the viewport padding when cursor is near (0,0)', () => {
    const out = clampMenuPosition({ x: 0, y: 0 }, menu, viewport)
    expect(out).toEqual({ x: 8, y: 8 })
  })

  it('never returns a negative position even for a menu larger than viewport', () => {
    const huge = { width: 2000, height: 2000 }
    const out = clampMenuPosition({ x: 100, y: 100 }, huge, viewport)
    expect(out.x).toBeGreaterThanOrEqual(8)
    expect(out.y).toBeGreaterThanOrEqual(8)
  })
})
