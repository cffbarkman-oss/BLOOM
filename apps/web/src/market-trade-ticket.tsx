import type { MarketQuote, ResearchFreshness } from "@bark/api-client";
import type { ReactNode } from "react";
import { Amount } from "./components.js";
import { riskStateWords } from "./risk-panel.js";
import { neutral } from "./text-screen.js";

// Devnet marketplace buy and sell tickets: the last look at a trade before any signature.
// Everything here is stateless. The caller supplies the ticket, the time and the recorded review.
// Nothing here signs, sends, reads a clock or calls the network.

export type TicketSide = "buy" | "sell";
export type TicketAsset = {readonly mint: string; readonly symbol: string; readonly decimals: number};

type RoutePreview = NonNullable<MarketQuote["preview"]>;
// The parts of a route preview that a ticket reads. The preview from GET /market/projects/:projectId/quote fits as it is.
export type TicketQuote = {
  readonly request: RoutePreview["request"];
  readonly quote: Pick<RoutePreview["quote"], "inAmount" | "outAmount" | "otherAmountThreshold" | "priceImpactPct">;
  readonly fees: Pick<RoutePreview["fees"], "feeBps" | "signatureFeeLamports" | "prioritizationFeeLamports" | "rentFeeLamports">;
  readonly expiry: Pick<RoutePreview["expiry"], "expiresAt" | "lastValidBlockHeight">;
};
export type MarketTicket = {
  readonly network: "devnet";
  readonly side: TicketSide;
  // The token that is bought or sold.
  readonly token: TicketAsset;
  // The asset that pays for a buy and comes back from a sell.
  readonly quoteAsset: TicketAsset;
  // Exact input in base units: of the quote asset for a buy, of the token for a sell.
  readonly amount: string;
  readonly barkFeeBps: 0 | 0n;
  readonly quote: TicketQuote | null;
  // The longest quote lifetime that this host accepts, in seconds. Absent means MAX_QUOTE_SECONDS.
  // It stands on the ticket, so the screen and the recorded review always use the same limit.
  readonly maxQuoteSeconds?: number;
};
// What the user saw when they marked the ticket as reviewed. It grants nothing and authorizes nothing.
export type TicketReview = {readonly terms: string; readonly reviewedAt: number};

// A quote that promises to hold for longer than this is not believed. An engineering default that the owner may change.
export const MAX_QUOTE_SECONDS = 30;

const U64_MAX = 18_446_744_073_709_551_615n;
const LAST_SECOND = 253_402_300_799; // 9999-12-31T23:59:59Z
const INVALID = "Unknown — reading invalid and not used";
const OTHER_TRADE = "Not shown — quote is for another trade";
const PAUSED = "Reads are paused in this workspace. The quote cannot be checked now.";
const BLOCKED = {expired: "Quote expired", unknown: "Quote unknown", unavailable: "Quote unavailable", mismatched: "Quote does not match"} as const;
const STALE = "marked stale by the source";
const EFFECT = "This only records that you read these terms. It does not sign, send or trade.";

// An own field of an untrusted record. An inherited field is not part of the reading.
function own(record: unknown, key: string): unknown {
  return record !== null && typeof record === "object" && Object.hasOwn(record, key) ? (record as Record<string, unknown>)[key] : undefined;
}
// An amount in its one canonical spelling, within a u64. Only a fee may be zero.
function baseUnits(value: unknown, least = 1n): bigint | null {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/.test(value)) return null;
  const units = BigInt(value);
  return units >= least && units <= U64_MAX ? units : null;
}
function isSecond(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= LAST_SECOND;
}
const utc = (second: number) => new Date(second * 1000).toISOString().slice(0, 19) + "Z";
// Whole units, rounded down: a quote never looks longer-lived than it is.
function span(seconds: number): string {
  if (seconds < 120) return seconds + " s";
  if (seconds < 7200) return Math.floor(seconds / 60) + " min";
  return seconds < 172800 ? Math.floor(seconds / 3600) + " h" : Math.floor(seconds / 86400) + " days";
}
const percent = (bps: number) => Math.trunc(bps / 100) + "." + String(bps % 100).padStart(2, "0") + "%";
// Moves the decimal point in the digits. No division, so no unit is lost or rounded.
export function decimalText(units: bigint, decimals: number): string {
  const digits = String(units).padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  const fraction = digits.slice(point).replace(/0+$/, "");
  return digits.slice(0, point) + (fraction === "" ? "" : "." + fraction);
}

