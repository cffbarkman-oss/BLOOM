// Synthetic data. GET /wallets/:address names the quote asset of every amount. Each position has
// a `quote`, and `realizedPnlByQuote` has one total for each asset. Null means the trades never said.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { issueKey, KeyStore } from "@bark/auth";
import { FileEventStore } from "@bark/runner";
import type { EventEnvelope } from "@bark/stream";
import { createServer } from "../src/server.js";

const NATIVE = "So11111111111111111111111111111111111111112";
const DOLLAR = "synthetic-quote-dollar";
const WALLET = "synthetic-wallet-quote-units";
const MIXED_TOTAL = "total PnL (positions in more than one quote denomination; not in a single unit)";
const MIXED_MINT = "exact PnL (mixed quote denominations)";
const FEES = "exact PnL (venue fees not included)";
const quiet = { log() {} };

interface Quote { mint: string | null; decimals: number | null }
interface Body {
  fills: number;
  positions: { mint: string; realizedPnl: string; costBasis: string; oversold: boolean; quote: Quote }[];
  realizedPnl: string;
  realizedPnlByQuote: { quote: Quote; positions: number; realizedPnl: string }[];
  missing: string[];
}
/** What one trade said about its quote asset. An empty object is a trade that said nothing. */
type Said = { quoteMint?: string; quoteDecimals?: number | null };
type Trade = { mint: string; side: "buy" | "sell"; base: bigint; quote: bigint; said: Said; trader?: string };

/** One buy of `cost` and one sale of the same base for `proceeds`: the realized PnL is the difference. */
const round = (mint: string, cost: bigint, proceeds: bigint, said: Said): Trade[] =>
  [{ mint, side: "buy", base: 100n, quote: cost, said }, { mint, side: "sell", base: 100n, quote: proceeds, said }];

/** The wallet's answer over a real journal: one store writes it, a second one reads it from disk. */
function read(t: TestContext, trades: readonly Trade[], wallet = WALLET): Body {
  const dir = mkdtempSync(join(tmpdir(), "bark-wallet-quote-units-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  new FileEventStore(path, { logger: quiet }).append(trades.map((trade, i): EventEnvelope => ({
    id: "synthetic-" + i + ":pumpfun:trade:0", signature: "synthetic-" + i, kind: "trade", source: "pumpfun",
    mint: trade.mint, slot: i + 1, transactionIndex: 0, index: 0, blockTime: 1_700_000_000 + i,
    payload: { price: 1, baseSize: trade.base, quoteSize: trade.quote, side: trade.side, trader: trade.trader ?? WALLET, ...trade.said },
  })));
  const now = 1_700_000_100;
  const key = issueKey({ scopes: ["read"], label: "synthetic", now });
  const server = createServer({ store: new FileEventStore(path, { logger: quiet }), keys: new KeyStore([key.record]), now: () => now, logger: quiet });
  let status = 0;
  let text = "";
  const response = Object.assign(new EventEmitter(), {
    headersSent: false,
    writeHead(code: number) { status = code; response.headersSent = true; },
    end(payload: string) { text = payload; response.emit("finish"); response.emit("close"); },
    destroy() { response.emit("close"); },
  });
  server.emit("request", { method: "GET", url: "/wallets/" + wallet, headers: { authorization: "Bearer " + key.key } }, response);
  assert.equal(status, 200, text);
  const body = JSON.parse(text) as Body;
  // Whatever the trades say, the totals cover each position once. They add up to the older single total.
  assert.equal(body.realizedPnlByQuote.reduce((sum, total) => sum + total.positions, 0), body.positions.length);
  assert.equal(String(body.realizedPnlByQuote.reduce((sum, total) => sum + BigInt(total.realizedPnl), 0n)), body.realizedPnl);
  assert.equal(body.missing.includes(MIXED_TOTAL), body.realizedPnlByQuote.length > 1);
  return body;
}

test("synthetic: the same raw amounts in two assets give different answers", (t) => {
  // The review's example: "50000000" is 50 units of a 6-decimal dollar, or 0.05 SOL.
  const dollar = read(t, round("mint-a", 100_000_000n, 150_000_000n, { quoteMint: DOLLAR, quoteDecimals: 6 }));
  const native = read(t, round("mint-a", 100_000_000n, 150_000_000n, { quoteMint: NATIVE, quoteDecimals: 9 }));
  for (const [body, quote] of [[dollar, { mint: DOLLAR, decimals: 6 }], [native, { mint: NATIVE, decimals: 9 }]] as const) {
    assert.equal(body.realizedPnl, "50000000");
    assert.deepEqual(body.positions.map((position) => position.quote), [quote]);
    assert.deepEqual(body.realizedPnlByQuote, [{ quote, positions: 1, realizedPnl: "50000000" }]);
  }
  assert.notDeepEqual(dollar, native);
  // Without the new fields the two answers are the same bytes. That was the defect.
  const before = ({ positions, realizedPnlByQuote: _totals, ...rest }: Body) =>
    ({ ...rest, positions: positions.map(({ quote: _quote, ...position }) => position) });
  assert.deepEqual(before(dollar), before(native));
});

