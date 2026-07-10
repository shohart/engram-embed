'use client'

import { useState } from 'react'
import { Copy, Check, RefreshCw, AlertTriangle, Eye, EyeOff } from 'lucide-react'
import { cn } from '@/lib/utils'

interface ApiKeyDisplayProps {
  /** Key prefix (first 16 chars) — safe to always show */
  prefix: string
  /** Full plaintext key — only available once at creation/rotation */
  fullKey?: string
  workspaceId: string
  onRotated?: (newKey: string, newPrefix: string) => void
  className?: string
}

export function ApiKeyDisplay({
  prefix,
  fullKey: initialFullKey,
  workspaceId,
  onRotated,
  className,
}: ApiKeyDisplayProps) {
  const [fullKey, setFullKey] = useState<string | null>(initialFullKey ?? null)
  const [currentPrefix, setCurrentPrefix] = useState(prefix)
  const [revealed, setRevealed] = useState(!!initialFullKey)
  const [copied, setCopied] = useState(false)
  const [rotating, setRotating] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)

  const displayValue = revealed && fullKey
    ? fullKey
    : `${currentPrefix}••••••••••••••••`

  async function handleCopy() {
    const val = fullKey ?? prefix
    await navigator.clipboard.writeText(val)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  async function handleRotate() {
    if (!showConfirm) {
      setShowConfirm(true)
      return
    }

    setRotating(true)
    setShowConfirm(false)

    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/rotate-key`, {
        method: 'POST',
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error ?? 'Rotation failed')
      }

      const { key, prefix: newPrefix } = await res.json()
      setFullKey(key)
      setCurrentPrefix(newPrefix)
      setRevealed(true)
      onRotated?.(key, newPrefix)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to rotate key'
      alert(message)
    } finally {
      setRotating(false)
    }
  }

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex items-center gap-2">
        <div
          className={cn(
            'flex flex-1 items-center rounded-lg border border-border bg-surface-2 px-3 py-2.5',
            'font-mono text-sm'
          )}
        >
          <span className="text-foreground-2 select-all break-all">{displayValue}</span>
        </div>

        {fullKey && (
          <button
            onClick={() => setRevealed((r) => !r)}
            className="rounded-lg border border-border bg-surface p-2.5 text-muted transition-colors hover:text-foreground"
            title={revealed ? 'Hide key' : 'Reveal key'}
          >
            {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}

        <button
          onClick={handleCopy}
          className="rounded-lg border border-border bg-surface p-2.5 text-muted transition-colors hover:text-foreground"
          title="Copy key"
        >
          {copied ? (
            <Check className="h-4 w-4 text-accent" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
        </button>
      </div>

      {!fullKey && (
        <p className="flex items-start gap-1.5 text-xs text-muted">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
          This key was generated before this session. Only the prefix is shown. Rotate the
          key to get a new one.
        </p>
      )}

      {fullKey && initialFullKey && (
        <p className="flex items-start gap-1.5 text-xs text-warning">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          This key will only be shown once. Copy it now and store it securely.
        </p>
      )}

      <div className="flex items-center gap-3">
        {showConfirm ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-warning">
              This will invalidate your current key. Are you sure?
            </span>
            <button
              onClick={handleRotate}
              className="rounded-md bg-danger px-3 py-1 text-xs font-medium text-white hover:opacity-90"
            >
              Yes, rotate
            </button>
            <button
              onClick={() => setShowConfirm(false)}
              className="rounded-md border border-border px-3 py-1 text-xs text-muted hover:text-foreground"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            onClick={handleRotate}
            disabled={rotating}
            className={cn(
              'flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5',
              'text-xs font-medium text-muted transition-colors',
              'hover:border-danger hover:text-danger',
              'disabled:cursor-not-allowed disabled:opacity-50'
            )}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', rotating && 'animate-spin')} />
            {rotating ? 'Rotating...' : 'Rotate key'}
          </button>
        )}
      </div>
    </div>
  )
}