type Asset = {readonly mint: string; readonly label: string; readonly decimals: number};
type Output = {readonly units: bigint | null; readonly text: string};
// A cost or a limit of the quote. A known one ages with its quote, and the others say why they are missing.
type Detail = {readonly known: boolean; readonly text: string; readonly note: string | null};
type QuoteCheck = {
  readonly status: "fresh" | "expired" | "unknown" | "unavailable" | "mismatched";
  // Why the quote cannot be used. Null only when it is fresh.
  readonly reason: string | null;
  // True when the source itself marked the quote as stale. The status is then "expired" at any time.
  readonly stale: boolean;
  readonly expected: Output;
  readonly worst: Output;
  readonly priceImpact: Detail;
  readonly venueFee: Detail;
  readonly networkFee: Detail;
  readonly lastBlock: Detail;
  readonly quotedAt: number | null;
  readonly expiresAt: number | null;
};
type Trade = {
  readonly side: TicketSide;
  readonly token: Asset;
  readonly quoteAsset: Asset;
  readonly spend: Asset;
  readonly receive: Asset;
  readonly amount: bigint;
};
export type TicketCheck =
  // The ticket itself is unusable. No part of it is shown.
  | {readonly status: "refused"; readonly reason: string}
  | {readonly status: "blocked"; readonly reason: string; readonly trade: Trade; readonly quote: QuoteCheck}
  // Every shown term, as one text. A recorded review counts for these terms only.
  | {readonly status: "ready"; readonly reason: null; readonly terms: string; readonly trade: Trade; readonly quote: QuoteCheck};

// A symbol is a claim by the token's creator. Hidden or listed wording falls back to the mint.
function readAsset(value: unknown): Asset | null {
  const mint = own(value, "mint"), symbol = own(value, "symbol"), decimals = own(value, "decimals");
  if (typeof mint !== "string" || !/^[\x21-\x7e]{1,128}$/.test(mint)) return null;
  if (typeof decimals !== "number" || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) return null;
  return {mint, label: neutral(symbol) && symbol.length <= 32 ? symbol.trim() : mint, decimals};
}
const looks = (label: string) => label.normalize("NFKC").replace(/[\p{Default_Ignorable_Code_Point}\u2800\s]/gu, "").toLowerCase();

// A source may mark an observed reading as fresh, unknown or stale. Only "stale" counts. Any other mark proves nothing.
type Reading = {readonly state: "observed" | "unknown" | "unavailable"; readonly value: unknown; readonly observedAt: unknown; readonly stale: boolean};
function readFact(group: unknown, key: string): Reading {
  const fact = own(group, key), state = own(fact, "state");
  return {state: state === "observed" || state === "unavailable" ? state : "unknown", value: own(fact, "value"), observedAt: own(fact, "observedAt"),
    stale: state === "observed" && own(own(fact, "freshness"), "state") === "stale"};
}
function readOutput(reading: Reading): Output {
  if (reading.state !== "observed") return {units: null, text: riskStateWords[reading.state]};
  const units = baseUnits(reading.value);
  return {units, text: units === null ? INVALID : ""};
}

// Only a value that the source reported is shown, with the source's own doubt. A missing one is unknown, never 0.
function readDetail({state, value, stale}: Reading, write: (value: unknown) => string | null, note: string | null = null): Detail {
  const text = state === "observed" ? write(value) : null;
  return text === null ? {known: false, text: state === "observed" ? INVALID : riskStateWords[state], note}
    : {known: true, text: text + (stale ? " · " + STALE : ""), note};
}
const venueRate = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000
  ? percent(value) + " (" + value + " bps) reported by the venue" : null;
