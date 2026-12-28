import type { Unknown } from "./types.js";

/**
 * How long a quote holds, in the unit of the chain or clock that ends it.
 *
 * A cross-chain quote ends at a Solana block height, at a block number of one EVM chain, or at a
 * wall-clock deadline. A bare number does not say which. Comparing a height from one chain with a
 * limit from another gives a confident wrong answer. So each limit names its chain, each piece of
 * evidence names the chain or clock it was read from, and the two are compared only when they match.
 *
 * The exact limit:
 *
 *   limit                   last position that is valid     at the limit itself
 *   solana-block-height     `lastValidBlockHeight`          valid, 0 blocks left
 *   evm-block-number        `lastValidBlockNumber`          valid, 0 blocks left
 *   unix-ms                 `deadlineMs - 1`                expired, 0 ms left
 *
 * A block limit names the last good block. Solana defines `lastValidBlockHeight` this way, and order
 * entry reads it so. A deadline is the first moment that is too late, which is how the preflight in
 * this package reads `QuoteExpiry.expiresAt`.
 *
 * Pure: no network, clock or stored state, and no default limit. Bad evidence is data and gives
 * "unknown". A bad limit is a caller error and throws a RangeError, even without evidence.
 *
 * Not checked here: whether the evidence is recent or final. A lagging node makes a quote look valid
 * for longer than it is. "valid" also does not promise that a transaction can still land. With 0
 * blocks left, the very next block is already past the limit. Nor is a valid quote a consent.
 */

const SOLANA_CLUSTERS = Object.freeze(["mainnet-beta", "devnet", "testnet", "localnet"] as const);
/** Each cluster counts its own blocks, so a devnet height says nothing about a mainnet limit. */
export type SolanaCluster = typeof SOLANA_CLUSTERS[number];

/** Limits and evidence use different field names. Swapped arguments are therefore refused. */
export type QuoteValidityLimit =
  | {
    readonly kind: "solana-block-height"; readonly cluster: SolanaCluster;
    /** Block height, not slot. Slots run ahead of heights, because a slot can be skipped. */
    readonly lastValidBlockHeight: bigint;
  }
  | {
    readonly kind: "evm-block-number";
    /** EIP-155 chain id, such as 8453 for Base and 56 for BNB Chain. */
    readonly chainId: number;
    readonly lastValidBlockNumber: bigint;
  }
  | {
    readonly kind: "unix-ms";
    /** Unix milliseconds. A value in Unix seconds is refused, and so is one in microseconds. */
    readonly deadlineMs: number;
  };

/** What the caller observed. "unknown" states that the read gave no value. */
export type QuoteValidityEvidence =
  | {
    readonly kind: "solana-block-height"; readonly cluster: SolanaCluster;
    readonly blockHeight: bigint | Unknown;
  }
  | { readonly kind: "evm-block-number"; readonly chainId: number; readonly blockNumber: bigint | Unknown }
  | { readonly kind: "unix-ms"; readonly nowMs: number | Unknown };

/**
 * The limit minus the current position, exact. It is negative once the limit is passed. Decide by
 * `status` and not by this number: 0 blocks left is valid, and 0 milliseconds left is expired.
 */
export type QuoteValidityHeadroom =
  | { readonly unit: "blocks"; readonly remaining: bigint }
  | { readonly unit: "milliseconds"; readonly remaining: number };

/**
 * Why the evidence decides nothing. The first reason that applies is given, in this order:
 *
 *   evidence-missing         there is no evidence at all
 *   evidence-malformed       its kind is not one of the three
 *   evidence-kind-mismatch   a clock reading for a block limit, or a block for a deadline
 *   chain-mismatch           an EVM block for a Solana limit, or the reverse
 *   evidence-malformed       its chain id or cluster is not usable
 *   chain-mismatch           another EVM chain or another Solana cluster
 *   evidence-missing         the right chain or clock, with no value
 *   evidence-malformed       a value that is no block or no Unix millisecond
 */
export type QuoteValidityUnknownReason =
  | "evidence-missing" | "evidence-malformed" | "evidence-kind-mismatch" | "chain-mismatch";

/** Only "valid" may proceed. */
export type QuoteValidityResult =
  | { readonly status: "valid"; readonly reason: "within-limit"; readonly headroom: QuoteValidityHeadroom }
  | {
    readonly status: "expired"; readonly reason: "block-limit-passed" | "deadline-reached";
    readonly headroom: QuoteValidityHeadroom;
  }
  | { readonly status: "unknown"; readonly reason: QuoteValidityUnknownReason; readonly headroom: Unknown };

const U64_MAX = 0xffff_ffff_ffff_ffffn;
/**
 * 9999-12-31T23:59:59Z in Unix seconds is 253_402_300_799. One more, read as milliseconds, is a
 * moment in January 1978. Every time in seconds up to the year 9999 therefore lies below this range.
 * Every real quote time in milliseconds lies inside it. Present-day microseconds lie above it.
 */
