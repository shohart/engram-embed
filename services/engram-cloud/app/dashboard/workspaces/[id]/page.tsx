import { notFound } from 'next/navigation'
import { eq, and, isNull, desc } from 'drizzle-orm'
import { Key, AlertTriangle, Trash2, Users } from 'lucide-react'
import { requireUser } from '@/lib/auth/user'
import { getWorkspaceRole } from '@/lib/auth/permissions'
import {
  getDb,
  accounts,
  subscriptions,
  workspaces,
  apiKeys,
  usage,
  accountWorkspaceRoles,
  workspaceInvites,
} from '@/lib/db'
import { PLANS } from '@/lib/plans'
import { UsageBar } from '@/components/usage-bar'
import { ApiKeyDisplay } from '@/components/api-key-display'
import { CopyButton } from '@/components/copy-button'
import { MembersSection } from '@/components/workspace-members'
import { formatBytes } from '@/lib/utils'
import type { Metadata } from 'next'

interface PageProps {
  params: Promise<{ id: string }>
}

// RFC 4122 UUID shape check. Postgres rejects malformed UUIDs at the query
// layer (22P02); bail to notFound() before we hit the DB.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params
  return { title: `Workspace ${id.slice(0, 8)}` }
}

export default async function WorkspaceDetailPage({ params }: PageProps) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const user = await requireUser()
  const email = user.email

  const db = getDb()

  const [account] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.email, email))
    .limit(1)

  if (!account) notFound()

  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(and(eq(workspaces.id, id), eq(workspaces.accountId, account.id)))
    .limit(1)

  if (!workspace) notFound()

  const subscription = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.accountId, account.id))
    .limit(1)
    .then((r) => r[0] ?? null)

  const plan = (subscription?.plan ?? 'trial') as keyof typeof PLANS
  const planConfig = PLANS[plan]

  const [activeKey] = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.workspaceId, workspace.id), isNull(apiKeys.revokedAt)))
    .orderBy(desc(apiKeys.createdAt))
    .limit(1)

  const now = new Date()
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

  const [usageRow] = await db
    .select()
    .from(usage)
    .where(eq(usage.workspaceId, workspace.id))
    .limit(1)

  const currentUsage = usageRow ?? { memoryOps: 0, storageBytes: 0, period }

  // Members + pending invites. Page is gated on workspace owner above, so
  // the viewer is admin by definition — but compute the role explicitly so
  // we can pass canManageInvites = (role === 'admin') to the UI for clarity.
  const role = await getWorkspaceRole(account.id, workspace.id)
  const canManageInvites = role === 'admin'

  const memberRows = await db
    .select({
      accountId: accountWorkspaceRoles.accountId,
      email: accounts.email,
      role: accountWorkspaceRoles.role,
      createdAt: accountWorkspaceRoles.createdAt,
    })
    .from(accountWorkspaceRoles)
    .leftJoin(accounts, eq(accounts.id, accountWorkspaceRoles.accountId))
    .where(eq(accountWorkspaceRoles.workspaceId, workspace.id))

  const pendingInvites = await db
    .select()
    .from(workspaceInvites)
    .where(
      and(
        eq(workspaceInvites.workspaceId, workspace.id),
        isNull(workspaceInvites.acceptedAt),
        isNull(workspaceInvites.revokedAt),
      ),
    )
    .orderBy(desc(workspaceInvites.createdAt))

  const serializedMembers = memberRows.map((m) => ({
    accountId: m.accountId,
    email: m.email ?? 'unknown@—',
    role: m.role,
    createdAt: m.createdAt?.toISOString() ?? null,
  }))

  const serializedInvites = pendingInvites.map((i) => ({
    id: i.id,
    email: i.email,
    role: i.role,
    expiresAt: i.expiresAt.toISOString(),
    createdAt: i.createdAt.toISOString(),
  }))

  const mcpConfig = JSON.stringify(
    {
      mcpServers: {
        engram: {
          url: `https://mcp.cartisien.com/${workspace.id}?key=YOUR_API_KEY`,
        },
      },
    },
    null,
    2
  )

  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'https://api.cartisien.com'
  const installCmd = `curl -fsSL ${apiUrl}/install.sh | TOKEN=YOUR_API_KEY WORKSPACE=${workspace.id} sh`

  return (
    <div className="space-y-16">
      <header>
        <nav className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.25em] text-cream-gray">
          <a href="/dashboard/workspaces" className="transition-colors hover:text-mint">
            Workspaces
          </a>
          <span className="text-cream-dim">/</span>
          <span className="text-cream-bright">{workspace.slug}</span>
        </nav>
        <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
          {workspace.name}
        </h1>
        <p className="mt-3 font-mono text-xs text-cream-dim">{workspace.id}</p>
      </header>

      <section>
        <div className="mb-6 flex items-center gap-3">
          <Key className="h-4 w-4 text-mint" />
          <h2 className="text-2xl font-bold tracking-[-0.02em] text-cream-bright">API key</h2>
        </div>
        <div className="border border-border bg-overlay-1/[0.03] p-6">
          {activeKey ? (
            <ApiKeyDisplay prefix={activeKey.prefix} workspaceId={workspace.id} />
          ) : (
            <p className="text-sm text-cream-gray">No API key found for this workspace.</p>
          )}
        </div>
      </section>

      <section>
        <div className="mb-6">
          <h2 className="text-2xl font-bold tracking-[-0.02em] text-cream-bright">
            Install in one command
          </h2>
          <p className="mt-2 text-sm text-cream-gray">
            Wires Claude Desktop, Cursor, and Claude Code CLI to this workspace.
          </p>
        </div>
        <div className="border border-border bg-background-deep">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">terminal</span>
            <CopyButton text={installCmd} label="Copy" />
          </div>
          <pre className="overflow-x-auto p-4 font-mono text-xs text-mint-bright">{installCmd}</pre>
        </div>
      </section>

      <section>
        <div className="mb-6">
          <h2 className="text-2xl font-bold tracking-[-0.02em] text-cream-bright">mcp.json</h2>
          <p className="mt-2 text-sm text-cream-gray">
            Or paste this into your MCP client config. Replace{' '}
            <code className="font-mono text-mint">YOUR_API_KEY</code> with your actual key.
          </p>
        </div>
        <div className="border border-border bg-background-deep">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">mcp.json</span>
            <CopyButton text={mcpConfig} label="Copy" />
          </div>
          <pre className="overflow-x-auto p-4 font-mono text-xs text-cream-bright">{mcpConfig}</pre>
        </div>
        <div className="mt-4 flex items-start gap-2 border border-c-red/30 bg-c-red/5 p-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-c-red" />
          <p className="text-xs text-cream-gray">
            Keep your API key secret. Do not commit it to version control — use an environment variable or secrets manager.
          </p>
        </div>
      </section>

      <section>
        <h2 className="mb-6 text-2xl font-bold tracking-[-0.02em] text-cream-bright">Usage</h2>
        <div className="border border-border bg-overlay-1/[0.03] p-6">
          <UsageBar
            label="Memory operations"
            used={currentUsage.memoryOps}
            limit={planConfig.memoryOps}
            period={currentUsage.period}
          />
          <div className="mt-6 border-t border-border pt-5">
            <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">Storage</div>
            <div className="mt-2 text-2xl font-bold tracking-[-0.02em] text-cream-bright">
              {formatBytes(currentUsage.storageBytes)}
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="mb-6 flex items-center gap-3">
          <Users className="h-4 w-4 text-mint" />
          <h2 className="text-2xl font-bold tracking-[-0.02em] text-cream-bright">Members</h2>
        </div>
        <MembersSection
          workspaceId={workspace.id}
          members={serializedMembers}
          pendingInvites={serializedInvites}
          canManageInvites={canManageInvites}
        />
      </section>

      <section>
        <h2 className="mb-6 text-2xl font-bold tracking-[-0.02em] text-cream-bright">Details</h2>
        <dl className="divide-y divide-border border border-border bg-overlay-1/[0.03]">
          <div className="flex items-start justify-between gap-4 px-5 py-4 text-sm">
            <dt className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">Workspace ID</dt>
            <dd className="font-mono text-xs text-cream-bright">{workspace.id}</dd>
          </div>
          <div className="flex items-start justify-between gap-4 px-5 py-4 text-sm">
            <dt className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">Slug</dt>
            <dd className="font-mono text-xs text-cream-bright">{workspace.slug}</dd>
          </div>
          <div className="flex items-start justify-between gap-4 px-5 py-4 text-sm">
            <dt className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">Created</dt>
            <dd className="text-cream-bright">
              {new Date(workspace.createdAt).toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </dd>
          </div>
        </dl>
      </section>

      <section>
        <div className="mb-6 flex items-center gap-3">
          <Trash2 className="h-4 w-4 text-c-red" />
          <h2 className="text-2xl font-bold tracking-[-0.02em] text-c-red">Danger zone</h2>
        </div>
        <div className="border border-c-red/30 bg-c-red/5 p-6">
          <p className="text-sm text-cream-gray">
            Workspace deletion is not self-service. Deleting a workspace permanently removes all memories, API keys, and usage data &mdash; this action cannot be undone, so we handle it manually.
          </p>
          <p className="mt-4 text-sm text-cream-dim">
            To delete this workspace, contact{' '}
            <a href="mailto:hello@cartisien.com" className="text-mint transition-colors hover:text-mint-bright">
              hello@cartisien.com
            </a>
            .
          </p>
        </div>
      </section>
    </div>
  )
}
