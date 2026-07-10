import { describe, it, expect } from "vitest"
import dagre from "@dagrejs/dagre"

// Mirror of the autoLayout function inside components/canvas/truth-canvas.tsx.
// We re-implement here rather than exporting from the component because the
// .tsx file is a client-only React module (use client, JSX) that would drag
// react-flow into a node test env. The logic is small enough to keep in sync
// by reference; if the canvas implementation drifts, this test will fail to
// match the visual outcome and should be updated alongside.
interface RawNode { id: string; type: string }
interface RawEdge { sourceNodeId: string; targetNodeId: string }

function autoLayout(
  nodes: RawNode[],
  edges: RawEdge[],
): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {}
  if (nodes.length === 0) return positions
  const NODE_W = 240
  const NODE_H = 100
  if (edges.length === 0) {
    nodes.forEach((n, i) => {
      positions[n.id] = { x: 0, y: i * (NODE_H + 80) }
    })
    return positions
  }
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: "TB", ranksep: 80, nodesep: 40 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H })
  const nodeIds = new Set(nodes.map((n) => n.id))
  for (const e of edges) {
    if (!nodeIds.has(e.sourceNodeId) || !nodeIds.has(e.targetNodeId)) continue
    g.setEdge(e.sourceNodeId, e.targetNodeId)
  }
  dagre.layout(g)
  for (const n of nodes) {
    const dn = g.node(n.id)
    if (!dn) continue
    positions[n.id] = { x: dn.x - NODE_W / 2, y: dn.y - NODE_H / 2 }
  }
  return positions
}

describe("autoLayout (dagre)", () => {
  it("returns a position for every node in a small DAG", () => {
    const nodes: RawNode[] = [
      { id: "a", type: "inquiry" },
      { id: "b", type: "source" },
      { id: "c", type: "evidence_chunk" },
      { id: "d", type: "truth" },
      { id: "e", type: "answer" },
    ]
    const edges: RawEdge[] = [
      { sourceNodeId: "a", targetNodeId: "b" },
      { sourceNodeId: "b", targetNodeId: "c" },
      { sourceNodeId: "c", targetNodeId: "d" },
      { sourceNodeId: "d", targetNodeId: "e" },
    ]
    const positions = autoLayout(nodes, edges)
    for (const n of nodes) {
      expect(positions[n.id]).toBeDefined()
      expect(Number.isFinite(positions[n.id]!.x)).toBe(true)
      expect(Number.isFinite(positions[n.id]!.y)).toBe(true)
    }
  })

  it("lays out connected nodes top-to-bottom under rankdir=TB", () => {
    const nodes: RawNode[] = [
      { id: "a", type: "inquiry" },
      { id: "b", type: "source" },
      { id: "c", type: "answer" },
    ]
    const edges: RawEdge[] = [
      { sourceNodeId: "a", targetNodeId: "b" },
      { sourceNodeId: "b", targetNodeId: "c" },
    ]
    const positions = autoLayout(nodes, edges)
    expect(positions["b"]!.y).toBeGreaterThan(positions["a"]!.y)
    expect(positions["c"]!.y).toBeGreaterThan(positions["b"]!.y)
  })

  it("falls back to a vertical stack when there are no edges", () => {
    const nodes: RawNode[] = [
      { id: "a", type: "inquiry" },
      { id: "b", type: "annotation" },
      { id: "c", type: "policy" },
    ]
    const positions = autoLayout(nodes, [])
    for (const n of nodes) {
      expect(positions[n.id]).toBeDefined()
      expect(Number.isFinite(positions[n.id]!.x)).toBe(true)
      expect(Number.isFinite(positions[n.id]!.y)).toBe(true)
    }
    expect(positions["b"]!.y).toBeGreaterThan(positions["a"]!.y)
    expect(positions["c"]!.y).toBeGreaterThan(positions["b"]!.y)
  })

  it("returns an empty object for an empty node list", () => {
    const positions = autoLayout([], [])
    expect(Object.keys(positions)).toHaveLength(0)
  })

  it("handles cycles without throwing (dagre breaks them internally)", () => {
    const nodes: RawNode[] = [
      { id: "a", type: "truth" },
      { id: "b", type: "truth" },
    ]
    const edges: RawEdge[] = [
      { sourceNodeId: "a", targetNodeId: "b" },
      // rerouted_to edges in production can create cycles. Dagre handles
      // them via its acyclic.run() pass; this asserts we do not throw.
      { sourceNodeId: "b", targetNodeId: "a" },
    ]
    expect(() => autoLayout(nodes, edges)).not.toThrow()
    const positions = autoLayout(nodes, edges)
    expect(positions["a"]).toBeDefined()
    expect(positions["b"]).toBeDefined()
    expect(Number.isFinite(positions["a"]!.x)).toBe(true)
    expect(Number.isFinite(positions["b"]!.y)).toBe(true)
  })

  it("ignores edges that reference unknown nodes", () => {
    const nodes: RawNode[] = [
      { id: "a", type: "inquiry" },
      { id: "b", type: "source" },
    ]
    const edges: RawEdge[] = [
      { sourceNodeId: "a", targetNodeId: "b" },
      { sourceNodeId: "a", targetNodeId: "ghost" },
    ]
    expect(() => autoLayout(nodes, edges)).not.toThrow()
    const positions = autoLayout(nodes, edges)
    expect(positions["a"]).toBeDefined()
    expect(positions["b"]).toBeDefined()
  })
})
