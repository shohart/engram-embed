/**
 * Structural fingerprint for arbitrary values.
 *
 * Produces a deterministic sha-256 hex digest that is invariant under
 * object-key ordering and distinguishes primitive types via type tags
 * (so `1` ≠ `"1"` ≠ `true`). Use as a stable identity for typed payloads.
 *
 * No normalization: whitespace, case, and punctuation differences in
 * string inputs all produce different fingerprints.
 *
 * Inspired by cocoindex's serde-Serializer Fingerprinter
 * (rust/utils/src/fingerprint.rs).
 */

import { createHash, type Hash } from 'node:crypto';

export type FingerprintValue =
  | string
  | number
  | boolean
  | bigint
  | null
  | undefined
  | FingerprintValue[]
  | { [k: string]: FingerprintValue };

export function fingerprint(value: FingerprintValue): string {
  const h = createHash('sha256');
  write(h, value, new WeakSet());
  return h.digest('hex');
}

function write(h: Hash, v: FingerprintValue, seen: WeakSet<object>): void {
  if (v === null) {
    tag(h, 'n');
    return;
  }
  if (v === undefined) {
    tag(h, 'u');
    return;
  }
  switch (typeof v) {
    case 'boolean':
      tag(h, v ? 'T' : 'F');
      return;
    case 'string':
      tag(h, 's');
      writeBytes(h, Buffer.from(v, 'utf8'));
      return;
    case 'number':
      tag(h, 'd');
      writeNumber(h, v);
      return;
    case 'bigint':
      tag(h, 'i');
      writeBytes(h, Buffer.from(v.toString(), 'utf8'));
      return;
    case 'object':
      if (seen.has(v as object)) {
        throw new Error('fingerprint: circular reference');
      }
      seen.add(v as object);
      try {
        if (Array.isArray(v)) {
          tag(h, 'L');
          writeUint32(h, v.length);
          for (const e of v) write(h, e, seen);
          return;
        }
        tag(h, 'M');
        const keys = Object.keys(v).sort();
        writeUint32(h, keys.length);
        for (const k of keys) {
          writeBytes(h, Buffer.from(k, 'utf8'));
          write(h, (v as Record<string, FingerprintValue>)[k], seen);
        }
        return;
      } finally {
        seen.delete(v as object);
      }
    default:
      throw new Error(`fingerprint: unsupported type ${typeof v}`);
  }
}

function tag(h: Hash, t: string): void {
  h.update(t);
  h.update(';');
}

function writeUint32(h: Hash, n: number): void {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  h.update(b);
}

function writeBytes(h: Hash, b: Buffer): void {
  writeUint32(h, b.length);
  h.update(b);
}

function writeNumber(h: Hash, n: number): void {
  if (Number.isNaN(n)) {
    tag(h, 'N');
    return;
  }
  if (n === Infinity) {
    tag(h, '+I');
    return;
  }
  if (n === -Infinity) {
    tag(h, '-I');
    return;
  }
  const b = Buffer.alloc(8);
  b.writeDoubleLE(n, 0);
  h.update(b);
}
