import Link from 'next/link'
import { ArrowLeft, ArrowRight, Terminal, FileText, Key, Cpu, Search, Settings } from 'lucide-react'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Quickstart — Engram Cloud',
  description: 'Get started with Engram Cloud in under 5 minutes. Store and recall memories for your AI agents via REST API or MCP server.',
}

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'https://api.cartisien.com'

function CodeBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border border-border bg-overlay-1/[0.02]">
      <div className="flex items-center gap-3 border-b border-border px-5 py-3">
        <Terminal className="h-3.5 w-3.5 text-cream-dim" />
        <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
          {title}
        </span>
      </div>
      <pre className="overflow-x-auto p-5 text-sm leading-relaxed">
        <code className="text-cream-gray">{children}</code>
      </pre>
    </div>
  )
}

function Section({ id, icon: Icon, step, title, children }: {
  id: string
  icon: React.ComponentType<{ className?: string }>
  step: string
  title: string
  children: React.ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-24">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center border border-border bg-background">
          <Icon className="h-4 w-4 text-mint" />
        </div>
        <span className="font-mono text-[11px] tracking-[0.2em] text-cream-dim">{step}</span>
      </div>
      <h2 className="mt-5 text-2xl font-bold tracking-[-0.02em] text-cream-bright">{title}</h2>
      <div className="mt-6 space-y-6">{children}</div>
    </section>
  )
}

