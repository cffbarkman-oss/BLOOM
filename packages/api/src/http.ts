/**
 * Errors, rate-limit headers and the response envelope.
 *
 * An API that answers 200 with a message body is an API whose clients cannot distinguish success
 * from failure without parsing prose. Errors carry a stable code, a human sentence and the request
 * id that ties them to a server log.
 */

import { translate } from "@bark/i18n";

export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "not_found"
  | "rate_limited"
  | "invalid_cursor"
  | "upstream_unavailable"
  | "not_implemented"
  | "mode-mismatch"
  | "identity-mismatch"
  | "secret-fields-forbidden"
  | "frontier-pending"
  | "compliance-pending"
  | "idempotency-conflict"
  | "reconciliation-required"
  | "internal";

export interface ApiError {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
  };
}

export function apiError(code: ErrorCode, message: string, requestId: string): ApiError {
  return { error: { code, message, requestId } };
}

/** Map boundary failures to public diagnostics without inspecting an exception's text or body. */
const REQUEST_FAILURES = {
  bad_request: { status: 400, message: () => translate("error.invalid-request") },
  invalid_cursor: { status: 400, message: () => translate("error.invalid-cursor") },
  "secret-fields-forbidden": { status: 400, message: () => translate("error.secret-fields-forbidden") },
  internal: { status: 500, message: () => translate("error.request-failed") },
} as const;

export type RequestFailureCode = keyof typeof REQUEST_FAILURES;

export function mapRequestError(code: RequestFailureCode, requestId: string): { status: number; body: ApiError } {
  const failure = REQUEST_FAILURES[code];
  return { status: failure.status, body: apiError(code, failure.message(), requestId) };
}

export interface RateLimitState {
  limit: number;
  remaining: number;
  /** Unix seconds when the window resets. */
  resetAt: number;
  /** Explicit decision for token buckets; legacy window snapshots omit it. */
  allowed?: boolean;
  retryAfterSeconds?: number;
}

/** Standard headers, named so a client can read them without guesswork. */
export function rateLimitHeaders(state: RateLimitState): Record<string, string> {
  return {
    "RateLimit-Limit": String(state.limit),
    "RateLimit-Remaining": String(Math.max(0, state.remaining)),
    "RateLimit-Reset": String(Math.max(0, state.resetAt)),
    ...(state.allowed === false && state.retryAfterSeconds !== undefined
      ? { "Retry-After": String(state.retryAfterSeconds) } : {}),
  };
}

/** Applies one request against a window, returning the new state. */
export function consume(limit: number, remaining: number, resetAt: number, now: number, windowSeconds = 60): RateLimitState {
  if (now >= resetAt) {
    return { limit, remaining: limit - 1, resetAt: now + windowSeconds };
  }
  return { limit, remaining: remaining - 1, resetAt };
}

/** True when the caller should receive a 429 instead of a response. */
export function isExhausted(state: RateLimitState): boolean {
  return state.allowed === false || (state.allowed === undefined && state.remaining < 0);
}
