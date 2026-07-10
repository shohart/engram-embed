import type { Engram } from '@cartisien/engram';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface GraphInput {
  entity: string;
  session_id?: string;
  include_memories?: boolean;
  find_path_to?: string;
  max_depth?: number;
}

export async function toolGraph(engram: Engram, input: GraphInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? defaultSession();

  if (!input.entity?.trim()) {
    return fail('INVALID_INPUT', 'entity is required', sessionId, start);
  }

  try {
    const result = await engram.graph(sessionId, input.entity.toLowerCase());

    let path = null;
    if (input.find_path_to) {
      const pathResult = await engram.graphPath(
        sessionId,
        input.entity.toLowerCase(),
        input.find_path_to.toLowerCase(),
        Math.min(input.max_depth ?? 3, 3)
      );
      if (pathResult.found) {
        path = {
          found: true,
          hops: pathResult.hops,
          confidence: pathResult.confidence,
          edges: pathResult.path,
        };
      } else {
        path = { found: false };
      }
    }

    const memories = input.include_memories !== false
      ? result.relatedMemories.slice(0, 10).map(m => ({
          id: m.id,
          content: m.content.slice(0, 150),
          role: m.role,
          timestamp: m.timestamp.toISOString(),
        }))
      : [];

    if (!result.relationships.length && !memories.length) {
      return fail('ENTITY_NOT_FOUND', `Entity '${input.entity}' has no graph data`, sessionId, start, [
        `Use 'remember' with extract_entities: true to build the entity graph`,
        `Try 'recall' to find memories mentioning '${input.entity}'`,
      ]);
    }

    return ok({
      entity: input.entity,
      relationships: result.relationships.map(r => ({
        type: r.type,
        relation: r.relation,
        target: r.target,
        confidence: r.confidence ?? 0.5,
      })),
      related_memory_count: result.relatedMemories.length,
      related_memories: memories,
      path,
    }, sessionId, start, [
      `Try 'context' with target_type='entity' for richer context around '${input.entity}'`,
    ]);

  } catch (err) {
    return fail('GRAPH_FAILED', String(err), sessionId, start);
  }
}

export const GRAPH_SCHEMA = {
  name: 'graph',
  description: 'Query the entity relationship graph. Find connections, relationships, and paths between entities.',
  inputSchema: {
    type: 'object',
    properties: {
      entity: { type: 'string', description: 'Entity name to query' },
      session_id: { type: 'string' },
      include_memories: { type: 'boolean', default: true, description: 'Include related memory snippets' },
      find_path_to: { type: 'string', description: 'Find relationship path to this entity' },
      max_depth: { type: 'number', default: 3, description: 'Max hops for path finding (1-3)' },
    },
    required: ['entity'],
  },
} as const;
