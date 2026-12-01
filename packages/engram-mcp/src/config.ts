import { homedir } from 'os';
import { join } from 'path';

export interface McpConfig {
  dbPath: string;
  sessionId: string;
  embeddingUrl: string;
  embeddingModel: string;
  embeddingProvider: string;
  maxContextLength: number;
  dedupThreshold: number;
  enableWAL: boolean;
  graphMemory: boolean;
  semanticSearch: boolean;
  embeddingApiKey: string;
  rerankerUrl: string;
  rerankerTopK: number;
  rerankerMaxChars: number;
  vectorBackend: 'sqlite' | 'qdrant';
  qdrantUrl: string;
  qdrantApiKey: string;
  qdrantCollection: string;
}

function env(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

/** Parse a boolean-ish env var. Returns the default unless the value is "true". */
function envBool(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (raw === undefined) return fallback;
  const v = raw.trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
}

export function loadConfig(): McpConfig {
  return {
    dbPath: env('ENGRAM_DB_PATH', join(homedir(), '.engram', 'memory.db')),
    sessionId: env('ENGRAM_SESSION_ID', 'default'),
    embeddingUrl: env('ENGRAM_EMBEDDING_URL', 'http://localhost:11434'),
    embeddingModel: env('ENGRAM_EMBEDDING_MODEL', 'nomic-embed-text'),
    embeddingProvider: env('ENGRAM_EMBEDDING_PROVIDER', 'openai'),
    maxContextLength: parseInt(env('ENGRAM_MAX_CONTEXT', '4000'), 10),
    dedupThreshold: parseFloat(env('ENGRAM_DEDUP_THRESHOLD', '0.95')),
    enableWAL: envBool('ENGRAM_ENABLE_WAL', true),
    semanticSearch: envBool('ENGRAM_SEMANTIC_SEARCH', true),
    // T-P3-06 — graph memory is OFF by default. The regex-based extractor
    // writes inferred entities (which may include PII pulled from chat
    // content) into the graph_edges table. Privacy-by-default requires
    // explicit opt-in. Enable via ENGRAM_GRAPH_MEMORY=true.
    graphMemory: envBool('ENGRAM_GRAPH_MEMORY', false),
    embeddingApiKey: env('ENGRAM_EMBEDDING_API_KEY', ''),
    rerankerUrl: env('ENGRAM_RERANKER_URL', ''),
    rerankerTopK: parseInt(env('ENGRAM_RERANKER_TOPK', '30'), 10),
    rerankerMaxChars: parseInt(env('ENGRAM_RERANKER_MAX_CHARS', '800'), 10),
    // Vector backend: 'sqlite' (O(N) scan, default) or 'qdrant' (ANN index).
    vectorBackend: env('ENGRAM_VECTOR_BACKEND', 'sqlite') === 'qdrant' ? 'qdrant' : 'sqlite',
    qdrantUrl: env('ENGRAM_QDRANT_URL', 'http://localhost:6333'),
    qdrantApiKey: env('ENGRAM_QDRANT_API_KEY', ''),
    qdrantCollection: env('ENGRAM_QDRANT_COLLECTION', 'engram_memories'),
  };
}
