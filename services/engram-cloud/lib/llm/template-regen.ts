import type { GraphNodeRow } from './types'

export function templateRegenerate({
  inquiry,
  claims,
  evidence,
}: {
  inquiry: { label: string; body: string | null }
  claims: GraphNodeRow[]
  evidence: GraphNodeRow[]
}): string {
  const activeClaims = claims.filter((c) => c.status === 'active')
  const disputed = claims.filter((c) => c.status === 'disputed')

  const question = inquiry.label || inquiry.body || 'this inquiry'
  const lines: string[] = []

  if (activeClaims.length === 0) {
    lines.push(`No active claims support an answer to: ${question}`)
  } else {
    lines.push(`Based on ${activeClaims.length} active claim${activeClaims.length === 1 ? '' : 's'}:`)
    lines.push('')
    for (const c of activeClaims) {
      const text = c.body?.trim() || c.label
      lines.push(`- ${text}`)
    }
  }

  if (evidence.length > 0) {
    lines.push('')
    lines.push(`Supported by ${evidence.length} evidence chunk${evidence.length === 1 ? '' : 's'}.`)
  }

  if (disputed.length > 0) {
    lines.push('')
    lines.push(
      `Note: ${disputed.length} claim${disputed.length === 1 ? ' is' : 's are'} disputed and pending review.`,
    )
  }

  lines.push('')
  lines.push('_Answer regenerated from active claims. Manual review recommended for high-stakes decisions._')

  return lines.join('\n')
}
