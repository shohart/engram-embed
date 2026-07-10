import type { Engram, MemoryEntry } from '@cartisien/engram';
import { extractEntities } from '../analysis/entities.js';
import { themeNames } from '../analysis/themes.js';
import { scoreEmotion } from '../analysis/emotions.js';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface DetectChangesInput {
  baseline: 'session' | 'day' | 'week' | 'month';
  session_id?: string;
  scope?: 'entities' | 'themes' | 'emotions' | 'all';
  compare_session_id?: string;
}

export async function toolDetectChanges(engram: Engram, input: DetectChangesInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? defaultSession();

  if (!['session', 'day', 'week', 'month'].includes(input.baseline)) {
    return fail('INVALID_INPUT', 'baseline must be session, day, week, or month', sessionId, start);
  }

  const scope = input.scope ?? 'all';
  const now = new Date();

  // Calculate cutoff for the baseline period
  const cutoff = new Date(now);
  switch (input.baseline) {
    case 'day':   cutoff.setDate(cutoff.getDate() - 1); break;
    case 'week':  cutoff.setDate(cutoff.getDate() - 7); break;
    case 'month': cutoff.setMonth(cutoff.getMonth() - 1); break;
    case 'session':
      // Use compare_session_id if provided, else look at most recent 2h vs before
      cutoff.setHours(cutoff.getHours() - 2); break;
  }

  try {
    // Recent memories (after cutoff)
    const recent = await engram.recall(sessionId, undefined, {
      limit: 100,
      after: cutoff,
      tiers: ['working', 'long_term'],
    });

    // Baseline memories (before cutoff)
    const baseline = await engram.recall(sessionId, undefined, {
      limit: 100,
      before: cutoff,
      tiers: ['working', 'long_term'],
    });

    const comparisonPeriod = `${cutoff.toISOString().slice(0, 10)} to ${now.toISOString().slice(0, 10)}`;

    const result: Record<string, unknown> = { comparison_period: comparisonPeriod };

    if (scope === 'entities' || scope === 'all') {
      const recentEntities = collectEntities(recent);
      const baselineEntities = collectEntities(baseline);

      const newEntities = [...recentEntities.entries()]
        .filter(([name]) => !baselineEntities.has(name))
        .map(([name, info]) => ({ name, type: info.type, first_seen: info.firstSeen }));

      const strengthened = [...recentEntities.entries()]
        .filter(([name]) => baselineEntities.has(name))
        .filter(([name]) => {
          const rCount = recentEntities.get(name)!.count;
          const bCount = baselineEntities.get(name)!.count;
          return rCount > bCount;
        })
        .map(([name]) => ({
          entity: name,
          baseline_count: baselineEntities.get(name)!.count,
          recent_count: recentEntities.get(name)!.count,
        }));

      const fading = [...baselineEntities.entries()]
        .filter(([name]) => {
          const rCount = recentEntities.get(name)?.count ?? 0;
          const bCount = baselineEntities.get(name)!.count;
          return rCount < bCount * 0.3; // significantly less frequent
        })
        .map(([name]) => ({ entity: name }));

      result.new_entities = newEntities;
      result.strengthened_entities = strengthened;
      result.fading_entities = fading;
    }

    if (scope === 'themes' || scope === 'all') {
      const recentThemes = collectThemes(recent);
      const baselineThemes = collectThemes(baseline);

      const newThemes = recentThemes.filter(t => !baselineThemes.includes(t));
      const fadingThemes = baselineThemes.filter(t => !recentThemes.includes(t));

      result.new_themes = newThemes;
      result.fading_themes = fadingThemes;
      result.persistent_themes = recentThemes.filter(t => baselineThemes.includes(t));
    }

    if (scope === 'emotions' || scope === 'all') {
      const recentEmotions = collectEmotions(recent);
      const baselineEmotions = collectEmotions(baseline);

      const shifts: Array<{
        window: string;
        previous_tone: string;
        current_tone: string;
      }> = [];

      if (baselineEmotions.dominant !== recentEmotions.dominant) {
        shifts.push({
          window: 'overall',
          previous_tone: baselineEmotions.dominant,
          current_tone: recentEmotions.dominant,
        });
      }

      result.emotional_shifts = shifts;
      result.current_emotional_profile = recentEmotions;
      result.baseline_emotional_profile = baselineEmotions;
    }

    // Anomalies
    const anomalies: Array<{ type: string; description: string; suggestion: string }> = [];

    if (recent.length > baseline.length * 2) {
      anomalies.push({
        type: 'high_activity',
        description: `${recent.length}x more memories than baseline period`,
        suggestion: 'Agent may be in intensive research or planning mode',
      });
    }

    if (recent.length === 0) {
      anomalies.push({
        type: 'no_recent_activity',
        description: `No memories found after ${cutoff.toISOString().slice(0, 10)}`,
        suggestion: `Use 'remember' to start storing memories`,
      });
    }

    result.anomalies = anomalies;
    result.recent_count = recent.length;
    result.baseline_count = baseline.length;

    return ok(result, sessionId, start);

  } catch (err) {
    return fail('DETECT_CHANGES_FAILED', String(err), sessionId, start);
  }
}

interface EntityInfo { type: string; count: number; firstSeen: string }

function collectEntities(memories: MemoryEntry[]): Map<string, EntityInfo> {
  const map = new Map<string, EntityInfo>();
  const sorted = [...memories].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

  for (const m of sorted) {
    const entities = extractEntities(m.content);
    for (const e of entities) {
      const key = e.name.toLowerCase();
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { type: e.type, count: 1, firstSeen: m.timestamp.toISOString() });
      } else {
        map.set(key, { ...existing, count: existing.count + 1 });
      }
    }
  }
  return map;
}

function collectThemes(memories: MemoryEntry[]): string[] {
  const counts: Record<string, number> = {};
  for (const m of memories) {
    for (const theme of themeNames(m.content, 3)) {
      counts[theme] = (counts[theme] ?? 0) + 1;
    }
  }
  return Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5)
    .map(([t]) => t);
}

function collectEmotions(memories: MemoryEntry[]) {
  const counts: Record<string, number> = {};
  for (const m of memories) {
    const tone = scoreEmotion(m.content).tone;
    counts[tone] = (counts[tone] ?? 0) + 1;
  }
  const dominant = Object.entries(counts)
    .sort(([, a], [, b]) => b - a)[0]?.[0] ?? 'neutral';
  return { dominant, distribution: counts };
}

export const DETECT_CHANGES_SCHEMA = {
  name: 'detect_changes',
  description: 'Compare recent memory activity against a baseline period to identify new entities, theme shifts, emotional changes, and anomalies.',
  inputSchema: {
    type: 'object',
    properties: {
      baseline: { type: 'string', enum: ['session', 'day', 'week', 'month'], description: 'Time window to compare against' },
      session_id: { type: 'string' },
      scope: { type: 'string', enum: ['entities', 'themes', 'emotions', 'all'], default: 'all' },
      compare_session_id: { type: 'string', description: 'Compare against a specific session instead' },
    },
    required: ['baseline'],
  },
} as const;
