'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  CheckCircle2,
  Pencil,
  Eye,
  RotateCw,
  RefreshCw,
  Trash2,
  RotateCcw,
  Copy,
  Info,
  GitMerge,
  GitFork,
  Shuffle,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  type MenuItem,
  type MenuIconName,
  type MenuActionKind,
  clampMenuPosition,
} from '@/lib/canvas/context-menu-items'

// Map the string icon names from context-menu-items.ts back to actual
// lucide-react components. Keeping the mapping here (component side, not the
// pure module) lets the items file stay React-free for node-only tests.
const ICON_MAP: Record<MenuIconName, LucideIcon> = {
  'alert-triangle': AlertTriangle,
  'check-circle-2': CheckCircle2,
  pencil: Pencil,
  eye: Eye,
  'rotate-cw': RotateCw,
  'refresh-cw': RefreshCw,
  'trash-2': Trash2,
  'rotate-ccw': RotateCcw,
  copy: Copy,
  info: Info,
  'git-merge': GitMerge,
  'git-fork': GitFork,
  shuffle: Shuffle,
}

export interface ContextMenuProps {
  /** Cursor x coord (clientX) where the menu should anchor. */
  x: number
  /** Cursor y coord (clientY) where the menu should anchor. */
  y: number
  /** Menu rows to render, in order. */
  items: MenuItem[]
  /** Fires when the menu wants to close (ESC, outside-click, item click). */
  onClose: () => void
  /** Item-click handler. Receives the action discriminator. */
  onSelect: (action: MenuActionKind) => void
}

/**
 * Portal-rendered floating context menu. Closes on ESC, outside-click, or
 * scroll/resize (a scroll changes screen-relative coords so the menu would
 * point at the wrong place — easier to dismiss).
 *
 * Positioning runs in two passes: render at the cursor, measure, then clamp
 * to viewport via useLayoutEffect so the user never sees an off-screen frame.
 */
export function ContextMenu({ x, y, items, onClose, onSelect }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number }>({ x, y })

  // Clamp to viewport after first measurement. We re-measure on x/y change
  // because re-opening the menu on a different node fires this hook again.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const clamped = clampMenuPosition(
      { x, y },
      { width: rect.width, height: rect.height },
      { width: window.innerWidth, height: window.innerHeight },
    )
    setPos(clamped)
  }, [x, y, items])

  // ESC + outside-click + scroll-while-open all dismiss.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    function onPointerDown(e: PointerEvent) {
      // Use composedPath so we close even when the click target is a child
      // of something else portal-rendered above us.
      const el = ref.current
      if (!el) return
      const target = e.target as Node | null
      if (target && el.contains(target)) return
      onClose()
    }
    function onScroll() {
      onClose()
    }
    window.addEventListener('keydown', onKey)
    // capture: true so we still see clicks even if a child stopPropagation()s.
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [onClose])

  // SSR guard — createPortal requires document.body.
  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-testid="canvas-context-menu"
      // z-50 sits above React Flow controls (z-10) and selection overlays.
      // The min-width keeps the menu from looking squished when the longest
      // label is short ("Approve") on edges with few visible items.
      className="fixed z-50 min-w-[200px] border border-border bg-background py-1 shadow-2xl"
      style={{ left: pos.x, top: pos.y }}
      // Right-click inside the menu should not bubble back to the canvas
      // and re-trigger onNodeContextMenu on whatever is behind us.
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.length === 0 ? (
        <div className="px-3 py-2 font-mono text-[10px] uppercase tracking-[0.15em] text-cream-dim">
          No actions
        </div>
      ) : (
        items.map((item, idx) => {
          const Icon = ICON_MAP[item.iconName]
          return (
            <button
              key={`${item.action}-${idx}`}
              role="menuitem"
              data-action={item.action}
              data-disabled={item.disabled ? 'true' : 'false'}
              disabled={item.disabled}
              onClick={() => {
                if (item.disabled) return
                onSelect(item.action)
                onClose()
              }}
              className={cn(
                'flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-[11px] uppercase tracking-[0.08em] transition-colors',
                item.disabled
                  ? 'cursor-not-allowed opacity-50 text-cream-dim'
                  : item.danger
                    ? 'text-c-red hover:bg-c-red/10'
                    : item.primary
                      ? 'text-mint hover:bg-mint/10'
                      : 'text-cream-bright hover:bg-mint/10 hover:text-mint',
              )}
            >
              {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
              <span className="truncate">{item.label}</span>
            </button>
          )
        })
      )}
    </div>,
    document.body,
  )
}
