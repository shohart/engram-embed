import type { Engram, MemoryEntry } from '@cartisien/engram';
import { extractEntities } from '../analysis/entities.js';
import { themeNames } from '../analysis/themes.js';
import { scoreEmotion } from '../analysis/emotions.js';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface ProcessDetectInput {
  process_type?: 'decision' | 'learning' | 'conflict' | 'planning' | 'all';
  session_id?: string;
  entity_focus?: string;
  min_occurrences?: number;
  time_range?: { start?: string; end?: string };
}

export async function toolProcessDetect(engram: Engram, input: ProcessDetectInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? defaultSession();

  const processType = input.process_type ?? 'all';
  const minOccurrences = input.min_occurrences ?? 2;

  try {
    // Fetch a broad set of memories to detect patterns
    const memories = await engram.recall(sessionId, input.entity_focus ?? undefined, {
      limit: 100,
      threshold: input.entity_focus ? 0.5 : 0,
      tiers: ['working', 'long_term'],
      after: input.time_range?.start ? new Date(input.time_range.start) : undefined,
      before: input.time_range?.end ? new Date(input.time_range.end) : undefined,
    });

    if (memories.length < minOccurrences) {
      return ok({ processes: [], insights: [], memory_count: memories.length }, sessionId, start, [
        `Only ${memories.length} memories found — store more to enable pattern detection`,
      ]);
    }

    const processes: Array<{
      id: string;
      name: string;
      type: string;
      occurrences: number;
      entities_involved: string[];
      common_themes: string[];
      typical_emotional_arc: string;
      last_occurrence: string;
      related_memories: string[];
    }> = [];

    if (processType === 'decision' || processType === 'all') {
      const decisions = detectDecisionPatterns(memories, minOccurrences);
      processes.push(...decisions);
    }

    if (processType === 'planning' || processType === 'all') {
      const planning = detectPlanningPatterns(memories, minOccurrences);
      processes.push(...planning);
    }

    if (processType === 'learning' || processType === 'all') {
      const learning = detectLearningPatterns(memories, minOccurrences);
      processes.push(...learning);
    }

    if (processType === 'conflict' || processType === 'all') {
      const conflicts = detectConflictPatterns(memories, minOccurrences);
      processes.push(...conflicts);
    }

    // Generate insights
    const insights = generateInsights(memories, processes);

    return ok({
      processes,
      insights,
      memory_count: memories.length,
      time_range_analyzed: {
        from: memories[memories.length - 1]?.timestamp.toISOString() ?? null,
        to: memories[0]?.timestamp.toISOString() ?? null,
      },
    }, sessionId, start);

  } catch (err) {
    return fail('PROCESS_DETECT_FAILED', String(err), sessionId, start);
  }
}

const DECISION_KEYWORDS = ['decided', 'decision', 'chose', 'choice', 'option', 'will go with',
  'going with', 'pick', 'select', 'prefer', 'instead', 'rather', 'pivot', 'switch to'];

const PLANNING_KEYWORDS = ['plan', 'schedule', 'next step', 'todo', 'will do', 'need to',
  'should', 'going to', 'agenda', 'roadmap', 'milestone', 'deadline', 'by end of'];

const LEARNING_KEYWORDS = ['learned', 'realized', 'discovered', 'found out', 'understand',
  'figured out', 'now know', 'insight', 'aha', 'interesting', 'turns out'];

const CONFLICT_KEYWORDS = ['frustrated', 'problem', 'issue', 'conflict', 'disagree',
  'not working', 'broken', 'stuck', 'blocked', 'challenge', 'difficulty'];

function detectDecisionPatterns(memories: MemoryEntry[], minOcc: number) {
  const relevant = memories.filter(m =>
    DECISION_KEYWORDS.some(kw => m.content.toLowerCase().includes(kw))
  );
  if (relevant.length < minOcc) return [];

  const entities = topEntities(relevant);
  const themes = topThemes(relevant);
  const emotionalArc = buildEmotionalArcString(relevant);

  return [{
    id: `proc_decision_${Date.now()}`,
    name: 'Decision-Making Loop',
    type: 'decision',
    occurrences: relevant.length,
    entities_involved: entities,
    common_themes: themes,
    typical_emotional_arc: emotionalArc,
    last_occurrence: relevant[0]?.timestamp.toISOString() ?? '',
    related_memories: relevant.slice(0, 5).map(m => m.id),
  }];
}

function detectPlanningPatterns(memories: MemoryEntry[], minOcc: number) {
  const relevant = memories.filter(m =>
    PLANNING_KEYWORDS.some(kw => m.content.toLowerCase().includes(kw))
  );
  if (relevant.length < minOcc) return [];

  return [{
    id: `proc_planning_${Date.now()}`,
    name: 'Planning Session',
    type: 'planning',
    occurrences: relevant.length,
    entities_involved: topEntities(relevant),
    common_themes: topThemes(relevant),
    typical_emotional_arc: buildEmotionalArcString(relevant),
    last_occurrence: relevant[0]?.timestamp.toISOString() ?? '',
    related_memories: relevant.slice(0, 5).map(m => m.id),
  }];
}

