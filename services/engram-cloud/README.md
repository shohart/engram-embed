# engram-cloud

Web dashboard, marketing site, Stripe checkout, and billing portal for **Engram Cloud** — a hosted memory-as-a-service product built on `@cartisien/engram`.

## Stack

- **Next.js 15** (App Router, TypeScript)
- **Clerk** — authentication (sign-in, sign-up, middleware)
- **Stripe** — subscriptions, checkout, customer portal, webhooks
- **Drizzle ORM** + `postgres` driver — Postgres schema + migrations
- **Tailwind CSS** — dark-themed UI

## Environment variables

Create a `.env.local` file at the project root:

```env
# Clerk — https://dashboard.clerk.com
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_...
CLERK_SECRET_KEY=sk_live_...

# Clerk redirect URLs (must match Clerk dashboard settings)
NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL=/dashboard
NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL=/dashboard

# Stripe — https://dashboard.stripe.com
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_DEV=price_...
STRIPE_PRICE_TEAM=price_...
STRIPE_PRICE_PRO=price_...

# Database — Postgres connection string
DATABASE_URL=postgresql://user:password@host:5432/engram_cloud

# App URLs
NEXT_PUBLIC_APP_URL=https://app.engram.dev
NEXT_PUBLIC_API_URL=https://api.engram.dev

# Email (Resend — https://resend.com)
RESEND_API_KEY=re_...
```

### Stripe price IDs

Create three recurring prices in the Stripe dashboard (monthly billing):

| Plan | Price | Env var |
|------|-------|---------|
| Dev  | $29/mo | `STRIPE_PRICE_DEV` |
| Team | $99/mo | `STRIPE_PRICE_TEAM` |
| Pro  | $299/mo | `STRIPE_PRICE_PRO` |

## Local development

### Prerequisites

- Node.js 18+ (project uses 25.x)
- A Postgres database (local or remote — Neon, Supabase, Railway all work)
- Stripe CLI for webhook forwarding

### Install

```bash
cd services/engram-cloud
npm install
```

### Database setup

For local dev, create tables directly (no migration files needed):

```bash
# Run this once to create all tables
node -e "
  require('dotenv').config({ path: '.env.local' });
  const { createTables } = require('./lib/db');
  createTables().then(() => { console.log('Tables created'); process.exit(0); });
"
```

For production migrations with Drizzle Kit:

```bash
npm run db:generate   # generate migration files
npm run db:migrate    # apply migrations
```

### Stripe webhook (local)

Install the [Stripe CLI](https://stripe.com/docs/stripe-cli) and forward webhooks to your local server:

```bash
stripe listen --forward-to localhost:3000/api/stripe/webhook
```

Copy the webhook signing secret printed by the CLI into `STRIPE_WEBHOOK_SECRET`.

### Start dev server

```bash
npm run dev
# Open http://localhost:3000
```

## API key lifecycle

1. **Creation**: On `checkout.session.completed`, `provisionAccount()` generates a key, stores only the SHA-256 hash + prefix in the `api_keys` table, and returns the raw key **once**.
2. **Delivery**: The raw key must be emailed via Resend (or similar) inside the webhook handler — see the TODO comment in `app/api/stripe/webhook/route.ts`. It is **never stored in plaintext**.
3. **Display**: The dashboard shows only the key prefix (`ek_live_XXXXXXXX••••`) with the last 4 chars hidden.
4. **Rotation**: POST to `/api/workspaces/{id}/rotate-key`. Revokes the current key, generates a new one, and returns the new raw key **once**.

## Deploy to Vercel

1. Push to GitHub
2. Import the repo in [Vercel](https://vercel.com)
3. Set all environment variables from the section above
4. Set the root directory to `services/engram-cloud` if deploying from a monorepo
5. Framework preset: **Next.js**
6. Deploy

### Stripe webhook on Vercel

After deploying, register the webhook endpoint in the Stripe dashboard:

```
https://app.engram.dev/api/stripe/webhook
```

Select these events:
- `checkout.session.completed`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `invoice.payment_failed`
- `customer.subscription.trial_will_end`

Copy the webhook signing secret into the `STRIPE_WEBHOOK_SECRET` env var on Vercel and redeploy.

### Custom domains

- `app.engram.dev` → this Next.js app
- `api.engram.dev` → `services/engram-api` (the REST API + MCP server)
- `mcp.engram.dev` → alias or sub-path of `api.engram.dev`

## Architecture notes

- All `/dashboard/*` routes are protected by Clerk via `middleware.ts`
- The Stripe webhook route bypasses Clerk auth — it uses its own HMAC signature verification
- The webhook handler uses `export const runtime = 'nodejs'` and reads the raw body via `req.text()` — required for Stripe signature verification (edge runtime breaks this)
- Drizzle schema is the canonical source of truth for all tables — used by both `engram-cloud` (billing/provisioning) and `engram-api` (memory operations)
