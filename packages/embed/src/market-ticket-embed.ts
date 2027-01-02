/**
 * Read-only view of a devnet marketplace ticket, buy or sell, for a partner's embed.
 *
 * The result is plain data to draw: the side, the token, the exact amount, the expected and worst
 * output, and a zero Bark fee. It carries no action, link or callback, so a widget built from it
 * has nothing that could sign, send or confirm a trade. Fields that the ticket has beyond the ones
 * named here are never read, so they cannot reach a partner's page.
 *
 * A ticket is shown whole or not at all. An unknown side, a fractional amount, a non-zero Bark fee
 * or a stale quote makes the whole ticket unavailable. No value is guessed, rounded or defaulted.
 *
 * This module checks no signature, partner or embed expiry. Call it only after `verifyEmbed` has
 * accepted the request, and pass that request's mint. A ticket for any other token is refused,
 * because the signature vouches for that one mint only.
 */

import { verifyEmbed } from "./embed.js";

export type MarketTicketSide = "buy" | "sell";

/** The venue quote behind a ticket. Only an observed quote can be shown. */
export interface MarketTicketQuote {
  readonly state: "observed" | "unknown" | "unavailable";
  /** Base units of the asset that comes out: the token for a buy, the quote asset for a sell. */
  readonly expectedOutput: string | null;
  /** The least that the trade may return, in the same units. */
  readonly worstOutput: string | null;
  /** Unix second when the host observed the quote. */
  readonly quotedAt: number | null;
  /** Unix second at which the quote is no longer valid, or null when the venue gave none. */
  readonly expiresAt: number | null;
}

/** The ticket fields that the view reads. A host ticket may carry more. */
export interface MarketTicket {
  readonly network: "devnet";
  readonly side: MarketTicketSide;
  /** The token that is bought or sold. */
  readonly tokenMint: string;
  /** The asset that pays for a buy and comes back from a sell. */
  readonly quoteMint: string;
  /** Exact input in base units: of the quote asset for a buy, of the token for a sell. */
  readonly amount: string;
  /** Exactly zero. Venue quotes state it as 0 and the order-entry fee preview as 0n. */
  readonly barkFeeBps: 0 | 0n;
  readonly quote: MarketTicketQuote | null;
}

/** Why no ticket is shown. Each reason is a fixed code that repeats no ticket value. */
export type MarketTicketUnavailableReason =
  | "invalid-clock"
  | "invalid-ticket"
  | "network-not-devnet"
  | "unknown-side"
  /** A mint is not a 32-byte address, or the token is priced in itself. */
  | "invalid-token"
  /** The embed was signed for another token. */
  | "token-not-embedded"
  /** The amount or an output is not a positive whole number of base units within a u64. */
  | "invalid-amount"
  | "bark-fee-not-zero"
  /** The Bark fee is missing or is not a number. It is never assumed to be zero. */
  | "bark-fee-unknown"
  | "quote-missing"
  /** The host does not know the quote, or its state or times are malformed or disagree. */
  | "quote-unknown"
  /** The host could not read the quote. */
  | "quote-unavailable"
  | "quote-expired"
  | "worst-output-above-expected";

/** An exact amount and the asset it is counted in, so a buy's amount cannot be read as a sell's. */
export interface MarketTicketAmount {
  readonly mint: string;
  /** Integer base units as decimal text. Never a float, and never scaled by the mint's decimals. */
  readonly units: string;
}

export type MarketTicketEmbedView =
  | {
    readonly state: "ticket";
    readonly network: "devnet";
    readonly side: MarketTicketSide;
    readonly tokenMint: string;
    /** What the ticket would spend. */
    readonly amount: MarketTicketAmount;
    readonly expectedOutput: MarketTicketAmount;
    readonly worstOutput: MarketTicketAmount;
    readonly barkFeeBps: 0;
    readonly quotedAt: number;
    /** From this Unix second on, a loaded widget must not show the ticket. */
    readonly quoteExpiresAt: number;
    /** Fixed copy that belongs next to the numbers. */
    readonly notice: typeof MARKET_TICKET_NOTICE;
  }
  | {
    readonly state: "unavailable";
    /** For the host. The page shows `message`. */
    readonly reason: MarketTicketUnavailableReason;
    readonly message: "Ticket unavailable";
  };

/** Shown with every ticket. The zero covers Bark's fee only, so the other costs are named too. */
export const MARKET_TICKET_NOTICE =
  "Devnet preview. Nothing is bought, sold or signed here. Bark adds no fee. Venue and network fees still apply.";

const U64_MAX = "18446744073709551615";

function unavailable(reason: MarketTicketUnavailableReason): MarketTicketEmbedView {
  return Object.freeze({ state: "unavailable", reason, message: "Ticket unavailable" });
}

// The bridge views share the next three checks and `isMint`. The package index does not export them.

export function isObject(value: unknown): value is object {
  return value !== null && typeof value === "object";
}

