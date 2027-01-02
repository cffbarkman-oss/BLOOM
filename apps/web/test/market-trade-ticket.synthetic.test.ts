// Offline server-render tests for the devnet marketplace tickets. All records are synthetic; no wallet, venue or network is read.
import assert from "node:assert/strict";
import test from "node:test";
import { BarkApiClient } from "@bark/api-client";
import { createEvidenceBundle, DEFAULT_FRESHNESS_POLICY, evidence, withFreshness, type Evidence } from "@bark/evidence";
import { RouteQuoteService, type RouteQuoteRequest, type VenueQuoteObservation } from "@bark/market";
import { preview as orderEntryPreview } from "@bark/orderentry";
import fc from "fast-check";
import { Children, createElement, isValidElement, useRef, useState, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { checkTicket, decimalText, impactPercent, MarketTicketEntry, MarketTicketScreen, MarketTradeTicket, MAX_QUOTE_SECONDS, openTicket, recordTicketReview,
  shortfallBps, ticketConditions, ticketExample, type MarketTicket, type TicketCondition, type TicketReview, type TicketSide } from "../src/market-trade-ticket.js";
import { ReleaseScreen, titles, type Page } from "../src/screens.js";

// Written out here, not imported: a dropped, renamed or weakened line must fail this file.
const UNKNOWN = "Unknown — no observation";
const UNAVAILABLE = "Unavailable — source could not supply this read";
const INVALID = "Unknown — reading invalid and not used";
const OTHER_TRADE = "Not shown — quote is for another trade";
const NOT_FRESH = "Unknown — not established";
const NEW_QUOTE = " A new quote is needed.";
const NO_FEE = "0% (0 bps) | Bark adds no fee to this trade.";
const VENUE_NOTE = " | The quote does not say whether the outputs already include it.";
const IMPACT_NOTE = " | The venue's own estimate, sign included.";
const BLOCK_NOTE = " | The current block height is not checked here.";
const MARKED_STALE = "The source marks this quote as stale." + NEW_QUOTE;
const EFFECT = "This only records that you read these terms. It does not sign, send or trade.";
const SIDES = ["buy", "sell"] as const;
const CONFIRM = {buy: "Mark buy ticket as reviewed", sell: "Mark sell ticket as reviewed"} as const;
const QUOTED = Date.parse("2026-12-29T09:00:00Z") / 1000;
const EXPIRES = QUOTED + 30;

const REVIEWED = /class="chip"|Nothing was signed or sent\. A new quote/;
const recorded = (name: string, time: string) => `<p role="status"><span class="chip">Reviewed</span> ${name} ticket · ${time} · Nothing was signed or sent. A new quote needs a new review.</p>`;

type Shape = Record<string, unknown>;
type Quote = NonNullable<MarketTicket["quote"]>;
const base = (side: TicketSide) => ticketExample(side, "fresh").ticket;
// Hostile records do not fit the declared type, so they enter through these two helpers only.
const altered = (side: TicketSide, change: Shape) => ({...base(side), ...change}) as unknown as MarketTicket;
const requoted = (side: TicketSide, change: (quote: Quote) => Shape) => altered(side, {quote: {...base(side).quote!, ...change(base(side).quote!)}});
const outputs = (side: TicketSide, change: Shape) => requoted(side, quote => ({quote: {...quote.quote, ...change}}));
const observed = (value: unknown) => ({...base("buy").quote!.quote.outAmount, state: "observed", value, observedAt: QUOTED});

type Extra = {review?: TicketReview | null; available?: boolean};
// No default here: it would turn a tested `undefined` time into a valid one.
function renderAt(ticket: MarketTicket, now: number, extra: Extra): string {
  return renderToStaticMarkup(createElement(MarketTradeTicket, {ticket, now, review: null, onConfirm: () => assert.fail("confirmed while drawing"), ...extra}));
}
const render = (ticket: MarketTicket, now = QUOTED + 5, extra: Extra = {}) => renderAt(ticket, now, extra);
const plain = (html: string) => html.replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
/** Each row as "value | note", keyed by its label. */
function facts(html: string): Record<string, string> {
  return Object.fromEntries([...html.matchAll(/<dt class="kicker">([^<]*)<\/dt><dd>(.*?)<\/dd>/g)].map(match =>
    [match[1], plain(match[2]!.replace("<small>", " | "))]));
}
/** The reason a blocked ticket gives: above the terms, and again beside the disabled button that points at it. */
function reason(html: string): string {
  assert.match(html, /<button type="button" id="ticket-confirm" disabled="" aria-describedby="ticket-effect"><span class="kicker">Cannot mark as reviewed<\/span><\/button>/);
  assert.equal(html.match(/<button/g)?.length, 1);
  const banner = /<\/h2><div role="status"><div class="banner" data-state="blocked"><strong>([^<]*)<\/strong> <span>([^<]*)<\/span><\/div><\/div>/.exec(html);
  assert.ok(banner, "a blocked ticket names its reason");
  assert.ok(html.includes(`</button><p id="ticket-effect">${banner[2]}</p>`), "the reason stands beside the button too");
  assert.doesNotMatch(html, /Mark (?:buy|sell) ticket/);
  assert.doesNotMatch(html, REVIEWED);
  const why = plain(banner[2]!);
  // The title names the cause at a glance, and it always fits the reason below it.
  assert.equal(banner[1], !html.includes("<dl") ? "Ticket refused" : /^Reads are paused/.test(why) ? "Reads paused" : /^The quote expired at|^The source marks/.test(why) ? "Quote expired"
    : /^The quote is for a different/.test(why) ? "Quote does not match" : /^The source could not supply/.test(why) ? "Quote unavailable" : "Quote unknown");
  return why;
}
function assertReady(html: string, side: TicketSide) {
  assert.ok(html.includes(`<button type="button" id="ticket-confirm" aria-describedby="ticket-effect">${CONFIRM[side]}</button>`));
  assert.ok(html.includes(`<p id="ticket-effect">${EFFECT}</p>`));
  // The line for a reason is there before it has one, so a screen reader announces a quote that expires.
  assert.ok(html.includes('</h2><div role="status"></div>'));
  assert.doesNotMatch(html, /data-state="blocked"| · expired| · unconfirmed/);
}

test("a fresh buy ticket shows every term with exact amounts", () => {
  const html = render(base("buy"));
  assert.match(html, /^<section class="card" aria-label="Buy ticket"><h2>Buy ticket<\/h2><div role="status"><\/div><p>Devnet preview\. Prices and liquidity can change, and you can lose funds\.<\/p>/);
  assert.deepEqual(facts(html), {
    "Side": "Buy LNTN with devSOL",
    "Token": "LNTN | Mint · synthetic-devnet-lantern",
    "Amount you pay": "1.5 devSOL | 1500000000 base units · 9 decimals · network fees are extra",
    "Expected output": "48210.9375 LNTN | 48210937500 base units · 6 decimals",
    "Worst output": "47728.828125 LNTN | Up to 1.00% below expected · 47728828125 base units · 6 decimals",
    "Price impact": "0.42%" + IMPACT_NOTE,
    "Bark fee": NO_FEE,
    "Venue fee": UNKNOWN + VENUE_NOTE,
    "Network fees": "0.00205428 devnet SOL | Signature 5000 lamports · priority 10000 lamports · rent 2039280 lamports · paid on top of the amount",
    "Quote freshness": "Fresh · quoted 5 s ago · expires in 25 s | Quoted 2026-12-29T09:00:00Z · Expires 2026-12-29T09:00:30Z · Checked 2026-12-29T09:00:05Z",
    "Last valid block height": "312000150" + BLOCK_NOTE,
    "Paid in": "devSOL | Mint · synthetic-devnet-sol",
  });
  assertReady(html, "buy");
  // The numbers that decide the trade stand out from the notes around them.
  assert.deepEqual([...html.matchAll(/<strong>(.*?)<\/strong>/g)].map(match => plain(match[1]!)),
    ["Buy LNTN with devSOL", "1.5 devSOL", "48210.9375 LNTN", "47728.828125 LNTN", "0% (0 bps)", "Fresh · quoted 5 s ago · expires in 25 s"]);
});

test("a fresh sell ticket spends the token for the quote asset", () => {
  const html = render(base("sell"));
  assert.match(html, /<h2>Sell ticket<\/h2>/);
  assert.deepEqual(facts(html), {
    "Side": "Sell LNTN for devSOL",
    "Token": "LNTN | Mint · synthetic-devnet-lantern",
    "Amount you sell": "25000 LNTN | 25000000000 base units · 6 decimals · network fees are extra",
    "Expected output": "0.771604938 devSOL | 771604938 base units · 9 decimals",
    "Worst output": "0.763888889 devSOL | Up to 1.00% below expected · 763888889 base units · 9 decimals",
    "Price impact": "0.42%" + IMPACT_NOTE,
    "Bark fee": NO_FEE,
    "Venue fee": UNKNOWN + VENUE_NOTE,
    "Network fees": "0.000015 devnet SOL | Signature 5000 lamports · priority 10000 lamports · rent 0 lamports · paid on top of the amount",
    "Quote freshness": "Fresh · quoted 5 s ago · expires in 25 s | Quoted 2026-12-29T09:00:00Z · Expires 2026-12-29T09:00:30Z · Checked 2026-12-29T09:00:05Z",
    "Last valid block height": "312000150" + BLOCK_NOTE,
    "Paid out in": "devSOL | Mint · synthetic-devnet-sol",
  });
  assertReady(html, "sell");
});

test("amounts stay exact up to the largest u64 and at every number of decimals", () => {
  const max = 2n ** 64n - 1n;
  const ticket = {...outputs("sell", {outAmount: observed(String(max)), otherAmountThreshold: observed("1")}),
    token: {mint: "synthetic-zero-decimals", symbol: "WHOLE", decimals: 0}} as MarketTicket;
  const repriced = {...ticket, quote: {...ticket.quote!, request: {...ticket.quote!.request, inputMint: "synthetic-zero-decimals"}}};
  const shown = facts(render(repriced));
  assert.equal(shown["Amount you sell"], "25000000000 WHOLE | 25000000000 base units · 0 decimals · network fees are extra");
  assert.equal(shown["Expected output"], "18446744073.709551615 devSOL | 18446744073709551615 base units · 9 decimals");
  assert.equal(shown["Worst output"], "0.000000001 devSOL | Up to 100.00% below expected · 1 base units · 9 decimals");
  // Read the text back with integers only. Any lost or moved digit changes the number.
  fc.assert(fc.property(fc.bigInt({min: 0n, max}), fc.integer({min: 0, max: 255}), (units, decimals) => {
    const text = decimalText(units, decimals);
    assert.match(text, /^(?:0|[1-9][0-9]*)(?:\.[0-9]*[1-9])?$/);
    const [whole, fraction = ""] = text.split(".");
    assert.ok(fraction.length <= decimals);
    assert.equal(BigInt(whole! + fraction.padEnd(decimals, "0")), units);
  }));
});

test("the shown distance to the worst output equals the order-entry preview", () => {
  const units = fc.bigInt({min: 1n, max: 2n ** 64n - 1n});
  fc.assert(fc.property(units, units, (a, b) => {
    const [minOut, expectedOut] = a < b ? [a, b] : [b, a];
    const quote = {requestId: "synthetic-request", expectedOut, minOut, totalLamports: 0n, lastValidBlockHeight: 1n, quotedAt: QUOTED};
    assert.equal(shortfallBps(expectedOut, minOut), orderEntryPreview(quote, expectedOut).slippageBps);
  }));
});

test("the last fresh second passes and the expiry second does not", () => {
  for (const side of SIDES) {
    const ticket = base(side);
    assertReady(render(ticket, QUOTED), side);
    assertReady(render(ticket, EXPIRES - 1), side);
    assert.ok(facts(render(ticket, EXPIRES - 1))["Quote freshness"]!.startsWith("Fresh · quoted 29 s ago · expires in 1 s"));
    for (const [now, ago] of [[EXPIRES, "0 s"], [EXPIRES + 119, "119 s"], [EXPIRES + 120, "2 min"], [EXPIRES + 7200, "2 h"], [EXPIRES + 172800, "2 days"]] as const) {
      const html = render(ticket, now);
      assert.equal(reason(html), "The quote expired at 2026-12-29T09:00:30Z. A new quote is needed.");
      const shown = facts(html);
      assert.ok(shown["Quote freshness"]!.startsWith("Expired " + ago + " ago | "), shown["Quote freshness"]);
      // The old numbers stay readable, but never as current ones.
      assert.match(shown["Expected output"]!, /^[0-9.]+ (?:LNTN|devSOL) · expired \| /);
      assert.match(shown["Worst output"]!, /^[0-9.]+ (?:LNTN|devSOL) · expired \| /);
      // Its costs aged with it.
      assert.match(shown["Network fees"]!, /^[0-9.]+ devnet SOL · expired \| /);
      assert.equal(shown["Bark fee"], NO_FEE);
      assert.equal(recordTicketReview(ticket, now), null);
    }
  }
});

test("a missing, unknown or unavailable quote blocks the review with its own words", () => {
  const nothing = {...base("buy").quote!.quote.outAmount, state: "unknown", value: null, observedAt: null};
  const failed = {...nothing, state: "unavailable"};
  for (const side of SIDES) {
    const cases: readonly (readonly [string, MarketTicket, string, string, string, string])[] = [
      ["null quote", altered(side, {quote: null}), "No quote was read for this ticket.", UNKNOWN, UNKNOWN, NOT_FRESH],
      ["absent quote", altered(side, {quote: undefined}), "No quote was read for this ticket.", UNKNOWN, UNKNOWN, NOT_FRESH],
      ["unknown", ticketExample(side, "unknown").ticket, "The quote is unknown. At least one output has no observation." + NEW_QUOTE, UNKNOWN, UNKNOWN, NOT_FRESH],
      ["unavailable", ticketExample(side, "unavailable").ticket, "The source could not supply a quote for this trade." + NEW_QUOTE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE],
      ["worst output unavailable", outputs(side, {outAmount: nothing, otherAmountThreshold: failed}),
        "The source could not supply a quote for this trade." + NEW_QUOTE, UNKNOWN, UNAVAILABLE, UNAVAILABLE],
      ["unlisted fact status", outputs(side, {outAmount: {...observed("5"), state: "OBSERVED"}, otherAmountThreshold: "7"}),
        "The quote is unknown. At least one output has no observation." + NEW_QUOTE, UNKNOWN, UNKNOWN, NOT_FRESH],
      ["quote without a trade", altered(side, {quote: {quote: base(side).quote!.quote}}), "The quote does not say which trade it is for.", INVALID, INVALID, NOT_FRESH],
      ["text as a quote", altered(side, {quote: "fresh"}), "The quote does not say which trade it is for.", INVALID, INVALID, NOT_FRESH],
    ];
    for (const [name, ticket, why, expected, worst, fresh] of cases) {
      const html = render(ticket), shown = facts(html);
      assert.equal(reason(html), why, name);
      assert.deepEqual([shown["Expected output"], shown["Worst output"]], [expected, worst], name);
      assert.ok(shown["Quote freshness"]!.startsWith(fresh + " | "), name);
      // No note speaks about numbers that are not there.
      assert.doesNotMatch(shown["Venue fee"]!, / \| /, name);
      assert.equal(recordTicketReview(ticket, QUOTED + 5), null, name);
    }
    // A venue that reports the expected output alone gives no protection, and the known half stays visible.
    const half = render(outputs(side, {otherAmountThreshold: nothing}));
    assert.equal(reason(half), "The quote is unknown. At least one output has no observation." + NEW_QUOTE);
    assert.match(facts(half)["Expected output"]!, / · unconfirmed \| /);
    assert.equal(facts(half)["Worst output"], UNKNOWN);
  }
});

test("a quote for another trade is withheld and its difference named", () => {
  const ask = (side: TicketSide, change: Shape) => requoted(side, quote => ({request: {...quote.request, ...change}}));
  for (const side of SIDES) {
    const {inputMint, outputMint, amount} = base(side).quote!.request;
    const cases: readonly (readonly [MarketTicket, string])[] = [
      [ticketExample(side, "mismatched").ticket, "amount"],
      [ask(side, {amount: Number(amount)}), "amount"],
      [ask(side, {amount: "0" + amount}), "amount"],
      [ask(side, {inputMint: outputMint, outputMint: inputMint}), "side"],
      [ask(side, {outputMint: "synthetic-devnet-other"}), "token"],
      [ask(side, {inputMint: inputMint.toUpperCase()}), "token"],
      [ask(side, {inputMint: undefined}), "token"],
      [ask(side, {network: "simulation"}), "network"],
      [ask(side, {network: "mainnet"}), "network"],
      [outputs(side, {inAmount: observed(amount + "0")}), "amount"],
      [ask(side, {inputMint: outputMint, outputMint: inputMint, amount: "1", network: "localnet"}), "network and side and amount"],
      [requoted(side, () => ({request: {}})), "network and token and amount"],
    ];
    for (const [ticket, difference] of cases) {
      const html = render(ticket), shown = facts(html);
      assert.equal(reason(html), "The quote is for a different " + difference + ". A quote for this exact trade is needed.");
      assert.deepEqual([shown["Expected output"], shown["Worst output"], shown["Venue fee"], shown["Network fees"]],
        [OTHER_TRADE, OTHER_TRADE, OTHER_TRADE, OTHER_TRADE]);
      assert.equal(shown["Quote freshness"], OTHER_TRADE + " | Checked 2026-12-29T09:00:05Z");
      assert.equal(recordTicketReview(ticket, QUOTED + 5), null);
      // None of the other trade's numbers reach the screen.
      for (const fact of [ticket.quote!.quote.outAmount, ticket.quote!.quote.otherAmountThreshold]) assert.ok(!html.includes(String(fact.value)));
    }
    // An input amount that the venue did not repeat is not a difference. The request still matches.
    assertReady(render(outputs(side, {inAmount: {...observed(null), state: "unknown"}})), side);
  }
});

test("malformed or contradicting quote numbers are never used", () => {
  const wrong = "An output of this quote is not a positive whole number of base units.";
  for (const value of ["0", "-1", "+1", "01", "1.5", "1e9", "0x10", " 1", "1\n", "", "١", "18446744073709551616", "9".repeat(400), 5, 5n, null, undefined, {}, ["5"]]) {
    for (const key of ["outAmount", "otherAmountThreshold"]) {
      const html = render(outputs("buy", {[key]: observed(value)}));
      assert.equal(reason(html), wrong, key + " " + String(value));
      assert.equal(facts(html)[key === "outAmount" ? "Expected output" : "Worst output"], INVALID);
    }
  }
  const crossed = render(outputs("sell", {otherAmountThreshold: observed("771604939")}));
  assert.equal(reason(crossed), "The worst output is above the expected output, so the quote contradicts itself.");
  assert.deepEqual([facts(crossed)["Expected output"], facts(crossed)["Worst output"]], [INVALID, INVALID]);
  // Equal outputs are a promise without slippage, and that is a valid quote.
  assert.match(facts(render(outputs("sell", {otherAmountThreshold: observed("771604938")})))["Worst output"]!, / \| Up to 0\.00% below expected · /);
});

test("a quote is fresh only between two known times", () => {
  const timed = (out: unknown, least: unknown, expiry: unknown) => requoted("buy", quote => ({
    quote: {...quote.quote, outAmount: {...observed("48210937500"), observedAt: out}, otherAmountThreshold: {...observed("47728828125"), observedAt: least}},
    expiry: {expiresAt: {...observed(expiry), state: expiry === null ? "unknown" : "observed"}}}));
  const cases: readonly (readonly [MarketTicket, unknown, string])[] = [
    ...[NaN, Infinity, -1, 1.5, "5", null, undefined, 253_402_300_800].map(now => [base("buy"), now, "The current time is unknown, so the quote cannot be checked."] as const),
    ...[null, undefined, NaN, -1, QUOTED + 0.5, String(QUOTED)].flatMap(at => [
      [timed(at, QUOTED, EXPIRES), QUOTED + 5, "The quote has no valid observation time."] as const,
      [timed(QUOTED, at, EXPIRES), QUOTED + 5, "The quote has no valid observation time."] as const]),
    ...[null, undefined, NaN, Infinity, 1e21, EXPIRES + 0.5].map(at => [timed(QUOTED, QUOTED, at), QUOTED + 5, "The quote has no valid expiry time."] as const),
    [base("buy"), QUOTED - 1, "The quote is dated after the current time."],
    [timed(QUOTED, QUOTED, QUOTED), QUOTED + 5, "The quote expires before it was observed."],
    [timed(QUOTED, QUOTED, 0), QUOTED + 5, "The quote expires before it was observed."],
  ];
  for (const [ticket, now, why] of cases) {
    const html = renderAt(ticket, now as number, {});
    assert.equal(reason(html), why, String(now));
    assert.match(facts(html)["Quote freshness"]!, /^Unknown — not established(?: \| (?:Quoted|Expires|Checked) [^|]*)?$/, why);
    assert.doesNotMatch(facts(html)["Quote freshness"]!, /NaN|Invalid|null|undefined/);
    assert.match(facts(html)["Expected output"]!, / · unconfirmed \| /);
    assert.equal(recordTicketReview(ticket, now as number), null);
  }
  // Two outputs are as old as the older one.
  assert.ok(facts(render(timed(QUOTED + 4, QUOTED + 2, EXPIRES)))["Quote freshness"]!.startsWith("Fresh · quoted 3 s ago"));
});

test("only an exact zero Bark fee is accepted, and an unreported venue fee is never zero", () => {
  assert.equal(facts(render(altered("buy", {barkFeeBps: 0n})))["Bark fee"], NO_FEE);
  for (const [fee, why] of [
    ...[1, -1, 0.5, 68, 10_000, 1n, -1n].map(rate => [rate, "The ticket states a Bark fee above or below zero. Bark charges no fee."] as const),
    ...[undefined, null, NaN, Infinity, "0", "", false, [], {}].map(rate => [rate, "The ticket does not state Bark's fee. A missing fee is never read as zero."] as const),
  ]) {
    for (const side of SIDES) {
      const ticket = altered(side, {barkFeeBps: fee}), html = render(ticket);
      assert.equal(reason(html), why, String(fee));
      assert.doesNotMatch(html, /Bark fee<\/dt>|0%|<dl/);
      assert.equal(recordTicketReview(ticket, QUOTED + 5), null);
    }
  }
  assert.match(facts(render(requoted("buy", () => ({fees: {feeBps: observed(25)}})), EXPIRES))["Venue fee"]!, /^0\.25% \(25 bps\) reported by the venue · expired \| /);
  const venue = (fee: unknown) => facts(render(requoted("buy", () => ({fees: {feeBps: fee}}))))["Venue fee"]!.split(" | ")[0];
  assert.equal(venue(observed(25)), "0.25% (25 bps) reported by the venue");
  assert.equal(venue(observed(0)), "0.00% (0 bps) reported by the venue");
  assert.equal(venue({...observed(0), state: "unknown"}), UNKNOWN);
  assert.equal(venue({...observed(0), state: "unavailable"}), UNAVAILABLE);
  assert.equal(venue(undefined), UNKNOWN);
  for (const rate of [-1, 0.5, 10_001, NaN, "25", null]) assert.equal(venue(observed(rate)), INVALID, String(rate));
});

test("network fees show a total only when every part is known", () => {
  const parts = ["signatureFeeLamports", "prioritizationFeeLamports", "rentFeeLamports"];
  const shown = (change: Shape) => facts(render(requoted("buy", quote => ({fees: {...quote.fees, ...change}}))))["Network fees"]!.split(" | ");
  assert.equal(shown({rentFeeLamports: observed("0")})[0], "0.000015 devnet SOL");
  const max = observed("18446744073709551615");
  assert.equal(shown(Object.fromEntries(parts.map(part => [part, max])))[0], "55340232221.128654845 devnet SOL");
  assert.equal(shown(Object.fromEntries(parts.map(part => [part, observed("0")])))[0], "0 devnet SOL");
  for (const part of parts) {
    for (const [fact, text, word] of [
      ...[undefined, null, {...observed("0"), state: "unknown"}].map(value => [value, UNKNOWN, "unknown"] as const),
      [{...observed("0"), state: "unavailable"}, UNAVAILABLE, "unavailable"] as const,
      ...["", "-1", "01", "1.5", "18446744073709551616", 0, 5000, null].map(value => [observed(value), INVALID, "invalid"] as const),
    ]) {
      const [total, note] = shown({[part]: fact});
      assert.equal(total, text, part);
      assert.equal(note!.split(" · ").filter(entry => entry.endsWith(" " + word)).length, 1, "the missing part keeps its own state");
      assert.equal(note!.match(/ [0-9]+ lamports/g)?.length, 2);
    }
  }
  assert.deepEqual(shown(Object.fromEntries(parts.map(part => [part, undefined]))), [UNKNOWN]);
  // An unknown network fee is shown as unknown. It does not turn a fresh quote into a stale one.
  assertReady(render(requoted("buy", () => ({fees: undefined}))), "buy");
});

test("a ticket that is not a plain devnet buy or sell is refused whole", () => {
  const assets = "The ticket does not name two different assets with known decimals.";
  const units = "The amount is not a positive whole number of base units.";
  const network = "This is not a devnet ticket. Only devnet tickets can be reviewed.";
  const {token, quoteAsset} = base("buy");
  const cases: readonly (readonly [unknown, string])[] = [
    ...[null, undefined, "ticket", 7, []].map(ticket => [ticket, network] as const),
    // Inherited fields are not the ticket's own.
    [Object.create(base("buy")), network],
    ...["mainnet", "mainnet-beta", "simulation", "Devnet", undefined].map(value => [altered("buy", {network: value}), network] as const),
    ...["swap", "BUY", "", null, undefined].map(value => [altered("buy", {side: value}), "The ticket is neither a buy nor a sell."] as const),
    ...[null, undefined, {}, quoteAsset, {...token, mint: ""}, {...token, mint: "two words"}, {...token, mint: "hidden\u200b"}, {...token, mint: "x".repeat(129)},
      ...[-1, 1.5, 256, NaN, "6", null, undefined].map(decimals => ({...token, decimals}))].map(value => [altered("buy", {token: value}), assets] as const),
    [altered("sell", {quoteAsset: {...quoteAsset, decimals: undefined}}), assets],
    ...["0", "-5", "1.5", "01", "1e9", "", "18446744073709551616", 1500000000, 1500000000n, null].map(value => [altered("buy", {amount: value}), units] as const),
  ];
  for (const [ticket, why] of cases) {
    const html = render(ticket as MarketTicket);
    assert.equal(reason(html), why);
    assert.match(html, /<h2>Trade ticket refused<\/h2>/);
    assert.doesNotMatch(html, /<dl|LNTN|devSOL|synthetic-devnet/);
    assert.equal(recordTicketReview(ticket as MarketTicket, QUOTED + 5), null);
  }
});

test("a token symbol cannot hide, vouch for itself or pass as the quote asset", () => {
  const named = (symbol: unknown) => facts(render(altered("buy", {token: {...base("buy").token, symbol}})));
  for (const symbol of ["", "  ", "Safe Coin", "ｓａｆｅ", "LN\u200bTN", "\u202eNTNL", "L\nN", "x".repeat(33), undefined, null, 7,
    "devSOL", "DEVSOL", " dev sol ", "ｄｅｖＳＯＬ", "devSOL\ufe0f"]) {
    const shown = named(symbol);
    assert.equal(shown["Side"], "Buy synthetic-devnet-lantern with devSOL", JSON.stringify(symbol));
    assert.match(shown["Expected output"]!, /^48210\.9375 synthetic-devnet-lantern \| /);
  }
  assert.equal(named("Ænima 猫")["Token"], "Ænima 猫 | Mint · synthetic-devnet-lantern");
  const html = render(altered("buy", {token: {...base("buy").token, symbol: "<img src=x>"}}));
  assert.doesNotMatch(html, /<img/);
});

test("a recorded review counts only for its own terms and never for others", () => {
  for (const side of SIDES) {
    const ticket = base(side), review = recordTicketReview(ticket, QUOTED + 7);
    assert.ok(review);
    assert.deepEqual(Object.keys(review).sort(), ["reviewedAt", "terms"]);
    const name = side === "buy" ? "Buy" : "Sell";
    const html = render(ticket, QUOTED + 8, {review});
    assert.ok(html.includes(recorded(name, "2026-12-29T09:00:07Z")));
    // The button stays usable, so the keyboard focus is not lost.
    assert.ok(html.includes(`aria-describedby="ticket-effect">${CONFIRM[side]} again</button>`));
    const other = side === "buy" ? "sell" : "buy";
    const changed: readonly (readonly [string, string])[] = [
      ["no review", render(ticket)],
      ["another side", render(base(other), QUOTED + 8, {review})],
      ["a worse output", render(outputs(side, {otherAmountThreshold: observed("1")}), QUOTED + 8, {review})],
      ["a renewed quote", render(requoted(side, quote => ({expiry: {...quote.expiry, expiresAt: observed(EXPIRES - 1)}})), QUOTED + 8, {review})],
      ["other decimals", render(altered(side, {token: {...ticket.token, decimals: 7}}), QUOTED + 8, {review})],
      ["a venue fee", render(requoted(side, quote => ({fees: {...quote.fees, feeBps: observed(100)}})), QUOTED + 8, {review})],
      ["a higher network fee", render(requoted(side, quote => ({fees: {...quote.fees, prioritizationFeeLamports: observed("10001")}})), QUOTED + 8, {review})],
      ["an expired quote", render(ticket, EXPIRES, {review})],
      ["paused reads", render(ticket, QUOTED + 8, {review, available: false})],
    ];
    for (const [change, markup] of changed) {
      assert.doesNotMatch(markup, REVIEWED, change);
      assert.ok(markup.includes('<p role="status"></p>'), change);
    }
  }
});

// The source's own marks, made by the evidence package as a host would make them.
const marked = (fact: unknown, limit: number) => {
  const entry = fact as Evidence<unknown>;
  return withFreshness(entry, QUOTED + 5, {...DEFAULT_FRESHNESS_POLICY, freshnessSeconds: {[entry.method]: limit}});
};
const spots = [["quote", "outAmount"], ["quote", "otherAmountThreshold"], ["expiry", "expiresAt"]] as const;
/** The ticket with one fact of its quote replaced by what `change` makes of it. */
function refact(ticket: MarketTicket, [group, key]: readonly [string, string], change: (fact: unknown) => unknown): MarketTicket {
  const quote = ticket.quote as unknown as Record<string, Shape>;
  return {...ticket, quote: {...quote, [group]: {...quote[group], [key]: change(quote[group]![key])}}} as unknown as MarketTicket;
}

test("a stale mark on either output blocks the ticket as expired", () => {
  for (const side of SIDES) {
    const cases = [...spots.map(spot => refact(base(side), spot, fact => marked(fact, 4))), ticketExample(side, "stale").ticket,
      // Both outputs at once, and a mark that carries nothing but its state.
      spots.slice(0, 2).reduce((ticket, spot) => refact(ticket, spot, fact => marked(fact, 0)), base(side)),
      refact(base(side), spots[0], fact => ({...fact as object, freshness: {state: "stale"}}))];
    const review = recordTicketReview(base(side), QUOTED + 5);
    for (const ticket of cases) {
      const html = render(ticket, QUOTED + 5, {review}), shown = facts(html);
      assert.equal(reason(html), MARKED_STALE);
      assert.equal(shown["Quote freshness"], "Expired — marked stale by the source | Quoted 2026-12-29T09:00:00Z · Expires 2026-12-29T09:00:30Z · Checked 2026-12-29T09:00:05Z");
      for (const row of ["Expected output", "Worst output", "Price impact", "Network fees", "Last valid block height"]) assert.match(shown[row]!, / · expired \| /, row);
      assert.doesNotMatch(html, /Fresh · /);
      assert.equal(recordTicketReview(ticket, QUOTED + 5), null);
      // The mark needs no clock, and no later or unknown time lifts it.
      for (const now of [QUOTED, EXPIRES, QUOTED - 1, NaN]) {
        const later = renderAt(ticket, now, {});
        assert.equal(reason(later), MARKED_STALE);
        assert.match(facts(later)["Quote freshness"]!, /^Expired — marked stale by the source(?: \| |$)/);
        assert.equal(recordTicketReview(ticket, now), null);
      }
    }
    // A mark does not turn a missing or foreign quote into one that was once good.
    const absent = refact(base(side), spots[1], fact => ({...fact as object, state: "unknown", value: null, freshness: {state: "stale"}}));
    assert.match(reason(render(absent)), /^The quote is unknown\. /);
    const foreign = refact(ticketExample(side, "mismatched").ticket, spots[0], fact => marked(fact, 4));
    assert.match(reason(render(foreign)), /^The quote is for a different amount\. /);
    const open = refact(base(side), spots[2], fact => ({...fact as object, state: "unknown", value: null, freshness: {state: "stale"}}));
    assert.equal(reason(render(open)), "The quote has no valid expiry time.");
  }
});

test("a fresh, unknown or absent mark leaves the ticket as it was", () => {
  const fresh = (fact: unknown) => marked(fact, 5);
  const unknown = (fact: unknown) => withFreshness(fact as Evidence<unknown>, QUOTED + 5);
  const own = (freshness: unknown) => (fact: unknown) => ({...fact as object, freshness});
  assert.deepEqual([fresh, unknown].map(mark => mark(base("buy").quote!.quote.outAmount).freshness.state), ["fresh", "unknown"]);
  const marks = [fresh, unknown, own(undefined), own(null), own({}), own("stale"), own(Object.create({state: "stale"}))];
  for (const side of SIDES) {
    for (const mark of marks) {
      const ticket = spots.reduce((next, spot) => refact(next, spot, mark), base(side));
      assertReady(render(ticket), side);
      assert.equal(render(ticket), render(base(side)));
      assert.deepEqual(recordTicketReview(ticket, QUOTED + 5), recordTicketReview(base(side), QUOTED + 5));
      // The clock still decides as before.
      assert.equal(render(ticket, EXPIRES), render(base(side), EXPIRES));
    }
  }
});

test("a quote that lasts 30 s is ready and one of 31 s is blocked as unknown", () => {
  assert.equal(MAX_QUOTE_SECONDS, 30);
  const lasting = (side: TicketSide, seconds: number, limit: Shape = {}) => ({...refact(base(side), spots[2], fact => ({...fact as object, value: QUOTED + seconds})), ...limit}) as MarketTicket;
  const long = (seconds: number, limit: number) => "The quote lasts " + seconds + " s. At most " + limit + " s is accepted." + NEW_QUOTE;
  for (const side of SIDES) {
    assertReady(render(lasting(side, 30)), side);
    assert.ok(recordTicketReview(lasting(side, 30), QUOTED + 5));
    for (const now of [QUOTED, QUOTED + 5, QUOTED + 31]) {
      const html = render(lasting(side, 31), now), shown = facts(html);
      assert.equal(reason(html), long(31, 30));
      assert.ok(shown["Quote freshness"]!.startsWith(NOT_FRESH + " | "));
      assert.match(shown["Expected output"]!, / · unconfirmed \| /);
      assert.equal(recordTicketReview(lasting(side, 31), now), null);
    }
    // The older output starts the lifetime.
    const older = refact(lasting(side, 30), spots[1], fact => ({...fact as object, observedAt: QUOTED - 1}));
    assert.equal(reason(render(older)), long(31, 30));
    // The host may set another limit. The screen and the recorded review read the same one.
    assertReady(render(lasting(side, 60, {maxQuoteSeconds: 60})), side);
    assert.ok(recordTicketReview(lasting(side, 60, {maxQuoteSeconds: 60}), QUOTED + 5));
    assert.equal(reason(render(lasting(side, 61, {maxQuoteSeconds: 60}))), long(61, 60));
    assert.equal(reason(render(lasting(side, 30, {maxQuoteSeconds: 10}))), long(30, 10));
    // A limit inside the quote is the source's word and not the host's.
    assert.equal(reason(render(refact(lasting(side, 31), ["expiry", "maxQuoteSeconds"], () => 60))), long(31, 30));
    for (const limit of [0, -1, 0.5, NaN, Infinity, "30", null]) {
      const ticket = lasting(side, 30, {maxQuoteSeconds: limit});
      assert.equal(reason(render(ticket)), "The ticket's limit on the quote lifetime is not a positive whole number of seconds.", String(limit));
      assert.equal(recordTicketReview(ticket, QUOTED + 5), null);
    }
  }
});

const impactSpot = ["quote", "priceImpactPct"] as const, blockSpot = ["expiry", "lastValidBlockHeight"] as const;
test("price impact and the last valid block height are shown as reported, or as unknown and never 0", () => {
  const impact = (fact: unknown) => facts(render(refact(base("buy"), impactSpot, () => fact)))["Price impact"];
  const block = (fact: unknown) => facts(render(refact(base("buy"), blockSpot, () => fact)))["Last valid block height"];
  for (const [value, text] of [[0.0012, "0.12%"], [-0.0007631565356189989, "-0.07631565356189989%"], [0.07, "7%"], [1.5, "150%"], [0, "0%"], [-0, "0%"], [1e-9, "0.0000001%"]] as const) {
    assert.equal(impact(observed(value)), text + IMPACT_NOTE);
  }
  for (const value of ["1", "312000150", "9007199254740993", "18446744073709551615"]) assert.equal(block(observed(value)), value + BLOCK_NOTE);
  for (const [read, note, wrong] of [
    // No note speaks about an estimate that is not there. The block height is never checked, reported or not.
    [impact, "", [NaN, Infinity, "0.0012", "0", 5n, null, undefined, {}]],
    // A provider record uses a height of 0 for one that was not reported.
    [block, BLOCK_NOTE, ["0", "-1", "01", "1.5", "18446744073709551616", 312000150, 312000150n, null, undefined]],
  ] as const) {
    for (const fact of [undefined, null, {}, {...observed(null), state: "unknown"}, {...observed(0), state: "unknown"}]) assert.equal(read(fact), UNKNOWN + note);
    assert.equal(read({...observed(0), state: "unavailable"}), UNAVAILABLE + note);
    for (const value of wrong) assert.equal(read(observed(value)), INVALID + note, String(value));
  }
  // A limit that nobody reported is unknown. It does not make a fresh quote unusable.
  for (const side of SIDES) assertReady(render(refact(refact(base(side), impactSpot, () => undefined), blockSpot, () => undefined)), side);
  // The numbers of another trade stay off the screen here too.
  const foreign = facts(render(ticketExample("buy", "mismatched").ticket));
  assert.deepEqual([foreign["Price impact"], foreign["Last valid block height"]], [OTHER_TRADE, OTHER_TRADE + BLOCK_NOTE]);
  // The percentage reads back as the very number that was reported, so nothing was rounded or lost.
  fc.assert(fc.property(fc.double({noNaN: true, noDefaultInfinity: true}), value => {
    const text = impactPercent(value)!;
    assert.match(text, /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*[1-9])?%$/);
    assert.ok(Number(text.slice(0, -1) + "e-2") === value, text);
  }));
});

