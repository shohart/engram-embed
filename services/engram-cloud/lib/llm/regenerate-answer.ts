import OpenAI from 'openai'
import { templateRegenerate } from './template-regen'
import type { GraphNodeRow, RegenResult } from './types'

interface RegenInput {
  inquiry: { label: string; body: string | null }
  claims: GraphNodeRow[]
  evidence: GraphNodeRow[]
}

const LLM_TIMEOUT_MS = 8_000

function buildPrompt({ inquiry, claims, evidence }: RegenInput): { system: string; user: string } {
  const activeClaims = claims.filter((c) => c.status === 'active')
  const disputed = claims.filter((c) => c.status === 'disputed')
  const claimLines = activeClaims
    .map((c, i) => `  ${i + 1}. ${c.label}${c.body ? ` — ${c.body}` : ''}`)
    .join('\n')
  const evidenceLines = evidence
    .slice(0, 8)
    .map((e, i) => `  E${i + 1}. ${e.label}${e.body ? ` — ${e.body}` : ''}`)
    .join('\n')
  const disputedNote = disputed.length
    ? `\n\nDisputed (do not rely on; flag uncertainty):\n${disputed.map((d, i) => `  D${i + 1}. ${d.label}`).join('\n')}`
    : ''

  const system =
    'You are an answer-synthesis assistant for an evidence graph. Given a question and a set of active claims (with supporting evidence), produce a concise, accurate answer that reflects ONLY the active claims. Do not invent facts. Cite claim numbers like [1], [2] inline. Keep the answer under 200 words.'
  const user = `Question: ${inquiry.label}${inquiry.body ? `\n\nDetail: ${inquiry.body}` : ''}

Active claims:
${claimLines || '  (none)'}

Supporting evidence:
${evidenceLines || '  (none)'}${disputedNote}

Rewrite the answer. Reflect the current set of active claims. If active claims contradict, note the contradiction. If there are zero active claims, say so plainly.`

  return { system, user }
}

export async function regenerateAnswer(input: RegenInput): Promise<RegenResult> {
  const baseURL = process.env.LLM_BASE_URL
  const apiKey = process.env.LLM_API_KEY
  const model = process.env.LLM_MODEL

  if (!baseURL || !apiKey || !model) {
    return {
      body: templateRegenerate(input),
      mode: 'template-no-config',
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS)
  try {
    const client = new OpenAI({ baseURL, apiKey, timeout: LLM_TIMEOUT_MS })
    const { system, user } = buildPrompt(input)

    const completion = await client.chat.completions.create(
      {
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.2,
        max_tokens: 400,
      },
      { signal: controller.signal },
    )

    const body = completion.choices?.[0]?.message?.content?.trim()
    if (!body) {
      return {
        body: templateRegenerate(input),
        mode: 'template-fallback',
        error: 'LLM returned empty content',
      }
    }
    return { body, mode: 'llm' }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        body: templateRegenerate(input),
        mode: 'template-fallback',
        error: 'LLM call exceeded ' + LLM_TIMEOUT_MS + 'ms timeout',
      }
    }
    const message = err instanceof Error ? err.message : String(err)
    return {
      body: templateRegenerate(input),
      mode: 'template-fallback',
      error: message.slice(0, 240),
    }
  } finally {
    clearTimeout(timer)
  }
}
