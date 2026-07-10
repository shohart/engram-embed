import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, inquiries } from '@/lib/db'

const ALLOWED_STATUSES = ['archived', 'completed', 'failed', 'partial', 'needs_review', 'corrected'] as const

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireInquiryPermission(id, 'review.queue.manage')
  if (auth instanceof NextResponse) return auth

  const reqBody = await req.json().catch(() => null)
  if (!reqBody) {
    const r = NextResponse.json({ ok: false }, { status: 400 })
    return r
  }

  const rawStatus = (reqBody as Record<string, unknown>).status
  const nextStatus = typeof rawStatus === 'string' ? rawStatus : ''
  const ok = ALLOWED_STATUSES.includes(nextStatus as (typeof ALLOWED_STATUSES)[number])
  if (!ok) {
    const r = NextResponse.json({ ok: false, allowed: ALLOWED_STATUSES }, { status: 400 })
    return r
  }

  const db = getDb()
  const [updated] = await db
    .update(inquiries)
    .set({ status: nextStatus, updatedAt: new Date() })
    .where(eq(inquiries.id, id))
    .returning()

  if (!updated) {
    const r = NextResponse.json({ ok: false }, { status: 404 })
    return r
  }

  return NextResponse.json({
    id: updated.id,
    status: updated.status,
    updatedAt: updated.updatedAt ? updated.updatedAt.toISOString() : null,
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