// The quote reports the impact as a fraction: 0.0012 is 0.12%. The decimal point moves in the digits, so nothing is
// rounded and a tiny impact never reads as 0. The sign stays as reported.
export function impactPercent(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const [digits, power] = Math.abs(value).toExponential().replace(".", "").split("e") as [string, string];
  const decimals = digits.length - 3 - Number(power);
  return (value < 0 ? "-" : "") + decimalText(BigInt(digits) * 10n ** BigInt(Math.max(0, -decimals)), Math.max(0, decimals)) + "%";
}
// A block height of 0 is how a provider record says "not reported", so it is not a limit.
const blockHeight = (value: unknown) => baseUnits(value)?.toString() ?? null;

// The three costs of the transaction itself. The total is known only when every part is.
function readNetworkFee(fees: unknown): Detail {
  const parts = ([["Signature", "signatureFeeLamports"], ["priority", "prioritizationFeeLamports"], ["rent", "rentFeeLamports"]] as const).map(([name, key]) => {
    const {state, value, stale} = readFact(fees, key);
    return {name, stale, state: state === "observed" ? "invalid" : state, units: state === "observed" ? baseUnits(value, 0n) : null,
      missing: state === "observed" ? INVALID : riskStateWords[state]};
  });
  const missing = parts.find(part => part.units === null);
  return {
    known: missing === undefined,
    text: missing?.missing ?? decimalText(parts.reduce((sum, part) => sum + part.units!, 0n), 9) + " devnet SOL" + (parts.some(part => part.stale) ? " · " + STALE : ""),
    note: parts.every(part => part.units === null) ? null
      : parts.map(({name, state, units, stale}) => name + " " + (units === null ? state : units + " lamports" + (stale ? " " + STALE : ""))).join(" · ") + " · paid on top of the amount",
  };
}

function checkQuote(quote: unknown, {spend, receive, amount}: Trade, now: unknown, maxSeconds: number): QuoteCheck {
  const facts = own(quote, "quote"), request = own(quote, "request");
  const out = readFact(facts, "outAmount"), least = readFact(facts, "otherAmountThreshold");
  const expected = readOutput(out), worst = readOutput(least);
  const quotedAt = isSecond(out.observedAt) && isSecond(least.observedAt) ? Math.min(out.observedAt, least.observedAt) : null;
  const limits = own(quote, "expiry"), expiry = readFact(limits, "expiresAt");
  const expiresAt = expiry.state === "observed" && isSecond(expiry.value) ? expiry.value : null;
  const fees = own(quote, "fees");
  const included = expected.units === null ? null : "The quote does not say whether the outputs already include it.";
  const result = (status: QuoteCheck["status"], reason: string | null, stale = false): QuoteCheck => ({
    status, reason, stale, expected, worst, quotedAt, expiresAt, networkFee: readNetworkFee(fees),
    priceImpact: readDetail(readFact(facts, "priceImpactPct"), impactPercent),
    venueFee: readDetail(readFact(fees, "feeBps"), venueRate, included),
    lastBlock: readDetail(readFact(limits, "lastValidBlockHeight"), blockHeight),
  });
  const withheld = (status: QuoteCheck["status"], reason: string, text: string): QuoteCheck => {
    const output = {units: null, text}, detail = {known: false, text, note: null};
    return {status, reason, stale: false, expected: output, worst: output, priceImpact: detail, venueFee: detail, networkFee: detail, lastBlock: detail, quotedAt: null, expiresAt: null};
  };

  if (quote === null || quote === undefined) return result("unknown", "No quote was read for this ticket.");
  if (request === null || typeof request !== "object") {
    return withheld("unknown", "The quote does not say which trade it is for.", INVALID);
  }
  // The quote must repeat this exact trade. Its numbers say nothing about any other one.
  const input = own(request, "inputMint"), output = own(request, "outputMint"), paid = readFact(facts, "inAmount");
  const reversed = input === receive.mint && output === spend.mint;
  const differences = [
    ...(own(request, "network") === "devnet" ? [] : ["network"]),
    ...(reversed ? ["side"] : input === spend.mint && output === receive.mint ? [] : ["token"]),
    ...(own(request, "amount") === String(amount) && (paid.state !== "observed" || paid.value === String(amount)) ? [] : ["amount"]),
  ];
  if (differences.length > 0) {
    return withheld("mismatched", "The quote is for a different " + differences.join(" and ") + ". A quote for this exact trade is needed.", OTHER_TRADE);
  }

  if (out.state === "unavailable" || least.state === "unavailable") {
    return result("unavailable", "The source could not supply a quote for this trade. A new quote is needed.");
  }
  if (out.state === "unknown" || least.state === "unknown") {
    return result("unknown", "The quote is unknown. At least one output has no observation. A new quote is needed.");
  }
  if (expected.units === null || worst.units === null) {
    return result("unknown", "An output of this quote is not a positive whole number of base units.");
  }
  if (worst.units > expected.units) {
    return withheld("unknown", "The worst output is above the expected output, so the quote contradicts itself.", INVALID);
  }
  // The source's own word needs no clock. The outputs and the expiry are what a fresh ticket rests on.
  if (out.stale || least.stale || expiry.stale) return result("expired", "The source marks this quote as stale. A new quote is needed.", true);
  if (!isSecond(now)) return result("unknown", "The current time is unknown, so the quote cannot be checked.");
  if (quotedAt === null) return result("unknown", "The quote has no valid observation time.");
  if (expiresAt === null) return result("unknown", "The quote has no valid expiry time.");
  if (quotedAt > now) return result("unknown", "The quote is dated after the current time.");
  if (expiresAt <= quotedAt) return result("unknown", "The quote expires before it was observed.");
  if (expiresAt - quotedAt > maxSeconds) {
    return result("unknown", "The quote lasts " + (expiresAt - quotedAt) + " s. At most " + maxSeconds + " s is accepted. A new quote is needed.");
  }
  if (now >= expiresAt) return result("expired", "The quote expired at " + utc(expiresAt) + ". A new quote is needed.");
  return result("fresh", null);
}

