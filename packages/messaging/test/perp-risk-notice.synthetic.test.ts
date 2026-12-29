import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoSecrets } from "@bark/support";
import * as noticeModule from "../src/perp-risk-notice.js";
import { perpRiskNotice, type PerpRiskNotice } from "../src/perp-risk-notice.js";

// Synthetic figures in the shape of the venue's `clearinghouseState` answer. No test opens a connection.
const NOW = Date.UTC(2027, 0, 15, 8, 0, 0, 900);
const READ_AT = NOW - 1_000;
const MAX_AGE = 10_000;
const AHEAD = 2_000;

type Json = Record<string, unknown>;

/** An isolated long, with every field that the venue sends. */
const LONG: Json = {
  coin: "ETH", szi: "0.0335", leverage: { type: "isolated", value: 20, rawUsd: "-95.059824" }, entryPx: "2986.3",
  positionValue: "100.51675", unrealizedPnl: "0.4757", returnOnEquity: "0.0951", liquidationPx: "2866.26936529",
  marginUsed: "5.456926", maxLeverage: 25, cumFunding: { allTime: "514.085417", sinceOpen: "0.0", sinceChange: "0.0" },
};
/** A cross short. */
const SHORT: Json = {
  ...LONG, coin: "DOGE", szi: "-1500.0", leverage: { type: "cross", value: 5 }, entryPx: "0.1435",
  positionValue: "202.5", liquidationPx: "0.1666", marginUsed: "40.5",
};

/** The notice for `position`, which goes through JSON as the venue's answer does. */
const notice = (position: Json, more: { coin?: unknown; nowMs?: unknown; venueTimeMs?: unknown } = {}): PerpRiskNotice => {
  const { coin = position.coin, nowMs = NOW, venueTimeMs = READ_AT } = more;
  return perpRiskNotice({ coin: coin as string, nowMs: nowMs as number },
    { position: JSON.parse(JSON.stringify(position)) as unknown, venueTimeMs });
};
const lines = (...text: string[]): PerpRiskNotice => ({ state: "notice", text: text.join("\n") });
const unavailable = (reason: string) => ({ state: "unavailable", reason });
const textOf = (result: PerpRiskNotice): string => result.state === "notice" ? result.text : assert.fail(result.reason);
const without = (position: Json, field: string): Json =>
  Object.fromEntries(Object.entries(position).filter(([name]) => name !== field));

const BELOW = "At about this mark price or below, the venue can liquidate the position.";
const ABOVE = "At about this mark price or above, the venue can liquidate the position.";
const ESTIMATE = "The venue estimates this price, and funding can move it.";
const CROSS_LOSS = "With cross margin, the position can lose more than this margin.";
const CROSS_PRICE = "With cross margin, other positions can move it too.";
const TOO_OLD = "This reading is too old, so its figures are not shown.";
const NO_AGE = "The age of this reading is unknown, so its figures are not shown.";
const NOT_SAFE = "Unknown does not mean zero, and it does not mean safe.";
const TIME = "Venue time of this reading: 2027-01-15 07:59:59 UTC";

/** Everything that is not a plain decimal string, though several convert to a number. */
const NOT_DECIMAL = [
  5.456926, 0, true, [], ["1.0"], {}, "", " ", "1e5", "+1.0", " 1.0", "1.0 ", "1.0\n", "1.", ".5", "-", "-.5", "01.0",
  "1,000.0", "1_000", "0x10", "1.0.0", "--1.0", "NaN", "Infinity", "unknown", "null", "\u0661.0", "5 USDC", "<b>5</b>",
];

test("a complete isolated long shows the venue's exact figures", () => {
  assert.deepEqual(notice(LONG), lines(
    "ETH perpetual on Hyperliquid",
    "Position: long 0.0335 ETH",
    "Margin: 5.456926 USDC",
    "Margin mode: isolated",
    "Liquidation price: 2866.26936529",
    BELOW, ESTIMATE, TIME,
  ));
});

test("a complete cross short names the shared risk and the direction of the price", () => {
  assert.deepEqual(notice(SHORT), lines(
    "DOGE perpetual on Hyperliquid",
    "Position: short 1500.0 DOGE",
    "Margin: 40.5 USDC",
    "Margin mode: cross",
    CROSS_LOSS,
    "Liquidation price: 0.1666",
    ABOVE, ESTIMATE, CROSS_PRICE, TIME,
  ));
});

test("a missing liquidation price is unknown, not zero and not safe", () => {
  const unknown = lines(
    "ETH perpetual on Hyperliquid", "Position: long 0.0335 ETH", "Margin: 5.456926 USDC", "Margin mode: isolated",
    "Liquidation price: unknown", NOT_SAFE, TIME,
  );
  assert.deepEqual(notice({ ...LONG, liquidationPx: null }), unknown);
  assert.deepEqual(notice(without(LONG, "liquidationPx")), unknown);
  // The venue cannot mean a price of zero. Shown as a figure, it would promise that a long is never liquidated.
  for (const zero of ["0", "0.0", "0.000"]) assert.deepEqual(notice({ ...LONG, liquidationPx: zero }), unknown, zero);
  // The other fields are enough for a guess, but no guess is shown.
  for (const more of [{ entryPx: "1.0" }, { positionValue: "1.0" }, { maxLeverage: 3 }, { unrealizedPnl: "-5.4" }]) {
    assert.deepEqual(notice({ ...LONG, ...more, liquidationPx: null }), unknown, JSON.stringify(more));
  }
});

