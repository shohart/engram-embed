import { Resend } from 'resend'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

let _resend: Resend | null = null
function resend(): Resend {
  if (!_resend) _resend = new Resend(process.env.RESEND_API_KEY!)
  return _resend
}

// MOCK_EMAIL=1 (or no RESEND_API_KEY in non-production) routes email sends
// to a local file under tmp/sent-emails/ instead of the network. Used by
// Phase 3 invite flow tests and local development so we can verify the
// rendered URL without standing up Resend.
function isMockEmail(): boolean {
  if (process.env.MOCK_EMAIL === '1') return true
  if (process.env.NODE_ENV !== 'production' && !process.env.RESEND_API_KEY) return true
  return false
}

async function mockSend(payload: {
  to: string
  from: string
  subject: string
  html: string
  text?: string
}): Promise<void> {
  const dir = process.env.MOCK_EMAIL_DIR ?? join(process.cwd(), 'tmp', 'sent-emails')
  await mkdir(dir, { recursive: true })
  const safeTo = payload.to.replace(/[^A-Za-z0-9._-]+/g, '_')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = join(dir, `${stamp}_${safeTo}.json`)
  await writeFile(file, JSON.stringify(payload, null, 2), 'utf8')
}
const FROM = process.env.MAIL_FROM ?? 'Engram <hello@app.cartisien.com>'
const REPLY_TO = process.env.MAIL_REPLY_TO ?? 'hello@cartisien.com'
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.cartisien.com'

// ── Shared brand tokens ──────────────────────────────────────────────────────

const MINT = '#86BBA3'
const DARK = '#111111'
const BODY = '#1A1A1A'
const MUTED = '#6B6B6B'
const BORDER = '#E5DFD2'

function brandHero(tagline: string): string {
  return `<tr><td style="background:${DARK};padding:40px 40px 36px 40px;" align="left">
    <div style="font-size:11px;letter-spacing:3px;color:${MINT};text-transform:uppercase;font-weight:600;margin-bottom:14px;">Cartisien</div>
    <div style="font-size:42px;line-height:1;letter-spacing:1px;font-weight:800;color:#FFFFFF;text-transform:uppercase;">
      <span style="color:#FFFFFF;">EN</span><span style="color:${MINT};">/</span><span style="color:#FFFFFF;">GRAM</span>
    </div>
    <div style="margin-top:14px;font-size:13px;color:#B8B8B8;letter-spacing:0.3px;">${tagline}</div>
  </td></tr>`
}

