'use client'

import { useState } from 'react'
import { X } from 'lucide-react'

interface NodeRef {
  id: string
  type: string
  label: string
  status: string
}

interface MergeModalProps {
  inquiryId: string
  /** The node the user invoked "Merge with…" on. The other node is picked. */
  sourceNodeId: string
  /** All nodes in the inquiry — we filter to active truths client-side. */
  nodes: NodeRef[]
  onMerged: () => void
  onClose: () => void
}

/**
 * Pick an "other" active truth claim and provide a merged label/body. The
 * server is the authority on legality (both must be active truths) — this
 * picker filters defensively to match.
 */
export function MergeModal({
  inquiryId,
  sourceNodeId,
  nodes,
  onMerged,
  onClose,
}: MergeModalProps) {
  const source = nodes.find((n) => n.id === sourceNodeId)
  const candidates = nodes.filter(
    (n) => n.id !== sourceNodeId && n.type === 'truth' && n.status === 'active',
  )

  const [otherId, setOtherId] = useState('')
  const [label, setLabel] = useState('')
  const [body, setBody] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!otherId) {
      setError('Pick a second claim to merge with.')
      return
    }
    if (!label.trim()) {
      setError('Provide a label for the merged claim.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/inquiries/${inquiryId}/graph/nodes/${sourceNodeId}/merge`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            otherNodeId: otherId,
            label: label.trim(),
            body: body.trim() || undefined,
            reason: reason.trim() || undefined,
          }),
        },
      )
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        setError((errBody as { message?: string }).message ?? 'Failed to merge')
        setSaving(false)
        return
      }
      onMerged()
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
      aria-labelledby="merge-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-[440px] overflow-y-auto border border-border bg-background">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h3 id="merge-modal-title" className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
            Merge Claims
          </h3>
          <button onClick={onClose} aria-label="Close" className="text-cream-dim hover:text-cream-bright">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          <div>
            <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Source claim (preserved)
            </p>
            <p className="border-l-2 border-cream-dim/30 pl-3 text-[12px] leading-relaxed text-cream-gray">
              {source?.label ?? sourceNodeId}
            </p>
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Merge with
            </label>
            <select
              value={otherId}
              onChange={(e) => setOtherId(e.target.value)}
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright focus:border-mint/40 focus:outline-none"
            >
              <option value="">Select claim...</option>
              {candidates.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label.slice(0, 80)}
                </option>
              ))}
            </select>
            {candidates.length === 0 && (
              <p className="mt-1 text-[10px] text-cream-dim">
                No other active claims available to merge with.
              </p>
            )}
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Merged claim label
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Combined claim text"
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Body (optional)
            </label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              placeholder="Optional longer-form text"
              className="w-full resize-none border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-gray placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Reason (optional)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why are you merging these?"
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
            />
          </div>

          {error && <p className="text-[12px] text-c-red">{error}</p>}
          <p className="text-[10px] leading-relaxed text-cream-dim">
            Both originals are preserved (status=superseded). Edges attached to
            either original migrate to the merged claim with audit metadata.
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
              disabled={saving || candidates.length === 0}
              className="bg-mint px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright disabled:opacity-50"
            >
              {saving ? 'Merging...' : 'Merge'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
