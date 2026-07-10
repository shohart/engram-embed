import { NextRequest, NextResponse } from "next/server"
import { requireApiKey } from "@/lib/auth/require-api-key"
import { getDb, inquiries, graphNodes, graphEvents } from "@/lib/db"
import { runIngestionPipeline } from "@/lib/ingestion/pipeline"

const VALID_CHANNELS = [
  "api",
  "mcp",
  "sdk",
  "dashboard",
  "webhook",
  "connector",
] as const
type Channel = (typeof VALID_CHANNELS)[number]

const VALID_STATUSES = [
  "completed",
  "failed",
  "partial",
  "needs_review",
  "corrected",
] as const

export async function POST(req: NextRequest) {
  const auth = await requireApiKey(req)
  if (auth instanceof NextResponse) return auth

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(
      { error: "bad_request", message: "Invalid JSON" },
      { status: 400 },
    )
  }

  const text = typeof body.text === "string" ? body.text.trim() : ""
  if (!text) {
    return NextResponse.json(
      { error: "bad_request", message: "text is required" },
      { status: 400 },
    )
  }

  const channel = body.channel as Channel
  if (!VALID_CHANNELS.includes(channel)) {
    return NextResponse.json(
      {
        error: "bad_request",
        message: `channel must be one of: ${VALID_CHANNELS.join(", ")}`,
      },
      { status: 400 },
    )
  }

  const status = (body.status as string) ?? "completed"
  if (!VALID_STATUSES.includes(status as (typeof VALID_STATUSES)[number])) {
    return NextResponse.json(
      {
        error: "bad_request",
        message: `status must be one of: ${VALID_STATUSES.join(", ")}`,
      },
      { status: 400 },
    )
  }

  const sourceApp = typeof body.sourceApp === "string" ? body.sourceApp : null
  const serviceAccountLabel =
    typeof body.serviceAccountLabel === "string"
      ? body.serviceAccountLabel
      : auth.keyName
  const confidence =
    typeof body.confidence === "number" &&
    body.confidence >= 0 &&
    body.confidence <= 1
      ? String(body.confidence)
      : null

  const db = getDb()

  const [inquiry] = await db
    .insert(inquiries)
    .values({
      workspaceId: auth.workspaceId,
      text,
      channel,
      sourceApp,
      actorId: auth.accountId,
      serviceAccountLabel,
      status,
      confidence,
    })
    .returning()

  if (!inquiry) {
    return NextResponse.json(
      { error: "internal", message: "Insert failed" },
      { status: 500 },
    )
  }

  const [inquiryNode] = await db
    .insert(graphNodes)
    .values({
      inquiryId: inquiry.id,
      type: "inquiry",
      label: text,
      body: null,
      metadata: { channel, sourceApp },
      status: "active",
      createdBy: auth.accountId,
      createdByType: "service_account",
    })
    .returning()

  if (inquiryNode) {
    await db.insert(graphEvents).values({
      inquiryId: inquiry.id,
      actorId: auth.accountId,
      actorType: "service_account",
      action: "node_created",
      nodeId: inquiryNode.id,
      after: { type: "inquiry", label: text, channel },
      reason: `Inquiry created via ${channel}${sourceApp ? ` (${sourceApp})` : ""}`,
      version: 1,
    })
  }

  // Phase 1: run the real ingestion pipeline. If the pipeline fails for any
  // reason, the inquiry + inquiry node still exist (so the caller has an id
  // to refer to) and the failure is observable via the absence of an answer
  // node + a logged error.
  let pipelineError: string | null = null
  let answerNodeId: string | null = null
  let pipelineMode: string | null = null
  if (inquiryNode) {
    try {
      const result = await runIngestionPipeline({
        inquiryId: inquiry.id,
        inquiryNodeId: inquiryNode.id,
        text,
        workspaceId: auth.workspaceId,
        channel,
        sourceApp,
        actorId: auth.accountId,
        actorType: "service_account",
      })
      answerNodeId = result.answerNodeId
      pipelineMode = result.mode
    } catch (err) {
      pipelineError = err instanceof Error ? err.message : String(err)
      console.error("[inquiries] ingestion pipeline failed", {
        inquiryId: inquiry.id,
        error: pipelineError,
      })
    }
  }

  return NextResponse.json(
    {
      id: inquiry.id,
      workspaceId: inquiry.workspaceId,
      text: inquiry.text,
      channel: inquiry.channel,
      sourceApp: inquiry.sourceApp,
      serviceAccountLabel: inquiry.serviceAccountLabel,
      status: inquiry.status,
      confidence: inquiry.confidence ? Number(inquiry.confidence) : null,
      inquiryNodeId: inquiryNode?.id ?? null,
      answerNodeId,
      pipelineMode,
      pipelineError,
      createdAt: inquiry.createdAt?.toISOString() ?? null,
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

// Method discovery (H7): explicit 405 for GET so the response carries an
// Allow header. Next.js's default 405 handler omits it.
export async function GET() {
  return new Response(null, {
    status: 405,
    headers: { Allow: 'POST, OPTIONS' },
  })
}
