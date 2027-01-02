import { readRpc, RpcError, type FetchLike } from "@bark/rpc";
import { isReadRecord, readJsonRpcResult } from "@bark/solana";
import {
  ACCOUNT_SLICE, accountsReply, balanceReply, BalanceReplyError, balanceSnapshot, bankClock, chooseAccounts, CLOCK_SYSVAR,
  frozen, genesisChain, isPublicAddress, ownedAccountsReply, staleReasons, TOKEN_PROGRAM_IDS,
  type BalanceFailureReason, type BalanceGap, type BalanceReadMethod, type BankAccount, type BankRead,
  type LiveBalanceSnapshot, type LiveBalanceView, type TokenProgram,
} from "../projection-live-balances.js";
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

/** Finalized unless the caller asks for confirmed and the environment opts in to it. */
function admittedCommitment(env: NodeJS.ProcessEnv, requested: Commitment | undefined): Commitment {
  const allowConfirmed = flag(env, "BARK_RPC_ALLOW_CONFIRMED");
  const commitment = requested ?? "finalized";
  if (commitment !== "finalized" && !(commitment === "confirmed" && allowConfirmed)) {
    throw new Error("RPC commitment requires finalized or explicit BARK_RPC_ALLOW_CONFIRMED=1");
  }
  return commitment;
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
}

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

