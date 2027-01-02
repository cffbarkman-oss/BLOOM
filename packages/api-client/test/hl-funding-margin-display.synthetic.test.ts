import assert from "node:assert/strict";
import { test } from "node:test";
import { createHyperliquidMarginClient, type HyperliquidMarginView } from "../src/hyperliquid-margin-liquidation.js";
import * as display from "../src/hl-funding-margin-display.js";

const { hlFundingMarginDisplay } = display;
const NOW = 1_800_000_000_000;
const network = "testnet";
const user = "0x" + "Ab".repeat(20);
const coin = "kPEPE";
const venueTimeMs = NOW - 250;
const funding = {
  network, user, coin, venueTimeMs, state: "observed", amount: "-9007199254740993.00000100",
} as const;
const unknown = (reason: string) => ({ state: "unknown", reason });
const observed = (amount: string) => ({ state: "observed", amount });
const receivedFunding = { ...observed(funding.amount), direction: "received" };
type Current = Extract<HyperliquidMarginView, { state: "observed" }>;

function client(position = {}, mark: string | null = "0.003754", receivedAtMs = NOW) {
  return createHyperliquidMarginClient({
    network, user, nowMs: () => NOW,
    read: async request => {
      if (request.type === "clearinghouseState") return {
        receivedAtMs, body: {
          time: venueTimeMs, marginSummary: { totalMarginUsed: "9007199254741002.000010" },
          assetPositions: [
            { position: { coin: "ETH", szi: "1", marginUsed: "9" } },
            { position: {
              coin, szi: "-10.0", marginUsed: "9007199254740993.000010", leverage: { type: "isolated" },
              liquidationPx: "0.00450", ...position,
            } },
          ],
        },
      };
      assert.equal(request.type, "metaAndAssetCtxs");
      return { receivedAtMs, body: [
        { universe: [{ name: coin, szDecimals: 2, maxLeverage: 10 }] }, [{ markPx: mark }],
      ] };
    },
  });
}

async function current(position = {}, mark?: string | null, receivedAtMs?: number): Promise<Current> {
  const view = await client(position, mark, receivedAtMs).refresh();
  assert.equal(view.state, "observed");
  return view;
}

const input = (view: HyperliquidMarginView) => ({ view, coin, funding, nowMs: NOW });
const allUnknown = (reason: string) => ({
  network, user: user.toLowerCase(), dex: "main", coin,
  margin: unknown(reason), distance: unknown(reason), funding: unknown(reason),
});

test("one testnet position shows exact margin, distance and signed funding", async () => {
  const view = await current();
  assert.deepEqual(hlFundingMarginDisplay(input(view)), {
    network, user: user.toLowerCase(), dex: "main", coin, side: "short", marginMode: "isolated", venueTimeMs,
    margin: observed("9007199254740993.000010"),
    distance: { ...observed("0.000746"), basisPointsOfMark: "1987" },
    funding: receivedFunding,
  });
  const long = await current({ szi: "1", marginUsed: "-0.010", liquidationPx: "1.00" }, "1.00001");
  const shown = hlFundingMarginDisplay({ ...input(long), funding: { ...funding, amount: "0.000" } });
  assert.deepEqual(shown.margin, observed("-0.010"));
  assert.deepEqual(shown.distance, { ...observed("0.00001"), basisPointsOfMark: "0" });
  assert.deepEqual(shown.funding, { ...observed("0.000"), direction: "none" });
  for (const [amount, direction] of [["12.500", "paid"], ["-0.0", "none"]] as const) {
    const result = hlFundingMarginDisplay({ ...input(view), funding: { ...funding, amount } });
    assert.deepEqual(result.funding, { ...observed(amount), direction });
  }
});

test("price alignment retains all digits at opposite precision limits", async () => {
  const tiny = "0." + "0".repeat(37) + "1";
  const view = await current({ szi: "1", liquidationPx: tiny }, "9".repeat(40));
  const shown = hlFundingMarginDisplay({ ...input(view), funding: { ...funding, amount: tiny } });
  assert.deepEqual(shown.distance, {
    ...observed("9".repeat(39) + "8." + "9".repeat(38)), basisPointsOfMark: "9999",
  });
  assert.deepEqual(shown.funding, { ...observed(tiny), direction: "paid" });
});

test("missing liquidation price leaves distance unknown independently of margin and funding", async () => {
  for (const liquidationPx of [undefined, null, "0.00"]) {
    const view = await current({ liquidationPx, marginUsed: null });
    const shown = hlFundingMarginDisplay(input(view));
    assert.deepEqual(shown.distance, unknown("not-provided"));
    assert.deepEqual(shown.margin, unknown("missing"));
    assert.deepEqual(shown.funding, receivedFunding);
  }
});