test("a changed limit needs a new review", () => {
  for (const side of SIDES) {
    const ticket = base(side), review = recordTicketReview(ticket, QUOTED + 7);
    assert.match(render(ticket, QUOTED + 8, {review}), REVIEWED);
    const changed: readonly (readonly [string, MarketTicket])[] = [
      ["a higher impact", refact(ticket, impactSpot, () => observed(0.05))],
      ["an impact that differs in its last digit", refact(ticket, impactSpot, () => observed(0.004200000000000001))],
      ["an impact of the other sign", refact(ticket, impactSpot, () => observed(-0.0042))],
      ["an impact no longer reported", refact(ticket, impactSpot, () => undefined)],
      ["an impact marked stale", refact(ticket, impactSpot, fact => marked(fact, 4))],
      ["another block height", refact(ticket, blockSpot, () => observed("312000151"))],
      ["a block height no longer reported", refact(ticket, blockSpot, () => undefined)],
    ];
    for (const [change, other] of changed) {
      const html = render(other, QUOTED + 8, {review});
      // Ready, so only the changed term can have dropped the review.
      assertReady(html, side);
      assert.doesNotMatch(html, REVIEWED, change);
      assert.match(render(other, QUOTED + 8, {review: recordTicketReview(other, QUOTED + 8)}), REVIEWED, change);
    }
  }
});

