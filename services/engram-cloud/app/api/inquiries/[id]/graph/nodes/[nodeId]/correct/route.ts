import { NextRequest, NextResponse } from 'next/server'
import { eq, and, sql } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphNodes, graphEvents } from '@/lib/db'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; nodeId: string }> },
) {
  const { id, nodeId } = await params
  const auth = await requireInquiryPermission(id, 'claims.correct')
  if (auth instanceof NextResponse) return auth

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Invalid JSON' }, { status: 400 })
  }

  const label = typeof body.label === 'string' ? body.label.trim() : ''
  if (!label) {
    return NextResponse.json(
      { error: 'bad_request', message: 'label is required' },
      { status: 400 },
    )
  }
  const correctedBody = typeof body.body === 'string' ? body.body : null
  const reason = typeof body.reason === 'string' ? body.reason : null

  const db = getDb()

  // Verify the original node belongs to this inquiry.
  const [original] = await db
    .select()
    .from(graphNodes)
    .where(and(eq(graphNodes.id, nodeId), eq(graphNodes.inquiryId, id)))
    .limit(1)

  if (!original) {
    return NextResponse.json(
      { error: 'not_found', message: 'Original node not found in this inquiry' },
      { status: 404 },
    )
  }
  if (original.status === 'superseded') {
    return NextResponse.json(
      { error: 'conflict', message: 'Original is already superseded; correct the active version instead.' },
      { status: 409 },
    )
  }

  // Create the corrected node. Same type as the original, with a pointer
  // back to it. Status starts as 'active' so it shows up in the working
  // graph immediately.
  const [corrected] = await db
    .insert(graphNodes)
    .values({
      inquiryId: id,
      type: original.type,
      label,
      body: correctedBody,
      metadata: (original.metadata ?? {}) as Record<string, unknown>,
      status: 'active',
      confidence: original.confidence,
      correctedFromNodeId: original.id,
      createdBy: auth.accountId,
      createdByType: 'user',
    })
    .returning()

  if (!corrected) {
    return NextResponse.json({ error: 'internal', message: 'Insert failed' }, { status: 500 })
  }

  // Mark the original as superseded and point it at the corrected node.
  await db
    .update(graphNodes)
    .set({
      status: 'superseded',
      supersededByNodeId: corrected.id,
      updatedAt: new Date(),
    })
    .where(eq(graphNodes.id, original.id))

  const versionRows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'claim_corrected',
    nodeId: corrected.id,
    before: { id: original.id, label: original.label, body: original.body, status: original.status },
    after: { id: corrected.id, label, body: correctedBody, correctedFromNodeId: original.id },
    reason,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return NextResponse.json(
    {
      original: {
        id: original.id,
        status: 'superseded',
        supersededByNodeId: corrected.id,
      },
      corrected: {
        ...corrected,
        confidence: corrected.confidence ? Number(corrected.confidence) : null,
        createdAt: corrected.createdAt?.toISOString() ?? null,
        updatedAt: corrected.updatedAt?.toISOString() ?? null,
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
