/**
 * Error types for @cartisien/engram-client.
 *
 * Consumers can discriminate by `code` (stable) or `instanceof` (convenient).
 */

export type EngramErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'server_error'
  | 'network_error'
  | 'timeout';

export class EngramApiError extends Error {
  readonly code: EngramErrorCode;
  readonly statusCode: number;
  readonly requestId?: string;

  constructor(
    code: EngramErrorCode,
    message: string,
    statusCode: number,
    requestId?: string,
  ) {
    super(message);
    this.name = 'EngramApiError';
    this.code = code;
    this.statusCode = statusCode;
    this.requestId = requestId;
  }
}

export class EngramAuthError extends EngramApiError {
  constructor(message: string, statusCode: number, requestId?: string) {
    super(statusCode === 401 ? 'unauthorized' : 'forbidden', message, statusCode, requestId);
    this.name = 'EngramAuthError';
  }
}

export class EngramRateLimitError extends EngramApiError {
  /** Seconds until the caller may retry, parsed from Retry-After when present. */
  readonly retryAfterSeconds?: number;

  constructor(message: string, statusCode: number, retryAfterSeconds?: number, requestId?: string) {
    super('rate_limited', message, statusCode, requestId);
    this.name = 'EngramRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class EngramNetworkError extends EngramApiError {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super('network_error', message, 0);
    this.name = 'EngramNetworkError';
    this.cause = cause;
  }
}

export class EngramTimeoutError extends EngramApiError {
  constructor(timeoutMs: number) {
    super('timeout', `Request timed out after ${timeoutMs}ms`, 0);
    this.name = 'EngramTimeoutError';
  }
}