// Checks one ticket at one time (Unix seconds). Malformed input gives a reason and does not throw.
export function checkTicket(ticket: MarketTicket, now: number): TicketCheck {
  const refused = (reason: string): TicketCheck => ({status: "refused", reason});
  if (own(ticket, "network") !== "devnet") return refused("This is not a devnet ticket. Only devnet tickets can be reviewed.");
  const side = own(ticket, "side");
  if (side !== "buy" && side !== "sell") return refused("The ticket is neither a buy nor a sell.");
  const claimed = readAsset(own(ticket, "token")), quoteAsset = readAsset(own(ticket, "quoteAsset"));
  if (claimed === null || quoteAsset === null || claimed.mint === quoteAsset.mint) {
    return refused("The ticket does not name two different assets with known decimals.");
  }
  // A token may not pass itself off as the asset it is priced in.
  const token = looks(claimed.label) === looks(quoteAsset.label) ? {...claimed, label: claimed.mint} : claimed;
  const amount = baseUnits(own(ticket, "amount"));
  if (amount === null) return refused("The amount is not a positive whole number of base units.");
  const fee = own(ticket, "barkFeeBps");
  if (typeof fee !== "bigint" && !Number.isFinite(fee)) return refused("The ticket does not state Bark's fee. A missing fee is never read as zero.");
  if (fee !== 0 && fee !== 0n) return refused("The ticket states a Bark fee above or below zero. Bark charges no fee.");

  const configured = own(ticket, "maxQuoteSeconds"), maxSeconds = configured === undefined ? MAX_QUOTE_SECONDS : configured;
  if (!isSecond(maxSeconds) || maxSeconds === 0) return refused("The ticket's limit on the quote lifetime is not a positive whole number of seconds.");

  const [spend, receive] = side === "buy" ? [quoteAsset, token] : [token, quoteAsset];
  const trade: Trade = {side, token, quoteAsset, spend, receive, amount};
  const quote = checkQuote(own(ticket, "quote"), trade, now, maxSeconds);
  if (quote.reason !== null) return {status: "blocked", reason: quote.reason, trade, quote};
  const terms = JSON.stringify([side, spend, receive, String(amount), String(quote.expected.units), String(quote.worst.units), quote.priceImpact.text,
    quote.venueFee.text, quote.networkFee, quote.quotedAt, quote.expiresAt, quote.lastBlock.text]);
  return {status: "ready", reason: null, terms, trade, quote};
}

