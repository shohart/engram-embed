import type { Engram } from '@cartisien/engram';
import { ok, fail } from '../response.js';
import { defaultSession } from '../client.js';

export interface ForgetInput {
  session_id?: string;
  before?: string;
  memory_id?: string;
  include_long_term?: boolean;
  confirm?: boolean;
}

export async function toolForget(engram: Engram, input: ForgetInput) {
  const start = Date.now();
  const sessionId = input.session_id ?? defaultSession();

  if (!input.confirm) {
    return fail(
      'CONFIRMATION_REQUIRED',
      'Pass confirm: true to delete memories. This is irreversible.',
      sessionId,
      start,
      ['Use dry_run with other tools first to see what would be affected']
    );
  }

  try {
    const deleted = await engram.forget(sessionId, {
      before: input.before ? new Date(input.before) : undefined,
      id: input.memory_id,
      includeLongTerm: input.include_long_term,
    });

    return ok({ deleted, session_id: sessionId }, sessionId, start, [
      deleted > 0 ? `Use 'stats' to verify remaining memory count` : 'No memories matched the criteria',
    ]);

  } catch (err) {
    return fail('FORGET_FAILED', String(err), sessionId, start);
  }
}

export const FORGET_SCHEMA = {
  name: 'forget',
  description: 'Delete memories matching criteria. Requires confirm: true. This is irreversible.',
  inputSchema: {
    type: 'object',
    properties: {
      session_id: { type: 'string' },
      before: { type: 'string', description: 'Delete memories before this ISO8601 date' },
      memory_id: { type: 'string', description: 'Delete a specific memory by ID' },
      include_long_term: { type: 'boolean', description: 'Also delete long_term memories (default: working only)' },
      confirm: { type: 'boolean', description: 'Must be true to execute deletion' },
    },
    required: ['confirm'],
  },
} as const;
