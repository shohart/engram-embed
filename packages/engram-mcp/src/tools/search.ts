import type { Engram } from '@cartisien/engram';
import { extractEntities } from '../analysis/entities.js';
import { themeNames } from '../analysis/themes.js';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface SearchInput {
  query: string;
  session_id?: string;
  search_type?: 'hybrid' | 'semantic' | 'fts' | 'graph';
  limit?: number;
  offset?: number;
  semantic_weight?: number;
  filters?: {
    role?: string[];
    tier?: string[];
    date_after?: string;
    date_before?: string;
  };
}

export async function toolSearch(engram: Engram, input: SearchInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? '*';

  if (!input.query?.trim()) {
    return fail('INVALID_INPUT', 'query is required', sessionId, start);
  }

  const limit = Math.min(input.limit ?? 10, 100);
  const offset = input.offset ?? 0;

  const tiers = (input.filters?.tier as Array<'working' | 'long_term' | 'archived'> | undefined)
    ?? ['working', 'long_term'];

  // Determine threshold by search type
  const threshold = input.search_type === 'fts' ? 0 : 0.5;

  try {
    // Fetch enough to support offset
    const all = await engram.recall(sessionId, input.query, {
      limit: limit + offset + 20,
      threshold,
      tiers,
      // Cross-encoder rerank; no-op unless ENGRAM_RERANKER_URL is set.
      rerank: input.search_type !== 'fts',
      after: input.filters?.date_after ? new Date(input.filters.date_after) : undefined,
      before: input.filters?.date_before ? new Date(input.filters.date_before) : undefined,
    });

    // Post-filter by role
    let filtered = all;
    if (input.filters?.role?.length) {
      const roles = new Set(input.filters.role);
      filtered = all.filter(m => roles.has(m.role));
    }

    const total = filtered.length;
    const page = filtered.slice(offset, offset + limit);

    // Analyze query
    const queryEntities = extractEntities(input.query).map(e => e.name);
    const queryThemes = themeNames(input.query, 2);

    const results = page.map(m => ({
      memory_id: m.id,
      content: m.content,
      role: m.role,
      tier: m.tier,
      timestamp: m.timestamp.toISOString(),
      scores: {
        semantic: m.similarity ?? 0,
        ...(m.rerankScore !== undefined ? { rerank: m.rerankScore } : {}),
        final: m.similarity ?? 0,
      },
    }));

    const suggestions: string[] = [];
    if (queryThemes.length > 0) {
      suggestions.push(`Try 'recall' with theme_filter: [\"${queryThemes[0]}\"] for contextual results`);
    }

    return ok({
      results,
      pagination: {
        total,
        returned: results.length,
        offset,
        has_more: offset + limit < total,
      },
      query_analysis: {
        entities_detected: queryEntities.slice(0, 5),
        themes_implied: queryThemes,
        search_type_used: input.search_type ?? 'hybrid',
      },
    }, sessionId, start, suggestions);

  } catch (err) {
    return fail('SEARCH_FAILED', String(err), sessionId, start);
  }
}

export const SEARCH_SCHEMA = {
  name: 'search',
  description: 'Raw hybrid search with pagination and filtering. Use for precise control over results.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string' },
      session_id: { type: 'string' },
      search_type: { type: 'string', enum: ['hybrid', 'semantic', 'fts', 'graph'], default: 'hybrid' },
      limit: { type: 'number', default: 10 },
      offset: { type: 'number', default: 0 },
      semantic_weight: { type: 'number', description: '0-1, weight for semantic vs BM25 (not yet configurable in v0.7)' },
      filters: {
        type: 'object',
        properties: {
          role: { type: 'array', items: { type: 'string' } },
          tier: { type: 'array', items: { type: 'string' } },
          date_after: { type: 'string' },
          date_before: { type: 'string' },
        },
      },
    },
    required: ['query'],
  },
} as const;
