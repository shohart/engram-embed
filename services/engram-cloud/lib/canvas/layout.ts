// Pure geometry + routing helpers for the truth-canvas.
//
// This module has no React or DOM dependencies — it operates entirely on
// plain numeric data and returns plain numeric data, so it is trivially
// unit-testable in a node vitest environment.
//
// Public surface:
//   - Types:   Rect, Dims, Position, Side, HandlePair, RoutedEdge
//   - Geom:    rectIntersects, padRect, segmentIntersectsRect
//   - Layout:  resolveCollisions
//   - Routing: pickBestHandles, routeManhattan, assignLanes
//
// Conventions:
//   - Position is a top-left corner (matches React Flow's `position`).
//   - Dims are width/height of a node's bounding box.
//   - All measurements are in canvas coordinates (pre-zoom).

export type Position = { x: number; y: number }
export type Dims = { w: number; h: number }
export type Rect = { x: number; y: number; w: number; h: number }
export type Side = 'top' | 'right' | 'bottom' | 'left'
export type HandlePair = { sourceHandle: Side; targetHandle: Side }

export const DEFAULT_NODE_W = 240
export const DEFAULT_NODE_H = 100
export const COLLISION_PADDING = 40
export const OBSTACLE_PADDING = 24
export const CORNER_RADIUS = 12
export const LANE_WIDTH = 8
export const LANE_COUNT = 6
// Radius of the semicircular "hop" bump rendered where one edge crosses
// another perpendicularly. Chosen to read as a clear hop at default zoom
// without dominating the line weight (1.5px stroke).
export const HOP_RADIUS = 5

// --- Rect helpers ---------------------------------------------------------

export function rectFromPosition(pos: Position, dims: Dims): Rect {
  return { x: pos.x, y: pos.y, w: dims.w, h: dims.h }
}

export function padRect(r: Rect, padding: number): Rect {
  return {
    x: r.x - padding,
    y: r.y - padding,
    w: r.w + padding * 2,
    h: r.h + padding * 2,
  }
}

export function rectIntersects(a: Rect, b: Rect): boolean {
  // Strict intersection: rects that merely touch on an edge are not
  // considered overlapping. This matters for collision resolution where we
  // pad by 40px — touching padded rects means there's exactly the desired
  // gap, not an overlap to fix.
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  )
}

// Axis-aligned segment-vs-rect intersection. The segment is either purely
// horizontal (y1 === y2) or purely vertical (x1 === x2) — our Manhattan
// router only produces axis-aligned segments. Endpoints lying exactly on a
// rect boundary do not count as intersection (we touch handles).
export function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: Rect,
): boolean {
  if (y1 === y2) {
    // Horizontal segment at y = y1.
    if (y1 <= r.y || y1 >= r.y + r.h) return false
    const lo = Math.min(x1, x2)
    const hi = Math.max(x1, x2)
    return hi > r.x && lo < r.x + r.w
  }
  if (x1 === x2) {
    // Vertical segment at x = x1.
    if (x1 <= r.x || x1 >= r.x + r.w) return false
    const lo = Math.min(y1, y2)
    const hi = Math.max(y1, y2)
    return hi > r.y && lo < r.y + r.h
  }
  // Diagonal segments: we approximate with a parametric sweep. Should be
  // unused by the Manhattan router but kept for completeness/test reuse.
  const steps = 16
  for (let i = 1; i < steps; i++) {
    const t = i / steps
    const px = x1 + (x2 - x1) * t
    const py = y1 + (y2 - y1) * t
    if (px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h) return true
  }
  return false
}

// True iff any segment of the polyline passes through the given rect.
export function polylineIntersectsRect(points: Position[], r: Rect): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    if (segmentIntersectsRect(a.x, a.y, b.x, b.y, r)) return true
  }
  return false
}

// --- Collision resolution -------------------------------------------------

export interface ResolveOptions {
  padding?: number
  maxIterations?: number
  // Node ids that came from saved layout — treat as anchored and prefer to
  // push other nodes away from them when resolving a conflict.
  pinned?: Set<string>
}

