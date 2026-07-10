'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Menu, X } from 'lucide-react'
import ThemeToggle from '@/components/theme-toggle'

interface NavLink {
  href: string
  label: string
  badge?: boolean
}

interface DashboardNavProps {
  links: NavLink[]
  reviewCount: number
  userEmail: string
}

/**
 * Responsive top-nav for the dashboard. Desktop (>= lg) shows the full nav row;
 * mobile collapses to a hamburger that opens a vertical menu. Body scroll is
 * left alone — the menu is short and a brief overflow on tiny screens is
 * acceptable for demo. Closes on link click or escape.
 */
export default function DashboardNav({ links, reviewCount, userEmail }: DashboardNavProps) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      {/* Desktop nav — visible at lg+ */}
      <div className="hidden items-center gap-8 text-sm lg:flex">
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="relative font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-gray transition-colors hover:text-mint"
          >
            {l.label}
            {l.badge && reviewCount > 0 && (
              <span className="ml-1.5 inline-flex h-[16px] min-w-[16px] items-center justify-center border border-warning/40 bg-warning/15 px-1 font-mono text-[9px] font-semibold text-warning">
                {reviewCount > 99 ? '99+' : reviewCount}
              </span>
            )}
          </Link>
        ))}
        <a
          href="https://docs.cartisien.com"
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-gray transition-colors hover:text-mint"
        >
          Docs
        </a>
        <span className="font-mono text-[11px] text-cream-dim">{userEmail}</span>
        <form action="/auth/logout" method="post">
          <button
            type="submit"
            className="font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-gray transition-colors hover:text-c-red"
          >
            Logout
          </button>
        </form>
      </div>

      {/* Theme toggle — single instance, always reachable. Placed before the
      mobile hamburger so a tap-target sits at the right edge at both
      breakpoints. */}
      <ThemeToggle />

      {/* Mobile controls — visible below lg */}
      <div className="flex items-center gap-2 lg:hidden">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="mobile-nav-menu"
          className="inline-flex h-11 w-11 items-center justify-center border border-border text-cream-gray transition-colors hover:border-mint/40 hover:text-cream-bright"
          data-testid="mobile-nav-toggle"
        >
          {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </div>

      {/* Mobile dropdown — anchored under the nav bar */}
      {open && (
        <div
          id="mobile-nav-menu"
          className="absolute left-0 right-0 top-full z-40 border-b border-border bg-background/98 backdrop-blur-sm lg:hidden"
          data-testid="mobile-nav-menu"
        >
          <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-4">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                onClick={() => setOpen(false)}
                className="relative flex min-h-[44px] items-center justify-between font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-gray transition-colors hover:text-mint"
              >
                <span>{l.label}</span>
                {l.badge && reviewCount > 0 && (
                  <span className="inline-flex h-[16px] min-w-[16px] items-center justify-center border border-warning/40 bg-warning/15 px-1 font-mono text-[9px] font-semibold text-warning">
                    {reviewCount > 99 ? '99+' : reviewCount}
                  </span>
                )}
              </Link>
            ))}
            <a
              href="https://docs.cartisien.com"
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className="flex min-h-[44px] items-center font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-gray transition-colors hover:text-mint"
            >
              Docs
            </a>
            <div className="mt-2 flex items-center justify-between border-t border-border pt-3">
              <span className="font-mono text-[11px] text-cream-dim">{userEmail}</span>
              <form action="/auth/logout" method="post">
                <button
                  type="submit"
                  className="min-h-[44px] font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-gray transition-colors hover:text-c-red"
                >
                  Logout
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
