'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

export function AcceptInviteForm({
  token,
  workspaceId,
}: {
  token: string
  workspaceId: string
}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const accept = async () => {
    setPending(true)
    setError(null)
    try {
      const res = await fetch(`/api/invites/${token}/accept`, { method: 'POST' })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        setError(body?.reason ?? 'Could not accept invitation')
        return
      }
      router.push(`/dashboard/workspaces/${workspaceId}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="mt-4">
      <button
        onClick={accept}
        disabled={pending}
        className="bg-mint px-7 py-3 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background hover:bg-mint-bright disabled:opacity-60"
      >
        {pending ? 'Accepting…' : 'Accept invitation →'}
      </button>
      {error && <p className="mt-3 text-sm text-c-red">{error}</p>}
    </div>
  )
}
