import { cn } from '@/lib/utils'
import { formatOps } from '@/lib/plans'

interface UsageBarProps {
  used: number
  limit: number
  label?: string
  period?: string
  className?: string
}

export function UsageBar({ used, limit, label, period, className }: UsageBarProps) {
  const pct = limit === Infinity ? 0 : Math.min(100, (used / limit) * 100)

  const barColor =
    pct >= 95
      ? 'bg-danger'
      : pct >= 80
      ? 'bg-warning'
      : 'bg-accent'

  const textColor =
    pct >= 95
      ? 'text-danger'
      : pct >= 80
      ? 'text-warning'
      : 'text-accent'

  return (
    <div className={cn('space-y-2', className)}>
      {(label || period) && (
        <div className="flex items-center justify-between text-sm">
          {label && <span className="font-medium text-foreground">{label}</span>}
          {period && <span className="text-muted">{period}</span>}
        </div>
      )}

      {/* Track */}
      <div className="h-2 w-full overflow-hidden rounded-full bg-surface-3">
        <div
          className={cn('h-full rounded-full transition-all duration-500', barColor)}
          style={{ width: limit === Infinity ? '0%' : `${pct}%` }}
        />
      </div>

      {/* Numbers */}
      <div className="flex items-center justify-between text-xs">
        <span className={cn('font-mono font-medium', textColor)}>
          {formatOps(used)} used
        </span>
        <span className="font-mono text-muted">
          {limit === Infinity ? 'Unlimited' : `${formatOps(limit)} limit`}
        </span>
      </div>

      {pct >= 80 && limit !== Infinity && (
        <p className={cn('text-xs', textColor)}>
          {pct >= 95
            ? 'You are at the usage limit. Upgrade to continue.'
            : 'Approaching usage limit — consider upgrading.'}
        </p>
      )}
    </div>
  )
}
