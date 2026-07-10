import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth/user'
import { lookupInvite } from '@/lib/invites'
import { AcceptInviteForm } from './accept-form'

interface PageProps {
  params: Promise<{ token: string }>
}

export const dynamic = 'force-dynamic'

export default async function AcceptInvitePage({ params }: PageProps) {
  const { token } = await params
  const [user, look] = await Promise.all([
    getCurrentUser(),
    lookupInvite(token),
  ])

  return (
    <div className="mx-auto max-w-md px-6 py-16">
      <header className="mb-10">
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">
          Workspace invitation
        </p>
        <h1 className="mt-4 text-3xl font-bold tracking-[-0.02em] text-cream-bright">
          {look.ok ? `Join ${look.invite.workspaceName}` : 'Invitation unavailable'}
        </h1>
      </header>

      {!look.ok && (
        <div className="border border-border bg-overlay-1/[0.02] p-6">
          <p className="text-sm leading-relaxed text-cream-gray">
            {look.reason === 'not_found' &&
              'This invitation link is invalid. Check the URL and try again.'}
            {look.reason === 'expired' &&
              'This invitation has expired. Ask the workspace admin to send a new one.'}
            {look.reason === 'revoked' &&
              'This invitation has been revoked by the workspace admin.'}
            {look.reason === 'accepted' &&
              'This invitation has already been used.'}
          </p>
          <div className="mt-6">
            <Link
              href="/dashboard"
              className="font-mono text-[11px] uppercase tracking-[0.2em] text-mint hover:text-mint-bright"
            >
              Go to dashboard →
            </Link>
          </div>
        </div>
      )}

      {look.ok && (
        <div className="border border-border bg-overlay-1/[0.02] p-6 space-y-4">
          <dl className="space-y-3">
            <div className="flex items-start justify-between gap-4 text-sm">
              <dt className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
                Workspace
              </dt>
              <dd className="text-cream-bright">{look.invite.workspaceName}</dd>
            </div>
            <div className="flex items-start justify-between gap-4 text-sm">
              <dt className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
                Role
              </dt>
              <dd className="text-cream-bright">{look.invite.role}</dd>
            </div>
            <div className="flex items-start justify-between gap-4 text-sm">
              <dt className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
                Invited
              </dt>
              <dd className="text-cream-gray">{look.invite.email}</dd>
            </div>
            <div className="flex items-start justify-between gap-4 text-sm">
              <dt className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
                Expires
              </dt>
              <dd className="text-cream-gray">
                {look.invite.expiresAt.toLocaleDateString('en-US', {
                  month: 'long',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </dd>
            </div>
          </dl>

          {!user ? (
            <div className="border-t border-border pt-4">
              <p className="text-sm leading-relaxed text-cream-gray">
                Sign in to accept this invitation.
              </p>
              <Link
                href={`/login?next=${encodeURIComponent(`/auth/accept-invite/${token}`)}`}
                className="mt-4 inline-block bg-mint px-7 py-3 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background hover:bg-mint-bright"
              >
                Sign in to accept →
              </Link>
            </div>
          ) : (
            <div className="border-t border-border pt-4">
              <p className="text-sm leading-relaxed text-cream-gray">
                Signed in as <span className="text-cream-bright">{user.email}</span>.
              </p>
              <AcceptInviteForm token={token} workspaceId={look.invite.workspaceId} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
