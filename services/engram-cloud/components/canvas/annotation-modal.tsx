'use client'

import { useState } from 'react'
import { X } from 'lucide-react'

interface AnnotationModalProps {
  inquiryId: string
  onCreated: () => void
  onClose: () => void
}

export function AnnotationModal({
  inquiryId,
  onCreated,
  onClose,
}: AnnotationModalProps) {
  const [label, setLabel] = useState('')
  const [body, setBody] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = label.trim()
    if (!trimmed) {
      setError('Label is required.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/inquiries/${inquiryId}/graph/nodes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'annotation',
          label: trimmed,
          body: body.trim() || undefined,
        }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string }
        setError(data.message ?? 'Failed to create annotation')
        setSaving(false)
        return
      }
      onCreated()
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
      aria-labelledby="annotation-modal-title"
    >
      <div className="w-full max-w-[400px] border border-border bg-background">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h3 id="annotation-modal-title" className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
            Add Annotation
          </h3>
          <button onClick={onClose} aria-label="Close" className="text-cream-dim hover:text-cream-bright">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Label
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Short title for this note"
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
              autoFocus
            />
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Body (optional)
            </label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={4}
              placeholder="Additional context, observations, or reasoning..."
              className="w-full resize-none border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
            />
          </div>

          {error && <p className="text-[12px] text-c-red">{error}</p>}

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
              {saving ? 'Adding...' : 'Add Note'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
