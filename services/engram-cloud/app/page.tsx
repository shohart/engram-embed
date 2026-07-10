import Link from 'next/link'
import { ArrowRight, Github, FileText, Terminal, Cpu, Search, Shield, Zap, Check } from 'lucide-react'
import { type Plan } from '@/lib/plans'

// T-P2-01 / T-P2-03 — every tier card maps to a concrete backend `Plan` id.
// CTA clicks forward `?plan=<id>` through /login → /dashboard/billing so the
// Stripe checkout pre-selects the right price.
const TIERS: Array<{
  name: string
  plan: Plan
  price: string
  period: string
  ops: string
  features: string[]
  cta: string
  highlight: boolean
}> = [
  {
    name: 'Free',
    plan: 'trial',
    price: '$0',
    period: '',
    ops: '10K ops / mo',
    features: ['1 workspace', 'REST API + MCP server', 'Community support'],
    cta: 'Start free',
    highlight: false,
  },
  {
    name: 'Personal',
    plan: 'personal',
    price: '$99',
    period: '/mo',
    ops: '250K ops / mo',
    features: ['3 workspaces', 'REST API + MCP server', 'Email support', 'Usage analytics'],
    cta: 'Start free trial',
    highlight: false,
  },
  {
    name: 'Business',
    plan: 'business',
    price: '$150',
    period: '/mo',
    ops: '1M ops / mo',
    features: [
      '10 workspaces',
      '5 seats',
      'REST API + MCP server',
      'Priority support',
      'Usage analytics',
      'Webhook events',
    ],
    cta: 'Start free trial',
    highlight: true,
  },
  {
    name: 'Custom',
    plan: 'custom',
    price: 'From $1k',
    period: '/mo',
    ops: 'Unlimited',
    features: [
      'Unlimited workspaces',
      'Dedicated infrastructure',
      'Custom SLA',
      'SSO / SAML',
      'White-glove onboarding',
    ],
    cta: 'Contact sales',
    highlight: false,
  },
]

/**
 * Build the CTA href for a tier. Forward `?plan=<id>` through login so the
 * billing page pre-selects the right Stripe price.
 * The `custom` tier is a sales-contact link, not a self-serve checkout.
 */
function ctaHref(plan: Plan): string {
  if (plan === 'custom') return 'mailto:sales@cartisien.com?subject=Engram%20Custom%20plan%20enquiry'
  if (plan === 'trial') return '/login?next=' + encodeURIComponent('/dashboard?plan=trial')
  return '/login?next=' + encodeURIComponent(`/dashboard/billing?plan=${plan}`)
}

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'https://api.cartisien.com'

