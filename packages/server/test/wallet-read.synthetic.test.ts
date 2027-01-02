// Synthetic data. GET /wallets/:address reads the store in detached batches and groups the fills in
// one pass. Its body must equal the plain reference below in every store state.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { appendFileSync, mkdtempSync, rmSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { issueKey, KeyStore } from "@bark/auth";
import { computePosition, fillsFromEvents, type Position } from "@bark/pnl";
import { FileEventStore } from "@bark/runner";
import type { EventEnvelope } from "@bark/stream";
import { createServer } from "../src/server.js";

const NATIVE = "So11111111111111111111111111111111111111112";
const OTHER = "synthetic-wallet-read-quote";
type Quote = { quoteMint?: string; quoteDecimals?: number | null };
type NamedQuote = { mint: string | null; decimals: number | null };
/** The other mints change their quote asset now and then. These never do, so each kind of quote gets whole positions. */
const STEADY = new Map<string, Quote>([
  ["synthetic-wallet-read-steady-six", { quoteMint: OTHER, quoteDecimals: 6 }],
  ["synthetic-wallet-read-steady-no-decimals", { quoteMint: OTHER }],
  ["synthetic-wallet-read-steady-unnamed", {}],
]);
// The last mint is a name that a plain object used as a map would lose.
const MINTS = [...Array.from({ length: 9 }, (_, i) => "synthetic-wallet-read-mint-" + "zBa9_Zb0A"[i]), ...STEADY.keys(), "__proto__"];
const WALLETS = ["synthetic-wallet-a", "synthetic-wallet-b", "synthetic-wallet-c"];
const EMPTY = "synthetic-wallet-never-traded";
const quiet = { log() {} };

/** Payload fields of the wrong type, and an own `__proto__` key that must not supply a trader or a side. */
const ODD_FIELDS: readonly Record<string, unknown>[] = [
  { trader: { name: WALLETS[0] } }, { side: ["buy"] }, { baseSize: 5 }, { quoteSize: "5" }, { price: "1" },
  { quoteMint: { mint: NATIVE } }, { quoteDecimals: "9" },
  Object.defineProperty({ trader: undefined, side: undefined }, "__proto__",
    { value: { trader: WALLETS[0], side: "buy" }, enumerable: true }),
];

/** The rule written the slow way: copy every event, then filter all fills once per mint. */
function reference(events: readonly EventEnvelope[], wallet: string, stale: boolean, gaps: boolean): unknown {
  const extraction = fillsFromEvents([...events], wallet);
  const identity = (fill: Quote) => JSON.stringify([fill.quoteMint ?? null,
    fill.quoteDecimals ?? (fill.quoteMint === NATIVE ? 9 : null)]);
  const positions: Position[] = [];
  const identities: string[] = []; // one per position, same index
  let mixed = false;
  for (const mint of [...new Set(extraction.fills.map((fill) => fill.mint))].sort()) {
    const fills = extraction.fills.filter((fill) => fill.mint === mint);
    if (new Set(fills.map(identity)).size > 1) { mixed = true; continue; }
    positions.push(computePosition(fills, wallet, mint));
    identities.push(identity(fills[0]!));
  }
  // The identity text already holds the pair the wire names.
  const named = (text: string) => {
    const [mint, decimals] = JSON.parse(text) as [string | null, number | null];
    return { mint, decimals };
  };
  const totals = new Set(identities);
  return JSON.parse(JSON.stringify({
    wallet, fills: extraction.fills.length,
    unattributedTrades: extraction.missingTrader + extraction.missingSide,
    malformedTrades: extraction.malformed, unknownCostTrades: extraction.unknownCost,
    positions: positions.map((position, i) => ({ ...position, quote: named(identities[i]!) })),
    realizedPnl: positions.reduce((sum, position) => sum + position.realizedPnl, 0n),
    realizedPnlByQuote: [...totals].map((text) => {
      const own = positions.filter((_position, i) => identities[i] === text);
      return { quote: named(text), positions: own.length, realizedPnl: own.reduce((sum, position) => sum + position.realizedPnl, 0n) };
    }),
    labels: null,
    missing: [
      "labels (no label store on this server)", "unrealised PnL (no price source)",
      ...(positions.some((position) => position.orderUnknown) ? ["exact PnL (unknown fill order)"] : []),
      ...(mixed ? ["exact PnL (mixed quote denominations)"] : []),
      ...(positions.some((position) => position.oversold) ? ["exact PnL (sells exceed recorded buys)"] : []),
      ...(totals.size > 1 ? ["total PnL (positions in more than one quote denomination; not in a single unit)"] : []),
      ...(extraction.malformed > 0 ? ["exact PnL (malformed trades)"] : []),
      ...(extraction.unknownCost > 0 ? ["exact PnL (unknown trade costs excluded)"] : []),
      ...(extraction.grossQuote > 0 ? ["exact PnL (venue fees not included)"] : []),
      ...(gaps ? ["exact PnL and holdings (trade history has known gaps)"] : []),
      ...(stale ? ["exact PnL and holdings (trade history unknown)"] : []),
      ...(stale ? ["history (last verified view; freshness unknown)"] : []),
    ],
  }, (_key, value) => typeof value === "bigint" ? value.toString() : value));
}

