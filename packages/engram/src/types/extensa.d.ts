/**
 * Type declarations for @cartisien/extensa (optional dependency)
 */

declare module '@cartisien/extensa' {
  export interface MatryoshkaConfig {
    enabled: boolean;
    fullDimensions: number;
    smallDimensions: number;
    instructionPrefix?: {
      query?: string;
      document?: string;
    };
  }

  export interface ExtensaConfig {
    adapter: 'memory' | 'qdrant';
    adapterConfig: Record<string, unknown>;
    matryoshka: MatryoshkaConfig;
  }

  export interface ExtensaPoint {
    id: string;
    vector: number[];
    payload?: Record<string, unknown>;
  }

  export interface ExtensaSearchResult {
    id: string;
    score: number;
    payload?: Record<string, unknown>;
  }

  export interface ExtensaClient {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    listCollections(): Promise<string[]>;
    createCollection(name: string, dimensions: number, distance?: 'cosine' | 'euclidean' | 'dot'): Promise<void>;
    store(collection: string, point: ExtensaPoint): Promise<void>;
    search(collection: string, query: number[], options: { limit: number }): Promise<ExtensaSearchResult[]>;
    embedder: {
      applyPrefix(text: string, mode: 'query' | 'document'): string;
      encode(text: string): number[] | { full: number[]; small: number[] };
    };
  }

  export function createExtensa(config: ExtensaConfig): ExtensaClient;
}
