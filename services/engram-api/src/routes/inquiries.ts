import { Hono } from 'hono'
import { eq, and, desc, sql, count } from 'drizzle-orm'
import { authMiddleware } from '../middleware/auth.js'
import { trackUsage } from '../middleware/usage.js'
import {
  db,
  inquiries,
  graphNodes,
  graphEdges,
  graphEvents,
  graphLayouts,
} from '../db.js'
import { runInquiryPipeline } from '../lib/inquiry-pipeline.js'
import type {
  InquiryChannel,
  InquiryStatus,
  GraphNodeType,
  GraphNodeStatus,
  GraphEdgeType,
  GraphEdgeStatus,
} from '@cartisien/engram-shared'

const inquiry = new Hono()

inquiry.use('*', authMiddleware)

function numericOrNull(v: string | null | undefined): number | null {
  return v != null ? Number(v) : null
}

function isoOrNull(v: Date | null | undefined): string | null {
  return v != null ? v.toISOString() : null
}

// ---------------------------------------------------------------------------
// GET /v1/inquiries — list inquiries for the workspace
// ---------------------------------------------------------------------------
inquiry.get('/', async (c) => {
  const auth = c.get('auth')
  const limit = Math.min(Number(c.req.query('limit') ?? '50'), 100)
  const offset = Number(c.req.query('offset') ?? '0')
  const channel = c.req.query('channel') as InquiryChannel | undefined
  const status = c.req.query('status') as InquiryStatus | undefined
  const q = c.req.query('q')

  const conditions = [eq(inquiries.workspaceId, auth.workspaceId)]
  if (channel) conditions.push(eq(inquiries.channel, channel))
  if (status) conditions.push(eq(inquiries.status, status))
  if (q) conditions.push(sql`${inquiries.text} ILIKE ${'%' + q + '%'}`)

  const rows = await db
    .select()
    .from(inquiries)
    .where(and(...conditions))
    .orderBy(desc(inquiries.createdAt))
    .limit(limit)
    .offset(offset)

  const summaries = await Promise.all(
    rows.map(async (row) => {
      const evidenceRows = await db
        .select({ count: count() })
        .from(graphNodes)
        .where(and(eq(graphNodes.inquiryId, row.id), eq(graphNodes.type, 'evidence_chunk')))
      const truthRows = await db
        .select({ count: count() })
        .from(graphNodes)
        .where(and(eq(graphNodes.inquiryId, row.id), eq(graphNodes.type, 'truth')))
      const editRows = await db
        .select({ count: count() })
        .from(graphEvents)
        .where(and(eq(graphEvents.inquiryId, row.id), eq(graphEvents.actorType, 'user')))

      return {
        ...row,
        confidence: numericOrNull(row.confidence),
        createdAt: isoOrNull(row.createdAt),
        updatedAt: isoOrNull(row.updatedAt),
        evidenceCount: evidenceRows[0]?.count ?? 0,
        truthCount: truthRows[0]?.count ?? 0,
        manualEditCount: editRows[0]?.count ?? 0,
      }
    })
  )

  const totalRows = await db
    .select({ count: count() })
    .from(inquiries)
    .where(and(...conditions))

  return c.json({ data: summaries, total: totalRows[0]?.count ?? 0, limit, offset })
})

// ---------------------------------------------------------------------------
// POST /v1/inquiries — create inquiry and build evidence graph
// ---------------------------------------------------------------------------
inquiry.post('/', trackUsage(1), async (c) => {
  const auth = c.get('auth')
  const body = await c.req.json<{
    text: string
    channel?: InquiryChannel
    sourceApp?: string
    sessionId?: string
  }>()

  if (!body.text?.trim()) {
    return c.json({ error: 'bad_request', message: 'text is required', statusCode: 400 }, 400)
  }

  const result = await runInquiryPipeline({
    workspaceId: auth.workspaceId,
    text: body.text,
    channel: body.channel ?? 'api',
    sourceApp: body.sourceApp,
    actorId: auth.accountId,
    sessionId: body.sessionId,
  })

  const rows = await db
    .select()
    .from(inquiries)
    .where(eq(inquiries.id, result.inquiryId))
    .limit(1)
  const created = rows[0]

  if (!created) {
    return c.json({ error: 'internal_error', message: 'Failed to retrieve created inquiry', statusCode: 500 }, 500)
  }

  return c.json(
    {
      ...created,
      confidence: numericOrNull(created.confidence),
      createdAt: isoOrNull(created.createdAt),
      updatedAt: isoOrNull(created.updatedAt),
      nodeCount: result.nodeCount,
      edgeCount: result.edgeCount,
    },
    201,
  )
})

