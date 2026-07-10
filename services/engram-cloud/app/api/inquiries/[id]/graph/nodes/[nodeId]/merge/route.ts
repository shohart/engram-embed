import { NextRequest, NextResponse } from 'next/server'
import { eq, and, or, sql, inArray } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphNodes, graphEdges, graphEvents } from '@/lib/db'

// PRD §Phase 2 Scope: merge two active truth claims into one combined claim.
// Both originals are preserved (status='superseded', supersededByNodeId →
// merged) so the audit trail stays intact. Every edge attached to either
// original is duplicated onto the merged node and the original edge is
// marked status='superseded' with metadata.merged_to_edge pointing at the
// successor — same "preserve, don't delete" principle as claim correction.
//
// Confidence policy: we use the AVERAGE of the two source confidences. Max
// would feel like a free upgrade ("merge two 60% claims, get a 95% one!"),
// so the average is more conservative and easier to defend in audit. If
// the caller wants a specific value, they can PATCH the merged node after.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; nodeId: string }> },
) {
  const { id, nodeId } = await params
  const auth = await requireInquiryPermission(id, 'claims.merge')
  if (auth instanceof NextResponse) return auth

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Invalid JSON' }, { status: 400 })
  }

  const otherNodeId = typeof body.otherNodeId === 'string' ? body.otherNodeId : ''
  const label = typeof body.label === 'string' ? body.label.trim() : ''
  const mergedBody = typeof body.body === 'string' ? body.body : null
  const reason = typeof body.reason === 'string' ? body.reason : null

  if (!otherNodeId) {
    return NextResponse.json(
      { error: 'bad_request', message: 'otherNodeId is required' },
      { status: 400 },
    )
  }
  if (otherNodeId === nodeId) {
    return NextResponse.json(
      { error: 'bad_request', message: 'Cannot merge a node with itself' },
      { status: 400 },
    )
  }
  if (!label) {
    return NextResponse.json(
      { error: 'bad_request', message: 'label is required' },
      { status: 400 },
    )
  }

  const db = getDb()

  const originals = await db
    .select()
    .from(graphNodes)
    .where(and(inArray(graphNodes.id, [nodeId, otherNodeId]), eq(graphNodes.inquiryId, id)))

  if (originals.length !== 2) {
    return NextResponse.json(
      { error: 'not_found', message: 'Both nodes must exist in this inquiry' },
      { status: 404 },
    )
  }

  for (const orig of originals) {
    if (orig.type !== 'truth') {
      return NextResponse.json(
        { error: 'bad_request', message: 'Only truth-type nodes can be merged' },
        { status: 400 },
      )
    }
    if (orig.status !== 'active') {
      return NextResponse.json(
        { error: 'conflict', message: `Node ${orig.id} is not active (status=${orig.status})` },
        { status: 409 },
      )
    }
  }

  // Average the two confidences. If either is null, fall back to whichever
  // is non-null; if both are null, the merged node also has null.
  const confidences = originals
    .map((o) => (o.confidence != null ? Number(o.confidence) : null))
    .filter((v): v is number => v != null)
  const mergedConfidence =
    confidences.length === 0
      ? null
      : confidences.reduce((a, b) => a + b, 0) / confidences.length

  const [merged] = await db
    .insert(graphNodes)
    .values({
      inquiryId: id,
      type: 'truth',
      label,
      body: mergedBody,
      metadata: { merged_from: [originals[0]!.id, originals[1]!.id] },
      status: 'active',
      confidence: mergedConfidence != null ? String(mergedConfidence) : null,
      createdBy: auth.accountId,
      createdByType: 'user',
    })
    .returning()

  if (!merged) {
    return NextResponse.json({ error: 'internal', message: 'Insert failed' }, { status: 500 })
  }

  // Mark both originals as superseded by the merged node.
  await db
    .update(graphNodes)
    .set({
      status: 'superseded',
      supersededByNodeId: merged.id,
      updatedAt: new Date(),
    })
    .where(inArray(graphNodes.id, [originals[0]!.id, originals[1]!.id]))

  // Migrate every edge attached to either original onto the merged node.
  // We duplicate the edge (new row, new id) so each historical edge keeps
  // its provenance — the originals get status='superseded' with a back-
  // reference. Self-loops between the two originals collapse to a self-
  // loop on the merged node (rare but legal).
  const originalIds = [originals[0]!.id, originals[1]!.id]
  const attachedEdges = await db
    .select()
    .from(graphEdges)
    .where(
      and(
        eq(graphEdges.inquiryId, id),
        or(
          inArray(graphEdges.sourceNodeId, originalIds),
          inArray(graphEdges.targetNodeId, originalIds),
        ),
      ),
    )

  const migratedEdgeIds: string[] = []
  for (const orig of attachedEdges) {
    if (orig.status === 'superseded' || orig.status === 'removed') continue
    const newSource = originalIds.includes(orig.sourceNodeId) ? merged.id : orig.sourceNodeId
    const newTarget = originalIds.includes(orig.targetNodeId) ? merged.id : orig.targetNodeId
    const existingMeta = (orig.metadata ?? {}) as Record<string, unknown>
    const [migrated] = await db
      .insert(graphEdges)
      .values({
        inquiryId: id,
        sourceNodeId: newSource,
        targetNodeId: newTarget,
        type: orig.type,
        status: 'active',
        confidence: orig.confidence,
        metadata: { ...existingMeta, merged_from_edge: orig.id },
        createdBy: auth.accountId,
        createdByType: 'user',
      })
      .returning()
    if (migrated) migratedEdgeIds.push(migrated.id)
    await db
      .update(graphEdges)
      .set({
        status: 'superseded',
        metadata: { ...existingMeta, merged_to_edge: migrated?.id ?? null },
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
    action: 'truth_merged',
    nodeId: merged.id,
    before: {
      originals: originals.map((o) => ({
        id: o.id,
        label: o.label,
        body: o.body,
        confidence: o.confidence ? Number(o.confidence) : null,
      })),
    },
    after: {
      mergedId: merged.id,
      label,
      body: mergedBody,
      confidence: mergedConfidence,
      migratedEdgeIds,
    },
    reason,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return NextResponse.json(
    {
      merged: {
        ...merged,
        confidence: merged.confidence ? Number(merged.confidence) : null,
        createdAt: merged.createdAt?.toISOString() ?? null,
        updatedAt: merged.updatedAt?.toISOString() ?? null,
      },
      supersededIds: originalIds,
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