function brandShell(title: string, hero: string, innerHtml: string, footerLinks: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<title>${title}</title>
</head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${BODY};-webkit-font-smoothing:antialiased;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:32px 16px;">
  <tr><td align="center">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background:#FFFFFF;border:1px solid ${BORDER};border-radius:4px;overflow:hidden;">
      ${hero}
      ${innerHtml}
      <tr><td style="padding:8px 40px;"><hr style="border:0;border-top:1px solid ${BORDER};margin:0;"></td></tr>
      <tr><td style="padding:24px 40px 36px 40px;font-size:12px;color:${MUTED};line-height:1.6;">
        ${footerLinks}<br><br>
        — Cartisien · <a href="${APP_URL}" style="color:${MUTED};text-decoration:underline;">app.cartisien.com</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`
}

// ── Welcome email (post-checkout) ────────────────────────────────────────────

/**
 * T-P3-01 — Welcome email no longer contains the API key.
 *
 * Previously the welcome email rendered the raw key in five places (HTML
 * code block, REST cURL example, MCP config URL, plaintext fallback,
 * docs-preview URL). Email is captured by recipient-side gateways, vendor
 * inbox indices, screenshots, and accidental forwards. We cannot guarantee
 * the channel is private.
 *
 * The new flow: email contains a sign-in link only. The dashboard's
 * post-checkout landing shows the key once with a "Copy" button (see
 * services/engram-cloud/app/dashboard/page.tsx — flash-on-once cookie).
 *
 * The `apiKey` field is still accepted on the type for source compatibility
 * with existing call sites; it is intentionally ignored.
 */
export async function sendWelcomeEmail(opts: {
  email: string
  /** @deprecated T-P3-01 — kept for source compat; ignored. Do NOT pass new code. */
  apiKey?: string
  workspaceId: string
  workspaceSlug: string
  plan: string
  isNew: boolean
}): Promise<void> {
  const { email, workspaceId, workspaceSlug, plan, isNew } = opts
  const planLabel = plan.charAt(0).toUpperCase() + plan.slice(1)

  // Land on the dashboard post-checkout; the dashboard surfaces the key once.
  const dashboardLink = `${APP_URL}/dashboard/workspaces/${workspaceId}?reveal=1`
  const billingLink = `${APP_URL}/dashboard/billing`
  // Docs link no longer carries the key as a token. The docs are public and
  // gated by the user clicking "Try this with my key" inside the dashboard.
  const docsLink = "https://docs.cartisien.com"

  const subject = isNew
    ? 'Welcome to Engram'
    : 'Your Engram API key has been rotated'

  const headline = isNew ? "You're in. Welcome to Engram." : 'Your API key has been rotated.'

  const intro = isNew
    ? `Your <strong style="color:${BODY};">${planLabel}</strong> account is ready. Sign in to your dashboard to reveal your workspace API key — it is shown once and never sent over email.`
    : `Your new API key is waiting for you in the dashboard. The previous key has been revoked. Sign in to reveal and copy it. We don't send keys over email.`

  const inner = `
    <tr><td style="padding:36px 40px 8px 40px;" align="left">
      <div style="border-left:3px solid ${MINT};padding:6px 0 6px 16px;">
        <div style="font-size:12px;letter-spacing:2px;color:${MUTED};text-transform:uppercase;font-weight:600;margin-bottom:6px;">${isNew ? 'Plan' : 'Workspace'}</div>
        <div style="font-size:24px;line-height:1.1;font-weight:700;color:${BODY};">${isNew ? planLabel : workspaceSlug}</div>
      </div>
    </td></tr>

    <tr><td style="padding:24px 40px 8px 40px;font-size:15px;line-height:1.65;color:${BODY};">${intro}</td></tr>

    <tr><td style="padding:20px 40px 8px 40px;" align="left">
      <a href="${dashboardLink}" style="display:inline-block;background:${MINT};color:${DARK};font-size:13px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;text-decoration:none;padding:14px 28px;border-radius:2px;">Reveal my API key →</a>
    </td></tr>

    <tr><td style="padding:8px 40px 8px 40px;font-size:12px;line-height:1.55;color:${MUTED};">
      The key is revealed once. Copy it and store it securely (a password manager works well). If you lose it, you can rotate to a fresh key from the dashboard at any time.
    </td></tr>

    <tr><td style="padding:28px 40px 8px 40px;font-size:12px;line-height:1.55;color:${MUTED};">
      What you can do next:
      <ul style="padding-left:20px;margin:8px 0 0;color:${BODY};">
        <li>Reveal and copy your key in the <a href="${dashboardLink}" style="color:${BODY};text-decoration:underline;">dashboard</a>.</li>
        <li>Try the REST quickstart in the <a href="${docsLink}" style="color:${BODY};text-decoration:underline;">docs</a>.</li>
        <li>Wire up MCP for Claude / Cursor — copy the snippet from the dashboard.</li>
      </ul>
    </td></tr>
  `

  const footerLinks = `
    Workspace <code style="font-family:monospace;color:${BODY};">${workspaceSlug}</code> · Plan <strong style="color:${BODY};">${planLabel}</strong><br>
    <a href="${dashboardLink}" style="color:${MUTED};text-decoration:underline;">Open dashboard</a>
    &nbsp;·&nbsp;
    <a href="${billingLink}" style="color:${MUTED};text-decoration:underline;">Manage billing</a>
    &nbsp;·&nbsp;
    <a href="${docsLink}" style="color:${MUTED};text-decoration:underline;">Docs</a>
  `

  const html = brandShell(subject, brandHero(headline), inner, footerLinks)

  const text = [
    `ENGRAM — ${headline}`,
    '',
    isNew
      ? `Your ${planLabel} account is ready. Sign in to your dashboard to reveal your API key.`
      : `Your API key has been rotated. The previous key has been revoked. Sign in to your dashboard to reveal the new one.`,
    '',
    `Reveal your key:`,
    dashboardLink,
    '',
    `We don't send API keys over email. The key is revealed once in the dashboard.`,
    '',
    `Dashboard: ${APP_URL}/dashboard/workspaces/${workspaceId}`,
    `Billing:   ${billingLink}`,
    `Docs:      ${docsLink}`,
    '',
    `— Cartisien · ${APP_URL}`,
  ].join('\n')

  await resend().emails.send({
    from: FROM,
    replyTo: REPLY_TO,
    to: email,
    subject,
    html,
    text,
  })
}

// ── Payment failed ───────────────────────────────────────────────────────────

export async function sendPaymentFailedEmail(opts: {
  email: string
  plan: string
}): Promise<void> {
  const planLabel = opts.plan.charAt(0).toUpperCase() + opts.plan.slice(1)
  const subject = 'Action required: Engram payment failed'

  const inner = `
    <tr><td style="padding:36px 40px 8px 40px;font-size:15px;line-height:1.65;color:${BODY};">
      We were unable to charge your payment method for your Engram <strong>${planLabel}</strong> subscription.
    </td></tr>
    <tr><td style="padding:0 40px 8px 40px;font-size:14px;line-height:1.65;color:${BODY};">
      Your workspace will remain active for a short grace period. Please update your payment details to avoid interruption.
    </td></tr>
    <tr><td style="padding:20px 40px 28px 40px;" align="left">
      <a href="${APP_URL}/dashboard/billing" style="display:inline-block;background:${MINT};color:${DARK};font-size:13px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;text-decoration:none;padding:14px 28px;border-radius:2px;">Update payment method →</a>
    </td></tr>
  `

  const html = brandShell(
    subject,
    brandHero('Payment failed — action required'),
    inner,
    `Questions? Reply to this email.`
  )

  await resend().emails.send({
    from: FROM,
    replyTo: REPLY_TO,
    to: opts.email,
    subject,
    html,
  })
}

