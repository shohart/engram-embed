'use client'

import React, { useCallback, useMemo, useState, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  useReactFlow,
  ReactFlowProvider,
  type Node,
  type Edge,
  type OnSelectionChangeParams,
  type Connection,
  BackgroundVariant,
  ConnectionMode,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import dagre from '@dagrejs/dagre'
import { GraphNodeMemo, type GraphNodeData } from './nodes/graph-node'
import { GraphEdgeMemo, type GraphEdgeData } from './edges/graph-edge'
import { InspectorDrawer } from './inspector-drawer'
import { CanvasToolbar } from './canvas-toolbar'
import { EdgeCreationModal } from './edge-creation-modal'
import { AnnotationModal } from './annotation-modal'
import { MergeModal } from './merge-modal'
import { SplitModal } from './split-modal'
import { RerouteModal } from './reroute-modal'
import { DeveloperViewDrawer } from './developer-view-drawer'
import { ContextMenu } from './context-menu'
import {
  buildNodeMenuItems,
  buildEdgeMenuItems,
  type MenuActionKind,
} from '@/lib/canvas/context-menu-items'
import {
  DEFAULT_NODE_W,
  DEFAULT_NODE_H,
  COLLISION_PADDING,
  OBSTACLE_PADDING,
  CORNER_RADIUS,
  HOP_RADIUS,
  resolveCollisions,
  pickBestHandles,
  routeManhattan,
  assignLane,
  laneOffsetPx,
  rectFromPosition,
  padRect,
  handlePoint,
  findEdgeCrossings,
  injectHopArcsSvg,
  polylineToRoundedSvg,
  type Dims,
  type Position,
  type Rect,
  type Side,
} from '@/lib/canvas/layout'

interface RawNode {
  id: string
  type: string
  label: string
  body?: string | null
  status: string
  confidence?: number | null
  createdBy: string
  createdByType: string
  metadata?: Record<string, unknown>
  createdAt: string | null
  updatedAt: string | null
}

interface RawEdge {
  id: string
  sourceNodeId: string
  targetNodeId: string
  type: string
  status: string
  confidence?: number | null
  createdBy: string
  createdByType: string
  metadata?: Record<string, unknown>
  createdAt: string | null
  updatedAt: string | null
}

interface Layout {
  nodePositions: Record<string, { x: number; y: number }>
  zoom: number
  panX: number
  panY: number
}

interface TruthCanvasProps {
  inquiryId: string
  nodes: RawNode[]
  edges: RawEdge[]
  layout: Layout | null
  onGraphChange?: () => void
  /**
   * Cross-pane selection. When set, the canvas highlights this node and pans
   * to fit it. Driven by the left rail / change-history table in the parent.
   */
  focusedNodeId?: string | null
  /**
   * Notifies the parent when the user picks a node directly on the canvas,
   * so the rail/history table can highlight the matching row in sync.
   */
  onFocusNode?: (id: string | null) => void
  /**
   * When false, the canvas is read-only: toolbar mutation buttons are
   * hidden, edge creation by drag is disabled, and the inspector drawer
   * does not show the Correct / Dispute / Approve / Remove actions.
   * Defaults to true to keep existing callers behavior-compatible.
   */
  canEdit?: boolean
}

const nodeTypes = { graphNode: GraphNodeMemo }
const edgeTypes = { graphEdge: GraphEdgeMemo }

function autoLayout(
  nodes: RawNode[],
  edges: RawEdge[],
): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {}
  if (nodes.length === 0) return positions

  const NODE_W = DEFAULT_NODE_W
  const NODE_H = DEFAULT_NODE_H

  // Empty-graph fallback: stack vertically so disconnected nodes render.
  if (edges.length === 0) {
    nodes.forEach((n, i) => {
      positions[n.id] = { x: 0, y: i * (NODE_H + 80) }
    })
    return positions
  }

  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'TB', ranksep: 80, nodesep: 80 })
  g.setDefaultEdgeLabel(() => ({}))

  for (const n of nodes) {
    g.setNode(n.id, { width: NODE_W, height: NODE_H })
  }

  const nodeIds = new Set(nodes.map((n) => n.id))
  for (const e of edges) {
    // Skip edges referencing nodes outside our node set; dagre would crash.
    if (!nodeIds.has(e.sourceNodeId) || !nodeIds.has(e.targetNodeId)) continue
    g.setEdge(e.sourceNodeId, e.targetNodeId)
  }

  dagre.layout(g)

  for (const n of nodes) {
    const dn = g.node(n.id)
    if (!dn) continue
    // dagre returns node center; react-flow uses top-left.
    positions[n.id] = { x: dn.x - NODE_W / 2, y: dn.y - NODE_H / 2 }
  }

  return positions
}

// Read ?debug=routing once at module load. Reading on every render would
// thrash; reading on mount only is fine for a dev-only diagnostic.
function readDebugMode(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const params = new URLSearchParams(window.location.search)
    return params.get('debug') === 'routing'
  } catch {
    return false
  }
}

