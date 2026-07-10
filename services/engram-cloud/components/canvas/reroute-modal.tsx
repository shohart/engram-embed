'use client'

import { useState } from 'react'
import { X } from 'lucide-react'

interface NodeRef {
  id: string
  type: string
  label: string
  status: string
}

interface EdgeRef {
  id: string
  type: string
  sourceNodeId: string
  targetNodeId: string
}

interface RerouteModalProps {
  inquiryId: string
  edge: EdgeRef
  nodes: NodeRef[]
  onRerouted: () => void
  onClose: () => void
}

/**
 * Pick a new target node for an existing edge. Source stays the same — see
 * the route comment in reroute/route.ts for the rationale (source reroute
 * is rare and can be a follow-up).
 */
export function RerouteModal({
  inquiryId,
  edge,
  nodes,
  onRerouted,
  onClose,
}: RerouteModalProps) {
  const source = nodes.find((n) => n.id === edge.sourceNodeId)
  const currentTarget = nodes.find((n) => n.id === edge.targetNodeId)

  // The new target can be any node in the inquiry that isn't the current
  // target and isn't the source. Server enforces inquiry membership too.
  const candidates = nodes.filter(
    (n) => n.id !== edge.sourceNodeId && n.id !== edge.targetNodeId,
  )

  const [newTargetId, setNewTargetId] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTargetId) {
      setError('Pick a new target node.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/inquiries/${inquiryId}/graph/edges/${edge.id}/reroute`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            newTargetNodeId: newTargetId,
            reason: reason.trim() || undefined,
          }),
        },
      )
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        setError((errBody as { message?: string }).message ?? 'Failed to reroute')
        setSaving(false)
        return
      }
      onRerouted()
    } catch {
      setError('Network error')
      setSaving(false)
    }
  }

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center bg-overlay-modal/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reroute-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-[420px] overflow-y-auto border border-border bg-background">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h3 id="reroute-modal-title" className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
            Reroute Edge
          </h3>
          <button onClick={onClose} aria-label="Close" className="text-cream-dim hover:text-cream-bright">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          <div className="space-y-2">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
                Source (unchanged)
              </p>
              <p className="text-[12px] text-cream-gray">
                {source?.label ?? edge.sourceNodeId}
              </p>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
                Current target
              </p>
              <p className="text-[12px] text-cream-gray line-through opacity-70">
                {currentTarget?.label ?? edge.targetNodeId}
              </p>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              New target
            </label>
            <select
              value={newTargetId}
              onChange={(e) => setNewTargetId(e.target.value)}
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright focus:border-mint/40 focus:outline-none"
            >
              <option value="">Select node...</option>
              {candidates.map((n) => (
                <option key={n.id} value={n.id}>
                  [{n.type}] {n.label.slice(0, 60)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Reason (optional)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why are you rerouting?"
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
            />
          </div>

          {error && <p className="text-[12px] text-c-red">{error}</p>}
          <p className="text-[10px] leading-relaxed text-cream-dim">
            The original edge is preserved (status=removed) with metadata
            linking it to the new edge. Source node is unchanged.
          </p>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="border border-border px-4 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-cream-gray transition-colors hover:border-mint/40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="bg-mint px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright disabled:opacity-50"
            >
              {saving ? 'Rerouting...' : 'Reroute'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