// Call this when the user confirms and pass the time of that moment. A quote may expire after it was drawn.
export function recordTicketReview(ticket: MarketTicket, now: number): TicketReview | null {
  const check = checkTicket(ticket, now);
  return check.status === "ready" ? {terms: check.terms, reviewedAt: now} : null;
}

// How far the worst output lies below the expected one. Rounded up, as the order-entry preview does.
export function shortfallBps(expected: bigint, worst: bigint): number {
  return Number(((expected - worst) * 10_000n + expected - 1n) / expected);
}
function freshness({status, stale, quotedAt, expiresAt}: QuoteCheck, now: number, paused: boolean): string {
  // While reads are paused nobody knows whether the quote still holds.
  if (paused) return "Unknown — reads are paused";
  if (status === "fresh") return "Fresh · quoted " + span(now - quotedAt!) + " ago · expires in " + span(expiresAt! - now);
  if (stale) return "Expired — " + STALE;
  if (status === "expired") return "Expired " + span(now - expiresAt!) + " ago";
  if (status === "mismatched") return OTHER_TRADE;
  return status === "unavailable" ? riskStateWords.unavailable : "Unknown — not established";
}

function Terms({trade, quote, now, paused}: {trade: Trade; quote: QuoteCheck; now: number; paused: boolean}) {
  const {side, token, quoteAsset, spend, receive, amount} = trade;
  const {expected, worst, priceImpact, venueFee, networkFee, lastBlock} = quote;
  const doubt = quote.status === "expired" ? " · expired" : quote.status !== "fresh" || paused ? " · unconfirmed" : null;
  const units = (value: bigint, asset: Asset) =>
    <strong><Amount value={{status: "observed", decimal: decimalText(value, asset.decimals), asset: asset.label, decimals: asset.decimals}}/></strong>;
  const exact = (value: bigint, asset: Asset) => value + " base units · " + asset.decimals + " decimals";
  const output = ({units: value, text}: Output) => value === null ? text : <>{units(value, receive)}{doubt}</>;
  const below = expected.units === null || worst.units === null ? "" : "Up to " + percent(shortfallBps(expected.units, worst.units)) + " below expected · ";
  const detail = ({known, text}: Detail) => known ? <>{text}{doubt}</> : text;
  // Only times that are known. The reason for a blocked ticket names a missing one.
  const times = ([["Quoted ", quote.quotedAt], ["Expires ", quote.expiresAt], ["Checked ", isSecond(now) && !paused ? now : null]] as const)
    .flatMap(([name, second]) => second === null ? [] : [name + utc(second)]).join(" · ");
  const facts: readonly (readonly [string, ReactNode, string | null])[] = [
    ["Side", <strong>{side === "buy" ? "Buy " + token.label + " with " + quoteAsset.label : "Sell " + token.label + " for " + quoteAsset.label}</strong>, null],
    ["Token", token.label, "Mint · " + token.mint],
    ["Amount you " + (side === "buy" ? "pay" : "sell"), units(amount, spend), exact(amount, spend) + " · network fees are extra"],
    ["Expected output", output(expected), expected.units === null ? null : exact(expected.units, receive)],
    ["Worst output", output(worst), worst.units === null ? null : below + exact(worst.units, receive)],
    ["Price impact", detail(priceImpact), priceImpact.known ? "The venue's own estimate, sign included." : null],
    ["Bark fee", <strong>0% (0 bps)</strong>, "Bark adds no fee to this trade."],
    ["Venue fee", detail(venueFee), venueFee.note],
    ["Network fees", detail(networkFee), networkFee.note],
    ["Quote freshness", <strong>{freshness(quote, now, paused)}</strong>, times === "" ? null : times],
    ["Last valid block height", detail(lastBlock), "The current block height is not checked here."],
    [side === "buy" ? "Paid in" : "Paid out in", quoteAsset.label, "Mint · " + quoteAsset.mint],
  ];
  return <dl className="facts">{facts.map(([name, value, note]) =>
    <div key={name}><dt className="kicker">{name}</dt><dd>{value}{note !== null && <small>{note}</small>}</dd></div>)}</dl>;
}

