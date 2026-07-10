/**
 * Importance scoring — pure deterministic heuristic.
 *
 * Returns a [0, 1] score for arbitrary memory content. No LLM, no network,
 * no DB; safe to call inline at write time or after the fact. The v2.0
 * MemoryEntry already exposes an `importance` field; this module supplies
 * the scoring logic that the field has otherwise been missing on origin/main.
 *
 * Lineage note: ports the v0.8 heuristic (commit fe99d71) onto the v2.0
 * monorepo as a public utility. The Engram class continues to use its
 * existing private `calculateImportance`; wiring it to delegate here is a
 * separate decision.
 */

export type ImportanceClass = 'low' | 'medium' | 'high';

export interface ScoreImportanceOptions {
  /** Base score before signal adjustments. Clamped at the end to [0, 1]. Default: 0.5 */
  base?: number;
  /** Extra high-signal substrings to add to the defaults. */
  additionalHighSignals?: readonly string[];
  /** Extra low-signal substrings to add to the defaults. */
  additionalLowSignals?: readonly string[];
}

export interface ClassifyOptions {
  /** Strict upper bound for 'low'. Default: 0.3 */
  lowMax?: number;
  /** Strict upper bound for 'medium'. Default: 0.7 */
  mediumMax?: number;
}

/** Phrases that mark content as preferences, decisions, goals, or constraints. */
export const DEFAULT_HIGH_SIGNALS: readonly string[] = [
  'prefer', 'always', 'never', 'important', 'remember', 'critical',
  'must', 'need to', 'goal', 'decision', 'decided', 'agreed', 'confirmed',
  'password', 'api key', 'token', 'secret', 'deadline', 'due',
];

/** Phrases that mark content as small talk or transient pleasantries. */
export const DEFAULT_LOW_SIGNALS: readonly string[] = [
  'thanks', 'thank you', 'ok', 'okay', 'sure', 'got it', 'sounds good',
  'hello', 'hi', 'hey', 'bye', 'goodbye', 'lol', 'haha',
];

/** Default consolidation-protection threshold; matches v0.8. */
export const DEFAULT_PROTECT_THRESHOLD = 0.8;

const SIGNAL_WEIGHT = 0.08;
const DATE_BOOST = 0.07;
const NUMBER_BOOST = 0.05;
const LONG_BOOST = 0.05;
const SHORT_PENALTY = 0.05;
const LONG_LENGTH = 200;
const SHORT_LENGTH = 30;

const DATE_PATTERN = /\b\d{4}-\d{2}-\d{2}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i;
const NUMBER_PATTERN = /\$[\d,]+|\d+%|\b\d{4,}\b/;

/**
 * Score the importance of a memory content string in [0, 1].
 *
 * Deterministic and synchronous. Substring matching is case-insensitive
 * via lowercased comparison; signals therefore match any inflection that
 * contains them (e.g. "preferences" matches "prefer").
 */
export function scoreImportance(
  content: string,
  options: ScoreImportanceOptions = {},
): number {
  const text = content.toLowerCase();
  const base = options.base ?? 0.5;
  let score = base;

  const highSignals = options.additionalHighSignals
    ? [...DEFAULT_HIGH_SIGNALS, ...options.additionalHighSignals]
    : DEFAULT_HIGH_SIGNALS;
  const lowSignals = options.additionalLowSignals
    ? [...DEFAULT_LOW_SIGNALS, ...options.additionalLowSignals]
    : DEFAULT_LOW_SIGNALS;

  const highMatches = highSignals.filter((s) => text.includes(s)).length;
  const lowMatches = lowSignals.filter((s) => text.includes(s)).length;
  score += highMatches * SIGNAL_WEIGHT;
  score -= lowMatches * SIGNAL_WEIGHT;

  if (DATE_PATTERN.test(content)) score += DATE_BOOST;
  if (NUMBER_PATTERN.test(content)) score += NUMBER_BOOST;

  if (content.length > LONG_LENGTH) score += LONG_BOOST;
  if (content.length < SHORT_LENGTH) score -= SHORT_PENALTY;

  // Round to 2 decimals before clamping (matches v0.8 ordering).
  const rounded = Math.round(score * 100) / 100;
  return Math.min(1.0, Math.max(0.0, rounded));
}

/**
 * Bucket a score into a coarse class. Boundaries are exclusive on the upper
 * side; the default ranges are [0, 0.3] = low, (0.3, 0.7] = medium,
 * (0.7, 1] = high.
 */
export function classifyImportance(
  score: number,
  options: ClassifyOptions = {},
): ImportanceClass {
  const lowMax = options.lowMax ?? 0.3;
  const mediumMax = options.mediumMax ?? 0.7;
  if (score <= lowMax) return 'low';
  if (score <= mediumMax) return 'medium';
  return 'high';
}

/**
 * Whether a memory should be protected from consolidation based on its
 * importance. Accepts either a raw score or any object with a numeric
 * `importance` field (e.g. a `MemoryEntry`).
 */
export function shouldProtectFromConsolidation(
  scoreOrEntry: number | { importance?: number | undefined },
  threshold: number = DEFAULT_PROTECT_THRESHOLD,
): boolean {
  const score =
    typeof scoreOrEntry === 'number'
      ? scoreOrEntry
      : (scoreOrEntry.importance ?? 0);
  return score >= threshold;
}