test("a cost or limit that its source marks stale says so beside its value", () => {
  const rows = (group: string, key: string) => facts(render(refact(requoted("buy", quote => ({fees: {...quote.fees, feeBps: {...quote.fees.signatureFeeLamports, value: 30}}})),
    [group, key], fact => marked(fact, 4))));
  assert.equal(rows("quote", "priceImpactPct")["Price impact"], "0.42% · marked stale by the source" + IMPACT_NOTE);
  assert.equal(rows("expiry", "lastValidBlockHeight")["Last valid block height"], "312000150 · marked stale by the source" + BLOCK_NOTE);
  assert.equal(rows("fees", "feeBps")["Venue fee"], "0.30% (30 bps) reported by the venue · marked stale by the source" + VENUE_NOTE);
  assert.equal(rows("fees", "prioritizationFeeLamports")["Network fees"], "0.00205428 devnet SOL · marked stale by the source"
    + " | Signature 5000 lamports · priority 10000 lamports marked stale by the source · rent 2039280 lamports · paid on top of the amount");
});

test("paused reads block a ticket whose quote would still be fresh", () => {
  const html = render(base("buy"), QUOTED + 5, {available: false});
  assert.equal(reason(html), "Reads are paused in this workspace. The quote cannot be checked now.");
  // The last reading stays visible, and nothing says that it was checked again.
  assert.equal(facts(html)["Quote freshness"], "Unknown — reads are paused | Quoted 2026-12-29T09:00:00Z · Expires 2026-12-29T09:00:30Z");
  assert.match(facts(html)["Expected output"]!, / · unconfirmed \| /);
  assert.match(facts(html)["Network fees"]!, / devnet SOL · unconfirmed \| /);
  // The ticket's own problem comes first. It stays after reads resume.
  assert.match(reason(render(base("buy"), EXPIRES, {available: false})), /^The quote expired at /);
});

