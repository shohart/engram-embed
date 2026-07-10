import { describe, it, expect } from "vitest"
import {
  rectIntersects,
  padRect,
  resolveCollisions,
  pickBestHandles,
  routeManhattan,
  routeAvoidsObstacle,
  polylineToRoundedSvg,
  segmentIntersectsRect,
  polylineIntersectsRect,
  assignLane,
  assignLanes,
  laneOffsetPx,
  rectFromPosition,
  handlePoint,
  segmentOrientation,
  segmentCrossing,
  findEdgeCrossings,
  injectHopArcsSvg,
  COLLISION_PADDING,
  type Rect,
  type Position,
  type Dims,
} from "@/lib/canvas/layout"

describe("rectIntersects", () => {
  it("returns true for clearly overlapping rects", () => {
    const a: Rect = { x: 0, y: 0, w: 100, h: 100 }
    const b: Rect = { x: 50, y: 50, w: 100, h: 100 }
    expect(rectIntersects(a, b)).toBe(true)
  })

  it("returns false for disjoint rects", () => {
    const a: Rect = { x: 0, y: 0, w: 100, h: 100 }
    const b: Rect = { x: 200, y: 200, w: 100, h: 100 }
    expect(rectIntersects(a, b)).toBe(false)
  })

  it("returns false for rects that only touch on an edge", () => {
    const a: Rect = { x: 0, y: 0, w: 100, h: 100 }
    const b: Rect = { x: 100, y: 0, w: 100, h: 100 }
    expect(rectIntersects(a, b)).toBe(false)
  })

  it("returns true for rect fully contained in another", () => {
    const a: Rect = { x: 0, y: 0, w: 100, h: 100 }
    const b: Rect = { x: 25, y: 25, w: 25, h: 25 }
    expect(rectIntersects(a, b)).toBe(true)
  })
})

describe("padRect", () => {
  it("expands a rect equally on all sides", () => {
    const r: Rect = { x: 10, y: 20, w: 30, h: 40 }
    const padded = padRect(r, 5)
    expect(padded).toEqual({ x: 5, y: 15, w: 40, h: 50 })
  })

  it("does not mutate the input rect", () => {
    const r: Rect = { x: 10, y: 20, w: 30, h: 40 }
    padRect(r, 5)
    expect(r).toEqual({ x: 10, y: 20, w: 30, h: 40 })
  })

  it("supports zero padding", () => {
    const r: Rect = { x: 10, y: 20, w: 30, h: 40 }
    expect(padRect(r, 0)).toEqual(r)
  })
})

describe("segmentIntersectsRect", () => {
  const r: Rect = { x: 100, y: 100, w: 100, h: 100 }

  it("detects a horizontal segment cutting through a rect", () => {
    expect(segmentIntersectsRect(0, 150, 300, 150, r)).toBe(true)
  })

  it("detects a vertical segment cutting through a rect", () => {
    expect(segmentIntersectsRect(150, 0, 150, 300, r)).toBe(true)
  })

  it("ignores a segment that only touches the rect's edge", () => {
    expect(segmentIntersectsRect(0, 100, 300, 100, r)).toBe(false)
  })

  it("ignores a segment that runs entirely outside the rect", () => {
    expect(segmentIntersectsRect(0, 50, 300, 50, r)).toBe(false)
  })

  it("respects bounds along the segment direction", () => {
    // Horizontal segment at y=150 but only from x=0 to x=50 — doesn't reach.
    expect(segmentIntersectsRect(0, 150, 50, 150, r)).toBe(false)
  })
})

describe("polylineIntersectsRect", () => {
  const r: Rect = { x: 100, y: 100, w: 100, h: 100 }

  it("detects any intersecting segment in a polyline", () => {
    const pts: Position[] = [
      { x: 0, y: 0 },
      { x: 0, y: 150 },
      { x: 300, y: 150 }, // cuts through r
      { x: 300, y: 300 },
    ]
    expect(polylineIntersectsRect(pts, r)).toBe(true)
  })

  it("returns false when every segment misses", () => {
    const pts: Position[] = [
      { x: 0, y: 0 },
      { x: 0, y: 50 },
      { x: 300, y: 50 },
      { x: 300, y: 300 },
    ]
    expect(polylineIntersectsRect(pts, r)).toBe(false)
  })
})

