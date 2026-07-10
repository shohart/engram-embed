'use client'

import { useState } from 'react'
import { X, Plus, Trash2 } from 'lucide-react'

interface NodeRef {
  id: string
  label: string
}

interface SplitModalProps {
  inquiryId: string
  /** The claim being split. */
  sourceNodeId: string
  /** Used to render the original label as context (read-only). */
  nodes: NodeRef[]
  onSplit: () => void
  onClose: () => void
}

interface ChildDraft {
  label: string
  body: string
}

/**
 * Collect N >= 2 child claims and POST to /split. The server is the
 * authority on legality; client-side we only enforce non-empty labels and
 * count >= 2 so the request is well-formed.
 */
export function SplitModal({
  inquiryId,
  sourceNodeId,
  nodes,
  onSplit,
  onClose,
}: SplitModalProps) {
  const source = nodes.find((n) => n.id === sourceNodeId)
  const [children, setChildren] = useState<ChildDraft[]>([
    { label: '', body: '' },
    { label: '', body: '' },
  ])
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const updateChild = (idx: number, patch: Partial<ChildDraft>) => {
    setChildren((curr) => curr.map((c, i) => (i === idx ? { ...c, ...patch } : c)))
  }

  const addChild = () => {
    setChildren((curr) => [...curr, { label: '', body: '' }])
  }

  const removeChild = (idx: number) => {
    // Keep a minimum of 2 children — the server requires it and the UI
    // should mirror that requirement.
    setChildren((curr) => (curr.length <= 2 ? curr : curr.filter((_, i) => i !== idx)))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = children.map((c) => ({ label: c.label.trim(), body: c.body.trim() }))
    if (trimmed.some((c) => !c.label)) {
      setError('Every child needs a non-empty label.')
      return
    }
    if (trimmed.length < 2) {
      setError('At least 2 children are required.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/inquiries/${inquiryId}/graph/nodes/${sourceNodeId}/split`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            children: trimmed.map((c) => ({
              label: c.label,
              body: c.body || undefined,
            })),
            reason: reason.trim() || undefined,
          }),
        },
      )
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        setError((errBody as { message?: string }).message ?? 'Failed to split')
        setSaving(false)
        return
      }
      onSplit()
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
      aria-labelledby="split-modal-title"
    >
      <div className="w-full max-w-[480px] max-h-[90vh] overflow-y-auto border border-border bg-background">
        <div className="sticky top-0 flex items-center justify-between border-b border-border bg-background px-4 py-3">
          <h3 id="split-modal-title" className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
            Split Claim
          </h3>
          <button onClick={onClose} aria-label="Close" className="text-cream-dim hover:text-cream-bright">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          <div>
            <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Original claim (preserved)
            </p>
            <p className="border-l-2 border-cream-dim/30 pl-3 text-[12px] leading-relaxed text-cream-gray">
              {source?.label ?? sourceNodeId}
            </p>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
                Child claims ({children.length})
              </p>
              <button
                type="button"
                onClick={addChild}
                className="flex items-center gap-1 border border-border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-cream-gray transition-colors hover:border-mint/40 hover:text-mint"
              >
                <Plus className="h-3 w-3" />
                Add child
              </button>
            </div>
            <div className="space-y-3">
              {children.map((c, idx) => (
                <div key={idx} className="border border-border bg-overlay-1/[0.02] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
                      Child {idx + 1}
                    </span>
                    {children.length > 2 && (
                      <button
                        type="button"
                        onClick={() => removeChild(idx)}
                        title="Remove this child"
                        className="text-c-red/70 hover:text-c-red"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={c.label}
                    onChange={(e) => updateChild(idx, { label: e.target.value })}
                    placeholder="Claim label (required)"
                    className="mb-2 w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
                  />
                  <textarea
                    value={c.body}
                    onChange={(e) => updateChild(idx, { body: e.target.value })}
                    rows={2}
                    placeholder="Body (optional)"
                    className="w-full resize-none border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-gray placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
                  />
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Reason (optional)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why are you splitting this claim?"
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
            />
          </div>

          {error && <p className="text-[12px] text-c-red">{error}</p>}
          <p className="text-[10px] leading-relaxed text-cream-dim">
            The original claim is preserved (status=superseded). All edges
            attached to the original are duplicated onto every child — refine
            via edge mutations afterwards if needed.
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
              {saving ? 'Splitting...' : 'Split'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
