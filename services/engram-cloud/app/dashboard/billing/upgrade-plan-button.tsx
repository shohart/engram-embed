'use client'

import { useEffect, useState } from 'react'
import type { Plan } from '@/lib/plans'

/**
 * T-P2-03 — when `autoTrigger` is true (because the marketing CTA forwarded
 * `?plan=<this-plan>`), the button auto-clicks once on mount. The grid is
 * still rendered first so the user sees the tier context.
 */
export function UpgradePlanButton({
  plan,
  autoTrigger = false,
}: {
  plan: Plan
  autoTrigger?: boolean
}) {
  const [loading, setLoading] = useState(false)
  const [auto, setAuto] = useState(autoTrigger)

  async function handleUpgrade() {
    setLoading(true)
    try {
      const res = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error ?? 'Checkout failed')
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

  useEffect(() => {
    if (!auto) return
    // Fire once; clear the flag so re-renders don't retry.
    setAuto(false)
    void handleUpgrade()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto])

  return (
    <button
      onClick={handleUpgrade}
      disabled={loading}
      className="bg-mint px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright disabled:cursor-not-allowed disabled:opacity-50"
    >
      {loading ? 'Redirecting…' : 'Upgrade'}
    </button>
  )
}