describe("resolveCollisions", () => {
  const dims = { w: 240, h: 100 }

  it("leaves non-colliding nodes alone", () => {
    const ids = ["a", "b"]
    const positions = { a: { x: 0, y: 0 }, b: { x: 600, y: 600 } }
    const out = resolveCollisions(ids, positions, { a: dims, b: dims })
    expect(out["a"]).toEqual(positions.a)
    expect(out["b"]).toEqual(positions.b)
  })

  it("separates two perfectly overlapping nodes", () => {
    const ids = ["a", "b"]
    const positions = { a: { x: 0, y: 0 }, b: { x: 0, y: 0 } }
    const out = resolveCollisions(ids, positions, { a: dims, b: dims })
    const ra = rectFromPosition(out["a"]!, dims)
    const rb = rectFromPosition(out["b"]!, dims)
    expect(rectIntersects(padRect(ra, COLLISION_PADDING / 2), padRect(rb, COLLISION_PADDING / 2))).toBe(false)
  })

  it("is deterministic across repeated calls", () => {
    const ids = ["a", "b", "c"]
    const positions = {
      a: { x: 0, y: 0 },
      b: { x: 10, y: 5 },
      c: { x: 5, y: 10 },
    }
    const dimsMap = { a: dims, b: dims, c: dims }
    const out1 = resolveCollisions(ids, positions, dimsMap)
    const out2 = resolveCollisions(ids, positions, dimsMap)
    expect(out1).toEqual(out2)
  })

  it("preserves relative left/right ordering when separating", () => {
    const ids = ["left", "right"]
    const positions = {
      left: { x: 0, y: 0 },
      right: { x: 100, y: 0 }, // overlap on x
    }
    const dimsMap = { left: dims, right: dims }
    const out = resolveCollisions(ids, positions, dimsMap)
    expect(out["left"]!.x).toBeLessThan(out["right"]!.x)
  })

  it("preserves relative top/bottom ordering when separating", () => {
    const ids = ["top", "bottom"]
    const positions = {
      top: { x: 0, y: 0 },
      bottom: { x: 50, y: 30 },
    }
    const dimsMap = { top: dims, bottom: dims }
    const out = resolveCollisions(ids, positions, dimsMap)
    // Either x or y order is preserved depending on smaller-overlap axis;
    // here the y overlap is smaller so y order is what matters.
    if (Math.abs(out["top"]!.y - out["bottom"]!.y) > Math.abs(out["top"]!.x - out["bottom"]!.x)) {
      expect(out["top"]!.y).toBeLessThan(out["bottom"]!.y)
    }
  })

  it("does not move pinned nodes when colliding with unpinned ones", () => {
    const ids = ["pinned", "drift"]
    const positions = { pinned: { x: 100, y: 100 }, drift: { x: 100, y: 100 } }
    const dimsMap = { pinned: dims, drift: dims }
    const out = resolveCollisions(ids, positions, dimsMap, {
      pinned: new Set(["pinned"]),
    })
    expect(out["pinned"]).toEqual(positions.pinned)
    expect(out["drift"]).not.toEqual(positions.drift)
  })

  it("resolves overlap between many nodes within the iteration cap", () => {
    const ids = ["a", "b", "c", "d"]
    const positions = {
      a: { x: 0, y: 0 },
      b: { x: 20, y: 20 },
      c: { x: 40, y: 40 },
      d: { x: 60, y: 60 },
    }
    const dimsMap = { a: dims, b: dims, c: dims, d: dims }
    const out = resolveCollisions(ids, positions, dimsMap)
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const ra = padRect(
          rectFromPosition(out[ids[i]!]!, dimsMap[ids[i]! as keyof typeof dimsMap]),
          COLLISION_PADDING / 2,
        )
        const rb = padRect(
          rectFromPosition(out[ids[j]!]!, dimsMap[ids[j]! as keyof typeof dimsMap]),
          COLLISION_PADDING / 2,
        )
        expect(rectIntersects(ra, rb)).toBe(false)
      }
    }
  })
})

describe("handlePoint", () => {
  it("returns the correct anchor for each side", () => {
    const pos: Position = { x: 0, y: 0 }
    const dims: Dims = { w: 100, h: 50 }
    expect(handlePoint(pos, dims, "top")).toEqual({ x: 50, y: 0 })
    expect(handlePoint(pos, dims, "right")).toEqual({ x: 100, y: 25 })
    expect(handlePoint(pos, dims, "bottom")).toEqual({ x: 50, y: 50 })
    expect(handlePoint(pos, dims, "left")).toEqual({ x: 0, y: 25 })
  })
})

