import assert from "node:assert/strict";
import { test } from "node:test";
import * as own from "../src/hyperliquid-margin-liquidation.js";
// The package's public path, as an app imports it.
import {
  createHyperliquidMarginClient, formatHyperliquidAmount, HyperliquidResponseError,
  type HyperliquidMarginOptions, type HyperliquidMarginPosition, type HyperliquidMarginReader,
  type HyperliquidMarginView, type HyperliquidReply,
} from "../src/index.js";

// Synthetic values, shaped like the answers of the public info endpoint. No test opens a connection.
const NOW = 1_800_000_000_000;
const MAX_AGE = 10_000;
const AHEAD = 2_000;
const USER = "0x" + "aB".repeat(20);

type Request = Parameters<HyperliquidMarginReader>[0];
type Observed = Extract<HyperliquidMarginView, { state: "observed" }>;

const position = (coin: unknown, szi: unknown, more: object = {}) => ({
  type: "oneWay", position: {
    coin, szi, entryPx: "2986.3", positionValue: "100.02765", unrealizedPnl: "-0.0134", returnOnEquity: "-0.0026789",
    leverage: { type: "cross", value: 20 }, liquidationPx: "50.0", marginUsed: "4.967826", maxLeverage: 50, ...more,
  },
});
const account = (assetPositions: unknown, more: object = {}) => ({
  marginSummary: { accountValue: "13109.482328", totalMarginUsed: "4.967826", totalNtlPos: "100.02765", totalRawUsd: "13009.4" },
  crossMarginSummary: { accountValue: "13104.514502", totalMarginUsed: "0.0", totalNtlPos: "0.0", totalRawUsd: "13104.5" },
  crossMaintenanceMarginUsed: "1.25", withdrawable: "13104.514502", time: NOW - 700, assetPositions, ...more,
});
/** A `metaAndAssetCtxs` answer with these marks. */
const marksOf = (marks: Readonly<Record<string, unknown>>, delisted: readonly string[] = []) => [
  { universe: Object.keys(marks).map((name) =>
    ({ name, szDecimals: 2, maxLeverage: 10, ...(delisted.includes(name) ? { isDelisted: true } : {}) })) },
  Object.values(marks).map((markPx) => ({ markPx, oraclePx: "7.5", midPx: null })),
];

/** What the venue answers now. A test changes it between two reads. A function runs instead. */
interface Venue { account: unknown; marks: unknown; receivedAtMs: number; now: number }

/** Every body goes through JSON as at the venue, and every request is recorded. */
function setup(start: Partial<Venue> = {}, options: Partial<HyperliquidMarginOptions> = {}) {
  const venue: Venue = {
    account: account([position("ETH", "0.5")]), marks: marksOf({ ETH: "100.0" }), receivedAtMs: NOW - 5, now: NOW, ...start,
  };
  const requests: Request[] = [];
  const client = createHyperliquidMarginClient({
    network: "testnet", user: USER, maxAgeMs: MAX_AGE, nowMs: () => venue.now,
    read: async (request): Promise<HyperliquidReply> => {
      requests.push(request);
      const { receivedAtMs } = venue, answer = request.type === "clearinghouseState" ? venue.account : venue.marks;
      const body: unknown = typeof answer === "function" ? await (answer as () => unknown)() : answer;
      return { body: JSON.parse(JSON.stringify(body)) as unknown, receivedAtMs };
    },
    ...options,
  });
  return { venue, requests, client };
}

