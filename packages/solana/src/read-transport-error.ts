/** Public diagnostics for read transports. Provider data is never part of the error message. */
export type ReadFailureKind = "transport failure" | "HTTP failure" | "non-JSON response"
  | "invalid response" | "RPC error";

export function safeEndpointHost(endpoint: string): string | null {
  try {
    const url = new URL(endpoint);
    if (url.protocol === "http:" || url.protocol === "https:") return url.host || null;
  } catch { /* invalid endpoint: host unavailable */ }
  return null;
}

export type ProviderBodySummary = "[redacted provider body]" | "[redacted provider body; truncated]";

/**
 * Arbitrary provider prose cannot be proved free of credentials, even after
 * pattern-based scrubbing. Redact it completely; report truncation against
 * a small diagnostic budget, without retaining the sampled text.
 */
export function summarizeProviderBody(body: unknown): ProviderBodySummary | null {
  if (typeof body === "string") {
    return body.length > 160 ? "[redacted provider body; truncated]" : "[redacted provider body]";
  }
  if (Array.isArray(body) || isReadRecord(body) && !(body instanceof Error)) {
    return "[redacted provider body]";
  }
  return null;
}

export class ReadTransportError extends Error {
  public override readonly name: string = "ReadTransportError";
  /** Numeric RPC/HTTP error code; 0 classifies a local failure without a provider code. */
  public readonly code: number;
  public readonly status: number | null;
  public readonly host: string | null;
  /** Bounded, entirely redacted observation of the provider body, if available. */
  public readonly providerBody: ProviderBodySummary | null;
  // Intentionally neither enumerable nor attached as Error.cause: default inspection
  // and serialization must not reveal provider diagnostics.
  readonly #detail: unknown;

  constructor(kind: ReadFailureKind, endpoint: string, options: {
    code?: number;
    status?: number | null;
    debug?: boolean;
    detail?: unknown;
    bodySummary?: ProviderBodySummary | null;
  } = {}) {
    const code = typeof options.code === "number" && Number.isSafeInteger(options.code) ? options.code : 0;
    const status = typeof options.status === "number" && Number.isSafeInteger(options.status) &&
      options.status >= 100 && options.status <= 599 ? options.status : null;
    const host = safeEndpointHost(endpoint);
    super(kind + " (code=" + code + ", status=" + (status ?? "unknown") + ", host=" + (host ?? "unknown") + ")");
    this.code = code;
    this.status = status;
    this.host = host;
    // Only accept literal summaries from the caller; arbitrary strings are
    // never copied. Local transport exceptions have no observed body.
    this.providerBody = options.bodySummary === "[redacted provider body]" ||
      options.bodySummary === "[redacted provider body; truncated]"
      ? options.bodySummary
      : kind === "transport failure" ? null : summarizeProviderBody(options.detail);
    this.#detail = options.debug === true ? options.detail : undefined;
  }

  /** Explicit diagnostic access, available only if the caller opted in. Never log by default. */
  debugDetail(): unknown {
    return this.#detail;
  }

  toJSON(): { code: number; status: number | null; host: string | null } {
    return { code: this.code, status: this.status, host: this.host };
  }
}

export function isReadRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parse a read-only RPC envelope without treating absent/malformed data as a successful result. */
export function readJsonRpcResult(
  payload: unknown,
  expectedId: string | number,
  fail: (kind: ReadFailureKind, code?: number) => never,
): unknown {
  if (!isReadRecord(payload)
    || (payload.jsonrpc !== undefined && payload.jsonrpc !== "2.0")
    || (payload.id !== undefined && payload.id !== expectedId)) {
    return fail("invalid response");
  }
  if (Object.hasOwn(payload, "error")) {
    const error = payload.error;
    if (Object.hasOwn(payload, "result") || !isReadRecord(error)
      || typeof error.code !== "number" || !Number.isSafeInteger(error.code) || typeof error.message !== "string") {
      return fail("invalid response");
    }
    return fail("RPC error", error.code);
  }
  if (!Object.hasOwn(payload, "result") || payload.result === undefined) return fail("invalid response");
  return payload.result;
}
