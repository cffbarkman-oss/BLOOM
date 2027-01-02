/** A practice preview of one marketplace sell on devnet: an exact input, its expected output and its worst output.
 *
 *   const preview = paperMarketplaceSellPreview(seed, request, quote, atMs);
 *   if (preview.status === "quoted") show(preview.expectedOutput, preview.worstOutput);
 *
 * The host passes on the request and the quote of `previewMarketSell` (packages/launch) unchanged. Both outputs are
 * the ones of that quote. Nothing is estimated, rounded or added.
 *
 *   quoted    the quote is for exactly this sell and was current at `previewedAtMs`
 *   unknown   the sell is well formed, but its quote is missing, failed, out of date or unreadable
 *   refused   the request is not a devnet sell without a Bark fee, or the quote is for something else
 *             or has impossible outputs
 *
 * Only "quoted" has output amounts. It stops being true at `staleFromMs`. The host then asks for a new quote.
 *
 * A preview is not a fill. It names no account or order, and no balance changes. Nothing is kept, signed or sent. */
import { PAPER_BRIDGE_QUOTE_MAX_AGE_MS } from "./simulated-bridge-choice.js";
import { referenceDisclosure, type PaperResult } from "./types.js";
import { validTime } from "./validation.js";

/** From this age on a quote is stale, even when its source gives it more time. `previewMarketSell` has the same
 * limit. It refuses a quote with a longer lifetime at once. */
export const PAPER_MARKETPLACE_SELL_QUOTE_MAX_AGE_MS = PAPER_BRIDGE_QUOTE_MAX_AGE_MS;

interface PaperMarketplaceSell {
  readonly network: "devnet";
  readonly side: "sell";
  readonly requestId: string;
  readonly tokenMint: string;
  /** The mint that the seller receives. */
  readonly quoteMint: string;
  /** What is sold, in token base units. */
  readonly amount: bigint;
}

/** A `MarketSellRequest` of @bark/launch fits this type. */
export interface PaperMarketplaceSellRequest extends PaperMarketplaceSell {
  /** Anything but 0 is refused. */
  readonly barkFeeBps: number | bigint;
}

const NO_QUOTE = ["missing", "unknown", "unavailable", "failed", "stale", "expired", "partial", "evicted"] as const;

/** A `MarketSellQuote` of @bark/launch fits. Null means no quote. */
export type PaperMarketplaceSellQuote = null | { readonly state: typeof NO_QUOTE[number] } | {
  readonly state: "observed";
  readonly network: "devnet";
  readonly side: "sell";
  readonly requestId: string;
  readonly quoteId: string;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inAmount: bigint;
  /** Both outputs are in base units of `outputMint`. */
  readonly expectedOutput: bigint;
  readonly worstOutput: bigint;
  readonly barkFeeBps: number | bigint;
  /** Unix seconds. */
  readonly quotedAt: number;
  /** The first Unix second in which the quote no longer holds. */
  readonly expiresAt: number;
};

/** Why there is no price. After "quote-" comes the state of the quote, or its fault. */
export type PaperMarketplaceSellUnknown =
  | `quote-${typeof NO_QUOTE[number]}`
  /** It could not be read, or its times contradict each other. */
  | "quote-malformed"
  /** It is dated after the preview, so its age is unknown. */
  | "quote-dated-ahead";

export type PaperMarketplaceSellRefusal =
  | "invalid-clock" | "invalid-request" | "invalid-mint" | "invalid-amount"
  /** Said of the request or of the quote. */
  | "network-not-devnet" | "not-sell" | "bark-fee-not-zero"
  /** The quote is for another request, token or amount. */
  | "quote-mismatch"
  /** An output is not a positive u64, or the worst one is above the expected one. */
  | "invalid-output";

/** Frozen. All amounts are base units. */
export type PaperMarketplaceSellPreview = PaperResult & { readonly barkFeeBps: 0 } & (
  | { readonly status: "refused"; readonly reason: PaperMarketplaceSellRefusal }
  | (PaperMarketplaceSell & { readonly previewedAtMs: number } & (
    | { readonly status: "unknown"; readonly reason: PaperMarketplaceSellUnknown }
    | {
      readonly status: "quoted";
      readonly quoteId: string;
      readonly expectedOutput: bigint;
      /** The least that the quote promises. Never above `expectedOutput`. */
      readonly worstOutput: bigint;
      readonly quotedAtMs: number;
      /** The first millisecond in which this preview is out of date. */
      readonly staleFromMs: number;
    }
  ))
);

const REQUEST_FIELDS = ["network", "side", "requestId", "tokenMint", "quoteMint", "amount", "barkFeeBps"];
const QUOTE_FIELDS = [
  "state", "network", "side", "requestId", "quoteId", "inputMint", "outputMint", "inAmount", "expectedOutput",
  "worstOutput", "barkFeeBps", "quotedAt", "expiresAt",
];
const U64_MAX = 2n ** 64n - 1n;
/** The last second of the year 9999, still exact in milliseconds. */
const MAX_UNIX_SECONDS = 253_402_300_799;
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

type Fields = Readonly<Record<string, unknown>>;