type TransactionFact = Pick<RpcTransactionEvent, "blockTime" | "staticAccountKeys" | "execution">;
function transaction(value: unknown, row: SignatureRow): TransactionFact {
  if (value === null) throw new ResultFailure("missing-result");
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
  return { blockTime: value.blockTime, staticAccountKeys: value.transaction.message.accountKeys, execution };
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
    this.#commitment = admittedCommitment(env, options.commitment);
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
        const read = await this.#request("getTransaction", [row.signature, { ...config, encoding: "json", maxSupportedTransactionVersion: READ_VERSION }],
          value => transaction(supportedVersion(value), row));
        if (!read.ok) {
          unavailable("getTransaction", read, row.slot);
          continue;
        }
        let block = blocks.get(row.slot);
        if (block === undefined) {
          block = await this.#request("getBlock", [row.slot, {
            ...config, transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion: READ_VERSION,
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

/** Reads ask for v1: with 0 the provider answers every v1 transaction with -32015, a silent miss. */
const READ_VERSION = 1;
/** Formats whose JSON shape this reader knows. An unreported version keeps the earlier behaviour. */
const READ_FORMATS: readonly unknown[] = ["legacy", 0, 1];

/** A reported format this reader does not know is an explicit gap, never parsed as legacy or v0. */
function supportedVersion(value: unknown): unknown {
  if (record(value) && Object.hasOwn(value, "version") && !READ_FORMATS.includes(value.version)) {
    throw new ResultFailure("unsupported-version");
  }
  return value;
}

/** The methods the balance port sends. Anything else is refused before the transport is called. */
const BALANCE_READS: readonly BalanceReadMethod[] = ["getGenesisHash", "getBalance", "getTokenAccountsByOwner", "getMultipleAccounts"];

/** Keep the digits of a whole number that a JavaScript number would round: a u64 has at most 20 of them. */
function exactInteger(_key: string, value: unknown, context?: { source?: string }): unknown {
  return typeof value === "number" && !Number.isSafeInteger(value) && context?.source !== undefined && /^[0-9]{16,20}$/.test(context.source)
    ? BigInt(context.source) : value;
}

/**
 * The reply text, up to `maxBytes`. An abort closes the connection through our own reader: Node's fetch
 * can forget its signal once the headers are in. A cut-off body is never returned as a whole one.
 */
async function boundedText(response: Awaited<ReturnType<FetchLike>>, maxBytes: number, signal: AbortSignal): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) throw new BalanceReplyError("response-too-large");
    return text;
  }
  const reader = response.body.getReader();
  const cancel = (): void => { reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return new TextDecoder().decode(Buffer.concat(chunks));
      size += value.length;
      if (size > maxBytes) {
        cancel();
        throw new BalanceReplyError("response-too-large");
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/**
 * Read-only request port of the balance feed. `readRpc` in `@bark/rpc` admits only the history reads,
 * so the balance reads have an exact allow-list of their own here. The other rules are the same: no
 * redirect, and a reply must name this request. Errors carry the host and code, never the URL or
 * the provider's text.
 */
export async function readBalanceRpc(
  options: { readonly url: string; readonly fetchImpl: FetchLike; readonly id: number; readonly maxBytes: number; readonly signal: AbortSignal },
  method: string, params: readonly unknown[],
): Promise<unknown> {
  if (!(BALANCE_READS as readonly string[]).includes(method)) throw new Error("RPC method not allowed");
  const { url, fetchImpl, id, maxBytes, signal } = options;
  signal.throwIfAborted();
  const response = await fetchImpl(url, {
    method: "POST", headers: { "content-type": "application/json" }, redirect: "error", signal,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const { status } = response;
  if (!response.ok) {
    // An unread body keeps its connection, and a provider that answers 429 answers many of them.
    response.body?.cancel().catch(() => {});
    throw new RpcError("HTTP failure", url, { code: status, status });
  }
  const text = await boundedText(response, maxBytes, signal);
  let payload: unknown;
  try { payload = JSON.parse(text, exactInteger); } catch { throw new BalanceReplyError("invalid-response"); }
  if (!isReadRecord(payload) || payload.jsonrpc !== "2.0" || payload.id !== id) throw new BalanceReplyError("invalid-response");
  return readJsonRpcResult(payload, id, (kind, code) => {
    throw kind === "RPC error" ? new RpcError(kind, url, { code, status }) : new BalanceReplyError("invalid-response");
  });
}

/** The node has not reached the slot the read asked for. */
const MIN_SLOT_NOT_REACHED = -32_016;
/** The request is refused, or the node does not index this key (-32010): asking again gives the same answer. */
const REFUSED_CODES: readonly number[] = [-32_600, -32_601, -32_602, -32_010];

interface FailedRead { readonly ok: false; readonly reason: BalanceFailureReason; readonly error: PublicError | null; readonly retry: boolean }
type BalanceReadResult<T> = { readonly ok: true; readonly value: T } | FailedRead;

function failedRead(error: unknown, url: string): FailedRead {
  if (error instanceof BalanceReplyError) {
    return { ok: false, reason: error.reason, error: null, retry: error.reason !== "response-too-large" && error.reason !== "wrong-cluster" };
  }
  const known = error instanceof RpcError ? error : new RpcError("transport failure", url);
  const status = known.status ?? 0;
  const refused = REFUSED_CODES.includes(known.code) || (status >= 400 && status < 500 && status !== 408 && status !== 429);
  return { ok: false, reason: known.code === MIN_SLOT_NOT_REACHED ? "node-behind" : "read-failed", error: known.toJSON(), retry: !refused };
}

/** Rejects when `signal` aborts, so that a transport that ignores its signal cannot hold a round. */
function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => { reject(signal.reason); }, { once: true });
  });
}

/** Wait, but not past an abort. */
async function pause(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (ms <= 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([new Promise<void>(resolve => { timer = setTimeout(resolve, ms); }), aborted(signal)]); }
  finally { clearTimeout(timer); }
}

/** `getMultipleAccounts` takes at most 100 addresses. */
const BANK_CHUNK = 100;
/** Tries to get the chunks of a larger wallet from one bank before the slots are published as they are. */
const BANK_TRIES = 3;

