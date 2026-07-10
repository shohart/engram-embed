#!/usr/bin/env node
/**
 * Engram MCP Server (version: see package.json)
 * Exposes agent memory as structured relational intelligence.
 * Transport: stdio (this is the `engram-mcp` bin).
 *
 * The tool registry and dispatch live in ./dispatch.js so the hosted API's
 * in-process McpServer (./mcp-server.js) drives exactly the same tools.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import { getEngram } from './client.js';
import { VERSION } from './response.js';
import { ALL_TOOLS, callTool } from './dispatch.js';

async function main() {
  const server = new Server(
    { name: 'engram', version: VERSION },
    { capabilities: { tools: {} } }
  );

  // List available tools
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: ALL_TOOLS.map(t => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
  }));

  // Handle tool calls — stdio uses the process-global (config-driven) Engram.
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    const engram = await getEngram();
    const result = await callTool(engram, name, args as Record<string, unknown>);
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`Engram MCP fatal error: ${err}\n`);
  process.exit(1);
});