function observed(view: HyperliquidMarginView): Observed {
  assert.equal(view.state, "observed");
  return view as Observed;
}
/** The one position of a view. */
function only(view: HyperliquidMarginView): HyperliquidMarginPosition {
  const { positions } = observed(view);
  assert.equal(positions.length, 1);
  return positions[0]!;
}
const amount = (units: bigint, decimals: number) => ({ state: "observed", amount: { units, decimals } }) as const;
const gap = (reason: string) => ({ state: "unknown", reason }) as const;
const about = { network: "testnet", user: USER.toLowerCase(), dex: "main" } as const;
const refused = (code: HyperliquidResponseError["code"]) => (error: unknown): boolean => {
  assert.ok(error instanceof HyperliquidResponseError, String(error));
  assert.equal(error.code, code, error.message);
  return true;
};
/** A promise that the test settles itself. */
function later<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("a complete account shows exact sizes, margins and liquidation distances", async () => {
  const { client } = setup({
    account: account([
      position("BTC", "0.61932", {
        leverage: { type: "isolated", value: 20, rawUsd: "-95.059824" }, liquidationPx: "45000.12345678", marginUsed: "1496.25",
      }),
      // More digits than a float can hold.
      position("kPEPE", "-9007199254740993", { liquidationPx: "0.0045", marginUsed: "9007199254740993.000001" }),
    ], { marginSummary: { totalMarginUsed: "9007199254742489.250001" } }),
    marks: marksOf({ ETH: "2500.0", kPEPE: "0.003754", BTC: "48358.0" }),
  });
  const view = await client.refresh();
  assert.deepEqual(view, {
    ...about, state: "observed", venueTimeMs: NOW - 700, marksReceivedAtMs: NOW - 5,
    marginUsed: amount(9007199254742489250001n, 6), crossMaintenanceMargin: amount(125n, 2),
    positions: [
      {
        coin: "BTC", side: "long", size: { units: 61932n, decimals: 5 }, marginMode: "isolated", margin: amount(149625n, 2),
        liquidationPrice: amount(4500012345678n, 8), markPrice: amount(483580n, 1),
        // 48358.0 - 45000.12345678 = 3357.87654322, which is 6.9437...% of the mark.
        distance: { ...amount(335787654322n, 8), basisPointsOfMark: 694n },
      },
      {
        coin: "kPEPE", side: "short", size: { units: 9007199254740993n, decimals: 0 }, marginMode: "cross",
        margin: amount(9007199254740993000001n, 6), liquidationPrice: amount(45n, 4), markPrice: amount(3754n, 6),
        // 0.0045 - 0.003754 = 0.000746, which is 19.8721...% of the mark.
        distance: { ...amount(746n, 6), basisPointsOfMark: 1987n },
      },
    ],
  });
  assert.deepEqual(client.view(), view);
});

test("a missing liquidation price stays unknown and never looks like zero or safe", async () => {
  for (const liquidationPx of [undefined, null, "0", "0.0", "-0.0"]) {
    for (const szi of ["0.5", "-0.5"]) {
      const { client } = setup({ account: account([position("ETH", szi, { liquidationPx })]) });
      const shown = only(await client.refresh());
      assert.deepEqual(shown.liquidationPrice, gap("not-provided"), String(liquidationPx));
      assert.deepEqual(shown.distance, gap("not-provided"), String(liquidationPx));
      // The rest is known, so it is still shown.
      assert.deepEqual([shown.size, shown.margin, shown.markPrice],
        [{ units: 5n, decimals: 1 }, amount(4967826n, 6), amount(1000n, 1)]);
    }
  }
  // Without the mark too, the missing liquidation price is still the reason given.
  const { client } = setup({ account: account([position("ETH", "1", { liquidationPx: null })]), marks: marksOf({ ETH: null }) });
  assert.deepEqual(only(await client.refresh()).distance, gap("not-provided"));
});

