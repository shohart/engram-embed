'use client'

import { useState } from 'react'
import { ExternalLink } from 'lucide-react'

export function ManageBillingButton() {
  const [loading, setLoading] = useState(false)

  async function handleManageBilling() {
    setLoading(true)
    try {
      const res = await fetch('/api/stripe/portal', { method: 'POST' })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error ?? 'Failed to open billing portal')
      }
      const { url } = await res.json()
      if (url) window.location.href = url
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Something went wrong'
      alert(message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <button
      onClick={handleManageBilling}
      disabled={loading}
      className="flex shrink-0 items-center gap-2 border border-border-2 bg-transparent px-5 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-cream transition-colors hover:border-mint hover:text-mint disabled:cursor-not-allowed disabled:opacity-50"
    >
      <ExternalLink className="h-3.5 w-3.5" />
      {loading ? 'Opening...' : 'Manage billing'}
    </button>
  )
}
