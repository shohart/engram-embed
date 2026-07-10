import { sql, eq } from "drizzle-orm"
import {
  getDb,
  inquiries,
  graphNodes,
  graphEdges,
  graphEvents,
} from "@/lib/db"
import { extractInquiry, type ExtractionResult } from "./extract"

export interface PipelineInput {
  inquiryId: string
  inquiryNodeId: string
  text: string
  workspaceId: string
  channel: string
  sourceApp?: string | null
  actorId: string
  actorType: "service_account" | "user" | "system"
}

export interface PipelineResult {
  inquiryId: string
  inquiryNodeId: string
  answerNodeId: string
  sourceNodeIds: string[]
  evidenceNodeIds: string[]
  claimNodeIds: string[]
  edgeCount: number
  mode: ExtractionResult["mode"]
}

function clampLabel(label: string, max = 120): string {
  const trimmed = label.trim()
  if (trimmed.length <= max) return trimmed
  return trimmed.slice(0, max - 3) + "..."
}

function numericString(n: number | null | undefined): string | null {
  if (n === null || n === undefined) return null
  if (Number.isNaN(n)) return null
  return String(n)
}

/**
 * Run the ingestion pipeline against an inquiry whose top-level inquiry node
 * already exists. The route handler creates the inquiry row + inquiry node
 * (so the request returns the inquiry id even if the pipeline later fails);
 * this function fills in everything else.
 */
