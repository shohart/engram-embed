import { NextRequest, NextResponse } from 'next/server'
import { eq, and } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphLayouts } from '@/lib/db'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireInquiryPermission(id, 'graph.layout.update')
  if (auth instanceof NextResponse) return auth

  const body = await req.json()
  if (!body.nodePositions) {
    return NextResponse.json(
      { error: 'bad_request', message: 'nodePositions is required' },
      { status: 400 },
    )
  }

  const db = getDb()

  const existingRows = await db
    .select()
    .from(graphLayouts)
    .where(
      and(
        eq(graphLayouts.inquiryId, id),
        eq(graphLayouts.userId, auth.accountId),
      ),
    )
    .limit(1)

  if (existingRows.length > 0) {
    await db
      .update(graphLayouts)
      .set({
        nodePositions: body.nodePositions,
        zoom: body.zoom != null ? String(body.zoom) : undefined,
        panX: body.panX != null ? String(body.panX) : undefined,
        panY: body.panY != null ? String(body.panY) : undefined,
        updatedAt: new Date(),
      })
      .where(eq(graphLayouts.id, existingRows[0]!.id))
  } else {
    await db.insert(graphLayouts).values({
      inquiryId: id,
      userId: auth.accountId,
      nodePositions: body.nodePositions,
      zoom: body.zoom != null ? String(body.zoom) : '1',
      panX: body.panX != null ? String(body.panX) : '0',
      panY: body.panY != null ? String(body.panY) : '0',
    })
  }

  return NextResponse.json({ saved: true })
}

// Clears the current user's saved positions for this inquiry. The next page
// load re-runs the deterministic auto-layout (dagre + collision pass) so the
// canvas resets to the "well laid out" state. Per-user — does not affect
// other workspace members.
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireInquiryPermission(id, 'graph.layout.update')
  if (auth instanceof NextResponse) return auth

  const db = getDb()
  await db
    .delete(graphLayouts)
    .where(
      and(
        eq(graphLayouts.inquiryId, id),
        eq(graphLayouts.userId, auth.accountId),
      ),
    )

  return NextResponse.json({ reset: true })
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'PATCH, DELETE, OPTIONS' },
  })
}