const FIRST_UNIX_MS = 253_402_300_800;
const LAST_UNIX_MS = 253_402_300_799_999;

/** 0 is refused: it is the usual unset value, and no chain is quoted while at its genesis block. */
function isBlock(value: unknown): value is bigint {
  return typeof value === "bigint" && value > 0n && value <= U64_MAX;
}

function isUnixMs(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= FIRST_UNIX_MS && value <= LAST_UNIX_MS;
}

function isCluster(value: unknown): value is SolanaCluster {
  return SOLANA_CLUSTERS.some(cluster => cluster === value);
}

function isChainId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** One read of one field. A primitive or missing container gives undefined, which no check accepts. */
function field(container: unknown, key: string): unknown {
  return typeof container === "object" && container !== null ? Reflect.get(container, key) : undefined;
}

type Bound =
  | { readonly kind: "solana-block-height"; readonly chain: SolanaCluster; readonly last: bigint }
  | { readonly kind: "evm-block-number"; readonly chain: number; readonly last: bigint }
  | { readonly kind: "unix-ms"; readonly deadlineMs: number };

/** Reads each field only once. A getter cannot answer differently between check and use. */
function readBound(limit: unknown): Bound {
  const kind = field(limit, "kind");
  if (kind === "solana-block-height") {
    const chain = field(limit, "cluster");
    const last = field(limit, "lastValidBlockHeight");
    if (!isCluster(chain)) throw new RangeError("quote validity limit cluster must name a Solana cluster");
    if (!isBlock(last)) throw new RangeError("quote validity limit lastValidBlockHeight must be a positive u64 bigint");
    return { kind, chain, last };
  }
  if (kind === "evm-block-number") {
    const chain = field(limit, "chainId");
    const last = field(limit, "lastValidBlockNumber");
    if (!isChainId(chain)) throw new RangeError("quote validity limit chainId must be a positive safe integer");
    if (!isBlock(last)) throw new RangeError("quote validity limit lastValidBlockNumber must be a positive u64 bigint");
    return { kind, chain, last };
  }
  if (kind === "unix-ms") {
    const deadlineMs = field(limit, "deadlineMs");
    if (!isUnixMs(deadlineMs)) {
      throw new RangeError("quote validity limit deadlineMs must be whole Unix milliseconds, never seconds");
    }
    return { kind, deadlineMs };
  }
  throw new RangeError("quote validity limit kind must be solana-block-height, evm-block-number or unix-ms");
}

function unknown(reason: QuoteValidityUnknownReason): QuoteValidityResult {
  return Object.freeze({ status: "unknown", reason, headroom: "unknown" });
}

function isAbsent(value: unknown): boolean {
  return value === undefined || value === null || value === "unknown";
}

/**
 * Compare one limit with one observation. The result is frozen and depends only on the two arguments.
 * If caller code throws, for example in a getter, that error propagates unchanged.
 */
export function evaluateQuoteValidity(
  limit: QuoteValidityLimit,
  evidence: QuoteValidityEvidence | Unknown | null | undefined,
): QuoteValidityResult {
  const bound = readBound(limit);
  if (isAbsent(evidence)) return unknown("evidence-missing");

  const kind = field(evidence, "kind");
  if (kind !== "solana-block-height" && kind !== "evm-block-number" && kind !== "unix-ms") {
    return unknown("evidence-malformed");
  }

  if (bound.kind === "unix-ms") {
    if (kind !== "unix-ms") return unknown("evidence-kind-mismatch");
    const nowMs = field(evidence, "nowMs");
    if (isAbsent(nowMs)) return unknown("evidence-missing");
    if (!isUnixMs(nowMs)) return unknown("evidence-malformed");
    // Both are safe integers in one narrow range, so the difference is exact.
    const headroom = Object.freeze({ unit: "milliseconds", remaining: bound.deadlineMs - nowMs });
    return nowMs < bound.deadlineMs
      ? Object.freeze({ status: "valid", reason: "within-limit", headroom })
      : Object.freeze({ status: "expired", reason: "deadline-reached", headroom });
  }

  if (kind === "unix-ms") return unknown("evidence-kind-mismatch");
  if (kind !== bound.kind) return unknown("chain-mismatch");
  const solana = kind === "solana-block-height";
  const chain = field(evidence, solana ? "cluster" : "chainId");
  if (!(solana ? isCluster(chain) : isChainId(chain))) return unknown("evidence-malformed");
  if (chain !== bound.chain) return unknown("chain-mismatch");
  const current = field(evidence, solana ? "blockHeight" : "blockNumber");
  if (isAbsent(current)) return unknown("evidence-missing");
  if (!isBlock(current)) return unknown("evidence-malformed");
  const headroom = Object.freeze({ unit: "blocks", remaining: bound.last - current });
  return current <= bound.last
    ? Object.freeze({ status: "valid", reason: "within-limit", headroom })
    : Object.freeze({ status: "expired", reason: "block-limit-passed", headroom });
}
