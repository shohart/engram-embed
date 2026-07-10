/**
 * Word-list based emotion scoring (VADER-inspired, no ML required).
 * Returns an emotional tone label with confidence.
 */

export type EmotionalTone =
  | 'excited'
  | 'proud'
  | 'curious'
  | 'frustrated'
  | 'anxious'
  | 'neutral_positive'
  | 'neutral'
  | 'neutral_negative';

export interface EmotionScore {
  tone: EmotionalTone;
  confidence: number;
  valence: number;   // -1 to +1
  arousal: number;   // 0 to 1
}

// Word lists with weights
const EXCITED_WORDS = new Map<string, number>([
  ['excited', 0.9], ['amazing', 0.85], ['awesome', 0.85], ['fantastic', 0.85],
  ['thrilled', 0.9], ['pumped', 0.8], ['love it', 0.8], ['can\'t wait', 0.85],
  ['incredible', 0.85], ['wow', 0.8], ['🔥', 0.9], ['🚀', 0.85], ['launching', 0.6],
  ['shipped', 0.7], ['finally', 0.5], ['working', 0.3],
]);

const PROUD_WORDS = new Map<string, number>([
  ['proud', 0.95], ['achieved', 0.85], ['accomplished', 0.85], ['nailed it', 0.9],
  ['success', 0.8], ['successful', 0.8], ['won', 0.75], ['milestone', 0.7],
  ['completed', 0.65], ['shipped', 0.65], ['released', 0.6], ['launched', 0.65],
  ['working great', 0.8], ['beats', 0.7],
]);

const CURIOUS_WORDS = new Map<string, number>([
  ['interesting', 0.8], ['curious', 0.9], ['wonder', 0.75], ['explore', 0.7],
  ['investigate', 0.75], ['research', 0.65], ['question', 0.6], ['how does', 0.7],
  ['what if', 0.75], ['i wonder', 0.85], ['thinking about', 0.6], ['considering', 0.55],
  ['maybe', 0.4], ['perhaps', 0.4],
]);

const FRUSTRATED_WORDS = new Map<string, number>([
  ['frustrated', 0.95], ['annoying', 0.85], ['broken', 0.8], ['failing', 0.8],
  ['doesn\'t work', 0.9], ['not working', 0.9], ['stuck', 0.75], ['hate', 0.85],
  ['terrible', 0.85], ['awful', 0.85], ['mess', 0.7], ['wrong', 0.65],
  ['bug', 0.55], ['error', 0.55], ['failed', 0.75], ['can\'t', 0.45],
  ['won\'t', 0.4], ['damn', 0.7], ['ugh', 0.8],
]);

const ANXIOUS_WORDS = new Map<string, number>([
  ['anxious', 0.95], ['worried', 0.9], ['nervous', 0.9], ['scared', 0.85],
  ['fear', 0.8], ['uncertain', 0.75], ['unsure', 0.7], ['risk', 0.6],
  ['concern', 0.65], ['deadline', 0.55], ['pressure', 0.65], ['overwhelmed', 0.85],
  ['stress', 0.75], ['stressed', 0.8], ['panic', 0.9], ['losing', 0.6],
]);

const POSITIVE_WORDS = new Map<string, number>([
  ['good', 0.6], ['great', 0.7], ['nice', 0.6], ['happy', 0.75], ['glad', 0.7],
  ['pleased', 0.7], ['well', 0.4], ['helpful', 0.6], ['useful', 0.55],
  ['progress', 0.65], ['better', 0.6], ['improved', 0.65],
]);

const NEGATIVE_WORDS = new Map<string, number>([
  ['bad', 0.65], ['poor', 0.6], ['issue', 0.5], ['problem', 0.6],
  ['difficult', 0.55], ['hard', 0.45], ['slow', 0.5], ['delay', 0.55],
  ['fail', 0.7], ['stop', 0.4], ['block', 0.55],
]);

function scoreWordList(text: string, wordList: Map<string, number>): number {
  let score = 0;
  for (const [word, weight] of wordList) {
    if (text.includes(word)) score += weight;
  }
  return Math.min(score, 3.0); // cap
}

export function scoreEmotion(text: string): EmotionScore {
  const lower = text.toLowerCase();

  const scores = {
    excited: scoreWordList(lower, EXCITED_WORDS),
    proud: scoreWordList(lower, PROUD_WORDS),
    curious: scoreWordList(lower, CURIOUS_WORDS),
    frustrated: scoreWordList(lower, FRUSTRATED_WORDS),
    anxious: scoreWordList(lower, ANXIOUS_WORDS),
    positive: scoreWordList(lower, POSITIVE_WORDS),
    negative: scoreWordList(lower, NEGATIVE_WORDS),
  };

  // Compute valence (-1 to +1)
  const totalPositive = scores.excited + scores.proud + scores.curious + scores.positive;
  const totalNegative = scores.frustrated + scores.anxious + scores.negative;
  const valence = totalPositive > 0 || totalNegative > 0
    ? (totalPositive - totalNegative) / (totalPositive + totalNegative + 0.001)
    : 0;

  // Arousal (0 to 1)
  const arousal = Math.min(1.0, (scores.excited + scores.frustrated + scores.anxious) / 3);

  // Determine dominant tone
  const candidates: Array<[EmotionalTone, number]> = [
    ['excited', scores.excited],
    ['proud', scores.proud],
    ['curious', scores.curious],
    ['frustrated', scores.frustrated],
    ['anxious', scores.anxious],
  ];

  const [bestTone, bestScore] = candidates.reduce(
    (best, curr) => curr[1] > best[1] ? curr : best,
    ['neutral', 0] as [EmotionalTone | 'neutral', number]
  );

  const THRESHOLD = 0.5;

  let tone: EmotionalTone;
  let confidence: number;

  if (bestScore >= THRESHOLD) {
    tone = bestTone as EmotionalTone;
    confidence = Math.min(0.95, bestScore / 3);
  } else if (valence > 0.2) {
    tone = 'neutral_positive';
    confidence = 0.4 + valence * 0.3;
  } else if (valence < -0.2) {
    tone = 'neutral_negative';
    confidence = 0.4 + Math.abs(valence) * 0.3;
  } else {
    tone = 'neutral';
    confidence = 0.5;
  }

  return { tone, confidence, valence, arousal };
}

/**
 * Summarize emotional trajectory across a sequence of memories (oldest → newest)
 */
export function emotionalTrajectory(tones: EmotionalTone[]): string {
  if (tones.length === 0) return 'unknown';
  if (tones.length === 1) return tones[0]!;

  const positiveSet = new Set<EmotionalTone>(['excited', 'proud', 'neutral_positive']);
  const negativeSet = new Set<EmotionalTone>(['frustrated', 'anxious', 'neutral_negative']);

  const scores: number[] = tones.map(t =>
    positiveSet.has(t) ? 1 : negativeSet.has(t) ? -1 : 0
  );

  const first = scores.slice(0, Math.ceil(scores.length / 2));
  const last = scores.slice(Math.floor(scores.length / 2));

  const avgFirst = first.reduce((a, b) => a + b, 0) / first.length;
  const avgLast = last.reduce((a, b) => a + b, 0) / last.length;

  const delta = avgLast - avgFirst;

  if (delta > 0.3) return 'positive_trend';
  if (delta < -0.3) return 'negative_trend';
  if (avgLast > 0.3) return 'consistently_positive';
  if (avgLast < -0.3) return 'consistently_negative';
  return 'mixed';
}
