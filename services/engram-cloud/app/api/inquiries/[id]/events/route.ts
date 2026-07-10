import { NextRequest, NextResponse } from 'next/server'
import { eq, desc, sql } from 'drizzle-orm'
import { requireInquiryOwner } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphEvents, accounts } from '@/lib/db'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireInquiryOwner(id)
  if (auth instanceof NextResponse) return auth

  const db = getDb()
  const url = new URL(req.url)
  const limit = Math.min(Number(url.searchParams.get('limit') ?? '100'), 500)

  const events = await db
    .select({
      id: graphEvents.id,
      inquiryId: graphEvents.inquiryId,
      actorId: graphEvents.actorId,
      actorType: graphEvents.actorType,
      action: graphEvents.action,
      nodeId: graphEvents.nodeId,
      edgeId: graphEvents.edgeId,
      before: graphEvents.before,
      after: graphEvents.after,
      reason: graphEvents.reason,
      version: graphEvents.version,
      createdAt: graphEvents.createdAt,
      actorEmail: accounts.email,
    })
    .from(graphEvents)
    .leftJoin(
      accounts,
      sql`${graphEvents.actorType} = 'user' AND ${graphEvents.actorId}::text = ${accounts.id}::text`,
    )
    .where(eq(graphEvents.inquiryId, id))
    .orderBy(desc(graphEvents.createdAt))
    .limit(limit)

  return NextResponse.json(
    events.map((e) => ({
      ...e,
      createdAt: e.createdAt?.toISOString() ?? null,
    })),
  )
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'GET, OPTIONS' },
  })
}
