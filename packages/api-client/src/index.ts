import { contracts, schemas, ReadApiMethods, type ApiError, type Inputs, type Operation, type Outputs } from "./generated.js";
import { schemaProblems } from "./schema.js";
import { apiErrorKind, type ApiErrorKind } from "./read-model.js";

export type * from "./generated.js";
export { readOperationIds } from "./generated.js";
export { schemaProblems, type Schema } from "./schema.js";
export * from "./amount.js";
export * from "./read-model.js";
export * from "./hyperliquid-market-data.js";
export * from "./hl-live-subscriptions.js";
export * from "./hyperliquid-margin-liquidation.js";
export * from "./client-bridge-session.js";

export type FetchTransport = typeof fetch;

export class ApiClientError extends Error {
  override readonly name = "ApiClientError";
  get kind(): ApiErrorKind { return apiErrorKind(this.code); }
  constructor(
    readonly status: number,
    readonly code: ApiError["error"]["code"] | "invalid-response" | "transport-failure",
    readonly requestId: string | null,
  ) {
    // Do not reflect raw response text, credentials, or a transport's exception.
    super("Bark API request failed: " + code);
  }
}

/** setTimeout turns a longer delay into one millisecond. */
const longestTimeoutMs = 2_147_483_647;

/** Release the connection of a response whose body nobody will read. The caller already
 * has its failure, so nothing waits for the cancel or reports that it failed. */
async function discard(response: Response): Promise<void> {
  try { await response.body?.cancel(); } catch { /* The failure is already decided. */ }
}

/** The caller's injected fetch transport supplies any HTTP authentication outside
 * this client; neither constructor nor operations take credentials or signing material.
 * There are no implicit retries, financial effects, or general-purpose write methods.
 *
 * `timeoutMs` bounds one request from the call to the last byte of its body. Reaching it is
 * a "transport-failure" with status 0 before the headers and the received status after them.
 * It does not prove that the server did nothing, so repeat a draft only with its own
 * idempotency key. */
export class BarkApiClient extends ReadApiMethods {
  readonly #base: URL;
  readonly #fetch: FetchTransport;

  constructor(base: string | URL, transport: FetchTransport = globalThis.fetch,
    private readonly timeoutMs = 15_000) {
    super();
    this.#base = new URL(base);
    if ((this.#base.protocol !== "http:" && this.#base.protocol !== "https:") ||
        this.#base.username || this.#base.password || this.#base.search || this.#base.hash ||
        this.#base.pathname !== "/") throw new TypeError("expected a plain HTTP origin");
    if (typeof transport !== "function") throw new TypeError("expected fetch transport");
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > longestTimeoutMs) {
      throw new TypeError("expected a positive timeout in milliseconds");
    }
    this.#fetch = transport;
  }

  override async request<K extends Operation>(operation: K, input: Inputs[NoInfer<K>]): Promise<Outputs[K]> {
    if (!Object.hasOwn(contracts, operation)) throw new TypeError("operation is not available in the read/draft client");
    const contract = contracts[operation];
    if (schemaProblems(contract.input, input, schemas).length) throw new TypeError("invalid client input");
    // The generated closed input schemas reject every undeclared field (including
    // nested secret/seed/signed transaction fields) before serializing or invoking fetch.
    const values = input as { params?: Record<string, string>; query?: Record<string, string | number | readonly string[]>;
      idempotencyKey?: string; body?: unknown };
    if (contract.frontier) {
      // TODO(frontier: F3): quote-specific consent remains unimplemented.
      // TODO(frontier: F5): authoritative claim eligibility remains unimplemented.
      // TODO(frontier: F9): wallet authority/signing remains unimplemented.
      // Never forward effect requests, even to a future server that implements them.
      return { status: 501, error: { code: "frontier-pending", message: "Financial effects are unavailable in this client" } } as Outputs[K];
    }
    const path = contract.path.replace(/\{([^}]+)\}/g, (_match, name: string) => {
      const value = values.params![name]!;
      if (!value.trim() || value === "." || value === "..") throw new TypeError("invalid path parameter");
      try {
        return encodeURIComponent(value);
      } catch {
        // Its only failure is a URIError: half of a surrogate pair has no UTF-8 encoding.
        throw new TypeError("invalid path parameter");
      }
    });
    const url = new URL(path, this.#base);
    for (const [name, value] of Object.entries(values.query ?? {})) {
      if (Array.isArray(value)) for (const element of value) url.searchParams.append(name, element);
      else url.searchParams.set(name, String(value));
    }
    const headers = new Headers({ accept: contract.mime! });
    if (values.idempotencyKey !== undefined) headers.set("Idempotency-Key", values.idempotencyKey);
    if (values.body !== undefined) headers.set("Content-Type", "application/json");
    // One deadline covers the headers and the body. The signal lets a transport release its
    // connection; the race holds even when a transport replaces or ignores that signal.
    const abort = new AbortController();
    let expire!: (reason: Error) => void;
    const expired = new Promise<never>((_resolve, reject) => { expire = reject; });
    const timer = setTimeout(() => {
      expire(new Error("deadline reached"));
      abort.abort();
    }, this.timeoutMs);
    try {
      let pending: Promise<Response> | undefined;
      let response: Response;
      try {
        pending = this.#fetch(url, { method: contract.method, headers, redirect: "error", signal: abort.signal,
          ...(values.body === undefined ? {} : { body: JSON.stringify(values.body) }) });
        response = await Promise.race([pending, expired]);
      } catch {
        // A transport that ignored the signal may still deliver a response nobody will read.
        void pending?.then(discard, () => {});
        throw new ApiClientError(0, "transport-failure", null);
      }
      const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      const invalid = () => new ApiClientError(response.status, "invalid-response", null);
      const refuseUnread = () => { void discard(response); return invalid(); };
      const declared = contract.responses?.[String(response.status)];
      if (!declared || !mime || !Object.hasOwn(declared.content, mime)) throw refuseUnread();
      for (const [name, header] of Object.entries(declared.headers ?? {})) {
        const value = response.headers.get(name);
        if (value === null ? header.required : schemaProblems(header.schema, value, schemas).length !== 0) throw refuseUnread();
      }
      let value: unknown;
      try {
        value = await Promise.race([mime === "application/json" ? response.json() : response.text(), expired]);
      } catch (error) {
        // Only a complete body that is not JSON breaks the contract; every other failure
        // ended the read early. The name also matches an error from another realm.
        if ((error as { readonly name?: unknown } | null | undefined)?.name === "SyntaxError") throw invalid();
        throw new ApiClientError(response.status, "transport-failure", null);
      }
      if (schemaProblems(declared.content[mime]!.schema, value, schemas).length) throw invalid();
      if (!response.ok) {
        // Only a declared status/media/schema can become a typed API error.
        if (schemaProblems(schemas.ApiError!, value, schemas).length) throw invalid();
        const error = (value as ApiError).error;
        throw new ApiClientError(response.status, error.code, error.requestId);
      }
      if (response.status !== contract.status || mime !== contract.mime) throw invalid();
      return value as Outputs[K];
    } finally {
      clearTimeout(timer);
    }
  }
}
