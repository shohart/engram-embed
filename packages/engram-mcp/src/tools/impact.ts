import type { Engram } from '@cartisien/engram';
import { extractEntities } from '../analysis/entities.js';
import { themeNames } from '../analysis/themes.js';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface ImpactInput {
  hypothetical: string;
  analysis_type: 'add' | 'update' | 'remove';
  session_id?: string;
  target_entity?: string;
  min_confidence?: number;
}

export async function toolImpact(engram: Engram, input: ImpactInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? defaultSession();

  if (!input.hypothetical?.trim()) {
    return fail('INVALID_INPUT', 'hypothetical is required', sessionId, start);
  }
  if (!['add', 'update', 'remove'].includes(input.analysis_type)) {
    return fail('INVALID_INPUT', 'analysis_type must be add, update, or remove', sessionId, start);
  }

  const minConfidence = input.min_confidence ?? 0.5;

  try {
    // Extract entities from hypothetical
    const newEntities = extractEntities(input.hypothetical);
    const newThemes = themeNames(input.hypothetical, 5);

    // Recall existing memories related to this hypothetical
    const related = await engram.recall(sessionId, input.hypothetical, {
      limit: 15,
      threshold: 0.55,
      tiers: ['working', 'long_term'],
    });

    // Find affected entities
    const affectedEntities: Array<{
      name: string;
      impact: string;
      reason: string;
      related_memories: string[];
      suggested_updates: string[];
    }> = [];

    for (const entity of newEntities.filter(e => e.confidence >= minConfidence)) {
      const entityMemories = related.filter(m =>
        m.content.toLowerCase().includes(entity.name.toLowerCase())
      );

      if (entityMemories.length === 0) continue;

      const impactLevel = entityMemories.length >= 5 ? 'high'
        : entityMemories.length >= 2 ? 'medium' : 'low';

      const suggested: string[] = [];
      if (input.analysis_type === 'add') suggested.push(`New context for '${entity.name}' detected`);
      if (input.analysis_type === 'update') suggested.push(`Update existing memories about '${entity.name}'`);
      if (input.analysis_type === 'remove') suggested.push(`Review ${entityMemories.length} memories that reference '${entity.name}'`);

      affectedEntities.push({
        name: entity.name,
        impact: impactLevel,
        reason: `${entityMemories.length} existing memories reference this entity`,
        related_memories: entityMemories.slice(0, 3).map(m => m.id),
        suggested_updates: suggested,
      });
    }

    // Affected themes
    const affectedThemes = newThemes.map(theme => {
      const themeMemories = related.filter(m => themeNames(m.content, 5).includes(theme));
      const shift = input.analysis_type === 'add' ? 'expansion'
        : input.analysis_type === 'remove' ? 'contraction' : 'modification';
      return {
        name: theme,
        impact: themeMemories.length >= 3 ? 'medium' : 'low',
        shift,
        memory_count: themeMemories.length,
      };
    }).filter(t => t.memory_count > 0);

    // Detect conflicts: find memories with contradictory information
    const conflicts: Array<{
      type: string;
      existing_memory: string;
      conflict: string;
      resolution_suggestions: string[];
    }> = [];

    // Look for contradiction signals
    const contradictionPairs = [
      ['will', "won't"], ['always', 'never'], ['is', "isn't"],
      ['can', "can't"], ['yes', 'no'], ['include', 'exclude'],
    ];

    for (const mem of related.slice(0, 10)) {
      const memLower = mem.content.toLowerCase();
      const hypLower = input.hypothetical.toLowerCase();

      for (const [pos, neg] of contradictionPairs) {
        const memHasPos = memLower.includes(pos);
        const hypHasNeg = hypLower.includes(neg);
        const memHasNeg = memLower.includes(neg);
        const hypHasPos = hypLower.includes(pos);

        if ((memHasPos && hypHasNeg) || (memHasNeg && hypHasPos)) {
          conflicts.push({
            type: 'potential_contradiction',
            existing_memory: mem.id,
            conflict: `Existing: "${mem.content.slice(0, 80)}..." may conflict with hypothetical`,
            resolution_suggestions: ['Review and clarify', `Update memory ${mem.id} if needed`],
          });
          break;
        }
      }
    }

    // Overall impact level
    const hasHighImpact = affectedEntities.some(e => e.impact === 'high');
    const hasMediumImpact = affectedEntities.some(e => e.impact === 'medium');
    const impactSummary = hasHighImpact ? 'high' : hasMediumImpact ? 'medium'
      : affectedEntities.length > 0 ? 'low' : 'minimal';

    // New relationships
    const newRelationships = newEntities
      .filter(e => e.confidence >= minConfidence)
      .slice(0, 5)
      .map(e => ({
        from: e.name.toLowerCase(),
        to: input.target_entity?.toLowerCase() ?? 'context',
        type: 'hypothetically_related',
        confidence: e.confidence,
      }));

    const recommendedActions: string[] = [];
    if (input.analysis_type === 'add') {
      recommendedActions.push("Use 'remember' to store this new information");
    }
    if (conflicts.length > 0) {
      recommendedActions.push(`Review ${conflicts.length} potential conflict(s) before proceeding`);
    }
    if (affectedEntities.length > 0) {
      recommendedActions.push(`${affectedEntities.length} entities affected — consider updating related memories`);
    }

    return ok({
      impact_summary: impactSummary,
      related_memory_count: related.length,
      affected_entities: affectedEntities,
      affected_themes: affectedThemes,
      conflicts_detected: conflicts.slice(0, 5),
      new_relationships: newRelationships,
      recommended_actions: recommendedActions,
    }, sessionId, start, [
      "Use 'remember' to store this as a new memory",
      conflicts.length > 0 ? "Use 'recall' to review conflicting memories" : undefined,
    ].filter(Boolean) as string[]);

  } catch (err) {
    return fail('IMPACT_FAILED', String(err), sessionId, start);
  }
}

export const IMPACT_SCHEMA = {
  name: 'impact',
  description: 'Analyze how a new piece of information would affect existing memory structure. Detects conflicts, affected entities, and themes before storing.',
  inputSchema: {
    type: 'object',
    properties: {
      hypothetical: { type: 'string', description: 'The new information to analyze' },
      analysis_type: { type: 'string', enum: ['add', 'update', 'remove'] },
      session_id: { type: 'string' },
      target_entity: { type: 'string', description: 'Focus analysis on a specific entity' },
      min_confidence: { type: 'number', default: 0.5, description: 'Minimum entity confidence threshold' },
    },
    required: ['hypothetical', 'analysis_type'],
  },
} as const;
