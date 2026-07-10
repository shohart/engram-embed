'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useState, useCallback, useTransition } from 'react'
import Link from 'next/link'
import {
  Search,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Pencil,
  FileText,
  Lightbulb,
  AlertTriangle,
  Zap,
  ShieldAlert,
  Clock,
  Archive,
  GitBranch,
  X,
} from 'lucide-react'
import { cn, relativeTimeNullable } from '@/lib/utils'
import { INQUIRY_STATUS_STYLES } from '@/lib/ui-constants'

interface InquiryRow {
  id: string
  text: string
  channel: string
  sourceApp: string | null
  serviceAccountLabel: string | null
  status: string
  confidence: number | null
  workspaceId: string
  workspaceName: string | null
  evidenceCount: number
  truthCount: number
  manualEditCount: number
  hasDisputed: boolean
  hasContradicted: boolean
  hasNeedsReview: boolean
  isAnswerStale: boolean
  lastModifiedAt: string | null
  lastModifiedByEmail: string | null
  createdAt: string | null
  updatedAt: string | null
}

interface WorkspaceOption {
  id: string
  name: string
}

interface ActorOption {
  id: string
  label: string
}

interface InquiryTableProps {
  rows: InquiryRow[]
  total: number
  page: number
  limit: number
  filters: {
    q?: string
    channel?: string
    status?: string
    flag?: string
    sourceApp?: string
    actorId?: string
    workspaceId?: string
    confidence?: string
    datePreset?: string
    dateFrom?: string
    dateTo?: string
    archived?: boolean
  }
  workspaces: WorkspaceOption[]
  distinctSourceApps: string[]
  distinctActors: ActorOption[]
}

const FLAGS = [
  { id: 'disputed', label: 'Disputed', icon: AlertTriangle },
  { id: 'contradicted', label: 'Contradicted', icon: Zap },
  { id: 'needs_review', label: 'Needs Review', icon: ShieldAlert },
  { id: 'stale', label: 'Stale Answer', icon: Clock },
  { id: 'manual', label: 'Manual Edits', icon: Pencil },
] as const

const CHANNELS = ['api', 'mcp', 'sdk', 'dashboard', 'webhook', 'connector'] as const
const STATUSES = ['completed', 'failed', 'partial', 'needs_review', 'corrected'] as const

const DATE_PRESETS = [
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: '90d', label: '90d' },
  { id: 'all', label: 'All time' },
] as const

const CONFIDENCE_CHIPS = [
  { id: 'low', label: 'Low' },
  { id: 'med', label: 'Med' },
  { id: 'high', label: 'High' },
] as const

const CHANNEL_STYLES: Record<string, string> = {
  api: 'bg-overlay-1/[0.08] text-cream-gray',
  mcp: 'bg-mint/10 text-mint',
  sdk: 'bg-overlay-1/[0.08] text-cream-gray',
  dashboard: 'bg-accent-subtle text-accent',
  webhook: 'bg-overlay-1/[0.08] text-cream-gray',
  connector: 'bg-overlay-1/[0.08] text-cream-gray',
}

function formatActor(value: string): string {
  // Local part of an email is the human-readable handle. UUIDs and labels
  // like 'system' / 'service account' have no @ and are returned as-is.
  const at = value.indexOf('@')
  if (at <= 0) return value
  return value.slice(0, at)
}

function ConfidenceDot({ value }: { value: number | null }) {
  if (value == null) return <span className="text-cream-dim">—</span>
  const pct = Math.round(value * 100)
  const color = pct >= 70 ? 'text-mint' : pct >= 40 ? 'text-warning' : 'text-c-red'
  return (
    <span className={cn('flex items-center gap-1.5 font-mono text-[11px]', color)}>
      <CircleDot className="h-3 w-3" />
      {pct}%
    </span>
  )
}