// Greedy axis-aligned separation. Each iteration scans every pair, and for
// any overlapping pair pushes both nodes apart on the axis that requires
// less movement. Pinned nodes don't move if their partner is unpinned;
// when two pinned nodes collide we still resolve, splitting movement.
//
// Deterministic: input order of `ids` and `positions` is preserved, and the
// pair scan is in fixed (i, j) order with no randomness.
export function resolveCollisions(
  ids: string[],
  positions: Record<string, Position>,
  dims: Record<string, Dims>,
  options: ResolveOptions = {},
): Record<string, Position> {
  const padding = options.padding ?? COLLISION_PADDING
  const maxIterations = options.maxIterations ?? 30
  const pinned = options.pinned ?? new Set<string>()

  const result: Record<string, Position> = {}
  for (const id of ids) {
    const p = positions[id]
    if (p) result[id] = { x: p.x, y: p.y }
  }

  // Add a tiny extra push past the exact overlap so subsequent shifts don't
  // re-introduce sub-pixel drift on the same pair. Empirically converges in
  // far fewer iterations than pushing exactly to the boundary.
  const PUSH_SLACK = 0.5

  for (let iter = 0; iter < maxIterations; iter++) {
    let moved = false
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const idA = ids[i]!
        const idB = ids[j]!
        const pa = result[idA]
        const pb = result[idB]
        const da = dims[idA]
        const db = dims[idB]
        if (!pa || !pb || !da || !db) continue

        const ra = padRect(rectFromPosition(pa, da), padding / 2)
        const rb = padRect(rectFromPosition(pb, db), padding / 2)
        if (!rectIntersects(ra, rb)) continue

        // Overlap on each axis. Push apart on the smaller-overlap axis.
        const overlapX =
          Math.min(ra.x + ra.w, rb.x + rb.w) - Math.max(ra.x, rb.x)
        const overlapY =
          Math.min(ra.y + ra.h, rb.y + rb.h) - Math.max(ra.y, rb.y)

        const pinnedA = pinned.has(idA)
        const pinnedB = pinned.has(idB)

        // Each side moves half by default. If exactly one node is pinned,
        // the unpinned node absorbs the full move.
        let shareA = 0.5
        let shareB = 0.5
        if (pinnedA && !pinnedB) {
          shareA = 0
          shareB = 1
        } else if (pinnedB && !pinnedA) {
          shareA = 1
          shareB = 0
        }

        if (overlapX < overlapY) {
          const dir = pa.x < pb.x ? -1 : 1
          const push = overlapX + PUSH_SLACK
          pa.x += dir * push * shareA
          pb.x += -dir * push * shareB
        } else {
          const dir = pa.y < pb.y ? -1 : 1
          const push = overlapY + PUSH_SLACK
          pa.y += dir * push * shareA
          pb.y += -dir * push * shareB
        }
        moved = true
      }
    }
    if (!moved) break
  }
  return result
}

// --- Handle scoring -------------------------------------------------------

const SIDES: Side[] = ['top', 'right', 'bottom', 'left']

// Anchor point on a node for a given side (top-center, right-center, etc).
export function handlePoint(pos: Position, dims: Dims, side: Side): Position {
  switch (side) {
    case 'top':
      return { x: pos.x + dims.w / 2, y: pos.y }
    case 'right':
      return { x: pos.x + dims.w, y: pos.y + dims.h / 2 }
    case 'bottom':
      return { x: pos.x + dims.w / 2, y: pos.y + dims.h }
    case 'left':
      return { x: pos.x, y: pos.y + dims.h / 2 }
  }
}

// Manhattan distance.
function manhattan(a: Position, b: Position): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
}

// Try all 16 (sourceSide x targetSide) combos, score each by routed path
// length + obstacle-penalty, and return the lowest.
//
// Score = pathLength + obstacleHits * OBSTACLE_PENALTY.
// OBSTACLE_PENALTY is large enough that any clear path beats any obstructed
// path of plausible length.
export function pickBestHandles(
  sourcePos: Position,
  sourceDims: Dims,
  targetPos: Position,
  targetDims: Dims,
  obstacles: Rect[] = [],
): HandlePair {
  const OBSTACLE_PENALTY = 100_000

  let best: HandlePair = { sourceHandle: 'right', targetHandle: 'left' }
  let bestScore = Number.POSITIVE_INFINITY

  for (const ss of SIDES) {
    for (const ts of SIDES) {
      const sp = handlePoint(sourcePos, sourceDims, ss)
      const tp = handlePoint(targetPos, targetDims, ts)
      const route = routeManhattan(sp, ss, tp, ts, obstacles)
      const len = polylineLength(route.points)
      const hits = countObstacleHits(route.points, obstacles)
      const score = len + hits * OBSTACLE_PENALTY
      if (score < bestScore) {
        bestScore = score
        best = { sourceHandle: ss, targetHandle: ts }
      }
    }
  }
  return best
}