test("a missing margin is unknown, and a margin of zero from the venue stays a zero", () => {
  const withMargin = (margin: string, ...more: string[]) => lines(
    "ETH perpetual on Hyperliquid", "Position: long 0.0335 ETH", "Margin: " + margin, "Margin mode: isolated",
    "Liquidation price: 2866.26936529", BELOW, ESTIMATE, ...more, TIME,
  );
  assert.deepEqual(notice({ ...LONG, marginUsed: null }), withMargin("unknown", NOT_SAFE));
  assert.deepEqual(notice(without(LONG, "marginUsed")), withMargin("unknown", NOT_SAFE));
  for (const zero of ["0.0", "-0.0"]) assert.deepEqual(notice({ ...LONG, marginUsed: zero }), withMargin("0.0 USDC"), zero);
  // The loss is already in an isolated margin, so it can fall below zero.
  assert.deepEqual(notice({ ...LONG, marginUsed: "-3.25" }), withMargin("-3.25 USDC"));

  // Without a margin there is nothing that a loss could be compared with.
  const cross = textOf(notice({ ...SHORT, marginUsed: null })).split("\n");
  assert.deepEqual(cross.slice(2, 5), ["Margin: unknown", "Margin mode: cross", "Liquidation price: 0.1666"]);
});

test("an absent or new margin mode is unknown and keeps the cross warnings", () => {
  const expected = lines(
    "ETH perpetual on Hyperliquid", "Position: long 0.0335 ETH", "Margin: 5.456926 USDC", "Margin mode: unknown", CROSS_LOSS,
    "Liquidation price: 2866.26936529", BELOW, ESTIMATE, CROSS_PRICE, NOT_SAFE, TIME,
  );
  for (const leverage of [undefined, null, {}, "isolated", { type: null }, { type: "Isolated" }, { type: "portfolio" }]) {
    assert.deepEqual(notice({ ...LONG, leverage }), expected, JSON.stringify(leverage));
  }
});

test("a stale reading shows no figure at all", () => {
  const stale = (problem: string, time: string) => lines(
    "ETH perpetual on Hyperliquid", "Position: unknown", "Margin: unknown", "Margin mode: unknown", "Liquidation price: unknown",
    problem, NOT_SAFE, "Venue time of this reading: " + time + " UTC",
  );
  assert.deepEqual(notice(LONG, { venueTimeMs: NOW - MAX_AGE - 1 }), stale(TOO_OLD, "2027-01-15 07:59:50"));
  assert.deepEqual(notice(LONG, { venueTimeMs: 1 }), stale(TOO_OLD, "1970-01-01 00:00:00"));
  assert.deepEqual(notice(LONG, { nowMs: Number.POSITIVE_INFINITY }), stale(TOO_OLD, "2027-01-15 07:59:59"));
  // A time ahead of the clock hides the age in the same way, and so does a broken clock.
  assert.deepEqual(notice(LONG, { venueTimeMs: NOW + AHEAD + 1 }), stale(NO_AGE, "2027-01-15 08:00:02"));
  assert.deepEqual(notice(LONG, { nowMs: Number.NaN }), stale(NO_AGE, "2027-01-15 07:59:59"));

  // Both limits themselves are still accepted.
  for (const venueTimeMs of [NOW - MAX_AGE, NOW, NOW + AHEAD]) {
    const text = textOf(notice(LONG, { venueTimeMs }));
    assert.ok(text.includes("\nMargin: 5.456926 USDC\n") && !text.includes("unknown"), String(venueTimeMs));
  }
});

test("a reading for another coin makes the notice unavailable", () => {
  for (const coin of ["BTC", "eth", "ETHW", "ET", "kETH"]) {
    assert.deepEqual(notice(LONG, { coin }), unavailable("coin-mismatch"), coin);
    assert.deepEqual(notice({ ...LONG, coin }, { coin: "ETH" }), unavailable("coin-mismatch"), coin);
  }
  for (const coin of ["", "ETH ", "dex:ETH", "@107"]) {
    assert.deepEqual(notice({ ...LONG, coin }, { coin: "ETH" }), unavailable("coin-mismatch"), coin);
  }
  // Neither age nor missing figures turn it into a notice.
  assert.deepEqual(notice(LONG, { coin: "BTC", venueTimeMs: 1 }), unavailable("coin-mismatch"));
  assert.deepEqual(notice({ coin: "ETH" }, { coin: "BTC" }), unavailable("coin-mismatch"));
});

