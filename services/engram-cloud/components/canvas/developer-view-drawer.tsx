'use client'

import { useState } from 'react'
import { Copy, Check, X, Terminal, Code2, Globe, Package } from 'lucide-react'
import { cn } from '@/lib/utils'

interface DeveloperViewDrawerProps {
  inquiryId: string
  inquiryText: string
  onClose: () => void
}

type TabId = 'cli' | 'mcp' | 'api' | 'sdk'
type Availability = 'available' | 'equivalent' | 'internal' | 'planned'

const TABS: { id: TabId; label: string; icon: typeof Terminal }[] = [
  { id: 'cli', label: 'CLI', icon: Terminal },
  { id: 'mcp', label: 'MCP', icon: Code2 },
  { id: 'api', label: 'API', icon: Globe },
  { id: 'sdk', label: 'SDK', icon: Package },
]

const AVAILABILITY_STYLES: Record<Availability, string> = {
  available: 'bg-mint/15 text-mint border-mint/30',
  equivalent: 'bg-accent-muted text-accent border-accent/30',
  internal: 'bg-node-evidence/15 text-node-evidence-fg border-node-evidence/30',
  planned: 'bg-warning/15 text-warning border-warning/30',
}

const AVAILABILITY_LABELS: Record<Availability, string> = {
  available: 'Available',
  equivalent: 'Equivalent',
  internal: 'Internal route',
  planned: 'Planned',
}

interface Snippet {
  status: Availability
  command: string
  language: string
  explanation: string
}

function buildSnippets(inquiryId: string, inquiryText: string): Record<TabId, Snippet[]> {
  const jsonText = JSON.stringify(inquiryText)
  return {
    cli: [
      {
        status: 'planned',
        language: 'bash',
        command: `engram inquiries get ${inquiryId} \\
  --include graph,evidence,claims,answer,events`,
        explanation: 'Inquiry-native CLI commands are planned. The current public CLI does not yet expose inquiry inspection.',
      },
      {
        status: 'planned',
        language: 'bash',
        command: `engram inquiries graph ${inquiryId} --format json`,
        explanation: 'Fetch only the evidence graph as JSON. Planned for the next CLI release.',
      },
      {
        status: 'planned',
        language: 'bash',
        command: `engram inquiries events ${inquiryId}`,
        explanation: 'Stream the full change history for this inquiry. Planned.',
      },
    ],
    mcp: [
      {
        status: 'equivalent',
        language: 'json',
        command: `{
  "tool": "graph",
  "arguments": {
    "query": ${jsonText},
    "includeEvidence": true,
    "includeClaims": true,
    "includeEdges": true,
    "limit": 25
  }
}`,
        explanation: 'Closest current MCP equivalent. The graph tool returns evidence and claims for a query, but is not scoped to a specific inquiry ID.',
      },
      {
        status: 'planned',
        language: 'json',
        command: `{
  "tool": "get_inquiry_graph",
  "arguments": {
    "inquiryId": "${inquiryId}",
    "include": ["sources", "evidence", "claims", "answer", "events"]
  }
}`,
        explanation: 'Planned inquiry-native MCP tool. Would return the exact graph rendered in this dashboard.',
      },
    ],
    api: [
      {
        status: 'internal',
        language: 'bash',
        command: `curl -X GET "$ENGRAM_API_URL/api/inquiries/${inquiryId}/graph?include=evidence,claims,answer,events" \\
  -H "Authorization: Bearer $ENGRAM_API_KEY" \\
  -H "X-Workspace-Id: $ENGRAM_WORKSPACE_ID"`,
        explanation: 'Dashboard route. Not yet part of the public API contract. Returns the same nodes and edges shown on the canvas.',
      },
      {
        status: 'internal',
        language: 'bash',
        command: `curl -X GET "$ENGRAM_API_URL/api/inquiries/${inquiryId}/events" \\
  -H "Authorization: Bearer $ENGRAM_API_KEY"`,
        explanation: 'Event log for this inquiry. Backs the Change History timeline.',
      },
      {
        status: 'available',
        language: 'bash',
        command: `curl -X POST "$ENGRAM_API_URL/api/inquiries" \\
  -H "Authorization: Bearer $ENGRAM_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"text": ${jsonText}, "channel": "api"}'`,
        explanation: 'Create a new inquiry via API. Returns the inquiry ID and the initial inquiry graph node.',
      },
    ],
    sdk: [
      {
        status: 'equivalent',
        language: 'ts',
        command: `import { EngramClient } from '@cartisien/engram-client'

const engram = new EngramClient({
  apiKey: process.env.ENGRAM_API_KEY!,
  baseUrl: process.env.ENGRAM_API_URL,
})

// Today: memory-level operations
const memories = await engram.recall('session-id', ${jsonText})`,
        explanation: 'The current SDK exposes recall/remember/forget/stats on memories — not inquiry graphs. Use this for the closest semantic search.',
      },
      {
        status: 'planned',
        language: 'ts',
        command: `const inquiry = await engram.inquiries.get('${inquiryId}', {
  include: ['graph', 'evidence', 'claims', 'answer', 'events'],
})`,
        explanation: 'Planned SDK extension to wrap the inquiry graph endpoint.',
      },
    ],
  }
}

