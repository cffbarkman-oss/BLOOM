import { readRpc, RpcError, type FetchLike } from "@bark/rpc";
import type { Commitment, EventSource } from "../source.js";

/** Endpoint names classify the configured route, not an attestation of its chain. */
export type RpcChainHint = "solana-localnet" | "solana-devnet" | "solana-mainnet" | "solana-unverified";
type Method = "getSignaturesForAddress" | "getTransaction" | "getBlock" | "getSlot" | "getAccountInfo";

/** Conservative relay exclusion, including every subdomain. Not an exhaustive
 * directory of write-capable endpoints. Explicit mainnet opt-in cannot override it. */
const RELAY_DOMAINS = ["jito.wtf", "jito.network", "nextblock.io", "nozomi.pro", "bloxroute.com"];
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function flag(env: NodeJS.ProcessEnv, name: string): boolean {
  const value = env[name];
  if (value === undefined || value === "" || value === "0") return false;
  if (value === "1") return true;
  throw new Error(name + " must be 0 or 1");
}

function endpoint(env: NodeJS.ProcessEnv): { url: string; chain: RpcChainHint } {
  const raw = env.BARK_RPC_URL;
  if (!raw?.trim()) throw new Error("BARK_RPC_URL is required for RpcEventSource");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("Invalid BARK_RPC_URL"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("BARK_RPC_URL must be HTTP(S), without userinfo or fragment");
  }
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (RELAY_DOMAINS.some(domain => host === domain || host.endsWith("." + domain))) {
    throw new Error("RPC relay hosts are not allowed");
  }
  const allowMainnet = flag(env, "BARK_RPC_ALLOW_MAINNET");
  if (LOCAL_HOSTS.has(host)) return { url: url.href, chain: "solana-localnet" };
  if (url.protocol !== "https:") throw new Error("Non-local RPC requires HTTPS");
  if (host === "api.devnet.solana.com" && url.port === "") {
    return { url: url.href, chain: "solana-devnet" };
  }
  if (!allowMainnet) throw new Error("RPC host not allowed without BARK_RPC_ALLOW_MAINNET=1");
  return { url: url.href, chain: host === "api.mainnet-beta.solana.com" && url.port === ""
    ? "solana-mainnet" : "solana-unverified" };
}

export interface RpcEventSourceOptions {
  /** Explicit public address to observe; no identity or venue is inferred. */
  readonly address: string;
  /** Optional separate account snapshots, at the provider's reported context slots. */
  readonly accounts?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchImpl?: FetchLike;
  readonly commitment?: Commitment;
  /** Recent signature window (1–1000), not a complete backfill. Default 50. */
  readonly limit?: number;
  /** Minimum interval between read starts, milliseconds. Default 250. */
  readonly minIntervalMs?: number;
  /** Total attempts per read (1–5). Default 3. */
  readonly maxAttempts?: number;
  /** Initial exponential retry delay, milliseconds. Default 500. */
  readonly backoffMs?: number;
  /** Maximum retry delay, milliseconds. Default 4000. */
  readonly maxBackoffMs?: number;
  /** Deadline for each fetch and response body, milliseconds. Default 10000. */
  readonly timeoutMs?: number;
}

interface RpcEventMetadata {
  readonly synthetic: false;
  readonly source: "rpc";
  readonly chain: RpcChainHint;
  readonly commitment: Commitment;
  readonly slot: number;
  readonly observedAt: string;
}

export interface RpcTransactionEvent extends RpcEventMetadata {
  readonly kind: "transaction";
  readonly signature: string;
  readonly blockTime: number | null;
  /** Only a position reported by the block's signatures, never a guessed zero. */
  readonly transactionIndex?: number;
  readonly staticAccountKeys: readonly string[];
  /** Reported metadata only; not independently reconciled execution or settlement. */
  readonly execution: "reported-success" | "reported-failure" | "unknown";
  /** The provider's reported format, present only when reported; absence is not "legacy". */
  readonly transactionVersion?: RpcTransactionVersion;
}

