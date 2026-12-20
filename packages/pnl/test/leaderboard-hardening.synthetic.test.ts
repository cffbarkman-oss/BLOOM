import assert from "node:assert/strict";
import { test } from "node:test";
import { walletLeaderboard, type LeaderboardOptions, type WalletRank } from "../src/leaderboard.js";
import { PnlError, type Fill } from "../src/pnl.js";

// Synthetic, offline fixtures only. Inputs are typed unknown so the tests can pass what plain JS callers could.
const rank = (fills: unknown, options?: unknown): WalletRank[] =>
  walletLeaderboard(fills as Fill[], options as LeaderboardOptions);

const fill = (id: string, wallet: string, mint: string, side: "buy" | "sell", base: bigint, quote: bigint, at: number,
  extra: Partial<Fill> = {}): Fill => ({ id, wallet, mint, side, baseSize: base, quoteSize: quote, at, ...extra });

const two = (): Fill[] => [fill("a1", "alice", "MintA", "buy", 1n, 1n, 1), fill("b1", "bob", "MintA", "buy", 1n, 2n, 1)];

/** The run throws a PnlError (not a raw TypeError) whose message is exactly the one given. */
function refused(run: () => unknown, message: string, label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof PnlError, label + ": expected PnlError, got " + String(error));
    assert.equal(error.message, message, label);
    return true;
  }, label);
}

test("fills that are not an array are refused before any ranking", () => {
  const cases: ReadonlyArray<readonly [string, unknown]> = [
    ["undefined", undefined], ["null", null], ["a number", 7], ["a string", "alice"], ["a bigint", 1n],
    ["a plain object", {}], ["an array-like object", { length: 1, 0: two()[0] }], ["a Set of fills", new Set(two())],
    ["a typed array", new Uint8Array(2)],
  ];
  for (const [label, fills] of cases) refused(() => rank(fills), "fills must be an array", label);
});

test("a hole in fills is refused and named by its index, wherever it sits", () => {
  const [a, b] = two();
  refused(() => rank([, a, b]), "fills has a hole at index 0", "leading hole");
  refused(() => rank([a, , b]), "fills has a hole at index 1", "middle hole");
  const trailing: Fill[] = [a!, b!];
  trailing.length = 3;
  refused(() => rank(trailing), "fills has a hole at index 2", "length grown past the last fill");
  const deleted: Fill[] = [a!, b!, a!];
  delete deleted[1];
  refused(() => rank(deleted), "fills has a hole at index 1", "deleted element");
  refused(() => rank(new Array(2)), "fills has a hole at index 0", "new Array(2)");
  // An index inherited from the prototype is still a hole: the caller never put a fill there.
  const inherited: Array<Fill | undefined> = [a, , b];
  Object.setPrototypeOf(inherited, Object.create(Array.prototype, { 1: { value: fill("p1", "mallory", "MintA", "buy", 1n, 9n, 1) } }));
  assert.equal(1 in inherited, true, "the in operator sees the inherited index");
  refused(() => rank(inherited), "fills has a hole at index 1", "inherited index");
  // An explicit undefined is an element, not a hole, and is refused as a bad fill.
  refused(() => rank([a, undefined, b]), "fill at index 1 is not an object", "explicit undefined");
});

test("an element that is not an object, or has no string wallet or mint, is refused", () => {
  const [a] = two();
  for (const element of [null, 0, "alice", 1n, true, Symbol("fill"), () => a]) {
    refused(() => rank([a, element]), "fill at index 1 is not an object", String(element));
  }
  // A number and its spelling would be two distinct wallets that compare equal, so input order would decide the rank.
  for (const wallet of [undefined, null, 1, 1n, new String("alice")]) {
    refused(() => rank([{ ...a, wallet }]), "fill at index 0 has no string wallet", "wallet " + String(wallet));
  }
  for (const mint of [undefined, null, 1, new String("MintA")]) {
    refused(() => rank([a, { ...a, id: "a2", mint }]), "fill at index 1 has no string mint", "mint " + String(mint));
  }
  const { wallet: _wallet, ...noWallet } = a!;
  refused(() => rank([noWallet]), "fill at index 0 has no string wallet", "missing wallet key");
});

