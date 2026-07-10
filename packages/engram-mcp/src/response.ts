import { createRequire } from 'node:module';

export interface McpResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: { code: string; message: string; suggestions?: string[] };
  meta: { query_time_ms: number; version: string; session_id: string };
  suggestions?: string[];
}

// Single-source the version from package.json — hardcoded copies drifted
// (package.json was bumped to 0.3.0 while '0.2.0' lingered in three files).
// '../package.json' resolves to the package root from both src/ and dist/.
export const VERSION: string = createRequire(import.meta.url)('../package.json').version;

export function ok<T>(
  data: T,
  sessionId: string,
  startMs: number,
  suggestions?: string[]
): McpResponse<T> {
  return {
    success: true,
    data,
    meta: { query_time_ms: Date.now() - startMs, version: VERSION, session_id: sessionId },
    ...(suggestions?.length ? { suggestions } : {}),
  };
}

export function fail(
  code: string,
  message: string,
  sessionId: string,
  startMs: number,
  suggestions?: string[]
): McpResponse {
  return {
    success: false,
    error: { code, message, ...(suggestions?.length ? { suggestions } : {}) },
    meta: { query_time_ms: Date.now() - startMs, version: VERSION, session_id: sessionId },
  };
}