export interface LiveBalanceFeedOptions {
  /** `BARK_RPC_URL` and its flags, as for `RpcEventSource`. A mainnet endpoint is always refused. */
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchImpl?: FetchLike;
  readonly commitment?: Commitment;
  /** Token accounts read per round (1-1000). More than that is a gap in the snapshot. Default 300. */
  readonly maxTokenAccounts?: number;
  /** Minimum time between two round starts, milliseconds. Default 1000. */
  readonly minIntervalMs?: number;
  /** Total attempts per read (1-5). Default 3. */
  readonly maxAttempts?: number;
  /** Initial exponential retry delay, milliseconds. Default 500. */
  readonly backoffMs?: number;
  /** Maximum retry delay, milliseconds. Default 4000. */
  readonly maxBackoffMs?: number;
  /** Deadline for each request and its body, milliseconds. Default 10000. */
  readonly timeoutMs?: number;
  /** Largest reply read, bytes. Default 4 MiB. */
  readonly maxResponseBytes?: number;
  /** Age at which a snapshot stops being live, milliseconds. Default 30000. */
  readonly staleAfterMs?: number;
  /** How far the bank clock may trail the local clock, milliseconds. Default 120000. */
  readonly maxBankLagMs?: number;
  /** Unix time in milliseconds. Default `Date.now`. */
  readonly now?: () => number;
}

export type LiveBalanceListener = (view: LiveBalanceView) => void;

/** What one round found. `genesisHash` null: the cluster was not admitted, and no address was sent. */
interface BalanceRound {
  readonly genesisHash: string | null;
  /** The newest slot used from this chain so far, by any of the reads. */
  readonly bankSlot: number;
  readonly snapshot: LiveBalanceSnapshot | null;
  readonly failure: BalanceGap | null;
}

/**
 * Live SOL, SPL Token and Token-2022 balances of the connected wallet's public address, on devnet or
 * localnet. Read-only: four allow-listed reads, no key, no signature, no transaction.
 *
 * One round, started by `refresh()`:
 * 1. `getGenesisHash`. Nothing else is asked, and the address is not sent, unless the cluster is devnet
 *    or a local validator. It runs in every round: an endpoint can change behind its URL.
 * 2. `getBalance` and, per token program, `getTokenAccountsByOwner`, together: what does the wallet hold?
 * 3. `getMultipleAccounts` of the wallet, the Clock, those token accounts and all their mints. That is one
 *    bank, so amounts, freeze states, fees and decimals all hold at one slot. The first replies only stand
 *    in for accounts this read did not return, and then the snapshot says so.
 *
 * The host decides when to refresh; there is no timer. Overlapping calls share one round. `read()` never
 * calls the network. A failed round keeps the last snapshot as `stale`; it never becomes a zero.
 *
 * It keeps one snapshot, in memory only, for the viewed address. `view()` drops it at once.
 */