test("options must be an object, so null, primitives, arrays and functions are all refused", () => {
  for (const options of [null, 0, 1, "", "limit", true, 1n, Symbol("options"), [], [1], () => ({ limit: 1 })]) {
    refused(() => rank(two(), options), "options must be an object", "options " + String(options));
  }
  // Absent options, and an explicit undefined, mean the default: every wallet.
  assert.deepEqual(rank(two()).map((row) => row.wallet), ["bob", "alice"]);
  assert.deepEqual(rank(two(), undefined).map((row) => row.wallet), ["bob", "alice"]);
  assert.deepEqual(rank(two(), {}).map((row) => row.wallet), ["bob", "alice"]);
  assert.deepEqual(rank(two(), Object.create(null)).map((row) => row.wallet), ["bob", "alice"]);
});

test("limit must be a safe integer of 0 or more; unsafe integers are refused", () => {
  // Above 2^53 - 1 a number stops naming one exact count. MAX_SAFE_INTEGER + 2 is stored as 2^53.
  assert.equal(Number.isInteger(Number.MAX_SAFE_INTEGER + 2), true);
  assert.equal(Number.MAX_SAFE_INTEGER + 2, Number.MAX_SAFE_INTEGER + 1);
  const bad: unknown[] = [Number.MAX_SAFE_INTEGER + 1, Number.MAX_SAFE_INTEGER + 2, 2 ** 64, 1e300,
    Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, 1.5, -1, -0.5, -Number.MAX_SAFE_INTEGER,
    "1", 1n, null, true, {}, [1], new Number(1)];
  for (const limit of bad) {
    refused(() => rank(two(), { limit }), "limit must be a non-negative safe integer", "limit " + String(limit));
  }
  const wallets = (options: unknown): string[] => rank(two(), options).map((row) => row.wallet);
  assert.deepEqual(wallets({ limit: undefined }), ["bob", "alice"], "an explicit undefined limit is absent");
  assert.deepEqual(wallets({ limit: 0 }), ["bob", "alice"], "zero means every wallet");
  assert.deepEqual(wallets({ limit: -0 }), ["bob", "alice"], "negative zero is zero");
  assert.deepEqual(wallets({ limit: 1 }), ["bob"]);
  assert.deepEqual(wallets({ limit: 2 }), ["bob", "alice"]);
  assert.deepEqual(wallets({ limit: Number.MAX_SAFE_INTEGER }), ["bob", "alice"], "the largest safe limit is accepted");
});

test("a bad fill in a mixed-denomination mint is refused, not absorbed into volume", () => {
  const quoteA = { quoteMint: "SyntheticQuoteA", quoteDecimals: 6 };
  const quoteB = { quoteMint: "SyntheticQuoteB", quoteDecimals: 6 };
  const buy = fill("m1", "mia", "MintA", "buy", 1n, 100n, 1, quoteA);
  const sell = (base: unknown, quote: unknown, extra: object = {}): Fill =>
    ({ ...fill("m2", "mia", "MintA", "sell", 1n, 1n, 2, quoteB), baseSize: base, quoteSize: quote, ...extra }) as Fill;
  // On main a negative quote here was absorbed and the wallet reported volume -400.
  refused(() => rank([buy, sell(1n, -500n)]), "fill m2 has a negative quote amount", "negative quote");
  refused(() => rank([buy, sell(1n, 5)]), "fill m2 has an unknown quote amount", "number quote");
  refused(() => rank([buy, sell(1n, undefined)]), "fill m2 has an unknown quote amount", "missing quote");
  refused(() => rank([buy, sell(0n, 5n)]), "fill m2 has a non-positive size", "zero base");
  refused(() => rank([buy, sell(1n, 5n, { side: "hold" })]), "fill side must be buy or sell", "bad side");
  refused(() => rank([buy, sell(1n, 5n, { at: Number.NaN })]), "fill timestamp must be a finite nonnegative number", "bad time");
  refused(() => rank([buy, sell(1n, 5n, { quoteMint: "unknown" })]), "fill m2 has an unknown quote denomination", "unknown quote");
  // Valid fills in two denominations are still absorbed: the mint adds no PnL and the row is marked incomplete.
  assert.deepEqual(rank([buy, sell(1n, 150n)]),
    [{ wallet: "mia", realizedPnl: 0n, volume: 250n, trades: 2, mints: 1, incomplete: true }]);
});