/** Formats requested with maxSupportedTransactionVersion 1. Anything else is an explicit gap. */
export type RpcTransactionVersion = "legacy" | 0 | 1;
const READ_TRANSACTION_VERSION = 1;

export interface RpcAccountEvent extends RpcEventMetadata {
  readonly kind: "account";
  readonly address: string;
  readonly owner: string;
  readonly executable: boolean;
  /** Undecoded account bytes. Do not persist as a synthetic fixture. */
  readonly dataBase64: string;
}

export type RpcEvent = RpcTransactionEvent | RpcAccountEvent;
type PublicError = ReturnType<RpcError["toJSON"]>;

interface IntervalMetadata {
  readonly chain: RpcChainHint;
  readonly commitment: Commitment;
}

export interface RpcUnknownInterval extends IntervalMetadata {
  readonly from: number;
  readonly to: number;
  readonly status: "unknown";
}

/** Nullable endpoints mean the failed read did not establish a slot interval. */
export interface RpcUnavailableInterval extends IntervalMetadata {
  readonly from: number | null;
  readonly to: number | null;
  readonly status: "unavailable";
  readonly method: Method;
  readonly reason: "read-failed" | "invalid-response" | "missing-result" | "inconsistent-observation" | "unsupported-version";
  readonly error: PublicError | null;
}

export interface RpcSourceStatus extends IntervalMetadata {
  readonly refreshedAt: string | null;
  readonly headSlot: number | null;
  readonly signatureWindow: { readonly from: number; readonly to: number } | null;
  readonly coverage: "partial" | "unknown";
  readonly unknownExtent: true;
  readonly gaps: readonly (RpcUnknownInterval | RpcUnavailableInterval)[];
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const slot = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const time = (value: unknown): value is number | null =>
  value === null || (slot(value) && value > 0 && Number.isFinite(new Date(value * 1000).getTime()));
// Public identifiers are kept as supplied (the offline fixtures use synthetic labels).
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value);
const identifiers = (value: unknown, max: number): value is string[] => {
  if (!Array.isArray(value) || value.length > max) return false;
  // `every` skips missing entries, but an omitted observation address is invalid.
  for (let index = 0; index < value.length; index++) {
    if (!Object.hasOwn(value, index) || !identifier(value[index])) return false;
  }
  return true;
};
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function integer(name: string, value: number, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(name + " out of range");
  }
  return value;
}

type ResultFailureReason = Exclude<RpcUnavailableInterval["reason"], "read-failed">;
class ResultFailure extends Error {
  constructor(readonly reason: ResultFailureReason, readonly at: number | null = null) { super(reason); }
}
const invalid = (): never => { throw new ResultFailure("invalid-response"); };

interface SignatureRow {
  signature: string;
  slot: number;
  blockTime: number | null;
  failed: boolean;
}

function signatures(value: unknown, limit: number, commitment: Commitment): SignatureRow[] {
  if (!Array.isArray(value) || value.length > limit) return invalid();
  const seen = new Set<string>();
  return value.map((row: unknown) => {
    if (!record(row) || !identifier(row.signature) || !slot(row.slot) ||
        !time(row.blockTime ?? null) || !Object.hasOwn(row, "err") ||
        seen.has(row.signature) ||
        (row.confirmationStatus != null && row.confirmationStatus !== "finalized" &&
          !(commitment === "confirmed" && row.confirmationStatus === "confirmed"))) return invalid();
    seen.add(row.signature);
    return { signature: row.signature, slot: row.slot, blockTime: (row.blockTime ?? null) as number | null,
      failed: row.err !== null };
  });
}

const versions: readonly unknown[] = ["legacy", 0, 1] satisfies readonly RpcTransactionVersion[];