// The marketplace's own quote service and the public API client, with an injected venue and no socket.
type Report = Extract<VenueQuoteObservation, {state: "observed"}>["value"];
async function routePreview(request: RouteQuoteRequest, answer: (request: RouteQuoteRequest) => Report) {
  const context = {source: "Synthetic devnet venue", observedAt: QUOTED, coverage: {examined: 1, total: null}, confidence: null};
  const service = new RouteQuoteService({quote: async asked => ({state: "observed", context, value: answer(asked)})}, {evidence, createEvidenceBundle});
  const preview = await service.preview(request);
  const client = new BarkApiClient("http://fixture.invalid", async (_input, init) => {
    assert.equal(init?.method, "GET");
    const body = {projectId: "synthetic-lantern", listing: evidence("fact", "synthetic.listing", {state: "unknown"}), state: preview.state, coverage: preview.coverage, preview};
    return new Response(JSON.stringify(body, (_key, value: unknown) => typeof value === "bigint" ? String(value) : value),
      {headers: {"content-type": "application/json", "cache-control": "no-store"}});
  });
  const {inputMint, outputMint, amount} = request;
  return (await client.request("GET /market/projects/:projectId/quote",
    {params: {projectId: "synthetic-lantern"}, query: {inputMint, outputMint, amount: String(amount), network: "devnet"}})).preview;
}