test("other missing figures are unknown and never zero", async () => {
  for (const absent of [undefined, null]) {
    const { client } = setup({ account: account([position("ETH", "0.5", { marginUsed: absent, leverage: absent })],
      { marginSummary: absent, crossMaintenanceMarginUsed: absent }) });
    const view = observed(await client.refresh());
    assert.deepEqual([view.marginUsed, view.crossMaintenanceMargin], [gap("missing"), gap("missing")]);
    assert.deepEqual([only(view).margin, only(view).marginMode], [gap("missing"), "unknown"]);
    assert.equal(only(view).distance.state, "observed");
  }
  const { client } = setup({ account: account([position("ETH", "0.5", { marginUsed: "0.0", leverage: { type: "new" } })],
    { marginSummary: {}, crossMaintenanceMarginUsed: "0.0" }) });
  const view = observed(await client.refresh());
  // A zero that the venue did send is a zero.
  assert.deepEqual([view.marginUsed, view.crossMaintenanceMargin], [gap("missing"), amount(0n, 1)]);
  assert.deepEqual([only(view).margin, only(view).marginMode], [amount(0n, 1), "unknown"]);
});

test("a mark that is no current price gives neither a price nor a distance", async () => {
  for (const [marks, reason] of [
    [marksOf({ ETH: null }), "missing"], [marksOf({ ETH: "0.0" }), "missing"],
    [marksOf({ ETH: "100.0" }, ["ETH"]), "delisted"], [marksOf({ BTC: "100.0", eth: "1.0" }), "not-listed"],
  ] as const) {
    const shown = only(await setup({ marks }).client.refresh());
    assert.deepEqual([shown.markPrice, shown.distance], [gap(reason), gap(reason)], reason);
    assert.deepEqual(shown.liquidationPrice, amount(500n, 1));
  }
});

test("stale or clock-skewed marks stay labelled and never look live", async () => {
  const cases = [
    [NOW, undefined], [NOW - MAX_AGE, undefined], [NOW - MAX_AGE - 1, "stale"], [1, "stale"],
    [NOW + AHEAD, undefined], [NOW + AHEAD + 1, "clock-skew"], [Number.MAX_SAFE_INTEGER, "clock-skew"],
  ] as const;
  for (const [receivedAtMs, reason] of cases) {
    // An old list cannot show that a coin is missing in it, or delisted.
    for (const marks of [marksOf({ ETH: "100.0" }), ...(reason === undefined ? [] : [
      marksOf({ BTC: "1.0" }), marksOf({ ETH: "100.0" }, ["ETH"]), marksOf({ ETH: null }),
    ])]) {
      const view = observed(await setup({ marks, receivedAtMs }).client.refresh());
      const { markPrice, distance, size } = only(view);
      assert.equal(view.marksReceivedAtMs, receivedAtMs);
      assert.deepEqual(size, { units: 5n, decimals: 1 });
      if (reason === undefined) assert.deepEqual([markPrice.state, distance.state], ["observed", "observed"], String(receivedAtMs));
      else assert.deepEqual([markPrice, distance], [gap(reason), gap(reason)], String(receivedAtMs));
    }
  }
});

test("a stale or clock-skewed account is unknown and carries no position", async () => {
  const cases = [
    [NOW - MAX_AGE, undefined], [NOW - MAX_AGE - 1, "stale"], [NOW + AHEAD, undefined], [NOW + AHEAD + 1, "clock-skew"],
  ] as const;
  for (const [time, reason] of cases) {
    // Its age counts from the venue's time, so a late arrival is not fresh. An empty list is no all-clear.
    for (const positions of [[position("ETH", "0.5")], []]) {
      const view = await setup({ account: account(positions, { time }), receivedAtMs: NOW }).client.refresh();
      if (reason === undefined) assert.equal(view.state, "observed", String(time));
      else assert.deepEqual(view, { ...about, state: "unknown", reason, venueTimeMs: time }, String(time));
    }
  }
});

test("data that was live turns stale without another read", async () => {
  const { client, venue, requests } = setup({ account: account([position("ETH", "0.5")], { time: NOW }), receivedAtMs: NOW - 1 });
  assert.equal(only(await client.refresh()).distance.state, "observed");
  venue.now = NOW + MAX_AGE;
  assert.deepEqual([only(client.view()).markPrice, only(client.view()).distance], [gap("stale"), gap("stale")]);
  venue.now += 1;
  assert.deepEqual(client.view(), { ...about, state: "unknown", reason: "stale", venueTimeMs: NOW });
  // A wrong or broken clock gives no age, so nothing counts as fresh.
  for (const now of [NOW - AHEAD - 1, 0, Number.NaN, Number.NEGATIVE_INFINITY]) {
    venue.now = now;
    assert.deepEqual(client.view(), { ...about, state: "unknown", reason: "clock-skew", venueTimeMs: NOW }, String(now));
  }
  assert.equal(requests.length, 2);
});

