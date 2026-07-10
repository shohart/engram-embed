'use client'

import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from '@xyflow/react'
import { cn } from '@/lib/utils'

export interface GraphEdgeData {
  edgeType: string
  status: string
  createdByType: string
  confidence?: number | null
  // Custom router output. When present, GraphEdge renders this path
  // directly instead of falling back to getSmoothStepPath. Computed in
  // truth-canvas.tsx using the helpers in lib/canvas/layout.ts so the path
  // can avoid obstacles, take a lane offset, etc.
  svgPath?: string | null
  labelPosition?: { x: number; y: number } | null
}

// SVG stroke accepts CSS rgb(var(...)) so edge colors flip cleanly between
// dark and light mode via the same tokens defined in app/globals.css.
// Kept as a function call rather than inline so React Flow's memoization of
// edges over data shape is unaffected.
const EDGE_COLORS: Record<string, string> = {
  retrieved_from: 'rgb(var(--c-node-evidence))',
  excerpt_of: 'rgb(var(--c-node-evidence))',
  supports: 'rgb(var(--c-mint))',
  contradicts: 'rgb(var(--c-red))',
  derived_from: 'rgb(var(--c-node-truth))',
  contributes_to: 'rgb(var(--c-mint))',
  supersedes: 'rgb(var(--c-cream-gray))',
  related_to: 'rgb(var(--c-cream-dim))',
  manually_connected: 'rgb(var(--c-warning))',
  manually_disconnected: 'rgb(var(--c-red))',
  rerouted_to: 'rgb(var(--c-warning))',
  approved_by: 'rgb(var(--c-mint))',
  rejected_by: 'rgb(var(--c-red))',
}

const EDGE_LABELS: Record<string, string> = {
  retrieved_from: 'retrieved',
  excerpt_of: 'excerpt',
  supports: 'supports',
  contradicts: 'contradicts',
  derived_from: 'derived',
  contributes_to: 'contributes',
  supersedes: 'supersedes',
  related_to: 'related',
  manually_connected: 'connected',
  manually_disconnected: 'disconnected',
  rerouted_to: 'rerouted',
  approved_by: 'approved',
  rejected_by: 'rejected',
}

// Plain-English tooltip copy, one line each. The title is the readable name
// of the relation; the body explains what the line means without jargon. A
// status override (removed / needs_review / disputed) takes precedence over
// edgeType because the line is recolored to match the status.
const EDGE_TOOLTIPS: Record<string, { title: string; body: string }> = {
  retrieved_from: { title: 'Retrieved from', body: 'This evidence was pulled from the source.' },
  excerpt_of: { title: 'Excerpt of', body: 'A passage taken directly from the source.' },
  supports: { title: 'Supports', body: 'This evidence backs up the claim.' },
  contradicts: { title: 'Contradicts', body: 'This evidence argues against the claim.' },
  derived_from: { title: 'Derived from', body: 'This claim was reasoned from the parent.' },
  contributes_to: { title: 'Contributes to', body: 'This claim helps form the final answer.' },
  supersedes: { title: 'Supersedes', body: 'This connection replaces an older one.' },
  related_to: { title: 'Related', body: 'A loose association between these two nodes.' },
  manually_connected: { title: 'Manually connected', body: 'A reviewer added this link by hand.' },
  manually_disconnected: { title: 'Manually disconnected', body: 'A reviewer removed this link by hand.' },
  rerouted_to: { title: 'Rerouted', body: 'This connection was redirected to a new target.' },
  approved_by: { title: 'Approved', body: 'A reviewer confirmed this connection.' },
  rejected_by: { title: 'Rejected', body: 'A reviewer rejected this connection.' },
}

const STATUS_TOOLTIPS: Record<string, { title: string; body: string }> = {
  removed: { title: 'Deprecated', body: 'This connection is no longer counted in the answer.' },
  needs_review: { title: 'Needs review', body: 'A reviewer must confirm or reject this connection.' },
  disputed: { title: 'Disputed', body: 'Reviewers disagree about this connection.' },
}

const HOVER_DELAY_MS = 2000

function GraphEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps & { data: GraphEdgeData }) {
  // If our custom router computed a path, use it. Otherwise fall back to
  // smooth-step so this edge type still renders for any code path that
  // hasn't been migrated yet (tests, dev fixtures, etc).
  const customPath = data.svgPath ?? null
  const [smoothPath, smoothLabelX, smoothLabelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 20,
  })
  const edgePath = customPath ?? smoothPath
  const labelX = data.labelPosition?.x ?? smoothLabelX
  const labelY = data.labelPosition?.y ?? smoothLabelY

  const color = EDGE_COLORS[data.edgeType] ?? 'rgb(var(--c-cream-dim))'
  const isRemoved = data.status === 'removed'
  const isManual = data.createdByType === 'user'
  const isNeedsReview = data.status === 'needs_review'
  const isDisputed = data.status === 'disputed'

  const [tooltipVisible, setTooltipVisible] = useState(false)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const onPointerEnter = useCallback(() => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(() => setTooltipVisible(true), HOVER_DELAY_MS)
  }, [])

  const onPointerLeave = useCallback(() => {
    if (hoverTimer.current) {
      clearTimeout(hoverTimer.current)
      hoverTimer.current = null
    }
    setTooltipVisible(false)
  }, [])

  useEffect(() => () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
  }, [])

  const tooltip =
    (isRemoved && STATUS_TOOLTIPS.removed) ||
    (isNeedsReview && STATUS_TOOLTIPS.needs_review) ||
    (isDisputed && STATUS_TOOLTIPS.disputed) ||
    EDGE_TOOLTIPS[data.edgeType] ||
    null

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: isNeedsReview
            ? 'rgb(var(--c-warning))'
            : isDisputed
            ? 'rgb(var(--c-red))'
            : color,
          strokeWidth: selected ? 2 : isNeedsReview ? 1 : 1.5,
          strokeDasharray: isRemoved
            ? '6 4'
            : isNeedsReview
            ? '2 3'
            : isManual
            ? '4 2'
            : undefined,
          opacity: isRemoved ? 0.3 : isNeedsReview ? 0.6 : 1,
          fill: 'none',
        }}
      />
      {/* Invisible widened hit-path so hover registers on thin strokes
        without changing the visible line. */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        style={{ pointerEvents: 'stroke' }}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
      />
      {tooltip && (
        <EdgeLabelRenderer>
          <div
            role="tooltip"
            data-testid={`edge-tooltip-${id}`}
            aria-hidden={!tooltipVisible}
            style={{
              position: 'absolute',
              transform: `translate(-50%, calc(-100% - 8px)) translate(${labelX}px,${labelY}px)`,
              pointerEvents: 'none',
            }}
            className={cn(
              'nodrag nopan max-w-[220px] border bg-background px-2.5 py-1.5 text-[11px] leading-snug shadow-md transition-opacity duration-200 ease-out',
              isRemoved || isDisputed
                ? 'border-c-red/40'
                : isNeedsReview
                ? 'border-warning/40'
                : 'border-border-2',
              tooltipVisible ? 'opacity-100' : 'opacity-0',
            )}
          >
            <div
              className={cn(
                'font-mono text-[10px] uppercase tracking-[0.08em]',
                isRemoved || isDisputed
                  ? 'text-c-red'
                  : isNeedsReview
                  ? 'text-warning'
                  : 'text-cream-bright',
              )}
            >
              {tooltip.title}
            </div>
            <div className="mt-0.5 text-cream-gray">{tooltip.body}</div>
          </div>
        </EdgeLabelRenderer>
      )}
      {(selected || isNeedsReview) && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: 'all',
            }}
            className="nodrag nopan"
          >
            <span
              className={cn(
                'inline-block border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em]',
                isRemoved
                  ? 'border-border bg-background text-cream-dim line-through'
                  : isNeedsReview
                  ? 'border-warning/40 bg-warning/10 text-warning'
                  : 'border-border bg-background text-cream-gray',
              )}
            >
              {isNeedsReview && !selected
                ? 'needs review'
                : EDGE_LABELS[data.edgeType] ?? data.edgeType}
            </span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

export const GraphEdgeMemo = memo(GraphEdgeComponent)
