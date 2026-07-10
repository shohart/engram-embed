import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Inquiry not found' }

export default function InquiryNotFound() {
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-6 py-3">
        <Link
          href="/dashboard/inquiries"
          className="flex h-8 w-8 items-center justify-center border border-border text-cream-dim transition-colors hover:border-mint/40 hover:text-mint"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Inquiry</p>
          <p className="mt-0.5 font-mono text-[11px] text-cream-dim">Not found</p>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center px-8">
        <div className="w-full max-w-xl border border-border bg-overlay-1/[0.03] p-10">
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">
            404 — Inquiry
          </p>
          <h1 className="mt-5 text-3xl font-bold tracking-[-0.02em] leading-[1.1] text-cream-bright">
            We could not find that inquiry.
          </h1>
          <p className="mt-4 text-sm text-cream-gray">
            The link may be incorrect, the inquiry may have been removed, or you may not have
            access to the workspace it belongs to.
          </p>
          <div className="mt-8 flex items-center gap-4">
            <Link
              href="/dashboard/inquiries"
              className="border border-mint/40 bg-mint/10 px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-mint transition-colors hover:border-mint hover:bg-mint/20 hover:text-mint-bright"
            >
              Back to inquiries
            </Link>
            <Link
              href="/dashboard"
              className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-cream-gray transition-colors hover:text-mint"
            >
              Dashboard
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
