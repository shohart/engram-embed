'use client'

import { useEffect, useState, useCallback } from 'react'
import { X, RotateCcw, User, Bot, Clock, AlertTriangle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { EVENT_ACTION_LABELS } from '@/lib/ui-constants'

interface DiffRow {
  key: string
  before: unknown
  after: unknown
}

interface BlockingEvent {
  id: string
  action: string
  version: number
  createdAt: string | null
}

interface DiffPayload {
  event: {
    id: string
    action: string
    actor: { id: string; type: string; email: string | null }
    version: number
    createdAt: string | null
    reason: string | null
    nodeId: string | null
    edgeId: string | null
    before: Record<string, unknown> | null
    after: Record<string, unknown> | null
  }
  target: {
    kind: 'node' | 'edge'
    id: string
    currentState: Record<string, unknown>
    label: string
  } | null
  diff: DiffRow[]
  revertable: boolean
  revertReason: string | null
  revertImpact: {
    nodesAffected: number
    edgesAffected: number
    downstreamEvents: number
  } | null
  blockingEvents: BlockingEvent[]
}

interface EventDiffDrawerProps {
  inquiryId: string
  eventId: string | null
  onClose: () => void
  // Called after a successful revert so the parent can router.refresh().
  onReverted?: () => void
}

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleString()
}

