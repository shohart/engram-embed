import type { Engram } from '@cartisien/engram';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface ConsolidateInput {
  trigger?: 'manual' | 'scheduled' | 'threshold';
  session_id?: string;
  keep?: number;
  aggressiveness?: 'conservative' | 'normal' | 'aggressive';
  dry_run?: boolean;
}

const KEEP_BY_AGGRESSIVENESS = {
  conservative: 50,
  normal: 20,
  aggressive: 10,
};

export async function toolConsolidate(engram: Engram, input: ConsolidateInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? defaultSession();

  const aggressiveness = input.aggressiveness ?? 'normal';
  const keep = input.keep ?? KEEP_BY_AGGRESSIVENESS[aggressiveness];
  const dryRun = input.dry_run ?? false;

  try {
    const result = await engram.consolidate(sessionId, { keep, dryRun });

    const suggestions: string[] = [];
    if (result.archived > 0) {
      suggestions.push(`${result.archived} memories archived — use tier_filter: ['archived'] to access them`);
    }
    if (result.summarized === 0) {
      suggestions.push(`Nothing to consolidate — session has fewer than ${keep} working memories`);
    }

    return ok({
      dry_run: dryRun,
      trigger: input.trigger ?? 'manual',
      processed: result.summarized,
      keep_threshold: keep,
      actions: {
        promoted_to_long_term: result.created,
        archived: result.archived,
        summarized: result.summarized,
      },
    }, sessionId, start, suggestions);

  } catch (err) {
    return fail('CONSOLIDATE_FAILED', String(err), sessionId, start);
  }
}

export const CONSOLIDATE_SCHEMA = {
  name: 'consolidate',
  description: 'Consolidate working memories into long-term storage. Archives old memories beyond the keep threshold.',
  inputSchema: {
    type: 'object',
    properties: {
      trigger: { type: 'string', enum: ['manual', 'scheduled', 'threshold'], default: 'manual' },
      session_id: { type: 'string' },
      keep: { type: 'number', description: 'Number of working memories to keep (overrides aggressiveness)' },
      aggressiveness: { type: 'string', enum: ['conservative', 'normal', 'aggressive'], default: 'normal', description: 'conservative=keep 50, normal=keep 20, aggressive=keep 10' },
      dry_run: { type: 'boolean', default: false, description: 'Preview consolidation without making changes' },
    },
  },
} as const;
