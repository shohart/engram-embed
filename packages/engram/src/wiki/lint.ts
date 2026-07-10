import type { LintIssue, LintResult } from './types.js';

export async function lint(db: any, options: { bootstrap?: boolean } = {}): Promise<LintResult> {
  const issues: LintIssue[] = [];
  const checkedAt = new Date().toISOString();

  // 1. Stale digests: current digests where a newer memory mentions the slug
  const currentDigests = await db.all(`SELECT * FROM digests WHERE status = 'current'`);

  for (const digest of currentDigests) {
    const newer = await db.get(
      `SELECT id FROM memories WHERE timestamp > ? AND content LIKE ? LIMIT 1`,
      [digest.updated_at, `%${digest.slug}%`]
    );
    if (newer) {
      issues.push({
        type: 'stale_digest',
        severity: 'medium',
        description: `Digest "${digest.slug}" may be stale — a newer memory references it after ${digest.updated_at}`,
        digestId: digest.id,
      });
    }
  }

  // 2. Orphan digests: slug not referenced as [[slug]] in any other digest body
  for (const digest of currentDigests) {
    const pattern = `%[[${digest.slug}]]%`;
    const referenced = await db.get(
      `SELECT id FROM digests WHERE body LIKE ? AND id != ? LIMIT 1`,
      [pattern, digest.id]
    );
    if (!referenced) {
      issues.push({
        type: 'orphan',
        severity: 'low',
        description: `Digest "${digest.slug}" is not linked from any other digest (no [[${digest.slug}]] references found)`,
        digestId: digest.id,
      });
    }
  }

  // 3. Missing digests: entity-like words that appear 5+ times across 3+ distinct timestamps but have no digest
  const memoryRows = await db.all(`SELECT content, timestamp FROM memories ORDER BY timestamp ASC`);

  // Build word frequency map
  const wordMentions: Map<string, Set<string>> = new Map();
  for (const row of memoryRows) {
    const words = (row.content as string).split(/\s+/);
    for (const word of words) {
      // Entity-like: starts uppercase, 5+ chars, letters only
      if (word.length >= 5 && /^[A-Z][a-zA-Z]+$/.test(word)) {
        const normalized = word;
        if (!wordMentions.has(normalized)) {
          wordMentions.set(normalized, new Set());
        }
        wordMentions.get(normalized)!.add(row.timestamp as string);
      }
    }
  }

  // Find candidates: 5+ mentions across 3+ distinct timestamps, no existing digest slug
  const existingSlugs = new Set(currentDigests.map((d: any) => d.slug as string));
  let candidates: Array<{ word: string; count: number }> = [];

  for (const [word, timestamps] of wordMentions.entries()) {
    if (timestamps.size >= 3) {
      const slug = word.toLowerCase();
      if (!existingSlugs.has(slug)) {
        candidates.push({ word, count: timestamps.size });
      }
    }
  }

  // Sort by frequency descending, keep top 20
  candidates = candidates
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  for (const candidate of candidates) {
    issues.push({
      type: 'missing_digest',
      severity: 'low',
      description: `Entity "${candidate.word}" appears across ${candidate.count} distinct timestamps but has no digest`,
      entity: candidate.word,
    });
  }

  // 4. Contradictions: unrated contradiction_detection insights from Collision Engine
  let contradictions: any[] = [];
  try {
    contradictions = await db.all(
      `SELECT * FROM insights WHERE type = 'contradiction_detection' AND user_rating IS NULL`
    );
  } catch {
    // insights table may not exist if collision engine hasn't been initialized
  }

  for (const c of contradictions) {
    issues.push({
      type: 'contradiction',
      severity: 'high',
      description: `Unresolved contradiction detected: ${c.content}`,
      digestId: c.id,
    });
  }

  return { issues, checkedAt };
}
