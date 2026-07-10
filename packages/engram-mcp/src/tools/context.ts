import type { Engram } from '@cartisien/engram';
import { themeNames } from '../analysis/themes.js';
import { scoreEmotion, type EmotionalTone } from '../analysis/emotions.js';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface ContextInput {
  target: string;
  target_type: 'entity' | 'theme' | 'memory';
  session_id?: string;
  depth?: number;
  include_memories?: boolean;
  include_metrics?: boolean;
}

export async function toolContext(engram: Engram, input: ContextInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? defaultSession();

  if (!input.target?.trim()) {
    return fail('INVALID_INPUT', 'target is required', sessionId, start);
  }

  if (!['entity', 'theme', 'memory'].includes(input.target_type)) {
    return fail('INVALID_INPUT', 'target_type must be entity, theme, or memory', sessionId, start);
  }

  try {
    if (input.target_type === 'entity') {
      return await entityContext(engram, input, sessionId, start);
    } else if (input.target_type === 'theme') {
      return await themeContext(engram, input, sessionId, start);
    } else {
      return await memoryContext(engram, input, sessionId, start);
    }
  } catch (err) {
    return fail('CONTEXT_FAILED', String(err), sessionId, start);
  }
}

async function entityContext(engram: Engram, input: ContextInput, sessionId: string, start: number) {
  const graphResult = await engram.graph(sessionId, input.target.toLowerCase());

  if (!graphResult.relatedMemories.length && !graphResult.relationships.length) {
    return fail('ENTITY_NOT_FOUND', `Entity '${input.target}' not found in memory`, sessionId, start, [
      `Use 'remember' to add memories mentioning '${input.target}'`,
      `Try searching with 'recall' using query: '${input.target}'`,
    ]);
  }

  const memories = graphResult.relatedMemories.slice(0, 20);

  // Build timeline from memories
  const timeline = memories
    .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime())
    .map(m => ({
      date: m.timestamp.toISOString().slice(0, 10),
      memory_id: m.id,
      summary: m.content.slice(0, 100) + (m.content.length > 100 ? '...' : ''),
    }));

  // Emotional arc: group by month
  const emotionalArc = buildEmotionalArc(memories.map(m => ({
    date: m.timestamp,
    tone: scoreEmotion(m.content).tone,
  })));

  // Theme profile
  const allContent = memories.map(m => m.content).join(' ');
  const themes = themeNames(allContent, 5);

  // Key memories: highest importance
  const keyMemories = memories
    .sort((a, b) => (b.importance ?? 0.5) - (a.importance ?? 0.5))
    .slice(0, 3)
    .map(m => ({
      id: m.id,
      summary: m.content.slice(0, 120) + (m.content.length > 120 ? '...' : ''),
      importance: m.importance ?? 0.5,
      timestamp: m.timestamp.toISOString(),
    }));

  const firstSeen = memories[0]?.timestamp.toISOString() ?? null;

  return ok({
    target: {
      name: input.target,
      type: 'entity',
      first_mentioned: firstSeen,
      mention_count: memories.length,
    },
    relationships: {
      entities: graphResult.relationships.map(r => ({
        name: r.target,
        relation: r.relation,
        type: r.type,
        confidence: r.confidence ?? 0.5,
      })),
    },
    timeline,
    themes,
    emotional_arc: emotionalArc,
    key_memories: keyMemories,
  }, sessionId, start, [`Try 'recall' with entity_filter: ['${input.target}'] for full history`]);
}

async function themeContext(engram: Engram, input: ContextInput, sessionId: string, start: number) {
  // Get memories matching this theme
  const memories = await engram.recall(sessionId, input.target, {
    limit: 30,
    threshold: 0.5,
    tiers: ['working', 'long_term'],
  });

  const themeMatches = memories.filter(m => {
    const themes = themeNames(m.content, 5);
    return themes.includes(input.target);
  });

  if (themeMatches.length === 0) {
    return fail('THEME_NOT_FOUND', `No memories found for theme '${input.target}'`, sessionId, start, [
      `Available: use 'stats' to see recent memory distribution`,
    ]);
  }

  const timeline = themeMatches
    .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime())
    .map(m => ({
      date: m.timestamp.toISOString().slice(0, 10),
      memory_id: m.id,
      summary: m.content.slice(0, 100) + (m.content.length > 100 ? '...' : ''),
    }));

  const emotionalArc = buildEmotionalArc(themeMatches.map(m => ({
    date: m.timestamp,
    tone: scoreEmotion(m.content).tone,
  })));

  return ok({
    target: { name: input.target, type: 'theme', mention_count: themeMatches.length },
    timeline,
    emotional_arc: emotionalArc,
    key_memories: themeMatches.slice(0, 3).map(m => ({
      id: m.id,
      summary: m.content.slice(0, 120),
      importance: m.importance ?? 0.5,
    })),
  }, sessionId, start);
}

async function memoryContext(engram: Engram, input: ContextInput, sessionId: string, start: number) {
  // Recall memories similar to this memory_id
  const seed = await engram.recall(sessionId, undefined, { limit: 1 });
  const target = seed.find(m => m.id === input.target);

  if (!target) {
    return fail('MEMORY_NOT_FOUND', `Memory '${input.target}' not found`, sessionId, start);
  }

  const similar = await engram.recall(sessionId, target.content, {
    limit: 10,
    threshold: 0.6,
  });

  return ok({
    target: {
      id: target.id,
      content: target.content,
      role: target.role,
      tier: target.tier,
      timestamp: target.timestamp.toISOString(),
    },
    similar_memories: similar.filter(m => m.id !== target.id).map(m => ({
      id: m.id,
      content: m.content.slice(0, 120),
      relevance: m.similarity ?? 0,
    })),
    themes: themeNames(target.content, 3),
    emotional_tone: scoreEmotion(target.content).tone,
  }, sessionId, start);
}

function buildEmotionalArc(entries: Array<{ date: Date; tone: EmotionalTone }>) {
  // Group by year-month
  const byMonth: Record<string, EmotionalTone[]> = {};
  for (const e of entries) {
    const key = e.date.toISOString().slice(0, 7); // YYYY-MM
    if (!byMonth[key]) byMonth[key] = [];
    byMonth[key]!.push(e.tone);
  }

  return Object.entries(byMonth).map(([period, tones]) => {
    // Most common tone
    const counts: Record<string, number> = {};
    for (const t of tones) counts[t] = (counts[t] ?? 0) + 1;
    const dominant = Object.entries(counts).sort(([, a], [, b]) => b - a)[0]?.[0] ?? 'neutral';
    return { period, tone: dominant };
  });
}

export const CONTEXT_SCHEMA = {
  name: 'context',
  description: 'Get 360° context around a specific entity, theme, or memory. Returns timeline, relationships, emotional arc, and key memories.',
  inputSchema: {
    type: 'object',
    properties: {
      target: { type: 'string', description: 'Entity name, theme name, or memory_id' },
      target_type: { type: 'string', enum: ['entity', 'theme', 'memory'] },
      session_id: { type: 'string' },
      depth: { type: 'number', default: 2, description: 'Relationship depth (1-3)' },
      include_memories: { type: 'boolean', default: true },
      include_metrics: { type: 'boolean', default: true },
    },
    required: ['target', 'target_type'],
  },
} as const;