test("only current marks can show reached or a numeric distance", async () => {
  for (const mark of ["0.00450", "0.00500", "0.003754"]) {
    const view = await current({}, mark, NOW - 10_000);
    const fresh = hlFundingMarginDisplay(input(view));
    assert.equal(fresh.distance.state, mark === "0.003754" ? "observed" : "reached");
    const stale = hlFundingMarginDisplay({ ...input(view), nowMs: NOW + 1 });
    assert.deepEqual(stale.distance, unknown("stale"));
    assert.deepEqual(stale.funding, receivedFunding);
  }
  assert.deepEqual(hlFundingMarginDisplay(input(await current({}, null))).distance, unknown("missing"));
  const staleMark = await current({}, "0.00500", NOW - 10_001);
  assert.deepEqual(hlFundingMarginDisplay(input(staleMark)).distance, unknown("stale"));
  const missing = await current({}, null, NOW - 10_000);
  assert.deepEqual(hlFundingMarginDisplay({ ...input(missing), nowMs: NOW + 1 }).distance, unknown("stale"));
});

test("absent, failed and partial funding have no amount", async () => {
  const args = input(await current());
  for (const absent of [null, undefined]) {
    assert.deepEqual(hlFundingMarginDisplay({ ...args, funding: absent }).funding, unknown("missing"));
  }
  for (const reason of ["failed", "partial", "stale", "missing"] as const) {
    const row = { ...funding, state: "unknown" as const, reason };
    const shown = hlFundingMarginDisplay({ ...args, funding: row });
    assert.deepEqual(shown.funding, unknown(reason));
    assert.deepEqual(shown.margin, observed("9007199254740993.000010"));
  }
  const broken = { ...funding, get amount(): string { throw new Error("unavailable"); } };
  assert.deepEqual(hlFundingMarginDisplay({ ...args, funding: broken }).funding, unknown("failed"));
});

test("stale funding and mismatched account snapshots never supply an amount", async () => {
  const args = input(await current());
  for (const [time, reason] of [
    [NOW - 10_001, "stale"], [NOW + 2_001, "clock-skew"], [NaN, "clock-skew"],
    [venueTimeMs - 1, "snapshot-mismatch"], [venueTimeMs + 1, "snapshot-mismatch"],
  ] as const) {
    const shown = hlFundingMarginDisplay({ ...args, funding: { ...funding, venueTimeMs: time } });
    assert.deepEqual(shown.funding, unknown(reason));
    assert.equal(shown.distance.state, "observed");
  }
  assert.deepEqual(hlFundingMarginDisplay(args).funding, receivedFunding);
});

test("other coins, accounts and networks cannot supply funding", async () => {
  const args = input(await current());
  let reads = 0;
  for (const change of [{ coin: "ETH" }, { coin: "KPEPE" }, { coin: "xyz:kPEPE" },
    { user: "0x" + "ab".repeat(19) + "ac" }, { user: undefined }, { network: "mainnet" }]) {
    const row = { ...funding, ...change, get amount() { reads++; return "99"; } };
    const shown = hlFundingMarginDisplay({ ...args, funding: row as typeof funding });
    assert.deepEqual(shown.funding, unknown("missing"));
    assert.deepEqual(shown.margin, observed("9007199254740993.000010"));
  }
  assert.equal(reads, 0);
});

test("malformed funding cannot turn into a decimal", async () => {
  const args = input(await current());
  for (const amount of [0, NaN, 1n, null, undefined, {}, "", " 1", "1\n", "+1", "1e2", ".2", "1.", "01", "9".repeat(41)]) {
    const row = { ...funding, amount } as typeof funding;
    assert.deepEqual(hlFundingMarginDisplay({ ...args, funding: row }).funding, unknown("invalid"));
  }
  const row = { ...funding, state: "unrecognized" };
  assert.deepEqual(hlFundingMarginDisplay({ ...args, funding: row as typeof funding }).funding, unknown("invalid"));
});

