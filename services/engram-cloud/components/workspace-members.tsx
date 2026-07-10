'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CopyButton } from '@/components/copy-button'

// Dev-only helper: in development we reveal the freshly-generated accept URL
// inline so a local dev can complete the accept-invite flow without an email
// provider. Next.js statically inlines this expression at build time, so the
// guarded branches are dropped from the production bundle.
const SHOW_DEV_INVITE_URL = process.env.NODE_ENV !== 'production'

interface Member {
  accountId: string
  email: string
  role: string
  createdAt: string | null
}

interface PendingInvite {
  id: string
  email: string
  role: string
  expiresAt: string
  createdAt: string
}

interface Props {
  workspaceId: string
  members: Member[]
  pendingInvites: PendingInvite[]
  canManageInvites: boolean
}

function RoleChip({ role }: { role: string }) {
  const tone =
    role === 'admin'
      ? 'bg-mint/15 text-mint'
      : role === 'editor'
      ? 'bg-warning/15 text-warning'
      : 'bg-overlay-1/[0.08] text-cream-gray'
  return (
    <span
      className={`px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] ${tone}`}
    >
      {role}
    </span>
  )
}

export function MembersSection({
  workspaceId,
  members,
  pendingInvites,
  canManageInvites,
}: Props) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'viewer' | 'editor' | 'admin'>('viewer')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastAcceptUrl, setLastAcceptUrl] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setPending(true)
    setError(null)
    setLastAcceptUrl(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), role }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.message ?? 'Could not create invite')
        return
      }
      setEmail('')
      setRole('viewer')
      if (SHOW_DEV_INVITE_URL && data?.acceptUrl) {
        setLastAcceptUrl(data.acceptUrl as string)
      }
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error')
    } finally {
      setPending(false)
    }
  }

  const revoke = async (inviteId: string) => {
    if (!confirm('Revoke this pending invite?')) return
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/invites/${inviteId}`,
        { method: 'DELETE' },
      )
      if (res.ok) router.refresh()
    } catch {
      // swallow; refresh below either way
    }
  }

  return (
    <div className="space-y-6">
      {/* Current members */}
      <div className="border border-border bg-overlay-1/[0.03]">
        <div className="border-b border-border px-5 py-3">
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
            Current members ({members.length})
          </span>
        </div>
        {members.length === 0 ? (
          <p className="px-5 py-4 text-sm text-cream-dim">No members yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {members.map((m) => (
              <li
                key={m.accountId}
                className="flex items-center justify-between gap-4 px-5 py-3 text-sm"
              >
                <span className="font-mono text-xs text-cream-bright break-all">
                  {m.email}
                </span>
                <RoleChip role={m.role} />
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Pending invites */}
      {pendingInvites.length > 0 && (
        <div className="border border-border bg-overlay-1/[0.03]">
          <div className="border-b border-border px-5 py-3">
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
              Pending invites ({pendingInvites.length})
            </span>
          </div>
          <ul className="divide-y divide-border">
            {pendingInvites.map((inv) => (
              <li
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
              >
                <span className="font-mono text-xs text-cream-bright break-all">
                  {inv.email}
                </span>
                <div className="flex items-center gap-3">
                  <RoleChip role={inv.role} />
                  <span className="font-mono text-[10px] text-cream-dim">
                    expires {new Date(inv.expiresAt).toLocaleDateString()}
                  </span>
                  {canManageInvites && (
                    <button
                      onClick={() => revoke(inv.id)}
                      className="border border-c-red/40 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-c-red hover:bg-c-red/10"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Invite form */}
      {canManageInvites && (
        <form
          onSubmit={submit}
          className="border border-border bg-overlay-1/[0.03] p-5 space-y-4"
        >
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
              Invite a member
            </p>
            <p className="mt-1 text-xs text-cream-dim">
              They&apos;ll receive an email with an accept link.
              {SHOW_DEV_INVITE_URL
                ? ' The URL is also revealed below for development.'
                : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@example.com"
              className="flex-1 min-w-[200px] border border-border bg-overlay-1/[0.03] px-3 py-2 text-sm text-cream-bright placeholder:text-cream-dim/50 focus:border-mint/40 focus:outline-none"
            />
            <select
              value={role}
              onChange={(e) =>
                setRole(e.target.value as 'viewer' | 'editor' | 'admin')
              }
              className="border border-border bg-overlay-1/[0.03] px-3 py-2 text-sm text-cream-bright focus:border-mint/40 focus:outline-none"
            >
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
              <option value="admin">Admin</option>
            </select>
            <button
              type="submit"
              disabled={pending}
              className="bg-mint px-5 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background hover:bg-mint-bright disabled:opacity-60"
            >
              {pending ? 'Sending…' : 'Send invite'}
            </button>
          </div>
          {error && <p className="text-sm text-c-red">{error}</p>}
          {SHOW_DEV_INVITE_URL && lastAcceptUrl && (
            <div className="border border-mint/30 bg-mint/5 p-3">
              <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-mint">
                Invite created — accept URL
              </p>
              <div className="mt-2 flex items-start gap-2">
                <code className="flex-1 break-all text-xs text-cream-bright">
                  {lastAcceptUrl}
                </code>
                <CopyButton text={lastAcceptUrl} label="Copy" />
              </div>
            </div>
          )}
        </form>
      )}
    </div>
  )
}