function polylineLength(points: Position[]): number {
  let total = 0
  for (let i = 0; i < points.length - 1; i++) {
    total += manhattan(points[i]!, points[i + 1]!)
  }
  return total
}

function countObstacleHits(points: Position[], obstacles: Rect[]): number {
  let count = 0
  for (const o of obstacles) {
    if (polylineIntersectsRect(points, o)) count++
  }
  return count
}

// --- Manhattan routing ----------------------------------------------------

export interface RoutedEdge {
  points: Position[]
  svgPath: string
}

// Build an L-shape path between two points given the orientations of their
// handles. We start by extending each endpoint a small distance "outward"
// from its node so the path doesn't visually overlap with the node body,
// then connect those stub points with a 1-elbow L.
const STUB = 8 // small offset so paths don't kiss the node edge

function stubPoint(p: Position, side: Side, dist: number = STUB): Position {
  switch (side) {
    case 'top':
      return { x: p.x, y: p.y - dist }
    case 'right':
      return { x: p.x + dist, y: p.y }
    case 'bottom':
      return { x: p.x, y: p.y + dist }
    case 'left':
      return { x: p.x - dist, y: p.y }
  }
}

function isHorizontal(side: Side): boolean {
  return side === 'left' || side === 'right'
}

// L-shape variants: horizontal-first vs vertical-first elbow between two
// already-stubbed endpoints. Either variant may produce a degenerate
// (collinear) polyline if the endpoints align on an axis — that's fine.
function lShape(a: Position, b: Position, horizontalFirst: boolean): Position[] {
  if (horizontalFirst) {
    return [a, { x: b.x, y: a.y }, b]
  }
  return [a, { x: a.x, y: b.y }, b]
}

// Z-shape (two-elbow) at a midpoint along the dominant axis.
function zShape(a: Position, b: Position, horizontal: boolean): Position[] {
  if (horizontal) {
    const midX = (a.x + b.x) / 2
    return [a, { x: midX, y: a.y }, { x: midX, y: b.y }, b]
  }
  const midY = (a.y + b.y) / 2
  return [a, { x: a.x, y: midY }, { x: b.x, y: midY }, b]
}

// Generate the 4 "go around the obstacle" candidate polylines (over the top,
// under the bottom, around the left, around the right). Each candidate
// detours through a clear lane padded around the obstacle. Returned as an
// array so the caller can score them individually — a single candidate may
// still clip the obstacle (e.g. when source and target are colinear on the
// blocked axis, "around left" still has to cross), and we want the scorer
// to pick a different one.
function aroundShapes(a: Position, b: Position, obstacle: Rect): Position[][] {
  const pad = OBSTACLE_PADDING
  const top = obstacle.y - pad
  const bottom = obstacle.y + obstacle.h + pad
  const left = obstacle.x - pad
  const right = obstacle.x + obstacle.w + pad

  return [
    // Over the top.
    [a, { x: a.x, y: top }, { x: b.x, y: top }, b],
    // Under the bottom.
    [a, { x: a.x, y: bottom }, { x: b.x, y: bottom }, b],
    // Around the left.
    [a, { x: left, y: a.y }, { x: left, y: b.y }, b],
    // Around the right.
    [a, { x: right, y: a.y }, { x: right, y: b.y }, b],
  ]
}

