export const runtime = 'nodejs'

import { NextRequest, NextResponse } from 'next/server'
import { requireUserJson } from '@/lib/auth/user'
import { stripe } from '@/lib/stripe'
import { PLANS, type Plan } from '@/lib/plans'

export async function POST(req: NextRequest) {
  const user = await requireUserJson()
  if ('__unauthorized' in user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const email = user.email

  let plan: Plan = 'personal'
  try {
    const body = await req.json()
    if (body.plan && body.plan in PLANS) {
      plan = body.plan as Plan
    }
  } catch {
    // default to personal
  }

  const planConfig = PLANS[plan]

  if (!planConfig.stripePriceId) {
    return NextResponse.json(
      { error: `Plan "${plan}" has no Stripe price configured` },
      { status: 400 }
    )
  }

  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.cartisien.com'

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [
        {
          price: planConfig.stripePriceId,
          quantity: 1,
        },
      ],
      // 14-day trial for all plans at launch
      subscription_data: {
        trial_period_days: 14,
      },
      customer_email: email,
      success_url: `${baseUrl}/dashboard?checkout=success`,
      cancel_url: `${baseUrl}/pricing`,
      metadata: {
        account_id: user.accountId,
        plan,
      },
      allow_promotion_codes: true,
    })

    return NextResponse.json({ url: session.url })
  } catch (err) {
    console.error('[stripe/checkout] Failed to create session:', err)
    return NextResponse.json(
      { error: 'Failed to create checkout session' },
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
