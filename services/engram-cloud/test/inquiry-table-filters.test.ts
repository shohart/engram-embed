import { describe, it, expect } from 'vitest'
import { buildInquiryWhere, combineConditions } from '@/lib/inquiry-filters'
import type { SQL } from 'drizzle-orm'

const WS_A = '11111111-1111-1111-1111-111111111111'
const WS_B = '22222222-2222-2222-2222-222222222222'

/**
 * Walk a drizzle SQL tree and concatenate every raw fragment + bound
 * parameter into one big string. Good enough for grep-style assertions
 * (does it contain 'EXISTS', 'archived', a workspace UUID, etc.) without
 * needing to render via a real pg dialect. Doesn't try to reconstruct a
 * faithful SQL string — column references render as their column name.
 */
function sqlToString(s: SQL | undefined): string {
  if (!s) return ''
  const parts: string[] = []
  const walk = (n: unknown): void => {
    if (n == null) return
    if (typeof n === 'string' || typeof n === 'number' || typeof n === 'boolean') {
      parts.push(String(n))
      return
    }
    if (Array.isArray(n)) {
      for (const x of n) walk(x)
      return
    }
    if (typeof n === 'object') {
      const obj = n as Record<string, unknown>
      const chunks = obj.queryChunks
      if (Array.isArray(chunks)) {
        for (const sub of chunks) walk(sub)
      }
      if ('value' in obj) walk(obj.value)
      // Column nodes carry name on the column reference object
      if (typeof obj.name === 'string') parts.push(obj.name)
    }
  }
  walk(s)
  return parts.join(' ')
}

describe('buildInquiryWhere', () => {
  it('returns null when the user has no reachable workspaces', () => {
    const result = buildInquiryWhere({ workspaceIds: [] })
    expect(result).toBeNull()
  })

  it('emits an IN (...) workspace filter by default', () => {
    const conditions = buildInquiryWhere({ workspaceIds: [WS_A, WS_B] })
    expect(conditions).not.toBeNull()
    expect(conditions!.length).toBeGreaterThan(0)
    const combined = combineConditions(conditions!)
    const text = sqlToString(combined)
    expect(text).toContain('IN')
    expect(text).toContain(WS_A)
    expect(text).toContain(WS_B)
  })

  it('narrows to a single workspace when workspaceId is set and in the reachable set', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A, WS_B],
      workspaceId: WS_A,
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain(WS_A)
    expect(text).not.toContain(WS_B)
  })

  it('ignores workspaceId not in the reachable set and falls back to IN(...)', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      workspaceId: WS_B,
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('IN')
    expect(text).toContain(WS_A)
  })

  it('excludes archived rows by default', () => {
    const conditions = buildInquiryWhere({ workspaceIds: [WS_A] })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('archived')
  })

  it('does not exclude archived rows when includeArchived is true', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      includeArchived: true,
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).not.toMatch(/<> 'archived'/)
  })

  it('honors explicit status filter even when archived is excluded by default', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      status: 'completed',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('completed')
  })
})

describe('buildInquiryWhere - search and filters', () => {
  it('adds a cross-table search predicate spanning inquiries.text and graph_nodes', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      q: 'evidence-keyword',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('ILIKE')
    expect(text).toContain('graph_nodes')
    expect(text).toContain('evidence-keyword')
  })

  it('emits a sourceApp equality predicate', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      sourceApp: 'claude-desktop',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('claude-desktop')
  })

  it('emits an actorId equality predicate', () => {
    const ACTOR = '99999999-9999-9999-9999-999999999999'
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      actorId: ACTOR,
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('actor_id')
    expect(text).toContain(ACTOR)
  })

  it('emits a low confidence range predicate', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      confidence: 'low',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('< 0.5')
  })

  it('emits a medium confidence range predicate', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      confidence: 'med',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('0.5')
    expect(text).toContain('0.8')
  })

  it('emits a high confidence range predicate', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      confidence: 'high',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('0.8')
  })

  it('emits a dateFrom predicate', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      dateFrom: '2026-05-01',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('2026-05-01')
  })

  it('emits a dateTo predicate', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      dateTo: '2026-05-15',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('2026-05-15')
  })

  it('emits a 7d preset predicate when no custom range is set', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      datePreset: '7d',
    })!
    const text = sqlToString(combineConditions(conditions))
    const year = new Date().getUTCFullYear().toString()
    expect(text).toContain(year)
  })

  it('skips preset filter when a custom date is provided', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      datePreset: '7d',
      dateFrom: '2026-05-01',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('2026-05-01')
  })

  it('treats datePreset=all as no filter', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      datePreset: 'all',
    })!
    expect(conditions.length).toBe(2)
  })
})

describe('buildInquiryWhere - flag predicates', () => {
  it('emits a disputed EXISTS subquery for flag=disputed', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      flag: 'disputed',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('EXISTS')
    expect(text).toContain('disputed')
  })

  it('emits a contradicts EXISTS subquery for flag=contradicted', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      flag: 'contradicted',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('contradicts')
  })

  it('emits a needs_review EXISTS subquery for flag=needs_review', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      flag: 'needs_review',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('needs_review')
  })

  it('emits a graph_events user-actor EXISTS subquery for flag=manual', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      flag: 'manual',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('graph_events')
    expect(text).toContain('user')
  })

  it('does not emit a SQL predicate for flag=stale (handled in JS post-fetch)', () => {
    const baseline = buildInquiryWhere({ workspaceIds: [WS_A] })!.length
    const withStale = buildInquiryWhere({
      workspaceIds: [WS_A],
      flag: 'stale',
    })!.length
    expect(withStale).toBe(baseline)
  })
})

describe('buildInquiryWhere - combined filters', () => {
  it('ANDs all active filters together', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A, WS_B],
      workspaceId: WS_A,
      channel: 'mcp',
      status: 'completed',
      sourceApp: 'claude-desktop',
      confidence: 'high',
      flag: 'manual',
      q: 'topic',
    })!
    const combined = combineConditions(conditions)
    const text = sqlToString(combined)
    expect(text).toContain('mcp')
    expect(text).toContain('completed')
    expect(text).toContain('claude-desktop')
    expect(text).toContain('topic')
    expect(text).toContain(WS_A)
    expect(text).toContain('graph_events')
  })

  it('cross-table search includes inquiry text and a graph_nodes EXISTS subquery', () => {
    const conditions = buildInquiryWhere({
      workspaceIds: [WS_A],
      q: 'unique-body-substring',
    })!
    const text = sqlToString(combineConditions(conditions))
    expect(text).toContain('ILIKE')
    expect(text).toContain('EXISTS')
    expect(text).toContain('graph_nodes')
    expect(text).toContain('label')
    expect(text).toContain('body')
  })
})
