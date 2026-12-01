/**
 * Minimal direct Qdrant REST client for Engram's vector backend.
 *
 * Replaces the @cartisien/extensa 0.1.0 path, which (a) hardcoded 768-dim
 * collections, (b) always truncated vectors "Matryoshka-style" to 768/256 dims
 * (destroys quality for non-MRL models such as bge-m3), (c) used one
 * collection per session (breaks the '*' wildcard session) and (d) pulled
 * 800 candidates with vectors per query.
 *
 * Design: ONE collection for all sessions. SQLite stays the source of truth;
 * Qdrant only returns candidate ids + scores. Payload carries session_id /
 * type / parent_id so searches can be filtered server-side.
 */

export interface QdrantStoreConfig {
  url: string;
  apiKey?: string;
  collection: string;
  /** Per-request timeout, ms. Default 10000. */
  timeoutMs?: number;
}

export interface QdrantPoint {
  id: string;
  vector: number[];
  payload: Record<string, unknown>;
}

export interface QdrantHit {
  id: string;
  score: number;
  payload?: Record<string, unknown>;
}

export type QdrantFilter = Record<string, unknown>;

export class QdrantStore {
  private ensuredDims: number | null = null;

  constructor(private readonly cfg: QdrantStoreConfig) {}

  get collection(): string {
    return this.cfg.collection;
  }

  private async req(method: string, path: string, body?: unknown): Promise<any> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.cfg.apiKey) headers['api-key'] = this.cfg.apiKey;
    const res = await fetch(`${this.cfg.url.replace(/\/$/, '')}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 10000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`[Engram/Qdrant] ${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
      (err as any).status = res.status;
      throw err;
    }
    return res.json();
  }

  /**
   * Make sure the collection exists with the given vector size. Creates it
   * (cosine, payload indexes) when missing; throws on a dimension mismatch
   * instead of silently writing incompatible vectors.
   */
  async ensureCollection(dims: number): Promise<void> {
    if (this.ensuredDims === dims) return;
    const c = encodeURIComponent(this.cfg.collection);
    try {
      const info = await this.req('GET', `/collections/${c}`);
      const size = info?.result?.config?.params?.vectors?.size;
      if (typeof size === 'number' && size !== dims) {
        throw new Error(
          `[Engram/Qdrant] collection '${this.cfg.collection}' has vector size ${size}, ` +
          `but embeddings are ${dims}-dimensional. Use another ENGRAM_QDRANT_COLLECTION or recreate it.`
        );
      }
    } catch (err: any) {
      if (err?.status !== 404) throw err;
      await this.req('PUT', `/collections/${c}`, {
        vectors: { size: dims, distance: 'Cosine' },
        on_disk_payload: true,
      });
      for (const field of ['session_id', 'type', 'parent_id']) {
        await this.req('PUT', `/collections/${c}/index?wait=true`, {
          field_name: field,
          field_schema: 'keyword',
        });
      }
    }
    this.ensuredDims = dims;
  }

  async upsert(points: QdrantPoint[]): Promise<void> {
    if (points.length === 0) return;
    await this.ensureCollection(points[0]!.vector.length);
    const c = encodeURIComponent(this.cfg.collection);
    await this.req('PUT', `/collections/${c}/points?wait=true`, { points });
  }

  async search(vector: number[], limit: number, filter?: QdrantFilter): Promise<QdrantHit[]> {
    await this.ensureCollection(vector.length);
    const c = encodeURIComponent(this.cfg.collection);
    const data = await this.req('POST', `/collections/${c}/points/search`, {
      vector,
      limit,
      with_payload: true,
      ...(filter ? { filter } : {}),
    });
    return (data?.result ?? []).map((r: any) => ({ id: String(r.id), score: r.score, payload: r.payload }));
  }

  async deleteIds(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const c = encodeURIComponent(this.cfg.collection);
    try {
      await this.req('POST', `/collections/${c}/points/delete?wait=true`, { points: ids });
    } catch (err: any) {
      if (err?.status !== 404) throw err;
    }
  }

  async deleteByFilter(filter: QdrantFilter): Promise<void> {
    const c = encodeURIComponent(this.cfg.collection);
    try {
      await this.req('POST', `/collections/${c}/points/delete?wait=true`, { filter });
    } catch (err: any) {
      if (err?.status !== 404) throw err;
    }
  }

  async count(): Promise<number> {
    const c = encodeURIComponent(this.cfg.collection);
    try {
      const data = await this.req('POST', `/collections/${c}/points/count`, { exact: true });
      return data?.result?.count ?? 0;
    } catch (err: any) {
      if (err?.status === 404) return 0;
      throw err;
    }
  }
}

/** True for proposition fragments that carry no searchable meaning (`^^^^`, `- 1.`, ids). */
export function isJunkProposition(text: string): boolean {
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  return letters < 8;
}
