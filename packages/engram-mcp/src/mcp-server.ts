import type { Engram } from '@cartisien/engram';
import { ALL_TOOLS, callTool } from './dispatch.js';
import { VERSION } from './response.js';

/**
 * In-process, transport-agnostic MCP server.
 *
 * The stdio bin (`server.ts`) wires the tools to a `StdioServerTransport`. The
 * hosted API instead needs to drive the same tools per-workspace over HTTP, so
 * it constructs one of these with an injected, workspace-scoped Engram instance
 * and calls `handle()` (Streamable-HTTP POST) or `start()`/`stop()` (the SSE
 * GET channel). This is what the API's `import('@cartisien/engram-mcp')` looks
 * for; before it existed the hosted endpoint returned 501.
 *
 * `handle()` implements the JSON-RPC 2.0 subset the MCP protocol requires
 * (`initialize`, `tools/list`, `tools/call`, `ping`, and notifications). It is
 * stateless: each call is self-contained, which matches the API POST handler
 * creating a fresh server per request.
 */

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'engram', version: VERSION };

export interface McpServerOptions {
  /** Workspace-scoped Engram instance the tools operate against. */
  engram: Engram;
  /** SSE sink for the GET stream: `(event, data) => void`. */
  onEvent?: (event: string, data: unknown) => void;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export class McpServer {
  private readonly engram: Engram;
  private readonly onEvent?: (event: string, data: unknown) => void;
  private keepAlive?: ReturnType<typeof setInterval>;

  constructor(opts: McpServerOptions) {
    this.engram = opts.engram;
    this.onEvent = opts.onEvent;
  }

  /**
   * Open the server→client SSE channel. The Engram tools are request/response
   * only and never push server-initiated notifications, so the stream simply
   * announces readiness and emits periodic keepalives to keep proxies from
   * closing an idle connection. Actual tool calls flow through `handle()`.
   */
  async start(): Promise<void> {
    this.onEvent?.('ready', { serverInfo: SERVER_INFO, protocolVersion: PROTOCOL_VERSION });
    this.keepAlive = setInterval(() => {
      try {
        this.onEvent?.('ping', {});
      } catch {
        /* stream already closed — stop() will clear the timer */
      }
    }, 25_000);
    // Don't let keepalives alone hold the event loop open.
    (this.keepAlive as { unref?: () => void }).unref?.();
  }

  async stop(): Promise<void> {
    if (this.keepAlive) {
      clearInterval(this.keepAlive);
      this.keepAlive = undefined;
    }
  }

  /**
   * Handle one JSON-RPC message, or a batch array. Returns the response(s), or
   * `null` for notifications (messages without an `id`), which per JSON-RPC
   * receive no reply — the caller should answer 202 with no body.
   */
  async handle(
    message: unknown,
  ): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
    if (Array.isArray(message)) {
      const out: JsonRpcResponse[] = [];
      for (const m of message) {
        const r = await this.handleOne(m as JsonRpcRequest);
        if (r) out.push(r);
      }
      return out.length ? out : null;
    }
    return this.handleOne(message as JsonRpcRequest);
  }

  private async handleOne(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = req?.id ?? null;
    // JSON-RPC notifications omit `id` entirely (undefined). `id: null` or
    // `id: 0` are valid request ids and still expect a response.
    if (!req || req.id === undefined) {
      // e.g. notifications/initialized, notifications/cancelled — no-op, no reply.
      return null;
    }

    const method = req.method;
    try {
      switch (method) {
        case 'initialize':
          return this.ok(id, {
            protocolVersion:
              (req.params?.protocolVersion as string | undefined) ?? PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          });
        case 'ping':
          return this.ok(id, {});
        case 'tools/list':
          return this.ok(id, {
            tools: ALL_TOOLS.map((t) => ({
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
            })),
          });
        case 'tools/call': {
          const name = req.params?.name as string | undefined;
          const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
          if (!name) {
            return this.err(id, -32602, 'Invalid params: tool name is required');
          }
          const result = await callTool(this.engram, name, args);
          const isError = !!(
            result &&
            typeof result === 'object' &&
            (result as { success?: boolean }).success === false
          );
          return this.ok(id, {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError,
          });
        }
        default:
          return this.err(id, -32601, `Method not found: ${method ?? '(none)'}`);
      }
    } catch (err) {
      return this.err(
        id,
        -32603,
        `Internal error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private ok(id: string | number | null, result: unknown): JsonRpcResponse {
    return { jsonrpc: '2.0', id, result };
  }

  private err(id: string | number | null, code: number, message: string): JsonRpcResponse {
    return { jsonrpc: '2.0', id, error: { code, message } };
  }
}
