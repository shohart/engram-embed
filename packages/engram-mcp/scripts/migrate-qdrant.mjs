#!/usr/bin/env node
// Backfill the Qdrant collection from the engram SQLite DB.
// Uses the same env as the MCP server (ENGRAM_DB_PATH, ENGRAM_QDRANT_*), e.g.:
//   set -a; . <(grep '^export' ~/.hermes/plugins/cartisien-engram/start.sh | sed 's/^export //'); set +a
//   ENGRAM_VECTOR_BACKEND=qdrant node packages/engram-mcp/scripts/migrate-qdrant.mjs
// Idempotent: point ids = memory ids, re-running only overwrites.
import { Engram } from '@cartisien/engram';
import { loadConfig } from '../dist/config.js';

const cfg = loadConfig();
if (cfg.vectorBackend !== 'qdrant') {
  console.error('Set ENGRAM_VECTOR_BACKEND=qdrant');
  process.exit(2);
}
const engram = new Engram({
  dbPath: cfg.dbPath,
  embeddingUrl: cfg.embeddingUrl,
  embeddingModel: cfg.embeddingModel,
  embeddingProvider: cfg.embeddingProvider,
  embeddingApiKey: cfg.embeddingApiKey || undefined,
  enableWAL: cfg.enableWAL,
  vectorBackend: 'qdrant',
  qdrantUrl: cfg.qdrantUrl,
  qdrantApiKey: cfg.qdrantApiKey || undefined,
  qdrantCollection: cfg.qdrantCollection,
});
await engram.init();
const t0 = Date.now();
let last = 0;
const r = await engram.migrateToQdrant({
  batchSize: 256,
  onProgress: (done, skipped) => {
    if (done - last >= 10000) {
      last = done;
      console.error(`  ${done} upserted, ${skipped} junk skipped, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  },
});
console.log(`done: ${r.migrated} upserted, ${r.skipped} junk skipped in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${cfg.qdrantUrl} / ${cfg.qdrantCollection}`);
process.exit(0);