// Main router. Tries L → Z → around-obstacle, picking the first that clears
// all obstacles. If everything fails (boxed-in scenario) returns the
// best-scored L-shape so something still renders.
export function routeManhattan(
  source: Position,
  sourceSide: Side,
  target: Position,
  targetSide: Side,
  obstacles: Rect[] = [],
  laneOffset: number = 0,
): RoutedEdge {
  // Stub out from each endpoint so the path leaves the node body cleanly.
  const a = stubPoint(source, sourceSide)
  const b = stubPoint(target, targetSide)

  // Apply lane offset to the "middle" of the path. We perturb the stub
  // points perpendicular to their handle direction; for horizontal handles
  // (left/right) the offset is in y, for vertical (top/bottom) it's in x.
  const aOff = applyLaneOffset(a, sourceSide, laneOffset)
  const bOff = applyLaneOffset(b, targetSide, laneOffset)

  // Build full polyline so the path attaches exactly at the handle anchor
  // and stays axis-aligned throughout. When laneOffset is non-zero, aOff
  // sits perpendicular to the handle direction from a, so we must include
  // a (and b) as intermediate points — otherwise source→aOff would be a
  // diagonal segment, breaking the Manhattan invariant and corrupting the
  // rounded-corner SVG output. cleanCollinear later collapses these when
  // laneOffset == 0 and they are redundant.
  const tryCandidate = (middle: Position[]): Position[] => {
    return [source, a, ...middle, b, target]
  }

  const candidates: Position[][] = []

  // L-shapes: horizontal-first and vertical-first.
  // Choose preferred order based on handle orientations.
  const aHorizontal = isHorizontal(sourceSide)
  candidates.push(tryCandidate(lShape(aOff, bOff, aHorizontal)))
  candidates.push(tryCandidate(lShape(aOff, bOff, !aHorizontal)))

  // Z-shapes (two elbows) on each axis.
  candidates.push(tryCandidate(zShape(aOff, bOff, aHorizontal)))
  candidates.push(tryCandidate(zShape(aOff, bOff, !aHorizontal)))

  // Around-obstacle for each blocking obstacle. Generate all 4 detour
  // shapes per obstacle — the scorer below will discard ones that still
  // clip the obstacle (e.g. when endpoints are collinear with the blocked
  // axis, "around left" still has to cross).
  for (const o of obstacles) {
    for (const shape of aroundShapes(aOff, bOff, o)) {
      candidates.push(tryCandidate(shape))
    }
  }

  // Score: prefer fewest obstacle hits, then shortest length.
  let best: Position[] = candidates[0]!
  let bestKey = Number.POSITIVE_INFINITY
  for (const points of candidates) {
    const cleaned = cleanCollinear(points)
    const hits = countObstacleHits(cleaned, obstacles)
    const len = polylineLength(cleaned)
    const key = hits * 1_000_000 + len
    if (key < bestKey) {
      bestKey = key
      best = cleaned
    }
  }

  return { points: best, svgPath: polylineToRoundedSvg(best, CORNER_RADIUS) }
}

function applyLaneOffset(p: Position, side: Side, offset: number): Position {
  if (offset === 0) return p
  if (isHorizontal(side)) {
    return { x: p.x, y: p.y + offset }
  }
  return { x: p.x + offset, y: p.y }
}

// Remove consecutive collinear / duplicate points so corner-rounding doesn't
// emit zero-length arcs.
function cleanCollinear(points: Position[]): Position[] {
  if (points.length <= 2) return points.slice()
  const result: Position[] = [points[0]!]
  for (let i = 1; i < points.length - 1; i++) {
    const prev = result[result.length - 1]!
    const cur = points[i]!
    const next = points[i + 1]!
    // Drop duplicate.
    if (cur.x === prev.x && cur.y === prev.y) continue
    // Drop collinear midpoint.
    const collinearH = prev.y === cur.y && cur.y === next.y
    const collinearV = prev.x === cur.x && cur.x === next.x
    if (collinearH || collinearV) continue
    result.push(cur)
  }
  const last = points[points.length - 1]!
  const tail = result[result.length - 1]!
  if (tail.x !== last.x || tail.y !== last.y) result.push(last)
  return result
}

// Convert a polyline into an SVG path with arc-rounded corners. Each corner
// gets a radius up to min(r, half of each adjacent segment) so we never
// overshoot when a segment is short.
export function polylineToRoundedSvg(points: Position[], radius: number): string {
  if (points.length === 0) return ''
  if (points.length === 1) {
    const p = points[0]!
    return `M ${p.x} ${p.y}`
  }
  if (points.length === 2) {
    const p0 = points[0]!
    const p1 = points[1]!
    return `M ${p0.x} ${p0.y} L ${p1.x} ${p1.y}`
  }

  let d = `M ${points[0]!.x} ${points[0]!.y}`

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!
    const cur = points[i]!
    const next = points[i + 1]!
    const inLen = manhattan(prev, cur)
    const outLen = manhattan(cur, next)
    const r = Math.max(0, Math.min(radius, inLen / 2, outLen / 2))

    if (r === 0) {
      d += ` L ${cur.x} ${cur.y}`
      continue
    }

    // Point along the incoming segment, r before the corner.
    const inDx = Math.sign(cur.x - prev.x)
    const inDy = Math.sign(cur.y - prev.y)
    const inPx = cur.x - inDx * r
    const inPy = cur.y - inDy * r

    // Point along the outgoing segment, r after the corner.
    const outDx = Math.sign(next.x - cur.x)
    const outDy = Math.sign(next.y - cur.y)
    const outPx = cur.x + outDx * r
    const outPy = cur.y + outDy * r

    // Sweep direction: cross product sign determines clockwise vs ccw.
    const cross = inDx * outDy - inDy * outDx
    const sweep = cross > 0 ? 1 : 0

    d += ` L ${inPx} ${inPy}`
    d += ` A ${r} ${r} 0 0 ${sweep} ${outPx} ${outPy}`
  }

  const last = points[points.length - 1]!
  d += ` L ${last.x} ${last.y}`
  return d
}

