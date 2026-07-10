/**
 * Inquiry extraction module.
 *
 * Given an inquiry (question text + optional workspace context), produce the
 * raw material the pipeline needs to populate the evidence graph: source(s),
 * evidence chunk(s), and derived claim(s) + a synthesis answer.
 *
 * The current implementation is a DETERMINISTIC STUB that returns a single
 * synthetic source/evidence/claim and a placeholder answer. This exists so
 * non-fixture inquiries do not end up with empty graphs (Phase 1 of the
 * Evidence Graph backlog).
 *
 * TODO: real workspace memory recall. Phase 2 should replace `extractStub`
 * with an LLM-driven extractor that:
 *   1. Recalls evidence chunks from workspace memory (engram-api recall).
 *   2. Asks an LLM (via the OpenAI-compatible client pattern in
 *      `lib/llm/regenerate-answer.ts`) to extract claims + synthesize an
 *      answer over those evidence chunks.
 *   3. Falls back to the deterministic stub when the LLM is unreachable, so
 *      the route never fails closed.
 *
 * The shape of `ExtractionResult` is stable — swapping in LLM extraction is a
 * clean module replacement that does not require changes to `pipeline.ts`.
 */

export interface ExtractedSource {
  label: string
  body?: string | null
  metadata?: Record<string, unknown>
}

export interface ExtractedEvidence {
  label: string
  body?: string | null
  /** Index into `sources` — which source this evidence excerpts from. */
  sourceIndex: number
  metadata?: Record<string, unknown>
  confidence?: number | null
}

export interface ExtractedClaim {
  label: string
  body?: string | null
  /** Indices into `evidence` — which evidence chunks support this claim. */
  evidenceIndices: number[]
  metadata?: Record<string, unknown>
  confidence?: number | null
}

export interface ExtractedAnswer {
  label: string
  body: string
  /** Indices into `claims` — which claims contribute to this answer. */
  claimIndices: number[]
  confidence?: number | null
  metadata?: Record<string, unknown>
}

export interface ExtractionResult {
  sources: ExtractedSource[]
  evidence: ExtractedEvidence[]
  claims: ExtractedClaim[]
  answer: ExtractedAnswer
  /** Human-readable tag for `graph_events.reason` and observability. */
  mode: 'stub' | 'llm' | 'llm-fallback'
}

export interface ExtractionInput {
  text: string
  workspaceId: string
  channel: string
  sourceApp?: string | null
}

/**
 * Deterministic stub extractor. MVP — produces a single source, one evidence
 * chunk that reframes the inquiry, one claim that paraphrases the inquiry,
 * and a placeholder answer.
 *
 * Honest about being a placeholder; the answer body and metadata.stub=true
 * make it obvious downstream that this is not the final pipeline output.
 */
export function extractStub(input: ExtractionInput): ExtractionResult {
  const text = input.text.trim()
  const truncated = text.length > 200 ? text.slice(0, 197) + '...' : text

  return {
    sources: [
      {
        label: 'Workspace context',
        body: 'Synthetic source. Replace with real workspace memory recall (engram-api) once ingestion-pipeline Phase 2 lands.',
        metadata: { stub: true, kind: 'workspace-context' },
      },
    ],
    evidence: [
      {
        label: truncated,
        body: text,
        sourceIndex: 0,
        metadata: { stub: true, derivedFrom: 'inquiry-text' },
        confidence: 0.2,
      },
    ],
    claims: [
      {
        label: truncated,
        body: `Restated from inquiry: ${text}`,
        evidenceIndices: [0],
        metadata: { stub: true, derivedFrom: 'inquiry-text' },
        confidence: 0.2,
      },
    ],
    answer: {
      label: 'Pending real ingestion pipeline',
      body: 'Placeholder answer. The ingestion pipeline currently emits a stub graph for non-fixture inquiries; a more sophisticated extraction (workspace memory recall + LLM claim synthesis) is a follow-up.',
      claimIndices: [0],
      confidence: 0.2,
      metadata: { stub: true },
    },
    mode: 'stub',
  }
}

/**
 * Public entry point — swap implementation here when Phase 2 lands.
 */
export async function extractInquiry(input: ExtractionInput): Promise<ExtractionResult> {
  // TODO: real workspace memory recall + LLM extraction.
  return extractStub(input)
}
