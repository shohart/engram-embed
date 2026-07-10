export const runtime = 'nodejs'

import { NextRequest, NextResponse } from 'next/server'
import { stripe } from '@/lib/stripe'
import {
  provisionAccount,
  updateSubscriptionStatus,
} from '@/lib/provisioning'
import { getPlanFromPriceId } from '@/lib/plans'
import { sendWelcomeEmail, sendPaymentFailedEmail, sendTrialEndingEmail } from '@/lib/email'
import { getDb, stripeEvents } from '@/lib/db'
import { eq } from 'drizzle-orm'
import type Stripe from 'stripe'

export async function POST(req: NextRequest) {
  // Must read raw body BEFORE any JSON parsing — Stripe signature requires it
  const body = await req.text()
  const sig = req.headers.get('stripe-signature')

  if (!sig) {
    return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 })
  }

  let event: Stripe.Event

  try {
    event = stripe.webhooks.constructEvent(
      body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET!
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[stripe/webhook] Signature verification failed:', message)
    return NextResponse.json({ error: `Webhook Error: ${message}` }, { status: 400 })
  }

  // Idempotency: skip events we've already recorded.
  // We insert AFTER successful processing so a retry of a failed event re-runs.
  const db = getDb()
  const existing = await db
    .select({ eventId: stripeEvents.eventId })
    .from(stripeEvents)
    .where(eq(stripeEvents.eventId, event.id))
    .limit(1)

  if (existing.length > 0) {
    console.info(`[stripe/webhook] Skipping duplicate event ${event.id} (${event.type})`)
    return NextResponse.json({ received: true, duplicate: true })
  }

  // Process synchronously so a failure returns a non-200 and Stripe retries.
  // Firing-and-forgetting here risked customers getting paid-but-unprovisioned
  // on transient DB / Stripe API errors.
  try {
    await processEvent(event)
  } catch (err) {
    console.error(`[stripe/webhook] Failed to process event ${event.type} (${event.id}):`, err)
    return NextResponse.json({ error: 'processing_failed' }, { status: 500 })
  }

  await db
    .insert(stripeEvents)
    .values({ eventId: event.id, type: event.type })
    .onConflictDoNothing()

  return NextResponse.json({ received: true })
}

async function processEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session

      if (session.mode !== 'subscription') break
      if (!session.customer_email && !session.customer_details?.email) break

      const email =
        session.customer_details?.email ??
        session.customer_email ??
        ''

      const customerId =
        typeof session.customer === 'string'
          ? session.customer
          : session.customer?.id ?? ''

      const subscriptionId =
        typeof session.subscription === 'string'
          ? session.subscription
          : session.subscription?.id ?? ''

      if (!customerId || !subscriptionId) {
        console.error('[stripe/webhook] checkout.session.completed missing customer/subscription')
        break
      }

      // Fetch full subscription to get price details
      const subscription = await stripe.subscriptions.retrieve(subscriptionId)
      const priceId = subscription.items.data[0]?.price.id ?? ''
      const plan = getPlanFromPriceId(priceId) ?? 'personal'

      const trialEnd = subscription.trial_end
        ? new Date(subscription.trial_end * 1000)
        : undefined

      const result = await provisionAccount({
        email,
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        stripePriceId: priceId,
        plan,
        trialEnd,
        currentPeriodStart: new Date(subscription.current_period_start * 1000),
        currentPeriodEnd: new Date(subscription.current_period_end * 1000),
      })

      console.info(
        `[stripe/webhook] Provisioned account for ${email}: workspace=${result.workspace.id} isNew=${result.isNew}`
      )

      // Send welcome email — raw key is ONLY available here, this is the sole delivery window
      await sendWelcomeEmail({
        email,
        apiKey: result.apiKey,
        workspaceId: result.workspace.id,
        workspaceSlug: result.workspace.slug,
        plan,
        isNew: result.isNew,
      })

      console.info(
        `[stripe/webhook] Provisioned + emailed ${email}: workspace=${result.workspace.id} prefix=${result.apiKey.slice(0, 16)}`
      )
      break
    }

    case 'customer.subscription.updated': {
      const sub = event.data.object as Stripe.Subscription
      const priceId = sub.items.data[0]?.price.id ?? ''
      const plan = getPlanFromPriceId(priceId) ?? 'personal'

      // T-P2-02 — drive past_due_since from Stripe transitions.
      // Set the first time we see past_due; clear when status returns to
      // active/trialing.
      const pastDueSince =
        sub.status === 'past_due'
          ? new Date() // first sighting; auth middleware tolerates a NULL backfill
          : sub.status === 'active' || sub.status === 'trialing'
            ? null      // explicit reset
            : undefined // leave whatever is there

      await updateSubscriptionStatus(sub.id, {
        plan,
        status: sub.status,
        stripePriceId: priceId,
        trialEnd: sub.trial_end ? new Date(sub.trial_end * 1000) : null,
        currentPeriodStart: new Date(sub.current_period_start * 1000),
        currentPeriodEnd: new Date(sub.current_period_end * 1000),
        ...(pastDueSince !== undefined ? { pastDueSince } : {}),
      })

      console.info(`[stripe/webhook] Subscription updated: ${sub.id} → plan=${plan} status=${sub.status}`)
      break
    }

    case 'customer.subscription.deleted': {
      const sub = event.data.object as Stripe.Subscription

      await updateSubscriptionStatus(sub.id, {
        status: 'canceled',
        canceledAt: new Date(),
      })

      console.info(`[stripe/webhook] Subscription canceled: ${sub.id}`)
      break
    }

    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice
      const subscriptionId =
        typeof invoice.subscription === 'string'
          ? invoice.subscription
          : invoice.subscription?.id ?? null

      if (!subscriptionId) break

      // T-P2-02 — also stamp past_due_since here so the auth middleware can
      // count the grace window from the first payment failure even if the
      // `customer.subscription.updated` event arrived later/never.
      await updateSubscriptionStatus(subscriptionId, {
        status: 'past_due',
        pastDueSince: new Date(),
      })

      console.warn(`[stripe/webhook] Payment failed for subscription: ${subscriptionId}`)

      // Fetch customer email for dunning email
      if (invoice.customer_email) {
        const planEntry = getPlanFromPriceId(
          typeof invoice.lines?.data[0]?.price?.id === 'string'
            ? invoice.lines.data[0].price.id
            : ''
        ) ?? 'personal'
        await sendPaymentFailedEmail({ email: invoice.customer_email, plan: planEntry })
      }
      break
    }

    case 'customer.subscription.trial_will_end': {
      const sub = event.data.object as Stripe.Subscription

      // Fetch customer email and send upgrade nudge
      if (sub.customer && typeof sub.customer === 'string') {
        const customer = await stripe.customers.retrieve(sub.customer) as Stripe.Customer
        if (customer.email && sub.trial_end) {
          await sendTrialEndingEmail({
            email: customer.email,
            trialEndDate: new Date(sub.trial_end * 1000),
          })
        }
      }
      console.info(`[stripe/webhook] Trial ending nudge sent for subscription: ${sub.id}`)
      break
    }

    default:
      console.debug(`[stripe/webhook] Unhandled event type: ${event.type}`)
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