function detectLearningPatterns(memories: MemoryEntry[], minOcc: number) {
  const relevant = memories.filter(m =>
    LEARNING_KEYWORDS.some(kw => m.content.toLowerCase().includes(kw))
  );
  if (relevant.length < minOcc) return [];

  return [{
    id: `proc_learning_${Date.now()}`,
    name: 'Learning / Discovery',
    type: 'learning',
    occurrences: relevant.length,
    entities_involved: topEntities(relevant),
    common_themes: topThemes(relevant),
    typical_emotional_arc: buildEmotionalArcString(relevant),
    last_occurrence: relevant[0]?.timestamp.toISOString() ?? '',
    related_memories: relevant.slice(0, 5).map(m => m.id),
  }];
}

function detectConflictPatterns(memories: MemoryEntry[], minOcc: number) {
  const relevant = memories.filter(m =>
    CONFLICT_KEYWORDS.some(kw => m.content.toLowerCase().includes(kw))
  );
  if (relevant.length < minOcc) return [];

  return [{
    id: `proc_conflict_${Date.now()}`,
    name: 'Friction / Conflict Pattern',
    type: 'conflict',
    occurrences: relevant.length,
    entities_involved: topEntities(relevant),
    common_themes: topThemes(relevant),
    typical_emotional_arc: buildEmotionalArcString(relevant),
    last_occurrence: relevant[0]?.timestamp.toISOString() ?? '',
    related_memories: relevant.slice(0, 5).map(m => m.id),
  }];
}

function topEntities(memories: MemoryEntry[]): string[] {
  const counts: Record<string, number> = {};
  for (const m of memories) {
    for (const e of extractEntities(m.content)) {
      const k = e.name.toLowerCase();
      counts[k] = (counts[k] ?? 0) + 1;
    }
  }
  return Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5)
    .map(([name]) => name);
}

function topThemes(memories: MemoryEntry[]): string[] {
  const counts: Record<string, number> = {};
  for (const m of memories) {
    for (const t of themeNames(m.content, 3)) {
      counts[t] = (counts[t] ?? 0) + 1;
    }
  }
  return Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([t]) => t);
}

function buildEmotionalArcString(memories: MemoryEntry[]): string {
  if (memories.length === 0) return 'unknown';
  const sorted = [...memories].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  const tones = sorted.map(m => scoreEmotion(m.content).tone);

  // Deduplicate consecutive same tones
  const deduped: string[] = [];
  for (const t of tones) {
    if (deduped[deduped.length - 1] !== t) deduped.push(t);
  }
  return deduped.slice(0, 5).join(' → ');
}

function generateInsights(memories: MemoryEntry[], processes: ReturnType<typeof detectDecisionPatterns>): string[] {
  const insights: string[] = [];

  if (processes.length === 0) {
    insights.push('No recurring patterns detected yet — more memories needed');
    return insights;
  }

  // Check for high decision frequency
  const decisionProc = processes.find(p => p.type === 'decision');
  if (decisionProc && decisionProc.occurrences > 5) {
    insights.push(`High decision frequency (${decisionProc.occurrences} instances) — consider documenting decision criteria`);
  }

  // Check for conflict patterns without resolution
  const conflictProc = processes.find(p => p.type === 'conflict');
  const learningProc = processes.find(p => p.type === 'learning');
  if (conflictProc && !learningProc) {
    insights.push('Friction patterns detected without corresponding learning moments — consider reflection');
  }

  if (learningProc && learningProc.occurrences > 3) {
    insights.push(`Active learning phase detected — ${learningProc.occurrences} discovery moments`);
  }

  // Most active entities
  const allEntities = topEntities(memories);
  if (allEntities.length > 0) {
    insights.push(`Most referenced entity: '${allEntities[0]}' — appears central to current work`);
  }

  return insights;
}

export const PROCESS_DETECT_SCHEMA = {
  name: 'process_detect',
  description: 'Identify recurring conversation and behavior patterns: decision loops, planning sessions, learning moments, and conflict patterns.',
  inputSchema: {
    type: 'object',
    properties: {
      process_type: { type: 'string', enum: ['decision', 'learning', 'conflict', 'planning', 'all'], default: 'all' },
      session_id: { type: 'string' },
      entity_focus: { type: 'string', description: 'Focus pattern detection on a specific entity' },
      min_occurrences: { type: 'number', default: 2, description: 'Minimum occurrences to consider a pattern' },
      time_range: {
        type: 'object',
        properties: {
          start: { type: 'string' },
          end: { type: 'string' },
        },
      },
    },
  },
} as const;
