import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { eq, and, isNull, desc } from 'drizzle-orm'
import { requireWorkspacePermission } from '@/lib/auth/require-workspace'
import { getDb, workspaceInvites, workspaces, accounts } from '@/lib/db'
import { sendWorkspaceInviteEmail } from '@/lib/email'

export const runtime = 'nodejs'

const ALLOWED_ROLES = new Set(['viewer', 'editor', 'admin'])
const INVITE_TTL_DAYS = 7

function appUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  return new URL(path, base).toString()
}

function generateInviteToken(): string {
  // 24 random bytes → 32-char url-safe base64. Comfortably above the
  // entropy required for a non-guessable one-shot token.
  return randomBytes(24).toString('base64url')
}

/**
 * GET /api/workspaces/[id]/invites
 *
 * Lists pending invites for a workspace. Admin-only (same gate as POST).
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireWorkspacePermission(id, 'workspace.invites.manage')
  if (auth instanceof NextResponse) return auth

  const db = getDb()
  const rows = await db
    .select()
    .from(workspaceInvites)
    .where(
      and(
        eq(workspaceInvites.workspaceId, id),
        isNull(workspaceInvites.acceptedAt),
        isNull(workspaceInvites.revokedAt),
      ),
    )
    .orderBy(desc(workspaceInvites.createdAt))

  return NextResponse.json({
    invites: rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role,
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    })),
  })
}

/**
 * POST /api/workspaces/[id]/invites  body: { email, role }
 *
 * Creates a workspace invitation. Admin-only via requireWorkspacePermission
 * with 'workspace.invites.manage'. Generates a 24-byte url-safe token,
 * 7-day expiry, sends the (mocked-in-dev) invite email, and returns the
 * accept URL so the dashboard can surface it without waiting on real email.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireWorkspacePermission(id, 'workspace.invites.manage')
  if (auth instanceof NextResponse) return auth

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(
      { error: 'bad_request', message: 'Invalid JSON' },
      { status: 400 },
    )
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const role = typeof body.role === 'string' ? body.role : ''
  if (!email || !email.includes('@')) {
    return NextResponse.json(
      { error: 'bad_request', message: 'email is required' },
      { status: 400 },
    )
  }
  if (!ALLOWED_ROLES.has(role)) {
    return NextResponse.json(
      { error: 'bad_request', message: 'role must be one of: viewer, editor, admin' },
      { status: 400 },
    )
  }

  const db = getDb()
  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, id))
    .limit(1)
  if (!workspace) {
    // requireWorkspacePermission already covers this, but defensive.
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }

  const [inviter] = await db
    .select({ email: accounts.email })
    .from(accounts)
    .where(eq(accounts.id, auth.accountId))
    .limit(1)

  const token = generateInviteToken()
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000)

  const [created] = await db
    .insert(workspaceInvites)
    .values({
      workspaceId: id,
      email,
      role,
      token,
      invitedBy: auth.accountId,
      expiresAt,
    })
    .returning()

  if (!created) {
    return NextResponse.json({ error: 'internal' }, { status: 500 })
  }

  const acceptUrl = appUrl(`/auth/accept-invite/${token}`)

  // Best-effort email send. We don't fail the request if the mock-email
  // writer trips, since the dashboard reveals the URL anyway.
  try {
    await sendWorkspaceInviteEmail({
      email,
      inviterEmail: inviter?.email ?? 'an Engram admin',
      workspaceName: workspace.name,
      role: role as 'viewer' | 'editor' | 'admin',
      acceptUrl,
      expiresAt,
    })
  } catch (err) {
    console.warn('[workspace-invite] email send failed:', err)
  }

  // The freshly-minted accept URL embeds the raw invite token. In production
  // the only legitimate recipient is the invitee (via email), so we never
  // include it in the API response. Local dev still gets it so the dashboard
  // can render the inline accept link helper while email is mocked.
  const isDev = process.env.NODE_ENV !== 'production'

  return NextResponse.json(
    {
      id: created.id,
      email: created.email,
      role: created.role,
      expiresAt: created.expiresAt.toISOString(),
      ...(isDev ? { acceptUrl } : {}),
    },
    { status: 201 },
  )
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'GET, POST, OPTIONS' },
  })
}
