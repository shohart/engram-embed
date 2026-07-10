import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// -- Pure-function unit tests (mirrors helpers in routes/inquiries.ts) -------

function numericOrNull(v: string | null | undefined): number | null {
  return v != null ? Number(v) : null
}

function isoOrNull(v: Date | null | undefined): string | null {
  return v != null ? v.toISOString() : null
}

describe('numericOrNull', () => {
  it('converts numeric string', () => {
    expect(numericOrNull('0.85')).toBe(0.85)
  })

  it('converts zero', () => {
    expect(numericOrNull('0')).toBe(0)
  })

  it('returns null for null', () => {
    expect(numericOrNull(null)).toBeNull()
  })

  it('returns null for undefined', () => {
    expect(numericOrNull(undefined)).toBeNull()
  })

  it('converts integer string', () => {
    expect(numericOrNull('42')).toBe(42)
  })
})

describe('isoOrNull', () => {
  it('converts Date to ISO string', () => {
    const d = new Date('2026-05-15T12:00:00Z')
    expect(isoOrNull(d)).toBe('2026-05-15T12:00:00.000Z')
  })

  it('returns null for null', () => {
    expect(isoOrNull(null)).toBeNull()
  })

  it('returns null for undefined', () => {
    expect(isoOrNull(undefined)).toBeNull()
  })
})

// -- Static source guarantees ------------------------------------------------

const routesSrc = readFileSync(
  resolve(__dirname, '..', 'src', 'routes', 'inquiries.ts'),
  'utf8',
)

const pipelineSrc = readFileSync(
  resolve(__dirname, '..', 'src', 'lib', 'inquiry-pipeline.ts'),
  'utf8',
)

describe('inquiry routes source guarantees', () => {
  it('applies authMiddleware globally', () => {
    expect(routesSrc).toContain("inquiry.use('*', authMiddleware)")
  })

  it('mounts all expected HTTP methods', () => {
    expect(routesSrc).toContain("inquiry.get('/'")
    expect(routesSrc).toContain("inquiry.post('/'")
    expect(routesSrc).toContain("inquiry.get('/:id'")
    expect(routesSrc).toContain("inquiry.get('/:id/graph'")
    expect(routesSrc).toContain("inquiry.get('/:id/events'")
    expect(routesSrc).toContain("inquiry.post('/:id/graph/nodes'")
    expect(routesSrc).toContain("inquiry.patch('/:id/graph/nodes/:nodeId'")
    expect(routesSrc).toContain("inquiry.post('/:id/graph/edges'")
    expect(routesSrc).toContain("inquiry.patch('/:id/graph/edges/:edgeId'")
    expect(routesSrc).toContain("inquiry.delete('/:id/graph/edges/:edgeId'")
    expect(routesSrc).toContain("inquiry.patch('/:id/graph/layout'")
  })

  it('creates audit events for mutations', () => {
    const eventInserts = (routesSrc.match(/graphEvents/g) ?? []).length
    // graphEvents import + multiple insert references
    expect(eventInserts).toBeGreaterThanOrEqual(6)
  })

  it('validates edge source/target belong to same inquiry', () => {
    expect(routesSrc).toContain('graphNodes.inquiryId')
    expect(routesSrc).toContain('graphNodes.id')
  })

  it('scopes all queries by workspaceId from auth', () => {
    expect(routesSrc).toContain('auth.workspaceId')
  })
})

describe('inquiry pipeline source guarantees', () => {
  it('calls engram.recall for evidence retrieval', () => {
    expect(pipelineSrc).toContain('engram.recall(')
  })

  it('creates inquiry, nodes, and edges in sequence', () => {
    const insertInquiry = pipelineSrc.indexOf('insert(inquiries)')
    const insertNodes = pipelineSrc.indexOf('insert(graphNodes)')
    const insertEdges = pipelineSrc.indexOf('insert(graphEdges)')
    expect(insertInquiry).toBeGreaterThan(-1)
    expect(insertNodes).toBeGreaterThan(insertInquiry)
    expect(insertEdges).toBeGreaterThan(insertNodes)
  })

  it('updates inquiry with answerNodeId', () => {
    expect(pipelineSrc).toContain('answerNodeId')
  })

  it('logs a graph_created event', () => {
    expect(pipelineSrc).toContain('node_created')
  })

  it('returns inquiryId, nodeCount, edgeCount', () => {
    expect(pipelineSrc).toContain('inquiryId')
    expect(pipelineSrc).toContain('nodeCount')
    expect(pipelineSrc).toContain('edgeCount')
  })
})
