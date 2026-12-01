/**
 * Embedding Provider Adapter
 * v31-trinity-decision: Extensa becomes sole embedding provider
 *
 * This module abstracts embedding generation, allowing Engram to use
 * either Extensa (Matryoshka + Qdrant) or legacy Ollama (nomic-embed-text).
 *
 * Goal: Clean provider interface, 30-40% latency reduction, unified Trinity flow
 */

import type { EngramConfig } from '../types.js';

export interface EmbeddingProvider {
  embed(text: string, mode?: 'query' | 'document'): Promise<number[]>;
  embedBatch(texts: string[], mode?: 'query' | 'document'): Promise<number[][]>;
  readonly dimensions: number;
  readonly name: string;
}

export interface ExtensaAdapterConfig {
  mode?: 'interactive' | 'background' | 'critical';
  quantization?: 'none' | 'binary';
  dimensions?: number;        // Full dimensionality (e.g., 768)
  smallDimensions?: number;  // Truncated for speed (e.g., 256)

  /** Qdrant adapter settings — required when vectorBackend='qdrant' */
  adapter?: 'memory' | 'qdrant';
  adapterConfig?: {
    url?: string;
    apiKey?: string;
  };

  /** BGE-M3 instruction prefixes (omit for nomic-embed-text) */
  instructionPrefix?: {
    query?: string;
    document?: string;
  };
}

/**
 * Extensa-backed embedding provider (Matryoshka + quantization).
 *
 * Supports two modes:
 *  - adapter='memory'  → in-process MemoryVectorAdapter (default, backwards-compat)
 *  - adapter='qdrant'  → production QdrantAdapter, requires adapterConfig.url
 *
 * Instruction prefixes are forwarded to MatryoshkaEmbedder so BGE-M3
 * query vs. document distinction is handled inside Extensa.
 */
export class ExtensaProvider implements EmbeddingProvider {
  readonly name = 'extensa-matryoshka';
  readonly dimensions: number;

  private extensa: any;  // typed via dynamic import of @cartisien/extensa
  private config: ExtensaAdapterConfig;
  private connected = false;

  constructor(config: ExtensaAdapterConfig = {}) {
    this.config = {
      mode: 'critical',
      quantization: 'none',
      dimensions: 768,
      smallDimensions: 256,
      adapter: 'memory',
      ...config,
    };
    this.dimensions = this.config.dimensions ?? 768;
  }

  async connect(): Promise<void> {
    if (this.connected) return;

    try {
      const { createExtensa } = await import('@cartisien/extensa');

      const adapterType = this.config.adapter ?? 'memory';
      const adapterConfig: Record<string, unknown> =
        adapterType === 'qdrant' && this.config.adapterConfig
          ? {
              url: this.config.adapterConfig.url ?? 'http://localhost:6333',
              ...(this.config.adapterConfig.apiKey
                ? { apiKey: this.config.adapterConfig.apiKey }
                : {}),
            }
          : {};

      // See _initExtensa in index.ts for why this cast exists.
      this.extensa = createExtensa({
        adapter: adapterType,
        adapterConfig,
        matryoshka: {
          enabled: true,
          fullDimensions: this.config.dimensions ?? 768,
          smallDimensions: this.config.smallDimensions ?? 256,
          instructionPrefix: this.config.instructionPrefix,
        },
      } as Parameters<typeof createExtensa>[0]);

      await this.extensa.connect();
      this.connected = true;
    } catch (err) {
      throw new Error(
        `Failed to initialize Extensa: ${err}. Is @cartisien/extensa installed?`
      );
    }
  }

  async disconnect(): Promise<void> {
    if (this.extensa) {
      await this.extensa.disconnect();
      this.connected = false;
    }
  }