describe("routeManhattan", () => {
  it("returns at least 2 points and a non-empty svg path", () => {
    const route = routeManhattan(
      { x: 0, y: 0 },
      "right",
      { x: 200, y: 200 },
      "left",
      [],
    )
    expect(route.points.length).toBeGreaterThanOrEqual(2)
    expect(route.svgPath.startsWith("M")).toBe(true)
  })

  it("produces a path that avoids a single blocking obstacle", () => {
    const obstacle: Rect = { x: 80, y: 60, w: 100, h: 80 }
    const route = routeManhattan(
      { x: 0, y: 100 },
      "right",
      { x: 260, y: 100 },
      "left",
      [obstacle],
    )
    expect(routeAvoidsObstacle(route.points, obstacle)).toBe(true)
  })

  it("routes a straight L-shape when there's no obstacle", () => {
    const route = routeManhattan(
      { x: 0, y: 0 },
      "right",
      { x: 200, y: 200 },
      "left",
      [],
    )
    // A clear L should have at most 4 points (source, elbow1, elbow2, target)
    // even after stub-extension.
    expect(route.points.length).toBeLessThanOrEqual(5)
  })

  it("lane offset perturbs the path", () => {
    const a = routeManhattan({ x: 0, y: 0 }, "right", { x: 300, y: 0 }, "left", [], 0)
    const b = routeManhattan({ x: 0, y: 0 }, "right", { x: 300, y: 0 }, "left", [], 10)
    expect(a.svgPath).not.toBe(b.svgPath)
  })

  it("starts exactly at the source handle anchor and ends at the target", () => {
    const route = routeManhattan(
      { x: 10, y: 20 },
      "right",
      { x: 300, y: 50 },
      "left",
      [],
      8,
    )
    expect(route.points[0]).toEqual({ x: 10, y: 20 })
    expect(route.points[route.points.length - 1]).toEqual({ x: 300, y: 50 })
  })

  it("produces an axis-aligned polyline even with a non-zero lane offset", () => {
    // Regression: when lane offset perturbs the stub points perpendicular
    // to the handle direction, the polyline must still be pure Manhattan
    // (every segment horizontal or vertical). Otherwise the rounded-corner
    // SVG conversion goes diagonal and edges visibly miss their nodes.
    for (const offset of [-16, -8, 0, 8, 16]) {
      const route = routeManhattan(
        { x: 0, y: 0 },
        "right",
        { x: 300, y: 50 },
        "left",
        [],
        offset,
      )
      for (let i = 0; i < route.points.length - 1; i++) {
        const p = route.points[i]!
        const q = route.points[i + 1]!
        const axisAligned = p.x === q.x || p.y === q.y
        expect(axisAligned, `segment ${i}→${i + 1} of offset=${offset} polyline ${JSON.stringify(route.points)} is diagonal`).toBe(true)
      }
    }
  })

  it("produces an axis-aligned polyline for vertical handles too", () => {
    for (const offset of [-16, -8, 0, 8, 16]) {
      const route = routeManhattan(
        { x: 50, y: 0 },
        "bottom",
        { x: 80, y: 300 },
        "top",
        [],
        offset,
      )
      for (let i = 0; i < route.points.length - 1; i++) {
        const p = route.points[i]!
        const q = route.points[i + 1]!
        const axisAligned = p.x === q.x || p.y === q.y
        expect(axisAligned, `segment ${i}→${i + 1} of vertical offset=${offset} polyline ${JSON.stringify(route.points)} is diagonal`).toBe(true)
      }
    }
  })
})