function RowActions({
  inquiryId,
  isArchived,
  onArchive,
  archiving,
}: {
  inquiryId: string
  isArchived: boolean
  onArchive: () => void
  archiving: boolean
}) {
  return (
    <div className="flex items-center justify-end gap-1 opacity-60 transition-opacity group-hover:opacity-100">
      <Link
        href={`/dashboard/inquiries/${inquiryId}?panel=canvas`}
        title="Open canvas"
        aria-label="Open canvas"
        className="flex h-7 w-7 items-center justify-center border border-transparent text-cream-dim transition-colors hover:border-border hover:text-mint"
      >
        <GitBranch className="h-3.5 w-3.5" />
      </Link>
      <button
        type="button"
        onClick={onArchive}
        disabled={archiving || isArchived}
        title={isArchived ? 'Already archived' : 'Archive'}
        aria-label={isArchived ? 'Already archived' : 'Archive'}
        className="flex h-7 w-7 items-center justify-center border border-transparent text-cream-dim transition-colors hover:border-border hover:text-cream-bright disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-transparent disabled:hover:text-cream-dim"
      >
        <Archive className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

export function InquiryTable({
  rows,
  total,
  page,
  limit,
  filters,
  workspaces,
  distinctSourceApps,
  distinctActors,
}: InquiryTableProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [search, setSearch] = useState(filters.q ?? '')
  const [archiveId, setArchiveId] = useState<string | null>(null)
  const [showCustomDate, setShowCustomDate] = useState<boolean>(
    Boolean(filters.dateFrom || filters.dateTo),
  )
  const [isPending, startTransition] = useTransition()

  const updateFilter = useCallback(
    (key: string, value: string | undefined) => {
      const params = new URLSearchParams(searchParams.toString())
      if (value) {
        params.set(key, value)
      } else {
        params.delete(key)
      }
      params.delete('page')
      router.push(`/dashboard/inquiries?${params.toString()}`)
    },
    [router, searchParams],
  )

  const handleSearch = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault()
      updateFilter('q', search || undefined)
    },
    [search, updateFilter],
  )

  const handleArchive = useCallback(
    (inquiryId: string) => {
      setArchiveId(inquiryId)
      ;(async () => {
        try {
          await fetch(`/api/inquiries/${inquiryId}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ status: 'archived' }),
          })
          // Re-query with ?archived=true so the user sees the archive happened
          // (otherwise the row vanishes silently). Keep all other filters.
          const params = new URLSearchParams(searchParams.toString())
          params.set('archived', 'true')
          params.delete('page')
          startTransition(() => router.push(`/dashboard/inquiries?${params.toString()}`))
        } finally {
          setArchiveId(null)
        }
      })()
    },
    [router, searchParams],
  )

  const totalPages = Math.ceil(total / limit)
  const showWorkspaceFilter = workspaces.length > 1

  const activeFilterCount =
    (filters.q ? 1 : 0) +
    (filters.channel ? 1 : 0) +
    (filters.status ? 1 : 0) +
    (filters.sourceApp ? 1 : 0) +
    (filters.actorId ? 1 : 0) +
    (filters.workspaceId ? 1 : 0) +
    (filters.confidence ? 1 : 0) +
    (filters.flag ? 1 : 0) +
    (filters.datePreset && filters.datePreset !== 'all' ? 1 : 0) +
    (filters.dateFrom ? 1 : 0) +
    (filters.dateTo ? 1 : 0) +
    (filters.archived ? 1 : 0)

  const handleReset = useCallback(() => {
    setSearch('')
    router.push('/dashboard/inquiries')
  }, [router])

  const selectClass =
    'border border-border bg-overlay-1/[0.03] px-3 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-cream-gray focus:border-mint/40 focus:outline-none'

  return (
    <div className="space-y-4">
      {/* Search + result count + reset */}
      <div className="flex flex-wrap items-center gap-3">
        <form onSubmit={handleSearch} className="relative flex-1 min-w-[260px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cream-dim" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search inquiries, claims, and evidence..."
            aria-label="Search inquiries"
            className="w-full border border-border bg-overlay-1/[0.03] py-2.5 pl-10 pr-4 font-mono text-[12px] text-cream-bright placeholder:text-cream-dim focus:border-mint/40 focus:outline-none"
          />
        </form>
        <div className="flex items-center gap-3">
          <span className="font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
            {total} {total === 1 ? 'inquiry' : 'inquiries'}
          </span>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1 border border-border bg-overlay-1/[0.03] px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-cream-gray transition-colors hover:border-mint/40 hover:text-mint"
            >
              <X className="h-3 w-3" />
              Reset {activeFilterCount} filter{activeFilterCount === 1 ? '' : 's'}
            </button>
          )}
        </div>
      </div>

      {/* Dropdown filters row */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={filters.channel ?? ''}
          onChange={(e) => updateFilter('channel', e.target.value || undefined)}
          aria-label="Filter by channel"
          className={selectClass}
        >
          <option value="">All channels</option>
          {CHANNELS.map((ch) => (
            <option key={ch} value={ch}>{ch}</option>
          ))}
        </select>

        <select
          value={filters.status ?? ''}
          onChange={(e) => updateFilter('status', e.target.value || undefined)}
          aria-label="Filter by status"
          className={selectClass}
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{s.replace('_', ' ')}</option>
          ))}
        </select>

        {distinctSourceApps.length > 0 && (
          <select
            value={filters.sourceApp ?? ''}
            onChange={(e) => updateFilter('sourceApp', e.target.value || undefined)}
            aria-label="Filter by connector"
            className={selectClass}
          >
            <option value="">All connectors</option>
            {distinctSourceApps.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        )}

        {distinctActors.length > 0 && (
          <select
            value={filters.actorId ?? ''}
            onChange={(e) => updateFilter('actorId', e.target.value || undefined)}
            aria-label="Filter by user"
            className={selectClass}
          >
            <option value="">All users</option>
            {distinctActors.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
        )}

        {showWorkspaceFilter && (
          <select
            value={filters.workspaceId ?? ''}
            onChange={(e) => updateFilter('workspaceId', e.target.value || undefined)}
            aria-label="Filter by workspace"
            className={selectClass}
          >
            <option value="">All workspaces</option>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
        )}
      </div>

      {/* Chip filters: date, confidence, archived, review flags. All on one
          row at desktop widths so the table has more room. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {DATE_PRESETS.map(({ id, label }) => {
            const active = (filters.datePreset ?? 'all') === id && !filters.dateFrom && !filters.dateTo
            return (
              <button
                key={id}
                onClick={() => updateFilter('datePreset', id === 'all' ? undefined : id)}
                className={cn(
                  'border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
                  active
                    ? 'border-mint/40 bg-mint/10 text-mint'
                    : 'border-border bg-overlay-1/[0.03] text-cream-dim hover:border-mint/30 hover:text-cream-bright',
                )}
              >
                {label}
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => {
              const next = !showCustomDate
              setShowCustomDate(next)
              if (!next) {
                updateFilter('dateFrom', undefined)
                updateFilter('dateTo', undefined)
              }
            }}
            aria-pressed={showCustomDate}
            title="Pick a custom date range"
            className={cn(
              'border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
              showCustomDate || filters.dateFrom || filters.dateTo
                ? 'border-mint/40 bg-mint/10 text-mint'
                : 'border-border bg-overlay-1/[0.03] text-cream-dim hover:border-mint/30 hover:text-cream-bright',
            )}
          >
            Custom
          </button>
          {(showCustomDate || filters.dateFrom || filters.dateTo) && (
            <span className="flex items-center gap-1.5">
              <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-cream-dim">From</span>
              <input
                type="date"
                value={filters.dateFrom ?? ''}
                onChange={(e) => updateFilter('dateFrom', e.target.value || undefined)}
                aria-label="From date"
                className="border border-border bg-overlay-1/[0.03] px-2 py-1 font-mono text-[10px] text-cream-gray focus:border-mint/40 focus:outline-none"
              />
              <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-cream-dim">To</span>
              <input
                type="date"
                value={filters.dateTo ?? ''}
                onChange={(e) => updateFilter('dateTo', e.target.value || undefined)}
                aria-label="To date"
                className="border border-border bg-overlay-1/[0.03] px-2 py-1 font-mono text-[10px] text-cream-gray focus:border-mint/40 focus:outline-none"
              />
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => updateFilter('confidence', undefined)}
            className={cn(
              'border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
              !filters.confidence
                ? 'border-mint/40 bg-mint/10 text-mint'
                : 'border-border bg-overlay-1/[0.03] text-cream-dim hover:border-mint/30 hover:text-cream-bright',
            )}
          >
            All
          </button>
          {CONFIDENCE_CHIPS.map(({ id, label }) => {
            const active = filters.confidence === id
            return (
              <button
                key={id}
                onClick={() => updateFilter('confidence', active ? undefined : id)}
                className={cn(
                  'border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
                  active
                    ? 'border-mint/40 bg-mint/10 text-mint'
                    : 'border-border bg-overlay-1/[0.03] text-cream-dim hover:border-mint/30 hover:text-cream-bright',
                )}
              >
                {label}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {FLAGS.map(({ id, label, icon: Icon }) => {
            const active = filters.flag === id
            return (
              <button
                key={id}
                onClick={() => updateFilter('flag', active ? undefined : id)}
                title={`Filter: ${label}`}
                aria-pressed={active}
                aria-label={`Toggle ${label} filter`}
                className={cn(
                  'flex h-[26px] w-[26px] items-center justify-center border transition-colors',
                  active
                    ? 'border-warning/40 bg-warning/10 text-warning'
                    : 'border-border bg-overlay-1/[0.03] text-cream-dim hover:border-warning/30 hover:text-cream-bright',
                )}
              >
                <Icon className="h-3 w-3" />
              </button>
            )
          })}
        </div>

        <button
          onClick={() => updateFilter('archived', filters.archived ? undefined : 'true')}
          aria-pressed={filters.archived ?? false}
          className={cn(
            'ml-auto flex items-center gap-1.5 border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
            filters.archived
              ? 'border-cream-dim/40 bg-overlay-1/[0.06] text-cream-bright'
              : 'border-border bg-overlay-1/[0.03] text-cream-dim hover:border-cream-dim/30 hover:text-cream-gray',
          )}
        >
          <Archive className="h-3 w-3" />
          {filters.archived ? 'Showing archived' : 'Show archived'}
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="border border-dashed border-border p-12 text-center">
          <Search className="mx-auto h-10 w-10 text-cream-dim" />
          <p className="mt-4 text-sm text-cream-gray">No inquiries match your filters.</p>
          <p className="mt-1 text-sm text-cream-dim">
            Try widening the date range or clearing review flags. Archived inquiries are hidden by default.
          </p>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={handleReset}
              className="mt-4 inline-flex items-center gap-1 border border-mint/40 bg-mint/10 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.15em] text-mint transition-colors hover:bg-mint/15"
            >
              <X className="h-3 w-3" />
              Reset {activeFilterCount} filter{activeFilterCount === 1 ? '' : 's'}
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto border border-border">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border bg-overlay-1/[0.02]">
                <th className="px-4 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">Inquiry</th>
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">Source</th>
                {showWorkspaceFilter && (
                  <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">Workspace</th>
                )}
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">Status</th>
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">Confidence</th>
                <th className="px-3 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">Flags</th>
                <th className="px-3 py-3 text-right font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">Last modified</th>
                <th className="w-[80px] px-2 py-3 text-right font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-dim">Actions</th>
              </tr>
            </thead>

            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className={cn(
                    'group border-b border-border last:border-b-0 transition-colors hover:bg-overlay-1/[0.04]',
                    row.status === 'archived' ? 'opacity-60' : '',
                  )}
                >
                  <td className="max-w-[360px] px-4 py-3">
                    <Link
                      href={`/dashboard/inquiries/${row.id}`}
                      className="block truncate text-sm text-cream-bright transition-colors group-hover:text-mint"
                    >
                      {row.text}
                    </Link>
                    <div className="mt-1 flex items-center gap-3 font-mono text-[10px] text-cream-dim">
                      <span className="flex items-center gap-1" title="Evidence chunks">
                        <FileText className="h-3 w-3" />
                        {row.evidenceCount}
                      </span>
                      <span className="flex items-center gap-1" title="Truth claims">
                        <Lightbulb className="h-3 w-3" />
                        {row.truthCount}
                      </span>
                      {row.manualEditCount > 0 && (
                        <span className="flex items-center gap-1 text-accent" title="Manual edits">
                          <Pencil className="h-3 w-3" />
                          {row.manualEditCount}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="max-w-[180px] px-3 py-3">
                    <div className="flex flex-col gap-1">
                      <span
                        className={cn(
                          'inline-block w-fit px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]',
                          CHANNEL_STYLES[row.channel] ?? 'bg-overlay-1/[0.08] text-cream-gray',
                        )}
                      >
                        {row.channel}
                      </span>
                      {row.sourceApp && (
                        <span className="block truncate font-mono text-[10px] text-cream-dim" title={row.sourceApp}>
                          {row.sourceApp}
                        </span>
                      )}
                    </div>
                  </td>
                  {showWorkspaceFilter && (
                    <td className="max-w-[160px] px-3 py-3">
                      <span className="block truncate font-mono text-[11px] text-cream-gray" title={row.workspaceName ?? row.workspaceId}>
                        {row.workspaceName ?? '—'}
                      </span>
                    </td>
                  )}
                  <td className="px-3 py-3">
                    <span
                      className={cn(
                        'inline-block px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]',
                        INQUIRY_STATUS_STYLES[row.status] ?? 'bg-overlay-1/[0.08] text-cream-gray',
                      )}
                    >
                      {row.status.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <ConfidenceDot value={row.confidence} />
                  </td>

                  <td className="px-3 py-3">
                    <div className="flex flex-wrap items-center gap-1">
                      {row.hasDisputed && (
                        <span title="Has disputed claims/edges" className="flex items-center border border-c-red/30 bg-c-red/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-c-red">
                          <AlertTriangle className="h-2.5 w-2.5" />
                        </span>
                      )}
                      {row.hasContradicted && (
                        <span title="Has contradictions" className="flex items-center border border-c-red/30 bg-c-red/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-c-red">
                          <Zap className="h-2.5 w-2.5" />
                        </span>
                      )}
                      {row.hasNeedsReview && (
                        <span title="Needs review" className="flex items-center border border-warning/40 bg-warning/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-warning">
                          <ShieldAlert className="h-2.5 w-2.5" />
                        </span>
                      )}
                      {row.isAnswerStale && (
                        <span title="Answer may be stale" className="flex items-center border border-warning/40 bg-warning/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-warning">
                          <Clock className="h-2.5 w-2.5" />
                        </span>
                      )}
                      {!row.hasDisputed && !row.hasContradicted && !row.hasNeedsReview && !row.isAnswerStale && (
                        <span className="font-mono text-[10px] text-cream-dim">—</span>
                      )}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right">
                    <div className="font-mono text-[11px] text-cream-gray">{relativeTimeNullable(row.lastModifiedAt)}</div>
                    {row.lastModifiedByEmail && (
                      <div
                        className="mt-0.5 max-w-[160px] truncate font-mono text-[10px] text-cream-dim"
                        title={row.lastModifiedByEmail}
                      >
                        {formatActor(row.lastModifiedByEmail)}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-3 text-right">
                    <RowActions
                      inquiryId={row.id}
                      isArchived={row.status === 'archived'}
                      onArchive={() => handleArchive(row.id)}
                      archiving={archiveId === row.id || isPending}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-cream-dim">
            Showing {(page - 1) * limit + 1}
            {rows.length > 1 ? `–${(page - 1) * limit + rows.length}` : ''} of {total}
          </p>
          <div className="flex items-center gap-2">
            {page > 1 ? (
              <Link
                href={`/dashboard/inquiries?${new URLSearchParams({
                  ...Object.fromEntries(
                    Object.entries(filters).filter(([, v]) => v !== undefined && v !== false && v !== ''),
                  ),
                  page: String(page - 1),
                } as Record<string, string>).toString()}`}
                aria-label="Previous page"
                className="flex h-8 w-8 items-center justify-center border border-border text-cream-gray transition-colors hover:border-mint/40 hover:text-mint"
              >
                <ChevronLeft className="h-4 w-4" />
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="flex h-8 w-8 items-center justify-center border border-border text-cream-dim opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </span>
            )}
            <span className="font-mono text-[11px] text-cream-gray">
              {page} / {Math.max(totalPages, 1)}
            </span>
            {page < totalPages ? (
              <Link
                href={`/dashboard/inquiries?${new URLSearchParams({
                  ...Object.fromEntries(
                    Object.entries(filters).filter(([, v]) => v !== undefined && v !== false && v !== ''),
                  ),
                  page: String(page + 1),
                } as Record<string, string>).toString()}`}
                aria-label="Next page"
                className="flex h-8 w-8 items-center justify-center border border-border text-cream-gray transition-colors hover:border-mint/40 hover:text-mint"
              >
                <ChevronRight className="h-4 w-4" />
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="flex h-8 w-8 items-center justify-center border border-border text-cream-dim opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