test("synthetic: null is what the trades never said; only the native mint implies a precision by itself", (t) => {
  const nearNative = NATIVE.slice(0, -1) + "1";
  const cases: readonly (readonly [string, Said, Quote])[] = [
    ["nothing said", {}, { mint: null, decimals: null }],
    ["no mint, null decimals", { quoteDecimals: null }, { mint: null, decimals: null }],
    ["decimals without a mint", { quoteDecimals: 9 }, { mint: null, decimals: 9 }],
    ["a mint without decimals", { quoteMint: DOLLAR }, { mint: DOLLAR, decimals: null }],
    ["a mint with null decimals", { quoteMint: DOLLAR, quoteDecimals: null }, { mint: DOLLAR, decimals: null }],
    ["a mint with zero decimals", { quoteMint: DOLLAR, quoteDecimals: 0 }, { mint: DOLLAR, decimals: 0 }],
    ["the native mint without decimals", { quoteMint: NATIVE }, { mint: NATIVE, decimals: 9 }],
    ["the native mint with null decimals", { quoteMint: NATIVE, quoteDecimals: null }, { mint: NATIVE, decimals: 9 }],
    // The recorded value is reported as it stands, also when it contradicts the native mint.
    ["the native mint with zero decimals", { quoteMint: NATIVE, quoteDecimals: 0 }, { mint: NATIVE, decimals: 0 }],
    ["one letter away from the native mint", { quoteMint: nearNative }, { mint: nearNative, decimals: null }],
    ["a mint spelled like the word for none", { quoteMint: "null" }, { mint: "null", decimals: null }],
  ];
  for (const [name, said, quote] of cases) {
    const body = read(t, round("mint-a", 10n, 15n, said));
    assert.deepEqual(body.positions.map((position) => position.quote), [quote], name);
    assert.deepEqual(body.realizedPnlByQuote, [{ quote, positions: 1, realizedPnl: "5" }], name);
  }
});

test("synthetic: totals are exact per asset, with a loss and several mints in one asset", (t) => {
  const dollar = { quoteMint: DOLLAR, quoteDecimals: 6 };
  const body = read(t, [
    // Stored newest name first: positions are sorted by mint, and the totals follow the positions.
    ...round("mint-e", 5n, 5n, {}),
    ...round("mint-d", 1_000n, 400n, dollar),
    ...round("mint-c", 1n, 9_007_199_254_740_995n, { quoteMint: NATIVE }), // above 2^53: exact, not a JSON number
    ...round("mint-b", 2_000n, 500n, { quoteMint: NATIVE, quoteDecimals: 9 }), // the same asset as the row above
    ...round("mint-a", 100n, 350n, dollar),
    // Another wallet's trade in a further asset adds nothing here.
    ...round("mint-a", 1n, 1_000_000n, { quoteMint: "synthetic-quote-foreign" }).map((trade) => ({ ...trade, trader: "someone-else" })),
  ]);
  assert.equal(body.fills, 10);
  assert.deepEqual(body.positions.map((position) => [position.mint, position.quote.mint, position.quote.decimals, position.realizedPnl]), [
    ["mint-a", DOLLAR, 6, "250"], ["mint-b", NATIVE, 9, "-1500"], ["mint-c", NATIVE, 9, "9007199254740994"],
    ["mint-d", DOLLAR, 6, "-600"], ["mint-e", null, null, "0"],
  ]);
  assert.deepEqual(body.realizedPnlByQuote, [
    { quote: { mint: DOLLAR, decimals: 6 }, positions: 2, realizedPnl: "-350" },
    { quote: { mint: NATIVE, decimals: 9 }, positions: 2, realizedPnl: "9007199254739494" },
    { quote: { mint: null, decimals: null }, positions: 1, realizedPnl: "0" },
  ]);
});