export class LiveBalanceFeed {
  readonly #url: string;
  readonly #loopback: boolean;
  readonly #commitment: Commitment;
  readonly #fetchImpl: FetchLike;
  readonly #now: () => number;
  readonly #limits: { readonly [Name in "maxTokenAccounts" | "minIntervalMs" | "maxAttempts" | "backoffMs" | "maxBackoffMs"
    | "timeoutMs" | "maxResponseBytes" | "staleAfterMs" | "maxBankLagMs"]: number };
  readonly #listeners = new Set<LiveBalanceListener>();
  #address: string | null = null;
  #snapshot: LiveBalanceSnapshot | null = null;
  #failure: BalanceGap | null = null;
  /** The round under way. Only this one may publish. */
  #round: { readonly controller: AbortController; readonly done: Promise<void> } | undefined;
  /** The cluster of the last admitted round, with the newest slot used from it. */
  #cluster: { readonly genesisHash: string; readonly bankSlot: number } | undefined;
  #lastStart: number | undefined;
  #requestId = 0;

  constructor(options: LiveBalanceFeedOptions = {}) {
    const env = options.env ?? process.env;
    const configured = endpoint(env);
    if (configured.chain === "solana-mainnet") throw new Error("Live balances are read from devnet or localnet only");
    this.#url = configured.url;
    this.#loopback = configured.chain === "solana-localnet";
    this.#commitment = admittedCommitment(env, options.commitment);
    this.#fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.#now = options.now ?? Date.now;
    const backoffMs = integer("backoffMs", options.backoffMs ?? 500, 0, 60_000);
    this.#limits = {
      maxTokenAccounts: integer("maxTokenAccounts", options.maxTokenAccounts ?? 300, 1, 1_000),
      minIntervalMs: integer("minIntervalMs", options.minIntervalMs ?? 1_000, 0, 60_000),
      maxAttempts: integer("maxAttempts", options.maxAttempts ?? 3, 1, 5),
      backoffMs,
      maxBackoffMs: integer("maxBackoffMs", options.maxBackoffMs ?? Math.max(4_000, backoffMs), backoffMs, 60_000),
      timeoutMs: integer("timeoutMs", options.timeoutMs ?? 10_000, 1, 60_000),
      maxResponseBytes: integer("maxResponseBytes", options.maxResponseBytes ?? 4_194_304, 1_024, 67_108_864),
      staleAfterMs: integer("staleAfterMs", options.staleAfterMs ?? 30_000, 1, 3_600_000),
      maxBankLagMs: integer("maxBankLagMs", options.maxBankLagMs ?? 120_000, 1, 3_600_000),
    };
  }

  /**
   * View another wallet, or none (null). The shown balances are dropped and the running round is
   * cancelled before this returns: a late reply for the previous address cannot be published.
   * An address that is not base58 of 32 bytes throws and changes nothing. A subscriber that throws
   * makes this throw too, after the switch.
   */
  view(address: string | null): void {
    if (address !== null && !isPublicAddress(address)) throw new TypeError("Live balances need a base58 public address or null");
    if (address === this.#address) return;
    const round = this.#round;
    this.#round = undefined;
    this.#address = address;
    this.#snapshot = null;
    this.#failure = null;
    round?.controller.abort();
    this.#publish();
  }

  /** The viewed wallet's balances as they stand now. The snapshot is frozen and shared, not copied. */
  read(): LiveBalanceView {
    const address = this.#address, snapshot = this.#snapshot, failure = this.#failure;
    if (address === null) return { status: "idle", address };
    if (snapshot === null) return failure === null ? { status: "loading", address } : { status: "unavailable", address, failure };
    const reasons = staleReasons(snapshot, failure !== null, this.#now(), this.#limits);
    return reasons.length === 0 ? { status: "live", address, snapshot } : { status: "stale", address, snapshot, reasons, failure };
  }

  /**
   * Call `listener` now, and again after every `view()` and every finished round. Growing old is not
   * an event: `read()` checks the age. Returns the function that ends the subscription.
   */
  subscribe(listener: LiveBalanceListener): () => void {
    if (typeof listener !== "function" || this.#listeners.has(listener)) throw new Error("Invalid balance subscription");
    listener(this.read());
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  /**
   * Read the viewed wallet once. Resolves when the round has been published or was cancelled by
   * `view()`; failed reads are in `read()`, not thrown. It rejects only if a subscriber threw or `now`
   * gave no valid time.
   */
  refresh(): Promise<void> {
    if (this.#round) return this.#round.done;
    const address = this.#address;
    if (address === null) return Promise.resolve();
    const controller = new AbortController();
    // Starts on a later microtask: #round has to be set before the round can end.
    const done = Promise.resolve().then(() => this.#poll(address, controller.signal)).then(
      found => { if (this.#round === round) this.#finish(found); },
      (error: unknown) => {
        if (this.#round !== round) return;
        this.#round = undefined;
        throw error;
      },
    );
    const round = { controller, done };
    this.#round = round;
    return done;
  }

  #finish(found: BalanceRound): void {
    this.#round = undefined;
    if (found.genesisHash !== null) {
      // Another chain answers now, for example a reset local validator: the old balances are not on it.
      if (this.#cluster !== undefined && this.#cluster.genesisHash !== found.genesisHash) this.#snapshot = null;
      this.#cluster = { genesisHash: found.genesisHash, bankSlot: found.bankSlot };
    }
    if (found.snapshot !== null) this.#snapshot = found.snapshot;
    this.#failure = found.failure;
    this.#publish();
  }

  #publish(): void {
    let failed = false;
    for (const listener of [...this.#listeners]) {
      if (!this.#listeners.has(listener)) continue;
      // Read per listener: one that calls view() must not leave the next with the dropped wallet.
      try { listener(this.read()); } catch { failed = true; }
    }
    if (failed) throw new Error("Balance view updated; a subscriber failed");
  }

  async #read<T>(signal: AbortSignal, method: BalanceReadMethod, params: readonly unknown[], parse: (value: unknown) => T): Promise<BalanceReadResult<T>> {
    const { maxAttempts, backoffMs, maxBackoffMs, timeoutMs, maxResponseBytes } = this.#limits;
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted();
      const request = new AbortController();
      const stop = (): void => { request.abort(); };
      signal.addEventListener("abort", stop, { once: true });
      const timer = setTimeout(stop, timeoutMs);
      let failure: FailedRead;
      try {
        const options = { url: this.#url, fetchImpl: this.#fetchImpl, id: ++this.#requestId, maxBytes: maxResponseBytes, signal: request.signal };
        return { ok: true, value: parse(await Promise.race([readBalanceRpc(options, method, params), aborted(request.signal)])) };
      } catch (error) {
        signal.throwIfAborted();
        failure = failedRead(error, this.#url);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
      if (!failure.retry || attempt >= maxAttempts) return failure;
      await pause(Math.min(maxBackoffMs, backoffMs * 2 ** (attempt - 1)), signal);
    }
  }

  async #poll(address: string, signal: AbortSignal): Promise<BalanceRound> {
    const { minIntervalMs, maxTokenAccounts } = this.#limits;
    // Clamped, so a local clock that jumps cannot hold a round for longer than the interval.
    if (this.#lastStart !== undefined) await pause(Math.min(minIntervalMs, this.#lastStart + minIntervalMs - this.#now()), signal);
    this.#lastStart = this.#now();

    const cluster = await this.#read(signal, "getGenesisHash", [], value => genesisChain(value, this.#loopback));
    if (!cluster.ok) return { genesisHash: null, bankSlot: 0, snapshot: null, failure: gap("cluster", "getGenesisHash", cluster) };
    const { genesisHash, chain } = cluster.value;
    // Never go back: ask for a bank at least as new as the newest one used from this chain.
    const floor = this.#cluster?.genesisHash === genesisHash ? this.#cluster.bankSlot : 0;
    const observedAt = new Date(this.#now()).toISOString();

    const list = (program: TokenProgram) => this.#read(signal, "getTokenAccountsByOwner",
      [address, { programId: TOKEN_PROGRAM_IDS[program] }, { ...this.#from(floor), encoding: "base64", dataSlice: ACCOUNT_SLICE }],
      value => ownedAccountsReply(value, program, address, floor));
    const [quick, classic, extended] = await Promise.all([
      this.#read(signal, "getBalance", [address, this.#from(floor)], value => balanceReply(value, floor)),
      list("spl-token"), list("token-2022"),
    ]);
    const lists = [classic, extended].flatMap(read => read.ok ? [read.value] : []);
    const { chosen, omitted } = chooseAccounts(lists.flatMap(read => read.accounts), maxTokenAccounts);
    const newest = Math.max(floor, quick.ok ? quick.value.slot : 0, ...lists.map(read => read.slot));
    const wanted = [...new Set([address, CLOCK_SYSVAR, ...chosen.map(row => row.address), ...chosen.flatMap(row => row.mint ?? [])])];
    const { bank, bankSlot, gaps: missed } = await this.#bank(wanted, newest, signal);

    const gaps: BalanceGap[] = [
      // The bank read holds the wallet itself, so a failed getBalance alone hides nothing.
      ...(quick.ok || bank !== null ? [] : [gap("sol", "getBalance", quick)]),
      ...(classic.ok ? [] : [gap("spl-token", "getTokenAccountsByOwner", classic)]),
      ...(extended.ok ? [] : [gap("token-2022", "getTokenAccountsByOwner", extended)]),
      ...missed,
      ...(omitted === 0 ? [] : [gap("token-accounts", "getTokenAccountsByOwner", { reason: "too-many-accounts", error: null }, omitted)]),
    ];
    const snapshot = balanceSnapshot({ address, chain, genesisHash, commitment: this.#commitment, observedAt,
      quick: quick.ok ? quick.value : null, listSlots: lists.map(read => read.slot), listed: chosen, bank, gaps });
    // `newest` counts even without a bank read, because the first replies are published then.
    return { genesisHash, bankSlot: Math.max(newest, bankSlot), snapshot, failure: snapshot === null ? gaps[0] ?? null : null };
  }

  #from(minSlot: number): { readonly commitment: Commitment; readonly minContextSlot?: number } {
    return { commitment: this.#commitment, ...(minSlot > 0 ? { minContextSlot: minSlot } : {}) };
  }

  /**
   * Read `addresses` from one bank. A wallet with more accounts than one request takes is read in
   * chunks, side by side. Chunks from different slots are read again. The first chunk holds the wallet
   * and the Clock: without it there is no bank read (null).
   */
  async #bank(addresses: readonly string[], minSlot: number, signal: AbortSignal): Promise<{ bank: BankRead | null; bankSlot: number; gaps: BalanceGap[] }> {
    const chunks: (readonly string[])[] = [];
    for (let start = 0; start < addresses.length; start += BANK_CHUNK) chunks.push(addresses.slice(start, start + BANK_CHUNK));
    const clockAt = addresses.indexOf(CLOCK_SYSVAR);
    for (let from = minSlot, attempt = 1; ; attempt++) {
      const reads = await Promise.all(chunks.map((chunk, index) => this.#read(signal, "getMultipleAccounts",
        [chunk, { ...this.#from(from), encoding: "base64", dataSlice: ACCOUNT_SLICE }], value => {
          const reply = accountsReply(value, chunk.length, from);
          return { ...reply, clock: index === 0 ? bankClock(reply.images[clockAt], reply.slot) : null };
        })));
      const slots = reads.flatMap(read => read.ok ? [read.value.slot] : []);
      const apart = slots.length === chunks.length && slots.some(at => at !== slots[0]);
      if (apart && attempt < BANK_TRIES) {
        from = Math.max(...slots);
        continue;
      }
      const gaps = reads.flatMap((read, index) => read.ok ? [] : [gap("bank", "getMultipleAccounts", read, chunks[index]!.length)]);
      const first = reads[0]!;
      if (!first.ok || first.value.clock === null) return { bank: null, bankSlot: 0, gaps };
      const found = new Map<string, BankAccount>();
      for (const [index, read] of reads.entries()) {
        if (read.ok) for (const [at, image] of read.value.images.entries()) found.set(chunks[index]![at]!, { slot: read.value.slot, image });
      }
      return { bank: { ...first.value.clock, at: account => found.get(account) }, bankSlot: Math.max(...slots), gaps };
    }
  }
}

function gap(scope: BalanceGap["scope"], method: BalanceReadMethod, failed: Pick<FailedRead, "reason" | "error">, accounts: number | null = null): BalanceGap {
  return frozen({ scope, method, reason: failed.reason, error: failed.error, accounts });
}
