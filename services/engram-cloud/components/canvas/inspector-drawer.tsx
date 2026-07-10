'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  X,
  User,
  Bot,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Trash2,
  Pencil,
  Check,
  ExternalLink,
  Database,
  GitMerge,
  GitFork,
  Shuffle,
  ChevronDown,
  ChevronRight,
} from 'lucide-react'
import { cn, relativeTimeNullable } from '@/lib/utils'

interface NodeData {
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

interface EdgeData {
  id: string
  type: string
  status: string
  confidence?: number | null
  createdBy: string
  createdByType: string
  sourceNodeId: string
  targetNodeId: string
  metadata?: Record<string, unknown>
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

interface InspectorDrawerProps {
  inquiryId: string
  selectedNode: NodeData | null
  selectedEdge: EdgeData | null
  onClose: () => void
  onEdgeAction: (edgeId: string, action: 'remove' | 'restore', reason?: string) => Promise<void>
  onNodeStatusChange: (nodeId: string, status: string, reason?: string) => Promise<void>
  onNodeContentChange: (nodeId: string, label: string, body: string | null) => Promise<void>
  // Phase 6a — inspector buttons defer to the canvas-owned modals via
  // these callbacks so we don't double-implement the picker UI here.
  onRequestMerge?: (nodeId: string) => void
  onRequestSplit?: (nodeId: string) => void
  onRequestReroute?: (edgeId: string) => void
  /**
   * When false, edit affordances (Correct pencil, Dispute / Approve /
   * Deprecate, edge Remove / Restore) are hidden. Metadata, source
   * snapshot, and the change-history panel stay visible — viewers can
   * read everything. Server still enforces permissions; this is UX only.
   */
  canEdit?: boolean
}

const ACTION_LABELS: Record<string, string> = {
  node_created: 'Created',
  node_updated: 'Updated',
  node_status_changed: 'Status changed',
  edge_created: 'Connected',
  edge_removed: 'Removed',
  edge_restored: 'Restored',
  edge_type_changed: 'Type changed',
  edge_rerouted: 'Rerouted',
  truth_disputed: 'Disputed',
  truth_approved: 'Approved',
  truth_merged: 'Merged',
  truth_split: 'Split',
  claim_corrected: 'Corrected',
  answer_regenerated: 'Answer reviewed',
  layout_changed: 'Layout moved',
}

function MetaRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 border-b border-border last:border-b-0">
      <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">{label}</span>
      <span className="text-right text-[12px] text-cream-gray break-all">{value}</span>
    </div>
  )
}

function SourceSnapshotPanel({
  metadata,
  body,
}: {
  metadata: Record<string, unknown>
  body: string | null
}) {
  const [snapshotOpen, setSnapshotOpen] = useState(false)
  const get = (k: string): string | null => {
    const v = metadata?.[k]
    return typeof v === 'string' && v.length > 0 ? v : null
  }
  const sourceUrl = get('source_url') ?? get('url')
  const sourceType = get('source_type') ?? get('type')
  const connector = get('connector')
  const syncedAt = get('synced_at')
  const retrievedAt = get('retrieved_at')
  const permission = get('permission_boundary') ?? get('permission')
  const hasAny = sourceUrl || sourceType || connector || syncedAt || retrievedAt || permission
  if (!hasAny && !body) return null
  return (
    <div className="border border-border bg-overlay-1/[0.02] p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
          <Database className="h-3 w-3" />
          Source
        </p>
        <div className="flex gap-1">
          {body && (
            <button
              onClick={() => setSnapshotOpen((v) => !v)}
              aria-expanded={snapshotOpen}
              title={snapshotOpen ? 'Hide internal evidence snapshot' : 'Show internal evidence snapshot'}
              className="flex items-center gap-1 border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
            >
              {snapshotOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              {snapshotOpen ? 'Hide Snapshot' : 'View Snapshot'}
            </button>
          )}
          {sourceUrl ? (
            <a
              href={sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
            >
              <ExternalLink className="h-3 w-3" />
              Open Source
            </a>
          ) : (
            <span
              title="External source not available"
              className="flex items-center gap-1 border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-cream-dim opacity-40"
            >
              <ExternalLink className="h-3 w-3" />
              Open Source
            </span>
          )}
        </div>
      </div>
      <div className="mt-2 space-y-0">
        {sourceType && <MetaRow label="Type" value={sourceType} />}
        {connector && <MetaRow label="Connector" value={connector} />}
        {permission && <MetaRow label="Permission" value={permission} />}
        {syncedAt && <MetaRow label="Synced" value={syncedAt} />}
        {retrievedAt && <MetaRow label="Retrieved" value={retrievedAt} />}
      </div>
      {snapshotOpen && body && (
        <div className="mt-2 max-h-64 overflow-y-auto border border-border bg-background p-2 font-mono text-[10px] leading-relaxed text-cream-gray whitespace-pre-wrap break-words">
          {body}
        </div>
      )}
      <p className="mt-2 text-[10px] leading-relaxed text-cream-dim">
        The internal snapshot is preserved as the audit source of record. External source may have changed since this evidence was retrieved.
      </p>
    </div>
  )
}

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString()
}

function ActionButton({
  icon: Icon,
  label,
  variant,
  onClick,
  disabled,
}: {
  icon: typeof AlertTriangle
  label: string
  variant: 'danger' | 'warning' | 'success' | 'neutral'
  onClick: () => void
  disabled?: boolean
}) {
  const styles = {
    danger: 'border-c-red/30 text-c-red hover:bg-c-red/10',
    warning: 'border-warning/30 text-warning hover:bg-warning/10',
    success: 'border-mint/30 text-mint hover:bg-mint/10',
    neutral: 'border-border text-cream-gray hover:bg-overlay-1/[0.05]',
  }
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex items-center gap-1.5 border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] transition-colors disabled:opacity-40',
        styles[variant],
      )}
    >
      <Icon className="h-3 w-3" />
      {label}
    </button>
  )
}

