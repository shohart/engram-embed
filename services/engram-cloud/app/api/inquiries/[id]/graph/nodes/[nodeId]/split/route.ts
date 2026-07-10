import { NextRequest, NextResponse } from 'next/server'
import { eq, and, or, sql } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphNodes, graphEdges, graphEvents } from '@/lib/db'

// PRD §Phase 2 Scope: split one active truth claim into N children. The
// original is preserved (status='superseded'). We deliberately leave
// supersededByNodeId NULL on the original because there is no single
// successor; the reverse pointer lives as metadata.split_from on each
// child instead.
//
// Edge migration policy:
//   - Outgoing edges (original → X) are duplicated to ALL children. Every
//     child inherits the same downstream relationships by default; the
//     caller can refine via subsequent edge mutations.
//   - Incoming edges (X → original) are duplicated to ALL children for
//     the same reason. This is the conservative default — splitting a
//     claim typically means the evidence supports both sub-claims until
//     proven otherwise.
//   - Original edges keep status='superseded' so the audit trail survives.
//
// This is documented at the call site too — see the route comment block.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; nodeId: string }> },
) {
  const { id, nodeId } = await params
  const auth = await requireInquiryPermission(id, 'claims.split')
  if (auth instanceof NextResponse) return auth

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Invalid JSON' }, { status: 400 })
  }

  const rawChildren = Array.isArray(body.children) ? body.children : null
  const reason = typeof body.reason === 'string' ? body.reason : null

  if (!rawChildren || rawChildren.length < 2) {
    return NextResponse.json(
      { error: 'bad_request', message: 'children must be an array with at least 2 entries' },
      { status: 400 },
    )
  }

  // Validate each child shape early so we don't half-insert before failing.
  const children: Array<{ label: string; body: string | null; confidence: number | null }> = []
  for (const raw of rawChildren) {
    if (!raw || typeof raw !== 'object') {
      return NextResponse.json(
        { error: 'bad_request', message: 'Each child must be an object' },
        { status: 400 },
      )
    }
    const c = raw as Record<string, unknown>
    const label = typeof c.label === 'string' ? c.label.trim() : ''
    if (!label) {
      return NextResponse.json(
        { error: 'bad_request', message: 'Every child needs a non-empty label' },
        { status: 400 },
      )
    }
    const childBody = typeof c.body === 'string' ? c.body : null
    const confidence =
      typeof c.confidence === 'number' && Number.isFinite(c.confidence) ? c.confidence : null
    children.push({ label, body: childBody, confidence })
  }

  const db = getDb()

  const [original] = await db
    .select()
    .from(graphNodes)
    .where(and(eq(graphNodes.id, nodeId), eq(graphNodes.inquiryId, id)))
    .limit(1)

  if (!original) {
    return NextResponse.json(
      { error: 'not_found', message: 'Node not found in this inquiry' },
      { status: 404 },
    )
  }
  if (original.type !== 'truth') {
    return NextResponse.json(
      { error: 'bad_request', message: 'Only truth-type nodes can be split' },
      { status: 400 },
    )
  }
  if (original.status !== 'active') {
    return NextResponse.json(
      { error: 'conflict', message: `Node is not active (status=${original.status})` },
      { status: 409 },
    )
  }

  // Insert children. We use original.confidence as the default if a child
  // didn't provide one — splitting one claim into N typically inherits the
  // parent's confidence until manually adjusted.
  const inheritedConfidence = original.confidence != null ? Number(original.confidence) : null
  const insertedChildren = []
  for (const child of children) {
    const conf = child.confidence ?? inheritedConfidence
    const [inserted] = await db
      .insert(graphNodes)
      .values({
        inquiryId: id,
        type: 'truth',
        label: child.label,
        body: child.body,
        metadata: { split_from: original.id },
        status: 'active',
        confidence: conf != null ? String(conf) : null,
        createdBy: auth.accountId,
        createdByType: 'user',
      })
      .returning()
    if (!inserted) {
      return NextResponse.json({ error: 'internal', message: 'Insert failed' }, { status: 500 })
    }
    insertedChildren.push(inserted)
  }

  // Mark original superseded. supersededByNodeId stays NULL — no single
  // successor — the metadata.split_from on each child is the reverse link.
  await db
    .update(graphNodes)
    .set({ status: 'superseded', updatedAt: new Date() })
    .where(eq(graphNodes.id, original.id))

  // Duplicate every attached edge to every child. Active edges become
  // superseded; new edges carry metadata.split_from_edge for provenance.
  const attachedEdges = await db
    .select()
    .from(graphEdges)
    .where(
      and(
        eq(graphEdges.inquiryId, id),
        or(eq(graphEdges.sourceNodeId, original.id), eq(graphEdges.targetNodeId, original.id)),
      ),
    )

  const migratedEdgeIds: string[] = []
  for (const orig of attachedEdges) {
    if (orig.status === 'superseded' || orig.status === 'removed') continue
    const existingMeta = (orig.metadata ?? {}) as Record<string, unknown>
    const newEdgeIds: string[] = []
    for (const child of insertedChildren) {
      const newSource = orig.sourceNodeId === original.id ? child.id : orig.sourceNodeId
      const newTarget = orig.targetNodeId === original.id ? child.id : orig.targetNodeId
      const [inserted] = await db
        .insert(graphEdges)
        .values({
          inquiryId: id,
          sourceNodeId: newSource,
          targetNodeId: newTarget,
          type: orig.type,
          status: 'active',
          confidence: orig.confidence,
          metadata: { ...existingMeta, split_from_edge: orig.id },
          createdBy: auth.accountId,
          createdByType: 'user',
        })
        .returning()
      if (inserted) {
        newEdgeIds.push(inserted.id)
        migratedEdgeIds.push(inserted.id)
      }
    }
    await db
      .update(graphEdges)
      .set({
        status: 'superseded',
        metadata: { ...existingMeta, split_to_edges: newEdgeIds },
        updatedAt: new Date(),
      })
      .where(eq(graphEdges.id, orig.id))
  }

  const versionRows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'truth_split',
    nodeId: original.id,
    before: {
      original: {
        id: original.id,
        label: original.label,
        body: original.body,
        confidence: original.confidence ? Number(original.confidence) : null,
      },
    },
    after: {
      childIds: insertedChildren.map((c) => c.id),
      labels: insertedChildren.map((c) => c.label),
      migratedEdgeIds,
    },
    reason,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return NextResponse.json(
    {
      original: { id: original.id, status: 'superseded' },
      children: insertedChildren.map((c) => ({
        ...c,
        confidence: c.confidence ? Number(c.confidence) : null,
        createdAt: c.createdAt?.toISOString() ?? null,
        updatedAt: c.updatedAt?.toISOString() ?? null,
      })),
      migratedEdgeIds,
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
