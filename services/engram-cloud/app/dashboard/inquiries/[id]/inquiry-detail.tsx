'use client'

import { useState, useCallback, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import {
  CircleDot,
  FileText,
  Lightbulb,
  MessageSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  User,
  Bot,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react'
import { cn, relativeTimeNullable } from '@/lib/utils'
import { INQUIRY_STATUS_STYLES, EVENT_ACTION_LABELS } from '@/lib/ui-constants'
import { TruthCanvas } from '@/components/canvas/truth-canvas'
import { EventDiffDrawer } from '@/components/event-diff-drawer'

// Action set we know how to revert. Mirrors REVERTABLE_ACTIONS in
// lib/revert-actions.ts; duplicated here so the table can render a hint
// without an extra round-trip per row.
const REVERTABLE_ACTIONS = new Set<string>([
  'claim_corrected',
  'truth_merged',
  'truth_split',
  'edge_rerouted',
  'edge_removed',
  'node_status_changed',
  'answer_regenerated',
])

interface Inquiry {
  id: string
  text: string
  channel: string
  sourceApp: string | null
  status: string
  confidence: number | null
  answerNodeId: string | null
  createdAt: string | null
  updatedAt: string | null
}

interface NodeData {
  id: string
  type: string
  label: string
  body?: string | null
  status: string
  confidence: number | null
  createdBy: string
  createdByType: string
  metadata: Record<string, unknown>
  createdAt: string | null
  updatedAt: string | null
}

interface EdgeData {
  id: string
  sourceNodeId: string
  targetNodeId: string
  type: string
  status: string
  confidence: number | null
  createdBy: string
  createdByType: string
  metadata: Record<string, unknown>
  createdAt: string | null
  updatedAt: string | null
}

interface EventData {
  id: string
  actorId: string
  actorType: string
  actorEmail: string | null
  action: string
  nodeId: string | null
  edgeId: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reason: string | null
  version: number
  createdAt: string | null
}

interface Layout {
  nodePositions: Record<string, { x: number; y: number }>
  zoom: number
  panX: number
  panY: number
}

interface InquiryDetailProps {
  inquiry: Inquiry
  nodes: NodeData[]
  edges: EdgeData[]
  events: EventData[]
  layout: Layout | null
  isAnswerStale: boolean
  /**
   * Viewer's role on this workspace. Drives client-side hiding of edit
   * affordances. Server still enforces permissions on every mutation; this
   * just keeps viewers from seeing buttons that would 403 anyway.
   */
  viewerRole: 'viewer' | 'editor' | 'admin'
}

const LEFT_PANEL_STORAGE_KEY = 'engram.canvas.leftPanelOpen'

export function InquiryDetail({
  inquiry,
  nodes,
  edges,
  events,
  layout,
  isAnswerStale,
  viewerRole,
}: InquiryDetailProps) {
  const router = useRouter()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [leftPanelOpen, setLeftPanelOpen] = useState(true)
  const [isRegenerating, setIsRegenerating] = useState(false)
  const [regenMode, setRegenMode] = useState<string | null>(null)
  // Cross-pane selection: clicking a rail item or a history row sets this,
  // and the canvas highlights + pans to the matching node. The canvas reports
  // its own selection back here too, so the rail can show the active item.
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null)
  const handleFocusNode = useCallback((id: string | null) => setFocusedNodeId(id), [])
  // Phase 6b — clicking a row in the history table opens this drawer.
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)
  // Single client-side gate. Viewers see the canvas (read access is part of
  // the role) but every mutation affordance is hidden. Server-side checks
  // remain the source of truth — this just avoids dead-end clicks.
  const canEdit = viewerRole !== 'viewer'

  useEffect(() => {
    const stored = localStorage.getItem(LEFT_PANEL_STORAGE_KEY)
    if (stored === 'false') setLeftPanelOpen(false)
  }, [])

  const toggleLeftPanel = useCallback(() => {
    setLeftPanelOpen((open) => {
      const next = !open
      localStorage.setItem(LEFT_PANEL_STORAGE_KEY, String(next))
      return next
    })
  }, [])

  const answerNode = nodes.find((n) => n.type === 'answer')
  const evidenceNodes = nodes.filter((n) => n.type === 'evidence_chunk')
  const truthNodes = nodes.filter((n) => n.type === 'truth')

  const handleGraphChange = useCallback(() => {
    router.refresh()
  }, [router])

  const handleRegenerate = useCallback(async () => {
    if (!answerNode || isRegenerating) return
    setIsRegenerating(true)
    setRegenMode(null)
    try {
      const res = await fetch(`/api/inquiries/${inquiry.id}/regenerate-answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { mode?: string } | null
        if (data?.mode) setRegenMode(data.mode)
      } else {
        setRegenMode('error')
      }
    } catch {
      setRegenMode('error')
    } finally {
      setIsRegenerating(false)
      router.refresh()
    }
  }, [inquiry.id, answerNode, router, isRegenerating])

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="shrink-0 border-b border-border bg-overlay-1/[0.02] px-5 py-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-relaxed text-cream-bright">{inquiry.text}</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <span className={cn(
                'px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]',
                'bg-overlay-1/[0.08] text-cream-gray',
              )}>
                {inquiry.channel}
              </span>
              <span className={cn(
                'px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]',
                INQUIRY_STATUS_STYLES[inquiry.status] ?? 'bg-overlay-1/[0.08] text-cream-gray',
              )}>
                {inquiry.status.replace('_', ' ')}
              </span>
              {inquiry.confidence != null && inquiry.status !== 'failed' && (
                <span className="flex items-center gap-1 font-mono text-[11px] text-cream-gray">
                  <CircleDot className="h-3 w-3" />
                  {Math.round(inquiry.confidence * 100)}%
                </span>
              )}
              <span className="font-mono text-[11px] text-cream-dim">
                {relativeTimeNullable(inquiry.createdAt)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Main layout: left panel + canvas — fills available height */}
      <div className="flex min-h-0 flex-1">
        {/* Left panel — collapsible */}
        {leftPanelOpen ? (
          <div className="relative w-[280px] shrink-0 overflow-y-auto border-r border-border bg-overlay-1/[0.01]">
            <button
              onClick={toggleLeftPanel}
              title="Collapse panel"
              className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center border border-border bg-background text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
            >
              <PanelLeftClose className="h-3.5 w-3.5" />
            </button>
          {/* Answer */}
          {answerNode && (
            <div
              className={cn(
                'border-b border-border p-4 cursor-pointer transition-colors',
                focusedNodeId === answerNode.id ? 'bg-mint/[0.04]' : 'hover:bg-overlay-1/[0.02]',
              )}
              onClick={() => handleFocusNode(answerNode.id)}
            >
              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
                <MessageSquare className="h-3 w-3" />
                Answer
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-cream-bright">
                {answerNode.body ?? answerNode.label}
              </p>
              {isAnswerStale && (
                <div className="mt-3 border border-warning/40 bg-warning/10 p-3">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.15em] text-warning">
                    Answer may be stale
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-cream-gray">
                    The graph has changed since this answer was generated.
                  </p>
                  {canEdit ? (
                    <>
                      <button
                        onClick={handleRegenerate}
                        disabled={isRegenerating}
                        className="mt-2 border border-warning/40 bg-warning/15 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-warning transition-colors hover:bg-warning/25 disabled:cursor-wait disabled:opacity-60 disabled:hover:bg-warning/15"
                      >
                        {isRegenerating ? 'Regenerating…' : 'Regenerate answer'}
                      </button>
                      {regenMode && !isRegenerating && (
                        <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.1em] text-cream-dim">
                          Mode: {regenMode}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.1em] text-cream-dim">
                      Read-only — ask an editor to regenerate.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Evidence */}
          <div className="border-b border-border p-4">
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              <FileText className="h-3 w-3" />
              Evidence
              <span className="ml-auto font-mono text-[10px] text-cream-dim">{evidenceNodes.length}</span>
            </div>
            <div className="mt-3 space-y-2">
              {evidenceNodes.length === 0 ? (
                <p className="text-[12px] text-cream-dim">No evidence retrieved.</p>
              ) : (
                evidenceNodes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => handleFocusNode(n.id)}
                    className={cn(
                      'block w-full text-left border p-2.5 transition-colors',
                      focusedNodeId === n.id
                        ? 'border-mint/40 bg-mint/[0.06]'
                        : 'border-border bg-overlay-1/[0.02] hover:border-cream-dim/40 hover:bg-overlay-1/[0.04]',
                    )}
                  >
                    <p className="text-[12px] leading-relaxed text-cream-gray line-clamp-3">
                      {n.body ?? n.label}
                    </p>
                    {n.confidence != null && (
                      <span className="mt-1 inline-block font-mono text-[9px] text-cream-dim">
                        {Math.round(n.confidence * 100)}% relevance
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Claims */}
          <div className="p-4">
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              <Lightbulb className="h-3 w-3" />
              Extracted Claims
              <span className="ml-auto font-mono text-[10px] text-cream-dim">{truthNodes.length}</span>
            </div>
            <p className="mt-1.5 text-[10px] leading-relaxed text-cream-dim">
              Statements Engram extracted from source evidence and used to support this answer.
            </p>
            <div className="mt-3 space-y-2">
              {truthNodes.length === 0 ? (
                <p className="text-[12px] text-cream-dim">No claims extracted.</p>
              ) : (
                truthNodes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => handleFocusNode(n.id)}
                    className={cn(
                      'block w-full text-left border p-2.5 transition-colors',
                      focusedNodeId === n.id
                        ? 'border-mint/40 bg-mint/[0.06]'
                        : 'border-border bg-overlay-1/[0.02] hover:border-cream-dim/40 hover:bg-overlay-1/[0.04]',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[12px] leading-relaxed text-cream-gray line-clamp-2">
                        {n.label}
                      </p>
                      {n.status !== 'active' && (
                        <span className="shrink-0 font-mono text-[8px] uppercase text-cream-dim">
                          {n.status}
                        </span>
                      )}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
        ) : (
          <button
            onClick={toggleLeftPanel}
            title="Expand panel"
            className="flex h-full w-8 shrink-0 items-start justify-center border-r border-border bg-overlay-1/[0.01] pt-3 text-cream-dim transition-colors hover:bg-overlay-1/[0.04] hover:text-cream-bright"
          >
            <PanelLeftOpen className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Canvas */}
        <div className="flex-1">
          <TruthCanvas
            inquiryId={inquiry.id}
            nodes={nodes}
            edges={edges}
            layout={layout}
            onGraphChange={handleGraphChange}
            focusedNodeId={focusedNodeId}
            onFocusNode={handleFocusNode}
            canEdit={canEdit}
          />
        </div>
      </div>

      {/* History panel — collapsed at bottom, expands upward */}
      <div className="shrink-0 border-t border-border">
        <button
          onClick={() => setHistoryOpen(!historyOpen)}
          className="flex w-full items-center justify-between px-4 py-2 transition-colors hover:bg-overlay-1/[0.02]"
        >
          <span className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
            <Clock className="h-3.5 w-3.5" />
            Change History
            <span className="ml-2 font-mono text-[10px] text-cream-dim">({events.length})</span>
          </span>
          {historyOpen ? <ChevronUp className="h-4 w-4 text-cream-dim" /> : <ChevronDown className="h-4 w-4 text-cream-dim" />}
        </button>

        {historyOpen && (
          <div className="max-h-[300px] overflow-auto border-t border-border">
            {events.length === 0 ? (
              <p className="p-4 text-[12px] text-cream-dim">No changes recorded.</p>
            ) : (
              <table className="w-full border-collapse text-[12px]">
                <thead className="sticky top-0 z-10 bg-background">
                  <tr className="border-b border-border text-left font-mono text-[10px] uppercase tracking-[0.1em] text-cream-dim">
                    <th className="px-3 py-2 font-medium">When</th>
                    <th className="px-3 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">V</th>
                    <th className="px-3 py-2 font-medium">Target</th>
                    <th className="px-3 py-2 font-medium">Actor</th>
                    <th className="px-3 py-2 font-medium">Reason</th>
                    <th className="px-3 py-2 font-medium">Diff</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((evt) => {
                    const targetNode = evt.nodeId ? nodes.find((n) => n.id === evt.nodeId) : null
                    const targetEdge = evt.edgeId ? edges.find((e) => e.id === evt.edgeId) : null
                    const targetLabel = targetNode?.label ?? (targetEdge ? `${targetEdge.type} edge` : '—')
                    const diffKeys = new Set<string>([
                      ...Object.keys(evt.before ?? {}),
                      ...Object.keys(evt.after ?? {}),
                    ])
                    const diffRows = Array.from(diffKeys).filter((k) => {
                      const b = evt.before?.[k]
                      const a = evt.after?.[k]
                      return JSON.stringify(b) !== JSON.stringify(a)
                    })
                    const actor =
                      evt.actorEmail ??
                      (evt.actorType === 'service_account'
                        ? 'service account'
                        : evt.actorType === 'system'
                        ? 'system'
                        // Fall back to a short ID slice when no email — full
                        // UUIDs line-wrap and dominate the row otherwise.
                        : `${evt.actorId.slice(0, 8)}…`)
                    const isFocused = !!targetNode && focusedNodeId === targetNode.id
                    const revertable = REVERTABLE_ACTIONS.has(evt.action)
                    return (
                      <tr
                        key={evt.id}
                        onClick={() => {
                          if (targetNode) handleFocusNode(targetNode.id)
                          setSelectedEventId(evt.id)
                        }}
                        className={cn(
                          'border-b border-border transition-colors cursor-pointer',
                          isFocused ? 'bg-mint/[0.06]' : 'hover:bg-overlay-1/[0.02]',
                        )}
                      >
                        <td className="whitespace-nowrap px-3 py-2 align-top font-mono text-[10px] text-cream-dim">
                          {relativeTimeNullable(evt.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 align-top text-cream-bright">
                          <span className="inline-flex items-center gap-1.5">
                            {evt.actorType === 'user' ? (
                              <User className="h-3 w-3 text-warning" />
                            ) : (
                              <Bot className="h-3 w-3 text-cream-dim" />
                            )}
                            {EVENT_ACTION_LABELS[evt.action] ?? evt.action}
                            {revertable && (
                              <span className="ml-1 rounded border border-border bg-overlay-1/[0.02] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-cream-dim">
                                revertable
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 align-top font-mono text-[10px] text-cream-dim">
                          v{evt.version}
                        </td>
                        <td className="max-w-[180px] truncate px-3 py-2 align-top font-mono text-[10px] text-cream-gray">
                          {targetLabel}
                        </td>
                        <td className="max-w-[160px] truncate px-3 py-2 align-top font-mono text-[10px] text-cream-gray">
                          {actor}
                        </td>
                        <td className="max-w-[200px] truncate px-3 py-2 align-top text-[11px] text-cream-gray">
                          {evt.reason ?? '—'}
                        </td>
                        <td className="px-3 py-2 align-top font-mono text-[10px]">
                          {diffRows.length === 0 ? (
                            <span className="text-cream-dim">—</span>
                          ) : (
                            <div className="space-y-0.5">
                              {diffRows.slice(0, 2).map((k) => {
                                const b = evt.before?.[k]
                                const a = evt.after?.[k]
                                return (
                                  <div key={k} className="leading-snug">
                                    <span className="text-cream-dim">{k}:</span>{' '}
                                    {b !== undefined && (
                                      <span className="text-c-red/70 line-through">{String(b).slice(0, 40)}</span>
                                    )}
                                    {b !== undefined && a !== undefined && (
                                      <span className="text-cream-dim"> → </span>
                                    )}
                                    {a !== undefined && (
                                      <span className="text-mint/80">{String(a).slice(0, 40)}</span>
                                    )}
                                  </div>
                                )
                              })}
                              {diffRows.length > 2 && (
                                <span className="text-cream-dim">+{diffRows.length - 2} more</span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
      <EventDiffDrawer
        inquiryId={inquiry.id}
        eventId={selectedEventId}
        onClose={() => setSelectedEventId(null)}
        onReverted={() => router.refresh()}
      />
    </div>
  )
}
