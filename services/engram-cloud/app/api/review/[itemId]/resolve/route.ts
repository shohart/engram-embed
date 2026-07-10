import { NextRequest, NextResponse } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphNodes, graphEdges, graphEvents } from '@/lib/db'

/**
 * POST /api/review/[itemId]/resolve
 *
 * itemId is either a graph_node id (for disputed claims) or a graph_edge id
 * (for disputed / needs_review / contradicted edges). The body carries the
 * `kind` so we don't have to probe both tables blindly; the inquiryId is
 * also passed in so the permission check runs against the correct
 * workspace without a fan-out lookup.
 *
 * Behavior:
 *   - For a disputed truth node: status → 'active', emit
 *     'node_status_changed' with reason 'Marked resolved from review queue'.
 *   - For a disputed/needs_review/contradicts edge: status → 'active',
 *     emit 'edge_type_changed' with the same reason. (We deliberately
 *     don't drop a 'contradicts' edge to 'removed' — the user reviewed
 *     it and decided to keep it; resolving means dismissing the flag.)
 *   - Stale-answer rows take a different code path (the client calls
 *     /api/inquiries/[id]/regenerate-answer directly), so they don't
 *     hit this endpoint.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ itemId: string }> },
) {
  const { itemId } = await params
  const body = (await req.json().catch(() => ({}))) as {
    inquiryId?: string
    kind?: 'node' | 'edge'
  }
  const inquiryId = body.inquiryId
  const kind = body.kind

  if (!inquiryId || (kind !== 'node' && kind !== 'edge')) {
    return NextResponse.json(
      { error: 'bad_request', message: 'inquiryId and kind required' },
      { status: 400 },
    )
  }

  const auth = await requireInquiryPermission(inquiryId, 'review.queue.manage')
  if (auth instanceof NextResponse) return auth

  const db = getDb()

  // Bump version monotonically. Same pattern the node/edge PATCH routes use.
  async function nextVersion(): Promise<number> {
    const rows = await db
      .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
      .from(graphEvents)
      .where(eq(graphEvents.inquiryId, inquiryId!))
    return (rows[0]?.max ?? 0) + 1
  }

  if (kind === 'node') {
    const [existing] = await db
      .select()
      .from(graphNodes)
      .where(eq(graphNodes.id, itemId))
      .limit(1)
    if (!existing || existing.inquiryId !== inquiryId) {
      return NextResponse.json(
        { error: 'not_found', message: 'Node not found' },
        { status: 404 },
      )
    }
    const prevStatus = existing.status
    await db
      .update(graphNodes)
      .set({ status: 'active', updatedAt: new Date() })
      .where(eq(graphNodes.id, itemId))

    await db.insert(graphEvents).values({
      inquiryId,
      actorId: auth.accountId,
      actorType: 'user',
      action: 'node_status_changed',
      nodeId: itemId,
      before: { status: prevStatus },
      after: { status: 'active' },
      reason: 'Marked resolved from review queue',
      version: await nextVersion(),
    })

    return NextResponse.json({ ok: true, kind, itemId, status: 'active' })
  }

  // edge
  const [existing] = await db
    .select()
    .from(graphEdges)
    .where(eq(graphEdges.id, itemId))
    .limit(1)
  if (!existing || existing.inquiryId !== inquiryId) {
    return NextResponse.json(
      { error: 'not_found', message: 'Edge not found' },
      { status: 404 },
    )
  }
  const prevStatus = existing.status
  await db
    .update(graphEdges)
    .set({ status: 'active', updatedAt: new Date() })
    .where(eq(graphEdges.id, itemId))

  await db.insert(graphEvents).values({
    inquiryId,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'edge_type_changed',
    edgeId: itemId,
    before: { status: prevStatus },
    after: { status: 'active' },
    reason: 'Marked resolved from review queue',
    version: await nextVersion(),
  })

  return NextResponse.json({ ok: true, kind, itemId, status: 'active' })
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'POST, OPTIONS' },
  })
}