test("the default age limit is ten seconds on the system clock", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { client } = setup({ account: account([], { time: NOW }) }, { maxAgeMs: undefined, nowMs: undefined });
  assert.equal((await client.refresh()).state, "observed");
  t.mock.timers.setTime(NOW + 10_000);
  assert.equal(client.view().state, "observed");
  t.mock.timers.setTime(NOW + 10_001);
  assert.equal(client.view().state, "unknown");
});

test("the view has no order, cancel or signing path", async () => {
  // The compiler rejects this object when the request type gains or loses a member.
  const types: Record<Request["type"], true> = { meta: true, metaAndAssetCtxs: true, l2Book: true, clearinghouseState: true };
  const { client, requests } = setup();
  assert.deepEqual(Object.keys(client).sort(), ["refresh", "view"]);
  await client.refresh();
  client.view();
  // Exactly two public reads. Neither has a field for an action, nonce or signature.
  assert.deepEqual(requests, [{ type: "clearinghouseState", user: USER.toLowerCase() }, { type: "metaAndAssetCtxs" }]);
  assert.ok(requests.every(({ type }) => Object.hasOwn(types, type)));
  assert.deepEqual(Object.keys(own).sort(), ["createHyperliquidMarginClient", "formatHyperliquidAmount"]);
  assert.equal(own.createHyperliquidMarginClient, createHyperliquidMarginClient);
});

test("replaying the same snapshot does not change the displayed amounts", async () => {
  const { client } = setup();
  const first = await client.refresh(), copy = structuredClone(first);
  for (let i = 0; i < 3; i += 1) assert.deepEqual(await client.refresh(), copy);
  // Writing into a view does not change the next one.
  const { size, margin, liquidationPrice, markPrice } = only(first);
  for (const shared of [size, margin, liquidationPrice, markPrice, observed(first).marginUsed]) {
    assert.throws(() => Object.assign(shared, { units: 0n, state: "observed", amount: { units: 0n, decimals: 0 } }), TypeError);
  }
  (observed(first).positions as HyperliquidMarginPosition[]).length = 0;
  assert.deepEqual(client.view(), copy);
  // Another client that reads the same snapshot shows the same.
  assert.deepEqual(await setup().client.refresh(), copy);
});

test("an older account answer never replaces a newer one", async () => {
  const { client, venue } = setup({ account: account([position("ETH", "2")], { time: NOW - 100 }) });
  const newer = await client.refresh();
  venue.account = account([position("ETH", "1")], { time: NOW - 101 });
  assert.deepEqual(await client.refresh(), newer);
  // A cached list of marks that arrived earlier is ignored too.
  venue.marks = marksOf({ ETH: "60.0" });
  venue.receivedAtMs = NOW - 6;
  assert.deepEqual(await client.refresh(), newer);
  // A later answer with the same time is used.
  venue.receivedAtMs = NOW - 5;
  assert.deepEqual(only(await client.refresh()).markPrice, amount(600n, 1));
  venue.account = account([], { time: NOW - 99 });
  assert.deepEqual(observed(await client.refresh()).positions, []);
});

test("a late answer of an earlier refresh does not replace a later one", async () => {
  const slow = later<unknown>(), slowMarks = later<unknown>();
  const { client, venue } = setup({ account: () => slow.promise, marks: () => slowMarks.promise, receivedAtMs: NOW });
  const first = client.refresh();
  venue.account = account([position("ETH", "2")]);
  venue.marks = marksOf({ ETH: "80.0" });
  const second = await client.refresh();
  assert.deepEqual([only(second).size, only(second).markPrice], [{ units: 2n, decimals: 0 }, amount(800n, 1)]);
  // Both have the same time as what is shown, but they were asked for before it.
  slow.resolve(account([position("ETH", "1")]));
  slowMarks.resolve(marksOf({ ETH: "90.0" }));
  assert.deepEqual(await first, second);
  assert.deepEqual(client.view(), second);
});