test("a marketplace route preview becomes a ticket as it is, for both sides", async () => {
  for (const side of SIDES) {
    const {inputMint, outputMint, amount} = base(side).quote!.request;
    const [expected, worst] = side === "buy" ? [48210937500n, 47728828125n] : [771604938n, 763888889n];
    const request = {inputMint, outputMint, amount: BigInt(amount), network: "devnet"} as const;
    const full = (asked: RouteQuoteRequest): Report => ({request: asked, quote: {inAmount: asked.amount, outAmount: expected, otherAmountThreshold: worst, priceImpactPct: 0.0042},
      fees: {feeBps: 30, signatureFeeLamports: 5000n, prioritizationFeeLamports: 10000n, rentFeeLamports: side === "buy" ? 2039280n : 0n},
      expiry: {expiresAt: EXPIRES, lastValidBlockHeight: 312000150n}});
    const ticket = {...base(side), quote: await routePreview(request, full)};
    const html = render(ticket);
    assertReady(html, side);
    assert.deepEqual({...facts(html), "Venue fee": ""}, {...facts(render(base(side))), "Venue fee": ""});
    assert.match(facts(html)["Venue fee"]!, /^0\.30% \(30 bps\) reported by the venue/);

    // Limits that the venue left out stay unknown after the whole trip, and the ticket is still ready.
    const bare = render({...base(side), quote: await routePreview(request, asked =>
      ({...full(asked), quote: {...full(asked).quote, priceImpactPct: null}, expiry: {expiresAt: EXPIRES}}))});
    assertReady(bare, side);
    assert.deepEqual([facts(bare)["Price impact"], facts(bare)["Last valid block height"]], [UNKNOWN, UNKNOWN + BLOCK_NOTE]);

    // A venue without an expiry stays blocked, and so does one that answers for another amount.
    const open = {...base(side), quote: await routePreview(request, asked => ({...full(asked), expiry: {}}))};
    assert.equal(reason(render(open)), "The quote has no valid expiry time.");
    const swapped = {...base(side), quote: await routePreview(request, asked => full({...asked, amount: asked.amount + 1n}))};
    assert.equal(reason(render(swapped)), "The source could not supply a quote for this trade." + NEW_QUOTE);
    // The other side's ticket refuses this preview.
    const other = side === "buy" ? "sell" : "buy";
    assert.match(reason(render({...base(other), quote: ticket.quote})), /^The quote is for a different side and amount\. /);
  }
});