function host(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-wallet-read-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  let now = 1_700_000_000;
  const key = issueKey({ scopes: ["read"], label: "synthetic", now });
  const open = () => new FileEventStore(path, { logger: quiet });
  const serve = (store: FileEventStore) => {
    // The reference takes the store's own detached copy; the route must not.
    const rows = FileEventStore.prototype.all.bind(store);
    let copies = 0;
    store.snapshot = store.all = () => { copies++; return rows(); };
    const server = createServer({ store, keys: new KeyStore([key.record]), now: () => now, logger: quiet });
    const get = (wallet: string) => {
      now += 61; // stay clear of the per-minute quota
      let status = 0;
      let headers: Record<string, unknown> = {};
      let text = "";
      const response = Object.assign(new EventEmitter(), {
        headersSent: false,
        writeHead(code: number, fields: Record<string, unknown>) { status = code; headers = fields; response.headersSent = true; },
        end(payload: string) { text = payload; response.emit("finish"); response.emit("close"); },
        destroy() { response.emit("close"); },
      });
      server.emit("request", { method: "GET", url: "/wallets/" + wallet,
        headers: { authorization: "Bearer " + key.key } }, response);
      return { status, headers, body: JSON.parse(text) as { missing: string[]; fills: number;
        positions: { mint: string; quote: NamedQuote }[]; realizedPnlByQuote: { quote: NamedQuote; positions: number }[] } };
    };
    return { store, rows, get, copies: () => copies };
  };
  return { path, open, serve };
}

type Host = ReturnType<ReturnType<typeof host>["serve"]>;
/** Every wallet's answer equals the reference, takes no whole-store copy, and leaves the store as it was. */
function check(h: Host, seen?: Set<string>): void {
  const before = h.rows();
  for (const wallet of [...WALLETS, EMPTY]) {
    const { status, headers, body } = h.get(wallet);
    const stale = h.store.markerHistoryPage("", 1).stale === true;
    const history = h.store.historyStatus();
    const gaps = !stale && (history.unknownExtent || history.unknownIntervals.length > 0 ||
      history.malformedRows > 0 || history.conflicts > 0 || history.quarantined > 0);
    assert.equal(status, 200);
    assert.deepEqual(body, reference(before, wallet, stale, gaps));
    assert.equal(headers["x-bark-history-stale"], stale ? "true" : undefined);
    if (wallet === EMPTY) assert.equal(body.fills, 0);
    for (const entry of body.missing) seen?.add(entry);
    if (body.positions.some((position) => position.mint === "__proto__")) seen?.add("position in mint __proto__");
    if (body.positions.some((position) => position.quote.mint === null)) seen?.add("position in an unnamed quote");
    if (body.positions.some((position) => position.quote.mint === OTHER && position.quote.decimals === null)) {
      seen?.add("position in a quote without decimals");
    }
    if (body.realizedPnlByQuote.some((total) => total.positions > 1)) seen?.add("total over several positions");
    if (body.realizedPnlByQuote.length > 2) seen?.add("more than two quote totals");
  }
  assert.equal(h.copies(), 0, "the route held a copy of the whole store");
  assert.deepEqual(h.rows(), before, "a read changed the store");
}

