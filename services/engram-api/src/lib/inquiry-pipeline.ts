import { sql } from 'drizzle-orm'
import { db, inquiries, graphNodes, graphEdges, graphEvents } from '../db.js'
import { getEngram } from './engram.js'
import type { InquiryChannel } from '@cartisien/engram-shared'

interface PipelineInput {
  workspaceId: string
  text: string
  channel: InquiryChannel
  sourceApp?: string
  actorId?: string
  sessionId?: string
}

interface PipelineResult {
  inquiryId: string
  nodeCount: number
  edgeCount: number
}

export async function runInquiryPipeline(input: PipelineInput): Promise<PipelineResult> {
  const { workspaceId, text, channel, sourceApp, actorId } = input
  const sessionId = input.sessionId ?? `inquiry-${Date.now()}`

  const engram = await getEngram(workspaceId)
  const evidence = await engram.recall(sessionId, text, { limit: 20, threshold: 0.3 })

  // Create the inquiry record
  const insertedInquiries = await db
    .insert(inquiries)
    .values({
      workspaceId,
      text,
      channel,
      sourceApp: sourceApp ?? null,
      actorId: actorId ?? null,
      status: evidence.length > 0 ? 'completed' : 'partial',
      confidence: evidence.length > 0 ? '0.8' : '0.2',
    })
    .returning()
  const inquiry = insertedInquiries[0]!
  const inquiryId = inquiry.id
  const createdNodes: Array<{ id: string; type: string }> = []
  const createdEdges: string[] = []

  // Create the inquiry node
  const insertedInquiryNodes = await db
    .insert(graphNodes)
    .values({
      inquiryId,
      type: 'inquiry',
      label: text.length > 120 ? text.slice(0, 117) + '...' : text,
      body: text,
      status: 'active',
      createdBy: actorId ?? 'system',
      createdByType: actorId ? 'user' : 'system',
    })
    .returning()
  const inquiryNode = insertedInquiryNodes[0]!
  createdNodes.push({ id: inquiryNode.id, type: 'inquiry' })

  // Create evidence chunk nodes and edges
  for (const item of evidence) {
    const content = typeof item === 'string' ? item : (item as any).content ?? String(item)
    const memoryId = (item as any).id ?? null
    const score = (item as any).score ?? null

    const insertedEvidence = await db
      .insert(graphNodes)
      .values({
        inquiryId,
        type: 'evidence_chunk',
        label: content.length > 100 ? content.slice(0, 97) + '...' : content,
        body: content,
        metadata: { memoryId, retrievalScore: score, sessionId: (item as any).sessionId ?? sessionId },
        status: 'active',
        confidence: score != null ? String(score) : null,
        createdBy: 'system',
        createdByType: 'system',
      })
      .returning()
    const evidenceNode = insertedEvidence[0]!
    createdNodes.push({ id: evidenceNode.id, type: 'evidence_chunk' })

    const insertedEdge = await db
      .insert(graphEdges)
      .values({
        inquiryId,
        sourceNodeId: inquiryNode.id,
        targetNodeId: evidenceNode.id,
        type: 'retrieved_from',
        status: 'active',
        confidence: score != null ? String(score) : null,
        createdBy: 'system',
        createdByType: 'system',
      })
      .returning()
    createdEdges.push(insertedEdge[0]!.id)
  }

  // Create truth nodes (MVP: 1:1 from evidence)
  const truthNodeIds: string[] = []
  for (const node of createdNodes.filter(n => n.type === 'evidence_chunk')) {
    const evidenceRows = await db
      .select()
      .from(graphNodes)
      .where(sql`${graphNodes.id} = ${node.id}`)
      .limit(1)
    const ev = evidenceRows[0]
    if (!ev) continue

    const insertedTruth = await db
      .insert(graphNodes)
      .values({
        inquiryId,
        type: 'truth',
        label: ev.label,
        body: ev.body,
        status: 'active',
        confidence: ev.confidence,
        createdBy: 'system',
        createdByType: 'system',
      })
      .returning()
    const truthNode = insertedTruth[0]!
    createdNodes.push({ id: truthNode.id, type: 'truth' })
    truthNodeIds.push(truthNode.id)

    const insertedDerivedEdge = await db
      .insert(graphEdges)
      .values({
        inquiryId,
        sourceNodeId: node.id,
        targetNodeId: truthNode.id,
        type: 'derived_from',
        status: 'active',
        createdBy: 'system',
        createdByType: 'system',
      })
      .returning()
    createdEdges.push(insertedDerivedEdge[0]!.id)
  }

  // Create answer node
  const answerText = evidence.length > 0
    ? `Based on ${evidence.length} retrieved evidence item${evidence.length !== 1 ? 's' : ''} from workspace memory.`
    : 'No relevant evidence found in workspace memory.'

  const insertedAnswer = await db
    .insert(graphNodes)
    .values({
      inquiryId,
      type: 'answer',
      label: answerText.length > 100 ? answerText.slice(0, 97) + '...' : answerText,
      body: answerText,
      metadata: { evidenceCount: evidence.length },
      status: 'active',
      confidence: evidence.length > 0 ? '0.8' : '0.2',
      createdBy: 'system',
      createdByType: 'system',
    })
    .returning()
  const answerNode = insertedAnswer[0]!
  createdNodes.push({ id: answerNode.id, type: 'answer' })

  // truth -> contributes_to -> answer
  for (const truthId of truthNodeIds) {
    const insertedContrib = await db
      .insert(graphEdges)
      .values({
        inquiryId,
        sourceNodeId: truthId,
        targetNodeId: answerNode.id,
        type: 'contributes_to',
        status: 'active',
        createdBy: 'system',
        createdByType: 'system',
      })
      .returning()
    createdEdges.push(insertedContrib[0]!.id)
  }

  // Link answer back to inquiry
  await db
    .update(inquiries)
    .set({ answerNodeId: answerNode.id })
    .where(sql`${inquiries.id} = ${inquiryId}`)

  // Log creation event
  await db.insert(graphEvents).values({
    inquiryId,
    actorId: actorId ?? 'system',
    actorType: actorId ? 'user' : 'system',
    action: 'node_created',
    reason: 'Initial inquiry pipeline',
    version: 1,
    after: {
      nodeCount: createdNodes.length,
      edgeCount: createdEdges.length,
      nodeTypes: createdNodes.map(n => n.type),
    },
  })

  return { inquiryId, nodeCount: createdNodes.length, edgeCount: createdEdges.length }
}
