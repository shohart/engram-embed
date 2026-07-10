import { NextRequest, NextResponse } from 'next/server'
import { eq, and } from 'drizzle-orm'
import { requireInquiryOwner } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphEvents, accounts } from '@/lib/db'
import {
  buildDiffRows,
  findBlockingEvents,
  isRevertable,
  loadEventTarget,
  NON_REVERTABLE_ACTIONS,
  planRevertImpact,
} from '@/lib/revert-actions'

// Per-event detail used by the EventDiffDrawer. We keep this gated by
// `requireInquiryOwner` (not events.revert) so any reader who can already
// see the change-history table can also inspect a specific event's diff.
// The revert action itself is admin-only and lives on the POST sibling
// route.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; eventId: string }> },
) {
  const { id, eventId } = await params
  const auth = await requireInquiryOwner(id)
  if (auth instanceof NextResponse) return auth

  const db = getDb()

  // Pull the event row plus the actor's email for display. We use a
  // separate select for the email so the path stays readable; the join
  // pattern is already used in the events list route but the single-row
  // case is simple enough to do inline.
  const [event] = await db
    .select()
    .from(graphEvents)
    .where(and(eq(graphEvents.id, eventId), eq(graphEvents.inquiryId, id)))
    .limit(1)

  if (!event) {
    return NextResponse.json(
      { error: 'not_found', message: 'Event not found in this inquiry' },
      { status: 404 },
    )
  }

  let actorEmail: string | null = null
  if (event.actorType === 'user') {
    const [acct] = await db
      .select({ email: accounts.email })
      .from(accounts)
      .where(eq(accounts.id, event.actorId))
      .limit(1)
    actorEmail = acct?.email ?? null
  }

  const target = await loadEventTarget(event)
  const diff = buildDiffRows(
    (event.before ?? null) as Record<string, unknown> | null,
    (event.after ?? null) as Record<string, unknown> | null,
  )

  const revertable = isRevertable(event.action)
  let revertImpact: {
    nodesAffected: number
    edgesAffected: number
    downstreamEvents: number
  } | null = null
  let blockingEvents: Array<{ id: string; action: string; version: number; createdAt: string | null }> = []
  if (revertable) {
    revertImpact = await planRevertImpact(id, {
      action: event.action,
      nodeId: event.nodeId,
      edgeId: event.edgeId,
      before: event.before,
      after: event.after,
      version: event.version,
    })
    blockingEvents = await findBlockingEvents(id, {
      id: event.id,
      action: event.action,
      nodeId: event.nodeId,
      edgeId: event.edgeId,
      version: event.version,
      before: event.before,
      after: event.after,
    })
  }

  // Note on non_revertable: we expose the same flag for both
  // "deliberately not revertable" (in NON_REVERTABLE_ACTIONS) and
  // "no handler exists for this action" — UI treats them identically.
  return NextResponse.json({
    event: {
      id: event.id,
      action: event.action,
      actor: {
        id: event.actorId,
        type: event.actorType,
        email: actorEmail,
      },
      version: event.version,
      createdAt: event.createdAt?.toISOString() ?? null,
      reason: event.reason,
      nodeId: event.nodeId,
      edgeId: event.edgeId,
      before: event.before,
      after: event.after,
    },
    target: target
      ? {
          kind: target.kind,
          id: target.id,
          currentState: serializeTarget(target.row),
          label: target.kind === 'node' ? target.row.label : `${target.row.type} edge`,
        }
      : null,
    diff,
    revertable,
    revertReason: revertable
      ? null
      : NON_REVERTABLE_ACTIONS.has(event.action)
        ? `Action '${event.action}' is not revertable`
        : `No revert handler for action '${event.action}'`,
    revertImpact,
    blockingEvents,
  })
}

// Date-aware JSON serializer for either a node or edge row. Anything in
// the DB row that's already a primitive passes through; Date objects get
// ISO-stringified so the client doesn't have to special-case them.
function serializeTarget(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) out[k] = v.toISOString()
    else out[k] = v
  }
  return out
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'GET, OPTIONS' },
  })
}
