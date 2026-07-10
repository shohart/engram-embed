import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Engram } from '@cartisien/engram';
import { McpServer } from '../src/mcp-server.js';
import { ALL_TOOLS } from '../src/dispatch.js';

/**
 * In-process McpServer — the transport-agnostic handler the hosted API drives
 * per workspace. Exercises the JSON-RPC surface end-to-end against a real
 * in-memory Engram (no embedding server: semanticSearch off, FTS5 on).
 */
describe('McpServer.handle — JSON-RPC surface', () => {
  let engram: Engram;
  let srv: McpServer;

  beforeAll(async () => {
    engram = new Engram({
      dbPath: ':memory:',
      enableFTS5: true,
      semanticSearch: false,
      graphMemory: true,
    });
    await engram.init();
    srv = new McpServer({ engram });
  });

  afterAll(async () => {
    await engram.close();
  });

  const rpc = (method: string, params?: Record<string, unknown>, id: number | string = 1) =>
    srv.handle({ jsonrpc: '2.0', id, method, params }) as Promise<any>;

  it('initialize returns serverInfo and tools capability', async () => {
    const res = await rpc('initialize', { protocolVersion: '2024-11-05' });
    expect(res.result.serverInfo.name).toBe('engram');
    expect(res.result.capabilities).toHaveProperty('tools');
    expect(res.id).toBe(1);
  });

  it('tools/list exposes every registered tool', async () => {
    const res = await rpc('tools/list');
    const names = res.result.tools.map((t: { name: string }) => t.name);
    expect(res.result.tools).toHaveLength(ALL_TOOLS.length);
    expect(names).toContain('remember');
    expect(names).toContain('search');
    expect(names).toContain('graph');
    for (const t of res.result.tools) {
      expect(t).toHaveProperty('inputSchema');
      expect(t).toHaveProperty('description');
    }
  });

  it('tools/call remember then search round-trips through the injected Engram', async () => {
    const rem = await rpc('tools/call', {
      name: 'remember',
      arguments: { content: 'Jeff builds Engram at Cartisien', session_id: 'vitest' },
    });
    expect(rem.result.isError).toBe(false);
    expect(JSON.parse(rem.result.content[0].text).success).toBe(true);

    const found = await rpc('tools/call', {
      name: 'search',
      arguments: { query: 'Engram', session_id: 'vitest' },
    });
    const data = JSON.parse(found.result.content[0].text);
    expect(data.success).toBe(true);
  });

  it('ping returns an empty result', async () => {
    const res = await rpc('ping');
    expect(res.result).toEqual({});
  });

  it('notifications (no id) receive no response', async () => {
    const res = await srv.handle({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(res).toBeNull();
  });

  it('unknown method yields JSON-RPC -32601', async () => {
    const res = await rpc('does/not/exist');
    expect(res.error.code).toBe(-32601);
  });

  it('tools/call with a bad name surfaces isError + UNKNOWN_TOOL', async () => {
    const res = await rpc('tools/call', { name: 'nope', arguments: {} });
    expect(res.result.isError).toBe(true);
    expect(JSON.parse(res.result.content[0].text).error.code).toBe('UNKNOWN_TOOL');
  });

  it('tools/call without a name yields JSON-RPC -32602', async () => {
    const res = await rpc('tools/call', { arguments: {} });
    expect(res.error.code).toBe(-32602);
  });

  it('handles a JSON-RPC batch, dropping notifications from the reply', async () => {
    const batch = await srv.handle([
      { jsonrpc: '2.0', id: 10, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 11, method: 'tools/list' },
    ]) as any[];
    expect(Array.isArray(batch)).toBe(true);
    expect(batch).toHaveLength(2);
    expect(batch.map((r) => r.id).sort()).toEqual([10, 11]);
  });
});
