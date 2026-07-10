'use client'

import { useState, useTransition } from 'react'
import { useSearchParams } from 'next/navigation'
import { requestMagicLink } from './actions'

export default function LoginForm() {
  const params = useSearchParams()
  const next = params.get('next') || '/dashboard'
  const [email, setEmail] = useState('')
  const [isPending, startTransition] = useTransition()
  const [state, setState] = useState<{ kind: 'idle' | 'sent' | 'error'; msg?: string }>({ kind: 'idle' })

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!email.trim()) return
    startTransition(async () => {
      const result = await requestMagicLink(email.trim(), next)
      if (result.ok) {
        setState({ kind: 'sent', msg: result.message })
      } else {
        setState({ kind: 'error', msg: result.message })
      }
    })
  }

  if (state.kind === 'sent') {
    return (
      <div className="border border-border bg-surface-3 px-8 py-10">
        <div className="mb-3 font-mono text-[11px] uppercase tracking-[0.2em] text-mint">
          Check your inbox
        </div>
        <h1 className="m-0 mb-3 font-display text-[32px] font-normal uppercase tracking-[0.1em] text-cream-bright">
          EN<span className="text-mint">/</span>GRAM
        </h1>
        <p className="m-0 mb-2 text-sm leading-relaxed text-cream-gray">
          {state.msg}
        </p>
        <p className="mt-4 mb-0 text-[13px] leading-relaxed text-cream-gray">
          The link expires in 20 minutes. Close this tab — clicking the email will sign you in directly.
        </p>
      </div>
    )
  }

  return (
    <div className="border border-border bg-surface-3 px-8 py-10">
      <div className="mb-3 font-mono text-[11px] uppercase tracking-[0.2em] text-mint">
        Sign in
      </div>
      <h1 className="m-0 mb-2 font-display text-[32px] font-normal uppercase tracking-[0.1em] text-cream-bright">
        EN<span className="text-mint">/</span>GRAM
      </h1>
      <p className="m-0 mb-6 text-[13px] leading-snug text-cream-gray">
        Enter your email and we&apos;ll send you a one-time link to sign in. No password needed.
      </p>
      <form onSubmit={onSubmit}>
        <input
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          disabled={isPending}
          className="box-border w-full border border-border bg-background px-3.5 py-3 font-mono text-[13px] tracking-[0.5px] text-cream-bright placeholder:text-cream-dim/60 outline-none rounded-[2px] focus:border-mint/60"
        />
        <button
          type="submit"
          disabled={isPending || !email.trim()}
          className="mt-3 w-full rounded-[2px] border-none bg-mint px-0 py-3 font-sans text-[12px] font-bold uppercase tracking-[1.5px] text-background disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isPending ? 'Sending…' : 'Send sign-in link'}
        </button>
        {state.kind === 'error' && (
          <div className="mt-3 min-h-[16px] text-[12px] text-c-red">
            {state.msg}
          </div>
        )}
      </form>
      <div className="mt-7 border-t border-border pt-5 text-[12px] leading-snug text-cream-gray">
        Not on Engram yet?{' '}
        <a href="https://app.cartisien.com/" className="text-mint no-underline">
          Join the waitlist
        </a>
      </div>
    </div>
  )
}