// --- Lane assignment ------------------------------------------------------

// Deterministic per-edge lane index, in the range [-LANE_COUNT/2, LANE_COUNT/2).
// Edges that share the same (sourceId, targetId, sourceHandle) tuple would
// hash to the same lane — but since multiple parallel edges between the
// same node pair are rare in this graph, we mix in the edge id too so they
// don't collapse if they exist.
export function assignLane(
  edgeId: string,
  sourceId: string,
  targetId: string,
  sourceHandle: string,
): number {
  const key = `${sourceId}|${targetId}|${sourceHandle}|${edgeId}`
  const h = hash32(key)
  const slot = h % LANE_COUNT
  // Center lanes around 0: [0..LANE_COUNT) → [-LANE_COUNT/2 .. LANE_COUNT/2).
  return slot - Math.floor(LANE_COUNT / 2)
}

function hash32(s: string): number {
  // FNV-1a 32-bit. Deterministic across runs.
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0
  }
  return h >>> 0
}

// Compute a pixel offset for an edge given its lane index.
export function laneOffsetPx(lane: number): number {
  return lane * LANE_WIDTH
}

// Assign deterministic lane offsets for a batch of edges. Returns a map
// from edge id to pixel offset.
export interface EdgeKey {
  id: string
  source: string
  target: string
  sourceHandle: string
}

export function assignLanes(edges: EdgeKey[]): Record<string, number> {
  const result: Record<string, number> = {}
  for (const e of edges) {
    const lane = assignLane(e.id, e.source, e.target, e.sourceHandle)
    result[e.id] = laneOffsetPx(lane)
  }
  return result
}

// --- Convenience: does this routed polyline avoid obstacle? ---------------

export function routeAvoidsObstacle(points: Position[], obstacle: Rect): boolean {
  return !polylineIntersectsRect(points, obstacle)
}

// --- Edge-crossing "hop" arcs --------------------------------------------
//
// When two Manhattan polylines cross perpendicularly, the "upper" edge
// renders a small semicircular bump over the "lower" edge at the crossing
// point so the topology is visually unambiguous.
//
// Three pure helpers below feed `injectHopArcsSvg`, which produces an SVG
// path string analogous to `polylineToRoundedSvg` but with hop arcs
// inserted on any straight segment that passes through a hop point.

export type SegmentOrientation = 'horizontal' | 'vertical' | 'diagonal'

// Classify a segment by axis alignment. Polylines fed through routeManhattan
// are pure Manhattan, so any 'diagonal' is a router bug. Tests use this to
// assert that assumption.
export function segmentOrientation(p1: Position, p2: Position): SegmentOrientation {
  if (p1.x === p2.x && p1.y === p2.y) {
    // Degenerate zero-length segment — treat as horizontal so callers that
    // care about axis don't crash. cleanCollinear should have removed these
    // upstream; we don't rely on that here.
    return 'horizontal'
  }
  if (p1.y === p2.y) return 'horizontal'
  if (p1.x === p2.x) return 'vertical'
  return 'diagonal'
}

