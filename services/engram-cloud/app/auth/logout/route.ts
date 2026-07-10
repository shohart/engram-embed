import { NextResponse } from 'next/server'
import { SESSION_COOKIE_NAME } from '@/lib/auth/session'

export const dynamic = 'force-dynamic'

function logout() {
  const base = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  const res = NextResponse.redirect(new URL('/login', base).toString())
  res.cookies.delete(SESSION_COOKIE_NAME)
  return res
}

export function GET() {
  return logout()
}

export function POST() {
  return logout()
}
