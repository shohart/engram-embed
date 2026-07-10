import { NextRequest, NextResponse } from 'next/server'
import { eq, and, sql } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphEdges, graphEvents } from '@/lib/db'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; edgeId: string }> },
) {
  const { id, edgeId } = await params
  const auth = await requireInquiryPermission(id, 'graph.edge.update')
  if (auth instanceof NextResponse) return auth

  const db = getDb()

  const existingRows = await db
    .select()
    .from(graphEdges)
    .where(and(eq(graphEdges.id, edgeId), eq(graphEdges.inquiryId, id)))
    .limit(1)
  const existing = existingRows[0]
  if (!existing) {
    return NextResponse.json(
      { error: 'not_found', message: 'Edge not found' },
      { status: 404 },
    )
  }

  const body = await req.json()
  const updates: Record<string, unknown> = { updatedAt: new Date() }
  const before: Record<string, unknown> = {}
  const after: Record<string, unknown> = {}

  if (body.type !== undefined) {
    before.type = existing.type
    after.type = body.type
    updates.type = body.type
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

  await db.update(graphEdges).set(updates).where(eq(graphEdges.id, edgeId))

  let action: string
  if (body.status === 'removed') action = 'edge_removed'
  else if (body.status === 'active' && existing.status === 'removed')
    action = 'edge_restored'
  else if (body.type !== undefined && body.type !== existing.type)
    action = 'edge_type_changed'
  else action = 'edge_updated'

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
    edgeId,
    before,
    after,
    reason: body.reason ?? null,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  const updatedRows = await db
    .select()
    .from(graphEdges)
    .where(eq(graphEdges.id, edgeId))
    .limit(1)
  const updated = updatedRows[0]!

  return NextResponse.json({
    ...updated,
    confidence: updated.confidence ? Number(updated.confidence) : null,
    createdAt: updated.createdAt?.toISOString() ?? null,
    updatedAt: updated.updatedAt?.toISOString() ?? null,
  })
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; edgeId: string }> },
) {
  const { id, edgeId } = await params
  const auth = await requireInquiryPermission(id, 'graph.edge.update')
  if (auth instanceof NextResponse) return auth

  const db = getDb()

  const existingRows = await db
    .select()
    .from(graphEdges)
    .where(and(eq(graphEdges.id, edgeId), eq(graphEdges.inquiryId, id)))
    .limit(1)
  const existing = existingRows[0]
  if (!existing) {
    return NextResponse.json(
      { error: 'not_found', message: 'Edge not found' },
      { status: 404 },
    )
  }

  const url = new URL(req.url)
  const reason = url.searchParams.get('reason') ?? null

  await db
    .update(graphEdges)
    .set({ status: 'removed', updatedAt: new Date() })
    .where(eq(graphEdges.id, edgeId))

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
    action: 'edge_removed',
    edgeId,
    before: { status: existing.status, type: existing.type },
    after: { status: 'removed' },
    reason,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return NextResponse.json({ removed: true, edgeId })
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'PATCH, DELETE, OPTIONS' },
  })
}
