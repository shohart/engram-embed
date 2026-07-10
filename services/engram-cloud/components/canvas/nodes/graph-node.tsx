'use client'

import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { cn } from '@/lib/utils'
import {
  HelpCircle,
  MessageSquare,
  Database,
  FileText,
  Lightbulb,
  CheckCircle2,
  StickyNote,
  Shield,
} from 'lucide-react'

export interface GraphNodeData {
  nodeType: string
  label: string
  body?: string | null
  status: string
  confidence?: number | null
  createdByType: string
  metadata?: Record<string, unknown>
}

const TYPE_CONFIG: Record<
  string,
  { icon: typeof HelpCircle; label: string; border: string; badge: string; bg: string }
> = {
  inquiry: {
    icon: HelpCircle,
    label: 'Inquiry',
    border: 'border-mint/50',
    badge: 'bg-mint/15 text-mint',
    bg: 'bg-mint/[0.04]',
  },
  answer: {
    icon: MessageSquare,
    label: 'Answer',
    border: 'border-accent/60',
    badge: 'bg-accent-muted text-accent',
    bg: 'bg-accent/[0.06]',
  },
  source: {
    icon: Database,
    label: 'Source',
    border: 'border-border',
    badge: 'bg-overlay-1/[0.08] text-cream-gray',
    bg: 'bg-overlay-1/[0.02]',
  },
  evidence_chunk: {
    icon: FileText,
    label: 'Evidence',
    border: 'border-node-evidence/40',
    badge: 'bg-node-evidence/15 text-node-evidence-fg',
    bg: 'bg-node-evidence/[0.04]',
  },
  truth: {
    icon: Lightbulb,
    label: 'Claim',
    border: 'border-node-truth/40',
    badge: 'bg-node-truth/15 text-node-truth-fg',
    bg: 'bg-node-truth/[0.04]',
  },
  decision: {
    icon: CheckCircle2,
    label: 'Decision',
    border: 'border-cream-dim/40',
    badge: 'bg-overlay-1/[0.08] text-cream-gray',
    bg: 'bg-overlay-1/[0.02]',
  },
  annotation: {
    icon: StickyNote,
    label: 'Note',
    border: 'border-warning/40',
    badge: 'bg-warning/15 text-node-annotation-fg',
    bg: 'bg-warning/[0.04]',
  },
  policy: {
    icon: Shield,
    label: 'Policy',
    border: 'border-cream-dim/30',
    badge: 'bg-overlay-1/[0.06] text-cream-dim',
    bg: 'bg-overlay-1/[0.02]',
  },
}

const STATUS_DOT: Record<string, string> = {
  active: 'bg-mint',
  proposed: 'bg-warning',
  needs_review: 'bg-warning',
  disputed: 'bg-c-red',
  deprecated: 'bg-cream-dim',
  superseded: 'bg-cream-dim',
  rejected: 'bg-c-red',
}

function GraphNodeComponent({ data, selected }: NodeProps & { data: GraphNodeData }) {
  const config = TYPE_CONFIG[data.nodeType] ?? TYPE_CONFIG.source!
  const Icon = config.icon
  const isSuperseded = data.status === 'superseded'

  return (
    <div
      className={cn(
        'group/node min-w-[200px] max-w-[280px] border px-4 py-3',
        config.border,
        config.bg,
        selected && 'ring-1 ring-mint/60',
        isSuperseded && 'opacity-50 [&_p]:line-through',
      )}
    >
      {/* Connection handles. Idle they're invisible (opacity-0) to keep the
          card clean; on hover or selection they fade in so users discover
          where to drag-connect from. Bumped to 10x10 so the click target is
          easier to hit than the routing-only 8x8 dot used previously. */}
      <Handle
        id="top"
        type="source"
        position={Position.Top}
        className="!h-2.5 !w-2.5 !border-border !bg-cream-dim opacity-0 transition-opacity duration-150 group-hover/node:opacity-100 data-[selected=true]:opacity-100"
        data-selected={selected}
      />
      <Handle
        id="right"
        type="source"
        position={Position.Right}
        className="!h-2.5 !w-2.5 !border-border !bg-cream-dim opacity-0 transition-opacity duration-150 group-hover/node:opacity-100 data-[selected=true]:opacity-100"
        data-selected={selected}
      />
      <Handle
        id="bottom"
        type="source"
        position={Position.Bottom}
        className="!h-2.5 !w-2.5 !border-border !bg-cream-dim opacity-0 transition-opacity duration-150 group-hover/node:opacity-100 data-[selected=true]:opacity-100"
        data-selected={selected}
      />
      <Handle
        id="left"
        type="source"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !border-border !bg-cream-dim opacity-0 transition-opacity duration-150 group-hover/node:opacity-100 data-[selected=true]:opacity-100"
        data-selected={selected}
      />

      <div className="flex items-center justify-between gap-2">
        <span className={cn('inline-flex items-center gap-1 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.12em]', config.badge)}>
          <Icon className="h-2.5 w-2.5" />
          {config.label}
        </span>
        <div className="flex items-center gap-1.5">
          {data.createdByType === 'user' && (
            <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-warning">manual</span>
          )}
          {data.status !== 'active' && (
            <span className="flex items-center gap-1 font-mono text-[8px] uppercase tracking-[0.1em] text-cream-dim">
              <span className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT[data.status] ?? 'bg-cream-dim')} />
              {data.status}
            </span>
          )}
        </div>
      </div>

      <p className="mt-2 text-[13px] leading-[1.4] text-cream-bright line-clamp-3">
        {data.label}
      </p>

      {data.confidence != null && (
        <div className="mt-2 font-mono text-[10px] text-cream-dim">
          {Math.round(data.confidence * 100)}% confidence
        </div>
      )}

    </div>
  )
}

export const GraphNodeMemo = memo(GraphNodeComponent)
