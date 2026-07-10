import { NextRequest, NextResponse } from 'next/server'
import { requireUserJson } from '@/lib/auth/user'
import { acceptInvite } from '@/lib/invites'

export const runtime = 'nodejs'

/**
 * POST /api/invites/[token]/accept
 *
 * Accepts a workspace invite for the currently logged-in user. Idempotent —
 * a second call by the same user returns 200 with `reused: true` and the
 * existing role. The invite's accepted_at is stamped on the first call.
 *
 * Note on email matching: we intentionally do NOT require the session
 * email to match the invite's email. The original invite-by-email channel
 * is the trust signal; once the recipient has the token they may forward
 * it deliberately (e.g. invited a personal address but accepting from a
 * work account). The token itself is the capability.
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params
  const user = await requireUserJson()
  if ('__unauthorized' in user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const result = await acceptInvite(token, user.accountId)
  if (!result.ok) {
    const status =
      result.reason === 'not_found'
        ? 404
        : result.reason === 'expired' || result.reason === 'revoked'
        ? 410
        : 409
    return NextResponse.json(
      { error: 'invite_unredeemable', reason: result.reason },
      { status },
    )
  }

  return NextResponse.json({
    ok: true,
    workspaceId: result.workspaceId,
    role: result.role,
    reused: result.reused,
  })
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'POST, OPTIONS' },
  })
}
