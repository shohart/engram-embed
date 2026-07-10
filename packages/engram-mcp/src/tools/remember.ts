import type { Engram, MemoryRole } from '@cartisien/engram';
import { extractEntities, entityRelation } from '../analysis/entities.js';
import { themeNames } from '../analysis/themes.js';
import { scoreEmotion } from '../analysis/emotions.js';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface RememberInput {
  content: string;
  role?: string;
  session_id?: string;
  timestamp?: string;
  metadata?: Record<string, unknown>;
  extract_entities?: boolean;
  link_to_session?: boolean;
}

export async function toolRemember(engram: Engram, input: RememberInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? defaultSession();

  if (!input.content?.trim()) {
    return fail('INVALID_INPUT', 'content is required', sessionId, start);
  }

  const role = (input.role ?? 'user') as MemoryRole;
  const extractEntitiesFlag = input.extract_entities !== false;

  const meta: Record<string, unknown> = { ...(input.metadata ?? {}) };
  if (input.timestamp) meta.original_timestamp = input.timestamp;

  try {
    const entry = await engram.remember(sessionId, input.content, role, meta);

    // Entity extraction + graph storage
    let extractedEntities: Array<{ name: string; type: string; confidence: number }> = [];
    if (extractEntitiesFlag) {
      extractedEntities = extractEntities(input.content);
      // Store additional semantic edges beyond what Engram's extractGraph does
      const memoryEntity = `memory:${entry.id}`;
      for (const entity of extractedEntities) {
        const relation = entityRelation(entity.type as Parameters<typeof entityRelation>[0]);
        await engram.storeEdge(sessionId, memoryEntity, relation, entity.name.toLowerCase(), entity.confidence, entry.id);
        // Entity-to-entity: link co-occurring entities
        for (const other of extractedEntities) {
          if (other.name !== entity.name) {
            await engram.storeEdge(sessionId, entity.name.toLowerCase(), 'co_occurs_with', other.name.toLowerCase(), 0.6, entry.id);
          }
        }
      }
    }

    // Theme + emotion analysis
    const themes = themeNames(input.content);
    const emotion = scoreEmotion(input.content);

    // Find linked memories (recent from same session)
    const linked = await engram.recall(sessionId, input.content, { limit: 3, threshold: 0.75 });
    const linkedIds = linked
      .filter(m => m.id !== entry.id)
      .map(m => m.id)
      .slice(0, 3);

    const suggestions: string[] = [];
    if (themes.length > 0) suggestions.push(`Try 'recall' with theme_filter: [\"${themes[0]}\"]`);
    if (extractedEntities.length > 0) suggestions.push(`Try 'context' for entity \"${extractedEntities[0]!.name}\"`);

    return ok({
      memory_id: entry.id,
      extracted_entities: extractedEntities.slice(0, 10),
      linked_memories: linkedIds,
      themes_detected: themes,
      emotional_tone: emotion.tone,
      tier: entry.tier,
    }, sessionId, start, suggestions);

  } catch (err) {
    return fail('STORE_FAILED', String(err), sessionId, start);
  }
}

export const REMEMBER_SCHEMA = {
  name: 'remember',
  description: 'Store a new memory with automatic entity extraction, theme detection, and relationship mapping.',
  inputSchema: {
    type: 'object',
    properties: {
      content: { type: 'string', description: 'The memory text to store' },
      role: { type: 'string', enum: ['user', 'assistant', 'system'], default: 'user' },
      session_id: { type: 'string', description: 'Session identifier (defaults to ENGRAM_SESSION_ID)' },
      timestamp: { type: 'string', description: 'ISO8601 timestamp (defaults to now)' },
      metadata: { type: 'object', description: 'Arbitrary key-value metadata' },
      extract_entities: { type: 'boolean', default: true, description: 'Auto-extract entities and store in graph' },
    },
    required: ['content'],
  },
} as const;
