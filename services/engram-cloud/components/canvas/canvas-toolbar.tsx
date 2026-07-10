'use client'

import {
  Maximize2,
  Eye,
  EyeOff,
  Pencil,
  StickyNote,
  Link2,
  Terminal,
  History,
  RotateCcw,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface CanvasToolbarProps {
  showRemovedEdges: boolean
  showSystemEdges: boolean
  showManualEdges: boolean
  onToggleRemovedEdges: () => void
  onToggleSystemEdges: () => void
  onToggleManualEdges: () => void
  onFitView: () => void
  onResetLayout: () => void
  onAddAnnotation: () => void
  onStartEdgeCreation: () => void
  onOpenDeveloperView: () => void
  /**
   * When false, mutation affordances (Note, Connect) are hidden. View-only
   * controls (Fit, filter toggles, Developer View) stay. The server still
   * enforces permissions on the underlying API calls — this is UX-only.
   */
  canEdit?: boolean
}

export function CanvasToolbar({
  showRemovedEdges,
  showSystemEdges,
  showManualEdges,
  onToggleRemovedEdges,
  onToggleSystemEdges,
  onToggleManualEdges,
  onFitView,
  onResetLayout,
  onAddAnnotation,
  onStartEdgeCreation,
  onOpenDeveloperView,
  canEdit = true,
}: CanvasToolbarProps) {
  return (
    <div className="absolute left-3 top-3 z-10 hidden md:flex items-center gap-1.5">
      <button
        onClick={onFitView}
        title="Fit view"
        className="flex h-8 w-8 items-center justify-center border border-border bg-background text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
      >
        <Maximize2 className="h-3.5 w-3.5" />
      </button>

      <button
        onClick={onResetLayout}
        title="Reset layout to standard positions"
        className="flex h-8 items-center gap-1.5 border border-border bg-background px-2 font-mono text-[9px] uppercase tracking-[0.1em] text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
      >
        <RotateCcw className="h-3 w-3" />
        Reset
      </button>

      <div className="mx-1 h-5 w-px bg-border" />

      <button
        onClick={onToggleSystemEdges}
        title={showSystemEdges ? 'Hide system edges' : 'Show system edges'}
        className={cn(
          'flex h-8 items-center gap-1.5 border px-2 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
          showSystemEdges
            ? 'border-border bg-background text-cream-gray hover:border-mint/40'
            : 'border-border bg-overlay-1/[0.06] text-cream-dim hover:border-mint/40',
        )}
      >
        {showSystemEdges ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
        System
      </button>

      <button
        onClick={onToggleManualEdges}
        title={showManualEdges ? 'Hide manual edges' : 'Show manual edges'}
        className={cn(
          'flex h-8 items-center gap-1.5 border px-2 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
          showManualEdges
            ? 'border-warning/30 bg-warning/10 text-warning hover:border-warning/50'
            : 'border-border bg-overlay-1/[0.06] text-cream-dim hover:border-mint/40',
        )}
      >
        <Pencil className="h-3 w-3" />
        Manual
      </button>

      <button
        onClick={onToggleRemovedEdges}
        title={showRemovedEdges ? 'Hide removed edges (exit history mode)' : 'Show removed edges (history mode)'}
        className={cn(
          'flex h-8 items-center gap-1.5 border px-2 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors',
          showRemovedEdges
            ? 'border-warning/40 bg-warning/10 text-warning hover:border-warning/60'
            : 'border-border bg-overlay-1/[0.06] text-cream-dim hover:border-mint/40',
        )}
      >
        <History className="h-3 w-3" />
        History
      </button>

      {canEdit && (
        <>
          <div className="mx-1 h-5 w-px bg-border" />

          <button
            onClick={onAddAnnotation}
            title="Add annotation"
            className="flex h-8 items-center gap-1.5 border border-border bg-background px-2 font-mono text-[9px] uppercase tracking-[0.1em] text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
          >
            <StickyNote className="h-3 w-3" />
            Note
          </button>

          <button
            onClick={onStartEdgeCreation}
            title="Add connection"
            className="flex h-8 items-center gap-1.5 border border-border bg-background px-2 font-mono text-[9px] uppercase tracking-[0.1em] text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
          >
            <Link2 className="h-3 w-3" />
            Connect
          </button>
        </>
      )}

      <div className="mx-1 h-5 w-px bg-border" />

      <button
        onClick={onOpenDeveloperView}
        title="Developer View"
        className="flex h-8 items-center gap-1.5 border border-border bg-background px-2 font-mono text-[9px] uppercase tracking-[0.1em] text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
      >
        <Terminal className="h-3 w-3" />
        Developer View
      </button>
    </div>
  )
}