// Custom-routed edge data: handles + svg path + label position.
interface RoutedEdgePayload {
  sourceHandle: Side
  targetHandle: Side
  svgPath: string
  labelPosition: Position
}

// Compute, for every visible edge, the best handle pair + routed path +
// lane offset. Pure function — given positions/dims/edges, returns a map.
// Memoizable in the caller; recomputed whenever positions or dims change.
//
// Three passes:
//   1. Per-edge routing — pick handles, get polyline + lane offset.
//   2. Crossing detection — pairwise scan all polylines for perpendicular
//      crossings; deterministically assign upper vs lower per crossing.
//   3. Path synthesis — for upper-edges at crossings, inject hop arcs into
//      the SVG path; others get plain rounded-corner SVG.
function computeEdgeRoutes(
  nodeIds: string[],
  positions: Record<string, Position>,
  dimsByNode: Record<string, Dims>,
  edges: RawEdge[],
): Record<string, RoutedEdgePayload> {
  const result: Record<string, RoutedEdgePayload> = {}

  // Precompute padded obstacle rects per node id so we don't rebuild them
  // for every (edge × side combo) inner loop.
  const obstacleRectByNode: Record<string, Rect> = {}
  for (const id of nodeIds) {
    const pos = positions[id]
    const dims = dimsByNode[id]
    if (!pos || !dims) continue
    obstacleRectByNode[id] = padRect(
      rectFromPosition(pos, dims),
      OBSTACLE_PADDING,
    )
  }

  // Pass 1: route every edge, remembering the raw polyline so we can do
  // crossing detection in pass 2.
  interface Routed {
    sourceHandle: Side
    targetHandle: Side
    points: Position[]
    labelPosition: Position
  }
  const routedByEdge: Record<string, Routed> = {}

  for (const e of edges) {
    const sp = positions[e.sourceNodeId]
    const tp = positions[e.targetNodeId]
    const sd = dimsByNode[e.sourceNodeId]
    const td = dimsByNode[e.targetNodeId]
    if (!sp || !tp || !sd || !td) continue

    // Obstacles = every other node's padded rect.
    const obstacles: Rect[] = []
    for (const id of nodeIds) {
      if (id === e.sourceNodeId || id === e.targetNodeId) continue
      const r = obstacleRectByNode[id]
      if (r) obstacles.push(r)
    }

    const { sourceHandle, targetHandle } = pickBestHandles(
      sp,
      sd,
      tp,
      td,
      obstacles,
    )

    // Lane offset is keyed by (source, target, sourceHandle) so parallel
    // edges fan out instead of overlapping. Mixed in edge.id to break ties
    // between truly-parallel edges (rare but possible: contradicts +
    // supersedes between the same pair of claims).
    const lane = assignLane(e.id, e.sourceNodeId, e.targetNodeId, sourceHandle)
    const offset = laneOffsetPx(lane)

    const sHandle = handlePoint(sp, sd, sourceHandle)
    const tHandle = handlePoint(tp, td, targetHandle)
    const routed = routeManhattan(
      sHandle,
      sourceHandle,
      tHandle,
      targetHandle,
      obstacles,
      offset,
    )

    // Label sits at the midpoint of the routed polyline (midpoint by
    // segment length, not by point count — feels more centered when the
    // path has a long horizontal leg and short vertical jog).
    const labelPosition = midpointOfPolyline(routed.points)

    routedByEdge[e.id] = {
      sourceHandle,
      targetHandle,
      points: routed.points,
      labelPosition,
    }
  }

  // Pass 2: detect crossings. For each crossing, the upper edge picks up a
  // hop point. Upper/lower is decided by lexicographic edge id (min = lower,
  // max = upper) — see findEdgeCrossings.
  const polylines: Record<string, Position[]> = {}
  for (const [id, r] of Object.entries(routedByEdge)) {
    polylines[id] = r.points
  }
  const crossings = findEdgeCrossings(polylines)
  const hopPointsByEdge: Record<string, Position[]> = {}
  for (const c of crossings) {
    const arr = hopPointsByEdge[c.upperEdgeId] ?? []
    arr.push(c.point)
    hopPointsByEdge[c.upperEdgeId] = arr
  }

  // Pass 3: synthesize the final SVG path per edge. Edges that are upper
  // at at least one crossing get hop-arc injection; the rest get plain
  // rounded-corner SVG (matches the prior behavior exactly).
  for (const [id, r] of Object.entries(routedByEdge)) {
    const hopPoints = hopPointsByEdge[id]
    const svgPath = hopPoints && hopPoints.length > 0
      ? injectHopArcsSvg(r.points, hopPoints, HOP_RADIUS, CORNER_RADIUS)
      : polylineToRoundedSvg(r.points, CORNER_RADIUS)
    result[id] = {
      sourceHandle: r.sourceHandle,
      targetHandle: r.targetHandle,
      svgPath,
      labelPosition: r.labelPosition,
    }
  }

  return result
}

