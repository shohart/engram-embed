'use client'

import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

type Choice = 'light' | 'dark'

const COOKIE = 'engram_theme'
const MAX_AGE = 60 * 60 * 24 * 365 // one year

/**
 * Read the persisted theme choice. Legacy 'system' values (from the prior
 * 3-state toggle) resolve to the effective theme at read time, so existing
 * users don't see a sudden flip on first paint.
 */
function readCookie(): Choice {
  if (typeof document === 'undefined') return 'dark'
  const m = document.cookie.match(/(?:^|; )engram_theme=([^;]+)/)
  const raw = m ? decodeURIComponent(m[1] ?? '') : ''
  if (raw === 'light' || raw === 'dark') return raw
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function writeCookie(choice: Choice) {
  document.cookie = `${COOKIE}=${choice}; Max-Age=${MAX_AGE}; Path=/; SameSite=Lax`
}

function applyClass(choice: Choice) {
  document.documentElement.classList.toggle('dark', choice === 'dark')
}

export default function ThemeToggle() {
  // Default to 'dark' for initial paint to match the server-side default in
  // app/layout.tsx. The real value is read on mount.
  const [choice, setChoice] = useState<Choice>('dark')

  useEffect(() => {
    const initial = readCookie()
    setChoice(initial)
    applyClass(initial)
  }, [])

  function toggle() {
    const next: Choice = choice === 'dark' ? 'light' : 'dark'
    setChoice(next)
    writeCookie(next)
    applyClass(next)
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={choice === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      title={choice === 'dark' ? 'Dark theme' : 'Light theme'}
      className="inline-flex h-7 w-7 items-center justify-center border border-border text-cream-gray transition-colors hover:border-mint/40 hover:text-cream-bright"
      data-testid="theme-toggle"
      data-theme-choice={choice}
    >
      {choice === 'dark' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
    </button>
  )
}
