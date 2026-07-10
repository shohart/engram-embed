import Stripe from 'stripe'

let _stripe: Stripe | null = null
function getStripe(): Stripe {
  if (!_stripe) {
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
      apiVersion: '2024-12-18.acacia' as any,
    })
  }
  return _stripe
}

export const stripe = new Proxy({} as Stripe, {
  get(_t, prop) {
    return (getStripe() as any)[prop]
  },
})

export function buildSuccessUrl(baseUrl: string): string {
  return `${baseUrl}/dashboard?checkout=success`
}

export function buildCancelUrl(baseUrl: string): string {
  return `${baseUrl}/pricing`
}
