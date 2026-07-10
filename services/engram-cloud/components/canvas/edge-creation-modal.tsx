'use client'

import { useState } from 'react'
import { X } from 'lucide-react'

interface NodeRef {
  id: string
  type: string
  label: string
}

interface EdgeCreationModalProps {
  inquiryId: string
  sourceNodeId: string | null
  targetNodeId: string | null
  nodes: NodeRef[]
  onCreated: () => void
  onClose: () => void
}

const EDGE_TYPES = [
  { value: 'supports', label: 'Supports' },
  { value: 'contradicts', label: 'Contradicts' },
  { value: 'derived_from', label: 'Derived from' },
  { value: 'contributes_to', label: 'Contributes to' },
  { value: 'related_to', label: 'Related to' },
  { value: 'manually_connected', label: 'Manual connection' },
  { value: 'supersedes', label: 'Supersedes' },
  { value: 'approved_by', label: 'Approved by' },
  { value: 'rejected_by', label: 'Rejected by' },
] as const

export function EdgeCreationModal({
  inquiryId,
  sourceNodeId: initialSource,
  targetNodeId: initialTarget,
  nodes,
  onCreated,
  onClose,
}: EdgeCreationModalProps) {
  const [sourceId, setSourceId] = useState(initialSource ?? '')
  const [targetId, setTargetId] = useState(initialTarget ?? '')
  const [edgeType, setEdgeType] = useState<string>('supports')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!sourceId || !targetId || sourceId === targetId) {
      setError('Select two different nodes.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/inquiries/${inquiryId}/graph/edges`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceNodeId: sourceId, targetNodeId: targetId, type: edgeType }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string }
        setError(body.message ?? 'Failed to create edge')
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
      aria-labelledby="edge-creation-modal-title"
    >
      <div className="w-full max-w-[400px] border border-border bg-background">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h3 id="edge-creation-modal-title" className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
            Add Connection
          </h3>
          <button onClick={onClose} aria-label="Close" className="text-cream-dim hover:text-cream-bright">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Source node
            </label>
            <select
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright focus:border-mint/40 focus:outline-none"
            >
              <option value="">Select node...</option>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  [{n.type}] {n.label.slice(0, 60)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Target node
            </label>
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright focus:border-mint/40 focus:outline-none"
            >
              <option value="">Select node...</option>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  [{n.type}] {n.label.slice(0, 60)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
              Relationship type
            </label>
            <select
              value={edgeType}
              onChange={(e) => setEdgeType(e.target.value)}
              className="w-full border border-border bg-overlay-1/[0.03] px-3 py-2 text-[12px] text-cream-bright focus:border-mint/40 focus:outline-none"
            >
              {EDGE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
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
              {saving ? 'Creating...' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