export type MarketTradeTicketProps = {
  readonly ticket: MarketTicket;
  // The caller's current time in Unix seconds.
  readonly now: number;
  // The last recorded review. It shows only while the ticket still has the reviewed terms.
  readonly review: TicketReview | null;
  // False while the workspace is offline or its reads are withheld.
  readonly available?: boolean;
  // Records a review through recordTicketReview. It must not sign or send.
  readonly onConfirm: () => void;
};
export function MarketTradeTicket({ticket, now, review, available = true, onConfirm}: MarketTradeTicketProps) {
  const check = checkTicket(ticket, now);
  const side = check.status === "refused" ? null : check.trade.side;
  const heading = side === null ? "Trade ticket refused" : side === "buy" ? "Buy ticket" : "Sell ticket";
  const blocked = check.reason ?? (available ? null : PAUSED);
  const title = check.status === "refused" ? "Ticket refused" : check.status === "blocked" && check.quote.status !== "fresh" ? BLOCKED[check.quote.status] : "Reads paused";
  const reviewed = check.status === "ready" && available && review !== null && review.terms === check.terms ? review : null;
  // Both status lines are always there, so a screen reader announces their changes.
  // The reason stands above the terms and again beside the button that it disables.
  return <section className="card" aria-label={heading}>
    <h2>{heading}</h2>
    <div role="status">{blocked !== null && <div className="banner" data-state="blocked"><strong>{title}</strong> <span>{blocked}</span></div>}</div>
    <p>Devnet preview. Prices and liquidity can change, and you can lose funds.</p>
    {check.status !== "refused" && <Terms trade={check.trade} quote={check.quote} now={now} paused={check.status === "ready" && !available}/>}
    <button type="button" id="ticket-confirm" disabled={blocked !== null} aria-describedby="ticket-effect" onClick={onConfirm}>{blocked === null
      ? "Mark " + side + " ticket as reviewed" + (reviewed === null ? "" : " again") : <span className="kicker">Cannot mark as reviewed</span>}</button>
    <p id="ticket-effect">{blocked ?? EFFECT}</p>
    <p role="status">{reviewed !== null && <><span className="chip">Reviewed</span> {side === "buy" ? "Buy" : "Sell"} ticket · {isSecond(reviewed.reviewedAt)
      ? utc(reviewed.reviewedAt) : "Time unknown"} · Nothing was signed or sent. A new quote needs a new review.</>}</p>
  </section>;
}

// Synthetic tickets for the private workspace. They have no account, wallet or venue binding.
// The clock is frozen, so every quote condition can be opened and looks the same each time.
export const ticketConditions = {
  fresh: "Fresh quote", expired: "Expired quote", unknown: "Unknown quote", unavailable: "Quote source unavailable",
  mismatched: "Quote for another amount", stale: "Quote marked stale by its source", overlong: "Quote that lasts too long",
} as const;
export type TicketCondition = keyof typeof ticketConditions;

const QUOTED_AT = 1_798_534_800; // 2026-12-29T09:00:00Z
const EXPIRES_AT = QUOTED_AT + 30;
const lantern: TicketAsset = {mint: "synthetic-devnet-lantern", symbol: "LNTN", decimals: 6};
const devSol: TicketAsset = {mint: "synthetic-devnet-sol", symbol: "devSOL", decimals: 9};
const fixtures = {
  // A first buy also pays rent for its new token account.
  buy: {spend: devSol, receive: lantern, amount: "1500000000", expected: "48210937500", worst: "47728828125", rent: "2039280"},
  sell: {spend: lantern, receive: devSol, amount: "25000000000", expected: "771604938", worst: "763888889", rent: "0"},
} as const;

