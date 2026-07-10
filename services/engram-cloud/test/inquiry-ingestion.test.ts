import { describe, it, expect } from "vitest"
import { extractStub } from "@/lib/ingestion/extract"

/**
 * Phase 1 ingestion pipeline tests.
 *
 * Two layers:
 *   1. extractStub() — pure, deterministic. Always runs.
 *   2. runIngestionPipeline() — touches Postgres. Runs only when
 *      DATABASE_URL is set so CI without a database does not flake.
 *
 * The DB block creates a fresh inquiry row (no fixtures required), runs the
 * pipeline directly (bypassing the HTTP route), and asserts node + edge
 * counts/types/edges + answer_node_id all match the contract from the
 * Phase 1 acceptance criteria.
 */

describe("extractStub", () => {
  it("produces one source, one evidence, one claim, one answer", () => {
    const result = extractStub({
      text: "What database are we using for the eval pipeline?",
      workspaceId: "00000000-0000-0000-0000-000000000000",
      channel: "api",
    })

    expect(result.mode).toBe("stub")
    expect(result.sources).toHaveLength(1)
    expect(result.evidence).toHaveLength(1)
    expect(result.claims).toHaveLength(1)
    expect(result.answer.body.length).toBeGreaterThan(0)
  })

  it("links evidence -> source via sourceIndex", () => {
    const result = extractStub({
      text: "Q",
      workspaceId: "ws",
      channel: "api",
    })
    expect(result.evidence[0]?.sourceIndex).toBe(0)
    expect(result.claims[0]?.evidenceIndices).toEqual([0])
    expect(result.answer.claimIndices).toEqual([0])
  })

  it("marks stub output with metadata.stub=true so downstream can tell", () => {
    const result = extractStub({
      text: "Q",
      workspaceId: "ws",
      channel: "api",
    })
    expect(result.sources[0]?.metadata?.stub).toBe(true)
    expect(result.evidence[0]?.metadata?.stub).toBe(true)
    expect(result.claims[0]?.metadata?.stub).toBe(true)
    expect(result.answer.metadata?.stub).toBe(true)
  })

  it("truncates very long inquiry text in labels but keeps body intact", () => {
    const long = "x".repeat(500)
    const result = extractStub({ text: long, workspaceId: "ws", channel: "api" })
    expect(result.evidence[0]?.label.length).toBeLessThanOrEqual(200)
    expect(result.evidence[0]?.body).toBe(long)
  })
})

// ── DB integration ──────────────────────────────────────────────────────────
// Only runs when DATABASE_URL is set. Pattern matches the rest of the repo
// where pure-source tests are the default and DB tests are opt-in.

const hasDb = Boolean(process.env.DATABASE_URL)
const describeDb = hasDb ? describe : describe.skip

