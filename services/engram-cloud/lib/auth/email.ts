import { Resend } from 'resend'

let _resend: Resend | null = null
function resend(): Resend {
  if (!_resend) _resend = new Resend(process.env.RESEND_API_KEY!)
  return _resend
}
const FROM = process.env.MAIL_FROM || 'Engram <hello@app.cartisien.com>'
const REPLY_TO = process.env.MAIL_REPLY_TO || 'hello@cartisien.com'

export async function sendMagicLinkEmail(opts: {
  email: string
  link: string
  expiresInMinutes: number
}): Promise<void> {
  const { email, link, expiresInMinutes } = opts
  const mint = '#86BBA3'
  const dark = '#111111'
  const body = '#1A1A1A'
  const muted = '#6B6B6B'
  const border = '#E5DFD2'

  const text = [
    'Sign in to Engram',
    '—',
    '',
    `Click the link below to sign in. It expires in ${expiresInMinutes} minutes and can be used once.`,
    '',
    link,
    '',
    'If you didn\'t request this, you can safely ignore it.',
    '',
    '— Cartisien',
  ].join('\n')

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>Sign in to Engram</title>
</head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${body};-webkit-font-smoothing:antialiased;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:32px 16px;">
  <tr><td align="center">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background:#FFFFFF;border:1px solid ${border};border-radius:4px;overflow:hidden;">

      <tr><td style="background:${dark};padding:40px 40px 36px 40px;" align="left">
        <div style="font-size:11px;letter-spacing:3px;color:${mint};text-transform:uppercase;font-weight:600;margin-bottom:14px;">Cartisien</div>
        <div style="font-size:42px;line-height:1;letter-spacing:1px;font-weight:800;color:#FFFFFF;text-transform:uppercase;">
          <span>EN</span><span style="color:${mint};">/</span><span>GRAM</span>
        </div>
        <div style="margin-top:14px;font-size:13px;color:#B8B8B8;letter-spacing:0.3px;">
          Sign in to your account.
        </div>
      </td></tr>

      <tr><td style="padding:36px 40px 12px 40px;font-size:15px;line-height:1.65;color:${body};">
        Click the button below to sign in to Engram. This link expires in <strong>${expiresInMinutes} minutes</strong> and can be used once.
      </td></tr>

      <tr><td style="padding:16px 40px 32px 40px;" align="left">
        <a href="${link}" style="display:inline-block;background:${mint};color:${dark};font-size:13px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;text-decoration:none;padding:14px 26px;border-radius:2px;">Sign in to Engram →</a>
      </td></tr>

      <tr><td style="padding:0 40px 24px 40px;font-size:12px;line-height:1.6;color:${muted};">
        Or copy and paste this URL into your browser:<br>
        <span style="word-break:break-all;color:${body};">${link}</span>
      </td></tr>

      <tr><td style="padding:8px 40px;"><hr style="border:0;border-top:1px solid ${border};margin:0;"></td></tr>

      <tr><td style="padding:24px 40px 36px 40px;">
        <div style="font-size:12px;color:${muted};line-height:1.6;">
          Didn't request this? You can safely ignore this email — your account is untouched.
        </div>
        <div style="font-size:12px;color:${muted};line-height:1.6;margin-top:14px;">
          — Cartisien<br>
          <a href="https://app.cartisien.com" style="color:${muted};text-decoration:underline;">app.cartisien.com</a>
        </div>
      </td></tr>

    </table>
  </td></tr>
</table>
</body>
</html>`

  await resend().emails.send({
    from: FROM,
    to: email,
    replyTo: REPLY_TO,
    subject: 'Your Engram sign-in link',
    html,
    text,
  })
}
