import { NextRequest, NextResponse } from 'next/server'
import { eq, and, sql } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphNodes, graphEdges, graphEvents } from '@/lib/db'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireInquiryPermission(id, 'graph.edge.update')
  if (auth instanceof NextResponse) return auth

  const body = await req.json()
  if (!body.sourceNodeId || !body.targetNodeId || !body.type) {
    return NextResponse.json(
      {
        error: 'bad_request',
        message: 'sourceNodeId, targetNodeId, and type are required',
      },
      { status: 400 },
    )
  }

  const db = getDb()

  const nodeCheck = await db
    .select({ id: graphNodes.id })
    .from(graphNodes)
    .where(
      and(
        eq(graphNodes.inquiryId, id),
        sql`${graphNodes.id} IN (${body.sourceNodeId}, ${body.targetNodeId})`,
      ),
    )

  if (nodeCheck.length < 2) {
    return NextResponse.json(
      {
        error: 'bad_request',
        message: 'One or both node IDs not found in this inquiry',
      },
      { status: 400 },
    )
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
    .select({
      max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)`,
    })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'edge_created',
    edgeId: edge.id,
    after: {
      sourceNodeId: body.sourceNodeId,
      targetNodeId: body.targetNodeId,
      type: body.type,
    },
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return NextResponse.json(
    {
      ...edge,
      confidence: edge.confidence ? Number(edge.confidence) : null,
      createdAt: edge.createdAt?.toISOString() ?? null,
      updatedAt: edge.updatedAt?.toISOString() ?? null,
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