export default function DocsPage() {
  return (
    <div className="min-h-screen bg-background">
      {/* Nav */}
      <nav className="sticky top-0 z-50 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-3">
            <span className="font-display text-[18px] tracking-[0.4em] text-cream-bright">
              CARTISIEN<span className="text-mint">/</span>ENGRAM
            </span>
          </Link>
          <Link
            href="/login"
            className="bg-mint px-5 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright"
          >
            Get API key
          </Link>
        </div>
      </nav>

      <div className="mx-auto max-w-4xl px-6 py-16">
        <Link
          href="/"
          className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.15em] text-cream-dim transition-colors hover:text-mint"
        >
          <ArrowLeft className="h-3 w-3" />
          Back to home
        </Link>

        <header className="mt-8">
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-mint">
            Documentation
          </p>
          <h1 className="mt-4 text-5xl font-bold tracking-[-0.03em] leading-[1.05] text-cream-bright">
            Quickstart
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-cream-gray">
            Go from zero to persistent agent memory in under 5 minutes. All you need is an API key.
          </p>
        </header>

        {/* TOC */}
        <nav className="mt-12 border border-border bg-overlay-1/[0.02] p-5">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
            On this page
          </p>
          <ol className="mt-4 space-y-2 text-sm">
            {[
              { href: '#get-api-key', label: '1. Get your API key' },
              { href: '#store', label: '2. Store a memory' },
              { href: '#search', label: '3. Search memories' },
              { href: '#mcp', label: '4. Connect via MCP' },
              { href: '#manage', label: '5. Manage memories' },
              { href: '#next-steps', label: 'Next steps' },
            ].map(({ href, label }) => (
              <li key={href}>
                <a href={href} className="text-cream-gray transition-colors hover:text-mint">
                  {label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-16 space-y-20">
          <Section id="get-api-key" icon={Key} step="01" title="Get your API key">
            <p className="text-sm leading-relaxed text-cream-gray">
              Sign up at{' '}
              <Link href="/login" className="text-mint hover:text-mint-bright">
                app.cartisien.com
              </Link>
              {' '}to create your free account. Your API key and workspace ID are shown in the{' '}
              <Link href="/dashboard/workspaces" className="text-mint hover:text-mint-bright">
                dashboard
              </Link>
              {' '}under your workspace.
            </p>
            <p className="text-sm leading-relaxed text-cream-gray">
              Set them as environment variables so the examples below work directly:
            </p>
            <CodeBlock title="Shell">
              {`export ENGRAM_API_KEY="ek_live_..."
export ENGRAM_WORKSPACE_ID="ws_..."`}
            </CodeBlock>
          </Section>

          <Section id="store" icon={Cpu} step="02" title="Store a memory">
            <p className="text-sm leading-relaxed text-cream-gray">
              Send a POST request to store any text as a memory. Engram handles embedding and
              indexing automatically.
            </p>
            <CodeBlock title="cURL">
              {`curl -X POST ${API_URL}/memories \\
  -H "Authorization: Bearer $ENGRAM_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "content": "User prefers dark mode and concise responses",
    "metadata": { "source": "onboarding" }
  }'`}
            </CodeBlock>
            <CodeBlock title="Python">
              {`import requests

resp = requests.post(
    "${API_URL}/memories",
    headers={"Authorization": f"Bearer {ENGRAM_API_KEY}"},
    json={
        "content": "User prefers dark mode and concise responses",
        "metadata": {"source": "onboarding"},
    },
)
print(resp.json())`}
            </CodeBlock>
          </Section>

          <Section id="search" icon={Search} step="03" title="Search memories">
            <p className="text-sm leading-relaxed text-cream-gray">
              Query with natural language. Engram returns the most relevant memories ranked by
              semantic similarity.
            </p>
            <CodeBlock title="cURL">
              {`curl "${API_URL}/memories/search?q=user+preferences&limit=5" \\
  -H "Authorization: Bearer $ENGRAM_API_KEY"`}
            </CodeBlock>
            <CodeBlock title="Python">
              {`resp = requests.get(
    "${API_URL}/memories/search",
    headers={"Authorization": f"Bearer {ENGRAM_API_KEY}"},
    params={"q": "user preferences", "limit": 5},
)
for memory in resp.json()["results"]:
    print(f"{memory['score']:.2f}  {memory['content']}")`}
            </CodeBlock>
          </Section>

          <Section id="mcp" icon={FileText} step="04" title="Connect via MCP">
            <p className="text-sm leading-relaxed text-cream-gray">
              Engram exposes an MCP server for direct integration with Claude Desktop, Cursor,
              Windsurf, and other MCP-compatible clients. Add this to your MCP config:
            </p>
            <CodeBlock title="mcp.json">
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
            </CodeBlock>
            <p className="text-sm leading-relaxed text-cream-gray">
              Once connected, your AI client can call <code className="text-cream-bright">store_memory</code>,{' '}
              <code className="text-cream-bright">search_memories</code>, and{' '}
              <code className="text-cream-bright">list_memories</code> tools natively.
            </p>
          </Section>

          <Section id="manage" icon={Settings} step="05" title="Manage memories">
            <p className="text-sm leading-relaxed text-cream-gray">
              List all stored memories or delete specific ones by ID:
            </p>
            <CodeBlock title="List memories">
              {`curl "${API_URL}/memories?limit=20" \\
  -H "Authorization: Bearer $ENGRAM_API_KEY"`}
            </CodeBlock>
            <CodeBlock title="Delete a memory">
              {`curl -X DELETE ${API_URL}/memories/mem_abc123 \\
  -H "Authorization: Bearer $ENGRAM_API_KEY"`}
            </CodeBlock>
          </Section>

          {/* Next steps */}
          <section id="next-steps" className="scroll-mt-24">
            <h2 className="text-2xl font-bold tracking-[-0.02em] text-cream-bright">
              Next steps
            </h2>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              {[
                {
                  href: `https://docs.cartisien.com`,
                  label: 'Full API reference',
                  description: 'All endpoints, parameters, and response schemas.',
                  external: true,
                },
                {
                  href: 'https://github.com/cartisien/engram',
                  label: 'Open-source library',
                  description: 'Self-host Engram or contribute to the core.',
                  external: true,
                },
                {
                  href: '/dashboard/workspaces',
                  label: 'Dashboard',
                  description: 'Manage workspaces, API keys, and usage.',
                  external: false,
                },
                {
                  href: '/dashboard/billing',
                  label: 'Upgrade plan',
                  description: 'More ops, workspaces, and priority support.',
                  external: false,
                },
              ].map(({ href, label, description, external }) => (
                <a
                  key={href}
                  href={href}
                  target={external ? '_blank' : undefined}
                  rel={external ? 'noopener noreferrer' : undefined}
                  className="group flex items-start gap-4 border border-border p-5 transition-all hover:border-mint/40 hover:bg-overlay-1/[0.03]"
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-semibold text-cream-bright">
                      {label}
                      <ArrowRight className="h-3 w-3 text-cream-dim transition-colors group-hover:text-mint" />
                    </p>
                    <p className="mt-1 text-sm text-cream-gray">{description}</p>
                  </div>
                </a>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