test("a time in the future does not lock out the right answers after it", async () => {
  const { client, venue } = setup({ account: account([], { time: NOW * 2 }), receivedAtMs: NOW * 2 });
  assert.deepEqual(await client.refresh(), { ...about, state: "unknown", reason: "clock-skew", venueTimeMs: NOW * 2 });
  venue.account = account([position("ETH", "0.5")]);
  venue.receivedAtMs = NOW - 5;
  assert.equal(only(await client.refresh()).distance.state, "observed");
});

test("before the first answer the account is unread and not empty", async () => {
  const failure = new Error("synthetic transport failure");
  const { client, venue } = setup({ account: () => { throw failure; } });
  const unread = { ...about, state: "unknown", reason: "not-read" } as const;
  assert.deepEqual(client.view(), unread);
  await assert.rejects(client.refresh(), (error: unknown) => error === failure);
  assert.deepEqual(client.view(), unread);
  venue.account = account([]);
  const empty = observed(await client.refresh());
  assert.deepEqual([empty.positions, empty.dex], [[], "main"]);
});

test("a failed refresh keeps the last data only until it is too old", async () => {
  const failure = new Error("synthetic transport failure"), other = new Error("synthetic marks failure");
  const { client, venue } = setup({ account: account([position("ETH", "0.5")], { time: NOW }), receivedAtMs: NOW });
  const before = await client.refresh();
  venue.account = () => { throw failure; };
  venue.marks = () => { throw other; };
  venue.now = NOW + 1_000;
  await assert.rejects(client.refresh(), (error: unknown) => error === failure);
  assert.deepEqual(client.view(), before);
  venue.now = NOW + MAX_AGE + 1;
  await assert.rejects(client.refresh(), (error: unknown) => error === failure);
  assert.deepEqual(client.view(), { ...about, state: "unknown", reason: "stale", venueTimeMs: NOW });
});

test("positions are shown when only the marks fail or hang", async () => {
  const failure = new Error("synthetic marks failure"), hanging = later<unknown>();
  const failed = setup({ marks: () => { throw failure; } });
  await assert.rejects(failed.client.refresh(), (error: unknown) => error === failure);
  const waiting = setup({ marks: () => hanging.promise });
  const refresh = waiting.client.refresh();
  await new Promise(setImmediate);
  for (const { client } of [failed, waiting]) {
    const view = observed(client.view());
    assert.equal(view.marksReceivedAtMs, null);
    assert.deepEqual([only(view).markPrice, only(view).distance], [gap("not-read"), gap("not-read")]);
    assert.deepEqual([only(view).size, only(view).liquidationPrice], [{ units: 5n, decimals: 1 }, amount(500n, 1)]);
  }
  hanging.resolve(marksOf({ ETH: "100.0" }));
  assert.equal(only(await refresh).distance.state, "observed");
});

test("a mark at or past the liquidation price leaves no distance", async () => {
  // Signed size, liquidation price, mark, then the distance in units and in basis points. Null: reached.
  const cases = [
    ["1", "50.0", "50.000001", 1n, 0n], ["1", "50.0", "50.00", null, null], ["1", "50.0", "49.9", null, null],
    ["-1", "50.0", "49.999999", 1n, 0n], ["-1", "50.0", "50", null, null], ["-1", "50.0", "50.1", null, null],
    // The liquidation price of a short can be more than twice the mark.
    ["-1", "50.0", "10.0", 400n, 40_000n], ["1", "0.01", "100", 9999n, 9_999n],
  ] as const;
  for (const [szi, liquidationPx, mark, units, basisPoints] of cases) {
    const { client } = setup({ account: account([position("ETH", szi, { liquidationPx })]), marks: marksOf({ ETH: mark }) });
    const { distance } = only(await client.refresh());
    if (units === null) assert.deepEqual(distance, { state: "reached" }, mark);
    else {
      assert.equal(distance.state, "observed", mark);
      assert.deepEqual(distance.state === "observed" && [distance.amount.units, distance.basisPointsOfMark], [units, basisPoints]);
    }
  }
});

