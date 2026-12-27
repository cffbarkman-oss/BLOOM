import type { IncomingMessage } from "node:http";

/** Host overrides can tighten, never disable or enlarge these transport bounds. */
export const HTTP_LIMITS = Object.freeze({
  bodyBytes: 64 * 1024,
  headerBytes: 16 * 1024,
  headersTimeoutMs: 10_000,
  requestTimeoutMs: 30_000,
  idleTimeoutMs: 10_000,
  keepAliveTimeoutMs: 5_000,
});
export type HttpLimitsOptions = Partial<{ [K in keyof typeof HTTP_LIMITS]: number }>;
export type HttpLimits = Readonly<Required<HttpLimitsOptions>>;

export function resolveHttpLimits(options: HttpLimitsOptions = {}): HttpLimits {
  if (options === null || typeof options !== "object" || Array.isArray(options) ||
      Object.keys(options).some(key => !Object.hasOwn(HTTP_LIMITS, key)))
    throw new Error("Invalid HTTP transport limit configuration");
  const limits: { -readonly [K in keyof HttpLimits]: number } = { ...HTTP_LIMITS };
  for (const key of Object.keys(HTTP_LIMITS) as (keyof HttpLimits)[]) {
    const value = options[key] === undefined ? HTTP_LIMITS[key] : options[key];
    if (!Number.isSafeInteger(value) || value <= 0 || value > HTTP_LIMITS[key])
      throw new Error("Invalid HTTP transport limit");
    limits[key] = value;
  }
  if (limits.headersTimeoutMs > limits.requestTimeoutMs)
    throw new Error("Invalid HTTP timeout ordering");
  return Object.freeze(limits);
}

const bodyLimits = new WeakMap<IncomingMessage, number>();
const exceeded = new WeakSet<IncomingMessage>();
const expired = new WeakSet<IncomingMessage>();
export function markRequestExpired(req: IncomingMessage): void { expired.add(req); }
export function requestExpired(req: IncomingMessage): boolean { return expired.has(req); }
/**
 * A per-request limit may only tighten the transport bound. Refuse anything
 * else, so `declaredBodyTooLarge` never sees NaN, a fraction or a looser cap.
 */
export function setBodyLimit(req: IncomingMessage, bytes: number): void {
  if (req === null || typeof req !== "object") throw new TypeError("Invalid request for body limit");
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > HTTP_LIMITS.bodyBytes)
    throw new RangeError("Invalid request body limit");
  bodyLimits.set(req, bytes);
}
export function bodyLimit(req: IncomingMessage): number {
  return bodyLimits.get(req) ?? HTTP_LIMITS.bodyBytes;
}
export function markBodyLimitExceeded(req: IncomingMessage): void {
  exceeded.add(req);
}
export function bodyLimitExceeded(req: IncomingMessage): boolean {
  return exceeded.has(req);
}

/** Header map of a request, or undefined when the request or its headers are malformed. */
function requestHeaders(req: IncomingMessage): IncomingMessage["headers"] | undefined {
  if (req === null || typeof req !== "object") return undefined;
  const headers: unknown = req.headers;
  return headers !== null && typeof headers === "object" ? headers as IncomingMessage["headers"] : undefined;
}
/** Content-Length as an exact bigint when it is all digits; otherwise undefined (never coerced). */
function declaredLength(headers: IncomingMessage["headers"]): bigint | undefined {
  const value = headers["content-length"];
  return typeof value === "string" && /^\d+$/.test(value) ? BigInt(value) : undefined;
}

/**
 * Node validates HTTP framing before emitting request; check the length without coercion.
 * Without a header map no length is declared, so the answer is false.
 * The streaming body reader still enforces `bodyLimit` while it reads.
 */
export function declaredBodyTooLarge(req: IncomingMessage): boolean {
  const headers = requestHeaders(req);
  if (headers === undefined) return false;
  const length = declaredLength(headers);
  return length !== undefined && length > BigInt(bodyLimit(req));
}
/** A request without a header map declares no framing, so this answers false. */
export function hasFramedBody(req: IncomingMessage): boolean {
  const headers = requestHeaders(req);
  if (headers === undefined) return false;
  if (headers["transfer-encoding"] !== undefined) return true;
  const length = declaredLength(headers);
  return length !== undefined && length > 0n;
}