test("aged, closed and unread positions cannot reuse a previous reading", async () => {
  const view = await current();
  const args = input(view);
  assert.deepEqual(hlFundingMarginDisplay({ ...args, maxAgeMs: 250 }).funding, receivedFunding);
  assert.deepEqual(hlFundingMarginDisplay({ ...args, maxAgeMs: 249 }), allUnknown("stale"));
  assert.deepEqual(hlFundingMarginDisplay({ ...args, nowMs: NaN }), allUnknown("clock-skew"));
  assert.deepEqual(hlFundingMarginDisplay({ ...args, nowMs: venueTimeMs - 2_001 }), allUnknown("clock-skew"));
  assert.deepEqual(hlFundingMarginDisplay(input(await current({ szi: "0" }))), allUnknown("no-position"));
  assert.deepEqual(hlFundingMarginDisplay(input(client().view())), allUnknown("not-read"));
  const stale = { ...view, state: "unknown", reason: "stale" } as const;
  assert.deepEqual(hlFundingMarginDisplay(input(stale)), allUnknown("stale"));
});

test("only the display function is exported and invalid scopes are refused", async () => {
  assert.deepEqual(Object.keys(display), ["hlFundingMarginDisplay"]);
  const view = await current();
  for (const patch of [{ network: "mainnet" }, { network: undefined }, { dex: "other" }, { user: "0x1" }]) {
    assert.throws(() => hlFundingMarginDisplay(input({ ...view, ...patch } as Current)), TypeError);
  }
  for (const coin of ["", "xyz:BTC", "kPEPE\n"]) {
    assert.throws(() => hlFundingMarginDisplay({ ...input(view), coin }), TypeError);
  }
  for (const maxAgeMs of [0, NaN, -1, 0.1]) {
    assert.throws(() => hlFundingMarginDisplay({ ...input(view), maxAgeMs }), TypeError);
  }
});

test("position lookup ignores forged traversal and rejects ambiguous rows", async () => {
  const view = await current();
  const target = view.positions[1]!;
  const positions = new Proxy(view.positions, { get(source, key, receiver) {
    if (key === "length") return 0;
    if (key === "find" || key === Symbol.iterator) throw new Error("untrusted traversal");
    return Reflect.get(source, key, receiver);
  } });
  const shown = hlFundingMarginDisplay(input({ ...view, positions }));
  assert.deepEqual(shown.margin, observed("9007199254740993.000010"));
  for (const bad of [[target, target], [target, { ...target }], [, target], [Object.create(target)]]) {
    assert.throws(() => hlFundingMarginDisplay(input({ ...view, positions: bad })), TypeError);
  }
});

test("inconsistent amounts and false reached states fail closed", async () => {
  const view = await current();
  const target = view.positions[1]!;
  const withPosition = (patch: object) =>
    hlFundingMarginDisplay(input({ ...view, positions: [{ ...target, ...patch }] }));
  for (const patch of [
    { size: { units: 0n, decimals: 0 } },
    { margin: { state: "observed", amount: { units: 1n, decimals: 39 } } },
    { margin: { state: "observed", amount: { units: 1, decimals: 0 } } },
    { distance: { state: "reached" } },
    { distance: { ...target.distance, basisPointsOfMark: 1988n } },
    { distance: { ...target.distance, amount: { units: 747n, decimals: 6 } } },
  ]) assert.throws(() => withPosition(patch), TypeError);
  const forged = { distance: { state: "reached" } };
  assert.deepEqual(withPosition({ ...forged, liquidationPrice: undefined }).distance, unknown("not-provided"));
  assert.deepEqual(withPosition({ ...forged, markPrice: unknown("delisted") }).distance, unknown("delisted"));
});

test("own getters are sampled once and inherited funding is ignored", async () => {
  const view = await current();
  const calls = new Map<string, number>();
  function once<T extends object>(label: string, value: T): T {
    const result = {} as T;
    for (const key of Object.keys(value) as (keyof T & string)[]) {
      Object.defineProperty(result, key, { get() {
        const name = label + "." + key;
        calls.set(name, (calls.get(name) ?? 0) + 1);
        return value[key];
      } });
    }
    return result;
  }
  const position = view.positions[1]!;
  const row = once("position", { ...position, margin: once("margin", position.margin),
    distance: once("distance", position.distance) });
  const args = once("args", { ...input(once("view", { ...view, positions: [row] })), funding: once("funding", funding) });
  assert.deepEqual(hlFundingMarginDisplay(args), hlFundingMarginDisplay(input(view)));
  assert.equal(calls.get("funding.amount"), 1);
  assert.equal(calls.get("position.coin"), 1);
  for (const [key, count] of calls) assert.equal(count, 1, key);
  const inherited = Object.create({ amount: "100" });
  Object.assign(inherited, { network, user, coin, state: "observed", venueTimeMs });
  assert.deepEqual(hlFundingMarginDisplay({ ...input(view), funding: inherited }).funding, unknown("invalid"));
});