// Two segments cross perpendicularly iff one is horizontal, the other is
// vertical, the vertical segment's x falls strictly inside the horizontal
// segment's x-range, and the horizontal segment's y falls strictly inside
// the vertical segment's y-range. "Strictly" means endpoints touching
// don't count — Manhattan corners share an endpoint between two segments
// of the same polyline, and they meet other polylines at handle anchors,
// neither of which should be treated as a crossing.
export function segmentCrossing(
  seg1: [Position, Position],
  seg2: [Position, Position],
): Position | null {
  const o1 = segmentOrientation(seg1[0], seg1[1])
  const o2 = segmentOrientation(seg2[0], seg2[1])
  if (o1 === 'diagonal' || o2 === 'diagonal') return null
  if (o1 === o2) return null // parallel

  const horiz = o1 === 'horizontal' ? seg1 : seg2
  const vert = o1 === 'vertical' ? seg1 : seg2
  const y = horiz[0].y
  const x = vert[0].x
  const hxLo = Math.min(horiz[0].x, horiz[1].x)
  const hxHi = Math.max(horiz[0].x, horiz[1].x)
  const vyLo = Math.min(vert[0].y, vert[1].y)
  const vyHi = Math.max(vert[0].y, vert[1].y)

  if (x <= hxLo || x >= hxHi) return null
  if (y <= vyLo || y >= vyHi) return null

  return { x, y }
}

export interface Crossing {
  upperEdgeId: string
  lowerEdgeId: string
  point: Position
  // Orientation of the upper edge's segment that bears the hop arc. The
  // lower edge's perpendicular segment stays straight underneath.
  upperAxis: 'horizontal' | 'vertical'
}

// Walk every (edgeA, edgeB) pair with edgeA.id < edgeB.id lexicographically,
// scan their segments for perpendicular crossings, and emit a Crossing for
// each one. Determinism: `min(id)` is always the lower edge, `max(id)` is
// always the upper edge — pure id-comparison ordering, no positional or
// z-index tiebreak. Stable across browser sessions and re-renders.
//
// Performance: O(edges² × avg-segments-per-edge²). Typical inquiry has
// ~10–30 edges, ~3–5 segments each → ~10k segment-pair checks worst-case.
// Negligible.
export function findEdgeCrossings(
  polylines: Record<string, Position[]>,
): Crossing[] {
  const ids = Object.keys(polylines).sort()
  const out: Crossing[] = []

  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const aId = ids[i]!
      const bId = ids[j]!
      const aPts = polylines[aId]!
      const bPts = polylines[bId]!
      // a is lower (min id), b is upper (max id).
      for (let ai = 0; ai < aPts.length - 1; ai++) {
        for (let bi = 0; bi < bPts.length - 1; bi++) {
          const aSeg: [Position, Position] = [aPts[ai]!, aPts[ai + 1]!]
          const bSeg: [Position, Position] = [bPts[bi]!, bPts[bi + 1]!]
          const cross = segmentCrossing(aSeg, bSeg)
          if (!cross) continue
          const upperAxis = segmentOrientation(bSeg[0], bSeg[1])
          if (upperAxis === 'diagonal') continue
          out.push({
            upperEdgeId: bId,
            lowerEdgeId: aId,
            point: cross,
            upperAxis,
          })
        }
      }
    }
  }
  return out
}

