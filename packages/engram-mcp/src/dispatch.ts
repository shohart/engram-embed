import type { Engram } from '@cartisien/engram';
import { VERSION } from './response.js';
import { toolRemember, REMEMBER_SCHEMA } from './tools/remember.js';
import { toolRecall, RECALL_SCHEMA } from './tools/recall.js';
import { toolSearch, SEARCH_SCHEMA } from './tools/search.js';
import { toolContext, CONTEXT_SCHEMA } from './tools/context.js';
import { toolImpact, IMPACT_SCHEMA } from './tools/impact.js';
import { toolDetectChanges, DETECT_CHANGES_SCHEMA } from './tools/detect_changes.js';
import { toolConsolidate, CONSOLIDATE_SCHEMA } from './tools/consolidate.js';
import { toolProcessDetect, PROCESS_DETECT_SCHEMA } from './tools/process_detect.js';
import { toolForget, FORGET_SCHEMA } from './tools/forget.js';
import { toolStats, STATS_SCHEMA } from './tools/stats.js';
import { toolGraph, GRAPH_SCHEMA } from './tools/graph.js';

/**
 * Single source of truth for the tool registry and dispatch.
 *
 * Both transports consume this: the stdio bin (`server.ts`) and the in-process
 * `McpServer` (`mcp-server.ts`) used by the hosted API. Previously the switch
 * lived only inside `server.ts`'s stdio `main()`, so the hosted path had no way
 * to reach the tools and returned 501.
 */
export const ALL_TOOLS = [
  REMEMBER_SCHEMA,
  RECALL_SCHEMA,
  SEARCH_SCHEMA,
  CONTEXT_SCHEMA,
  IMPACT_SCHEMA,
  DETECT_CHANGES_SCHEMA,
  CONSOLIDATE_SCHEMA,
  PROCESS_DETECT_SCHEMA,
  FORGET_SCHEMA,
  STATS_SCHEMA,
  GRAPH_SCHEMA,
];

/**
 * Dispatch a single tool call against a given Engram instance and return the
 * raw tool result (an `McpResponse`). Transport layers are responsible for
 * wrapping this into their own envelope (MCP `content` blocks, HTTP JSON, ...).
 *
 * Runtime validation lives in each tool handler; the `unknown` cast mirrors the
 * original stdio dispatcher.
 */
export async function callTool(
  engram: Engram,
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const a = args as unknown;
  switch (name) {
    case 'remember':
      return toolRemember(engram, a as Parameters<typeof toolRemember>[1]);
    case 'recall':
      return toolRecall(engram, a as Parameters<typeof toolRecall>[1]);
    case 'search':
      return toolSearch(engram, a as Parameters<typeof toolSearch>[1]);
    case 'context':
      return toolContext(engram, a as Parameters<typeof toolContext>[1]);
    case 'impact':
      return toolImpact(engram, a as Parameters<typeof toolImpact>[1]);
    case 'detect_changes':
      return toolDetectChanges(engram, a as Parameters<typeof toolDetectChanges>[1]);
    case 'consolidate':
      return toolConsolidate(engram, a as Parameters<typeof toolConsolidate>[1]);
    case 'process_detect':
      return toolProcessDetect(engram, a as Parameters<typeof toolProcessDetect>[1]);
    case 'forget':
      return toolForget(engram, a as Parameters<typeof toolForget>[1]);
    case 'stats':
      return toolStats(engram, a as Parameters<typeof toolStats>[1]);
    case 'graph':
      return toolGraph(engram, a as Parameters<typeof toolGraph>[1]);
    default:
      return {
        success: false,
        error: { code: 'UNKNOWN_TOOL', message: `Unknown tool: ${name}` },
        meta: { query_time_ms: 0, version: VERSION, session_id: 'unknown' },
      };
  }
}
