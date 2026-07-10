import { requireUser } from '@/lib/auth/user'
import { logoutEverywhere } from './actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Security' }

/**
 * T-P3-04 — minimal "Log out everywhere" affordance. Bumps
 * `accounts.session_version`, invalidating every existing cookie for this
 * user. The next request from any other session redirects to /login.
 *
 * The fuller security settings page (2FA, recovery codes, audit log) is
 * tracked under T-P6-04 and is out of scope for the pre-pilot batch.
 */
export default async function SecurityPage() {
  const user = await requireUser()
  return (
    <div className="space-y-12">
      <header>
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Security</p>
        <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
          Account security
        </h1>
        <p className="mt-4 text-sm text-cream-gray">
          Signed in as <code className="text-cream-bright">{user.email}</code>.
        </p>
      </header>

      <section className="border border-border bg-overlay-1/[0.03] p-8">
        <h2 className="text-2xl font-semibold tracking-[-0.01em] text-cream-bright">
          Log out everywhere
        </h2>
        <p className="mt-3 text-sm text-cream-gray">
          End every other browser session that has signed in as you. Use this if you suspect a
          stolen device, a shared workstation, or a session you no longer recognize.
        </p>
        <form action={logoutEverywhere} className="mt-6">
          <button
            type="submit"
            className="bg-c-red px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-cream-bright transition-opacity hover:opacity-90"
          >
            Sign out of all other sessions
          </button>
        </form>
        <p className="mt-3 text-xs text-cream-dim">
          You'll be signed back in here automatically. Other browsers will be sent to the sign-in
          page on their next page load.
        </p>
      </section>
    </div>
  )
}