type TransactionFact = Pick<RpcTransactionEvent, "blockTime" | "staticAccountKeys" | "execution" | "transactionVersion">;
function transaction(value: unknown, row: SignatureRow): TransactionFact {
  if (value === null) throw new ResultFailure("missing-result");
  // Check the reported format before reading any field: a format this reader does not
  // know is an explicit skip, never parsed as if it were legacy or v0.
  if (record(value) && Object.hasOwn(value, "version") && !versions.includes(value.version)) {
    throw new ResultFailure("unsupported-version");
  }
  if (!record(value) || !slot(value.slot) || !time(value.blockTime) ||
      !record(value.transaction) || !identifiers(value.transaction.signatures, 256) ||
      !record(value.transaction.message) || !identifiers(value.transaction.message.accountKeys, 1024) ||
      (value.meta !== null && (!record(value.meta) || !Object.hasOwn(value.meta, "err")))) return invalid();
  const execution = value.meta === null ? "unknown" : value.meta.err === null ? "reported-success" : "reported-failure";
  if (value.slot !== row.slot || value.transaction.signatures[0] !== row.signature ||
      (row.blockTime !== null && value.blockTime !== null && row.blockTime !== value.blockTime) ||
      (execution !== "unknown" && row.failed !== (execution === "reported-failure"))) {
    throw new ResultFailure("inconsistent-observation");
  }
  return { blockTime: value.blockTime, staticAccountKeys: value.transaction.message.accountKeys, execution,
    ...(Object.hasOwn(value, "version") ? { transactionVersion: value.version as RpcTransactionVersion } : {}) };
}

function positions(value: unknown, wanted: ReadonlySet<string>): Map<string, number> {
  if (value === null) throw new ResultFailure("missing-result");
  if (!record(value) || !identifiers(value.signatures, 50_000)) return invalid();
  const result = new Map<string, number>();
  const seen = new Set<string>();
  for (const [index, signature] of value.signatures.entries()) {
    if (seen.has(signature)) return invalid();
    seen.add(signature);
    // Retain only the positions needed for this recent-window poll.
    if (wanted.has(signature)) result.set(signature, index);
  }
  return result;
}

type AccountFact = Pick<RpcAccountEvent, "slot" | "owner" | "executable" | "dataBase64">;
function account(value: unknown): AccountFact {
  if (!record(value) || !record(value.context) || !slot(value.context.slot)) return invalid();
  if (value.value === null) throw new ResultFailure("missing-result", value.context.slot);
  if (!record(value.value) || !identifier(value.value.owner) || typeof value.value.executable !== "boolean" ||
      !Array.isArray(value.value.data) || value.value.data.length !== 2 || value.value.data[1] !== "base64" ||
      typeof value.value.data[0] !== "string" || value.value.data[0].length > 14_000_000) {
    throw new ResultFailure("invalid-response", value.context.slot);
  }
  const data = value.value.data[0];
  // Buffer's decoder is permissive: round-trip requires the actual canonical wire data.
  if (Buffer.from(data, "base64").toString("base64") !== data) throw new ResultFailure("invalid-response", value.context.slot);
  return { slot: value.context.slot, owner: value.value.owner, executable: value.value.executable, dataBase64: data };
}

type ReadResult<T> = { ok: true; value: T } | {
  ok: false; reason: RpcUnavailableInterval["reason"]; error: PublicError | null; at: number | null;
};

/** Explicitly opt-in, bounded, read-only ingestion snapshot.
 * Real/provider-shaped observations are not FixtureEvents: projectEvents stays
 * synthetic-only until the source, identity, completeness and use policies are qualified (Q09).
 */
