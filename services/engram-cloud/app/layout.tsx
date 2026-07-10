import type { Metadata } from 'next'
import { cookies, headers } from 'next/headers'
import './globals.css'

export const metadata: Metadata = {
  title: {
    default: 'Engram — Memory infrastructure for AI agents',
    template: '%s | Engram',
  },
  description:
    'Hosted memory-as-a-service for AI agents. Store, recall, and manage memories via REST API or MCP server. Built on the open-source @cartisien/engram library.',
  keywords: ['AI agents', 'memory', 'MCP', 'RAG', 'vector search', 'Engram'],
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.cartisien.com'
  ),
  openGraph: {
    type: 'website',
    siteName: 'Engram',
    title: 'Engram — Memory infrastructure for AI agents',
    description:
      'Hosted memory-as-a-service for AI agents. REST API + MCP server.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Engram',
    description: 'Memory infrastructure for AI agents',
  },
}

// engram_theme cookie values:
//   'dark'   → force dark
//   'light'  → force light
//   'system' or unset → honor prefers-color-scheme via Sec-CH-Prefers-Color-Scheme
//
// We resolve the class server-side to avoid FOUC. If the client hint isn't
// available (most browsers don't send it without a request header request),
// we default to 'dark' for the system case — preserving the existing brand
// experience for first-time visitors who haven't opted in to light yet.
async function resolveThemeClass(): Promise<string> {
  const cookieStore = await cookies()
  const choice = cookieStore.get('engram_theme')?.value
  if (choice === 'light') return ''
  if (choice === 'dark') return 'dark'
  const hdrs = await headers()
  const hint = hdrs.get('sec-ch-prefers-color-scheme')
  if (hint === 'light') return ''
  return 'dark'
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const themeClass = await resolveThemeClass()
  return (
    <html lang="en" className={themeClass} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  )
}