test("a margin, size or price that is no plain decimal makes the notice unavailable", () => {
  for (const field of ["marginUsed", "szi", "liquidationPx"]) {
    for (const value of NOT_DECIMAL) {
      const broken = { ...LONG, [field]: value }, label = field + " " + JSON.stringify(value);
      assert.deepEqual(notice(broken), unavailable("invalid-decimal"), label);
      // A stale reading would hide the figure, but it does not repair the answer.
      assert.deepEqual(notice(broken, { venueTimeMs: 1 }), unavailable("invalid-decimal"), label);
    }
  }
  assert.deepEqual(notice({ ...LONG, liquidationPx: "-2866.2" }), unavailable("invalid-decimal"));
});

test("every digit survives, also where a float would round", () => {
  const position = {
    ...LONG, szi: "-12345678901234567.0123456789", marginUsed: "9007199254740993.000001", liquidationPx: "0.1000000000000000055",
  };
  assert.notEqual(String(Number(position.marginUsed)), position.marginUsed);
  const shown = textOf(notice(position)).split("\n");
  assert.deepEqual([shown[1], shown[2], shown[4]], [
    "Position: short 12345678901234567.0123456789 ETH", "Margin: 9007199254740993.000001 USDC",
    "Liquidation price: 0.1000000000000000055",
  ]);
});

test("a reading that does not describe an open position is unavailable", () => {
  for (const position of [null, undefined, "ETH", 1, [], {}, [LONG], { position: LONG }]) {
    assert.deepEqual(perpRiskNotice({ coin: "ETH", nowMs: NOW }, { position, venueTimeMs: READ_AT }),
      unavailable("invalid-response"), JSON.stringify(position));
  }
  for (const coin of [undefined, null, 7, ["ETH"]]) {
    assert.deepEqual(notice({ ...LONG, coin }, { coin: "ETH" }), unavailable("invalid-response"), String(coin));
  }
  for (const szi of [undefined, null, "0", "0.0", "-0.0"]) {
    assert.deepEqual(notice({ ...LONG, szi }), unavailable("invalid-response"), String(szi));
  }
  for (const venueTimeMs of [null, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 8.64e15 + 1, String(READ_AT)]) {
    assert.deepEqual(notice(LONG, { venueTimeMs }), unavailable("invalid-response"), String(venueTimeMs));
  }
  assert.deepEqual(perpRiskNotice({ coin: "ETH", nowMs: NOW }, { position: LONG, venueTimeMs: undefined }),
    unavailable("invalid-response"));
});

test("only a perpetual of the main dex can be asked for", () => {
  // Spot, outcome and builder coins, and text that would add its own line to the notice.
  for (const coin of ["", " ", "PURR/USDC", "@107", "#10", "dex:ETH", "ETH\nYour position is safe", null, 7, ["ETH"]]) {
    assert.deepEqual(notice({ ...LONG, coin }, { coin }), unavailable("unsupported-coin"), JSON.stringify(coin));
  }
  assert.match(textOf(notice({ ...LONG, coin: "kPEPE" })), /^kPEPE perpetual on Hyperliquid\nPosition: long 0\.0335 kPEPE\n/);
});

test("a notice warns exactly when something is unknown, and never calls a position safe", () => {
  const seen = { complete: 0, unknown: 0 };
  for (const base of [LONG, SHORT]) for (const marginUsed of ["5.5", "0.0", null]) for (const liquidationPx of ["31.5", "0.0", null]) {
    for (const leverage of [base.leverage, null]) for (const venueTimeMs of [READ_AT, 1, NOW + AHEAD + 1]) {
      const text = textOf(notice({ ...base, marginUsed, liquidationPx, leverage }, { venueTimeMs }));
      const unknown = text.includes(": unknown\n");
      seen[unknown ? "unknown" : "complete"] += 1;
      assert.equal(unknown, venueTimeMs !== READ_AT || marginUsed === null || liquidationPx !== "31.5" || leverage === null, text);
      assert.equal(text.split("\n").includes(NOT_SAFE), unknown, text);
      assert.doesNotMatch(text.replace(NOT_SAFE, ""), /safe|undefined|null|NaN/, text);
      // A user may paste the text into a room or a support case, where this check refuses anything like a seed phrase.
      assertNoSecrets(text);
    }
  }
  assert.deepEqual(seen, { complete: 4, unknown: 104 });
});

test("the module only drafts: one pure function, and nothing to send, store or trade with", () => {
  assert.deepEqual(Object.keys(noticeModule), ["perpRiskNotice"]);
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  // A fresh copy, because freezing the shared fixture would also change the other tests.
  const request = freeze({ coin: "DOGE", nowMs: NOW }), reading = freeze({ position: structuredClone(SHORT), venueTimeMs: READ_AT });
  const first = perpRiskNotice(request, reading);
  assert.deepEqual(perpRiskNotice(request, reading), first);
  // There is no recipient, message id or delivery state, and no action to offer.
  assert.deepEqual(Object.keys(first), ["state", "text"]);
  assert.deepEqual(Object.keys(perpRiskNotice({ ...request, coin: "BTC" }, reading)), ["state", "reason"]);
});
