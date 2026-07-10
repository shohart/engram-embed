import { describe, it, expect } from 'vitest'
import { parseCorsOrigins } from '../src/lib/cors-env.js'

describe('parseCorsOrigins (T-P3-05)', () => {
  it('returns the parsed list for a valid env', () => {
    expect(parseCorsOrigins('https://app.cartisien.com,https://app.engram.dev'))
      .toEqual(['https://app.cartisien.com', 'https://app.engram.dev'])
  })

  it('trims whitespace and drops empty entries', () => {
    expect(parseCorsOrigins('  https://a.com , , https://b.com '))
      .toEqual(['https://a.com', 'https://b.com'])
  })

  it('throws on missing env', () => {
    expect(() => parseCorsOrigins(undefined)).toThrowError(/CORS_ORIGINS/)
  })

  it('throws on empty / commas only', () => {
    expect(() => parseCorsOrigins(',,,')).toThrowError(/no usable origins/)
  })

  it('throws on invalid URL', () => {
    expect(() => parseCorsOrigins('not-a-url')).toThrowError(/invalid URL/)
  })

  it('throws on non-http(s) protocol', () => {
    expect(() => parseCorsOrigins('ftp://files.example.com')).toThrowError(/http\(s\)/)
  })

  it('throws on origin with a path', () => {
    expect(() => parseCorsOrigins('https://app.com/dashboard'))
      .toThrowError(/no path/)
  })

  it('accepts http://localhost for dev', () => {
    expect(parseCorsOrigins('http://localhost:3000')).toEqual(['http://localhost:3000'])
  })
})