// ---------------------------------------------------------------------------
// GET /v1/inquiries/:id — get single inquiry with summary
// ---------------------------------------------------------------------------
inquiry.get('/:id', async (c) => {
  const auth = c.get('auth')
  const id = c.req.param('id')

  const rows = await db
    .select()
    .from(inquiries)
    .where(and(eq(inquiries.id, id), eq(inquiries.workspaceId, auth.workspaceId)))
    .limit(1)
  const row = rows[0]

  if (!row) {
    return c.json({ error: 'not_found', message: 'Inquiry not found', statusCode: 404 }, 404)
  }

  const evidenceRows = await db
    .select({ count: count() })
    .from(graphNodes)
    .where(and(eq(graphNodes.inquiryId, id), eq(graphNodes.type, 'evidence_chunk')))
  const truthRows = await db
    .select({ count: count() })
    .from(graphNodes)
    .where(and(eq(graphNodes.inquiryId, id), eq(graphNodes.type, 'truth')))
  const editRows = await db
    .select({ count: count() })
    .from(graphEvents)
    .where(and(eq(graphEvents.inquiryId, id), eq(graphEvents.actorType, 'user')))

  return c.json({
    ...row,
    confidence: numericOrNull(row.confidence),
    createdAt: isoOrNull(row.createdAt),
    updatedAt: isoOrNull(row.updatedAt),
    evidenceCount: evidenceRows[0]?.count ?? 0,
    truthCount: truthRows[0]?.count ?? 0,
    manualEditCount: editRows[0]?.count ?? 0,
  })
})

// ---------------------------------------------------------------------------
// GET /v1/inquiries/:id/graph — full graph (nodes + edges)
// ---------------------------------------------------------------------------
inquiry.get('/:id/graph', async (c) => {
  const auth = c.get('auth')
  const id = c.req.param('id')

  const rows = await db
    .select()
    .from(inquiries)
    .where(and(eq(inquiries.id, id), eq(inquiries.workspaceId, auth.workspaceId)))
    .limit(1)
  const row = rows[0]

  if (!row) {
    return c.json({ error: 'not_found', message: 'Inquiry not found', statusCode: 404 }, 404)
  }

  const nodes = await db.select().from(graphNodes).where(eq(graphNodes.inquiryId, id))
  const edges = await db.select().from(graphEdges).where(eq(graphEdges.inquiryId, id))
  const layoutRows = await db.select().from(graphLayouts).where(eq(graphLayouts.inquiryId, id)).limit(1)
  const layout = layoutRows[0]

  return c.json({
    inquiry: {
      ...row,
      confidence: numericOrNull(row.confidence),
      createdAt: isoOrNull(row.createdAt),
      updatedAt: isoOrNull(row.updatedAt),
    },
    nodes: nodes.map((n) => ({
      ...n,
      confidence: numericOrNull(n.confidence),
      createdAt: isoOrNull(n.createdAt),
      updatedAt: isoOrNull(n.updatedAt),
    })),
    edges: edges.map((e) => ({
      ...e,
      confidence: numericOrNull(e.confidence),
      createdAt: isoOrNull(e.createdAt),
      updatedAt: isoOrNull(e.updatedAt),
    })),
    layout: layout
      ? {
          ...layout,
          zoom: numericOrNull(layout.zoom) ?? 1,
          panX: numericOrNull(layout.panX) ?? 0,
          panY: numericOrNull(layout.panY) ?? 0,
        }
      : null,
  })
})

// ---------------------------------------------------------------------------
// GET /v1/inquiries/:id/events — audit event log
// ---------------------------------------------------------------------------
inquiry.get('/:id/events', async (c) => {
  const auth = c.get('auth')
  const id = c.req.param('id')
  const limit = Math.min(Number(c.req.query('limit') ?? '100'), 500)
  const offset = Number(c.req.query('offset') ?? '0')

  const check = await db
    .select({ id: inquiries.id })
    .from(inquiries)
    .where(and(eq(inquiries.id, id), eq(inquiries.workspaceId, auth.workspaceId)))
    .limit(1)

  if (check.length === 0) {
    return c.json({ error: 'not_found', message: 'Inquiry not found', statusCode: 404 }, 404)
  }

  const events = await db
    .select()
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))
    .orderBy(desc(graphEvents.createdAt))
    .limit(limit)
    .offset(offset)

  return c.json({
    data: events.map((e) => ({ ...e, createdAt: isoOrNull(e.createdAt) })),
  })
})