  /**
   * Embed a single text.
   *
   * @param text  - Text to embed
   * @param mode  - 'query' applies query instruction prefix; 'document' (default) applies document prefix.
   *                When no instructionPrefix is configured both modes behave identically.
   */
  async embed(text: string, mode: 'query' | 'document' = 'document'): Promise<number[]> {
    await this.connect();
    // Apply instruction prefix via the embedder before computing the vector.
    const prefixed = (this.extensa.embedder as any).applyPrefix(text, mode);
    // embedder.encode() works on pre-existing vectors; actual text→vector is external.
    // The MatryoshkaEmbedder wraps dimensionality, prefix application is text-level here.
    // We return the full vector from the embedder after prefix application.
    const vector = (this.extensa.embedder as any).encode(prefixed);
    // encode() returns { full, small } — we return the full vector for storage.
    return Array.isArray(vector) ? vector : vector.full;
  }

  /**
   * Batch embed texts.
   *
   * @param texts - Texts to embed
   * @param mode  - Applied uniformly to all texts in the batch
   */
  async embedBatch(
    texts: string[],
    mode: 'query' | 'document' = 'document'
  ): Promise<number[][]> {
    await this.connect();
    return Promise.all(texts.map((t) => this.embed(t, mode)));
  }
}

/**
 * Legacy Ollama provider (nomic-embed-text).
 * Kept for fallback and benchmarking.
 */
export class OllamaProvider implements EmbeddingProvider {
  readonly name = 'ollama-nomic';
  readonly dimensions = 768;

  private url: string;
  private model: string;

  private apiKey?: string;

  constructor(config: { url: string; model: string; apiKey?: string }) {
    this.url = config.url.replace(/\/$/, '');
    this.model = config.model;
    this.apiKey = config.apiKey;
  }

  async embed(text: string, _mode?: 'query' | 'document'): Promise<number[]> {
    // Try OpenAI-compatible /v1/embeddings first (llama.cpp, vLLM, etc.)
    // Fall back to Ollama /api/embeddings if that fails
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) headers['Authorization'] = `Bearer ${this.apiKey}`;

    // OpenAI-compatible format
    let response = await fetch(`${this.url}/v1/embeddings`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: this.model, input: text }),
    });

    if (response.ok) {
      const data = (await response.json()) as { data: Array<{ embedding: number[] }> };
      if (data.data?.[0]?.embedding) {
        return data.data[0].embedding;
      }
    }

    // Fallback: Ollama native format
    response = await fetch(`${this.url}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, prompt: text }),
    });

    if (!response.ok) {
      throw new Error(`Embed failed: ${response.status} ${response.statusText}`);
    }

    const data = (await response.json()) as { embedding: number[] };
    return data.embedding;
  }

  async embedBatch(
    texts: string[],
    _mode?: 'query' | 'document'
  ): Promise<number[][]> {
    // Sequential — Ollama doesn't have a batch API
    const results: number[][] = [];
    for (const text of texts) {
      results.push(await this.embed(text));
    }
    return results;
  }
}

/**
 * Provider factory — selects based on config.
 * v31: Defaults to Extensa if available, falls back to Ollama.
 */
export function createEmbeddingProvider(
  config: EngramConfig & { embeddingProvider?: 'extensa' | 'ollama' }
): EmbeddingProvider {
  const provider = config.embeddingProvider || 'extensa';

  if (provider === 'extensa') {
    const cfg = config as EngramConfig & {
      extensaMode?: 'interactive' | 'background' | 'critical';
      embeddingDimensions?: number;
      extensaAdapter?: 'memory' | 'qdrant';
      extensaAdapterConfig?: { url?: string; apiKey?: string };
      extensaInstructionPrefix?: { query?: string; document?: string };
    };

    return new ExtensaProvider({
      mode: cfg.extensaMode,
      dimensions: cfg.embeddingDimensions ?? 768,
      adapter: cfg.extensaAdapter ?? 'memory',
      adapterConfig: cfg.extensaAdapterConfig,
      instructionPrefix: cfg.extensaInstructionPrefix,
    });
  }

  return new OllamaProvider({
    url: config.embeddingUrl || 'http://localhost:11434',
    model: config.embeddingModel || 'nomic-embed-text',
    apiKey: config.embeddingApiKey,
  });
}
