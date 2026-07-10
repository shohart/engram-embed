/**
 * T-P3-05 — CORS_ORIGINS env parser.
 *
 * Extracted to its own module so the boot-time validator can be unit-tested
 * without importing the whole Hono app (which triggers the boot path).
 */

export function parseCorsOrigins(raw: string | undefined): string[] {
  if (!raw) {
    throw new Error(
      '[boot] CORS_ORIGINS env is required (comma-separated list of origins, ' +
        'e.g. https://app.cartisien.com,https://app.engram.dev)',
    )
  }
  const origins = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  if (origins.length === 0) {
    throw new Error('[boot] CORS_ORIGINS env contains no usable origins.')
  }
  for (const origin of origins) {
    let url: URL
    try {
      url = new URL(origin)
    } catch {
      throw new Error(`[boot] CORS_ORIGINS contains invalid URL: ${origin}`)
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`[boot] CORS_ORIGINS entries must be http(s): ${origin}`)
    }
    if (url.pathname !== '/' && url.pathname !== '') {
      throw new Error(`[boot] CORS_ORIGINS entries must be origins (no path): ${origin}`)
    }
  }
  return origins
}