describe("pickBestHandles", () => {
  it("picks horizontal handles for a horizontally-arranged pair", () => {
    const pick = pickBestHandles(
      { x: 0, y: 0 },
      { w: 240, h: 100 },
      { x: 500, y: 0 },
      { w: 240, h: 100 },
      [],
    )
    expect(pick.sourceHandle).toBe("right")
    expect(pick.targetHandle).toBe("left")
  })

  it("picks vertical handles for a vertically-arranged pair", () => {
    const pick = pickBestHandles(
      { x: 0, y: 0 },
      { w: 240, h: 100 },
      { x: 0, y: 400 },
      { w: 240, h: 100 },
      [],
    )
    expect(pick.sourceHandle).toBe("bottom")
    expect(pick.targetHandle).toBe("top")
  })

  it("prefers an obstacle-free route over a shorter blocked one", () => {
    // Source far left, target far right; a wide obstacle sits directly
    // between them. A horizontal L would clip the obstacle. The router
    // should route around (or pick different handles), but in any case the
    // chosen handles should produce a clear path.
    const obstacle: Rect = { x: 200, y: -20, w: 100, h: 140 }
    const pick = pickBestHandles(
      { x: 0, y: 0 },
      { w: 100, h: 80 },
      { x: 400, y: 0 },
      { w: 100, h: 80 },
      [obstacle],
    )
    const route = routeManhattan(
      handlePoint({ x: 0, y: 0 }, { w: 100, h: 80 }, pick.sourceHandle),
      pick.sourceHandle,
      handlePoint({ x: 400, y: 0 }, { w: 100, h: 80 }, pick.targetHandle),
      pick.targetHandle,
      [obstacle],
    )
    expect(routeAvoidsObstacle(route.points, obstacle)).toBe(true)
  })
})

describe("polylineToRoundedSvg", () => {
  it("emits a single move for an empty-ish polyline", () => {
    expect(polylineToRoundedSvg([{ x: 5, y: 5 }], 12)).toBe("M 5 5")
  })

  it("emits M..L for two points", () => {
    expect(polylineToRoundedSvg([{ x: 0, y: 0 }, { x: 10, y: 10 }], 12)).toBe(
      "M 0 0 L 10 10",
    )
  })

  it("inserts arc commands at corners", () => {
    const path = polylineToRoundedSvg(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ],
      12,
    )
    expect(path).toContain("A ")
  })
})

describe("assignLane / assignLanes", () => {
  it("is deterministic", () => {
    const a = assignLane("e1", "src", "tgt", "right")
    const b = assignLane("e1", "src", "tgt", "right")
    expect(a).toBe(b)
  })

  it("returns lanes within the expected centered range", () => {
    const lane = assignLane("e1", "src", "tgt", "right")
    expect(lane).toBeGreaterThanOrEqual(-3)
    expect(lane).toBeLessThan(3)
  })

  it("converts lane to pixel offset", () => {
    expect(laneOffsetPx(0)).toBe(0)
    expect(laneOffsetPx(1)).toBe(8)
    expect(laneOffsetPx(-2)).toBe(-16)
  })

  it("assigns offsets for a batch of edges", () => {
    const out = assignLanes([
      { id: "e1", source: "a", target: "b", sourceHandle: "right" },
      { id: "e2", source: "a", target: "b", sourceHandle: "right" },
    ])
    expect(Object.keys(out)).toHaveLength(2)
    expect(out["e1"]).toBeTypeOf("number")
    expect(out["e2"]).toBeTypeOf("number")
  })
})

describe("routeAvoidsObstacle", () => {
  it("returns true when polyline misses obstacle", () => {
    const pts = [{ x: 0, y: 0 }, { x: 0, y: 100 }]
    const r: Rect = { x: 200, y: 200, w: 100, h: 100 }
    expect(routeAvoidsObstacle(pts, r)).toBe(true)
  })

  it("returns false when polyline crosses obstacle", () => {
    const pts = [{ x: 0, y: 50 }, { x: 300, y: 50 }]
    const r: Rect = { x: 100, y: 0, w: 100, h: 100 }
    expect(routeAvoidsObstacle(pts, r)).toBe(false)
  })
})

describe("segmentOrientation", () => {
  it("identifies horizontal segments", () => {
    expect(segmentOrientation({ x: 0, y: 10 }, { x: 100, y: 10 })).toBe("horizontal")
  })

  it("identifies vertical segments", () => {
    expect(segmentOrientation({ x: 50, y: 0 }, { x: 50, y: 100 })).toBe("vertical")
  })

  it("flags diagonal segments (router bug indicator)", () => {
    expect(segmentOrientation({ x: 0, y: 0 }, { x: 100, y: 100 })).toBe("diagonal")
  })
})

