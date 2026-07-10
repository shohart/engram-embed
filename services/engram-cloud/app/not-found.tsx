import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Page not found' }

export default function RootNotFound() {
  return (
    <div className="min-h-screen bg-background text-cream">
      <div className="mx-auto flex min-h-screen max-w-2xl flex-col items-start justify-center px-8 py-16">
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">
          404 — Page
        </p>
        <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
          We could not find that page.
        </h1>
        <p className="mt-5 max-w-lg text-sm text-cream-gray">
          The link may be incorrect or the page may have moved. Head back to the dashboard to
          continue.
        </p>
        <div className="mt-10 flex items-center gap-4">
          <Link
            href="/dashboard"
            className="border border-mint/40 bg-mint/10 px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-mint transition-colors hover:border-mint hover:bg-mint/20 hover:text-mint-bright"
          >
            Back to dashboard
          </Link>
          <Link
            href="/"
            className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-gray transition-colors hover:text-mint"
          >
            Home
          </Link>
        </div>
      </div>
    </div>
  )
}
