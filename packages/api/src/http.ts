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

/**
 * Only the table's own codes resolve. A plain-JavaScript or cast caller passing `"toString"`,
 * `"constructor"` or `"__proto__"` would otherwise reach an `Object.prototype` member and crash
 * with an unrelated `TypeError`; it gets a `RangeError` that names no caller-supplied text instead.
 */
export function mapRequestError(code: RequestFailureCode, requestId: string): { status: number; body: ApiError } {
  if (typeof code !== "string" || !Object.hasOwn(REQUEST_FAILURES, code)) {
    throw new RangeError("Unknown request failure code");
  }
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

/**
 * Refuses a value that is not a finite number at or above `min` (or strictly above it when
 * `exclusive`). Non-numbers throw `TypeError`; `NaN`, infinities and out-of-range numbers throw
 * `RangeError`. Messages name the field, never the value.
 */
function finiteAtLeast(value: unknown, field: string, min = Number.NEGATIVE_INFINITY, exclusive = false): number {
  if (typeof value !== "number") throw new TypeError(`Rate limit ${field} must be a number`);
  if (!Number.isFinite(value)) throw new RangeError(`Rate limit ${field} must be finite`);
  if (exclusive ? value <= min : value < min) {
    throw new RangeError(`Rate limit ${field} must be ${exclusive ? "greater than" : "at least"} ${min}`);
  }
  return value;
}

function rateLimitObject(state: unknown): asserts state is Record<string, unknown> {
  if (typeof state !== "object" || state === null) throw new TypeError("Rate limit state must be an object");
}

/**
 * Standard headers, named so a client can read them without guesswork. A state that would print
 * `"NaN"`, `"Infinity"` or a negative `Retry-After` is refused rather than sent. A spent window's
 * negative `remaining`, and a finite `resetAt` before the epoch, still clamp to `"0"`.
 */
export function rateLimitHeaders(state: RateLimitState): Record<string, string> {
  rateLimitObject(state);
  const limit = finiteAtLeast(state.limit, "limit", 0);
  const remaining = finiteAtLeast(state.remaining, "remaining");
  const resetAt = finiteAtLeast(state.resetAt, "resetAt");
  if (state.allowed !== undefined && typeof state.allowed !== "boolean") {
    throw new TypeError("Rate limit allowed must be a boolean when present");
  }
  const retryAfter = state.retryAfterSeconds === undefined ? undefined
    : finiteAtLeast(state.retryAfterSeconds, "retryAfterSeconds", 0);
  return {
    "RateLimit-Limit": String(limit),
    "RateLimit-Remaining": String(Math.max(0, remaining)),
    "RateLimit-Reset": String(Math.max(0, resetAt)),
    ...(state.allowed === false && retryAfter !== undefined ? { "Retry-After": String(retryAfter) } : {}),
  };
}

/**
 * Applies one request against a window, returning the new state. Every argument must be finite,
 * `limit` at least 0 and `windowSeconds` above 0, so a bad input can never open an endless or
 * `NaN` window. `remaining` may be negative: a spent window counts below zero.
 */
export function consume(limit: number, remaining: number, resetAt: number, now: number, windowSeconds = 60): RateLimitState {
  finiteAtLeast(limit, "limit", 0);
  finiteAtLeast(remaining, "remaining");
  finiteAtLeast(resetAt, "resetAt");
  finiteAtLeast(now, "now");
  finiteAtLeast(windowSeconds, "windowSeconds", 0, true);
  if (now >= resetAt) {
    const windowEnd = now + windowSeconds;
    if (!Number.isFinite(windowEnd)) throw new RangeError("Rate limit window end must be finite");
    return { limit, remaining: limit - 1, resetAt: windowEnd };
  }
  return { limit, remaining: remaining - 1, resetAt };
}

/**
 * True when the caller gets a 429 instead of a response. It fails closed. Exhausted: a missing
 * or non-object state, a non-boolean `allowed`, or a legacy window snapshot with non-finite `remaining`.
 * Only an explicit `allowed: true`, or a legacy snapshot
 * with finite `remaining` at or above 0, passes.
 */
export function isExhausted(state: RateLimitState): boolean {
  if (typeof state !== "object" || state === null) return true;
  if (state.allowed === true) return false;
  if (state.allowed !== undefined) return true;
  return !Number.isFinite(state.remaining) || state.remaining < 0;
}