describe("segmentCrossing", () => {
  it("returns null for parallel horizontal segments", () => {
    const a: [Position, Position] = [{ x: 0, y: 10 }, { x: 100, y: 10 }]
    const b: [Position, Position] = [{ x: 0, y: 20 }, { x: 100, y: 20 }]
    expect(segmentCrossing(a, b)).toBeNull()
  })

  it("returns null for parallel vertical segments", () => {
    const a: [Position, Position] = [{ x: 10, y: 0 }, { x: 10, y: 100 }]
    const b: [Position, Position] = [{ x: 20, y: 0 }, { x: 20, y: 100 }]
    expect(segmentCrossing(a, b)).toBeNull()
  })

  it("returns null for non-crossing perpendicular segments", () => {
    const horiz: [Position, Position] = [{ x: 0, y: 10 }, { x: 50, y: 10 }]
    const vert: [Position, Position] = [{ x: 100, y: 0 }, { x: 100, y: 100 }]
    expect(segmentCrossing(horiz, vert)).toBeNull()
  })

  it("returns the intersection for crossing perpendicular segments", () => {
    const horiz: [Position, Position] = [{ x: 0, y: 50 }, { x: 100, y: 50 }]
    const vert: [Position, Position] = [{ x: 60, y: 0 }, { x: 60, y: 100 }]
    expect(segmentCrossing(horiz, vert)).toEqual({ x: 60, y: 50 })
  })

  it("works regardless of argument order", () => {
    const horiz: [Position, Position] = [{ x: 0, y: 50 }, { x: 100, y: 50 }]
    const vert: [Position, Position] = [{ x: 60, y: 0 }, { x: 60, y: 100 }]
    expect(segmentCrossing(vert, horiz)).toEqual({ x: 60, y: 50 })
  })

  it("treats endpoint touches as non-crossings (shared corners)", () => {
    // Horizontal segment ending exactly where the vertical begins — this
    // is a Manhattan corner, not a crossing.
    const horiz: [Position, Position] = [{ x: 0, y: 50 }, { x: 100, y: 50 }]
    const vert: [Position, Position] = [{ x: 100, y: 50 }, { x: 100, y: 200 }]
    expect(segmentCrossing(horiz, vert)).toBeNull()
  })
})

describe("findEdgeCrossings", () => {
  it("finds the single crossing in a 2-edge perpendicular scenario", () => {
    const a: Position[] = [{ x: 0, y: 50 }, { x: 200, y: 50 }]
    const b: Position[] = [{ x: 100, y: 0 }, { x: 100, y: 200 }]
    const out = findEdgeCrossings({ a, b })
    expect(out).toHaveLength(1)
    expect(out[0]!.point).toEqual({ x: 100, y: 50 })
  })

  it("returns no crossings for 2 parallel edges", () => {
    const a: Position[] = [{ x: 0, y: 50 }, { x: 200, y: 50 }]
    const b: Position[] = [{ x: 0, y: 80 }, { x: 200, y: 80 }]
    expect(findEdgeCrossings({ a, b })).toHaveLength(0)
  })

  it("deterministically assigns upper = max(id) and lower = min(id)", () => {
    const horiz: Position[] = [{ x: 0, y: 50 }, { x: 200, y: 50 }]
    const vert: Position[] = [{ x: 100, y: 0 }, { x: 100, y: 200 }]
    const out = findEdgeCrossings({ z_edge: horiz, a_edge: vert })
    expect(out[0]!.lowerEdgeId).toBe("a_edge")
    expect(out[0]!.upperEdgeId).toBe("z_edge")
  })

  it("captures upperAxis (the orientation of the hopping segment)", () => {
    const horiz: Position[] = [{ x: 0, y: 50 }, { x: 200, y: 50 }]
    const vert: Position[] = [{ x: 100, y: 0 }, { x: 100, y: 200 }]
    // edge "b" > "a" lexicographically, so b is the upper edge.
    // b's segment is vertical → upperAxis = vertical.
    const out = findEdgeCrossings({ a: horiz, b: vert })
    expect(out[0]!.upperEdgeId).toBe("b")
    expect(out[0]!.upperAxis).toBe("vertical")
  })

  it("finds multiple crossings between two multi-segment polylines", () => {
    // Two L-shapes that cross twice.
    const a: Position[] = [
      { x: 0, y: 50 },
      { x: 200, y: 50 },
      { x: 200, y: 150 },
      { x: 400, y: 150 },
    ]
    const b: Position[] = [
      { x: 100, y: 0 },
      { x: 100, y: 200 },
      { x: 300, y: 200 },
      { x: 300, y: 0 },
    ]
    const out = findEdgeCrossings({ a, b })
    // a-horiz1 (y=50, x ∈ (0,200)) × b-vert1 (x=100, y ∈ (0,200)) → (100, 50)
    // a-horiz2 (y=150, x ∈ (200,400)) × b-vert2 (x=300, y ∈ (0,200)) → (300, 150)
    const pts = out.map((c) => c.point).sort((p, q) => p.x - q.x)
    expect(pts).toEqual([
      { x: 100, y: 50 },
      { x: 300, y: 150 },
    ])
  })

  it("ignores corner contacts (shared endpoints don't cross)", () => {
    // Both edges share the corner (100, 50). Should NOT be reported.
    const a: Position[] = [{ x: 0, y: 50 }, { x: 100, y: 50 }, { x: 100, y: 200 }]
    const b: Position[] = [{ x: 100, y: 50 }, { x: 200, y: 50 }]
    expect(findEdgeCrossings({ a, b })).toHaveLength(0)
  })
})

