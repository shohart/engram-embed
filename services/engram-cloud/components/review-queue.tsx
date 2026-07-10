'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useState, useTransition } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Link2,
  ShieldAlert,
  Zap,
} from 'lucide-react'
import { cn, relativeTimeNullable } from '@/lib/utils'
import type { FlagType, ReviewQueueItem } from '@/lib/review-queue'

interface ReviewQueueProps {
  items: ReviewQueueItem[]
  total: number
  page: number
  limit: number
  flagFilter: FlagType | null
  counts: Record<FlagType | 'all', number>
  canResolveByWorkspace: Record<string, boolean>
}

const CHIPS: Array<{
  id: FlagType | 'all'
  label: string
  icon: typeof AlertTriangle
}> = [
  { id: 'all', label: 'All', icon: ShieldAlert },
  { id: 'disputed_claim', label: 'Disputed', icon: AlertTriangle },
  { id: 'needs_review_edge', label: 'Needs review', icon: ShieldAlert },
  { id: 'stale_answer', label: 'Stale answers', icon: Clock },
  { id: 'contradicted_claim', label: 'Contradictions', icon: Zap },
]

const TYPE_META: Record<
  FlagType,
  { label: string; icon: typeof AlertTriangle; tone: string }
> = {
  disputed_claim: {
    label: 'Disputed claim',
    icon: AlertTriangle,
    tone: 'border-c-red/40 bg-c-red/10 text-c-red',
  },
  disputed_edge: {
    label: 'Disputed edge',
    icon: AlertTriangle,
    tone: 'border-c-red/40 bg-c-red/10 text-c-red',
  },
  needs_review_edge: {
    label: 'Needs review',
    icon: ShieldAlert,
    tone: 'border-warning/40 bg-warning/10 text-warning',
  },
  stale_answer: {
    label: 'Stale answer',
    icon: Clock,
    tone: 'border-warning/40 bg-warning/10 text-warning',
  },
  contradicted_claim: {
    label: 'Contradiction',
    icon: Zap,
    tone: 'border-c-red/40 bg-c-red/10 text-c-red',
  },
}

function truncate(s: string, n: number): string {
  if (s.length <= n) return s
  return s.slice(0, n - 1) + '…'
}

interface RowProps {
  item: ReviewQueueItem
  canResolve: boolean
  onResolved: () => void
}

function ReviewRow({ item, canResolve, onResolved }: RowProps) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const meta = TYPE_META[item.flagType]
  const Icon = meta.icon

  // Build the resolve URL. For stale answers we trigger the existing
  // regenerate-answer endpoint instead of a status flip. Other flag types
  // hit the review-resolve route, keyed by node or edge id.
  const resolveUrl =
    item.flagType === 'stale_answer'
      ? `/api/inquiries/${item.inquiryId}/regenerate-answer`
      : `/api/review/${item.affectedNodeId ?? item.affectedEdgeId}/resolve`

  const resolveBody =
    item.flagType === 'stale_answer'
      ? undefined
      : JSON.stringify({
          inquiryId: item.inquiryId,
          kind: item.affectedNodeId ? 'node' : 'edge',
        })

  const focusId = item.affectedNodeId ?? ''
  const inquiryHref = focusId
    ? `/dashboard/inquiries/${item.inquiryId}?focus=${focusId}`
    : `/dashboard/inquiries/${item.inquiryId}`

  const handleResolve = useCallback(() => {
    setError(null)
    startTransition(async () => {
      try {
        const res = await fetch(resolveUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: resolveBody,
        })
        if (!res.ok) {
          const text = await res.text()
          throw new Error(text || `HTTP ${res.status}`)
        }
        onResolved()
        router.refresh()
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        setError(msg)
      }
    })
  }, [resolveBody, resolveUrl, onResolved, router])

  return (
    <tr className="group border-b border-border last:border-b-0 transition-colors hover:bg-overlay-1/[0.03]">
      <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-cream-dim">
        {relativeTimeNullable(item.triggeredAt)}
      </td>
      <td className="px-3 py-3">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]',
            meta.tone,
          )}
        >
          <Icon className="h-3 w-3" />
          {meta.label}
        </span>
      </td>
      <td className="max-w-[260px] px-3 py-3">
        <Link
          href={inquiryHref}
          className="block truncate text-sm text-cream-bright transition-colors hover:text-mint"
        >
          {truncate(item.inquiryText, 80)}
        </Link>
      </td>
      <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-cream-gray">
        {item.workspaceName}
      </td>
      <td className="max-w-[280px] px-3 py-3">
        <span className="block truncate text-sm text-cream-gray" title={item.affectedLabel}>
          {truncate(item.affectedLabel, 90)}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-cream-dim">
        {item.lastActorEmail ?? '—'}
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right">
        <div className="flex items-center justify-end gap-1.5">
          <Link
            href={inquiryHref}
            title="Open inquiry"
            className="flex h-7 w-7 items-center justify-center border border-border text-cream-dim transition-colors hover:border-mint/40 hover:text-mint"
          >
            <Link2 className="h-3.5 w-3.5" />
          </Link>
          {canResolve && (
            <button
              type="button"
              onClick={handleResolve}
              disabled={pending}
              title={
                item.flagType === 'stale_answer'
                  ? 'Regenerate answer'
                  : 'Mark resolved'
              }
              className={cn(
                'flex h-7 w-7 items-center justify-center border transition-colors',
                pending
                  ? 'border-border bg-overlay-1/[0.03] text-cream-dim opacity-60'
                  : 'border-border text-cream-dim hover:border-mint/40 hover:text-mint',
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
            </button>
          )}
          <Link
            href={inquiryHref}
            className="flex h-7 w-7 items-center justify-center text-cream-dim opacity-0 transition-opacity group-hover:opacity-100"
          >
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        {error && (
          <p className="mt-1 font-mono text-[10px] text-c-red">
            {truncate(error, 60)}
          </p>
        )}
      </td>
    </tr>
  )
}