// ---------------------------------------------------------------------------
// POST /v1/inquiries/:id/graph/nodes — create a node
// ---------------------------------------------------------------------------
inquiry.post('/:id/graph/nodes', async (c) => {
  const auth = c.get('auth')
  const id = c.req.param('id')

  const check = await db
    .select({ id: inquiries.id })
    .from(inquiries)
    .where(and(eq(inquiries.id, id), eq(inquiries.workspaceId, auth.workspaceId)))
    .limit(1)

  if (check.length === 0) {
    return c.json({ error: 'not_found', message: 'Inquiry not found', statusCode: 404 }, 404)
  }

  const body = await c.req.json<{
    type: GraphNodeType
    label: string
    body?: string
    metadata?: Record<string, unknown>
    status?: GraphNodeStatus
    confidence?: number
  }>()

  if (!body.type || !body.label) {
    return c.json({ error: 'bad_request', message: 'type and label are required', statusCode: 400 }, 400)
  }

  const inserted = await db
    .insert(graphNodes)
    .values({
      inquiryId: id,
      type: body.type,
      label: body.label,
      body: body.body ?? null,
      metadata: body.metadata ?? {},
      status: body.status ?? 'active',
      confidence: body.confidence != null ? String(body.confidence) : null,
      createdBy: auth.accountId,
      createdByType: 'user',
    })
    .returning()
  const node = inserted[0]!

  const versionRows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))
  const nextVersion = (versionRows[0]?.max ?? 0) + 1

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'node_created',
    nodeId: node.id,
    after: { type: body.type, label: body.label, status: body.status ?? 'active' },
    version: nextVersion,
  })

  return c.json(
    { ...node, confidence: numericOrNull(node.confidence), createdAt: isoOrNull(node.createdAt), updatedAt: isoOrNull(node.updatedAt) },
    201,
  )
})

// ---------------------------------------------------------------------------
// PATCH /v1/inquiries/:id/graph/nodes/:nodeId — update a node
// ---------------------------------------------------------------------------
inquiry.patch('/:id/graph/nodes/:nodeId', async (c) => {
  const auth = c.get('auth')
  const id = c.req.param('id')
  const nodeId = c.req.param('nodeId')

  const check = await db
    .select({ id: inquiries.id })
    .from(inquiries)
    .where(and(eq(inquiries.id, id), eq(inquiries.workspaceId, auth.workspaceId)))
    .limit(1)
  if (check.length === 0) {
    return c.json({ error: 'not_found', message: 'Inquiry not found', statusCode: 404 }, 404)
  }

  const existingRows = await db
    .select()
    .from(graphNodes)
    .where(and(eq(graphNodes.id, nodeId), eq(graphNodes.inquiryId, id)))
    .limit(1)
  const existing = existingRows[0]
  if (!existing) {
    return c.json({ error: 'not_found', message: 'Node not found', statusCode: 404 }, 404)
  }

  const body = await c.req.json<{
    label?: string
    body?: string
    status?: GraphNodeStatus
    confidence?: number
    metadata?: Record<string, unknown>
    reason?: string
  }>()

  const updates: Record<string, unknown> = { updatedAt: new Date() }
  const before: Record<string, unknown> = {}
  const after: Record<string, unknown> = {}

  if (body.label !== undefined) { before.label = existing.label; after.label = body.label; updates.label = body.label }
  if (body.body !== undefined) { before.body = existing.body; after.body = body.body; updates.body = body.body }
  if (body.status !== undefined) { before.status = existing.status; after.status = body.status; updates.status = body.status }
  if (body.confidence !== undefined) { before.confidence = numericOrNull(existing.confidence); after.confidence = body.confidence; updates.confidence = String(body.confidence) }
  if (body.metadata !== undefined) { before.metadata = existing.metadata; after.metadata = body.metadata; updates.metadata = body.metadata }

  await db.update(graphNodes).set(updates).where(eq(graphNodes.id, nodeId))

  const action = body.status !== undefined && body.status !== existing.status ? 'node_status_changed' : 'node_updated'

  const versionRows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action,
    nodeId,
    before,
    after,
    reason: body.reason ?? null,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  const updatedRows = await db.select().from(graphNodes).where(eq(graphNodes.id, nodeId)).limit(1)
  const updated = updatedRows[0]!

  return c.json({
    ...updated,
    confidence: numericOrNull(updated.confidence),
    createdAt: isoOrNull(updated.createdAt),
    updatedAt: isoOrNull(updated.updatedAt),
  })
})