test("distances and texts are exact where floats are not", async () => {
  // Independent oracle: the same decimals as fractions with the denominator 10^18.
  const SCALE = 10n ** 18n;
  const fraction = (text: string): bigint => {
    const [whole = "", part = ""] = text.split(".");
    return BigInt(whole) * SCALE + BigInt(part.padEnd(18, "0"));
  };
  let seed = 7;
  const random = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
  const digits = (count: number): string => Array.from({ length: count }, () => String(random(10))).join("");
  const text = (): string => {
    const whole = random(3) === 0 ? "0" : String(1 + random(9)) + digits(random(17)), places = random(12);
    return places === 0 ? whole : whole + "." + digits(places);
  };
  let reached = 0;
  for (let i = 0; i < 300; i += 1) {
    const [size, liquidationPx, mark, marginUsed] = [text(), text(), text(), (random(2) === 0 ? "-" : "") + text()] as const;
    if ([size, liquidationPx, mark, marginUsed].some((value) => !/[1-9]/.test(value))) continue;
    const short = random(2) === 0, name = [short, size, liquidationPx, mark, marginUsed].join(" ");
    const { client } = setup({
      account: account([position("ETH", (short ? "-" : "") + size, { liquidationPx, marginUsed })]), marks: marksOf({ ETH: mark }),
    });
    const shown = only(await client.refresh());
    const texts = [shown.margin, shown.liquidationPrice, shown.markPrice]
      .map((read) => read.state === "observed" ? formatHyperliquidAmount(read.amount) : read.reason);
    assert.deepEqual([formatHyperliquidAmount(shown.size), shown.side, ...texts],
      [size, short ? "short" : "long", marginUsed, liquidationPx, mark], name);
    const room = (fraction(mark) - fraction(liquidationPx)) * (short ? -1n : 1n);
    if (room <= 0n) {
      reached += 1;
      assert.deepEqual(shown.distance, { state: "reached" }, name);
      continue;
    }
    assert.ok(shown.distance.state === "observed", name);
    assert.equal(fraction(formatHyperliquidAmount(shown.distance.amount)), room, name);
    // It is rounded down. The share fits, and one basis point more would not.
    const share = shown.distance.basisPointsOfMark;
    assert.ok(share * fraction(mark) <= room * 10_000n && (share + 1n) * fraction(mark) > room * 10_000n, name);
  }
  assert.ok(reached > 50 && reached < 250, String(reached));
});

test("amounts are written with every decimal and their sign", async () => {
  for (const [units, decimals, text] of [
    [0n, 0, "0"], [0n, 1, "0.0"], [5n, 0, "5"], [-5n, 3, "-0.005"], [-12_340n, 2, "-123.40"], [100n, 2, "1.00"],
  ] as const) assert.equal(formatHyperliquidAmount({ units, decimals }), text);
  // The collateral of an isolated position can fall below zero.
  for (const [marginUsed, units] of [["-0.50", -50n], ["-0.00", 0n], ["-12.05", -1205n]] as const) {
    const { client } = setup({ account: account([position("ETH", "1", { marginUsed })]) });
    assert.deepEqual(only(await client.refresh()).margin, amount(units, 2), marginUsed);
  }
});

test("a size of zero is a closed position", async () => {
  const { client } = setup({ account: account([position("BTC", "0.0"), position("ETH", "0.5"), position("ETH", "-0")]) });
  assert.equal(only(await client.refresh()).coin, "ETH");
});

