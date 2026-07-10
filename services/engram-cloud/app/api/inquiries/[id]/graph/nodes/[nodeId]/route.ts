import { NextRequest, NextResponse } from 'next/server'
import { eq, and, sql } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphNodes, graphEvents } from '@/lib/db'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; nodeId: string }> },
) {
  const { id, nodeId } = await params
  const auth = await requireInquiryPermission(id, 'graph.edge.update')
  if (auth instanceof NextResponse) return auth

  const db = getDb()

  const existingRows = await db
    .select()
    .from(graphNodes)
    .where(and(eq(graphNodes.id, nodeId), eq(graphNodes.inquiryId, id)))
    .limit(1)
  const existing = existingRows[0]
  if (!existing) {
    return NextResponse.json(
      { error: 'not_found', message: 'Node not found' },
      { status: 404 },
    )
  }

  const body = await req.json()
  const updates: Record<string, unknown> = { updatedAt: new Date() }
  const before: Record<string, unknown> = {}
  const after: Record<string, unknown> = {}

  if (body.label !== undefined) {
    before.label = existing.label
    after.label = body.label
    updates.label = body.label
  }
  if (body.body !== undefined) {
    before.body = existing.body
    after.body = body.body
    updates.body = body.body
  }
  if (body.status !== undefined) {
    before.status = existing.status
    after.status = body.status
    updates.status = body.status
  }
  if (body.confidence !== undefined) {
    before.confidence = existing.confidence ? Number(existing.confidence) : null
    after.confidence = body.confidence
    updates.confidence = String(body.confidence)
  }
  if (body.metadata !== undefined) {
    before.metadata = existing.metadata
    after.metadata = body.metadata
    updates.metadata = body.metadata
  }

  await db.update(graphNodes).set(updates).where(eq(graphNodes.id, nodeId))

  const action =
    body.status !== undefined && body.status !== existing.status
      ? 'node_status_changed'
      : 'node_updated'

  const versionRows = await db
    .select({
      max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)`,
    })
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

  const updatedRows = await db
    .select()
    .from(graphNodes)
    .where(eq(graphNodes.id, nodeId))
    .limit(1)
  const updated = updatedRows[0]!

  return NextResponse.json({
    ...updated,
    confidence: updated.confidence ? Number(updated.confidence) : null,
    createdAt: updated.createdAt?.toISOString() ?? null,
    updatedAt: updated.updatedAt?.toISOString() ?? null,
  })
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'PATCH, OPTIONS' },
  })
}
