/**
 * Library entry for @cartisien/engram-mcp.
 *
 * Side-effect free: importing this module must NOT start a stdio server (the
 * bin, `server.ts`, does that). The hosted API imports `McpServer` from here to
 * run the tools in-process, per workspace.
 */
export { McpServer } from './mcp-server.js';
export type { McpServerOptions, JsonRpcResponse } from './mcp-server.js';
export { ALL_TOOLS, callTool } from './dispatch.js';
export { extractEntities, entityRelation } from './analysis/entities.js';
export type { ExtractedEntity, EntityType } from './analysis/entities.js';
export { VERSION } from './response.js';