/** An own data property. An inherited field or an accessor reads as undefined, and no getter is run. */
export function ownValue(record: object, key: string): unknown {
  const property = Object.getOwnPropertyDescriptor(record, key);
  return property !== undefined && Object.hasOwn(property, "value") ? property.value : undefined;
}

export function isUnixSecond(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Compares two whole numbers written without a leading zero. The longer text is then the larger
 * number, and texts of equal length sort by their digits. The amounts stay text throughout.
 */
function isAtMost(units: string, limit: string): boolean {
  return units.length < limit.length || (units.length === limit.length && units <= limit);
}

/** A positive whole number of base units in its one canonical spelling, within the u64 of a token amount. */
function isUnits(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/.test(value) && isAtMost(value, U64_MAX);
}

/**
 * The verifier's own mint rule, asked of the verifier so that the two cannot drift apart. It checks
 * the mint before the policy, so an address is what gets as far as the missing policy. No
 * signature is computed on the way.
 */
export function isMint(value: unknown): value is string {
  const probe = verifyEmbed({ partnerId: "market-ticket-probe", mint: value, theme: "dark", expiresAt: 0 }, null, 0);
  return probe.ok === false && probe.reason === "invalid-policy";
}

type FreshQuote = { readonly expected: string; readonly worst: string; readonly quotedAt: number; readonly expiresAt: number };

/** The outputs and times of a quote that is fresh at `now`, or why there is none. */
function freshQuote(quote: unknown, now: number): FreshQuote | MarketTicketUnavailableReason {
  if (quote === null || quote === undefined) return "quote-missing";
  if (!isObject(quote)) return "quote-unknown";
  const state = ownValue(quote, "state");
  if (state === "unavailable") return "quote-unavailable";
  const quotedAt = ownValue(quote, "quotedAt");
  const expiresAt = ownValue(quote, "expiresAt");
  if (state !== "observed" || !isUnixSecond(quotedAt) || !isUnixSecond(expiresAt)
    || quotedAt > now || expiresAt <= quotedAt) return "quote-unknown";
  if (now >= expiresAt) return "quote-expired";
  const expected = ownValue(quote, "expectedOutput");
  const worst = ownValue(quote, "worstOutput");
  // A worst output of zero would mean no protection at all. Order entry refuses that quote as well.
  if (!isUnits(expected) || !isUnits(worst)) return "invalid-amount";
  return isAtMost(worst, expected) ? { expected, worst, quotedAt, expiresAt } : "worst-output-above-expected";
}

/**
 * The view of one marketplace ticket (see {@link MarketTicket}) at `nowSeconds`.
 *
 * `embedMint` is the mint of the request that `verifyEmbed` accepted, and `nowSeconds` is the trusted
 * server clock in Unix seconds. The inputs are decoded data, so each field is read once and checked.
 * Malformed input gives a reason and does not throw. The result is frozen plain JSON data.
 */
export function marketTicketEmbedView(ticket: unknown, embedMint: unknown, nowSeconds: unknown): MarketTicketEmbedView {
  if (!isUnixSecond(nowSeconds)) return unavailable("invalid-clock");
  if (!isObject(ticket)) return unavailable("invalid-ticket");
  if (ownValue(ticket, "network") !== "devnet") return unavailable("network-not-devnet");
  const side = ownValue(ticket, "side");
  if (side !== "buy" && side !== "sell") return unavailable("unknown-side");

  const tokenMint = ownValue(ticket, "tokenMint");
  const quoteMint = ownValue(ticket, "quoteMint");
  if (!isMint(tokenMint) || !isMint(quoteMint) || tokenMint === quoteMint) return unavailable("invalid-token");
  if (tokenMint !== embedMint) return unavailable("token-not-embedded");

  const amount = ownValue(ticket, "amount");
  if (!isUnits(amount)) return unavailable("invalid-amount");
  const barkFee = ownValue(ticket, "barkFeeBps");
  if (barkFee !== 0 && barkFee !== 0n) {
    return unavailable(typeof barkFee === "bigint" || Number.isFinite(barkFee) ? "bark-fee-not-zero" : "bark-fee-unknown");
  }

  const quote = freshQuote(ownValue(ticket, "quote"), nowSeconds);
  if (typeof quote === "string") return unavailable(quote);

  // A buy spends the quote asset and returns the token. A sell is the reverse.
  const [spent, received] = side === "buy" ? [quoteMint, tokenMint] : [tokenMint, quoteMint];
  return Object.freeze({
    state: "ticket",
    network: "devnet",
    side,
    tokenMint,
    amount: Object.freeze({ mint: spent, units: amount }),
    expectedOutput: Object.freeze({ mint: received, units: quote.expected }),
    worstOutput: Object.freeze({ mint: received, units: quote.worst }),
    barkFeeBps: 0,
    quotedAt: quote.quotedAt,
    quoteExpiresAt: quote.expiresAt,
    notice: MARKET_TICKET_NOTICE,
  });
}