export function ReviewQueue({
  items,
  total,
  page,
  limit,
  flagFilter,
  counts,
  canResolveByWorkspace,
}: ReviewQueueProps) {
  const router = useRouter()
  const searchParams = useSearchParams()

  const updateFilter = useCallback(
    (id: FlagType | 'all') => {
      const params = new URLSearchParams(searchParams.toString())
      if (id === 'all') params.delete('flag')
      else params.set('flag', id)
      params.delete('page')
      const qs = params.toString()
      router.push(qs ? `/dashboard/review?${qs}` : '/dashboard/review')
    },
    [router, searchParams],
  )

  const totalPages = Math.max(1, Math.ceil(total / limit))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
          Filter
        </span>
        {CHIPS.map(({ id, label, icon: Icon }) => {
          const active =
            id === 'all' ? flagFilter === null : flagFilter === id
          const n = counts[id] ?? 0
          return (
            <button
              key={id}
              onClick={() => updateFilter(id)}
              className={cn(
                'flex items-center gap-1.5 border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
                active
                  ? 'border-warning/40 bg-warning/10 text-warning'
                  : 'border-border bg-overlay-1/[0.03] text-cream-dim hover:border-warning/30 hover:text-cream-bright',
              )}
            >
              <Icon className="h-3 w-3" />
              {label}
              <span className="ml-1 text-cream-dim">{n}</span>
            </button>
          )
        })}
      </div>

      {items.length === 0 ? (
        <div className="border border-dashed border-border p-12 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-cream-dim" />
          <p className="mt-4 text-sm text-cream-gray">Nothing flagged.</p>
          <p className="mt-1 text-sm text-cream-dim">
            Disputed claims, contradictions, and stale answers will appear
            here for review.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-border">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border bg-overlay-1/[0.02]">
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
                  When
                </th>
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
                  Type
                </th>
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
                  Inquiry
                </th>
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
                  Workspace
                </th>
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
                  Affected
                </th>
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
                  Last actor
                </th>
                <th className="px-3 py-3 text-right font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <ReviewRow
                  key={`${item.flagType}:${item.affectedNodeId ?? item.affectedEdgeId}`}
                  item={item}
                  canResolve={
                    canResolveByWorkspace[item.workspaceId] ?? false
                  }
                  onResolved={() => router.refresh()}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="font-mono text-[11px] text-cream-dim">
            {total} flagged item{total !== 1 ? 's' : ''}
          </p>
          <div className="flex items-center gap-2">
            {page > 1 && (
              <Link
                href={`/dashboard/review?${(() => {
                  const p = new URLSearchParams(searchParams.toString())
                  p.set('page', String(page - 1))
                  return p.toString()
                })()}`}
                className="flex h-8 w-8 items-center justify-center border border-border text-cream-gray transition-colors hover:border-mint/40 hover:text-mint"
              >
                <ChevronLeft className="h-4 w-4" />
              </Link>
            )}
            <span className="font-mono text-[11px] text-cream-gray">
              {page} / {totalPages}
            </span>
            {page < totalPages && (
              <Link
                href={`/dashboard/review?${(() => {
                  const p = new URLSearchParams(searchParams.toString())
                  p.set('page', String(page + 1))
                  return p.toString()
                })()}`}
                className="flex h-8 w-8 items-center justify-center border border-border text-cream-gray transition-colors hover:border-mint/40 hover:text-mint"
              >
                <ChevronRight className="h-4 w-4" />
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

