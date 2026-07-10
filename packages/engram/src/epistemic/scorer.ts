import type { MemoryEntry } from '../types.js';
import { applyEvents, type EpistemicEvent } from './events.js';

export type EpistemicLabel = 'FIRM' | 'CONTESTED' | 'PROVISIONAL';

export interface EpistemicMetadata {
  label: EpistemicLabel;
  confidence: number; // 0.0 - 1.0
  sourceCount: number;
  lastVerified: Date | null;
  contradictionIds: string[];
}

export function scoreEpistemic(
  memory: MemoryEntry,
  allMemories: MemoryEntry[],
  verifiedIds: Set<string>,
  events?: ReadonlyMap<string, EpistemicEvent[]>,
): EpistemicMetadata {
  // Find corroborating memories (same session, similar content keywords, different id)
  const keywords = extractKeywords(memory.content);
  const corroborating = allMemories.filter(m =>
    m.id !== memory.id &&
    m.sessionId === memory.sessionId &&
    overlapsKeywords(extractKeywords(m.content), keywords) >= 2
  );

  // Find contradictions: same keywords but content has negation signals near same nouns
  const contradictions = allMemories.filter(m =>
    m.id !== memory.id &&
    m.sessionId === memory.sessionId &&
    isContradiction(memory.content, m.content, keywords)
  );

  const ageMs = Date.now() - memory.timestamp.getTime();
  const ageDays = ageMs / (1000 * 60 * 60 * 24);
  const freshness = Math.exp(-ageDays / 30); // 30-day half-life decay

  let confidence = 0.5;
  confidence += Math.min(corroborating.length * 0.15, 0.3);
  confidence -= contradictions.length * 0.2;
  confidence *= freshness;
  // Boost if user has verified
  if (verifiedIds.has(memory.id)) confidence = Math.min(1.0, confidence + 0.3);
  confidence = Math.max(0, Math.min(1, confidence));

  let label: EpistemicLabel;
  if (contradictions.length > 0) {
    label = 'CONTESTED';
  } else if (confidence > 0.8 && corroborating.length >= 2) {
    label = 'FIRM';
  } else {
    label = 'PROVISIONAL';
  }

  const base: EpistemicMetadata = {
    label,
    confidence,
    sourceCount: corroborating.length + 1,
    lastVerified: verifiedIds.has(memory.id) ? new Date() : null,
    contradictionIds: contradictions.map(c => c.id),
  };

  const memoryEvents = events?.get(memory.id);
  return memoryEvents && memoryEvents.length > 0 ? applyEvents(base, memoryEvents) : base;
}

function extractKeywords(text: string): Set<string> {
  return new Set(
    text.toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 3)
  );
}

function overlapsKeywords(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const w of a) if (b.has(w)) count++;
  return count;
}

export function isContradiction(a: string, b: string, keywords: Set<string>): boolean {
  const negationWords = ['not', 'never', 'no', 'cannot', "isn't", "wasn't", "doesn't", "don't", "won't", 'neither'];
  const aLower = a.toLowerCase();
  const bLower = b.toLowerCase();
  const sharedKeywords = Array.from(keywords).filter(kw => bLower.includes(kw));
  if (sharedKeywords.length < 2) return false;
  const aNegated = negationWords.some(n => aLower.includes(n));
  const bNegated = negationWords.some(n => bLower.includes(n));
  return aNegated !== bNegated; // one negated, one not
}
