import { NextRequest, NextResponse } from 'next/server'
import { eq, and, sql, inArray } from 'drizzle-orm'
import { requireInquiryPermission } from '@/lib/auth/require-inquiry-owner'
import { getDb, graphNodes, graphEvents, inquiries } from '@/lib/db'
import { regenerateAnswer } from '@/lib/llm/regenerate-answer'

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireInquiryPermission(id, 'answers.regenerate')
  if (auth instanceof NextResponse) return auth

  const db = getDb()

  const [answer] = await db
    .select()
    .from(graphNodes)
    .where(and(eq(graphNodes.inquiryId, id), eq(graphNodes.type, 'answer')))
    .limit(1)

  if (!answer) {
    return NextResponse.json(
      { error: 'not_found', message: 'No answer node for this inquiry' },
      { status: 404 },
    )
  }

  // Inquiry node carries the question text; fall back to the inquiries row.
  const [inquiryNode] = await db
    .select()
    .from(graphNodes)
    .where(and(eq(graphNodes.inquiryId, id), eq(graphNodes.type, 'inquiry')))
    .limit(1)

  let questionLabel = inquiryNode?.label ?? ''
  let questionBody = inquiryNode?.body ?? null
  if (!questionLabel) {
    const [inquiryRow] = await db
      .select()
      .from(inquiries)
      .where(eq(inquiries.id, id))
      .limit(1)
    questionLabel = inquiryRow?.text ?? ''
  }

  // Active + disputed claims; superseded ones are excluded by the regenerator.
  const claims = await db
    .select()
    .from(graphNodes)
    .where(
      and(
        eq(graphNodes.inquiryId, id),
        eq(graphNodes.type, 'truth'),
        inArray(graphNodes.status, ['active', 'disputed']),
      ),
    )

  const evidence = await db
    .select()
    .from(graphNodes)
    .where(
      and(
        eq(graphNodes.inquiryId, id),
        eq(graphNodes.type, 'evidence_chunk'),
        eq(graphNodes.status, 'active'),
      ),
    )

  const result = await regenerateAnswer({
    inquiry: { label: questionLabel, body: questionBody },
    claims,
    evidence,
  })

  const previousBody = answer.body
  const now = new Date()

  await db
    .update(graphNodes)
    .set({ body: result.body, updatedAt: now })
    .where(eq(graphNodes.id, answer.id))

  const versionRows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, id))

  await db.insert(graphEvents).values({
    inquiryId: id,
    actorId: auth.accountId,
    actorType: 'user',
    action: 'answer_regenerated',
    nodeId: answer.id,
    before: { body: previousBody },
    after: { body: result.body, mode: result.mode, error: result.error ?? null },
    reason: `Regenerated via ${result.mode}`,
    version: (versionRows[0]?.max ?? 0) + 1,
  })

  return NextResponse.json({
    ok: true,
    regeneratedAt: now.toISOString(),
    mode: result.mode,
    error: result.error ?? null,
    answer: {
      id: answer.id,
      body: result.body,
    },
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