// ReleaseScreen keeps the open ticket in a hook. The harness runs its hooks as its own and calls the real handlers
// while rendering, which the server renderer supports by rendering again with the updated state. The ticket parts
// have no hooks, so the harness may open them up to find their controls. A link moves to the page that it names.
type Props = {children?: ReactNode; id?: string; href?: string; disabled?: boolean; onClick?: () => void;
  onChange?: (event: object) => void};
type Step = (tree: ReactNode, go: (page: Page) => void, resume: (available: boolean) => void) => void;
const stateless: readonly unknown[] = [MarketTicketEntry, MarketTicketScreen, MarketTradeTicket];
function elements(node: ReactNode): ReactElement<Props>[] {
  return Children.toArray(node).flatMap(child => {
    if (!isValidElement<Props>(child)) return [];
    const inner = stateless.includes(child.type) ? (child.type as (props: Props) => ReactNode)(child.props) : child.props.children;
    return [child, ...elements(inner)];
  });
}
function one(tree: ReactNode, name: string, match: (element: ReactElement<Props>) => boolean): Props {
  const found = elements(tree).filter(match);
  assert.equal(found.length, 1, name);
  return found[0]!.props;
}
const follow = (name: string): Step => (tree, go) => {
  const link = one(tree, name, element => element.type === "a" && Children.toArray(element.props.children).join("") === name);
  const page = link.href!.slice(1);
  assert.ok(Object.hasOwn(titles, page), name + " leads to a screen that exists");
  link.onClick?.();
  go(page as Page);
};
const visit = (page: Page): Step => (_tree, go) => go(page);
const resumeReads: Step = (_tree, _go, resume) => resume(true);
const condition = (value: TicketCondition): Step => tree =>
  one(tree, "condition", element => element.type === "select").onChange!({target: {value}});
