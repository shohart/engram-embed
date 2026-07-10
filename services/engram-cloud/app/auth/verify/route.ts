import { NextRequest, NextResponse } from 'next/server'
import postgres from 'postgres'
import { consumeMagicToken } from '@/lib/auth/magic-link'
import { encodeSession, issueClaims, SESSION_COOKIE_NAME } from '@/lib/auth/session'

// T-P3-04 — read the user's current session_version when minting a cookie
// so the cookie matches the DB at issue time.
let _sql: ReturnType<typeof postgres> | null = null
function sql() {
  if (!_sql) _sql = postgres(process.env.DATABASE_URL!, { max: 4 })
  return _sql
}

async function readSessionVersion(accountId: string): Promise<number> {
  const rows = await sql()<Array<{ session_version: number }>>`
    SELECT session_version FROM accounts WHERE id = ${accountId}
  `
  return rows[0]?.session_version ?? 1
}

export const dynamic = 'force-dynamic'

function appUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  return new URL(path, base).toString()
}

function errorRedirect(reason: string) {
  const u = new URL(appUrl('/login'))
  u.searchParams.set('error', reason)
  // SEC1 — even error redirects from /auth/verify must not leak the token-
  // bearing URL to the destination via Referer.
  const res = NextResponse.redirect(u.toString())
  res.headers.set('referrer-policy', 'no-referrer')
  return res
}

function sanitizeNext(raw: string | null): string {
  const v = raw || '/dashboard'
  return v.startsWith('/') && !v.startsWith('//') ? v : '/dashboard'
}

/**
 * GET /auth/verify?token=...&next=...
 *
 * Magic-link tokens are one-shot, and email clients (Gmail, Outlook Safe Links,
 * corporate proxies) prefetch URLs to generate previews — that would consume
 * the token before the user clicks. So GET renders a lightweight landing page
 * that auto-submits a POST via JS. Bots without JS never consume the token.
 */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token')
  const next = sanitizeNext(req.nextUrl.searchParams.get('next'))
  if (!token) return errorRedirect('missing_token')

  const escT = token.replace(/[^A-Za-z0-9_-]/g, '')
  const escN = next.replace(/[^A-Za-z0-9_\-/?.=&]/g, '')

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="robots" content="noindex,nofollow" />
<meta name="referrer" content="no-referrer" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Signing you in…</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Agdasima:wght@700&family=Azeret+Mono:wght@400;600&family=Inter:wght@400;500;600;700&display=swap');
  html,body{margin:0;padding:0;height:100%;background:#111;color:#e7e6d9;font-family:Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
  .wrap{min-height:100%;display:flex;align-items:center;justify-content:center;padding:32px}
  .card{max-width:440px;width:100%;border:1px solid #2a2a2a;background:rgba(255,255,255,0.03);padding:40px;text-align:center}
  .mark{font-family:Agdasima,sans-serif;font-weight:700;font-size:22px;letter-spacing:0.5em;color:#f5f2e8;margin-bottom:32px}
  .mark span{color:#86bba3}
  .eyebrow{font-family:'Azeret Mono',monospace;font-size:11px;letter-spacing:0.3em;text-transform:uppercase;color:#666658;margin-bottom:16px}
  h1{font-size:28px;font-weight:700;letter-spacing:-0.02em;line-height:1.1;margin:0 0 12px;color:#f5f2e8}
  p{font-size:14px;color:#9a9a8a;margin:0 0 24px;line-height:1.6}
  button{display:inline-block;background:#86bba3;color:#111;border:none;font-family:'Azeret Mono',monospace;font-size:11px;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;padding:14px 32px;cursor:pointer;transition:background .15s}
  button:hover{background:#a8d5ba}
  .spinner{display:inline-block;width:14px;height:14px;border:2px solid rgba(231,230,217,0.2);border-top-color:#86bba3;border-radius:50%;animation:spin .8s linear infinite;margin-right:8px;vertical-align:-2px}
  @keyframes spin{to{transform:rotate(360deg)}}
  noscript p{color:#e7e6d9}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <div class="mark">CARTISIEN<span>/</span>ENGRAM</div>
    <div class="eyebrow">Secure sign-in</div>
    <h1 id="title"><span class="spinner"></span>Signing you in…</h1>
    <p id="sub">Verifying your magic link. This will only take a moment.</p>
    <form id="f" method="POST" action="/auth/verify">
      <input type="hidden" name="token" value="${escT}" />
      <input type="hidden" name="next" value="${escN}" />
      <noscript>
        <p>JavaScript is disabled. Click below to continue.</p>
        <button type="submit">Continue</button>
      </noscript>
    </form>
    <script>
      (function(){
        try { document.getElementById('f').submit(); } catch (e) {}
      })();
    </script>
  </div>
</div>
</body>
</html>`

  return new NextResponse(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
      // SEC1 — prevent the token-bearing URL from leaking to third-party
      // scripts (Cloudflare Zaraz, analytics, etc.) via document.referrer
      // on the next navigation. next.config.ts also sets this header for
      // /auth/:path*; both layers are intentional defense-in-depth.
      'referrer-policy': 'no-referrer',
    },
  })
}

export async function POST(req: NextRequest) {
  const form = await req.formData()
  const token = (form.get('token') as string | null) ?? ''
  const next = sanitizeNext((form.get('next') as string | null) ?? null)
  if (!token) return errorRedirect('missing_token')

  const result = await consumeMagicToken(token)
  if (!result.ok) return errorRedirect(result.reason)

  // T-P3-04 — embed the user's current session_version in the cookie so a
  // future bump (logout-everywhere / password rotation) invalidates this
  // cookie at the next requireUser() call.
  const sessionVersion = await readSessionVersion(result.accountId)
  const claims = issueClaims(result.email, result.accountId, sessionVersion)
  const cookieValue = await encodeSession(claims)

  const res = NextResponse.redirect(appUrl(next), 303)
  res.cookies.set(SESSION_COOKIE_NAME, cookieValue, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  })
  return res
}
