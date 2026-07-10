import { NextResponse, type NextRequest } from 'next/server'
import { decodeSession } from './lib/auth/session'

// T-PHASE8-FIX 2026-05-14 — force Node runtime so process.env (and .env-loaded vars
// like SESSION_SECRET) are available. Default Next.js edge runtime cannot read
// non-NEXT_PUBLIC_ env vars at runtime, which made decodeSession() silently fail.
export const runtime = 'nodejs'

const PROTECTED_PREFIXES = [
  '/dashboard',
  '/api/stripe/checkout',
  '/api/stripe/portal',
  '/api/workspaces',
  '/api/inquiries',
]

const COOKIE_NAME = 'engram_session'

// H8 2026-05-17 — conservative baseline security headers applied to every
// response that passes through middleware. CSP allows 'unsafe-inline' /
// 'unsafe-eval' because Next.js hydration and some dependencies require
// inline scripts and eval-based code paths in production. A nonce-based
// CSP is a future hardening task tracked separately. img-src includes
// data: and blob: for canvas exports and inline thumbnails; connect-src
// allows wss: so the dev HMR socket and any future websocket transports
// keep working without per-route overrides.
const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "connect-src 'self' https: wss:",
].join('; ')

// Routes that must keep "no-referrer" so magic-link tokens in the URL never
// leak via document.referrer (SEC1). next.config.ts pins the header there,
// and the /auth/verify GET handler also sets it on the HTML response — but
// in practice middleware runs AFTER next.config headers, so writing
// Referrer-Policy here would overwrite "no-referrer" with the weaker
// "strict-origin-when-cross-origin". Skip the write on those paths.
function isTokenBearingRoute(pathname: string): boolean {
  return pathname === '/login' || pathname.startsWith('/auth/')
}

function applySecurityHeaders(res: NextResponse, pathname: string): NextResponse {
  res.headers.set('X-Frame-Options', 'DENY')
  res.headers.set('X-Content-Type-Options', 'nosniff')
  if (!isTokenBearingRoute(pathname)) {
    res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  }
  res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.headers.set('Content-Security-Policy', CSP)
  return res
}

function isProtected(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/') || pathname.startsWith(p + '?'))
}

function sameOrigin(req: NextRequest): boolean {
  // Accept only requests whose Origin (preferred) or Referer matches NEXT_PUBLIC_APP_URL.
  // Blocks cross-site CSRF on cookie-authenticated POST/PUT/DELETE state-changing routes.
  const expected = process.env.NEXT_PUBLIC_APP_URL || ''
  if (!expected) return true // dev fallback
  const origin = req.headers.get('origin')
  if (origin) return origin === expected
  const referer = req.headers.get('referer')
  if (referer) return referer.startsWith(expected + '/') || referer === expected
  // No Origin/Referer on state-changing request → reject
  return false
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // Stripe webhook uses its own signature verification — never touch it.
  // Also skip security headers: Stripe POSTs from its own infrastructure
  // and the response body is server-to-server.
  if (pathname.startsWith('/api/stripe/webhook')) {
    return NextResponse.next()
  }

  if (!isProtected(pathname)) {
    return applySecurityHeaders(NextResponse.next(), pathname)
  }

  // API-key authenticated requests bypass cookie/CSRF checks. The route handler's
  // own requireApiKey() validates the Bearer token. CSRF only matters for cookie
  // auth — Bearer tokens can't be replayed by a malicious cross-origin page.
  const authHeader = req.headers.get('authorization') ?? ''
  if (authHeader.startsWith('Bearer ek_')) {
    return applySecurityHeaders(NextResponse.next(), pathname)
  }

  // CSRF guard for state-changing API requests. Only relevant when a session
  // cookie is present — that's the credential a malicious page could replay.
  // No cookie → request will fall through to "unauthorized" below anyway.
  const cookieValue = req.cookies.get(COOKIE_NAME)?.value
  const unsafe = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS'
  if (cookieValue && unsafe && pathname.startsWith('/api/') && !sameOrigin(req)) {
    return applySecurityHeaders(NextResponse.json({ error: 'csrf_blocked' }, { status: 403 }), pathname)
  }

  const session = await decodeSession(cookieValue)
  if (session) {
    return applySecurityHeaders(NextResponse.next(), pathname)
  }

  // API routes → 401 JSON; pages → redirect to /login
  if (pathname.startsWith('/api/')) {
    return applySecurityHeaders(NextResponse.json({ error: 'unauthorized' }, { status: 401 }), pathname)
  }
  const url = req.nextUrl.clone()
  url.pathname = '/login'
  url.searchParams.set('next', pathname)
  // The redirect target is /login (a token-bearing route), so pass that
  // pathname so we don't write a weaker Referrer-Policy onto the response.
  return applySecurityHeaders(NextResponse.redirect(url), url.pathname)
}

export const config = {
  matcher: [
    '/((?!_next|favicon\\.ico|robots\\.txt|sitemap\\.xml|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
}