describeDb("runIngestionPipeline (DB integration)", () => {
  it("populates source + evidence + claim + answer nodes with edges and events", async () => {
    const { runIngestionPipeline } = await import("@/lib/ingestion/pipeline")
    const { getDb, inquiries, graphNodes, graphEdges, graphEvents, workspaces } =
      await import("@/lib/db")
    const { eq, and } = await import("drizzle-orm")

    const db = getDb()

    // Pick any existing workspace so we satisfy the FK without seeding new
    // tenancy data. (The Phase 1 test exercises pipeline correctness, not
    // workspace creation.)
    const [ws] = await db.select().from(workspaces).limit(1)
    if (!ws) {
      throw new Error(
        "No workspace exists in DB — seed one before running the ingestion DB test",
      )
    }

    const text = `Phase 1 ingestion test ${Date.now()}`

    const [inquiry] = await db
      .insert(inquiries)
      .values({
        workspaceId: ws.id,
        text,
        channel: "api",
        actorId: null,
        serviceAccountLabel: "test",
        status: "completed",
      })
      .returning()
    if (!inquiry) throw new Error("inquiry insert failed")

    const [inquiryNode] = await db
      .insert(graphNodes)
      .values({
        inquiryId: inquiry.id,
        type: "inquiry",
        label: text,
        body: null,
        metadata: { channel: "api" },
        status: "active",
        createdBy: "test",
        createdByType: "service_account",
      })
      .returning()
    if (!inquiryNode) throw new Error("inquiry node insert failed")

    await db.insert(graphEvents).values({
      inquiryId: inquiry.id,
      actorId: "test",
      actorType: "service_account",
      action: "node_created",
      nodeId: inquiryNode.id,
      after: { type: "inquiry", label: text },
      reason: "Test setup",
      version: 1,
    })

    const result = await runIngestionPipeline({
      inquiryId: inquiry.id,
      inquiryNodeId: inquiryNode.id,
      text,
      workspaceId: ws.id,
      channel: "api",
      sourceApp: null,
      actorId: "test",
      actorType: "service_account",
    })

    expect(result.mode).toBe("stub")
    expect(result.sourceNodeIds.length).toBeGreaterThanOrEqual(1)
    expect(result.evidenceNodeIds.length).toBeGreaterThanOrEqual(1)
    expect(result.claimNodeIds.length).toBeGreaterThanOrEqual(1)
    expect(result.answerNodeId).toBeTruthy()
    expect(result.edgeCount).toBeGreaterThanOrEqual(3) // excerpt_of + supports + contributes_to

    // Node-type counts
    const nodes = await db
      .select()
      .from(graphNodes)
      .where(eq(graphNodes.inquiryId, inquiry.id))
    const byType: Record<string, number> = {}
    for (const n of nodes) byType[n.type] = (byType[n.type] ?? 0) + 1
    expect(byType.inquiry).toBe(1)
    expect(byType.source).toBeGreaterThanOrEqual(1)
    expect(byType.evidence_chunk).toBeGreaterThanOrEqual(1)
    expect(byType.truth).toBeGreaterThanOrEqual(1)
    expect(byType.answer).toBe(1)

    // Edge-type presence
    const edges = await db
      .select()
      .from(graphEdges)
      .where(eq(graphEdges.inquiryId, inquiry.id))
    const edgeTypes = new Set(edges.map((e) => e.type))
    expect(edgeTypes.has("excerpt_of")).toBe(true)
    expect(edgeTypes.has("supports")).toBe(true)
    expect(edgeTypes.has("contributes_to")).toBe(true)

    // inquiries.answer_node_id set
    const [refreshed] = await db
      .select()
      .from(inquiries)
      .where(eq(inquiries.id, inquiry.id))
      .limit(1)
    expect(refreshed?.answerNodeId).toBe(result.answerNodeId)

    // Events: every node and every edge has its own event row.
    const events = await db
      .select()
      .from(graphEvents)
      .where(eq(graphEvents.inquiryId, inquiry.id))
    const nodeEvents = events.filter((e) => e.action === "node_created")
    const edgeEvents = events.filter((e) => e.action === "edge_created")
    expect(nodeEvents.length).toBe(nodes.length)
    expect(edgeEvents.length).toBe(edges.length)

    // Versions are monotonically increasing.
    const versions = events.map((e) => e.version).sort((a, b) => a - b)
    for (let i = 1; i < versions.length; i++) {
      expect(versions[i]).toBeGreaterThan(versions[i - 1]!)
    }

    // Cleanup: delete events, edges, nodes (FK order matters), then inquiry.
    await db.update(inquiries).set({ answerNodeId: null }).where(eq(inquiries.id, inquiry.id))
    await db.delete(graphEvents).where(eq(graphEvents.inquiryId, inquiry.id))
    await db.delete(graphEdges).where(eq(graphEdges.inquiryId, inquiry.id))
    await db.delete(graphNodes).where(eq(graphNodes.inquiryId, inquiry.id))
    await db.delete(inquiries).where(eq(inquiries.id, inquiry.id))
  }, 30_000)

  it("is idempotent-friendly: re-running on the same inquiry text creates a fresh subgraph without crashing", async () => {
    const { runIngestionPipeline } = await import("@/lib/ingestion/pipeline")
    const { getDb, inquiries, graphNodes, graphEdges, graphEvents, workspaces } =
      await import("@/lib/db")
    const { eq } = await import("drizzle-orm")

    const db = getDb()
    const [ws] = await db.select().from(workspaces).limit(1)
    if (!ws) throw new Error("No workspace exists in DB")

    const text = `Idempotence test ${Date.now()}`
    const createdInquiryIds: string[] = []

    for (let pass = 0; pass < 2; pass++) {
      const [inquiry] = await db
        .insert(inquiries)
        .values({
          workspaceId: ws.id,
          text,
          channel: "api",
          serviceAccountLabel: "test",
          status: "completed",
        })
        .returning()
      if (!inquiry) throw new Error("insert failed")
      createdInquiryIds.push(inquiry.id)

      const [inquiryNode] = await db
        .insert(graphNodes)
        .values({
          inquiryId: inquiry.id,
          type: "inquiry",
          label: text,
          status: "active",
          createdBy: "test",
          createdByType: "service_account",
        })
        .returning()
      if (!inquiryNode) throw new Error("node insert failed")

      await db.insert(graphEvents).values({
        inquiryId: inquiry.id,
        actorId: "test",
        actorType: "service_account",
        action: "node_created",
        nodeId: inquiryNode.id,
        version: 1,
      })

      const result = await runIngestionPipeline({
        inquiryId: inquiry.id,
        inquiryNodeId: inquiryNode.id,
        text,
        workspaceId: ws.id,
        channel: "api",
        sourceApp: null,
        actorId: "test",
        actorType: "service_account",
      })
      expect(result.answerNodeId).toBeTruthy()
    }

    // Cleanup all inquiries we made.
    for (const id of createdInquiryIds) {
      await db.update(inquiries).set({ answerNodeId: null }).where(eq(inquiries.id, id))
      await db.delete(graphEvents).where(eq(graphEvents.inquiryId, id))
      await db.delete(graphEdges).where(eq(graphEdges.inquiryId, id))
      await db.delete(graphNodes).where(eq(graphNodes.inquiryId, id))
      await db.delete(inquiries).where(eq(inquiries.id, id))
    }
  }, 30_000)
})
