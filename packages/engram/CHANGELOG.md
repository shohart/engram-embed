# Changelog

All notable changes to `@cartisien/engram` are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.1.0] — 2026-05-07

### Added

- `fingerprint(value)` — deterministic structural sha-256 hash over typed values (`string | number | boolean | bigint | null | undefined | array | plain object`). Type-tagged so `1 ≠ "1" ≠ true`; key-order invariant; circular-reference safe.
- `reflect(engine, sessionId, query, options?)` — evidence-assembly orchestration over `recall()`. Fuses multiple retrieval strategies (`hybrid`, `recency`) with Reciprocal Rank Fusion; returns `ReflectResult { query, evidence, strategiesUsed }` with per-strategy rank provenance. Does **not** synthesize answers — composition with an LLM is a caller concern.
- `scoreImportance(content, options?)` — pure deterministic heuristic returning `[0, 1]` based on preference/decision/goal language, small-talk pleasantries, date and numeric specificity, and content length.
- `classifyImportance(score, options?)` — buckets a score into `'low' | 'medium' | 'high'` with optional custom thresholds.
- `shouldProtectFromConsolidation(scoreOrEntry, threshold?)` — predicate over a raw score or any object with an `importance` field.
- Constants: `DEFAULT_HIGH_SIGNALS`, `DEFAULT_LOW_SIGNALS`, `DEFAULT_PROTECT_THRESHOLD`, `DEFAULT_REINFORCE_BOOST`, `INVALIDATE_CONFIDENCE_MULTIPLIER`.
- Epistemic event projection (under `epistemic/`):
  - Types: `EpistemicEvent`, `EpistemicEventType`, `EpistemicEventSource`, `AppendEpistemicEventInput`.
  - `applyEvents(base, events)` — pure projection of an event log onto `EpistemicMetadata`.
  - `groupEventsByMemoryId(events)` — helper.
  - SQLite helpers: `createEpistemicEventsTable`, `appendEpistemicEvent`, `listEpistemicEventsByMemory`, `listEpistemicEventsByMemoryIds`, `listAllEpistemicEvents`.
- `Engram.reinforce(memoryId, boost?)` — append a `reinforce` event for a memory.
- `Engram.invalidate(memoryId)` — append an `invalidate` event for a memory.
- `Engram.epistemicHistory(memoryId)` — chronological event log for a memory.
- New SQLite table `epistemic_events` (additive; `CREATE TABLE IF NOT EXISTS` — safe on existing 2.0 databases).

### Changed

- `scoreEpistemic()` gains an optional 4th `events?: ReadonlyMap<string, EpistemicEvent[]>` parameter. Backward compatible; existing 3-arg callers are unaffected.
- `recallWithEpistemic()` and the single-memory epistemic recall path now load events scoped to the recalled memory IDs (via `listEpistemicEventsByMemoryIds`) instead of scanning the full event table.

### Security (workspace-level, no effect on the published `@cartisien/engram` surface)

- Pinned transitive `tar` to `^7.5.7` via root `pnpm.overrides` to resolve sqlite-derived high-severity advisories on the development tree. The override applies only to this monorepo's installs; npm consumers of `@cartisien/engram@2.1.0` continue to resolve their own `tar` transitively via `sqlite3`.
- Bumped `drizzle-orm` in `services/engram-api` to `^0.45.2` (CVE-2026-39356). Affects the engram-api service only; not the `@cartisien/engram` package.

### Notes

- No removals. No breaking API changes.
- The new `epistemic_events` table is additive. Existing 2.0 databases continue to work; the table is created on first init via `CREATE TABLE IF NOT EXISTS`.
- `reflect()` is evidence assembly — it does not call an LLM or synthesize natural-language answers. Caller composes synthesis on top.
- `scoreImportance()` is a pure utility. The `Engram` class still uses its private `calculateImportance` for write-time scoring; wiring it to delegate to the public scorer is a deliberate next decision (separate PR).
- The compiler/validator pipeline (extractor + 7 validators + claim schemas) remains intentionally **out of the SDK runtime** — it has been deferred to the MemoryBench harness at `Cartisien/engram-memorybench`. See `docs/dev-state.md` in this repo.

## [2.0.0] — 2026-04-19

Initial public monorepo release. See `docs/dev-state.md` for context on the migration from the pre-monorepo lineage.