export async function runIngestionPipeline(
  input: PipelineInput,
): Promise<PipelineResult> {
  const {
    inquiryId,
    inquiryNodeId,
    text,
    workspaceId,
    channel,
    sourceApp,
    actorId,
    actorType,
  } = input

  const db = getDb()

  const extraction = await extractInquiry({
    text,
    workspaceId,
    channel,
    sourceApp: sourceApp ?? null,
  })

  // Local version counter; seed from current max so re-running on an inquiry
  // that already has events does not collide. The inquiry node already wrote
  // version 1, so this starts at 2 for a fresh inquiry.
  const versionRow = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, inquiryId))
  let nextVersion = (versionRow[0]?.max ?? 0) + 1

  const eventReasonBase = `Ingestion pipeline (mode=${extraction.mode})`

  // Sources
  const sourceNodeIds: string[] = []
  for (let i = 0; i < extraction.sources.length; i++) {
    const s = extraction.sources[i]!
    const [node] = await db
      .insert(graphNodes)
      .values({
        inquiryId,
        type: "source",
        label: clampLabel(s.label),
        body: s.body ?? null,
        metadata: { ...(s.metadata ?? {}), pipelineIndex: i },
        status: "active",
        createdBy: actorId,
        createdByType: actorType,
      })
      .returning()
    if (!node) continue
    sourceNodeIds.push(node.id)

    await db.insert(graphEvents).values({
      inquiryId,
      actorId,
      actorType,
      action: "node_created",
      nodeId: node.id,
      after: { type: "source", label: node.label, pipelineIndex: i },
      reason: `${eventReasonBase}: source #${i}`,
      version: nextVersion++,
    })
  }

  // Evidence chunks (+ excerpt_of edges to source)
  const evidenceNodeIds: string[] = []
  for (let i = 0; i < extraction.evidence.length; i++) {
    const e = extraction.evidence[i]!
    const sourceId = sourceNodeIds[e.sourceIndex]
    const [node] = await db
      .insert(graphNodes)
      .values({
        inquiryId,
        type: "evidence_chunk",
        label: clampLabel(e.label),
        body: e.body ?? null,
        metadata: {
          ...(e.metadata ?? {}),
          pipelineIndex: i,
          sourceIndex: e.sourceIndex,
        },
        status: "active",
        confidence: numericString(e.confidence),
        createdBy: actorId,
        createdByType: actorType,
      })
      .returning()
    if (!node) continue
    evidenceNodeIds.push(node.id)

    await db.insert(graphEvents).values({
      inquiryId,
      actorId,
      actorType,
      action: "node_created",
      nodeId: node.id,
      after: { type: "evidence_chunk", label: node.label, pipelineIndex: i },
      reason: `${eventReasonBase}: evidence #${i}`,
      version: nextVersion++,
    })

    if (sourceId) {
      const [edge] = await db
        .insert(graphEdges)
        .values({
          inquiryId,
          sourceNodeId: node.id,
          targetNodeId: sourceId,
          type: "excerpt_of",
          status: "active",
          metadata: {
            pipelineEvidenceIndex: i,
            pipelineSourceIndex: e.sourceIndex,
          },
          createdBy: actorId,
          createdByType: actorType,
        })
        .returning()
      if (edge) {
        await db.insert(graphEvents).values({
          inquiryId,
          actorId,
          actorType,
          action: "edge_created",
          edgeId: edge.id,
          after: { type: "excerpt_of", source: node.id, target: sourceId },
          reason: `${eventReasonBase}: evidence #${i} excerpt_of source #${e.sourceIndex}`,
          version: nextVersion++,
        })
      }
    }
  }

  // Claims (truth nodes) (+ supports edges from evidence)
  const claimNodeIds: string[] = []
  for (let i = 0; i < extraction.claims.length; i++) {
    const c = extraction.claims[i]!
    const [node] = await db
      .insert(graphNodes)
      .values({
        inquiryId,
        type: "truth",
        label: clampLabel(c.label),
        body: c.body ?? null,
        metadata: {
          ...(c.metadata ?? {}),
          pipelineIndex: i,
          evidenceIndices: c.evidenceIndices,
        },
        status: "active",
        confidence: numericString(c.confidence),
        createdBy: actorId,
        createdByType: actorType,
      })
      .returning()
    if (!node) continue
    claimNodeIds.push(node.id)

    await db.insert(graphEvents).values({
      inquiryId,
      actorId,
      actorType,
      action: "node_created",
      nodeId: node.id,
      after: { type: "truth", label: node.label, pipelineIndex: i },
      reason: `${eventReasonBase}: claim #${i}`,
      version: nextVersion++,
    })

    for (const evIdx of c.evidenceIndices) {
      const evidenceId = evidenceNodeIds[evIdx]
      if (!evidenceId) continue
      const [edge] = await db
        .insert(graphEdges)
        .values({
          inquiryId,
          sourceNodeId: evidenceId,
          targetNodeId: node.id,
          type: "supports",
          status: "active",
          metadata: {
            pipelineClaimIndex: i,
            pipelineEvidenceIndex: evIdx,
          },
          createdBy: actorId,
          createdByType: actorType,
        })
        .returning()
      if (edge) {
        await db.insert(graphEvents).values({
          inquiryId,
          actorId,
          actorType,
          action: "edge_created",
          edgeId: edge.id,
          after: { type: "supports", source: evidenceId, target: node.id },
          reason: `${eventReasonBase}: evidence #${evIdx} supports claim #${i}`,
          version: nextVersion++,
        })
      }
    }
  }

  // Answer (+ contributes_to edges from claims)
  const ans = extraction.answer
  const [answerNode] = await db
    .insert(graphNodes)
    .values({
      inquiryId,
      type: "answer",
      label: clampLabel(ans.label),
      body: ans.body,
      metadata: { ...(ans.metadata ?? {}), pipelineMode: extraction.mode },
      status: "active",
      confidence: numericString(ans.confidence),
      createdBy: actorId,
      createdByType: actorType,
    })
    .returning()
  if (!answerNode) {
    throw new Error("Failed to insert answer node")
  }

  await db.insert(graphEvents).values({
    inquiryId,
    actorId,
    actorType,
    action: "node_created",
    nodeId: answerNode.id,
    after: { type: "answer", label: answerNode.label, mode: extraction.mode },
    reason: `${eventReasonBase}: answer`,
    version: nextVersion++,
  })

  let contributesEdgeCount = 0
  for (const idx of ans.claimIndices) {
    const claimId = claimNodeIds[idx]
    if (!claimId) continue
    const [edge] = await db
      .insert(graphEdges)
      .values({
        inquiryId,
        sourceNodeId: claimId,
        targetNodeId: answerNode.id,
        type: "contributes_to",
        status: "active",
        metadata: { pipelineClaimIndex: idx },
        createdBy: actorId,
        createdByType: actorType,
      })
      .returning()
    if (edge) {
      contributesEdgeCount++
      await db.insert(graphEvents).values({
        inquiryId,
        actorId,
        actorType,
        action: "edge_created",
        edgeId: edge.id,
        after: { type: "contributes_to", source: claimId, target: answerNode.id },
        reason: `${eventReasonBase}: claim #${idx} contributes_to answer`,
        version: nextVersion++,
      })
    }
  }

  // Link inquiry row -> answer node.
  await db
    .update(inquiries)
    .set({ answerNodeId: answerNode.id, updatedAt: new Date() })
    .where(eq(inquiries.id, inquiryId))

  const excerptEdgeCount = evidenceNodeIds.filter(
    (_, i) => sourceNodeIds[extraction.evidence[i]?.sourceIndex ?? -1],
  ).length
  const supportsEdgeCount = extraction.claims.reduce(
    (acc, c) => acc + c.evidenceIndices.filter((i) => evidenceNodeIds[i]).length,
    0,
  )

  return {
    inquiryId,
    inquiryNodeId,
    answerNodeId: answerNode.id,
    sourceNodeIds,
    evidenceNodeIds,
    claimNodeIds,
    edgeCount: excerptEdgeCount + supportsEdgeCount + contributesEdgeCount,
    mode: extraction.mode,
  }
}