test("synthetic: wallet reads equal the copying reference across appends, enrichment, other writers and recovery", (t) => {
  let state = 0x5eed;
  const random = () => { // mulberry32
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const below = (limit: number) => Math.floor(random() * limit);
  const pick = <T>(items: readonly T[]): T => items[below(items.length)]!;
  const seen = new Set<string>();

  for (let round = 0; round < 4; round++) {
    const { path, open, serve } = host(t);
    let serial = 0;
    const withheld: EventEnvelope[] = []; // complete versions of rows first stored with a field missing
    const event = (): EventEnvelope => {
      const signature = "synthetic-" + round + "-" + serial++;
      const kind = random() < 0.05 ? "launch" as const : "trade" as const;
      const native = random() < 0.9;
      const mint = pick(round % 2 === 0 ? MINTS : MINTS.slice(0, 2));
      const complete: EventEnvelope & { payload: Record<string, unknown> } = {
        id: signature + ":pumpfun:" + kind + ":0", signature, kind, source: "pumpfun",
        slot: 1 + below(60), transactionIndex: below(4), index: 0, blockTime: 1_700_000_000 + below(60),
        mint,
        payload: kind === "launch" ? { creator: pick(WALLETS) } : {
          price: 1 + random(), baseSize: BigInt(1 + below(1_000)), quoteSize: BigInt(below(1_000_000)),
          ...(STEADY.get(mint) ?? { quoteMint: native ? NATIVE : OTHER, ...(random() < 0.7 ? { quoteDecimals: native ? 9 : 6 } : {}) }),
          trader: pick(WALLETS), side: random() < 0.6 ? "buy" : "sell",
        },
      };
      const gap = kind === "trade" ? below(40) : 99;
      const { [["trader", "side", "quoteSize", "baseSize"][gap] ?? ""]: dropped, ...payload } = complete.payload;
      if (gap < 4) { withheld.push(complete); return { ...complete, payload }; }
      if (gap === 4) { const { mint: _mint, ...rest } = complete; withheld.push(complete); return rest; }
      if (gap === 5) { const { transactionIndex: _position, ...rest } = complete; withheld.push(complete); return rest; }
      if (gap === 6) return { ...complete, payload: { ...payload, price: null, quoteMint: "unknown" } };
      if (gap === 7) return { ...complete, payload: null };
      if (gap === 8) return { ...complete, payload: { ...payload, ...pick(ODD_FIELDS) } };
      return complete;
    };
    const batch = () => Array.from({ length: 1 + below(12) }, event);

    // The later rounds start with more rows than one batch holds.
    open().append(Array.from({ length: 1 + round * 130 }, event));
    let h = serve(open());
    for (let step = 0; step < 30; step++) {
      const action = below(10);
      if (action < 4) h.store.append(batch());
      else if (action < 6) open().append(batch()); // another writer: the served store must refresh
      else if (action < 8 && withheld.length > 0) { // replay supplies the missing field in place
        (action === 6 ? h.store : open()).append(withheld.splice(below(withheld.length), 1));
      } else if (action === 8) { // a torn row makes the view stale; the next writer recovers it
        appendFileSync(path, '{"synthetic":true');
        check(h, seen);
        open().append(batch());
      } else h = serve(open()); // restart
      check(h, seen);
    }
  }
  // The generator must actually reach every state the route names.
  assert.deepEqual([...seen].sort(), [
    "exact PnL (malformed trades)", "exact PnL (mixed quote denominations)", "exact PnL (sells exceed recorded buys)",
    "exact PnL (unknown fill order)", "exact PnL (unknown trade costs excluded)",
    "exact PnL (venue fees not included)", "exact PnL and holdings (trade history has known gaps)",
    "exact PnL and holdings (trade history unknown)",
    "history (last verified view; freshness unknown)", "labels (no label store on this server)",
    "more than two quote totals", "position in a quote without decimals", "position in an unnamed quote", "position in mint __proto__",
    "total PnL (positions in more than one quote denomination; not in a single unit)", "total over several positions",
    "unrealised PnL (no price source)",
  ]);
});

test("synthetic: a truncated journal keeps the last verified wallet answer and says it is stale", (t) => {
  const { path, open, serve } = host(t);
  open().append(["a", "b", "c"].map((name, i): EventEnvelope => ({
    id: name + ":pumpfun:trade:0", signature: name, kind: "trade", source: "pumpfun", mint: MINTS[i % 2]!,
    slot: i + 1, transactionIndex: 0, index: 0, blockTime: 1_700_000_000 + i,
    payload: { price: 1, baseSize: 10n, quoteSize: 10n, quoteMint: NATIVE, trader: WALLETS[0], side: "buy" },
  })));
  const h = serve(open());
  check(h);
  truncateSync(path, 10);
  check(h);
  assert.ok(h.get(WALLETS[0]!).body.missing.includes("history (last verified view; freshness unknown)"));
  assert.equal(h.get(WALLETS[0]!).body.fills, 3);
});

test("synthetic: a row too deeply nested to copy still fails the request, as snapshot() does", (t) => {
  const { path, open, serve } = host(t);
  appendFileSync(path, '{"id":"deep:pumpfun:trade:0","signature":"deep","kind":"trade","source":"pumpfun","slot":1,"index":0,'
    + '"blockTime":1700000000,"payload":{"evidence":' + "[".repeat(5_000) + "]".repeat(5_000) + "}}\n");
  const store = open();
  assert.throws(() => FileEventStore.prototype.snapshot.call(store), RangeError);
  assert.equal(serve(store).get(EMPTY).status, 500);
});