function fact<T>(state: "observed" | "unknown" | "unavailable", value: T, mark: {readonly freshness?: ResearchFreshness} = {}) {
  const base = {kind: "fact", method: "synthetic.devnet-ticket", coverage: {examined: null, total: null}, modelCard: null, confidence: null} as const;
  return state === "observed" ? {...base, state, value, source: "Synthetic devnet venue record", observedAt: QUOTED_AT, ...mark} as const
    : {...base, state, value: null, source: null, observedAt: null} as const;
}
export function ticketExample(side: TicketSide, condition: TicketCondition): {readonly ticket: MarketTicket; readonly now: number} {
  const {spend, receive, amount, expected, worst, rent} = fixtures[side];
  const state = condition === "unknown" || condition === "unavailable" ? condition : "observed";
  const asked = condition === "mismatched" ? amount + "0" : amount;
  const mark = condition === "stale" ? {freshness: {ageSeconds: 5, limitSeconds: 4, state: "stale"}} as const : {};
  return {now: condition === "expired" ? EXPIRES_AT + 12 : QUOTED_AT + 5, ticket: {
    network: "devnet", side, token: lantern, quoteAsset: devSol, amount, barkFeeBps: 0,
    quote: {
      request: {inputMint: spend.mint, outputMint: receive.mint, amount: asked, network: "devnet"},
      quote: {inAmount: fact(state, asked), outAmount: fact(state, expected, mark), otherAmountThreshold: fact(state, worst, mark),
        priceImpactPct: fact(state, 0.0042)},
      // The synthetic venue reports no fee rate. The ticket must say unknown and never zero.
      fees: {feeBps: fact(state === "unavailable" ? state : "unknown", 0), signatureFeeLamports: fact(state, "5000"),
        prioritizationFeeLamports: fact(state, "10000"), rentFeeLamports: fact(state, rent)},
      expiry: {expiresAt: fact(state, condition === "overlong" ? EXPIRES_AT + 1 : EXPIRES_AT), lastValidBlockHeight: fact(state, "312000150")},
    },
  }};
}

// One open ticket in the workspace. The screen that shows it keeps it in memory.
export type TicketVisit = {readonly side: TicketSide; readonly condition: TicketCondition; readonly review: TicketReview | null};
export const openTicket = (side: TicketSide, condition: TicketCondition = "fresh"): TicketVisit => ({side, condition, review: null});
const sides = [["buy", "Buy"], ["sell", "Sell"]] as const;

// The way in, on the marketplace screen.
export function MarketTicketEntry({open}: {open: (visit: TicketVisit) => void}) {
  return <section className="card" aria-label="Devnet trade tickets"><h2>Devnet buy and sell tickets</h2>
    <p>Synthetic example · Test profile. Read the full terms of a trade before any signature. Nothing is signed or sent.</p>
    <nav className="related" aria-label="Trade tickets">{sides.map(([side]) =>
      <a key={side} id={"ticket-open-" + side} href="#review" onClick={() => open(openTicket(side))}>Review {side} ticket</a>)}</nav></section>;
}
// The open ticket, on the quote review screen. Back is a plain link, so the browser's own Back works as well.
export function MarketTicketScreen({visit, change, available}: {visit: TicketVisit; change: (visit: TicketVisit) => void; available: boolean}) {
  const {side, condition, review} = visit;
  const {ticket, now} = ticketExample(side, condition);
  return <><section className="card" aria-label="Ticket selection"><a id="ticket-back" href="#market">Back to marketplace</a>
    <p>Synthetic example · Test profile · Frozen clock. Not read from any account, venue or chain.</p>
    <nav className="related" aria-label="Ticket side">{sides.map(([value, name]) =>
      <a key={value} href="#review" aria-current={value === side ? "true" : undefined} onClick={() => change(openTicket(value, condition))}>{name}</a>)}</nav>
    <details><summary>Test another quote condition</summary><label>Quote condition<select value={condition}
      onChange={event => change(openTicket(side, event.target.value as TicketCondition))}>{Object.entries(ticketConditions).map(([value, name]) =>
        <option key={value} value={value}>{name}</option>)}</select></label></details></section>
    <MarketTradeTicket ticket={ticket} now={now} review={review} available={available}
      onConfirm={() => { if (available) change({...visit, review: recordTicketReview(ticket, now)}); }}/></>;
}