test("synthetic: the older total and its note stay as they were", (t) => {
  // A gain and an equal loss in two assets. The older total reads "0", which is no unit at all.
  const two = read(t, [...round("mint-a", 100n, 150n, { quoteMint: NATIVE }), ...round("mint-b", 150n, 100n, { quoteMint: DOLLAR })]);
  assert.equal(two.realizedPnl, "0");
  assert.deepEqual(two.realizedPnlByQuote.map((total) => total.realizedPnl), ["50", "-50"]);
  assert.deepEqual(two.missing, ["labels (no label store on this server)", "unrealised PnL (no price source)", MIXED_TOTAL, FEES]);
  // One asset, whether the precision is written or implied by the native mint: no note.
  const one = read(t, [...round("mint-a", 100n, 150n, { quoteMint: NATIVE }), ...round("mint-b", 150n, 100n, { quoteMint: NATIVE, quoteDecimals: 9 })]);
  assert.equal(one.realizedPnl, "0");
  assert.deepEqual(one.realizedPnlByQuote, [{ quote: { mint: NATIVE, decimals: 9 }, positions: 2, realizedPnl: "0" }]);
  assert.deepEqual(one.missing, ["labels (no label store on this server)", "unrealised PnL (no price source)", FEES]);
});

test("synthetic: assets that only look alike are never added together", (t) => {
  // Same mint with and without a precision, an unnamed asset, and mint names that try to forge an identity.
  const said: readonly Said[] = [
    { quoteMint: "x", quoteDecimals: 6 }, { quoteMint: "x" }, { quoteMint: "x|6" }, { quoteMint: "x", quoteDecimals: 9 },
    { quoteDecimals: 6 }, {}, { quoteMint: "absent", quoteDecimals: 6 }, { quoteMint: "absent" },
    { quoteMint: "mint:x", quoteDecimals: 6 }, { quoteMint: "__proto__" }, { quoteMint: "X", quoteDecimals: 6 },
  ];
  const body = read(t, said.flatMap((quote, i) => round("mint-" + String.fromCharCode(97 + i), 100n, 101n + BigInt(i), quote)));
  const named = said.map((quote) => ({ mint: quote.quoteMint ?? null, decimals: quote.quoteDecimals ?? null }));
  assert.deepEqual(body.positions.map((position) => position.quote), named);
  assert.deepEqual(body.realizedPnlByQuote, named.map((quote, i) => ({ quote, positions: 1, realizedPnl: String(1 + i) })));
});

test("synthetic: a mint traded in two assets is in neither list; open and oversold positions still count", (t) => {
  const native = { quoteMint: NATIVE, quoteDecimals: 9 };
  const mixed: Trade[] = [
    { mint: "mint-m", side: "buy", base: 100n, quote: 1_000n, said: native },
    { mint: "mint-m", side: "sell", base: 100n, quote: 9_000n, said: { quoteMint: DOLLAR, quoteDecimals: 6 } },
  ];
  const body = read(t, [...mixed,
    { mint: "mint-n", side: "buy", base: 10n, quote: 70n, said: native }, // still open: nothing realized yet
    { mint: "mint-o", side: "buy", base: 10n, quote: 50n, said: native },
    { mint: "mint-o", side: "sell", base: 20n, quote: 200n, said: native }, // sells more than was bought
  ]);
  assert.equal(body.fills, 5);
  assert.deepEqual(body.positions.map((position) => [position.mint, position.costBasis, position.oversold, position.quote]), [
    ["mint-n", "70", false, { mint: NATIVE, decimals: 9 }], ["mint-o", "0", true, { mint: NATIVE, decimals: 9 }],
  ]);
  assert.deepEqual(body.realizedPnlByQuote, [{ quote: { mint: NATIVE, decimals: 9 }, positions: 2, realizedPnl: "50" }]);
  assert.ok(body.missing.includes(MIXED_MINT));

  // The left-out mint names no asset either, so nothing is left to total and the total note stays away.
  const alone = read(t, mixed);
  assert.deepEqual([alone.fills, alone.positions, alone.realizedPnlByQuote, alone.realizedPnl], [2, [], [], "0"]);
  assert.deepEqual(alone.missing, ["labels (no label store on this server)", "unrealised PnL (no price source)", MIXED_MINT, FEES]);
});

test("synthetic: a wallet with no trades gives an empty list, not a zero total in some asset", (t) => {
  const trades = round("mint-a", 1n, 2n, { quoteMint: NATIVE });
  for (const body of [read(t, []), read(t, trades, "synthetic-wallet-never-traded")]) {
    assert.deepEqual([body.fills, body.positions, body.realizedPnlByQuote, body.realizedPnl], [0, [], [], "0"]);
  }
});
