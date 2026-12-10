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
export function setBodyLimit(req: IncomingMessage, bytes: number): void {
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

/** Node validates HTTP framing before emitting request; check the length without coercion. */
export function declaredBodyTooLarge(req: IncomingMessage): boolean {
  const value = req.headers["content-length"];
  return typeof value === "string" && /^\d+$/.test(value) && BigInt(value) > BigInt(bodyLimit(req));
}
export function hasFramedBody(req: IncomingMessage): boolean {
  return req.headers["transfer-encoding"] !== undefined ||
    (typeof req.headers["content-length"] === "string" && /^\d+$/.test(req.headers["content-length"]) &&
      BigInt(req.headers["content-length"]) > 0n);
}
