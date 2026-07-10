export const runtime = 'nodejs'

import { NextRequest, NextResponse } from 'next/server'
import { requireUserJson } from '@/lib/auth/user'
import { stripe } from '@/lib/stripe'

export async function POST(_req: NextRequest) {
  const user = await requireUserJson()
  if ('__unauthorized' in user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!user.stripeCustomerId) {
    return NextResponse.json(
      { error: 'No billing account found. Complete a checkout first.' },
      { status: 404 }
    )
  }

  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.cartisien.com'

  try {
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      return_url: `${baseUrl}/dashboard/billing`,
    })

    return NextResponse.json({ url: portalSession.url })
  } catch (err) {
    console.error('[stripe/portal] Failed to create portal session:', err)
    return NextResponse.json(
      { error: 'Failed to create portal session' },
      { status: 500 }
    )
  }
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'POST, OPTIONS' },
  })
}
