import { describe, it, expect, beforeEach } from 'vitest'
import { templateRegenerate } from '@/lib/llm/template-regen'
import { regenerateAnswer } from '@/lib/llm/regenerate-answer'

const baseClaim = {
  id: '00000000-0000-0000-0000-000000000000',
  inquiryId: '00000000-0000-0000-0000-000000000000',
  type: 'truth',
  label: '',
  body: null,
  metadata: {},
  status: 'active',
  confidence: null,
  supersededByNodeId: null,
  correctedFromNodeId: null,
  createdBy: 'test',
  createdByType: 'user',
  createdAt: new Date(),
  updatedAt: new Date(),
}

function claim(overrides: Partial<typeof baseClaim>) {
  return { ...baseClaim, ...overrides } as any
}

describe('templateRegenerate', () => {
  it('summarizes active claims', () => {
    const body = templateRegenerate({
      inquiry: { label: 'What language?', body: null },
      claims: [
        claim({ label: 'TypeScript is preferred' }),
        claim({ label: 'Python for ML' }),
      ],
      evidence: [],
    })
    expect(body).toContain('Based on 2 active claims')
    expect(body).toContain('TypeScript is preferred')
    expect(body).toContain('Python for ML')
  })

  it('flags disputed claims separately', () => {
    const body = templateRegenerate({
      inquiry: { label: 'Q', body: null },
      claims: [
        claim({ label: 'Active claim' }),
        claim({ label: 'Disputed claim', status: 'disputed' }),
      ],
      evidence: [],
    })
    expect(body).toContain('Based on 1 active claim')
    expect(body).not.toContain('Disputed claim') // disputed not listed as supporting
    expect(body).toContain('1 claim is disputed and pending review')
  })

  it('handles zero active claims', () => {
    const body = templateRegenerate({
      inquiry: { label: 'Empty inquiry', body: null },
      claims: [],
      evidence: [],
    })
    expect(body).toContain('No active claims')
    expect(body).toContain('Empty inquiry')
  })

  it('mentions evidence count when present', () => {
    const body = templateRegenerate({
      inquiry: { label: 'Q', body: null },
      claims: [claim({ label: 'A' })],
      evidence: [claim({ type: 'evidence_chunk', label: 'E1' })],
    })
    expect(body).toContain('1 evidence chunk')
  })
})

describe('regenerateAnswer fallback behavior', () => {
  beforeEach(() => {
    delete process.env.LLM_BASE_URL
    delete process.env.LLM_API_KEY
    delete process.env.LLM_MODEL
  })

  it('returns template-no-config when LLM env unset', async () => {
    const result = await regenerateAnswer({
      inquiry: { label: 'Q', body: null },
      claims: [claim({ label: 'X' })],
      evidence: [],
    })
    expect(result.mode).toBe('template-no-config')
    expect(result.body).toContain('Based on 1 active claim')
  })

  it('falls back to template when LLM endpoint is unreachable', async () => {
    process.env.LLM_BASE_URL = 'http://127.0.0.1:1/v1' // unreachable port
    process.env.LLM_API_KEY = 'test'
    process.env.LLM_MODEL = 'test-model'

    const result = await regenerateAnswer({
      inquiry: { label: 'Q', body: null },
      claims: [claim({ label: 'X' })],
      evidence: [],
    })
    expect(result.mode).toBe('template-fallback')
    expect(result.body).toContain('Based on 1 active claim')
    expect(result.error).toBeTruthy()
  }, 30_000)
})