export function InspectorDrawer({
  inquiryId,
  selectedNode,
  selectedEdge,
  onClose,
  onEdgeAction,
  onNodeStatusChange,
  onNodeContentChange,
  onRequestMerge,
  onRequestSplit,
  onRequestReroute,
  canEdit = true,
}: InspectorDrawerProps) {
  const item = selectedNode ?? selectedEdge
  if (!item) return null

  const isNode = selectedNode !== null
  const itemId = item.id
  const [history, setHistory] = useState<EventData[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [actionPending, setActionPending] = useState(false)
  const [showReasonInput, setShowReasonInput] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [editing, setEditing] = useState(false)
  const [editLabel, setEditLabel] = useState('')
  const [editBody, setEditBody] = useState('')
  const [editReason, setEditReason] = useState('')

  useEffect(() => {
    setEditing(false)
    setEditReason('')
  }, [itemId])

  // Corrections are available on claims (type 'truth') and any user-created
  // node (annotations). Already-superseded nodes are read-only — the user
  // should correct the active replacement instead. Viewers (canEdit=false)
  // never see the Correct affordance, regardless of node type.
  const canCorrect =
    canEdit &&
    isNode &&
    selectedNode?.status !== 'superseded' &&
    (selectedNode?.type === 'truth' || selectedNode?.createdByType === 'user')

  const startEdit = () => {
    if (!selectedNode) return
    setEditLabel(selectedNode.label)
    setEditBody(selectedNode.body ?? '')
    setEditReason('')
    setEditing(true)
  }

  const saveEdit = async () => {
    if (!selectedNode) return
    const trimmedLabel = editLabel.trim()
    if (!trimmedLabel) return
    setActionPending(true)
    try {
      // Correction creates a new node and marks the original superseded.
      // Server side: requireInquiryPermission(id, 'claims.correct').
      await fetch(`/api/inquiries/${inquiryId}/graph/nodes/${selectedNode.id}/correct`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: trimmedLabel,
          body: editBody.trim() || null,
          reason: editReason.trim() || null,
        }),
      })
      // Fall back to the legacy callback to trigger router.refresh upstream.
      await onNodeContentChange(selectedNode.id, trimmedLabel, editBody.trim() || null).catch(() => {})
      setEditing(false)
    } finally {
      setActionPending(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    setLoadingHistory(true)
    setHistory([])
    ;(async () => {
      try {
        const res = await fetch(`/api/inquiries/${inquiryId}/events`)
        if (!res.ok || cancelled) return
        const data: EventData[] = await res.json()
        if (cancelled) return
        const filtered = data.filter((e) =>
          isNode ? e.nodeId === itemId : e.edgeId === itemId,
        )
        setHistory(filtered)
      } catch {
        // best-effort
      } finally {
        if (!cancelled) setLoadingHistory(false)
      }
    })()
    return () => { cancelled = true }
  }, [inquiryId, itemId, isNode])

  const executeAction = useCallback(
    async (actionFn: () => Promise<void>) => {
      setActionPending(true)
      try {
        await actionFn()
      } finally {
        setActionPending(false)
        setShowReasonInput(null)
        setReason('')
      }
    },
    [],
  )

  return (
    <div className="flex h-full w-[320px] shrink-0 flex-col border-l border-border bg-background">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
          {isNode ? 'Node' : 'Edge'} Inspector
        </h3>
        <button
          onClick={onClose}
          aria-label="Close inspector"
          className="flex h-6 w-6 items-center justify-center text-cream-dim transition-colors hover:text-cream-bright"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {isNode && selectedNode && (
          <>
            <div>
              <span className={cn(
                'inline-block px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em]',
                'bg-overlay-1/[0.08] text-cream-gray',
              )}>
                {selectedNode.type.replace('_', ' ')}
              </span>
            </div>

            {editing ? (
              <div className="space-y-2">
                <p className="font-mono text-[9px] uppercase tracking-[0.15em] text-cream-dim">
                  Original (preserved)
                </p>
                <p className="border-l-2 border-cream-dim/30 pl-3 text-[11px] leading-relaxed text-cream-gray line-through opacity-70">
                  {selectedNode.label}
                </p>
                <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.15em] text-cream-dim">
                  Proposed Correction
                </p>
                <input
                  type="text"
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                  placeholder="Corrected claim"
                  aria-label="Corrected claim label"
                  className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-sm text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
                  autoFocus
                />
                <textarea
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  rows={4}
                  placeholder="Body (optional)"
                  className="w-full resize-none border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-gray placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
                />
                <textarea
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  rows={2}
                  placeholder="Reason for correction (optional)"
                  className="w-full resize-none border border-border bg-overlay-1/[0.03] px-3 py-2 text-[11px] text-cream-gray placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
                />
                <div className="flex gap-2">
                  <button
                    onClick={saveEdit}
                    disabled={actionPending || !editLabel.trim()}
                    className="flex items-center gap-1.5 bg-mint px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright disabled:opacity-50"
                  >
                    <Check className="h-3 w-3" />
                    Save Correction
                  </button>
                  <button
                    onClick={() => setEditing(false)}
                    disabled={actionPending}
                    className="border border-border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-cream-gray transition-colors hover:border-mint/40 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
                <p className="mt-1 text-[10px] leading-relaxed text-cream-dim">
                  Saving creates a corrected claim node. The original is preserved and marked superseded.
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-2">
                  <p className="flex-1 text-sm leading-relaxed text-cream-bright">
                    {selectedNode.label}
                  </p>
                  {canCorrect && (
                    <button
                      onClick={startEdit}
                      title="Propose correction"
                      className="shrink-0 flex h-6 w-6 items-center justify-center border border-border text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {selectedNode.body && selectedNode.body !== selectedNode.label && (
                  <div className="border border-border bg-overlay-1/[0.02] p-3">
                    <p className="text-[12px] leading-relaxed text-cream-gray whitespace-pre-wrap">
                      {selectedNode.body}
                    </p>
                  </div>
                )}
              </>
            )}

            <div className="space-y-0">
              <MetaRow label="Status" value={selectedNode.status} />
              <MetaRow
                label="Confidence"
                value={selectedNode.confidence != null ? `${Math.round(selectedNode.confidence * 100)}%` : '—'}
              />
              <MetaRow
                label="Created by"
                value={
                  <span className="flex items-center gap-1">
                    {selectedNode.createdByType === 'user' ? <User className="h-3 w-3" /> : <Bot className="h-3 w-3" />}
                    {selectedNode.createdByType}
                  </span>
                }
              />
              <MetaRow label="Created" value={formatDate(selectedNode.createdAt)} />
              <MetaRow label="Updated" value={formatDate(selectedNode.updatedAt)} />
              <MetaRow
                label="ID"
                value={<span className="font-mono text-[10px]">{selectedNode.id.slice(0, 8)}</span>}
              />
            </div>

            {selectedNode.type === 'source' && (
              <SourceSnapshotPanel metadata={selectedNode.metadata ?? {}} body={selectedNode.body ?? null} />
            )}

            {selectedNode.metadata && Object.keys(selectedNode.metadata).length > 0 && (
              <div>
                <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">Metadata</p>
                <pre className="border border-border bg-overlay-1/[0.02] p-3 font-mono text-[10px] text-cream-dim overflow-x-auto">
                  {JSON.stringify(selectedNode.metadata, null, 2)}
                </pre>
              </div>
            )}

            {/* Node actions — hidden for viewers (canEdit=false) */}
            {canEdit && (
            <div>
              <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">Actions</p>
              <div className="flex flex-wrap gap-2">
                {selectedNode.status === 'active' && (
                  <>
                    <ActionButton
                      icon={AlertTriangle}
                      label="Dispute"
                      variant="warning"
                      disabled={actionPending}
                      onClick={() => setShowReasonInput('disputed')}
                    />
                    <ActionButton
                      icon={CheckCircle2}
                      label="Approve"
                      variant="success"
                      disabled={actionPending}
                      onClick={() => executeAction(() => onNodeStatusChange(selectedNode.id, 'approved'))}
                    />
                  </>
                )}
                {selectedNode.status === 'disputed' && (
                  <>
                    <ActionButton
                      icon={CheckCircle2}
                      label="Approve"
                      variant="success"
                      disabled={actionPending}
                      onClick={() => executeAction(() => onNodeStatusChange(selectedNode.id, 'approved'))}
                    />
                    <ActionButton
                      icon={RotateCcw}
                      label="Reactivate"
                      variant="neutral"
                      disabled={actionPending}
                      onClick={() => executeAction(() => onNodeStatusChange(selectedNode.id, 'active'))}
                    />
                  </>
                )}
                {selectedNode.status === 'approved' && (
                  <ActionButton
                    icon={RotateCcw}
                    label="Reactivate"
                    variant="neutral"
                    disabled={actionPending}
                    onClick={() => executeAction(() => onNodeStatusChange(selectedNode.id, 'active'))}
                  />
                )}
                {!['deprecated', 'removed'].includes(selectedNode.status) && (
                  <ActionButton
                    icon={XCircle}
                    label="Deprecate"
                    variant="danger"
                    disabled={actionPending}
                    onClick={() => setShowReasonInput('deprecated')}
                  />
                )}
                {/* Merge + split are only meaningful on active truth claims.
                    The server enforces both conditions; we mirror them here
                    so the buttons don't show up where they'd just 4xx. */}
                {selectedNode.type === 'truth' &&
                  selectedNode.status === 'active' &&
                  onRequestMerge && (
                    <ActionButton
                      icon={GitMerge}
                      label="Merge"
                      variant="neutral"
                      disabled={actionPending}
                      onClick={() => onRequestMerge(selectedNode.id)}
                    />
                  )}
                {selectedNode.type === 'truth' &&
                  selectedNode.status === 'active' &&
                  onRequestSplit && (
                    <ActionButton
                      icon={GitFork}
                      label="Split"
                      variant="neutral"
                      disabled={actionPending}
                      onClick={() => onRequestSplit(selectedNode.id)}
                    />
                  )}
              </div>

              {showReasonInput && (
                <div className="mt-3 space-y-2">
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason (optional)"
                    aria-label="Reason for status change (optional)"
                    className="w-full border border-border bg-overlay-1/[0.03] px-3 py-1.5 text-[12px] text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        executeAction(() => onNodeStatusChange(selectedNode.id, showReasonInput, reason || undefined))
                      } else if (e.key === 'Escape') {
                        setShowReasonInput(null)
                        setReason('')
                      }
                    }}
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => executeAction(() => onNodeStatusChange(selectedNode.id, showReasonInput, reason || undefined))}
                      disabled={actionPending}
                      className="bg-mint px-3 py-1 font-mono text-[10px] font-semibold uppercase text-background hover:bg-mint-bright disabled:opacity-50"
                    >
                      Confirm
                    </button>
                    <button
                      onClick={() => { setShowReasonInput(null); setReason('') }}
                      className="border border-border px-3 py-1 font-mono text-[10px] uppercase text-cream-gray hover:border-mint/40"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
            )}
          </>
        )}

        {!isNode && selectedEdge && (
          <>
            <div>
              <span className={cn(
                'inline-block px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em]',
                'bg-overlay-1/[0.08] text-cream-gray',
              )}>
                {selectedEdge.type.replace(/_/g, ' ')}
              </span>
            </div>

            <div className="space-y-0">
              <MetaRow label="Status" value={selectedEdge.status} />
              <MetaRow
                label="Confidence"
                value={selectedEdge.confidence != null ? `${Math.round(selectedEdge.confidence * 100)}%` : '—'}
              />
              <MetaRow
                label="Created by"
                value={
                  <span className="flex items-center gap-1">
                    {selectedEdge.createdByType === 'user' ? <User className="h-3 w-3" /> : <Bot className="h-3 w-3" />}
                    {selectedEdge.createdByType}
                  </span>
                }
              />
              <MetaRow label="Source" value={<span className="font-mono text-[10px]">{selectedEdge.sourceNodeId.slice(0, 8)}</span>} />
              <MetaRow label="Target" value={<span className="font-mono text-[10px]">{selectedEdge.targetNodeId.slice(0, 8)}</span>} />
              <MetaRow label="Created" value={formatDate(selectedEdge.createdAt)} />
              <MetaRow label="Updated" value={formatDate(selectedEdge.updatedAt)} />
              <MetaRow label="ID" value={<span className="font-mono text-[10px]">{selectedEdge.id.slice(0, 8)}</span>} />
            </div>

            {/* Edge actions — hidden for viewers (canEdit=false) */}
            {canEdit && (
            <div>
              <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">Actions</p>
              <div className="flex flex-wrap gap-2">
                {selectedEdge.status === 'active' && (
                  <ActionButton
                    icon={Trash2}
                    label="Remove"
                    variant="danger"
                    disabled={actionPending}
                    onClick={() => setShowReasonInput('remove')}
                  />
                )}
                {selectedEdge.status === 'removed' && (
                  <ActionButton
                    icon={RotateCcw}
                    label="Restore"
                    variant="success"
                    disabled={actionPending}
                    onClick={() => executeAction(() => onEdgeAction(selectedEdge.id, 'restore'))}
                  />
                )}
                {selectedEdge.status === 'active' && onRequestReroute && (
                  <ActionButton
                    icon={Shuffle}
                    label="Reroute"
                    variant="neutral"
                    disabled={actionPending}
                    onClick={() => onRequestReroute(selectedEdge.id)}
                  />
                )}
              </div>

              {showReasonInput && (
                <div className="mt-3 space-y-2">
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason (optional)"
                    aria-label="Reason for edge removal (optional)"
                    className="w-full border border-border bg-overlay-1/[0.03] px-3 py-1.5 text-[12px] text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        executeAction(() => onEdgeAction(selectedEdge.id, 'remove', reason || undefined))
                      } else if (e.key === 'Escape') {
                        setShowReasonInput(null)
                        setReason('')
                      }
                    }}
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => executeAction(() => onEdgeAction(selectedEdge.id, 'remove', reason || undefined))}
                      disabled={actionPending}
                      className="bg-mint px-3 py-1 font-mono text-[10px] font-semibold uppercase text-background hover:bg-mint-bright disabled:opacity-50"
                    >
                      Confirm
                    </button>
                    <button
                      onClick={() => { setShowReasonInput(null); setReason('') }}
                      className="border border-border px-3 py-1 font-mono text-[10px] uppercase text-cream-gray hover:border-mint/40"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
            )}
          </>
        )}

        {/* Blame / change history */}
        <div className="border-t border-border pt-4">
          <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
            Change History
          </p>
          {loadingHistory ? (
            <p className="text-[11px] text-cream-dim">Loading...</p>
          ) : history.length === 0 ? (
            <p className="text-[11px] text-cream-dim">No recorded changes.</p>
          ) : (
            <div className="space-y-0 divide-y divide-border">
              {history.map((evt) => (
                <div key={evt.id} className="flex items-start gap-2 py-2">
                  <div className="mt-0.5 shrink-0">
                    {evt.actorType === 'user' ? (
                      <User className="h-3 w-3 text-warning" />
                    ) : (
                      <Bot className="h-3 w-3 text-cream-dim" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-cream-bright">
                        {ACTION_LABELS[evt.action] ?? evt.action}
                      </span>
                      <span className="font-mono text-[9px] text-cream-dim">v{evt.version}</span>
                    </div>
                    {(() => {
                      const actor =
                        evt.actorEmail ??
                        (evt.actorType === 'system'
                          ? 'system'
                          : `${evt.actorId.slice(0, 8)}…`)
                      return (
                        <div
                          className="mt-0.5 truncate font-mono text-[10px] text-cream-gray"
                          title={actor}
                        >
                          {actor}
                        </div>
                      )
                    })()}
                    {evt.reason && (
                      <p className="mt-0.5 text-[10px] text-cream-gray">{evt.reason}</p>
                    )}
                    <span
                      className="font-mono text-[9px] text-cream-dim"
                      title={evt.createdAt ? new Date(evt.createdAt).toLocaleString() : ''}
                    >
                      {relativeTimeNullable(evt.createdAt)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