/** The data fields of a plain object, each read once. Null for anything else. No accessor runs. */
function read(value: unknown): Fields | null {
  if (typeof value !== "object" || value === null) return null;
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const copy = Object.create(null) as Record<string, unknown>;
    for (const name of Reflect.ownKeys(value)) {
      const property = Object.getOwnPropertyDescriptor(value, name);
      if (typeof name !== "string" || !property?.enumerable || !Object.hasOwn(property, "value")) return null;
      copy[name] = property.value;
    }
    return copy;
  } catch {
    return null; // A proxy can throw at every step.
  }
}

/** An extra field could be a fee or a condition that the preview would otherwise hide. */
const hasOnly = (fields: Fields, allowed: readonly string[]): boolean =>
  Object.keys(fields).every(name => allowed.includes(name));
const isUnits = (value: unknown): value is bigint => typeof value === "bigint" && value > 0n && value <= U64_MAX;
const isSecond = (value: unknown): value is number => validTime(value) && value <= MAX_UNIX_SECONDS;
const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const isZero = (value: unknown): boolean => value === 0 || value === 0n;

/** Base58 text of 32 bytes, not all zero. Each leading "1" stands for a zero byte. */
function isMint(value: unknown): value is string {
  if (typeof value !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  const digits = value.replace(/^1+/, "");
  const bytes: number[] = [];
  for (const digit of digits) {
    let carry = BASE58.indexOf(digit);
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i]! * 58;
      bytes[i] = carry & 255;
      carry >>= 8;
    }
    if (carry > 0) bytes.push(carry);
  }
  return bytes.length > 0 && value.length - digits.length + bytes.length === 32;
}

/** Prices one exact-input sell from the supplied quote. `atMs` is the current time in Unix milliseconds.
 *
 * `seed` is the paper simulation seed. It only selects the disclosure, and a bad one throws. Everything else that is
 * wrong comes back as "unknown" or "refused". */
export function paperMarketplaceSellPreview(
  seed: number, request: PaperMarketplaceSellRequest, quote: PaperMarketplaceSellQuote | undefined, atMs: number,
): PaperMarketplaceSellPreview {
  const label = { mode: "paper", disclosure: referenceDisclosure(seed), barkFeeBps: 0 } as const;
  const refused = (reason: PaperMarketplaceSellRefusal): PaperMarketplaceSellPreview =>
    Object.freeze({ ...label, status: "refused", reason });

  if (!validTime(atMs)) return refused("invalid-clock");
  const asked = read(request);
  if (!asked || !hasOnly(asked, REQUEST_FIELDS)) return refused("invalid-request");
  const { network, side, requestId, tokenMint, quoteMint, amount } = asked;
  if (network !== "devnet") return refused("network-not-devnet");
  if (side !== "sell") return refused("not-sell");
  if (!isId(requestId)) return refused("invalid-request");
  if (!isMint(tokenMint) || !isMint(quoteMint) || tokenMint === quoteMint) return refused("invalid-mint");
  if (!isUnits(amount)) return refused("invalid-amount");
  if (!isZero(asked.barkFeeBps)) return refused("bark-fee-not-zero");

  const sell = { ...label, network, side, requestId, tokenMint, quoteMint, amount, previewedAtMs: atMs } as const;
  const unknown = (reason: PaperMarketplaceSellUnknown): PaperMarketplaceSellPreview =>
    Object.freeze({ ...sell, status: "unknown", reason });

  if (quote == null) return unknown("quote-missing");
  const given = read(quote);
  if (!given) return unknown("quote-malformed");
  if (given.state !== "observed") return unknown(`quote-${NO_QUOTE.find(state => state === given.state) ?? "unknown"}`);

  // A field that says something else refuses the quote. An empty field only leaves it incomplete.
  const differs = (name: string, wanted: unknown): boolean => given[name] != null && given[name] !== wanted;
  if (differs("network", network)) return refused("network-not-devnet");
  if (differs("side", side)) return refused("not-sell");
  if (differs("requestId", requestId) || differs("inputMint", tokenMint) || differs("outputMint", quoteMint) ||
      differs("inAmount", amount)) return refused("quote-mismatch");
  if (given.barkFeeBps != null && !isZero(given.barkFeeBps)) return refused("bark-fee-not-zero");
  if (!hasOnly(given, QUOTE_FIELDS)) return unknown("quote-malformed");
  if (QUOTE_FIELDS.some(name => given[name] == null)) return unknown("quote-partial");

  const { quoteId, quotedAt, expiresAt, expectedOutput, worstOutput } = given;
  if (!isId(quoteId) || !isSecond(quotedAt) || !isSecond(expiresAt) || expiresAt <= quotedAt) {
    return unknown("quote-malformed");
  }
  const quotedAtMs = quotedAt * 1_000, expiresAtMs = expiresAt * 1_000;
  const tooOldAtMs = quotedAtMs + PAPER_MARKETPLACE_SELL_QUOTE_MAX_AGE_MS;
  if (quotedAtMs > atMs) return unknown("quote-dated-ahead");
  if (atMs >= expiresAtMs) return unknown("quote-expired");
  if (atMs >= tooOldAtMs) return unknown("quote-stale");
  if (!isUnits(expectedOutput) || !isUnits(worstOutput) || worstOutput > expectedOutput) {
    return refused("invalid-output");
  }

  return Object.freeze({
    ...sell, status: "quoted", quoteId, expectedOutput, worstOutput, quotedAtMs,
    staleFromMs: Math.min(expiresAtMs, tooOldAtMs),
  });
}
