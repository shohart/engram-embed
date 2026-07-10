import { NextRequest, NextResponse } from 'next/server'
import { eq, and, sql } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphEdges, graphNodes, graphEvents } from '@/lib/db'

// PRD §Phase 2 Scope: reroute an edge to a new target node. We preserve the
// original edge (status='removed' with metadata.rerouted_to_edge pointing
// at the successor) so the audit trail stays intact. Source rerouting is
// intentionally out of scope for the MVP — it's a rarer operation and we
// can add a `newSourceNodeId` later without breaking existing callers.
//
// We do NOT auto-create a `rerouted_to` visual edge between origTarget and
// newTarget. The visualization library only renders it if the relationship
// is semantically meaningful, and the metadata.rerouted_from_target on the
// new edge gives consumers everything they need to draw that line if they
// want it. Keeping the database clean of advisory edges felt like the
// better trade-off than baking a render hint into the schema.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; edgeId: string }> },
) {
  const { id, edgeId } = await params
  const auth = await requireInquiryPermission(id, 'edges.reroute')
  if (auth instanceof NextResponse) return auth

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Invalid JSON' }, { status: 400 })
  }

  const newTargetNodeId =
    typeof body.newTargetNodeId === 'string' ? body.newTargetNodeId : ''
  const reason = typeof body.reason === 'string' ? body.reason : null

  if (!newTargetNodeId) {
    return NextResponse.json(
      { error: 'bad_request', message: 'newTargetNodeId is required' },
      { status: 400 },
    )
  }

  const db = getDb()

  const [original] = await db
    .select()
    .from(graphEdges)
    .where(and(eq(graphEdges.id, edgeId), eq(graphEdges.inquiryId, id)))
    .limit(1)

  if (!original) {
    return NextResponse.json(
      { error: 'not_found', message: 'Edge not found in this inquiry' },
      { status: 404 },
    )
  }
  if (original.status !== 'active') {
    return NextResponse.json(
      { error: 'conflict', message: `Edge is not active (status=${original.status})` },
      { status: 409 },
    )
  }
  if (original.targetNodeId === newTargetNodeId) {
    return NextResponse.json(
      { error: 'bad_request', message: 'New target is the same as current target' },
      { status: 400 },
    )
  }

  // Confirm the new target exists in this inquiry. We could let the FK
  // catch it but the error message is friendlier this way.
  const [newTarget] = await db
    .select({ id: graphNodes.id })
    .from(graphNodes)
    .where(and(eq(graphNodes.id, newTargetNodeId), eq(graphNodes.inquiryId, id)))
    .limit(1)
  if (!newTarget) {
    return NextResponse.json(
      { error: 'not_found', message: 'New target node not found in this inquiry' },
      { status: 404 },
    )
  }

  const origTargetNodeId = original.targetNodeId
  const existingMeta = (original.metadata ?? {}) as Record<string, unknown>
  const now = new Date()

  const [created] = await db
    .insert(graphEdges)
    .values({
      inquiryId: id,
      sourceNodeId: original.sourceNodeId,
      targetNodeId: newTargetNodeId,
      type: original.type,
      status: 'active',
      confidence: original.confidence,
      metadata: {
        ...existingMeta,
        rerouted_from_edge: original.id,
        rerouted_from_target: origTargetNodeId,
      },
      createdBy: auth.accountId,
      createdByType: 'user',
    })
    .returning()

  if (!created) {
    return NextResponse.json({ error: 'internal', message: 'Insert failed' }, { status: 500 })
  }

  await db
    .update(graphEdges)
    .set({
      status: 'removed',
      metadata: {
        ...existingMeta,
        rerouted_to_edge: created.id,
        rerouted_at: now.toISOString(),
      },
      updatedAt: now,
    })
    .where(eq(graphEdges.id, original.id))

  const versionRows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'edge_rerouted',
    edgeId: created.id,
    before: {
      id: original.id,
      sourceNodeId: original.sourceNodeId,
      targetNodeId: origTargetNodeId,
      type: original.type,
    },
    after: {
      id: created.id,
      sourceNodeId: created.sourceNodeId,
      targetNodeId: newTargetNodeId,
      type: created.type,
      rerouted_from_edge: original.id,
      rerouted_from_target: origTargetNodeId,
    },
    reason,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return NextResponse.json(
    {
      original: {
        id: original.id,
        status: 'removed',
        rerouted_to_edge: created.id,
        rerouted_from_target: origTargetNodeId,
      },
      created: {
        ...created,
        confidence: created.confidence ? Number(created.confidence) : null,
        createdAt: created.createdAt?.toISOString() ?? null,
        updatedAt: created.updatedAt?.toISOString() ?? null,
      },
    },
    { status: 201 },
  )
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'POST, OPTIONS' },
  })
}
