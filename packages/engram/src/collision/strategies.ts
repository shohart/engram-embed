import type { MemoryEntry } from '../types.js';
import type { Insight, InsightType } from './types.js';
import { isContradiction } from '../epistemic/scorer.js';

type InsightDraft = Omit<Insight, 'id' | 'sessionId' | 'createdAt'>;

function excerpt(text: string, maxLen = 80): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 1) + '…';
}

function extractKeywords(text: string): Set<string> {
  return new Set(
    text.toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 3)
  );
}

function overlapCount(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const w of a) if (b.has(w)) count++;
  return count;
}

export function semanticBridge(memories: MemoryEntry[]): InsightDraft[] {
  const results: InsightDraft[] = [];

  for (let i = 0; i < memories.length; i++) {
    for (let j = i + 1; j < memories.length; j++) {
      const a = memories[i]!;
      const b = memories[j]!;

      // Skip same tier pairs
      if (a.tier === b.tier) continue;

      const kwA = extractKeywords(a.content);
      const kwB = extractKeywords(b.content);
      const shared = overlapCount(kwA, kwB);

      // Moderate overlap: 2-4 shared keywords
      if (shared < 2 || shared > 4) continue;

      // Find first shared keyword for the insight label
      const sharedKw = Array.from(kwA).find(w => kwB.has(w)) ?? '';

      results.push({
        type: 'semantic_bridge' as InsightType,
        content: `Bridge: "${excerpt(a.content)}" connects to "${excerpt(b.content)}" via shared concept "${sharedKw}"`,
        memoryIds: [a.id, b.id],
        strategy: 'semantic_bridge',
        noveltyScore: 0.5,
        userRating: null,
      });
    }
  }

  return results;
}

export function dormantRevival(memories: MemoryEntry[]): InsightDraft[] {
  const results: InsightDraft[] = [];
  const now = Date.now();
  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
  const threeDaysMs = 3 * 24 * 60 * 60 * 1000;

  const dormant = memories.filter(m => {
    const age = now - m.timestamp.getTime();
    return age > fourteenDaysMs && (m.importance ?? 0.5) > 0.6;
  });

  const recent = memories.filter(m => {
    const age = now - m.timestamp.getTime();
    return age <= threeDaysMs;
  });

  for (const old of dormant) {
    for (const rec of recent) {
      results.push({
        type: 'dormant_revival' as InsightType,
        content: `Dormant: Earlier memory "${excerpt(old.content)}" may be relevant to recent "${excerpt(rec.content)}"`,
        memoryIds: [old.id, rec.id],
        strategy: 'dormant_revival',
        noveltyScore: 0.5,
        userRating: null,
      });
    }
  }

  return results;
}

export function contradictionDetection(memories: MemoryEntry[]): InsightDraft[] {
  const results: InsightDraft[] = [];

  for (let i = 0; i < memories.length; i++) {
    for (let j = i + 1; j < memories.length; j++) {
      const a = memories[i]!;
      const b = memories[j]!;
      const kwA = extractKeywords(a.content);

      if (isContradiction(a.content, b.content, kwA)) {
        results.push({
          type: 'contradiction_detection' as InsightType,
          content: `Conflict: "${excerpt(a.content)}" contradicts "${excerpt(b.content)}"`,
          memoryIds: [a.id, b.id],
          strategy: 'contradiction_detection',
          noveltyScore: 0.5,
          userRating: null,
        });
      }
    }
  }

  return results;
}
