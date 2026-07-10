import { NextRequest, NextResponse } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphNodes, graphEvents } from '@/lib/db'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireInquiryPermission(id, 'graph.edge.update')
  if (auth instanceof NextResponse) return auth

  const body = await req.json()
  if (!body.type || !body.label) {
    return NextResponse.json(
      { error: 'bad_request', message: 'type and label are required' },
      { status: 400 },
    )
  }

  const db = getDb()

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
    .select({
      max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)`,
    })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'node_created',
    nodeId: node.id,
    after: { type: body.type, label: body.label, status: body.status ?? 'active' },
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return NextResponse.json(
    {
      ...node,
      confidence: node.confidence ? Number(node.confidence) : null,
      createdAt: node.createdAt?.toISOString() ?? null,
      updatedAt: node.updatedAt?.toISOString() ?? null,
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