function renderValue(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export function EventDiffDrawer({ inquiryId, eventId, onClose, onReverted }: EventDiffDrawerProps) {
  const [data, setData] = useState<DiffPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reverting, setReverting] = useState(false)
  const [revertReason, setRevertReason] = useState('')

  // Fetch diff payload when the eventId changes. Treats eventId=null as
  // "closed" so the parent can drive open/close via the prop.
  useEffect(() => {
    if (!eventId) {
      setData(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(`/api/inquiries/${inquiryId}/events/${eventId}/diff`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load diff (${res.status})`)
        return (await res.json()) as DiffPayload
      })
      .then((payload) => {
        if (!cancelled) setData(payload)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [inquiryId, eventId])

  // ESC to close. Backdrop click closes too (see backdrop element below).
  useEffect(() => {
    if (!eventId) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [eventId, onClose])

  const handleRevert = useCallback(async () => {
    if (!eventId) return
    setReverting(true)
    setError(null)
    try {
      const res = await fetch(`/api/inquiries/${inquiryId}/events/${eventId}/revert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: revertReason || undefined }),
      })
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}))
        throw new Error(payload.message ?? `Revert failed (${res.status})`)
      }
      onReverted?.()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Revert failed')
    } finally {
      setReverting(false)
    }
  }, [eventId, inquiryId, revertReason, onReverted, onClose])

  if (!eventId) return null

  const hasBlockers = data ? data.blockingEvents.length > 0 : false
  const revertDisabled = !data || !data.revertable || hasBlockers || reverting

  return (
    <div className="fixed inset-0 z-50 flex">
      <button
        aria-label="Close diff"
        className="flex-1 bg-overlay-modal/40 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Event diff"
        className="flex h-full w-full max-w-[640px] flex-col border-l border-border bg-surface text-cream-bright shadow-2xl"
      >
        <header className="flex items-start justify-between border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold">
                {data ? (EVENT_ACTION_LABELS[data.event.action] ?? data.event.action) : 'Loading…'}
              </span>
              {data && (
                <span className="font-mono text-[11px] text-cream-dim">v{data.event.version}</span>
              )}
            </div>
            {data && (
              <div className="mt-1 flex items-center gap-2 text-[11px] text-cream-gray">
                {data.event.actor.type === 'user' ? (
                  <User className="h-3 w-3" />
                ) : (
                  <Bot className="h-3 w-3" />
                )}
                <span>{data.event.actor.email ?? data.event.actor.id}</span>
                <Clock className="h-3 w-3" />
                <span>{formatDate(data.event.createdAt)}</span>
              </div>
            )}
          </div>
          <button
            className="rounded p-1 text-cream-dim hover:bg-overlay-1/[0.04] hover:text-cream-bright"
            onClick={onClose}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading && <p className="text-[12px] text-cream-dim">Loading…</p>}
          {error && !loading && (
            <div className="mb-3 flex items-start gap-2 rounded border border-c-red/40 bg-c-red/10 px-3 py-2 text-[12px] text-c-red">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {data && (
            <>
              {data.event.reason && (
                <section className="mb-4">
                  <h3 className="mb-1 font-mono text-[10px] uppercase tracking-[0.2em] text-cream-dim">
                    Reason
                  </h3>
                  <p className="text-[12px] text-cream-bright">{data.event.reason}</p>
                </section>
              )}

              {data.target && (
                <section className="mb-4">
                  <h3 className="mb-1 font-mono text-[10px] uppercase tracking-[0.2em] text-cream-dim">
                    Target
                  </h3>
                  <p className="text-[12px] text-cream-bright">
                    <span className="font-mono text-cream-gray">{data.target.kind}</span>{' '}
                    · {data.target.label}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-cream-dim break-all">{data.target.id}</p>
                </section>
              )}

              <section className="mb-4">
                <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cream-dim">
                  Changed fields ({data.diff.length})
                </h3>
                {data.diff.length === 0 ? (
                  <p className="text-[12px] text-cream-dim">No field-level changes recorded.</p>
                ) : (
                  <div className="space-y-3">
                    {data.diff.map((row) => (
                      <div key={row.key} className="rounded border border-border bg-overlay-1/[0.02] px-3 py-2">
                        <div className="mb-1 font-mono text-[11px] text-cream-bright">{row.key}</div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <div className="font-mono text-[9px] uppercase tracking-[0.2em] text-cream-dim">
                              Before
                            </div>
                            <pre className="mt-0.5 whitespace-pre-wrap break-words font-mono text-[11px] text-c-red/80">
                              {renderValue(row.before)}
                            </pre>
                          </div>
                          <div>
                            <div className="font-mono text-[9px] uppercase tracking-[0.2em] text-cream-dim">
                              After
                            </div>
                            <pre className="mt-0.5 whitespace-pre-wrap break-words font-mono text-[11px] text-mint/80">
                              {renderValue(row.after)}
                            </pre>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="mb-4">
                <h3 className="mb-1 font-mono text-[10px] uppercase tracking-[0.2em] text-cream-dim">
                  Revert impact
                </h3>
                {data.revertable ? (
                  <div className="rounded border border-border bg-overlay-1/[0.02] px-3 py-2 text-[11px] text-cream-gray">
                    <div>Nodes touched: <span className="text-cream-bright">{data.revertImpact?.nodesAffected ?? 0}</span></div>
                    <div>Edges touched: <span className="text-cream-bright">{data.revertImpact?.edgesAffected ?? 0}</span></div>
                    <div>Downstream events: <span className="text-cream-bright">{data.revertImpact?.downstreamEvents ?? 0}</span></div>
                    {hasBlockers && (
                      <div className="mt-2 flex items-start gap-2 rounded border border-warning/40 bg-warning/5 px-2 py-1.5 text-[11px] text-warning">
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                        <div>
                          <div className="font-medium">
                            Newer mutation present ({data.blockingEvents.length})
                          </div>
                          <div className="mt-0.5 text-cream-gray">
                            Revert subsequent events first:
                            {' '}
                            {data.blockingEvents.map((b) => `${EVENT_ACTION_LABELS[b.action] ?? b.action} v${b.version}`).join(', ')}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-[12px] text-cream-dim">
                    {data.revertReason ?? 'This action cannot be reverted.'}
                  </p>
                )}
              </section>
            </>
          )}
        </div>

        <footer className="border-t border-border bg-overlay-1/[0.01] px-5 py-3">
          {data?.revertable && (
            <div className="mb-2">
              <label className="font-mono text-[10px] uppercase tracking-[0.2em] text-cream-dim">
                Revert reason (optional)
              </label>
              <input
                value={revertReason}
                onChange={(e) => setRevertReason(e.target.value)}
                placeholder="Why are you reverting?"
                className="mt-1 w-full rounded border border-border bg-surface px-2 py-1 text-[12px] text-cream-bright placeholder:text-cream-dim focus:border-accent focus:outline-none"
              />
            </div>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              onClick={onClose}
              className="rounded border border-border px-3 py-1.5 text-[12px] text-cream-gray hover:bg-overlay-1/[0.04] hover:text-cream-bright"
            >
              Cancel
            </button>
            <button
              onClick={handleRevert}
              disabled={revertDisabled}
              title={hasBlockers ? 'Newer mutation present' : undefined}
              className={cn(
                'flex items-center gap-1.5 rounded border px-3 py-1.5 text-[12px]',
                revertDisabled
                  ? 'cursor-not-allowed border-border bg-overlay-1/[0.02] text-cream-dim'
                  : 'border-c-red/40 bg-c-red/10 text-c-red hover:bg-c-red/20',
              )}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {reverting ? 'Reverting…' : 'Revert'}
            </button>
          </div>
        </footer>
      </aside>
    </div>
  )
}