function midpointOfPolyline(points: Position[]): Position {
  if (points.length === 0) return { x: 0, y: 0 }
  if (points.length === 1) return points[0]!
  let total = 0
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    total += Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
  }
  const half = total / 2
  let acc = 0
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    const segLen = Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
    if (acc + segLen >= half) {
      const t = segLen === 0 ? 0 : (half - acc) / segLen
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
    }
    acc += segLen
  }
  return points[points.length - 1]!
}

// Reads theme color tokens off the live :root CSS variables. React Flow's
// Background/MiniMap accept raw color strings, not CSS variables, so we
// resolve them with getComputedStyle and re-read whenever the .dark class
// flips on <html> (the theme toggle keeps that in sync).
function useCanvasThemeColors() {
  const [colors, setColors] = useState({
    dot: 'rgb(42 42 42)',
    miniMapNode: 'rgb(42 42 42)',
    miniMapMask: 'rgba(17, 17, 17, 0.85)',
    debugStroke: 'rgb(196 163 90)',
  })

  useEffect(() => {
    const read = () => {
      const cs = getComputedStyle(document.documentElement)
      const border = cs.getPropertyValue('--c-border').trim() || '42 42 42'
      const bg = cs.getPropertyValue('--c-bg').trim() || '17 17 17'
      const warning = cs.getPropertyValue('--c-warning').trim() || '196 163 90'
      setColors({
        dot: `rgb(${border})`,
        miniMapNode: `rgb(${border})`,
        miniMapMask: `rgba(${bg.replace(/ /g, ', ')}, 0.85)`,
        debugStroke: `rgb(${warning})`,
      })
    }
    read()
    const obs = new MutationObserver(read)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => obs.disconnect()
  }, [])

  return colors
}

