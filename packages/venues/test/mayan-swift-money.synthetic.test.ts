import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { checkBridgeTrade } from "../src/bridge-trade.js";
import type { BridgeTrade } from "../src/bridge-trade.js";
import { readMayanSwiftReply } from "../src/mayan-swift-quote.js";
import type { MayanSwiftReading } from "../src/mayan-swift-quote.js";

// Money checks for Mayan Swift quotes. SYNTHETIC replies only.
// The oracle at the end cuts decimal text. It shares no arithmetic with the reader.

const WALLET = "0x" + "ab".repeat(20);
const SOURCE = "0x" + "cd".repeat(20);
const DESTINATION = "0x" + "ef".repeat(20);
const NOW = 1_774_621_800;

/** A string is the number's exact text on the wire. */
type Amount = number | string;

interface Money {
  sourceDecimals?: number;
  destinationDecimals?: number;
  amount?: bigint;
  slippageBps?: number;
  floor?: bigint;
  expected: Amount;
  minimum: Amount;
  /** Defaults to the minimum. */
  received?: Amount;
  receivedUnits?: string;
  cancel?: string;
  refund?: string;
}

/** A value that JSON.stringify writes as exactly this number. */
function wire(amount: Amount): unknown {
  return (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(String(amount));
}

function read(money: Money): MayanSwiftReading {
  const checked = checkBridgeTrade({
    sourceChain: "ethereum",
    destinationChain: "bnb",
    sourceToken: SOURCE,
    sourceDecimals: money.sourceDecimals ?? 6,
    destinationToken: DESTINATION,
    destinationDecimals: money.destinationDecimals ?? 9,
    amount: money.amount ?? 100_000_000n,
    owner: WALLET,
    recipient: WALLET,
    slippageBps: money.slippageBps ?? 300,
    minReceive: money.floor ?? 1n,
  } satisfies BridgeTrade);
  assert.ok(checked.ok, "bad test trade");
  const { trade } = checked;
  const body = {
    quotes: [{
      type: "SWIFT",
      swiftVersion: "V2",
      swiftAuctionMode: 2,
      gasless: false,
      gasDrop: 0,
      slippageBps: trade.slippageBps,
      effectiveAmountIn64: trade.amount.toString(),
      fromChain: "ethereum",
      toChain: "bsc",
      fromToken: { wChainId: 2, decimals: trade.sourceDecimals, contract: SOURCE },
      toToken: { wChainId: 4, decimals: trade.destinationDecimals, contract: DESTINATION },
      submitRelayerFee64: "0",
      referrerBps: 0,
      swiftMayanContract: "0x40fFE85A28DC9993541449464d7529a922142960",
      deadline64: String(NOW + 60),
      expectedAmountOut: wire(money.expected),
      minAmountOut: wire(money.minimum),
      minReceived: wire(money.received ?? money.minimum),
      minReceivedBaseUnits: money.receivedUnits,
      cancelRelayerFee64: money.cancel,
      refundRelayerFee64: money.refund,
    }],
  };
  return readMayanSwiftReply({ status: 200, body: JSON.stringify(body) }, trade, NOW);
}

function quoted(money: Money) {
  const result = read(money);
  assert.ok(result.ok, "refused: " + (result.ok ? "" : result.reason + " " + result.field));
  return result.quote;
}

function reasonFor(money: Money): string {
  const result = read(money);
  return result.ok ? "ok" : result.reason;
}

test("the slippage check is exact to the last unit", () => {
  const expected = 1.201839546;
  assert.equal(reasonFor({ expected, minimum: 1.165664176 }), "ok");
  assert.equal(reasonFor({ expected, minimum: 1.165664175 }), "min-out");
  assert.equal(reasonFor({ expected, minimum: expected }), "ok");
  assert.equal(reasonFor({ expected, minimum: 1.201839547 }), "min-out");
  // At 0 bps one basis point of room is left. The limit itself passes.
  assert.equal(reasonFor({ expected: 1, minimum: 0.9999, slippageBps: 0 }), "ok");
  assert.equal(reasonFor({ expected: 1, minimum: 0.9998999999999999, slippageBps: 0 }), "min-out");
  assert.equal(reasonFor({ expected: 1, minimum: 0.9499, slippageBps: 500 }), "ok");
  assert.equal(reasonFor({ expected: 1, minimum: 0.9498999999999999, slippageBps: 500 }), "min-out");
});

test("digits a JavaScript number cannot hold still count", () => {
  // A JavaScript number rounds this one to 1.
  const nines = "0.99999999999999999";
  const one = { destinationDecimals: 8, expected: "1.0", floor: 100_000_000n };
  assert.equal(reasonFor({ ...one, minimum: "1.0" }), "ok");
  assert.equal(reasonFor({ ...one, minimum: nines }), "below-floor");
  assert.equal(reasonFor({ ...one, minimum: "1", received: nines }), "below-floor");
  assert.equal(quoted({ ...one, minimum: nines, floor: 1n }).orderMinimum, 99_999_999n);
  assert.equal(reasonFor({ expected: nines, minimum: "1" }), "min-out");
  // The slippage limit itself, and 10^-30 below it.
  assert.equal(reasonFor({ expected: "1", minimum: "0.9699" + "0".repeat(26) }), "ok");
  assert.equal(reasonFor({ expected: "1", minimum: "0.9698" + "9".repeat(26) }), "min-out");
});

test("a received amount above the estimate is refused", () => {
  assert.equal(reasonFor({ expected: 2, minimum: 2, received: 2.000000000000001 }), "min-out");
  assert.equal(reasonFor({ expected: 2, minimum: 1.99, received: 2 }), "ok");
});

test("amounts keep 8 decimals at most", () => {
  const amount = 0.123456789;
  const rows: [decimals: number, units: bigint][] = [
    [18, 123_456_780_000_000_000n], [9, 123_456_780n], [8, 12_345_678n], [6, 123_456n], [1, 1n],
    [38, 12_345_678n * 10n ** 30n],
  ];
  for (const [destinationDecimals, units] of rows) {
    const quote = quoted({ expected: amount, minimum: amount, destinationDecimals });
    assert.deepEqual([quote.expectedReceive, quote.minReceive, quote.orderMinimum], [units, units, units]);
  }
  assert.equal(quoted({ expected: 7.9, minimum: 7.9, destinationDecimals: 0 }).minReceive, 7n);
  const large = 123_456_789_012;
  assert.equal(quoted({ expected: large, minimum: large, destinationDecimals: 18 }).minReceive, BigInt(large) * 10n ** 18n);
});

test("an amount that rounds to nothing is below any floor", () => {
  assert.equal(reasonFor({ expected: 0.9, minimum: 0.9, destinationDecimals: 0 }), "below-floor");
  assert.equal(reasonFor({ expected: 0.000001, minimum: 0.000001, destinationDecimals: 5 }), "below-floor");
});

test("the lowest reported minimum counts, rounded down", () => {
  const base = { expected: 1.2, minimum: 1.18, destinationDecimals: 18 };
  assert.equal(quoted({ ...base, received: 1.17 }).minReceive, 1_170_000_000_000_000_000n);
  const both = { ...base, received: 1.19 };
  assert.equal(quoted(both).minReceive, 1_180_000_000_000_000_000n);
  assert.equal(quoted({ ...both, receivedUnits: "1165784369999999999" }).minReceive, 1_165_784_360_000_000_000n);
  assert.equal(quoted({ ...both, receivedUnits: "9999999999999999999" }).minReceive, 1_180_000_000_000_000_000n);
  assert.equal(quoted({ ...both, received: 1.17 }).orderMinimum, 1_180_000_000_000_000_000n);
  assert.equal(quoted({ ...base, destinationDecimals: 6, receivedUnits: "1165789" }).minReceive, 1_165_789n);
  assert.equal(reasonFor({ ...both, receivedUnits: "0" }), "below-floor");
});

test("the caller's floor is compared after rounding", () => {
  const money = { expected: 0.123456789, minimum: 0.123456789, destinationDecimals: 18 };
  assert.equal(reasonFor({ ...money, floor: 123_456_780_000_000_000n }), "ok");
  assert.equal(reasonFor({ ...money, floor: 123_456_780_000_000_001n }), "below-floor");
});

test("refund costs of an 18-decimal token are scaled", () => {
  // One whole token. The costs count it as 10^8.
  const money = { expected: 1, minimum: 1, sourceDecimals: 18, amount: 10n ** 18n };
  const quote = quoted({ ...money, cancel: "9147", refund: "711" });
  assert.deepEqual([quote.cancelFee, quote.refundFee], [91_470_000_000_000n, 7_110_000_000_000n]);
  assert.equal(reasonFor({ ...money, cancel: "99999998", refund: "1" }), "ok");
  assert.equal(reasonFor({ ...money, cancel: "99999999", refund: "1" }), "refund-cost");
  // The costs are held against the whole amount, not against a rounded one.
  assert.equal(reasonFor({ ...money, amount: 30_000_000_001n, cancel: "2", refund: "1" }), "ok");
  assert.equal(reasonFor({ ...money, amount: 30_000_000_000n, cancel: "2", refund: "1" }), "refund-cost");
});

test("an amount with no reported cost passes, however small", () => {
  for (const sourceDecimals of [6, 18]) {
    const quote = quoted({ expected: 1, minimum: 1, sourceDecimals, amount: 1n });
    assert.deepEqual([quote.cancelFee, quote.refundFee], [null, null]);
    assert.equal(reasonFor({ expected: 1, minimum: 1, sourceDecimals, amount: 1n, cancel: "0", refund: "0" }), "ok");
  }
});

test("refund costs up to 8 decimals are base units already", () => {
  for (const sourceDecimals of [0, 6, 8]) {
    const money = { expected: 1, minimum: 1, sourceDecimals, amount: 1_000n };
    const quote = quoted({ ...money, cancel: "600", refund: "399" });
    assert.deepEqual([quote.cancelFee, quote.refundFee], [600n, 399n]);
    assert.equal(reasonFor({ ...money, cancel: "600", refund: "400" }), "refund-cost");
    assert.equal(reasonFor({ ...money, cancel: "1000" }), "refund-cost");
    assert.equal(reasonFor({ ...money, refund: "1000" }), "refund-cost");
  }
});

/** The first `places` decimals of a decimal text, as an integer. */
function cut(text: string, places: number): bigint {
  const [whole = "", fraction = ""] = text.split(".");
  return BigInt(whole + fraction.slice(0, places).padEnd(places, "0"));
}

function oracle(money: Required<Money>) {
  const exact = (value: Amount) => cut(String(value), 78);
  const kept = Math.min(8, money.destinationDecimals);
  const pad = "0".repeat(money.destinationDecimals - kept);
  const grid = (value: Amount) => BigInt(cut(String(value), kept) + pad);
  const units = money.receivedUnits.padStart(money.destinationDecimals + 1, "0");
  const gridUnits = BigInt(units.slice(0, units.length - pad.length) + pad);
  const candidates = [grid(money.expected), grid(money.minimum), grid(money.received), gridUnits];
  const min = candidates.reduce((lowest, value) => (value < lowest ? value : lowest));

  const sourcePad = "0".repeat(Math.max(0, money.sourceDecimals - 8));
  const cancel = BigInt(money.cancel + sourcePad);
  const refund = BigInt(money.refund + sourcePad);
  const shortfall = (exact(money.expected) - exact(money.minimum)) * 10_000n;
  let reason = "ok";
  if (shortfall < 0n || shortfall > exact(money.expected) * BigInt(money.slippageBps + 1)) reason = "min-out";
  else if (exact(money.received) > exact(money.expected)) reason = "min-out";
  else if (min < money.floor) reason = "below-floor";
  else if (cancel + refund >= money.amount) reason = "refund-cost";
  return { reason, min, expected: grid(money.expected), order: grid(money.minimum), cancel, refund };
}

/** A seeded generator (mulberry32). Every run sees the same trades. */
function randomFrom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

test("random trades agree with a separate calculation", () => {
  const random = randomFrom(20_261_224);
  const upTo = (max: number) => Math.floor(random() * (max + 1));
  const pick = <T>(values: readonly T[]): T => values[upTo(values.length - 1)] as T;
  const seen: Record<string, number> = {};
  for (let i = 0; i < 4_000; i += 1) {
    const slippageBps = pick([0, 1, 50, 300, 499, 500]);
    const destinationDecimals = pick([0, 2, 6, 8, 9, 18, 38]);
    const expected = pick([
      () => upTo(999_999_999) / 10 ** upTo(9) + 1,
      () => random() * 10 ** upTo(12) + 0.001,
      () => 1 + upTo(1_000),
    ])();
    // Near the slippage limit on both sides. Sometimes above the estimate.
    const minimum = pick([
      () => expected * (1 - (slippageBps + 1) / 10_000),
      () => Number((expected * (1 - slippageBps / 10_000)).toFixed(8)),
      () => expected * (1 - random() * (slippageBps + 2) / 10_000),
      () => expected,
      () => expected * (1 + random() / 1_000_000),
    ])();
    const received = pick([minimum, minimum, minimum * (1 - random() / 100), expected, expected * 1.000001]);
    if ([expected, minimum, received].some((value) => value < 0.00001)) continue;
    // On the wire each amount can carry more digits than a JavaScript number holds.
    const tail = () => pick(["", "", "0", "1", "00000000000000000001", "99999999999999999999"]);
    const written = (value: number, digits: string) => value + (digits === "" || String(value).includes(".") ? "" : ".") + digits;
    const shared = tail();
    const sourceDecimals = pick([0, 6, 8, 9, 18]);
    const amount = BigInt(1 + upTo(999_999)) * 10n ** BigInt(upTo(12)) + BigInt(upTo(999));
    const locked = amount / 10n ** BigInt(Math.max(0, sourceDecimals - 8));
    const cancel = pick([0n, locked / 3n, locked, locked + 1n, locked - 1n < 0n ? 0n : locked - 1n]).toString();
    const refund = pick(["0", "0", "1", (locked / 2n).toString()]);
    const decimalsShown = Math.min(destinationDecimals, 9);
    const receivedUnits = (BigInt(Math.floor(minimum)) * 10n ** BigInt(destinationDecimals)
      + BigInt(upTo(10 ** decimalsShown - 1)) * 10n ** BigInt(destinationDecimals - decimalsShown)).toString();
    const money: Required<Money> = {
      sourceDecimals, destinationDecimals, amount, slippageBps, floor: 1n, receivedUnits, cancel, refund,
      expected: written(expected, shared), minimum: written(minimum, pick([shared, tail()])),
      received: written(received, pick([shared, tail()])),
    };
    // The caller's floor sits on the answer, or one unit next to it.
    const { min } = oracle(money);
    money.floor = [1n, min, min - 1n, min + 1n][upTo(3)] as bigint;
    if (money.floor < 1n) money.floor = 1n;

    const want = oracle(money);
    const got = read(money);
    const label = JSON.stringify(money, (_key, value) => (typeof value === "bigint" ? value.toString() : value));
    assert.equal(got.ok ? "ok" : got.reason, want.reason, label);
    seen[want.reason] = (seen[want.reason] ?? 0) + 1;
    if (!got.ok) continue;
    assert.deepEqual(
      [got.quote.minReceive, got.quote.expectedReceive, got.quote.orderMinimum, got.quote.cancelFee, got.quote.refundFee],
      [want.min, want.expected, want.order, want.cancel, want.refund], label,
    );
    // The promises a caller relies on, whatever the arithmetic.
    assert.ok(got.quote.minReceive >= money.floor && got.quote.minReceive <= got.quote.expectedReceive, label);
  }
  for (const reason of ["ok", "min-out", "below-floor", "refund-cost"]) {
    assert.ok((seen[reason] ?? 0) >= 100, reason + " was hardly tested: " + JSON.stringify(seen));
  }
});
