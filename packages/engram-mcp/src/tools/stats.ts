import type { Engram } from '@cartisien/engram';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface StatsInput {
  session_id?: string;
  include_graph?: boolean;
}

export async function toolStats(engram: Engram, input: StatsInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? defaultSession();

  try {
    const stats = await engram.stats(sessionId);

    const suggestions: string[] = [];
    if (stats.byTier?.working > 80) {
      suggestions.push(`${stats.byTier.working} working memories — consider running 'consolidate'`);
    }
    if (stats.total === 0) {
      suggestions.push(`No memories in session '${sessionId}' — use 'remember' to start storing memories`);
    }

    return ok({
      session_id: sessionId,
      total_memories: stats.total,
      by_role: stats.byRole,
      by_tier: stats.byTier,
      oldest: stats.oldest?.toISOString() ?? null,
      newest: stats.newest?.toISOString() ?? null,
      with_embeddings: stats.withEmbeddings,
      avg_importance: stats.avgImportance != null
        ? Math.round(stats.avgImportance * 100) / 100
        : null,
      graph: input.include_graph !== false ? {
        nodes: stats.graphNodes ?? 0,
        edges: stats.graphEdges ?? 0,
      } : undefined,
    }, sessionId, start, suggestions);

  } catch (err) {
    return fail('STATS_FAILED', String(err), sessionId, start);
  }
}

export const STATS_SCHEMA = {
  name: 'stats',
  description: 'Get memory statistics for a session: counts by role/tier, embeddings coverage, importance scores, and graph metrics.',
  inputSchema: {
    type: 'object',
    properties: {
      session_id: { type: 'string' },
      include_graph: { type: 'boolean', default: true, description: 'Include entity graph node/edge counts' },
    },
  },
} as const;