const confirm: Step = tree => {
  const button = one(tree, "confirm", element => element.type === "button");
  assert.notEqual(button.disabled, true, "a blocked ticket cannot be confirmed");
  button.onClick!();
};

function drive(start: Page, steps: readonly Step[], {project = null, ...props}: {project?: string | null; available?: boolean} = {}): {html: string; page: Page} {
  let ran = 0, last = start;
  function Harness() {
    const next = useRef(0);
    const [page, go] = useState(start);
    const [available, resume] = useState(props.available ?? true);
    const [, again] = useState(0);
    last = page;
    const tree = ReleaseScreen({project, page, available});
    const step = steps[next.current];
    if (step) {
      next.current += 1;
      ran += 1;
      step(tree, go, resume);
      again(ran);
    }
    return tree;
  }
  const network = globalThis.fetch;
  globalThis.fetch = () => assert.fail("a ticket reached for the network");
  try {
    const html = renderToStaticMarkup(createElement(Harness));
    assert.equal(ran, steps.length, "every step ran once");
    return {html, page: last};
  } finally {
    globalThis.fetch = network;
  }
}
const screen = (page: Page, project: string | null = null) => renderToStaticMarkup(createElement(ReleaseScreen, {page, project}));

test("both tickets open from the marketplace and Back returns there", () => {
  const market = screen("market");
  assert.match(market, /<h2>Devnet buy and sell tickets<\/h2><p>Synthetic example · Test profile\. Read the full terms/);
  for (const side of SIDES) {
    const open = follow("Review " + side + " ticket");
    const {html, page} = drive("market", [open]);
    assert.equal(page, "review");
    assert.ok(html.includes(render(base(side))), "the screen shows the same ticket as the component");
    assert.match(html, /Synthetic example · Test profile · Frozen clock\. Not read from any account, venue or chain\./);
    // The fixture picker is folded away, so the ticket comes first.
    assert.match(html, /<details><summary>Test another quote condition<\/summary>/);
    assert.ok(html.includes('<a id="ticket-back" href="#market">Back to marketplace</a>'));
    assert.match(html, new RegExp('<a href="#review" aria-current="true">' + (side === "buy" ? "Buy" : "Sell") + "</a>"));
    assert.equal(html.match(/aria-current/g)?.length, 1);
    // The curve intent review of this page gives way to an open ticket.
    assert.doesNotMatch(html, /No selected intent|Fee waterfall/);
    const back = drive("market", [open, follow("Back to marketplace")]);
    assert.deepEqual(back, {html: market, page: "market"});
  }
});

