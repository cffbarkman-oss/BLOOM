/**
 * The JSON form of one marketplace sell preview: side, amounts, fee and state.
 *
 * The input is a `MarketSellPreview` of @bark/launch, or the same fields from a host without a quote or an amount.
 * Amounts stay exact: canonical decimal text in base units, never a JSON number. An unknown amount is null, never 0.
 *
 * `state` is the one word to show. It repeats the state of this preview's own quote, or says something weaker:
 *
 *   observed      the quote was observed, has not expired, and every amount is known
 *   partial       the same, but at least one amount is unknown
 *   stale         the quote expired; its amounts say only what was quoted then, not now
 *   unknown       there is no quote
 *   unavailable   the quote could not be read
 *
 * The label holds at `now`. A client that keeps the answer must treat it as stale from `expiresAt` on.
 *
 * A preview that is malformed, contradicts itself or is not a sell throws. Nothing is repaired or filled in.
 * It is for devnet and localnet only, and it is no permission to trade. Nothing is fetched, kept, signed or sent here.
 *
 * No HTTP route serves this shape yet. Its schema is therefore not part of WIRE_SCHEMAS or OpenAPI.
 */
import { choices, literal, nil, nonnegative, nullable, obj, type WireSchema } from "./wire-schema.js";

/** What is read of a preview. Every field is required, and any other field is refused. */
export interface MarketplaceSellPreviewSource {
  readonly network: "devnet" | "localnet";
  readonly side: "sell";
  readonly requestId: string;
  readonly tokenMint: string;
  readonly quoteMint: string;
  /** Token base units to sell, as decimal text. Null when unknown. */
  readonly amount: string | null;
  readonly barkFeeBps: 0;
  /** Unix seconds, like every time here. */
  readonly previewedAt: number;
  readonly quote: null | { readonly state: "unknown" | "unavailable" } | {
    readonly state: "observed";
    readonly quoteId: string;
    /** Quote-mint base units, as decimal text. Null when unknown. */
    readonly expectedOutput: string | null;
    readonly worstOutput: string | null;
    readonly quotedAt: number;
    /** First second at which the quote no longer holds. */
    readonly expiresAt: number;
  };
}

const states = ["observed", "partial", "stale", "unknown", "unavailable"] as const;
export type MarketplaceSellState = typeof states[number];

export interface MarketplaceSellPreviewDto {
  readonly network: "devnet" | "localnet";
  readonly side: "sell";
  readonly requestId: string;
  readonly tokenMint: string;
  readonly quoteMint: string;
  readonly state: MarketplaceSellState;
  readonly amounts: {
    /** In base units of `tokenMint`. */
    readonly amount: string | null;
    /** Both outputs are in base units of `quoteMint`. */
    readonly expectedOutput: string | null;
    readonly worstOutput: string | null;
  };
  readonly fee: {
    /** Bark's entire share. */
    readonly barkFeeBps: 0;
    /** Always null: a preview does not report what the venue charges. That is unknown, not free. */
    readonly venueFee: null;
  };
  readonly previewedAt: number;
  /** These three are null when there is no quote. */
  readonly quoteId: string | null;
  readonly quotedAt: number | null;
  readonly expiresAt: number | null;
}

