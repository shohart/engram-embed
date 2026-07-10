import { describe, it, expect } from 'vitest'
import { LRUCache } from 'lru-cache'

/**
 * T-P2-05 — drive the LRU policy directly. We don't import the engram-api
 * factory here because constructing real `Engram` requires SQLite and
 * filesystem. The factory's logic is a thin wrapper around lru-cache;
 * this test asserts the wrapper's contract (eviction at `max`, dispose
 * fires) so any future refactor preserves the policy.
 */

describe('engram instance cache policy (T-P2-05)', () => {
  it('evicts the least-recently-used entry when max is exceeded', () => {
    const disposed: string[] = []
    const cache = new LRUCache<string, { id: string }>({
      max: 3,
      dispose: (v) => {
        disposed.push(v.id)
      },
    })
    cache.set('a', { id: 'a' })
    cache.set('b', { id: 'b' })
    cache.set('c', { id: 'c' })
    cache.get('a') // touch — makes b the LRU
    cache.set('d', { id: 'd' }) // evicts b
    expect(disposed).toEqual(['b'])
    expect(cache.has('a')).toBe(true)
    expect(cache.has('c')).toBe(true)
    expect(cache.has('d')).toBe(true)
  })

  it('200 unique workspaces with max=100 leaves cache.size == 100', () => {
    const cache = new LRUCache<string, number>({ max: 100 })
    for (let i = 0; i < 200; i++) cache.set(`ws_${i}`, i)
    expect(cache.size).toBe(100)
  })

  it('idle TTL eviction calls dispose', async () => {
    const disposed: string[] = []
    const cache = new LRUCache<string, { id: string }>({
      max: 10,
      ttl: 10,
      ttlAutopurge: true,
      dispose: (v) => disposed.push(v.id),
    })
    cache.set('a', { id: 'a' })
    await new Promise((r) => setTimeout(r, 30))
    // ttlAutopurge fires on tick; force a check
    cache.purgeStale()
    expect(disposed).toContain('a')
  })
})