test("a malformed answer is refused as a whole and changes nothing", async () => {
  const good = position("ETH", "0.5"), text = "<script>venue</script>";
  const bad = (more: object) => account([good, position("BTC", "1", more)]);
  const shapes: readonly unknown[] = [
    null, 7, text, [], [account([good])], {}, account(undefined), account(null), account({ 0: good }), account([null]),
    account([good, {}]), account([[good]]), account([{ position: null }]), account([good.position]),
    ...[undefined, null, "1", 0, -1, NOW + 0.5].map((time) => account([good], { time })),
    ...[undefined, null, "", 7, "xyz:ETH", "@107", "#10", "PURR/USDC", "E TH", text].map((coin) => account([good, position(coin, "1")])),
    account([good, position("ETH", "-1")]), account([good, position("BTC", "1"), good]), bad({ leverage: "cross" }), bad({ leverage: ["cross"] }), bad({ liquidationPx: "-1.0" }),
    account([good], { marginSummary: "4.9" }), account([good], { marginSummary: [] }),
  ];
  const numbers = [0, 50, true, {}, [], "", " ", "1e5", "+1.0", " 1.0", "1.0\n", "1.", ".5", "--1", "-", "01.0", "1,000.0", "0x10",
    "NaN", "Infinity", "\u0661.0", text, "1".repeat(41)];
  const { client, venue } = setup();
  const before = await client.refresh();
  const check = async (code: HyperliquidResponseError["code"], body: unknown): Promise<void> => {
    venue.account = body;
    await assert.rejects(client.refresh(), (error: unknown) => {
      assert.ok(refused(code)(error));
      assert.equal(String(error).includes("script"), false);
      return true;
    }, JSON.stringify(body));
    assert.deepEqual(client.view(), before);
  };
  for (const body of shapes) await check("invalid-response", body);
  for (const number of [...numbers, undefined, null]) await check("invalid-decimal", bad({ szi: number }));
  for (const number of numbers) {
    for (const body of [bad({ liquidationPx: number }), bad({ marginUsed: number }), account([good], { crossMaintenanceMarginUsed: number }),
      account([good], { marginSummary: { totalMarginUsed: number } })]) await check("invalid-decimal", body);
  }
  // The same holds for the marks, also for one that no position needs.
  venue.account = account([good]);
  for (const marks of [null, marksOf({ ETH: "100.0", BTC: "1e5" }), marksOf({ ETH: "100.0", BTC: "1".repeat(41) })]) {
    venue.marks = marks;
    await assert.rejects(client.refresh(), HyperliquidResponseError);
    assert.deepEqual(client.view(), before);
  }
});

test("options that are not a read-only testnet view are refused", () => {
  const { client } = setup({}, { user: "0x" + "00".repeat(20) });
  assert.equal(client.view().user, "0x" + "00".repeat(20));
  for (const network of ["mainnet", "Testnet", "", undefined, null]) {
    assert.throws(() => setup({}, { network: network as "testnet" }), TypeError, String(network));
  }
  for (const user of ["", "0x", USER.slice(2), USER.slice(0, -1), USER + "0", USER + "\n", "0x" + "g".repeat(40), undefined, null, [USER]]) {
    assert.throws(() => setup({}, { user: user as string }), TypeError, String(user));
  }
  for (const maxAgeMs of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(() => setup({}, { maxAgeMs }), TypeError);
  assert.throws(() => setup({}, { read: null as never }), TypeError);
  assert.throws(() => setup({}, { nowMs: NOW as never }), TypeError);
});

test("the abort signal reaches both reads", async () => {
  const { signal } = new AbortController(), signals: (AbortSignal | undefined)[] = [];
  const failure = new Error("synthetic abort");
  const { client } = setup({}, { read: async (_request, given) => { signals.push(given); throw failure; } });
  await assert.rejects(client.refresh(signal), (error: unknown) => error === failure);
  assert.deepEqual(signals.map((given) => given === signal), [true, true]);
});