// ── Trial ending ─────────────────────────────────────────────────────────────

export async function sendTrialEndingEmail(opts: {
  email: string
  trialEndDate: Date
}): Promise<void> {
  const daysLeft = Math.ceil(
    (opts.trialEndDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24)
  )
  const dateStr = opts.trialEndDate.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
  const subject = `Your Engram trial ends in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}`

  const inner = `
    <tr><td style="padding:36px 40px 8px 40px;font-size:15px;line-height:1.65;color:${BODY};">
      Your Engram trial expires on <strong>${dateStr}</strong>. After that, your workspace will be read-only until you upgrade.
    </td></tr>
    <tr><td style="padding:0 40px 8px 40px;font-size:14px;line-height:1.65;color:${BODY};">
      Add a payment method now to keep your agents running without interruption.
    </td></tr>
    <tr><td style="padding:20px 40px 28px 40px;" align="left">
      <a href="${APP_URL}/dashboard/billing" style="display:inline-block;background:${MINT};color:${DARK};font-size:13px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;text-decoration:none;padding:14px 28px;border-radius:2px;">Upgrade now →</a>
    </td></tr>
  `

  const html = brandShell(
    subject,
    brandHero(`Trial ends in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}`),
    inner,
    `Questions? Reply to this email.`
  )

  await resend().emails.send({
    from: FROM,
    replyTo: REPLY_TO,
    to: opts.email,
    subject,
    html,
  })
}

// ── Workspace invite ─────────────────────────────────────────────────────────

/**
 * Phase 3 — workspace member invitation.
 *
 * Sends a short, branded email pointing the recipient at /auth/accept-invite/[token].
 * In MOCK_EMAIL mode (default in dev / tests), the rendered payload is written
 * to tmp/sent-emails/ so callers can verify the URL without hitting Resend.
 */
export async function sendWorkspaceInviteEmail(opts: {
  email: string
  inviterEmail: string
  workspaceName: string
  role: 'viewer' | 'editor' | 'admin'
  acceptUrl: string
  expiresAt: Date
}): Promise<void> {
  const { email, inviterEmail, workspaceName, role, acceptUrl, expiresAt } = opts
  const roleLabel = role.charAt(0).toUpperCase() + role.slice(1)
  const subject = `${inviterEmail} invited you to ${workspaceName} on Engram`
  const expiresOn = expiresAt.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })

  const inner = `
    <tr><td style="padding:36px 40px 8px 40px;font-size:15px;line-height:1.65;color:${BODY};">
      <strong>${inviterEmail}</strong> invited you to the <strong>${workspaceName}</strong> workspace as a <strong>${roleLabel}</strong>.
    </td></tr>
    <tr><td style="padding:8px 40px 8px 40px;font-size:14px;line-height:1.65;color:${BODY};">
      This invitation expires on <strong>${expiresOn}</strong>.
    </td></tr>
    <tr><td style="padding:20px 40px 8px 40px;" align="left">
      <a href="${acceptUrl}" style="display:inline-block;background:${MINT};color:${DARK};font-size:13px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;text-decoration:none;padding:14px 28px;border-radius:2px;">Accept invitation →</a>
    </td></tr>
    <tr><td style="padding:8px 40px 28px 40px;font-size:12px;line-height:1.55;color:${MUTED};">
      Or copy and paste this URL into your browser:<br>
      <span style="word-break:break-all;color:${BODY};">${acceptUrl}</span>
    </td></tr>
  `

  const html = brandShell(
    subject,
    brandHero(`Invitation to ${workspaceName}`),
    inner,
    `If you didn't expect this invitation, you can ignore it — nothing will change on your account.`,
  )

  const text = [
    `ENGRAM — ${inviterEmail} invited you to ${workspaceName} as ${roleLabel}.`,
    '',
    `Accept the invitation:`,
    acceptUrl,
    '',
    `This invitation expires on ${expiresOn}.`,
    '',
    `— Cartisien · ${APP_URL}`,
  ].join('\n')

  if (isMockEmail()) {
    await mockSend({ to: email, from: FROM, subject, html, text })
    return
  }

  await resend().emails.send({
    from: FROM,
    replyTo: REPLY_TO,
    to: email,
    subject,
    html,
    text,
  })
}

// ── Magic link (re-exported from auth for convenience) ────────────────────────

export { sendMagicLinkEmail } from './auth/email'