// ---------------------------------------------------------------------------
// POST /v1/inquiries/:id/graph/edges — create an edge
// ---------------------------------------------------------------------------
inquiry.post('/:id/graph/edges', async (c) => {
  const auth = c.get('auth')
  const id = c.req.param('id')

  const check = await db
    .select({ id: inquiries.id })
    .from(inquiries)
    .where(and(eq(inquiries.id, id), eq(inquiries.workspaceId, auth.workspaceId)))
    .limit(1)
  if (check.length === 0) {
    return c.json({ error: 'not_found', message: 'Inquiry not found', statusCode: 404 }, 404)
  }

  const body = await c.req.json<{
    sourceNodeId: string
    targetNodeId: string
    type: GraphEdgeType
    confidence?: number
    metadata?: Record<string, unknown>
  }>()

  if (!body.sourceNodeId || !body.targetNodeId || !body.type) {
    return c.json({ error: 'bad_request', message: 'sourceNodeId, targetNodeId, and type are required', statusCode: 400 }, 400)
  }

  const nodeCheck = await db
    .select({ id: graphNodes.id })
    .from(graphNodes)
    .where(and(eq(graphNodes.inquiryId, id), sql`${graphNodes.id} IN (${body.sourceNodeId}, ${body.targetNodeId})`))

  if (nodeCheck.length < 2) {
    return c.json({ error: 'bad_request', message: 'One or both node IDs not found in this inquiry', statusCode: 400 }, 400)
  }

  const inserted = await db
    .insert(graphEdges)
    .values({
      inquiryId: id,
      sourceNodeId: body.sourceNodeId,
      targetNodeId: body.targetNodeId,
      type: body.type,
      status: 'active',
      confidence: body.confidence != null ? String(body.confidence) : null,
      metadata: body.metadata ?? {},
      createdBy: auth.accountId,
      createdByType: 'user',
    })
    .returning()
  const edge = inserted[0]!

  const versionRows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'edge_created',
    edgeId: edge.id,
    after: { sourceNodeId: body.sourceNodeId, targetNodeId: body.targetNodeId, type: body.type },
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return c.json(
    { ...edge, confidence: numericOrNull(edge.confidence), createdAt: isoOrNull(edge.createdAt), updatedAt: isoOrNull(edge.updatedAt) },
    201,
  )
})

// ---------------------------------------------------------------------------
// PATCH /v1/inquiries/:id/graph/edges/:edgeId — update an edge
// ---------------------------------------------------------------------------
inquiry.patch('/:id/graph/edges/:edgeId', async (c) => {
  const auth = c.get('auth')
  const id = c.req.param('id')
  const edgeId = c.req.param('edgeId')

  const check = await db
    .select({ id: inquiries.id })
    .from(inquiries)
    .where(and(eq(inquiries.id, id), eq(inquiries.workspaceId, auth.workspaceId)))
    .limit(1)
  if (check.length === 0) {
    return c.json({ error: 'not_found', message: 'Inquiry not found', statusCode: 404 }, 404)
  }

  const existingRows = await db
    .select()
    .from(graphEdges)
    .where(and(eq(graphEdges.id, edgeId), eq(graphEdges.inquiryId, id)))
    .limit(1)
  const existing = existingRows[0]
  if (!existing) {
    return c.json({ error: 'not_found', message: 'Edge not found', statusCode: 404 }, 404)
  }

  const body = await c.req.json<{
    type?: GraphEdgeType
    status?: GraphEdgeStatus
    confidence?: number
    reason?: string
  }>()

  const updates: Record<string, unknown> = { updatedAt: new Date() }
  const before: Record<string, unknown> = {}
  const after: Record<string, unknown> = {}

  if (body.type !== undefined) { before.type = existing.type; after.type = body.type; updates.type = body.type }
  if (body.status !== undefined) { before.status = existing.status; after.status = body.status; updates.status = body.status }
  if (body.confidence !== undefined) { before.confidence = numericOrNull(existing.confidence); after.confidence = body.confidence; updates.confidence = String(body.confidence) }

  await db.update(graphEdges).set(updates).where(eq(graphEdges.id, edgeId))

  let action: string
  if (body.status === 'removed') action = 'edge_removed'
  else if (body.status === 'active' && existing.status === 'removed') action = 'edge_restored'
  else if (body.type !== undefined && body.type !== existing.type) action = 'edge_type_changed'
  else action = 'edge_updated'

  const versionRows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action,
    edgeId,
    before,
    after,
    reason: body.reason ?? null,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  const updatedRows = await db.select().from(graphEdges).where(eq(graphEdges.id, edgeId)).limit(1)
  const updated = updatedRows[0]!

  return c.json({
    ...updated,
    confidence: numericOrNull(updated.confidence),
    createdAt: isoOrNull(updated.createdAt),
    updatedAt: isoOrNull(updated.updatedAt),
  })
})