// Build an SVG path identical to `polylineToRoundedSvg(points, cornerRadius)`
// EXCEPT: whenever a straight segment passes through one of `hopPoints`, the
// straight section is broken into [... pre-hop-line] → semicircular arc over
// the crossing → [post-hop-line ...].
//
// Bulge direction (documented choice):
//   - Horizontal hop segment → arc bulges UP (negative Y).
//   - Vertical hop segment → arc bulges RIGHT (positive X).
// This is consistent regardless of segment traversal direction. Sweep flag
// is chosen so the arc always bulges on the same side: for horizontal hops
// the arc center is at (cx, cy), endpoints are (cx-r, cy) and (cx+r, cy),
// and we want the path to bow toward smaller Y → for a left→right traversal
// that's sweep=0 (ccw in SVG's y-down coordinate system); for right→left it
// flips to sweep=1. Same logic for vertical (bulge toward +X).
//
// Hop points that fall too close to a polyline corner are skipped on that
// edge — the corner-rounding arc already consumes the space and adding a
// hop bump inside the rounded corner produces visual garbage. A hop is
// considered "too close" if a hop arc would overlap the corner-rounding
// section of either adjacent vertex.
//
// Multiple hops on the same segment are sorted along the direction of
// travel and emitted in order.
export function injectHopArcsSvg(
  points: Position[],
  hopPoints: Position[],
  hopRadius: number,
  cornerRadius: number,
): string {
  if (points.length === 0) return ''
  if (points.length === 1) {
    const p = points[0]!
    return `M ${p.x} ${p.y}`
  }
  if (hopPoints.length === 0) {
    return polylineToRoundedSvg(points, cornerRadius)
  }

  // Bucket hop points by segment index. A hop point belongs to segment i
  // iff (points[i], points[i+1]) is a straight segment containing it
  // strictly in its interior.
  const hopsBySeg = new Map<number, Position[]>()
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    const orient = segmentOrientation(a, b)
    if (orient === 'diagonal') continue
    for (const hp of hopPoints) {
      if (orient === 'horizontal') {
        if (hp.y !== a.y) continue
        const lo = Math.min(a.x, b.x)
        const hi = Math.max(a.x, b.x)
        if (hp.x <= lo || hp.x >= hi) continue
      } else {
        if (hp.x !== a.x) continue
        const lo = Math.min(a.y, b.y)
        const hi = Math.max(a.y, b.y)
        if (hp.y <= lo || hp.y >= hi) continue
      }
      const arr = hopsBySeg.get(i) ?? []
      arr.push(hp)
      hopsBySeg.set(i, arr)
    }
  }

  if (hopsBySeg.size === 0) {
    return polylineToRoundedSvg(points, cornerRadius)
  }

  // Two-point polyline: emit M..L plus arcs along the single segment.
  if (points.length === 2) {
    const p0 = points[0]!
    const p1 = points[1]!
    const hops = (hopsBySeg.get(0) ?? []).slice()
    return emitSegmentWithHops(`M ${p0.x} ${p0.y}`, p0, p1, hops, hopRadius)
  }

  // General polyline: walk like polylineToRoundedSvg, but on each straight
  // segment splice in hop arcs. The corner-rounding logic from
  // polylineToRoundedSvg is reproduced here because we need to know the
  // effective "straight portion" of each segment (between the in-rounded
  // and out-rounded corner clearance) to safely place hops.

  let d = `M ${points[0]!.x} ${points[0]!.y}`

  // Compute, per vertex, the per-corner rounding radius (clamped by half
  // the adjacent segment lengths, matching polylineToRoundedSvg).
  const cornerR: number[] = new Array(points.length).fill(0)
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!
    const cur = points[i]!
    const next = points[i + 1]!
    const inLen = manhattan(prev, cur)
    const outLen = manhattan(cur, next)
    cornerR[i] = Math.max(0, Math.min(cornerRadius, inLen / 2, outLen / 2))
  }

  // For each segment i (from points[i] to points[i+1]), the effective
  // straight portion runs from (start ± cornerR[i] toward next) to
  // (end ∓ cornerR[i+1] toward prev). We emit:
  //   L to start-of-straight (if not already there)
  //   ...hop sequences...
  //   L to end-of-straight
  //   A corner-arc to start of next segment (handled at the i+1 boundary)

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    const orient = segmentOrientation(a, b)
    const inR = cornerR[i]! // rounding into start vertex (0 for endpoints)
    const outR = cornerR[i + 1]! // rounding out of end vertex (0 for endpoints)

    // Direction of travel as unit vector along this axis-aligned segment.
    const dx = Math.sign(b.x - a.x)
    const dy = Math.sign(b.y - a.y)

    // Effective straight start/end after corner-rounding clearance.
    const sx = a.x + dx * inR
    const sy = a.y + dy * inR
    const ex = b.x - dx * outR
    const ey = b.y - dy * outR

    const hopsRaw = hopsBySeg.get(i) ?? []

    // Filter hops that would fall inside the corner-rounding clearance of
    // either adjacent vertex. We need at least hopRadius of straight room
    // on each side of the hop center.
    const hops: Position[] = []
    for (const hp of hopsRaw) {
      if (orient === 'horizontal') {
        const lo = Math.min(sx, ex) + hopRadius
        const hi = Math.max(sx, ex) - hopRadius
        if (hp.x < lo || hp.x > hi) continue
      } else if (orient === 'vertical') {
        const lo = Math.min(sy, ey) + hopRadius
        const hi = Math.max(sy, ey) - hopRadius
        if (hp.y < lo || hp.y > hi) continue
      } else {
        continue
      }
      hops.push(hp)
    }

    if (hops.length === 0) {
      // No hops on this segment — just emit the straight line up to the
      // start of the next corner (or to b if this is the final segment).
      if (i === points.length - 2) {
        d += ` L ${b.x} ${b.y}`
      } else {
        d += ` L ${ex} ${ey}`
      }
    } else {
      // Sort hops along travel direction so we visit them in order.
      hops.sort((p, q) => {
        if (orient === 'horizontal') {
          return dx >= 0 ? p.x - q.x : q.x - p.x
        }
        return dy >= 0 ? p.y - q.y : q.y - p.y
      })

      let cursorX = a.x
      let cursorY = a.y
      for (const hp of hops) {
        // Move straight up to the start of the hop arc.
        if (orient === 'horizontal') {
          const arcStartX = hp.x - dx * hopRadius
          d += ` L ${arcStartX} ${hp.y}`
          // Bulge UP (toward smaller y). Sweep flag depends on direction
          // of travel: for left→right (dx=+1) the arc goes ccw in screen
          // space (sweep=0); for right→left (dx=-1) it goes cw (sweep=1)
          // to keep the bulge on the negative-y side.
          const arcEndX = hp.x + dx * hopRadius
          const sweep = dx >= 0 ? 0 : 1
          d += ` A ${hopRadius} ${hopRadius} 0 0 ${sweep} ${arcEndX} ${hp.y}`
          cursorX = arcEndX
          cursorY = hp.y
        } else {
          const arcStartY = hp.y - dy * hopRadius
          d += ` L ${hp.x} ${arcStartY}`
          // Bulge RIGHT (toward larger x). For top→bottom (dy=+1) sweep=1
          // (cw); for bottom→top (dy=-1) sweep=0 (ccw).
          const arcEndY = hp.y + dy * hopRadius
          const sweep = dy >= 0 ? 1 : 0
          d += ` A ${hopRadius} ${hopRadius} 0 0 ${sweep} ${hp.x} ${arcEndY}`
          cursorX = hp.x
          cursorY = arcEndY
        }
      }
      // After the last hop, continue straight to the segment's effective
      // end (or to b if final segment with no further corner-rounding).
      void cursorX
      void cursorY
      if (i === points.length - 2) {
        d += ` L ${b.x} ${b.y}`
      } else {
        d += ` L ${ex} ${ey}`
      }
    }

    // Corner-rounding arc into the next segment (only for interior corners).
    if (i < points.length - 2) {
      const nextVert = points[i + 1]!
      const after = points[i + 2]!
      const r = outR
      if (r === 0) {
        // Degenerate corner — no arc, fall through; the next iteration's
        // initial "L to sx,sy" will just be at nextVert.
      } else {
        const outDx = Math.sign(after.x - nextVert.x)
        const outDy = Math.sign(after.y - nextVert.y)
        const outPx = nextVert.x + outDx * r
        const outPy = nextVert.y + outDy * r
        // Sweep direction matches polylineToRoundedSvg.
        const cross = dx * outDy - dy * outDx
        const sweep = cross > 0 ? 1 : 0
        d += ` A ${r} ${r} 0 0 ${sweep} ${outPx} ${outPy}`
      }
    }
  }

  return d
}

