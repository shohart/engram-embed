import Link from 'next/link'
import { Database, Key, ArrowRight } from 'lucide-react'
import { cn, relativeTime } from '@/lib/utils'
import { UsageBar } from './usage-bar'

interface WorkspaceCardProps {
  id: string
  name: string
  slug: string
  keyPrefix: string | null
  usage: {
    memoryOps: number
    storageBytes: number
    period: string
  }
  opsLimit: number
  createdAt: string | Date
  className?: string
}

export function WorkspaceCard({
  id,
  name,
  slug,
  keyPrefix,
  usage,
  opsLimit,
  createdAt,
  className,
}: WorkspaceCardProps) {
  return (
    <Link
      href={`/dashboard/workspaces/${id}`}
      className={cn(
        'group block border border-border bg-overlay-1/[0.03] p-6',
        'transition-all hover:border-mint/40 hover:bg-overlay-1/[0.06]',
        className
      )}
    >
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center border border-mint/30 bg-mint/10">
            <Database className="h-4 w-4 text-mint" />
          </div>
          <div>
            <h3 className="text-lg font-semibold tracking-[-0.01em] text-cream-bright group-hover:text-mint">
              {name}
            </h3>
            <p className="font-mono text-[11px] text-cream-dim">{slug}</p>
          </div>
        </div>
        <ArrowRight className="h-4 w-4 text-cream-dim opacity-0 transition-opacity group-hover:opacity-100" />
      </div>

      <div className="mt-5">
        <UsageBar used={usage.memoryOps} limit={opsLimit} period={usage.period} />
      </div>

      <div className="mt-5 flex items-center justify-between border-t border-border pt-4">
        {keyPrefix ? (
          <div className="flex items-center gap-1.5 font-mono text-[11px] text-cream-gray">
            <Key className="h-3 w-3" />
            <span>{keyPrefix}••••</span>
          </div>
        ) : (
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">No API key</div>
        )}
        <span className="font-mono text-[11px] text-cream-dim">{relativeTime(createdAt)}</span>
      </div>
    </Link>
  )
}