function TruthCanvasInner({
  inquiryId,
  nodes: rawNodes,
  edges: rawEdges,
  layout,
  onGraphChange,
  focusedNodeId,
  onFocusNode,
  canEdit = true,
}: TruthCanvasProps) {
  const { fitView, setCenter } = useReactFlow()
  const router = useRouter()
  const themeColors = useCanvasThemeColors()

  // Saved positions take priority over the auto-laid-out ones; collision
  // resolution then nudges anything that visually overlaps. The set of ids
  // that the user has explicitly placed are "pinned" — we'd rather move an
  // auto-placed neighbour than a user-placed one when resolving overlap.
  const savedPositionIds = useMemo(
    () => new Set(Object.keys(layout?.nodePositions ?? {})),
    [layout],
  )

  const basePositions = useMemo(
    () => ({ ...autoLayout(rawNodes, rawEdges), ...(layout?.nodePositions ?? {}) }),
    [layout, rawNodes, rawEdges],
  )

  // Measured dimensions per node (React Flow fills `node.measured` after
  // the first paint). Until then we fall back to DEFAULT_NODE_W / _H so the
  // first render still gets sensible routing instead of empty bounding boxes.
  const [measuredDims, setMeasuredDims] = useState<Record<string, Dims>>({})

  const dimsByNode = useMemo<Record<string, Dims>>(() => {
    const out: Record<string, Dims> = {}
    for (const n of rawNodes) {
      out[n.id] = measuredDims[n.id] ?? { w: DEFAULT_NODE_W, h: DEFAULT_NODE_H }
    }
    return out
  }, [rawNodes, measuredDims])

  const nodeIds = useMemo(() => rawNodes.map((n) => n.id), [rawNodes])

  // Collision-resolved positions. Saved positions are passed as "pinned"
  // so we prefer to push the auto-placed neighbours when there's overlap.
  // Note: we do NOT persist these adjusted positions — they are render-only.
  const resolvedPositions = useMemo(
    () => resolveCollisions(nodeIds, basePositions, dimsByNode, {
      padding: COLLISION_PADDING,
      pinned: savedPositionIds,
    }),
    [nodeIds, basePositions, dimsByNode, savedPositionIds],
  )

  const [showRemovedEdges, setShowRemovedEdges] = useState(false)
  const [showSystemEdges, setShowSystemEdges] = useState(true)
  const [showManualEdges, setShowManualEdges] = useState(true)
  const [edgeModalOpen, setEdgeModalOpen] = useState(false)
  const [annotationModalOpen, setAnnotationModalOpen] = useState(false)
  const [pendingConnection, setPendingConnection] = useState<Connection | null>(null)
  const [developerViewOpen, setDeveloperViewOpen] = useState(false)
  const pendingResetRef = useRef(false)
  // Phase 6a mutation modals — each holds the id of the node/edge being
  // operated on (or null when closed). Only one is open at a time.
  const [mergeSourceId, setMergeSourceId] = useState<string | null>(null)
  const [splitSourceId, setSplitSourceId] = useState<string | null>(null)
  const [rerouteEdgeId, setRerouteEdgeId] = useState<string | null>(null)
  // Read once on mount; URL query params are stable for a session.
  const [debugRouting] = useState(() => readDebugMode())

  const initialNodes: Node[] = useMemo(
    () =>
      rawNodes.map((n) => ({
        id: n.id,
        type: 'graphNode',
        position: resolvedPositions[n.id] ?? { x: 0, y: 0 },
        data: {
          nodeType: n.type,
          label: n.label,
          body: n.body,
          status: n.status,
          confidence: n.confidence,
          createdByType: n.createdByType,
          metadata: n.metadata,
        } satisfies GraphNodeData,
      })),
    [rawNodes, resolvedPositions],
  )

  const filteredRawEdges = useMemo(() => {
    return rawEdges.filter((e) => {
      if (e.status === 'removed' && !showRemovedEdges) return false
      if (e.createdByType === 'system' && !showSystemEdges) return false
      if (e.createdByType === 'user' && !showManualEdges) return false
      return true
    })
  }, [rawEdges, showRemovedEdges, showSystemEdges, showManualEdges])

  // Build initial edges with routed paths so the first render doesn't show
  // straight diagonals while React Flow's effect cycle catches up.
  const initialEdges: Edge[] = useMemo(() => {
    const routes = computeEdgeRoutes(
      nodeIds,
      resolvedPositions,
      dimsByNode,
      filteredRawEdges,
    )
    return filteredRawEdges.map((e) => {
      const route = routes[e.id]
      return {
        id: e.id,
        source: e.sourceNodeId,
        target: e.targetNodeId,
        sourceHandle: route?.sourceHandle,
        targetHandle: route?.targetHandle,
        type: 'graphEdge',
        data: {
          edgeType: e.type,
          status: e.status,
          createdByType: e.createdByType,
          confidence: e.confidence,
          svgPath: route?.svgPath ?? null,
          labelPosition: route?.labelPosition ?? null,
        } satisfies GraphEdgeData,
      }
    })
  }, [filteredRawEdges, nodeIds, resolvedPositions, dimsByNode])

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)

  // When the upstream node list / positions change (filter toggles, layout
  // reload), reconcile node state without clobbering whatever React Flow
  // has been holding live during drag (positions take priority from the
  // current state if they exist).
  useEffect(() => {
    setNodes((current) => {
      // Reset flow: take the freshly-laid-out positions wholesale instead of
      // preserving whatever the user had dragged to. Cleared after one use.
      if (pendingResetRef.current) {
        pendingResetRef.current = false
        return initialNodes
      }
      // Default: preserve drag positions across non-position re-renders
      // (e.g. edge-filter toggles, server data refreshes).
      const positionByid = new Map(current.map((n) => [n.id, n.position]))
      return initialNodes.map((n) => {
        const existing = positionByid.get(n.id)
        return existing ? { ...n, position: existing } : n
      })
    })
  }, [initialNodes, setNodes])

  // Cross-pane selection: when the parent (rail click or history row click)
  // sets focusedNodeId, mark that node as selected on the canvas and pan to
  // fit it. Setting to null clears the canvas selection without panning.
  useEffect(() => {
    setNodes((current) =>
      current.map((n) => ({ ...n, selected: n.id === focusedNodeId })),
    )
    if (focusedNodeId) {
      // Pure pan to the node at the current zoom level. No fitView, no zoom
      // change — eliminates the inconsistency where some focus targets felt
      // like they zoomed while others only centered. Width/height fall back
      // to NODE_W / NODE_H when React Flow hasn't measured the actual card.
      const targetPos = resolvedPositions[focusedNodeId]
      if (!targetPos) return
      const dims = dimsByNode[focusedNodeId] ?? { w: DEFAULT_NODE_W, h: DEFAULT_NODE_H }
      const cx = targetPos.x + dims.w / 2
      const cy = targetPos.y + dims.h / 2
      const t = setTimeout(() => {
        setCenter(cx, cy, { zoom: 1.0, duration: 350 })
      }, 0)
      return () => clearTimeout(t)
    }
  }, [focusedNodeId, setNodes, setCenter, resolvedPositions, dimsByNode])

  // When the upstream edges change (filter toggled, server data refreshed),
  // reconcile the edges list. Preserve the live-routed svgPath / handles
  // for edges that are still present so we don't flash back to stale paths
  // built from pre-drag positions; only swap in the new metadata fields
  // that may have changed (status, type, etc).
  useEffect(() => {
    setEdges((current) => {
      const currentById = new Map(current.map((edge) => [edge.id, edge]))
      return initialEdges.map((next) => {
        const existing = currentById.get(next.id)
        if (!existing) return next
        const existingData = existing.data as unknown as GraphEdgeData | undefined
        const nextData = next.data as unknown as GraphEdgeData
        return {
          ...next,
          sourceHandle: existing.sourceHandle ?? next.sourceHandle,
          targetHandle: existing.targetHandle ?? next.targetHandle,
          data: {
            ...nextData,
            svgPath: existingData?.svgPath ?? nextData.svgPath,
            labelPosition: existingData?.labelPosition ?? nextData.labelPosition,
          } satisfies GraphEdgeData,
        }
      })
    })
  }, [initialEdges, setEdges])

  // Capture measured dimensions whenever any node's `measured` payload
  // changes. React Flow populates `node.measured` after layout/paint; we
  // mirror it into local state so the routing math can use the real card
  // size instead of the default 240x100.
  useEffect(() => {
    setMeasuredDims((prev) => {
      let changed = false
      const next = { ...prev }
      for (const n of nodes) {
        const m = n.measured
        if (!m || m.width == null || m.height == null) continue
        const existing = prev[n.id]
        if (existing && existing.w === m.width && existing.h === m.height) continue
        next[n.id] = { w: m.width, h: m.height }
        changed = true
      }
      return changed ? next : prev
    })
  }, [nodes])

  // Recompute edge routes whenever node positions (or measured dims) shift.
  // This is what gives us live re-routing during drag — handles re-snap to
  // the best side and the path re-routes around obstacles as the user moves
  // a node through the graph.
  useEffect(() => {
    const livePositions: Record<string, Position> = {}
    for (const n of nodes) {
      livePositions[n.id] = n.position
    }
    const liveDims: Record<string, Dims> = {}
    for (const n of nodes) {
      const m = n.measured
      liveDims[n.id] =
        m && m.width != null && m.height != null
          ? { w: m.width, h: m.height }
          : { w: DEFAULT_NODE_W, h: DEFAULT_NODE_H }
    }
    const liveNodeIds = nodes.map((n) => n.id)
    const visibleEdgeIds = new Set(filteredRawEdges.map((e) => e.id))

    setEdges((current) => {
      // Build the rawEdge list from the current edges array so we keep
      // edges that might be in flight (the filteredRawEdges memo lags
      // by one render under heavy churn).
      const rawById = new Map(filteredRawEdges.map((e) => [e.id, e]))
      const liveRawEdges: RawEdge[] = current
        .filter((edge) => visibleEdgeIds.has(edge.id))
        .map((edge) => rawById.get(edge.id))
        .filter((e): e is RawEdge => Boolean(e))

      const routes = computeEdgeRoutes(
        liveNodeIds,
        livePositions,
        liveDims,
        liveRawEdges,
      )

      let changed = false
      const next = current.map((edge) => {
        const route = routes[edge.id]
        if (!route) return edge
        const data = edge.data as unknown as GraphEdgeData | undefined
        if (
          edge.sourceHandle === route.sourceHandle &&
          edge.targetHandle === route.targetHandle &&
          data?.svgPath === route.svgPath
        ) {
          return edge
        }
        changed = true
        return {
          ...edge,
          sourceHandle: route.sourceHandle,
          targetHandle: route.targetHandle,
          data: {
            edgeType: data?.edgeType ?? '',
            status: data?.status ?? '',
            createdByType: data?.createdByType ?? '',
            confidence: data?.confidence,
            svgPath: route.svgPath,
            labelPosition: route.labelPosition,
          } satisfies GraphEdgeData,
        }
      })
      return changed ? next : current
    })
  }, [nodes, filteredRawEdges, setEdges])

  const [selectedNode, setSelectedNode] = useState<RawNode | null>(null)
  const [selectedEdge, setSelectedEdge] = useState<RawEdge | null>(null)
  // Right-click context menu state. Either `nodeId` xor `edgeId` is set;
  // null means the menu is closed. We store viewport-space coords (clientX
  // / clientY) and let the ContextMenu component clamp to viewport itself.
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    nodeId?: string
    edgeId?: string
  } | null>(null)

  const layoutSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const saveLayout = useCallback(
    (currentNodes: Node[]) => {
      if (layoutSaveTimer.current) clearTimeout(layoutSaveTimer.current)
      layoutSaveTimer.current = setTimeout(async () => {
        const nodePositions: Record<string, { x: number; y: number }> = {}
        for (const n of currentNodes) {
          nodePositions[n.id] = { x: n.position.x, y: n.position.y }
        }
        try {
          await fetch(`/api/inquiries/${inquiryId}/graph/layout`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nodePositions }),
          })
        } catch {
          // Layout save is best-effort
        }
      }, 500)
    },
    [inquiryId],
  )

  const onNodeDragStop = useCallback<(event: MouseEvent | TouchEvent, node: Node, nodes: Node[]) => void>(
    (_event, _node, allNodes) => {
      saveLayout(allNodes)
    },
    [saveLayout],
  )

  const handleResetLayout = useCallback(async () => {
    // One-click: clear this user's saved positions for the inquiry so dagre
    // re-runs from scratch. Doesn't touch nodes, edges, or events — just
    // tidies the on-screen arrangement back to the auto-laid-out view.
    try {
      await fetch(`/api/inquiries/${inquiryId}/graph/layout`, { method: 'DELETE' })
    } catch {
      // best-effort — server might already have no row to delete
    }
    pendingResetRef.current = true
    router.refresh()
    onGraphChange?.()
  }, [inquiryId, router, onGraphChange])

  const onSelectionChange = useCallback(
    ({ nodes: selNodes, edges: selEdges }: OnSelectionChangeParams) => {
      if (selNodes.length > 0) {
        const raw = rawNodes.find((n) => n.id === selNodes[0]!.id)
        setSelectedNode(raw ?? null)
        setSelectedEdge(null)
        setDeveloperViewOpen(false)
        onFocusNode?.(raw?.id ?? null)
      } else if (selEdges.length > 0) {
        const raw = rawEdges.find((e) => e.id === selEdges[0]!.id)
        setSelectedEdge(raw ?? null)
        setSelectedNode(null)
        setDeveloperViewOpen(false)
        onFocusNode?.(null)
      } else {
        setSelectedNode(null)
        setSelectedEdge(null)
        onFocusNode?.(null)
      }
    },
    [rawNodes, rawEdges, onFocusNode],
  )

  const openDeveloperView = useCallback(() => {
    setSelectedNode(null)
    setSelectedEdge(null)
    setDeveloperViewOpen(true)
  }, [])

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!canEdit) return // Viewers can't create edges.
      setPendingConnection(connection)
      setEdgeModalOpen(true)
    },
    [canEdit],
  )

  const closeInspector = useCallback(() => {
    setSelectedNode(null)
    setSelectedEdge(null)
  }, [])

  const handleEdgeAction = useCallback(
    async (edgeId: string, action: 'remove' | 'restore', reason?: string) => {
      const endpoint = `/api/inquiries/${inquiryId}/graph/edges/${edgeId}`
      if (action === 'remove') {
        const url = reason ? `${endpoint}?reason=${encodeURIComponent(reason)}` : endpoint
        await fetch(url, { method: 'DELETE' })
      } else {
        await fetch(endpoint, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'active', reason }),
        })
      }
      onGraphChange?.()
    },
    [inquiryId, onGraphChange],
  )

  const handleNodeStatusChange = useCallback(
    async (nodeId: string, status: string, reason?: string) => {
      await fetch(`/api/inquiries/${inquiryId}/graph/nodes/${nodeId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reason }),
      })
      onGraphChange?.()
    },
    [inquiryId, onGraphChange],
  )

  const handleNodeContentChange = useCallback(
    async (_nodeId: string, _label: string, _body: string | null) => {
      // PRD addendum §1: claim text is never silently mutated. The inspector
      // now POSTs to .../correct directly, which preserves the original and
      // creates a corrected replacement. This callback just bubbles a refresh.
      onGraphChange?.()
    },
    [onGraphChange],
  )

  const handleEdgeCreated = useCallback(() => {
    setEdgeModalOpen(false)
    setPendingConnection(null)
    onGraphChange?.()
  }, [onGraphChange])

  // --- Context menu wiring ------------------------------------------------
  //
  // React Flow's onNodeContextMenu / onEdgeContextMenu fire with the native
  // MouseEvent + the clicked node/edge. We preventDefault on the native
  // event (otherwise the browser context menu pops up over ours) and stash
  // {x, y, nodeId|edgeId} so the menu can render. Closing the menu happens
  // via the ContextMenu component's own ESC/outside-click logic.

  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      event.preventDefault()
      setContextMenu({ x: event.clientX, y: event.clientY, nodeId: node.id })
    },
    [],
  )

  const onEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.preventDefault()
      setContextMenu({ x: event.clientX, y: event.clientY, edgeId: edge.id })
    },
    [],
  )

  const closeContextMenu = useCallback(() => setContextMenu(null), [])

  // Action dispatcher. Each MenuActionKind is mapped to either a fetch call
  // (same patterns as the inspector drawer) or a UI side-effect like
  // "open the inspector". After a successful mutation we call
  // onGraphChange?.() so the server-side authoritative state is re-fetched.
  const handleMenuAction = useCallback(
    async (action: MenuActionKind) => {
      if (!contextMenu) return
      const { nodeId, edgeId } = contextMenu

      // --- node actions -------------------------------------------------
      if (nodeId) {
        const rawNode = rawNodes.find((n) => n.id === nodeId)
        switch (action) {
          case 'dispute':
            await fetch(`/api/inquiries/${inquiryId}/graph/nodes/${nodeId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'disputed' }),
            })
            onGraphChange?.()
            return
          case 'approve':
            await fetch(`/api/inquiries/${inquiryId}/graph/nodes/${nodeId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'active' }),
            })
            onGraphChange?.()
            return
          case 'mark-needs-review':
            await fetch(`/api/inquiries/${inquiryId}/graph/nodes/${nodeId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'needs_review' }),
            })
            onGraphChange?.()
            return
          case 'correct':
            // Defer to the inspector — its correction form preserves the
            // original and creates a replacement, which is more involved
            // than a single PATCH and not worth re-implementing inline.
            if (rawNode) {
              setSelectedNode(rawNode)
              setSelectedEdge(null)
              setDeveloperViewOpen(false)
            }
            return
          case 'merge':
            setMergeSourceId(nodeId)
            return
          case 'split':
            setSplitSourceId(nodeId)
            return
          case 'regenerate-answer':
            await fetch(`/api/inquiries/${inquiryId}/regenerate-answer`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
            })
            onGraphChange?.()
            return
          case 'open-inspector':
            if (rawNode) {
              setSelectedNode(rawNode)
              setSelectedEdge(null)
              setDeveloperViewOpen(false)
            }
            return
          case 'copy-id':
            try {
              if (typeof navigator !== 'undefined' && navigator.clipboard) {
                await navigator.clipboard.writeText(nodeId)
              }
            } catch {
              // Clipboard API can throw if the document isn't focused or
              // the permission is denied — silent failure is fine here,
              // the user can read the ID from the inspector instead.
            }
            return
        }
      }

      // --- edge actions -------------------------------------------------
      if (edgeId) {
        switch (action) {
          case 'edge-remove':
            await fetch(`/api/inquiries/${inquiryId}/graph/edges/${edgeId}`, {
              method: 'DELETE',
            })
            onGraphChange?.()
            return
          case 'edge-restore':
            await fetch(`/api/inquiries/${inquiryId}/graph/edges/${edgeId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'active' }),
            })
            onGraphChange?.()
            return
          case 'edge-mark-needs-review':
            await fetch(`/api/inquiries/${inquiryId}/graph/edges/${edgeId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'needs_review' }),
            })
            onGraphChange?.()
            return
          case 'edge-mark-disputed':
            await fetch(`/api/inquiries/${inquiryId}/graph/edges/${edgeId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'disputed' }),
            })
            onGraphChange?.()
            return
          case 'edge-approve':
            await fetch(`/api/inquiries/${inquiryId}/graph/edges/${edgeId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'active' }),
            })
            onGraphChange?.()
            return
          case 'edge-reroute':
            setRerouteEdgeId(edgeId)
            return
          case 'edge-open-inspector': {
            const rawEdge = rawEdges.find((e) => e.id === edgeId)
            if (rawEdge) {
              setSelectedEdge(rawEdge)
              setSelectedNode(null)
              setDeveloperViewOpen(false)
            }
            return
          }
          case 'copy-id':
            try {
              if (typeof navigator !== 'undefined' && navigator.clipboard) {
                await navigator.clipboard.writeText(edgeId)
              }
            } catch {
              // see note above
            }
            return
        }
      }
    },
    [contextMenu, inquiryId, onGraphChange, rawNodes, rawEdges],
  )

  // Items for the currently-open menu — derived from the right-clicked
  // node or edge. Computed inline (not memoized) because contextMenu state
  // changes are rare and the function is cheap.
  const contextMenuItems = (() => {
    if (!contextMenu) return []
    if (contextMenu.nodeId) {
      const n = rawNodes.find((node) => node.id === contextMenu.nodeId)
      if (!n) return []
      return buildNodeMenuItems({ id: n.id, type: n.type, status: n.status })
    }
    if (contextMenu.edgeId) {
      const e = rawEdges.find((edge) => edge.id === contextMenu.edgeId)
      if (!e) return []
      return buildEdgeMenuItems({ id: e.id, status: e.status })
    }
    return []
  })()

  const handleAnnotationCreated = useCallback(() => {
    setAnnotationModalOpen(false)
    onGraphChange?.()
  }, [onGraphChange])

  // Build debug overlay rects (one per node) so future routing work has a
  // visual aid showing the obstacle padding the router sees. Default OFF —
  // only renders when ?debug=routing is in the URL.
  const debugObstacles = useMemo(() => {
    if (!debugRouting) return []
    const rects: { id: string; rect: Rect }[] = []
    for (const n of nodes) {
      const m = n.measured
      const dims =
        m && m.width != null && m.height != null
          ? { w: m.width, h: m.height }
          : { w: DEFAULT_NODE_W, h: DEFAULT_NODE_H }
      rects.push({
        id: n.id,
        rect: padRect(rectFromPosition(n.position, dims), OBSTACLE_PADDING),
      })
    }
    return rects
  }, [debugRouting, nodes])

  return (
    <div className="flex h-full">
      <div className="flex-1 relative">
        {/* Mobile-only banner: the React Flow canvas is a desktop-first
        visualization. At narrow widths nodes overlap and gestures are
        cramped. The graph still renders and can be pinch-zoomed; this
        nudges users to a wider screen for the real experience. */}
        <div
          className="pointer-events-none absolute left-2 right-2 top-2 z-20 border border-warning/40 bg-warning/15 px-3 py-2 text-[11px] leading-snug text-warning md:hidden"
          role="status"
          data-testid="canvas-mobile-banner"
        >
          Best viewed on a wider screen. Pinch to zoom; tap a node to inspect.
        </div>
        <CanvasToolbar
          showRemovedEdges={showRemovedEdges}
          showSystemEdges={showSystemEdges}
          showManualEdges={showManualEdges}
          onToggleRemovedEdges={() => setShowRemovedEdges((v) => !v)}
          onToggleSystemEdges={() => setShowSystemEdges((v) => !v)}
          onToggleManualEdges={() => setShowManualEdges((v) => !v)}
          onFitView={() => fitView({ padding: 0.3 })}
          onResetLayout={handleResetLayout}
          onAddAnnotation={() => setAnnotationModalOpen(true)}
          onStartEdgeCreation={() => setEdgeModalOpen(true)}
          onOpenDeveloperView={openDeveloperView}
          canEdit={canEdit}
        />

        <ReactFlow
          zoomOnDoubleClick={false}
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onSelectionChange={onSelectionChange}
          onConnect={onConnect}
          onNodeDragStop={onNodeDragStop}
          onNodeContextMenu={onNodeContextMenu}
          onEdgeContextMenu={onEdgeContextMenu}
          onPaneClick={closeContextMenu}
          connectionMode={ConnectionMode.Loose}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultViewport={layout ? { x: layout.panX, y: layout.panY, zoom: layout.zoom } : undefined}
          fitView
          fitViewOptions={{ padding: 0.3 }}
          minZoom={0.2}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
          className="bg-background"
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color={themeColors.dot} />
          {debugRouting && (
            <svg
              className="pointer-events-none absolute inset-0 z-10"
              style={{ overflow: 'visible' }}
            >
              {debugObstacles.map(({ id, rect }) => (
                <rect
                  key={id}
                  x={rect.x}
                  y={rect.y}
                  width={rect.w}
                  height={rect.h}
                  fill="none"
                  stroke={themeColors.debugStroke}
                  strokeWidth={1}
                  strokeDasharray="4 4"
                  opacity={0.4}
                />
              ))}
            </svg>
          )}
          <Controls
            showInteractive={false}
            className="!bg-background !border-border !shadow-none [&>button]:!bg-overlay-1/[0.03] [&>button]:!border-border [&>button]:!text-cream-dim [&>button:hover]:!bg-overlay-1/[0.08] [&>button:hover]:!text-cream-bright"
          />
          <MiniMap
            nodeColor={themeColors.miniMapNode}
            maskColor={themeColors.miniMapMask}
            className="!bg-surface-3 !border-border"
          />
        </ReactFlow>

        {edgeModalOpen && (
          <EdgeCreationModal
            inquiryId={inquiryId}
            sourceNodeId={pendingConnection?.source ?? null}
            targetNodeId={pendingConnection?.target ?? null}
            nodes={rawNodes}
            onCreated={handleEdgeCreated}
            onClose={() => { setEdgeModalOpen(false); setPendingConnection(null) }}
          />
        )}

        {annotationModalOpen && (
          <AnnotationModal
            inquiryId={inquiryId}
            onCreated={handleAnnotationCreated}
            onClose={() => setAnnotationModalOpen(false)}
          />
        )}

        {mergeSourceId && (
          <MergeModal
            inquiryId={inquiryId}
            sourceNodeId={mergeSourceId}
            nodes={rawNodes.map((n) => ({
              id: n.id,
              type: n.type,
              label: n.label,
              status: n.status,
            }))}
            onMerged={() => {
              setMergeSourceId(null)
              onGraphChange?.()
            }}
            onClose={() => setMergeSourceId(null)}
          />
        )}

        {splitSourceId && (
          <SplitModal
            inquiryId={inquiryId}
            sourceNodeId={splitSourceId}
            nodes={rawNodes.map((n) => ({ id: n.id, label: n.label }))}
            onSplit={() => {
              setSplitSourceId(null)
              onGraphChange?.()
            }}
            onClose={() => setSplitSourceId(null)}
          />
        )}

        {rerouteEdgeId && (() => {
          const edge = rawEdges.find((e) => e.id === rerouteEdgeId)
          if (!edge) return null
          return (
            <RerouteModal
              inquiryId={inquiryId}
              edge={{
                id: edge.id,
                type: edge.type,
                sourceNodeId: edge.sourceNodeId,
                targetNodeId: edge.targetNodeId,
              }}
              nodes={rawNodes.map((n) => ({
                id: n.id,
                type: n.type,
                label: n.label,
                status: n.status,
              }))}
              onRerouted={() => {
                setRerouteEdgeId(null)
                onGraphChange?.()
              }}
              onClose={() => setRerouteEdgeId(null)}
            />
          )
        })()}
      </div>

      {(selectedNode || selectedEdge) && (
        <InspectorDrawer
          inquiryId={inquiryId}
          selectedNode={selectedNode}
          selectedEdge={selectedEdge}
          onClose={closeInspector}
          onEdgeAction={handleEdgeAction}
          onNodeStatusChange={handleNodeStatusChange}
          onNodeContentChange={handleNodeContentChange}
          onRequestMerge={(id) => setMergeSourceId(id)}
          onRequestSplit={(id) => setSplitSourceId(id)}
          onRequestReroute={(id) => setRerouteEdgeId(id)}
          canEdit={canEdit}
        />
      )}

      {developerViewOpen && !selectedNode && !selectedEdge && (
        <DeveloperViewDrawer
          inquiryId={inquiryId}
          inquiryText={rawNodes.find((n) => n.type === 'inquiry')?.label ?? ''}
          onClose={() => setDeveloperViewOpen(false)}
        />
      )}

      {contextMenu && contextMenuItems.length > 0 && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={closeContextMenu}
          onSelect={handleMenuAction}
        />
      )}
    </div>
  )
}

export function TruthCanvas(props: TruthCanvasProps) {
  return (
    <ReactFlowProvider>
      <TruthCanvasInner {...props} />
    </ReactFlowProvider>
  )
}