// Helper for the 2-point polyline case in injectHopArcsSvg. Walks the hops
// in travel order and emits L/A pairs.
function emitSegmentWithHops(
  prefix: string,
  a: Position,
  b: Position,
  hops: Position[],
  hopRadius: number,
): string {
  const orient = segmentOrientation(a, b)
  if (orient === 'diagonal' || hops.length === 0) {
    return `${prefix} L ${b.x} ${b.y}`
  }
  const dx = Math.sign(b.x - a.x)
  const dy = Math.sign(b.y - a.y)
  hops.sort((p, q) => {
    if (orient === 'horizontal') return dx >= 0 ? p.x - q.x : q.x - p.x
    return dy >= 0 ? p.y - q.y : q.y - p.y
  })
  let d = prefix
  for (const hp of hops) {
    if (orient === 'horizontal') {
      const arcStartX = hp.x - dx * hopRadius
      const arcEndX = hp.x + dx * hopRadius
      const sweep = dx >= 0 ? 0 : 1
      d += ` L ${arcStartX} ${hp.y}`
      d += ` A ${hopRadius} ${hopRadius} 0 0 ${sweep} ${arcEndX} ${hp.y}`
    } else {
      const arcStartY = hp.y - dy * hopRadius
      const arcEndY = hp.y + dy * hopRadius
      const sweep = dy >= 0 ? 1 : 0
      d += ` L ${hp.x} ${arcStartY}`
      d += ` A ${hopRadius} ${hopRadius} 0 0 ${sweep} ${hp.x} ${arcEndY}`
    }
  }
  d += ` L ${b.x} ${b.y}`
  return d
}
