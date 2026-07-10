// @cartisien/engram is a workspace package (packages/engram). pnpm install
// handles the link automatically.
import { Engram } from '@cartisien/engram'
import { LRUCache } from 'lru-cache'
import { mkdirSync, existsSync } from 'fs'
import { dirname } from 'path'

const DATA_DIR = process.env.DATA_DIR ?? '/data/workspaces'

/**
 * T-P2-05 — Cap the per-workspace Engram instance cache.
 *
 * The previous unbounded `Map` leaked memory and file descriptors at scale:
 * one workspace per long-lived API key, never evicted, never closed. The
 * LRU caps the working set at MAX=100 and idles instances out after
 * IDLE_MS=10 minutes, closing the SQLite handle on eviction.
 */
const MAX = Number(process.env.ENGRAM_INSTANCE_LRU_MAX ?? 100)
const IDLE_MS = Number(process.env.ENGRAM_INSTANCE_IDLE_MS ?? 10 * 60 * 1000)

const instances = new LRUCache<string, Engram>({
  max: MAX,
  ttl: IDLE_MS,
  ttlAutopurge: true,
  // Refresh the idle timer on every access (true is the default but we
  // make it explicit because the request rate is bursty per workspace).
  updateAgeOnGet: true,
  // Close the SQLite handle as the entry is evicted (either by `max` or
  // by `ttl`). Engram's runtime exposes `close()` only conditionally.
  dispose: (engram, _key, reason) => {
    void closeOne(engram).catch((err) => {
      console.warn(`[engram-cache] dispose(${reason}) failed:`, err)
    })
  },
})

function closeOne(engram: Engram): Promise<void> {
  const closer = (engram as unknown as { close?: () => Promise<void> }).close
  if (typeof closer === 'function') return closer.call(engram)
  return Promise.resolve()
}

export function getWorkspaceDbPath(workspaceId: string): string {
  return `${DATA_DIR}/${workspaceId}.db`
}

export async function getEngram(workspaceId: string): Promise<Engram> {
  const cached = instances.get(workspaceId)
  if (cached) return cached

  const dbPath = getWorkspaceDbPath(workspaceId)
  const dir = dirname(dbPath)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })

  const engram = new Engram({
    dbPath,
    semanticSearch: false, // SQLite FTS5 only for cloud V1 — no vector/embedding overhead
    enableFTS5: true,
    enableWAL: true, // WAL mode: concurrent reads, serialized writes per instance
    maxContextLength: 6000,
    dedupThreshold: 0.97,
    recencyHalfLifeDays: 365,
  })
  await engram.init()
  instances.set(workspaceId, engram)
  return engram
}

/** Gauge — current count of live instances. Useful for /health. */
export function activeInstanceCount(): number {
  return instances.size
}

/** Gracefully close all open Engram instances (call on process exit) */
export async function closeAll(): Promise<void> {
  const all: Engram[] = []
  for (const eng of instances.values()) all.push(eng)
  instances.clear()
  await Promise.allSettled(all.map(closeOne))
}