function SnippetBlock({ snippet }: { snippet: Snippet }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet.command)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }
  return (
    <div className="border border-border bg-overlay-1/[0.02]">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span
          className={cn(
            'border px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.12em]',
            AVAILABILITY_STYLES[snippet.status],
          )}
        >
          {AVAILABILITY_LABELS[snippet.status]}
        </span>
        <button
          onClick={copy}
          className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-cream-dim transition-colors hover:text-cream-bright"
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 py-3 font-mono text-[11px] leading-relaxed text-cream-bright whitespace-pre-wrap break-all">
        {snippet.command}
      </pre>
      <p className="border-t border-border px-3 py-2 text-[11px] text-cream-gray">
        {snippet.explanation}
      </p>
    </div>
  )
}

export function DeveloperViewDrawer({ inquiryId, inquiryText, onClose }: DeveloperViewDrawerProps) {
  const [activeTab, setActiveTab] = useState<TabId>('cli')
  const snippets = buildSnippets(inquiryId, inquiryText)

  return (
    <div className="w-[420px] shrink-0 overflow-y-auto border-l border-border bg-overlay-1/[0.01]">
      <div className="flex items-start justify-between border-b border-border px-4 py-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-cream-dim">Developer View</p>
          <p className="mt-1 text-[12px] leading-relaxed text-cream-gray">
            Inspect this inquiry through Engram&apos;s programmatic interfaces. Some examples show current equivalents; inquiry-native CLI and MCP commands are planned.
          </p>
        </div>
        <button
          onClick={onClose}
          title="Close"
          aria-label="Close developer view"
          className="ml-2 flex h-6 w-6 shrink-0 items-center justify-center border border-border text-cream-dim transition-colors hover:border-mint/40 hover:text-cream-bright"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex border-b border-border">
        {TABS.map((tab) => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 border-r border-border px-3 py-2 font-mono text-[10px] uppercase tracking-[0.15em] transition-colors last:border-r-0',
                isActive
                  ? 'bg-overlay-1/[0.04] text-cream-bright'
                  : 'text-cream-dim hover:bg-overlay-1/[0.02] hover:text-cream-gray',
              )}
            >
              <Icon className="h-3 w-3" />
              {tab.label}
            </button>
          )
        })}
      </div>

      <div className="space-y-3 p-3">
        {snippets[activeTab].map((snippet, i) => (
          <SnippetBlock key={i} snippet={snippet} />
        ))}
      </div>

      <div className="border-t border-border bg-overlay-1/[0.02] px-4 py-3">
        <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-cream-dim">Placeholders</p>
        <div className="mt-2 space-y-1 font-mono text-[10px] text-cream-gray">
          <div><span className="text-cream-dim">$ENGRAM_API_URL</span> — base URL of your Engram deployment</div>
          <div><span className="text-cream-dim">$ENGRAM_API_KEY</span> — workspace API key (rotate from Workspaces page)</div>
          <div><span className="text-cream-dim">$ENGRAM_WORKSPACE_ID</span> — workspace UUID</div>
        </div>
      </div>
    </div>
  )
}
