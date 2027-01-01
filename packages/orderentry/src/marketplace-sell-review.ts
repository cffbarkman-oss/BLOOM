import { BASE58 } from "./market-buy-ticket.js";
import type { MarketplaceOrderInput, MarketplaceSellTicket } from "./marketplace-order-session.js";

const refusals = {
  "invalid-ticket": "An unsigned marketplace ticket is required.",
  "not-sell": "This review requires a sell ticket.",
  "wrong-network": "Only Solana devnet sells can be reviewed.",
  "invalid-market": "The sell needs a request ID and two distinct mint addresses.",
  "invalid-amount": "The token amount must be positive whole base units.",
  "invalid-fee": "The ticket must specify a Bark fee of exactly 0 bps.",
  "invalid-clock": "The current time cannot establish quote freshness.",
  "quote-missing": "The sell quote is missing.",
  "quote-unknown": "The sell quote is unknown.",
  "quote-unavailable": "The sell quote is unavailable.",
  "quote-failed": "The sell quote request failed.",
  "quote-evicted": "The sell quote was evicted. Request a new quote.",
  "quote-partial": "The sell quote is incomplete.",
  "quote-stale": "The sell quote is stale. Request a new quote.",
  "quote-expired": "The sell quote expired. Request a new quote.",
  "invalid-quote": "The quote details are invalid.",
  "invalid-output": "The expected or minimum output is invalid.",
  "preview-mismatch": "The ticket and its original preview do not match.",
};

/** Ready to display at the supplied time. This review grants no approval. */
export type MarketplaceSellReview =
  | Readonly<{ ready: false; reason: keyof typeof refusals; sentence: string }>
  | (Omit<MarketplaceSellTicket, "unsigned" | "quote"> &
    Omit<MarketplaceSellTicket["quote"], "state"> & Readonly<{
      ready: true;
      quoteId: string | null;
      quoteAgeSeconds: number;
      sentence: string;
    }>);

function refused(reason: keyof typeof refusals): MarketplaceSellReview {
  return Object.freeze({ ready: false, reason, sentence: refusals[reason] });
}

const terms = ["network", "side", "requestId", "tokenMint", "quoteMint", "amount", "barkFeeBps"];
const quoteFields = ["state", "quotedAt", "expiresAt", "expectedOutput", "worstOutput", "quoteId"];
type Fields = Record<string, unknown>;

/** Only own data properties. Refuse cycles before reading any field twice. */
function snapshot(value: unknown, seen: object[]): Fields | null {
  if (typeof value !== "object" || value === null || seen.includes(value)) return null;
  seen.push(value);
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const copy: Fields = Object.create(null);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") return null;
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field?.enumerable || !Object.hasOwn(field, "value")) return null;
      copy[key] = field.value;
    }
    return copy;
  } catch {
    return null;
  }
}

function only(fields: Fields, allowed: readonly string[]): boolean {
  return Object.keys(fields).every(key => allowed.includes(key));
}

function second(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function units(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) < (1n << 64n);
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}

/** Count all 32 bytes, including leading zeroes. Exclude the system program. */
function mint(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  let bytes = 0;
  while (value[bytes] === "1") bytes++;
  let decoded = 0n;
  for (let i = bytes; i < value.length; i++) {
    const digit = BASE58.indexOf(value[i]);
    if (digit < 0) return false;
    decoded = decoded * 58n + BigInt(digit);
  }
  if (decoded === 0n) return false;
  for (; decoded > 0n; decoded >>= 8n) bytes++;
  return bytes === 32;
}

/** Launch tickets also carry the original preview. Its quote may be shared or deserialized. */
function matchesPreview(ticket: Fields, quote: Fields, quotedAt: number, now: number, seen: object[]): boolean {
  const preview = snapshot(ticket.preview, seen);
  if (!preview || !only(preview, [...terms, "quote", "previewedAt"]) || !second(preview.previewedAt) ||
      preview.previewedAt < quotedAt || preview.previewedAt > now || !terms.every(key => preview[key] === ticket[key]) ||
      !identifier(quote.quoteId)) return false;
  if (preview.quote === ticket.quote) return true;
  const original = snapshot(preview.quote, seen);
  return original !== null && only(original, quoteFields) && quoteFields.every(key => original[key] === quote[key]);
}

/**
 * Review one unsigned ticket before approval. Times are Unix seconds.
 * The venue supplies the first invalid second. Check again after any delay or edit.
 * The amount is in token base units. Both outputs are in quote base units.
 */
export function reviewMarketplaceSell(ticket: MarketplaceOrderInput["ticket"], now: number): MarketplaceSellReview {
  const seen: object[] = [];
  const input = snapshot(ticket, seen);
  if (!input) return refused("invalid-ticket");
  const { network, side, requestId, tokenMint, quoteMint, amount, barkFeeBps } = input;
  if (side !== "sell") return refused("not-sell");
  if (input.unsigned !== true || !only(input, [...terms, "unsigned", "quote", "preview"])) return refused("invalid-ticket");
  if (network !== "devnet") return refused("wrong-network");
  if (barkFeeBps !== 0) return refused("invalid-fee");
  if (!identifier(requestId) || !mint(tokenMint) || !mint(quoteMint) || tokenMint === quoteMint) return refused("invalid-market");
  if (!units(amount)) return refused("invalid-amount");
  if (!second(now)) return refused("invalid-clock");

  if (input.quote == null) return refused("quote-missing");
  const quote = snapshot(input.quote, seen);
  if (!quote) return refused("invalid-quote");
  const { state, quoteId, quotedAt, expiresAt, expectedOutput, worstOutput } = quote;
  if (state === "stale") return refused("quote-stale");
  if (state === "partial") return refused("quote-partial");
  if (state === "missing") return refused("quote-missing");
  if (state === "failed") return refused("quote-failed");
  if (state === "evicted") return refused("quote-evicted");
  if (state === "unavailable") return refused("quote-unavailable");
  if (state === "expired") return refused("quote-expired");
  if (state !== "observed") return refused("quote-unknown");
  if (!only(quote, quoteFields)) return refused("invalid-quote");
  if (quotedAt == null || expiresAt == null || expectedOutput == null || worstOutput == null) return refused("quote-partial");
  if (!second(quotedAt) || !second(expiresAt) || expiresAt <= quotedAt ||
      (Object.hasOwn(quote, "quoteId") && !identifier(quoteId))) return refused("invalid-quote");
  if (now < quotedAt) return refused("invalid-clock");
  if (now >= expiresAt) return refused("quote-expired");
  if (!units(expectedOutput) || !units(worstOutput) || BigInt(worstOutput) > BigInt(expectedOutput)) return refused("invalid-output");
  if (Object.hasOwn(input, "preview") && !matchesPreview(input, quote, quotedAt, now, seen)) return refused("preview-mismatch");

  const quoteAgeSeconds = now - quotedAt;
  return Object.freeze({
    ready: true, network, side, requestId, tokenMint, quoteMint, amount, barkFeeBps: 0,
    quoteId: typeof quoteId === "string" ? quoteId : null, quotedAt, expiresAt, quoteAgeSeconds, expectedOutput, worstOutput,
    sentence: `Sell ${amount} base units of ${tokenMint} on devnet. ` +
      `Expected output ${expectedOutput} base units of ${quoteMint}, minimum ${worstOutput} base units. ` +
      `Quote age ${quoteAgeSeconds} s. Bark fee 0 bps.`,
  });
}