describe("injectHopArcsSvg", () => {
  it("falls back to plain rounded SVG when there are no hop points", () => {
    const pts: Position[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]
    expect(injectHopArcsSvg(pts, [], 5, 12)).toBe(polylineToRoundedSvg(pts, 12))
  })

  it("includes an A arc command at the hop point on a 2-point polyline", () => {
    const pts: Position[] = [{ x: 0, y: 50 }, { x: 200, y: 50 }]
    const path = injectHopArcsSvg(pts, [{ x: 100, y: 50 }], 5, 12)
    expect(path).toContain("A 5 5")
    // Arc endpoints should be 5px on either side of the hop.
    expect(path).toContain("95 50")
    expect(path).toContain("105 50")
  })

  it("emits one arc per hop on a multi-segment polyline (2 crossings)", () => {
    const pts: Position[] = [
      { x: 0, y: 50 },
      { x: 400, y: 50 },
      { x: 400, y: 200 },
    ]
    const hops: Position[] = [
      { x: 100, y: 50 },
      { x: 300, y: 50 },
    ]
    const path = injectHopArcsSvg(pts, hops, 5, 12)
    // Hop arcs of radius 5 + one corner-rounding arc of radius 12.
    const arcCount = (path.match(/A /g) ?? []).length
    expect(arcCount).toBe(3)
    expect(path).toContain("A 5 5")
    expect(path).toContain("A 12 12")
  })

  it("bulges horizontal hops upward (toward smaller y)", () => {
    // Sweep flag 0 in SVG with y-down coords + ccw means the arc bows up.
    // We can't easily eyeball without rendering, but we can assert the
    // sweep flag is 0 for the canonical left→right traversal.
    const pts: Position[] = [{ x: 0, y: 50 }, { x: 200, y: 50 }]
    const path = injectHopArcsSvg(pts, [{ x: 100, y: 50 }], 5, 12)
    expect(path).toMatch(/A 5 5 0 0 0 105 50/)
  })

  it("bulges vertical hops rightward (toward larger x)", () => {
    const pts: Position[] = [{ x: 50, y: 0 }, { x: 50, y: 200 }]
    const path = injectHopArcsSvg(pts, [{ x: 50, y: 100 }], 5, 12)
    expect(path).toMatch(/A 5 5 0 0 1 50 105/)
  })

  it("skips hops that fall inside a corner-rounding clearance", () => {
    // A hop at x=95 on a segment ending at x=100 with cornerRadius=12 and
    // hopRadius=5: the corner-rounding consumes 12px back from the corner,
    // so the effective straight ends at x=88. The hop center needs at
    // least 5px clearance from there → must be ≤ 83. x=95 is too close.
    const pts: Position[] = [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
      { x: 100, y: 200 },
    ]
    const path = injectHopArcsSvg(pts, [{ x: 95, y: 50 }], 5, 12)
    // No hop arc (radius 5) should appear, only the corner-rounding arc.
    expect(path).not.toContain("A 5 5")
    expect(path).toContain("A 12 12")
  })

  it("starts and ends at the polyline's endpoints (snapshot)", () => {
    const pts: Position[] = [
      { x: 0, y: 50 },
      { x: 400, y: 50 },
      { x: 400, y: 200 },
    ]
    const path = injectHopArcsSvg(pts, [{ x: 100, y: 50 }, { x: 300, y: 50 }], 5, 12)
    expect(path.startsWith("M 0 50")).toBe(true)
    expect(path.endsWith("400 200")).toBe(true)
  })
})