// ---------------------------------------------------------------------------
// DELETE /v1/inquiries/:id/graph/edges/:edgeId — soft-remove an edge
// ---------------------------------------------------------------------------
inquiry.delete('/:id/graph/edges/:edgeId', async (c) => {
  const auth = c.get('auth')
  const id = c.req.param('id')
  const edgeId = c.req.param('edgeId')

  const check = await db
    .select({ id: inquiries.id })
    .from(inquiries)
    .where(and(eq(inquiries.id, id), eq(inquiries.workspaceId, auth.workspaceId)))
    .limit(1)
  if (check.length === 0) {
    return c.json({ error: 'not_found', message: 'Inquiry not found', statusCode: 404 }, 404)
  }

  const existingRows = await db
    .select()
    .from(graphEdges)
    .where(and(eq(graphEdges.id, edgeId), eq(graphEdges.inquiryId, id)))
    .limit(1)
  const existing = existingRows[0]
  if (!existing) {
    return c.json({ error: 'not_found', message: 'Edge not found', statusCode: 404 }, 404)
  }

  const reason = c.req.query('reason') ?? null

  await db.update(graphEdges).set({ status: 'removed', updatedAt: new Date() }).where(eq(graphEdges.id, edgeId))

  const versionRows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'edge_removed',
    edgeId,
    before: { status: existing.status, type: existing.type },
    after: { status: 'removed' },
    reason,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return c.json({ removed: true, edgeId })
})

// ---------------------------------------------------------------------------
// PATCH /v1/inquiries/:id/graph/layout — save canvas positions
// ---------------------------------------------------------------------------
inquiry.patch('/:id/graph/layout', async (c) => {
  const auth = c.get('auth')
  const id = c.req.param('id')

  const check = await db
    .select({ id: inquiries.id })
    .from(inquiries)
    .where(and(eq(inquiries.id, id), eq(inquiries.workspaceId, auth.workspaceId)))
    .limit(1)
  if (check.length === 0) {
    return c.json({ error: 'not_found', message: 'Inquiry not found', statusCode: 404 }, 404)
  }

  const body = await c.req.json<{
    nodePositions: Record<string, { x: number; y: number }>
    zoom?: number
    panX?: number
    panY?: number
  }>()

  if (!body.nodePositions) {
    return c.json({ error: 'bad_request', message: 'nodePositions is required', statusCode: 400 }, 400)
  }

  const existingRows = await db
    .select()
    .from(graphLayouts)
    .where(and(eq(graphLayouts.inquiryId, id), sql`${graphLayouts.userId} = ${auth.accountId}`))
    .limit(1)

  if (existingRows.length > 0) {
    await db
      .update(graphLayouts)
      .set({
        nodePositions: body.nodePositions,
        zoom: body.zoom != null ? String(body.zoom) : undefined,
        panX: body.panX != null ? String(body.panX) : undefined,
        panY: body.panY != null ? String(body.panY) : undefined,
        updatedAt: new Date(),
      })
      .where(eq(graphLayouts.id, existingRows[0]!.id))
  } else {
    await db.insert(graphLayouts).values({
      inquiryId: id,
      userId: auth.accountId,
      nodePositions: body.nodePositions,
      zoom: body.zoom != null ? String(body.zoom) : '1',
      panX: body.panX != null ? String(body.panX) : '0',
      panY: body.panY != null ? String(body.panY) : '0',
    })
  }

  return c.json({ saved: true })
})

export { inquiry as inquiryRoutes }
