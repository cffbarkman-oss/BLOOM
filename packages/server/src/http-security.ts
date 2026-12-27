/** Host-supplied security configuration. Forwarding headers never enable HSTS or CORS. */
export interface HttpSecurityOptions {
  /** Enable only when every externally visible request is terminated by a trusted TLS proxy. */
  readonly tlsTerminated?: boolean;
  readonly cors?: {
    /** Exact, serialized HTTP(S) origins. No wildcards, opaque origins, paths or patterns. */
    readonly allowedOrigins: readonly string[];
    /** Off by default; allow credentials only for explicitly configured origins. */
    readonly credentials?: boolean;
  };
}

/** The legacy token document contains one constant stylesheet and static inline SVG.
 * Only the literal stylesheet's bytes are allowed, not arbitrary inline styles.
 * The regression against renderHtmlPage detects drift in the hash.
 */
export const STATIC_DOCUMENT_CSP = "default-src 'none'; script-src 'none'; style-src 'sha256-+c17h3EIZSB9ZZ4VBvc/F4wVbNPLgCHjYLFe5mkeoO8='; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const BASE_HEADERS = Object.freeze({
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "accelerometer=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  "content-security-policy": STATIC_DOCUMENT_CSP,
  // Legacy framing fallback, consistent with frame-ancestors.
  "x-frame-options": "DENY",
});

// No arbitrary requested headers are reflected in preflight replies. These
// are precisely the custom request headers supported by the HTTP adapters.
const REQUEST_HEADERS = new Set(["authorization", "content-type", "idempotency-key"]);
const EXPOSE_HEADERS = "X-Request-Id, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After, WWW-Authenticate, X-Bark-History-Partial, X-Bark-History-Cursor, X-Bark-History-Stale, X-Bark-Chart-Unavailable, X-Bark-History-Unpriced-Trades";

function isCanonicalOrigin(value: unknown): value is string {
  if (typeof value !== "string" || value.includes("*")) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.origin === value;
  } catch {
    return false;
  }
}

export interface HttpSecurity {
  /** No origin or multiple/malformed origin headers must be passed as undefined. */
  headers(origin?: string): Record<string, string>;
  /** Successful headers for an admitted OPTIONS preflight, or null for a denial.
   * The caller supplies methods from the matched route table, not the request. */
  preflight(
    origin: string | undefined,
    requestedMethod: string | undefined,
    requestedHeaders: string | undefined,
    allowedMethods: readonly string[],
  ): Record<string, string> | null;
}

export function createHttpSecurity(options: HttpSecurityOptions = {}): HttpSecurity {
  if (options === null || typeof options !== "object" ||
      (options.tlsTerminated !== undefined && typeof options.tlsTerminated !== "boolean")) {
    throw new Error("invalid HTTP security configuration");
  }
  const cors = options.cors;
  if (cors !== undefined &&
      (cors === null || typeof cors !== "object" ||
       !Array.isArray(cors.allowedOrigins) || !Array.from(cors.allowedOrigins).every(isCanonicalOrigin) ||
       (cors.credentials !== undefined && typeof cors.credentials !== "boolean"))) {
    throw new Error("invalid HTTP CORS configuration");
  }

  // Capture configuration at construction, so a later mutation of a caller's
  // options cannot silently widen the deployed policy.
  const tlsTerminated = options.tlsTerminated === true;
  const origins = new Set(cors?.allowedOrigins ?? []);
  const credentials = cors?.credentials === true;
  const allowsOrigin = (origin: string | undefined): origin is string =>
    typeof origin === "string" && origins.has(origin);

  const headers = (origin?: string): Record<string, string> => ({
    ...BASE_HEADERS,
    vary: "Origin",
    ...(tlsTerminated ? { "strict-transport-security": "max-age=31536000" } : {}),
    ...(allowsOrigin(origin) ? {
      "access-control-allow-origin": origin,
      "access-control-expose-headers": EXPOSE_HEADERS,
      ...(credentials ? { "access-control-allow-credentials": "true" } : {}),
    } : {}),
  });

  return Object.freeze({
    headers,
    preflight(origin, requestedMethod, requestedHeaders, allowedMethods) {
      if (!allowsOrigin(origin) ||
          (requestedMethod !== "GET" && requestedMethod !== "POST") ||
          !allowedMethods.includes(requestedMethod)) return null;
      const names = requestedHeaders === undefined ? [] : requestedHeaders.split(",").map((name) => name.trim().toLowerCase());
      if (names.some((name) => !REQUEST_HEADERS.has(name))) return null;
      return {
        ...headers(origin),
        vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
        "cache-control": "no-store",
        "access-control-allow-methods": requestedMethod,
        ...(names.length === 0 ? {} : { "access-control-allow-headers": [...new Set(names)].join(", ") }),
      };
    },
  } satisfies HttpSecurity);
}
