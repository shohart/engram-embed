export { scoreEpistemic } from './scorer.js';
export type { EpistemicLabel, EpistemicMetadata } from './scorer.js';
export {
  applyEvents,
  groupEventsByMemoryId,
  DEFAULT_REINFORCE_BOOST,
  INVALIDATE_CONFIDENCE_MULTIPLIER,
} from './events.js';
export type {
  EpistemicEvent,
  EpistemicEventType,
  EpistemicEventSource,
} from './events.js';
export {
  createEpistemicEventsTable,
  appendEpistemicEvent,
  listEpistemicEventsByMemory,
  listEpistemicEventsByMemoryIds,
  listAllEpistemicEvents,
} from './store.js';
export type { AppendEpistemicEventInput } from './store.js';
