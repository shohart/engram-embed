import { NextRequest, NextResponse } from 'next/server'
import { eq, and } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphEvents } from '@/lib/db'
import {
  dispatchRevert,
  findBlockingEvents,
  isRevertable,
  loadEventTarget,
  nextEventVersion,
} from '@/lib/revert-actions'

// POST .../events/:eventId/revert — undo a previous mutation.
//
// Behaviour matrix lives in lib/revert-actions.ts. This route is the thin
// HTTP wrapper: permission check, conflict detection, dispatch, audit
// event emission. We deliberately don't try to wrap the writes in a
// transaction — the underlying drizzle proxy / postgres-js setup in this
// service doesn't expose tx for the patterns we use, and the existing
// mutation routes (merge/split/reroute) already write step-by-step. The
// "preserve, don't delete" invariant means a half-applied revert leaves
// the graph in a recoverable state.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; eventId: string }> },
) {
  const { id, eventId } = await params
  const auth = await requireInquiryPermission(id, 'events.revert')
  if (auth instanceof NextResponse) return auth

  let body: Record<string, unknown> = {}
  try {
    // Body is optional (just `reason`), so an empty body is fine. We
    // try-catch instead of demanding JSON to be friendly to clients.
    body = (await req.json()) as Record<string, unknown>
  } catch {
    body = {}
  }
  const reason = typeof body.reason === 'string' ? body.reason : null

  const db = getDb()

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

  if (!isRevertable(event.action)) {
    // 422 because the request was well-formed but the resource isn't
    // semantically eligible. Different from 400 (caller error) and 409
    // (state conflict).
    return NextResponse.json(
      {
        error: 'unprocessable',
        revertable: false,
        message: `Action '${event.action}' is not revertable`,
      },
      { status: 422 },
    )
  }

  const blocking = await findBlockingEvents(id, {
    id: event.id,
    action: event.action,
    nodeId: event.nodeId,
    edgeId: event.edgeId,
    version: event.version,
    before: event.before,
    after: event.after,
  })
  if (blocking.length > 0) {
    return NextResponse.json(
      {
        error: 'conflict',
        message: 'Newer mutation present; cannot revert without first reverting subsequent events',
        blockingEventIds: blocking.map((b) => b.id),
        blockingEvents: blocking,
      },
      { status: 409 },
    )
  }

  // Snapshot the current target state BEFORE we mutate so the new
  // version_reverted event records what the graph looked like at the
  // moment of the revert. After dispatch, snapshot again for `after`.
  const beforeRevert = await loadEventTarget(event)
  let restoredSummary: Record<string, unknown> = {}
  try {
    restoredSummary = await dispatchRevert({ inquiryId: id }, {
      id: event.id,
      action: event.action,
      nodeId: event.nodeId,
      edgeId: event.edgeId,
      before: event.before,
      after: event.after,
    })
  } catch (err) {
    return NextResponse.json(
      {
        error: 'internal',
        message: err instanceof Error ? err.message : 'Revert handler failed',
      },
      { status: 500 },
    )
  }
  const afterRevert = await loadEventTarget(event)

  // Emit the version_reverted event. The original event row is
  // intentionally preserved; the audit trail shows BOTH the forward
  // mutation AND the reversal.
  const version = await nextEventVersion(id)
  const [inserted] = await db
    .insert(graphEvents)
    .values({
      inquiryId: id,
      actorId: auth.accountId,
      actorType: 'user',
      action: 'version_reverted',
      nodeId: event.nodeId,
      edgeId: event.edgeId,
      before: {
        target: beforeRevert
          ? { kind: beforeRevert.kind, id: beforeRevert.id, state: serializeForJson(beforeRevert.row) }
          : null,
        reverted_event: {
          id: event.id,
          action: event.action,
          version: event.version,
        },
      },
      after: {
        target: afterRevert
          ? { kind: afterRevert.kind, id: afterRevert.id, state: serializeForJson(afterRevert.row) }
          : null,
        restored: restoredSummary,
      },
      reason,
      version,
    })
    .returning()

  return NextResponse.json(
    {
      ok: true,
      revertedEventId: event.id,
      newEvent: inserted
        ? {
            id: inserted.id,
            action: inserted.action,
            version: inserted.version,
            createdAt: inserted.createdAt?.toISOString() ?? null,
          }
        : null,
      restored: restoredSummary,
    },
    { status: 200 },
  )
}

function serializeForJson(row: Record<string, unknown>): Record<string, unknown> {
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
    headers: { Allow: 'POST, OPTIONS' },
  })
}
