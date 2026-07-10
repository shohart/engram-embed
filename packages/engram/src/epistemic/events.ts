/**
 * Epistemic events — append-only signals about a memory's trust state.
 *
 * Events are projected into EpistemicMetadata via applyEvents(); they never
 * mutate the underlying MemoryEntry rows. Multiple events fold deterministically
 * by createdAt ascending.
 */

import type { EpistemicMetadata } from './scorer.js';

export type EpistemicEventType = 'reinforce' | 'invalidate' | 'contradict' | 'verify';

export type EpistemicEventSource = 'user' | 'system';

export interface EpistemicEvent {
  id: string;
  memoryId: string;
  type: EpistemicEventType;
  /** Optional numeric payload (e.g. boost amount on `reinforce`). */
  value?: number;
  /** Counterpart memory id (e.g. the contradicting memory on `contradict`). */
  relatedMemoryId?: string;
  source: EpistemicEventSource;
  createdAt: Date;
}

/** Default reinforce boost applied when an event omits an explicit value. */
export const DEFAULT_REINFORCE_BOOST = 0.15;

/** Confidence multiplier applied per `invalidate` event (1.0 → 0.2). */
export const INVALIDATE_CONFIDENCE_MULTIPLIER = 0.2;

/**
 * Group a flat list of events by memoryId for efficient lookup during
 * batch projection (one allocation per session, not per memory).
 */
export function groupEventsByMemoryId(
  events: readonly EpistemicEvent[],
): Map<string, EpistemicEvent[]> {
  const out = new Map<string, EpistemicEvent[]>();
  for (const event of events) {
    const bucket = out.get(event.memoryId);
    if (bucket) bucket.push(event);
    else out.set(event.memoryId, [event]);
  }
  return out;
}

/**
 * Project an event log onto a base EpistemicMetadata. Pure: never mutates
 * the input metadata or events. Returns a new metadata object reflecting
 * the cumulative effect of all events for a single memory.
 *
 * Semantics:
 *  - reinforce: confidence += (value ?? DEFAULT_REINFORCE_BOOST), bounded 1.0
 *  - invalidate: confidence *= INVALIDATE_CONFIDENCE_MULTIPLIER; label = 'PROVISIONAL'
 *  - contradict: append relatedMemoryId to contradictionIds (deduped); label = 'CONTESTED'
 *  - verify: update lastVerified to event.createdAt (no confidence change —
 *    the +0.3 bump is owned by the existing verifiedIds path in scoreEpistemic)
 *
 * Events are sorted by createdAt ascending before folding so order at the
 * call site does not affect the result.
 */
export function applyEvents(
  base: EpistemicMetadata,
  events: readonly EpistemicEvent[],
): EpistemicMetadata {
  if (events.length === 0) return base;

  let confidence = base.confidence;
  let label = base.label;
  let lastVerified = base.lastVerified;
  let contradictionIds = base.contradictionIds;
  let contradictionsDirty = false;

  const sorted = [...events].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );

  for (const event of sorted) {
    switch (event.type) {
      case 'reinforce': {
        const boost = event.value ?? DEFAULT_REINFORCE_BOOST;
        confidence = Math.min(1.0, confidence + boost);
        break;
      }
      case 'invalidate': {
        confidence = Math.max(0.0, confidence * INVALIDATE_CONFIDENCE_MULTIPLIER);
        label = 'PROVISIONAL';
        break;
      }
      case 'contradict': {
        if (event.relatedMemoryId) {
          if (!contradictionsDirty) {
            contradictionIds = [...contradictionIds];
            contradictionsDirty = true;
          }
          if (!contradictionIds.includes(event.relatedMemoryId)) {
            contradictionIds.push(event.relatedMemoryId);
          }
        }
        label = 'CONTESTED';
        break;
      }
      case 'verify': {
        lastVerified = event.createdAt;
        break;
      }
    }
  }

  return {
    label,
    confidence,
    sourceCount: base.sourceCount,
    lastVerified,
    contradictionIds,
  };
}