export class RpcEventSource implements EventSource<RpcEvent, false> {
  readonly #commitment: Commitment;
  readonly #chain: RpcChainHint;
  get synthetic(): false { return false; }
  get commitment(): Commitment { return this.#commitment; }
  get chain(): RpcChainHint { return this.#chain; }
  readonly #url: string;
  readonly #address: string;
  readonly #accounts: readonly string[];
  readonly #fetchImpl: FetchLike;
  readonly #limit: number;
  readonly #minIntervalMs: number;
  readonly #maxAttempts: number;
  readonly #backoffMs: number;
  readonly #maxBackoffMs: number;
  readonly #timeoutMs: number;
  #lastStart: number | undefined;
  #inFlight: Promise<void> | undefined;
  #events: RpcEvent[] = [];
  #status: RpcSourceStatus;

  constructor(options: RpcEventSourceOptions) {
    const env = options.env ?? process.env;
    const configured = endpoint(env);
    this.#url = configured.url;
    this.#chain = configured.chain;
    const allowConfirmed = flag(env, "BARK_RPC_ALLOW_CONFIRMED");
    this.#commitment = options.commitment ?? "finalized";
    if (this.#commitment !== "finalized" && !(this.#commitment === "confirmed" && allowConfirmed)) {
      throw new Error("RPC commitment requires finalized or explicit BARK_RPC_ALLOW_CONFIRMED=1");
    }
    if (!identifier(options.address)) throw new Error("RPC source requires a public address");
    this.#address = options.address;
    const accounts = options.accounts ?? [];
    if (!identifiers(accounts, 64) || new Set(accounts).size !== accounts.length) throw new Error("Invalid RPC account list");
    this.#accounts = [...accounts];
    this.#fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.#limit = integer("limit", options.limit ?? 50, 1, 1000);
    this.#minIntervalMs = integer("minIntervalMs", options.minIntervalMs ?? 250, 0, 60_000);
    this.#maxAttempts = integer("maxAttempts", options.maxAttempts ?? 3, 1, 5);
    this.#backoffMs = integer("backoffMs", options.backoffMs ?? 500, 0, 60_000);
    this.#maxBackoffMs = integer("maxBackoffMs", options.maxBackoffMs ?? 4000, this.#backoffMs, 60_000);
    this.#timeoutMs = integer("timeoutMs", options.timeoutMs ?? 10_000, 1, 60_000);
    this.#status = {
      chain: this.#chain, commitment: this.#commitment, refreshedAt: null, headSlot: null,
      signatureWindow: null, coverage: "unknown", unknownExtent: true, gaps: [],
    };
  }

  read(): readonly RpcEvent[] { return structuredClone(this.#events); }
  status(): RpcSourceStatus { return structuredClone(this.#status); }

  /** Coalesce overlapping refreshes, publish a detached snapshot only when the round ends. */
  refresh(): Promise<void> {
    this.#inFlight ??= this.#poll().finally(() => { this.#inFlight = undefined; });
    return this.#inFlight;
  }

  async #request<T>(method: Method, params: unknown[], parse: (value: unknown) => T): Promise<ReadResult<T>> {
    let failure: Extract<ReadResult<T>, { ok: false }> = { ok: false, reason: "read-failed", error: null, at: null };
    for (let attempt = 0; attempt < this.#maxAttempts; attempt++) {
      if (attempt !== 0) await sleep(Math.min(this.#maxBackoffMs, this.#backoffMs * 2 ** (attempt - 1)));
      // Monotonic time; also enforce the interval across refreshes and retries.
      if (this.#lastStart !== undefined) {
        let remaining = this.#minIntervalMs - (performance.now() - this.#lastStart);
        while (remaining > 0) {
          await sleep(Math.ceil(remaining));
          remaining = this.#minIntervalMs - (performance.now() - this.#lastStart);
        }
      }
      this.#lastStart = performance.now();
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new RpcError("transport failure", this.#url));
          }, this.#timeoutMs);
        });
        const result = await Promise.race([
          readRpc({ url: this.#url, fetchImpl: this.#fetchImpl, signal: controller.signal }, method, params),
          deadline,
        ]);
        return { ok: true, value: parse(result) };
      } catch (error) {
        failure = error instanceof ResultFailure
          ? { ok: false, reason: error.reason, at: error.at, error: null }
          : { ok: false, reason: "read-failed", at: null,
              error: (error instanceof RpcError ? error : new RpcError("transport failure", this.#url)).toJSON() };
      } finally {
        clearTimeout(timer);
      }
    }
    return failure;
  }

  async #poll(): Promise<void> {
    const events: RpcEvent[] = [];
    const gaps: (RpcUnknownInterval | RpcUnavailableInterval)[] = [];
    const scope = { chain: this.#chain, commitment: this.#commitment };
    const config = { commitment: this.#commitment };
    const unavailable = (method: Method, failure: Extract<ReadResult<unknown>, { ok: false }>, at: number | null = failure.at) => {
      gaps.push({ ...scope, from: at, to: at, status: "unavailable", method, reason: failure.reason, error: failure.error });
    };
    const metadata = (at: number): RpcEventMetadata => ({
      ...scope, synthetic: false, source: "rpc", slot: at, observedAt: new Date().toISOString(),
    });

    const head = await this.#request("getSlot", [config], value => slot(value) ? value : invalid());
    if (!head.ok) unavailable("getSlot", head);
    const list = await this.#request("getSignaturesForAddress", [this.#address, { ...config, limit: this.#limit }],
      value => signatures(value, this.#limit, this.#commitment));
    let signatureWindow: RpcSourceStatus["signatureWindow"] = null;
    if (!list.ok) {
      unavailable("getSignaturesForAddress", list);
    } else {
      const slots = [...new Set(list.value.map(row => row.slot))].sort((a, b) => a - b);
      if (slots.length > 0) signatureWindow = { from: slots[0]!, to: slots[slots.length - 1]! };
      for (let index = 1; index < slots.length; index++) {
        const previous = slots[index - 1]!, current = slots[index]!;
        if (current - previous > 1) gaps.push({ ...scope, from: previous + 1, to: current - 1, status: "unknown" });
      }
      const wantedBySlot = new Map<number, Set<string>>();
      for (const row of list.value) {
        let wanted = wantedBySlot.get(row.slot);
        if (!wanted) wantedBySlot.set(row.slot, wanted = new Set());
        wanted.add(row.signature);
      }
      const blocks = new Map<number, ReadResult<Map<string, number>>>();
      for (const row of list.value) {
        const read = await this.#request("getTransaction", [row.signature, { ...config, encoding: "json", maxSupportedTransactionVersion: READ_TRANSACTION_VERSION }],
          value => transaction(value, row));
        if (!read.ok) {
          unavailable("getTransaction", read, row.slot);
          continue;
        }
        let block = blocks.get(row.slot);
        if (block === undefined) {
          block = await this.#request("getBlock", [row.slot, {
            ...config, transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion: READ_TRANSACTION_VERSION,
          }], value => positions(value, wantedBySlot.get(row.slot)!));
          blocks.set(row.slot, block);
          if (!block.ok) unavailable("getBlock", block, row.slot);
        }
        const index = block.ok ? block.value.get(row.signature) : undefined;
        if (block.ok && index === undefined) {
          unavailable("getBlock", { ok: false, at: row.slot, reason: "inconsistent-observation", error: null });
        }
        events.push({ ...metadata(row.slot), kind: "transaction", signature: row.signature, ...read.value,
          ...(index === undefined ? {} : { transactionIndex: index }) });
      }
    }

    for (const address of this.#accounts) {
      const read = await this.#request("getAccountInfo", [address, { ...config, encoding: "base64" }], account);
      if (!read.ok) unavailable("getAccountInfo", read);
      else events.push({ ...metadata(read.value.slot), kind: "account", address, ...read.value });
    }
    // Stable slot order, then reported positions when both are available within a slot.
    // Ordering unknown positions by identity is deterministic display order, not chain position.
    events.sort((a, b) => a.slot - b.slot ||
      ((a.kind === "transaction" ? a.transactionIndex : undefined) ?? Number.MAX_SAFE_INTEGER) -
      ((b.kind === "transaction" ? b.transactionIndex : undefined) ?? Number.MAX_SAFE_INTEGER) ||
      compareText(a.kind === "transaction" ? a.signature : a.address, b.kind === "transaction" ? b.signature : b.address));
    this.#events = events;
    this.#status = {
      ...scope, refreshedAt: new Date().toISOString(), headSlot: head.ok ? head.value : null, signatureWindow,
      coverage: list.ok ? "partial" : "unknown", unknownExtent: true, gaps,
    };
  }
}

function compareText(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
