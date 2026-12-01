import type { Engram, MemoryEntry } from '@cartisien/engram';
import { extractEntities } from '../analysis/entities.js';
import { themeNames } from '../analysis/themes.js';
import { scoreEmotion, emotionalTrajectory, type EmotionalTone } from '../analysis/emotions.js';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface RecallInput {
  query: string;
  session_id?: string;
  limit?: number;
  min_relevance?: number;
  include_context?: boolean;
  time_range?: { start?: string; end?: string };
  entity_filter?: string[];
  theme_filter?: string[];
  tiers?: string[];
}

export async function toolRecall(engram: Engram, input: RecallInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? '*';

  if (!input.query?.trim()) {
    return fail('INVALID_INPUT', 'query is required', sessionId, start);
  }

  const limit = Math.min(input.limit ?? 5, 50);
  const threshold = input.min_relevance ?? 0.7;
  const tiers = (input.tiers as Array<'working' | 'long_term' | 'archived'>) ?? ['working', 'long_term'];

  try {
    const memories = await engram.recall(sessionId, input.query, {
      limit: limit * 3, // over-fetch to allow post-filtering
      threshold,
      tiers,
      // Cross-encoder rerank; no-op unless ENGRAM_RERANKER_URL is set.
      rerank: true,
      after: input.time_range?.start ? new Date(input.time_range.start) : undefined,
      before: input.time_range?.end ? new Date(input.time_range.end) : undefined,
    });

    // Post-filter by entity
    let filtered = memories;
    if (input.entity_filter?.length) {
      const ef = input.entity_filter.map(e => e.toLowerCase());
      filtered = memories.filter(m => {
        const mLower = m.content.toLowerCase();
        return ef.some(e => mLower.includes(e));
      });
    }

    // Post-filter by theme
    if (input.theme_filter?.length) {
      const tf = new Set(input.theme_filter);
      filtered = filtered.filter(m => {
        const themes = themeNames(m.content, 5);
        return themes.some(t => tf.has(t));
      });
    }

    const results = filtered.slice(0, limit);

    // Enrich each memory with context
    const enriched = results.map(m => enrichMemory(m, input.query));

    // Build summary
    const allThemes = enriched.flatMap(m => m.themes);
    const themeCounts = countItems(allThemes);
    const dominantThemes = Object.entries(themeCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 3)
      .map(([t]) => t);

    const tones = enriched.map(m => m.emotional_tone as EmotionalTone);
    const trajectory = emotionalTrajectory(tones.reverse()); // oldest first

    const timeSpan = calcTimeSpanDays(results);

    const suggestions: string[] = [];
    if (filtered.length > limit) {
      suggestions.push(`${filtered.length - limit} more results available — increase 'limit' or narrow filters`);
    }
    if (dominantThemes[0]) {
      suggestions.push(`Try 'context' with target_type='theme' for '${dominantThemes[0]}'`);
    }

    return ok({
      memories: enriched,
      summary: {
        total_found: memories.length,
        returned: results.length,
        time_span_days: timeSpan,
        dominant_themes: dominantThemes,
        emotional_trajectory: trajectory,
      },
    }, sessionId, start, suggestions);

  } catch (err) {
    return fail('RECALL_FAILED', String(err), sessionId, start);
  }
}

function enrichMemory(m: MemoryEntry, query: string) {
  const entities = extractEntities(m.content).slice(0, 5);
  const themes = themeNames(m.content, 3);
  const emotion = scoreEmotion(m.content);

  return {
    id: m.id,
    content: m.content,
    relevance_score: m.similarity ?? 0,
    retrieval_method: m.similarity && m.similarity > 0 ? 'hybrid' : 'fts',
    timestamp: m.timestamp.toISOString(),
    session_id: m.sessionId,
    role: m.role,
    tier: m.tier,
    importance: m.importance,
    entities: entities.map(e => ({ name: e.name, type: e.type, confidence: e.confidence })),
    themes,
    emotional_tone: emotion.tone,
  };
}

function countItems(items: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    counts[item] = (counts[item] ?? 0) + 1;
  }
  return counts;
}

function calcTimeSpanDays(memories: MemoryEntry[]): number {
  if (memories.length < 2) return 0;
  const times = memories.map(m => m.timestamp.getTime());
  const min = Math.min(...times);
  const max = Math.max(...times);
  return Math.round((max - min) / (1000 * 60 * 60 * 24));
}

export const RECALL_SCHEMA = {
  name: 'recall',
  description: 'Retrieve relevant memories with entity, theme, and emotional context. Returns 360° relational intelligence around the query.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'What to search for' },
      session_id: { type: 'string' },
      limit: { type: 'number', default: 5, description: 'Max results (default: 5, max: 50)' },
      min_relevance: { type: 'number', default: 0.7, description: 'Minimum relevance score 0-1' },
      include_context: { type: 'boolean', default: true },
      time_range: {
        type: 'object',
        properties: {
          start: { type: 'string', description: 'ISO8601 start date' },
          end: { type: 'string', description: 'ISO8601 end date' },
        },
      },
      entity_filter: { type: 'array', items: { type: 'string' }, description: 'Only return memories mentioning these entities' },
      theme_filter: { type: 'array', items: { type: 'string' }, description: 'Only return memories matching these themes' },
      tiers: { type: 'array', items: { type: 'string' }, description: 'Memory tiers to search: working, long_term, archived' },
    },
    required: ['query'],
  },
} as const;