test("the caller's fills, fill objects and options are never modified", () => {
  // Listed newest first, so computing a position has to order them; that must happen on a copy.
  const make = (): Fill[] => [
    fill("s2", "sam", "MintA", "sell", 4n, 60n, 9, { slot: 8, transactionIndex: 0 }),
    fill("s1", "sam", "MintA", "buy", 4n, 40n, 9, { slot: 7, transactionIndex: 0 }),
    fill("t2", "tia", "MintB", "sell", 2n, 30n, 5),
    fill("t1", "tia", "MintB", "buy", 2n, 20n, 4),
  ];
  const fills = make();
  const originals = [...fills];
  const options = { limit: 1 };
  const plain = walletLeaderboard(fills, options);
  assert.deepEqual(fills, make(), "fill contents are unchanged");
  assert.equal(fills.length, originals.length);
  originals.forEach((original, i) => assert.equal(fills[i], original, "same fill object at index " + i));
  assert.deepEqual(options, { limit: 1 });
  // Frozen inputs make any write throw, so the same call must still succeed and give equal rows.
  const frozen = Object.freeze(make().map((each) => Object.freeze(each)));
  assert.deepEqual(walletLeaderboard(frozen, Object.freeze({ limit: 1 })), plain);
  assert.deepEqual(plain, [{ wallet: "sam", realizedPnl: 20n, volume: 100n, trades: 2, mints: 1, incomplete: false }]);
});

test("identical fills give identical rows in any input order", () => {
  const fills: Fill[] = [
    fill("b1", "bob", "MintA", "buy", 10n, 200n, 1), fill("b2", "bob", "MintA", "sell", 10n, 250n, 2),
    fill("a1", "alice", "MintA", "buy", 10n, 100n, 1), fill("a2", "alice", "MintA", "sell", 10n, 150n, 2),
    fill("c1", "carol", "MintA", "buy", 10n, 100n, 1), fill("c2", "carol", "MintA", "sell", 10n, 150n, 2),
    // Same-second legacy fills: the estimate stays, the row is provisional.
    fill("f1", "frank", "MintB", "buy", 10n, 100n, 5), fill("f2", "frank", "MintB", "sell", 10n, 120n, 5),
    fill("g1", "grace", "MintB", "buy", 4n, 40n, 9, { slot: 7 }), fill("g2", "grace", "MintB", "sell", 4n, 60n, 9, { slot: 8 }),
    fill("h1", "heidi", "MintA", "buy", 1n, 10n, 1), fill("h2", "heidi", "MintB", "buy", 1n, 10n, 1),
  ];
  // Realized PnL first, then volume, then address (alice and carol tie on both).
  const expected: WalletRank[] = [
    { wallet: "bob", realizedPnl: 50n, volume: 450n, trades: 2, mints: 1, incomplete: false },
    { wallet: "alice", realizedPnl: 50n, volume: 250n, trades: 2, mints: 1, incomplete: false },
    { wallet: "carol", realizedPnl: 50n, volume: 250n, trades: 2, mints: 1, incomplete: false },
    { wallet: "frank", realizedPnl: 20n, volume: 220n, trades: 2, mints: 1, incomplete: true },
    { wallet: "grace", realizedPnl: 20n, volume: 100n, trades: 2, mints: 1, incomplete: false },
    { wallet: "heidi", realizedPnl: 0n, volume: 20n, trades: 2, mints: 2, incomplete: false },
  ];
  assert.deepEqual(walletLeaderboard(fills), expected);
  assert.deepEqual(walletLeaderboard(fills), walletLeaderboard(fills), "a repeated call agrees");
  assert.deepEqual(walletLeaderboard([...fills].reverse()), expected, "reversed input");
  // A fixed-seed shuffle (a 32-bit LCG), so every run checks the very same orders.
  let seed = 0x5eed;
  const next = (bound: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % bound;
  };
  for (let round = 0; round < 200; round++) {
    const shuffled = [...fills];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = next(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    assert.deepEqual(walletLeaderboard(shuffled), expected, "shuffle round " + round);
    assert.deepEqual(walletLeaderboard(shuffled, { limit: 3 }), expected.slice(0, 3), "limited, round " + round);
  }
});
