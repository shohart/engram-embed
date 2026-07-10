import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { readSessionFromCookie } from '@/lib/auth/session'
import LoginForm from './login-form'

export const metadata = {
  title: 'Sign in',
}

// H1 2026-05-17 — SSR auth guard. Without this, an already-authenticated
// user navigating to /login sees the (statically prerendered) login form
// hydrate client-side because the form does its own auth-agnostic render.
// readSessionFromCookie only verifies the HMAC — no DB roundtrip. A cookie
// that's been revoked via session_version bump would briefly redirect to
// /dashboard, where requireUser() does the DB check and bounces back here.
// That round-trip is benign and rare. `force-dynamic` is required because
// the page now reads cookies, which would otherwise opt the route into
// dynamic rendering implicitly — being explicit is clearer.
export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  const session = await readSessionFromCookie()
  if (session) redirect('/dashboard')

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 font-sans text-cream">
      <div className="w-full max-w-[420px]">
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  )
}