export default function HomePage() {
  return (
    <div className="min-h-screen bg-background">
      {/* Nav */}
      <nav className="sticky top-0 z-50 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-3">
            <span className="font-display text-[22px] tracking-[0.5em] text-cream-bright">
              CARTISIEN<span className="text-mint">/</span>ENGRAM
            </span>
          </Link>

          <div className="hidden items-center gap-8 md:flex">
            <a
              href="#how-it-works"
              className="font-mono text-[11px] uppercase tracking-[0.15em] text-cream-gray transition-colors hover:text-mint"
            >
              How it works
            </a>
            <a
              href="#pricing"
              className="font-mono text-[11px] uppercase tracking-[0.15em] text-cream-gray transition-colors hover:text-mint"
            >
              Pricing
            </a>
            <a
              href={`https://docs.cartisien.com`}
              className="font-mono text-[11px] uppercase tracking-[0.15em] text-cream-gray transition-colors hover:text-mint"
            >
              Docs
            </a>
            <a
              href="https://github.com/cartisien/engram"
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-[11px] uppercase tracking-[0.15em] text-cream-gray transition-colors hover:text-mint"
            >
              GitHub
            </a>
          </div>

          <div className="flex items-center gap-4">
            <Link
              href="/login"
              className="font-mono text-[11px] uppercase tracking-[0.15em] text-cream-gray transition-colors hover:text-cream-bright"
            >
              Sign in
            </Link>
            <Link
              href="/login"
              className="bg-mint px-5 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright"
            >
              Get API key
            </Link>
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="mx-auto max-w-6xl px-6 pb-32 pt-24 md:pt-36">
        <div className="max-w-5xl">
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-mint">
            Memory infrastructure for AI agents
          </p>

          <h1 className="mt-6 text-5xl font-bold tracking-[-0.03em] leading-[1.05] text-cream-bright md:text-7xl">
            Your agents remember. <span className="text-cream-gray">Everything.</span>
          </h1>

          <p className="mt-8 max-w-xl text-lg leading-relaxed text-cream-gray">
            Persistent, searchable memory for LLMs and AI agents — via REST API or MCP server.
            Store facts, recall context, ship smarter assistants.
            Built on the open-source{' '}
            <a
              href="https://github.com/cartisien/engram"
              className="text-cream-bright underline decoration-border hover:decoration-mint"
            >
              @cartisien/engram
            </a>{' '}
            library.
          </p>

          {/* Benchmark proof */}
          <div className="mt-8 inline-flex items-center gap-3 border border-mint/20 bg-mint/5 px-5 py-3">
            <Zap className="h-4 w-4 text-mint" />
            <span className="text-sm text-cream">
              <span className="font-semibold text-mint">69.3% G@5</span>{' '}on LoCoMo benchmark —
              beating Mem0&apos;s 67.1%
            </span>
          </div>

          <div className="mt-10 flex flex-wrap items-center gap-4">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 bg-mint px-7 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright"
            >
              Get API key — free
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <a
              href={`https://docs.cartisien.com`}
              className="inline-flex items-center gap-2 border border-border px-7 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-cream transition-colors hover:border-mint hover:text-mint"
            >
              <FileText className="h-3.5 w-3.5" />
              Read the docs
            </a>
          </div>
        </div>

        {/* Code snippet */}
        <div className="mt-20 max-w-2xl border border-border bg-overlay-1/[0.02]">
          <div className="flex items-center gap-3 border-b border-border px-5 py-3">
            <Terminal className="h-3.5 w-3.5 text-cream-dim" />
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
              Quickstart
            </span>
          </div>
          <pre className="overflow-x-auto p-5 text-sm leading-relaxed">
            <code className="text-cream-gray">
              <span className="text-cream-dim"># Store a memory</span>
              {'\n'}
              <span className="text-mint">curl</span>
              {' -X POST '}
              <span className="text-cream-bright">{API_URL}/memories</span>
              {' \\\n  -H '}
              <span className="text-cream">&quot;Authorization: Bearer ek_live_...&quot;</span>
              {' \\\n  -d '}
              <span className="text-cream">
                &apos;{'{'}&#34;content&#34;: &#34;User prefers dark mode&#34;{'}'}
                &apos;
              </span>
              {'\n\n'}
              <span className="text-cream-dim"># Recall relevant context</span>
              {'\n'}
              <span className="text-mint">curl</span>
              {' '}
              <span className="text-cream-bright">
                &quot;{API_URL}/memories/search?q=preferences&quot;
              </span>
              {' \\\n  -H '}
              <span className="text-cream">&quot;Authorization: Bearer ek_live_...&quot;</span>
            </code>
          </pre>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="border-y border-border bg-overlay-1/[0.02] py-28">
        <div className="mx-auto max-w-6xl px-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">
            How it works
          </p>
          <h2 className="mt-4 text-4xl font-bold tracking-[-0.02em] text-cream-bright">
            Three API calls to persistent memory
          </h2>

          <div className="mt-16 grid gap-12 sm:grid-cols-3 sm:gap-8">
            {[
              {
                icon: Cpu,
                step: '01',
                title: 'Store memories',
                description:
                  'POST any text to the REST API or connect via MCP server. Engram handles embedding, deduplication, and storage in your isolated workspace.',
              },
              {
                icon: Search,
                step: '02',
                title: 'Semantic recall',
                description:
                  'Query with natural language. Engram retrieves the most relevant memories using vector similarity with reranking — not just keyword matching.',
              },
              {
                icon: Shield,
                step: '03',
                title: 'Ship with confidence',
                description:
                  'Inject recalled memories into your agent\'s context. Works with any LLM — LangChain, CrewAI, AutoGen, or raw API. Workspace-isolated, API-key authenticated.',
              },
            ].map(({ icon: Icon, step, title, description }) => (
              <div key={step}>
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center border border-border bg-background">
                    <Icon className="h-4 w-4 text-mint" />
                  </div>
                  <span className="font-mono text-[11px] tracking-[0.2em] text-cream-dim">
                    {step}
                  </span>
                </div>
                <h3 className="mt-5 text-xl font-semibold tracking-[-0.01em] text-cream-bright">
                  {title}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-cream-gray">{description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* MCP + integrations */}
      <section className="py-28">
        <div className="mx-auto max-w-6xl px-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">
            Integrations
          </p>
          <h2 className="mt-4 text-4xl font-bold tracking-[-0.02em] text-cream-bright">
            Plug in anywhere
          </h2>
          <p className="mt-4 max-w-xl text-sm leading-relaxed text-cream-gray">
            Native MCP server support means Engram works out of the box with Claude Desktop,
            Cursor, Windsurf, and any MCP-compatible client. Or use the REST API with any stack.
          </p>

          <div className="mt-12 max-w-lg border border-border bg-overlay-1/[0.02]">
            <div className="flex items-center gap-3 border-b border-border px-5 py-3">
              <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
                mcp.json
              </span>
            </div>
            <pre className="overflow-x-auto p-5 text-sm leading-relaxed">
              <code className="text-cream-gray">
                {`{
  "mcpServers": {
    "engram": {
      "url": "${API_URL}/mcp",
      "headers": {
        "Authorization": "Bearer ek_live_..."
      }
    }
  }
}`}
              </code>
            </pre>
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="border-t border-border bg-overlay-1/[0.02] py-28">
        <div className="mx-auto max-w-6xl px-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">
            Pricing
          </p>
          <h2 className="mt-4 text-4xl font-bold tracking-[-0.02em] text-cream-bright">
            Start free. Scale as you grow.
          </h2>
          <p className="mt-4 text-sm text-cream-gray">
            All paid plans include a 14-day free trial. No credit card required.
          </p>

          <div className="mt-14 grid gap-0 border border-border sm:grid-cols-2 lg:grid-cols-4">
            {TIERS.map((tier) => (
              <div
                key={tier.name}
                className={`flex flex-col border-b border-r border-border p-6 last:border-r-0 sm:[&:nth-child(2n)]:border-r-0 lg:[&:nth-child(2n)]:border-r lg:[&:nth-child(4n)]:border-r-0 ${
                  tier.highlight ? 'bg-mint/5' : ''
                }`}
              >
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-semibold text-cream-bright">{tier.name}</h3>
                  {tier.highlight && (
                    <span className="bg-mint/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-mint">
                      Popular
                    </span>
                  )}
                </div>
                <div className="mt-4 flex items-baseline gap-1">
                  <span className="text-3xl font-bold tracking-[-0.02em] text-cream-bright">
                    {tier.price}
                  </span>
                  {tier.period && (
                    <span className="text-sm text-cream-dim">{tier.period}</span>
                  )}
                </div>
                <p className="mt-2 font-mono text-[11px] uppercase tracking-[0.15em] text-cream-dim">
                  {tier.ops}
                </p>

                <ul className="mt-6 flex-1 space-y-2">
                  {tier.features.map((f) => (
                    <li key={f} className="flex items-start gap-2 text-sm text-cream-gray">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mint" />
                      {f}
                    </li>
                  ))}
                </ul>

                <Link
                  href={ctaHref(tier.plan)}
                  className={`mt-8 block py-3 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                    tier.highlight
                      ? 'bg-mint text-background hover:bg-mint-bright'
                      : 'border border-border text-cream hover:border-mint hover:text-mint'
                  }`}
                  data-tier-plan={tier.plan}
                >
                  {tier.cta}
                </Link>
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-col items-center justify-between gap-4 border border-border p-6 sm:flex-row">
            <div>
              <h3 className="text-lg font-semibold text-cream-bright">Custom — $1,000+/mo</h3>
              <p className="mt-1 text-sm text-cream-gray">
                Dedicated infrastructure, SSO, audit logs, SLA, white-glove onboarding.
              </p>
            </div>
            <a
              href="mailto:hello@cartisien.com?subject=Engram Custom plan"
              className="shrink-0 border border-border px-6 py-3 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-cream transition-colors hover:border-mint hover:text-mint"
            >
              Contact us
            </a>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-28">
        <div className="mx-auto max-w-6xl px-6 text-center">
          <h2 className="text-4xl font-bold tracking-[-0.02em] text-cream-bright md:text-5xl">
            Give your agents memory in 5 minutes
          </h2>
          <p className="mx-auto mt-6 max-w-lg text-sm leading-relaxed text-cream-gray">
            Free tier. No credit card. API key in 30 seconds.
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 bg-mint px-8 py-4 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright"
            >
              Get started
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <a
              href="https://github.com/cartisien/engram"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 border border-border px-8 py-4 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-cream transition-colors hover:border-mint hover:text-mint"
            >
              <Github className="h-3.5 w-3.5" />
              Star on GitHub
            </a>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-border">
        <div className="mx-auto max-w-6xl px-6 py-10">
          <div className="flex flex-col items-center justify-between gap-6 sm:flex-row">
            <span className="font-display text-[18px] tracking-[0.4em] text-cream-dim">
              CARTISIEN<span className="text-mint/40">/</span>ENGRAM
            </span>

            <nav className="flex items-center gap-6">
              <a
                href={`https://docs.cartisien.com`}
                className="font-mono text-[11px] uppercase tracking-[0.15em] text-cream-dim transition-colors hover:text-mint"
              >
                Docs
              </a>
              <a
                href="https://github.com/cartisien/engram"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[11px] uppercase tracking-[0.15em] text-cream-dim transition-colors hover:text-mint"
              >
                GitHub
              </a>
              <Link
                href="/login"
                className="font-mono text-[11px] uppercase tracking-[0.15em] text-cream-dim transition-colors hover:text-mint"
              >
                Dashboard
              </Link>
            </nav>
          </div>

          <div className="mt-8 border-t border-border pt-6 text-center font-mono text-[11px] tracking-[0.1em] text-cream-dim">
            Workspace-isolated &middot; API-key authenticated &middot; MIT licensed core
            <br />
            <span className="mt-2 block">
              &copy; {new Date().getFullYear()} Cartisien Inc.
            </span>
          </div>
        </div>
      </footer>
    </div>
  )
}