test("the user reviews a buy and then a sell without signing or sending", () => {
  const buy = [follow("Review buy ticket"), confirm], sell = [...buy, follow("Sell")];
  const bought = drive("market", buy).html;
  assert.ok(bought.includes(recorded("Buy", "2026-12-29T09:00:05Z")));
  // The buy review does not carry over to the sell ticket.
  const switched = drive("market", sell).html;
  assert.doesNotMatch(switched, REVIEWED);
  assertReady(switched, "sell");
  const sold = drive("market", [...sell, confirm]).html;
  assert.ok(sold.includes(recorded("Sell", "2026-12-29T09:00:05Z")));
  assert.equal(sold.match(/class="chip"/g)?.length, 1);
  // Opening the same ticket again starts without a review.
  const again = drive("market", [follow("Review buy ticket"), confirm, follow("Back to marketplace"), follow("Review buy ticket")]);
  assert.doesNotMatch(again.html, REVIEWED);
});

test("each quote condition can be opened on both sides, and only the fresh one can be confirmed", () => {
  const reasons: Record<TicketCondition, RegExp | null> = {fresh: null, expired: /^The quote expired at /, unknown: /^The quote is unknown\./,
    unavailable: /^The source could not supply a quote/, mismatched: /^The quote is for a different amount\. /,
    stale: /^The source marks this quote as stale\. /, overlong: /^The quote lasts 31 s\. /};
  assert.deepEqual(Object.keys(ticketConditions), Object.keys(reasons));
  for (const side of SIDES) {
    for (const [value, expected] of Object.entries(reasons) as [TicketCondition, RegExp | null][]) {
      const {html} = drive("market", [follow("Review " + side + " ticket"), confirm, condition(value)]);
      assert.ok(html.includes(`<option value="${value}" selected="">${ticketConditions[value]}</option>`));
      assert.doesNotMatch(html, REVIEWED, "a new quote drops the old review");
      if (expected === null) assertReady(html, side);
      else assert.match(reason(html), expected);
      // The condition stays while the side changes.
      const other = drive("market", [follow("Review " + side + " ticket"), condition(value), follow(side === "buy" ? "Sell" : "Buy")]);
      assert.ok(other.html.includes(`<option value="${value}" selected="">`));
      assert.ok(other.html.includes(side === "buy" ? "<h2>Sell ticket</h2>" : "<h2>Buy ticket</h2>"));
    }
  }
});

test("an open ticket is blocked while the workspace is unavailable, even if its handler still runs", () => {
  const force: Step = tree => one(tree, "confirm", element => element.type === "button").onClick!();
  const {html} = drive("market", [follow("Review buy ticket"), force], {available: false});
  assert.equal(reason(html), "Reads are paused in this workspace. The quote cannot be checked now.");
  // Nothing was recorded meanwhile, so no review appears once reads resume.
  const resumed = drive("market", [follow("Review buy ticket"), force, resumeReads], {available: false}).html;
  assertReady(resumed, "buy");
  assert.doesNotMatch(resumed, REVIEWED);
  // An available workspace refuses an expired quote in the same way.
  assert.match(reason(drive("market", [follow("Review sell ticket"), condition("expired"), force]).html), /^The quote expired at /);
});

test("a ticket never replaces the review of a curve intent and stays off every other screen", () => {
  const project = "Copper Finch";
  const intentReview = screen("review", project);
  assert.match(intentReview, /<h2>No selected intent<\/h2>/);
  for (const page of (Object.keys(titles) as Page[]).filter(key => key !== "market" && key !== "review")) {
    const left = drive("market", [follow("Review buy ticket"), visit(page)], {project});
    assert.equal(left.html, screen(page, project), page);
    assert.doesNotMatch(left.html, /(?:Buy|Sell) ticket|ticket-open|ticket-back/, page);
    assert.equal(drive("market", [follow("Review buy ticket"), visit(page), visit("review")], {project}).html, intentReview, page);
  }
  // The review page without an open ticket is unchanged, and the marketplace alone does not open one.
  assert.equal(drive("market", [visit("review")], {project}).html, intentReview);
});

test("the ticket check never throws on plain data and is ready only for a fresh, matching quote", () => {
  const value = fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.bigInt(), fc.string(), fc.constantFrom("observed", "devnet", "buy", "1500000000", QUOTED, EXPIRES));
  const path = fc.constantFrom("network", "side", "token.mint", "token.decimals", "quoteAsset.mint", "amount", "barkFeeBps", "quote", "quote.request",
    "quote.request.inputMint", "quote.request.outputMint", "quote.request.amount", "quote.request.network", "quote.quote", "quote.quote.inAmount.value",
    "quote.quote.outAmount", "quote.quote.outAmount.state", "quote.quote.outAmount.value", "quote.quote.outAmount.observedAt",
    "quote.quote.otherAmountThreshold.value", "quote.expiry", "quote.expiry.expiresAt.value", "quote.expiry.expiresAt.state",
    "quote.quote.outAmount.freshness", "quote.quote.priceImpactPct", "quote.quote.priceImpactPct.value", "quote.expiry.lastValidBlockHeight.value", "maxQuoteSeconds");
  let ready = 0, blocked = 0;
  fc.assert(fc.property(fc.constantFrom(...SIDES), path, value, (side, where, replacement) => {
    const ticket = structuredClone(base(side)) as unknown as Shape;
    const keys = where.split("."), last = keys.pop()!;
    keys.reduce((node, key) => node[key] as Shape, ticket)[last] = replacement;
    const hostile = ticket as unknown as MarketTicket;
    const check = checkTicket(hostile, QUOTED + 5), html = render(hostile);
    if (check.status !== "ready") {
      blocked++;
      assert.equal(reason(html), check.reason);
      return;
    }
    ready++;
    // Ready means that the four facts a user relies on are still true, whatever was replaced.
    const {request, quote, expiry} = hostile.quote!;
    assert.equal(request.amount, hostile.amount);
    assert.equal(request.inputMint, (side === hostile.side ? side : hostile.side) === "buy" ? hostile.quoteAsset.mint : hostile.token.mint);
    assert.ok(BigInt(quote.otherAmountThreshold.value!) <= BigInt(quote.outAmount.value!));
    assert.ok(expiry.expiresAt.value! > QUOTED + 5);
    assert.ok(expiry.expiresAt.value! - Math.min(quote.outAmount.observedAt!, quote.otherAmountThreshold.observedAt!) <= (hostile.maxQuoteSeconds ?? 30));
    assert.ok(hostile.barkFeeBps === 0 || hostile.barkFeeBps === 0n);
    assertReady(html, hostile.side);
  }), {numRuns: 600, seed: 20261229});
  assert.ok(ready > 5 && blocked > 100, "both outcomes were reached: " + ready + " ready, " + blocked + " blocked");
});

test("a new visit starts on a fresh quote without a review", () => {
  assert.deepEqual(openTicket("sell"), {side: "sell", condition: "fresh", review: null});
});
