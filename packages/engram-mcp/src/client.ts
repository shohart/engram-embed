import { Engram } from '@cartisien/engram';
import { mkdir } from 'fs/promises';
import { dirname } from 'path';
import { loadConfig } from './config.js';

let instance: Engram | null = null;

export async function getEngram(): Promise<Engram> {
  if (instance) return instance;

  const config = loadConfig();

  // Ensure DB directory exists
  if (config.dbPath !== ':memory:') {
    await mkdir(dirname(config.dbPath), { recursive: true });
  }

  instance = new Engram({
    dbPath: config.dbPath,
    embeddingUrl: config.embeddingUrl,
    embeddingModel: config.embeddingModel,
    maxContextLength: config.maxContextLength,
    dedupThreshold: config.dedupThreshold,
    enableWAL: config.enableWAL,
    // T-P3-06 — honor the config (which honors ENGRAM_GRAPH_MEMORY env, default false).
    // Previous code forced `true` regardless of env, so graph extraction ran in every
    // MCP session and wrote inferred entities into graph_edges.
    graphMemory: config.graphMemory,
    embeddingProvider: config.embeddingProvider as 'ollama' | 'openai',
    embeddingApiKey: config.embeddingApiKey || undefined,
    enableFTS5: true,
    rerankerUrl: config.rerankerUrl || undefined,
    rerankerTopK: config.rerankerTopK,
    rerankerMaxChars: config.rerankerMaxChars,
    vectorBackend: config.vectorBackend,
    qdrantUrl: config.qdrantUrl,
    qdrantApiKey: config.qdrantApiKey || undefined,
    qdrantCollection: config.qdrantCollection,
    semanticSearch: config.semanticSearch,
  });

  await instance.init();
  return instance;
}

export function defaultSession(): string {
  return loadConfig().sessionId;
}