const identifier = { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$" } as const;
const mint = { type: "string", pattern: "^[1-9A-HJ-NP-Za-km-z]{32,44}$" } as const;
/** No zero: a sell preview never has a zero amount, so one could only be an unknown amount in disguise. */
const units = { type: "string", pattern: "^[1-9][0-9]{0,19}$", description: "Exact base units within u64, not a display amount." } as const;
const U64_MAX = (1n << 64n) - 1n;

/** The contract as data, for a client or a later route. Only `wireMarketplaceSell` checks how the fields fit together. */
export const marketplaceSellSchemas = {
  MarketplaceSellPreview: obj({
    network: choices("devnet", "localnet"), side: literal("sell"), requestId: identifier, tokenMint: mint, quoteMint: mint,
    state: choices(...states),
    amounts: obj({ amount: nullable(units), expectedOutput: nullable(units), worstOutput: nullable(units) }),
    fee: obj({ barkFeeBps: literal(0), venueFee: nil }),
    previewedAt: nonnegative, quoteId: nullable(identifier), quotedAt: nullable(nonnegative), expiresAt: nullable(nonnegative),
  }),
} satisfies Readonly<Record<string, WireSchema>>;

const previewFields = ["network", "side", "requestId", "tokenMint", "quoteMint", "amount", "barkFeeBps", "previewedAt", "quote"];
const quoteFields = ["state", "quoteId", "expectedOutput", "worstOutput", "quotedAt", "expiresAt"];
const noQuote = { quoteId: null, quotedAt: null, expiresAt: null, expectedOutput: null, worstOutput: null } as const;

/** No message repeats a value of the caller. */
function need(condition: boolean, problem: string): asserts condition {
  if (!condition) throw new TypeError("This marketplace sell preview cannot be served: " + problem);
}
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;
/** Own fields only. Nothing inherited can stand in for a missing fee or amount. */
const hasExactly = (value: object, names: readonly string[]) =>
  Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
const matches = (schema: { readonly pattern: string }, value: unknown): value is string =>
  typeof value === "string" && new RegExp(schema.pattern, "u").test(value);
const isSecond = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** A copy reads each field once. It also drops the getters and the prototype of the caller. */
function copyOf(preview: unknown): unknown {
  try {
    return structuredClone(preview);
  } catch {
    return undefined; // Not plain data. The error can hold a value of the caller.
  }
}

function readUnits(value: unknown): bigint | null {
  if (value === null) return null;
  need(matches(units, value), "an amount is neither null nor positive whole base units");
  const amount = BigInt(value);
  need(amount <= U64_MAX, "an amount is above u64");
  return amount;
}

function readQuote(quote: unknown, previewedAt: number) {
  if (quote === null) return { state: "unknown", ...noQuote } as const;
  need(isRecord(quote), "its quote is malformed");
  const { state, quoteId, quotedAt, expiresAt } = quote;
  if (state === "unknown" || state === "unavailable") {
    need(hasExactly(quote, ["state"]), "a quote that was not observed has other fields");
    return { state, ...noQuote } as const;
  }
  need(state === "observed" && hasExactly(quote, quoteFields) && matches(identifier, quoteId), "its quote is malformed");
  need(isSecond(quotedAt) && isSecond(expiresAt) && quotedAt <= previewedAt && previewedAt < expiresAt, "its times do not fit together");
  const expectedOutput = readUnits(quote.expectedOutput), worstOutput = readUnits(quote.worstOutput);
  need(expectedOutput === null || worstOutput === null || worstOutput <= expectedOutput, "the worst output is above the expected output");
  return { state, quoteId, quotedAt, expiresAt, expectedOutput, worstOutput } as const;
}

/**
 * Serializes one sell preview. Throws on any other side, and on a Bark fee other than exactly 0. A network that is not
 * devnet or localnet throws as well.
 *
 * @param now Unix seconds. It decides whether the quote expired. A clock that is behind the preview cannot, so it throws.
 */
export function wireMarketplaceSell(preview: MarketplaceSellPreviewSource, now: number): MarketplaceSellPreviewDto {
  const read = copyOf(preview);
  need(isRecord(read), "it is not plain data");
  need(read.side === "sell", "its side is not sell");
  need(hasExactly(read, previewFields), "a field is missing or unexpected");
  const { network, requestId, tokenMint, quoteMint, previewedAt } = read;
  need(network === "devnet" || network === "localnet", "its network is not devnet or localnet");
  need(read.barkFeeBps === 0, "its Bark fee is not known to be 0");
  need(matches(identifier, requestId) && matches(mint, tokenMint) && matches(mint, quoteMint) && tokenMint !== quoteMint,
    "its request or mints are malformed");
  need(isSecond(previewedAt) && isSecond(now) && previewedAt <= now, "its age is unknown");

  const amount = readUnits(read.amount);
  const { state: quoteState, quoteId, quotedAt, expiresAt, expectedOutput, worstOutput } = readQuote(read.quote, previewedAt);
  const text = (value: bigint | null) => value === null ? null : String(value);
  const isPartial = amount === null || expectedOutput === null || worstOutput === null;
  const state = quoteState !== "observed" ? quoteState : now >= expiresAt ? "stale" : isPartial ? "partial" : "observed";
  return Object.freeze({
    network, side: "sell", requestId, tokenMint, quoteMint, state,
    amounts: Object.freeze({ amount: text(amount), expectedOutput: text(expectedOutput), worstOutput: text(worstOutput) }),
    fee: Object.freeze({ barkFeeBps: 0, venueFee: null }),
    previewedAt, quoteId, quotedAt, expiresAt,
  });
}
