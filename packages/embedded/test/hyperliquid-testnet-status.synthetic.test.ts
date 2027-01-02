import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  readHyperliquidTestnetFills, readHyperliquidTestnetOrderStatus,
  type HyperliquidFillLookup, type HyperliquidOrderLookup, type HyperliquidTestnetSource,
} from "../src/hyperliquid-testnet-status.js";
import * as entry from "../src/index.js";

const endpoint = "https://api.hyperliquid-testnet.xyz/info";
const user = "0x" + "ab".repeat(20);
const lookup = { user, coin: "ETH", orderId: 42 };
const identity = { network: "testnet", coin: "ETH", orderId: 42n };

const placedMs = 1_700_000_000_000;

// Synthetic orderStatus reply. Keep the oid token verbatim, even for malformed numbers.
function order(
  status: unknown, oid = "42", coin = "ETH", inner: object = {}, outer: object = {},
): string {
  return JSON.stringify({
    status: "order",
    order: {
      order: { coin, oid: "OID", sz: "0.0", origSz: "1.25", children: [], cloid: null, ...inner },
      status, statusTimestamp: placedMs, ...outer,
    },
  }).replace('"OID"', oid);
}

// What order() says, unless a test changes its sizes.
function known(status: string, more: object = {}) {
  return {
    ...identity, status, clientOrderId: null, execution: "unknown",
    originalSize: "1.25", remainingSize: "0.0", executedSize: null, statusAtMs: placedMs, ...more,
  };
}
const full = { execution: "full", executedSize: "1.25" };

function reply(body: string) {
  return { url: endpoint, redirected: false, status: 200, text: async () => body };
}

function source(body: string): HyperliquidTestnetSource {
  return { network: "testnet", fetch: async () => reply(body) };
}

const read = (body: string) => readHyperliquidTestnetOrderStatus(source(body), lookup);

test("sends one credential-free testnet orderStatus query with user and ID", async () => {
  const calls: unknown[] = [];
  const signal = new AbortController().signal;
  const result = await readHyperliquidTestnetOrderStatus({
    network: "testnet",
    async fetch(url, init) {
      calls.push({ url, ...init, body: JSON.parse(String(init.body)) });
      return reply(order("open").replace('"0.0"', '"0.25"'));
    },
  }, lookup, signal);
  assert.deepEqual(calls, [{
    url: endpoint, method: "POST", headers: { "Content-Type": "application/json" },
    body: { type: "orderStatus", user, oid: 42 },
    redirect: "error", credentials: "omit", cache: "no-store", signal,
  }]);
  assert.deepEqual(result, known("open", { execution: "partial", remainingSize: "0.25" }));
});

test("only explicit venue states map to filled, cancelled or rejected", async () => {
  assert.deepEqual(await read(order("filled")), known("filled", full));
  for (const status of [
    "canceled", "marginCanceled", "vaultWithdrawalCanceled", "openInterestCapCanceled",
    "selfTradeCanceled", "reduceOnlyCanceled", "siblingFilledCanceled", "delistedCanceled",
    "liquidatedCanceled", "scheduledCancel",
  ]) {
    assert.deepEqual(await read(order(status)), known("cancelled"), status);
  }
  for (const status of [
    "rejected", "tickRejected", "minTradeNtlRejected", "perpMarginRejected", "reduceOnlyRejected",
    "badAloPxRejected", "iocCancelRejected", "badTriggerPxRejected", "marketOrderNoLiquidityRejected",
    "positionIncreaseAtOpenInterestCapRejected", "positionFlipAtOpenInterestCapRejected",
    "tooAggressiveAtOpenInterestCapRejected", "openInterestIncreaseRejected", "oracleRejected",
    "perpMaxPositionRejected",
  ]) {
    assert.deepEqual(await read(order(status)), known("rejected"), status);
  }
});

test("unknownOid overrides any nested fill", async () => {
  const unknown = { ...identity, status: "unknown", reason: "unknown-oid" };
  assert.deepEqual(await read('{"status":"unknownOid"}'), unknown);
  assert.deepEqual(await read(order("filled").replace('"order"', '"unknownOid"')), unknown);
});

test("zero remaining size and unfamiliar statuses never establish a fill", async () => {
  for (const status of [
    "triggered", "unknown", "partiallyFilled", "FILLED", "filled ", "futureCanceled",
    "futureRejected", "constructor", "__proto__", null, ["filled"], true, undefined,
  ]) {
    assert.deepEqual(await read(order(status)), {
      ...identity, status: "unknown", reason: "unknown-status",
    });
  }
});

test("binds every state to the nested ID and perpetual coin", async () => {
  for (const status of ["open", "filled", "canceled", "rejected"]) {
    const wrongId = order(status, "43").replace('{"status"', '{"oid":42,"status"');
    for (const body of [wrongId, order(status, "42", "BTC"), order(status, "42", "@42")]) {
      assert.deepEqual(await read(body), { ...identity, status: "unknown", reason: "order-mismatch" });
    }
  }
});

test("keeps the original order ID and dex prefix across the await", async () => {
  const coin = "xyz:XYZ100";
  const query = { ...lookup, coin };
  const pending = readHyperliquidTestnetOrderStatus(source(order("filled", "43", coin)), query);
  query.orderId = 43;
  assert.deepEqual(await pending, { ...identity, coin, status: "unknown", reason: "order-mismatch" });
  const result = await readHyperliquidTestnetOrderStatus(source(order("open", "43", coin)), query);
  assert.deepEqual(result, known("open", { coin, orderId: 43n }));
});

test("keeps all uint64 digits on both sides of the lookup", async () => {
  for (const orderId of [9_007_199_254_740_993n, 18_446_744_073_709_551_615n]) {
    const query = { ...lookup, orderId };
    let request: unknown;
    const result = await readHyperliquidTestnetOrderStatus({
      network: "testnet",
      async fetch(_url, init) {
        request = init.body;
        return reply(order("filled", String(orderId)));
      },
    }, query);
    assert.equal(request, `{"type":"orderStatus","user":"${user}","oid":${orderId}}`);
    assert.deepEqual(result, known("filled", { ...full, orderId }));
    const adjacent = source(order("filled", String(orderId - 1n)));
    assert.deepEqual(await readHyperliquidTestnetOrderStatus(adjacent, query), {
      ...identity, orderId, status: "unknown", reason: "order-mismatch",
    });
  }
});

test("rejects malformed or ambiguous evidence, including IDs that round to 42", async () => {
  const filled = order("filled");
  for (const body of [
    "", "null", "[]", "{", '{"status":"filled","oid":42}', '{"status":"order","order":{}}',
    filled.replace('"oid":42,', ""), filled.replace('"coin":"ETH",', ""),
    filled.replace('"oid":42', '"oid":43,"o\\u0069d":42'),
    filled.replace('"status":"filled"', '"status":"open","status":"filled"'),
    ...['"42"', "null", "42.000000000000001", "4.2e1", "-42", "18446744073709551616"].map(
      oid => order("filled", oid),
    ),
  ]) {
    assert.deepEqual(await read(body), { ...identity, status: "unknown", reason: "invalid-response" });
  }
  const quoted = filled.replace('"children":[]', '"children":[{"note":"a:b","oid":43}]');
  assert.deepEqual(await read(quoted), known("filled", full));
});

test("refuses mainnet and invalid lookups before calling the transport", async () => {
  let calls = 0;
  const transport: HyperliquidTestnetSource = {
    network: "testnet",
    async fetch() { calls++; return reply(order("filled")); },
  };
  for (const network of ["mainnet", "TESTNET", undefined]) {
    const foreign = { ...transport, network } as HyperliquidTestnetSource;
    await assert.rejects(readHyperliquidTestnetOrderStatus(foreign, lookup), /testnet/);
  }
  for (const orderId of [0, -1, 1.5, NaN, 2 ** 53, 1n << 64n, "42" as unknown as number]) {
    await assert.rejects(readHyperliquidTestnetOrderStatus(transport, { ...lookup, orderId }), TypeError);
  }
  for (const bad of [{ user: "0x" }, { user: user + " " }, { coin: "ETH/USDC" }, { coin: "@1" }]) {
    await assert.rejects(readHyperliquidTestnetOrderStatus(transport, { ...lookup, ...bad }), TypeError);
  }
  assert.equal(calls, 0);
});

test("refuses foreign or redirected responses before reading a fill", async () => {
  let reads = 0;
  for (const change of [
    { url: "https://api.hyperliquid.xyz/info" }, { url: endpoint + "?source=mainnet" },
    { url: "" }, { redirected: true },
  ]) {
    const response = { ...reply(""), ...change, async text() { reads++; return order("filled"); } };
    const result = await readHyperliquidTestnetOrderStatus({
      network: "testnet", fetch: async () => response,
    }, lookup);
    assert.deepEqual(result, { ...identity, status: "unknown", reason: "wrong-source" });
  }
  assert.equal(reads, 0);
});

test("refuses a contradictory mainnet label even on the testnet URL", async () => {
  const foreign = order("filled").replace("{", '{"network":"mainnet",');
  assert.deepEqual(await read(foreign), { ...identity, status: "unknown", reason: "wrong-source" });
});

test("transport errors, failed body reads and HTTP errors stay unavailable", async () => {
  const fail = async (): Promise<never> => { throw new Error("synthetic transport failure"); };
  for (const fetch of [
    fail, async () => ({ ...reply(""), text: fail }),
    async () => ({ ...reply(order("filled")), status: 503 }),
  ]) {
    const result = await readHyperliquidTestnetOrderStatus({ network: "testnet", fetch }, lookup);
    assert.deepEqual(result, { ...identity, status: "unknown", reason: "unavailable" });
  }
});

test("aborted reads cannot report a late fill", async () => {
  const abort = new AbortController();
  let calls = 0;
  const transport: HyperliquidTestnetSource = {
    network: "testnet",
    async fetch() {
      calls++;
      abort.abort();
      return reply(order("filled"));
    },
  };
  const unavailable = { ...identity, status: "unknown", reason: "unavailable" };
  assert.deepEqual(await readHyperliquidTestnetOrderStatus(transport, lookup, abort.signal), unavailable);
  assert.deepEqual(await readHyperliquidTestnetOrderStatus(transport, lookup, abort.signal), unavailable);
  assert.equal(calls, 1);
});

const readSizes = (status: string, sz: unknown, origSz: unknown = "1.25", more: object = {}) =>
  read(order(status, "42", "ETH", { sz, origSz, ...more }));

test("says how much of an order was executed", async () => {
  for (const [status, sz, shown, execution, executedSize] of [
    ["canceled", "0.5", "cancelled", "partial", "0.75"],
    ["canceled", "1.25", "cancelled", "none", "0"],
    ["open", "0.25", "open", "partial", null],
    ["filled", "0.0", "filled", "full", "1.25"],
    ["rejected", "1.25", "rejected", "none", "0"],
  ] as const) {
    const expected = known(shown, { execution, executedSize, remainingSize: sz });
    assert.deepEqual(await readSizes(status, sz), expected, status + sz);
  }
});

test("a fill with any remainder is a contradiction", async () => {
  for (const [sz, origSz] of [
    ["0.5", "1.25"], ["1.25", "1.25"], ["2", "1.25"], ["0.000000000000000000000000000001", "1.25"],
    ["0.5", undefined], ["0.5", "1e2"],
  ]) {
    assert.deepEqual(await readSizes("filled", sz, origSz), {
      ...identity, status: "unknown", reason: "contradictory-fill",
    }, sz + " of " + origSz);
  }
});

test("unreadable or impossible sizes never say what was executed", async () => {
  const unreadable = [
    undefined, null, "", "-1", "-0.5", "+0.5", "1e2", "1E2", " 0.5", "0.5\n", ".5", "0.", "00.5", "0,5", "0x1",
    "NaN", "Infinity", "1" + "0".repeat(30), "0." + "0".repeat(30) + "1", 0.5, ["0.5"], { value: "0.5" }, true,
  ];
  for (const sz of unreadable) {
    for (const [status, shown] of [["canceled", "cancelled"], ["open", "open"], ["filled", "filled"]] as const) {
      assert.deepEqual(await readSizes(status, sz), known(shown, { remainingSize: null }), status + String(sz));
    }
    assert.deepEqual(await readSizes("canceled", "0.5", sz === undefined ? null : sz),
      known("cancelled", { originalSize: null, remainingSize: "0.5" }), "original " + String(sz));
  }
  assert.deepEqual(await readSizes("canceled", "2"), known("cancelled", { remainingSize: "2" }));
  for (const status of ["canceled", "filled", "open"]) {
    const empty = await readSizes(status, "0.0", "0.0");
    assert.equal("execution" in empty && empty.execution, "unknown", status);
  }
});

test("compares and subtracts sizes exactly", async () => {
  for (const [origSz, sz, execution, executedSize] of [
    ["0.3", "0.1", "partial", "0.2"],
    ["1.250", "1.25", "none", "0"],
    ["9007199254740993.000000001", "9007199254740992.999999999", "partial", "0.000000002"],
    ["0.300000000000000001", "0.3", "partial", "0.000000000000000001"],
    ["100", "0.0", "unknown", null],
  ] as const) {
    assert.deepEqual(await readSizes("canceled", sz, origSz),
      known("cancelled", { originalSize: origSz, remainingSize: sz, execution, executedSize }), origSz);
  }
});

test("an unchanged open size never means that nothing was executed", async () => {
  assert.deepEqual(await readSizes("open", "1.25"), known("open", { remainingSize: "1.25" }));
});

test("a size that contradicts the status stays unknown", async () => {
  assert.deepEqual(await readSizes("open", "0.0"), known("open"));
  assert.deepEqual(await readSizes("canceled", "0.0"), known("cancelled"));
  assert.deepEqual(await readSizes("rejected", "0.5"), known("rejected", { remainingSize: "0.5" }));
});

test("a smaller reduce-only order does not prove an execution", async () => {
  for (const reduceOnly of [true, null, "false", 0]) {
    assert.deepEqual(await readSizes("filled", "0.0", "1.25", { reduceOnly }), known("filled"));
    for (const [status, shown] of [["canceled", "cancelled"], ["open", "open"]] as const) {
      assert.deepEqual(await readSizes(status, "0.5", "1.25", { reduceOnly }), known(shown, { remainingSize: "0.5" }));
    }
    assert.deepEqual(await readSizes("canceled", "1.25", "1.25", { reduceOnly }),
      known("cancelled", { execution: "none", executedSize: "0", remainingSize: "1.25" }));
  }
  assert.deepEqual(await readSizes("filled", "0.0", "1.25", { reduceOnly: false }), known("filled", full));
});

test("an unreadable status time is null and leaves the rest alone", async () => {
  for (const statusTimestamp of [undefined, null, 0, -1, 1.5, 2 ** 53, String(placedMs)]) {
    assert.deepEqual(await read(order("filled", "42", "ETH", {}, { statusTimestamp })),
      known("filled", { ...full, statusAtMs: null }), String(statusTimestamp));
  }
});

const clientOrderId = "0x" + "0123456789abcdef".repeat(2);
const byClient = { user, coin: "ETH", clientOrderId };
const clientIdentity = { network: "testnet", coin: "ETH", clientOrderId };
const readClient = (body: string) => readHyperliquidTestnetOrderStatus(source(body), byClient);

test("both IDs find the same order, only for its own account", async () => {
  const stranger = "0x" + "cd".repeat(20);
  const queries: string[] = [];
  const venue: HyperliquidTestnetSource = {
    network: "testnet",
    async fetch(_url, init) {
      queries.push(String(init.body));
      const query = JSON.parse(String(init.body)) as { user: string; oid: unknown };
      const mine = query.user === user && (query.oid === 42 || query.oid === clientOrderId);
      const found = order("canceled", "42", "ETH", { sz: "0.5", cloid: clientOrderId });
      return reply(mine ? found : '{"status":"unknownOid"}');
    },
  };
  const expected = known("cancelled", {
    clientOrderId, execution: "partial", remainingSize: "0.5", executedSize: "0.75",
  });
  assert.deepEqual(await readHyperliquidTestnetOrderStatus(venue, lookup), expected);
  assert.deepEqual(await readHyperliquidTestnetOrderStatus(venue, byClient), expected);
  const shouted = { ...byClient, clientOrderId: "0x" + clientOrderId.slice(2).toUpperCase() };
  assert.deepEqual(await readHyperliquidTestnetOrderStatus(venue, shouted), expected);
  const quoted = `{"type":"orderStatus","user":"${user}","oid":"${clientOrderId}"}`;
  assert.deepEqual(queries.slice(1), [quoted, quoted]);

  const missing = { status: "unknown", reason: "unknown-oid" };
  const byOid = await readHyperliquidTestnetOrderStatus(venue, { ...lookup, user: stranger });
  assert.deepEqual(byOid, { ...identity, ...missing });
  const byCloid = await readHyperliquidTestnetOrderStatus(venue, { ...byClient, user: stranger });
  assert.deepEqual(byCloid, { ...clientIdentity, ...missing });
});

test("a client lookup accepts only the order with that client ID", async () => {
  const unknown = (reason: string) => ({ ...clientIdentity, status: "unknown", reason });
  const other = clientOrderId.replace("0x0", "0x1");
  for (const cloid of [other, null, undefined]) {
    assert.deepEqual(await readClient(order("filled", "42", "ETH", { cloid })), unknown("order-mismatch"));
  }
  assert.deepEqual(await readClient(order("filled", "42", "BTC", { cloid: clientOrderId })), unknown("order-mismatch"));
  for (const cloid of [clientOrderId + "0", clientOrderId.slice(2), "", 42, [clientOrderId]]) {
    const body = order("filled", "42", "ETH", { cloid });
    assert.deepEqual(await readClient(body), unknown("invalid-response"));
    assert.deepEqual(await read(body), { ...identity, status: "unknown", reason: "invalid-response" });
  }
  const mine = order("filled", "42", "ETH", { cloid: clientOrderId });
  assert.deepEqual(await readClient(mine.replace("{", '{"network":"mainnet",')), unknown("wrong-source"));
  const redirected = { network: "testnet", fetch: async () => ({ ...reply(mine), redirected: true }) } as const;
  assert.deepEqual(await readHyperliquidTestnetOrderStatus(redirected, byClient), unknown("wrong-source"));
  assert.deepEqual(await readClient(mine), known("filled", { ...full, clientOrderId }));
});

test("refuses an unclear ID before calling the transport", async () => {
  let calls = 0;
  const counting: HyperliquidTestnetSource = {
    network: "testnet", async fetch() { calls++; return reply(order("filled")); },
  };
  for (const ids of [
    {}, { orderId: 42, clientOrderId }, { orderId: null, clientOrderId }, { orderId: clientOrderId },
    { clientOrderId: null }, { clientOrderId: 42n }, { clientOrderId: "42" }, { clientOrderId: clientOrderId + "\n" },
    { clientOrderId: clientOrderId.slice(0, -1) }, { clientOrderId: clientOrderId.replace("f", "g") },
  ]) {
    const unclear = { user, coin: "ETH", ...ids } as unknown as HyperliquidOrderLookup;
    await assert.rejects(readHyperliquidTestnetOrderStatus(counting, unclear), TypeError);
  }
  const foreign = { ...counting, network: "mainnet" } as unknown as HyperliquidTestnetSource;
  await assert.rejects(readHyperliquidTestnetOrderStatus(foreign, byClient), /testnet/);
  assert.equal(calls, 0);
});

test("the package entry exports the status and fill readers", () => {
  assert.equal(entry.readHyperliquidTestnetOrderStatus, readHyperliquidTestnetOrderStatus);
  assert.equal(entry.readHyperliquidTestnetFills, readHyperliquidTestnetFills);
});

const start = placedMs, now = start + 1_000_000;
type VenueFill = Record<string, unknown> & { time: number };
const fill = (at: number, oid = 42, more: object = {}): VenueFill => ({
  coin: "ETH", px: "2000.5", sz: "0.25", side: "B", time: start + at, oid, tid: 1_000 + at, ...more,
});

// Answers like the venue: oldest first, 2,000 per page, from the newest `kept` fills.
function fillVenue(all: readonly VenueFill[], kept = Infinity) {
  const queries: Record<string, unknown>[] = [];
  const venue: HyperliquidTestnetSource = {
    network: "testnet",
    async fetch(_url, init) {
      const query = JSON.parse(String(init.body)) as { startTime: number; endTime?: number };
      queries.push({ ...query });
      const { startTime, endTime = Infinity } = query;
      return reply(JSON.stringify(all.slice(-kept)
        .filter(({ time }) => time >= startTime && time <= endTime).slice(0, 2_000)));
    },
  };
  return { venue, queries };
}

const fillLookup = { user, startMs: start, endMs: start + 500_000, knownOrders: [] };
const readFills = (
  venue: HyperliquidTestnetSource, change: Partial<HyperliquidFillLookup> = {}, signal?: AbortSignal,
) => readHyperliquidTestnetFills(venue, { ...fillLookup, ...change }, signal, () => now);

async function readPage(venue: HyperliquidTestnetSource, change: Partial<HyperliquidFillLookup> = {}) {
  const read = await readFills(venue, change);
  assert.ok(read.status !== "unknown");
  return read;
}

test("a fill read counts unmatched fills and names its interval", async () => {
  const { venue, queries } = fillVenue([
    fill(0, 41), fill(5, 42, { side: "A" }), fill(5, 43, { cloid: clientOrderId, tid: 2_000 }),
    fill(500_000, 44, { coin: "@107", cloid: null }), fill(500_001, 45),
  ]);
  const shouted = "0x" + clientOrderId.slice(2).toUpperCase();
  const read = await readFills(venue, { knownOrders: [42n, 99, shouted] });
  const common = { coin: "ETH", clientOrderId: null, side: "buy", price: "2000.5", size: "0.25", known: false };
  assert.deepEqual(read, {
    network: "testnet", user, startMs: start, endMs: start + 500_000, status: "complete",
    covered: { fromMs: start, toMs: start + 500_000 }, unmatchedFills: 2,
    fills: [
      { ...common, orderId: 41n, tradeId: 1_000n, timeMs: start },
      { ...common, orderId: 42n, tradeId: 1_005n, timeMs: start + 5, side: "sell", known: true },
      { ...common, orderId: 43n, tradeId: 2_000n, timeMs: start + 5, clientOrderId, known: true },
      { ...common, orderId: 44n, tradeId: 501_000n, timeMs: start + 500_000, coin: "@107" },
    ],
  });
  assert.deepEqual(queries, [{ type: "userFillsByTime", user, startTime: start }]);
});

test("a full page is never reported as complete", async () => {
  const fills = Array.from({ length: 2_001 }, (_, at) => fill(at * 10));
  for (const count of [2_000, 2_001]) {
    const read = await readPage(fillVenue(fills.slice(0, count)).venue);
    assert.equal(read.status, "incomplete");
    assert.deepEqual(read.covered, { fromMs: start + 1, toMs: start + 19_989 });
    assert.equal(read.fills.length, 2_000);
    assert.equal(read.unmatchedFills, 2_000);
  }
  const short = await readPage(fillVenue(fills.slice(0, 1_999)).venue);
  assert.equal(short.status, "complete");
  // The page is full, but cut after the requested end.
  const early = await readPage(fillVenue(fills).venue, { endMs: start + 100 });
  assert.deepEqual([early.status, early.covered, early.fills.length],
    ["incomplete", { fromMs: start + 1, toMs: start + 100 }, 11]);
});

test("a full page of one moment covers nothing", async () => {
  const crowd = Array.from({ length: 2_500 }, (_, at) => fill(7, at + 1));
  const read = await readPage(fillVenue(crowd).venue);
  assert.deepEqual([read.status, read.covered, read.fills.length], ["incomplete", null, 2_000]);
});

test("fills that the venue dropped are not reported as absent", async () => {
  const fills = Array.from({ length: 6_000 }, (_, at) => fill(at * 10));
  const { venue } = fillVenue(fills, 3_000);
  const read = await readPage(venue, { endMs: start + 20_000 });
  assert.deepEqual([read.status, read.covered, read.fills.length], ["incomplete", null, 0]);
  const half = await readPage(venue, { endMs: start + 40_000 });
  assert.deepEqual([half.status, half.covered], ["incomplete", { fromMs: start + 30_001, toMs: start + 40_000 }]);
});

test("reads in a row join without gaps or false claims", async () => {
  // Uneven gaps, and up to nine fills in one moment.
  const fills = Array.from({ length: 7_000 }, (_, at) => fill(Math.floor(at / (1 + at % 9)) * 3, 42, { tid: at + 1 }))
    .sort((a, b) => a.time - b.time);
  const { venue } = fillVenue(fills);
  let startMs = start, coveredTo = start, pages = 0;
  for (;;) {
    const read = await readPage(venue, { startMs });
    assert.ok(read.covered);
    const { fromMs, toMs } = read.covered;
    const inside = (ms: number) => ms >= fromMs && ms <= toMs;
    assert.deepEqual(read.fills.filter(({ timeMs }) => inside(timeMs)).map(({ tradeId }) => Number(tradeId)),
      fills.filter(({ time }) => inside(time)).map(({ tid }) => tid));
    assert.ok(fromMs <= coveredTo + 1, "gap before " + fromMs);
    coveredTo = toMs;
    if (++pages > 20 || read.status === "complete") break;
    startMs = read.fills.filter(({ timeMs }) => inside(timeMs)).at(-1)!.timeMs;
  }
  assert.equal(coveredTo, start + 500_000);
  assert.ok(pages > 3 && pages < 10);
});

test("the newest ten seconds and the future stay uncovered", async () => {
  const { venue } = fillVenue([fill(5), fill(995_000)]);
  for (const endMs of [now - 9_999, now, now + 60_000]) {
    const read = await readPage(venue, { endMs });
    assert.deepEqual([read.status, read.covered], ["incomplete", { fromMs: start, toMs: now - 10_000 }]);
  }
  assert.equal((await readPage(venue, { endMs: now - 10_000 })).status, "complete");
  const ahead = await readPage(venue, { startMs: now, endMs: now + 1 });
  assert.deepEqual([ahead.status, ahead.covered], ["incomplete", null]);
  // A slow answer must not stretch the covered interval.
  let clock = now;
  const slow: HyperliquidTestnetSource = {
    network: "testnet", async fetch() { clock += 60_000; return reply("[]"); },
  };
  const late = await readHyperliquidTestnetFills(slow, { ...fillLookup, endMs: now }, undefined, () => clock);
  assert.deepEqual("covered" in late && late.covered, { fromMs: start, toMs: now - 10_000 });
});

test("a failed fill read shows no fills and no interval", async () => {
  const base = { network: "testnet", user, startMs: start, endMs: start + 500_000, status: "unknown" };
  const body = JSON.stringify([fill(1)]);
  const abort = new AbortController();
  for (const [reason, fetch] of [
    ["unavailable", async () => ({ ...reply(body), status: 429 })],
    ["unavailable", async (): Promise<never> => { throw new Error("synthetic transport failure"); }],
    ["wrong-source", async () => ({ ...reply(body), url: "https://api.hyperliquid.xyz/info" })],
    ["wrong-source", async () => ({ ...reply(body), redirected: true })],
    ["wrong-source", async () => reply('{"network":"mainnet"}')],
    ["invalid-response", async () => reply("[")],
    ["invalid-response", async () => reply("null")],
    ["invalid-response", async () => reply('{"status":"err"}')],
    ["unavailable", async () => { abort.abort(); return reply(body); }],
  ] as const) {
    assert.deepEqual(await readFills({ network: "testnet", fetch }, {}, abort.signal), { ...base, reason });
  }
});

test("one unreadable fill refuses the whole page", async () => {
  const text = JSON.stringify(fill(5));
  for (const bad of [
    "null", "[]", text.replace('"time":', '"when":'), text.replace('"oid":42', '"oid":"42"'),
    text.replace('"oid":42', '"oid":42.000000000000001'), text.replace('"oid":42', '"oid":18446744073709551616'),
    text.replace('"oid":42', '"oid":43,"oid":42'), text.replace('"tid":1005', '"tid":null'),
    text.replace('"oid":42', '"oid":0'), text.replace('"tid":1005', '"tid":0.0'), text.replace('"tid":1005', '"tid":-0'),
    text.replace('"ETH"', '""'), text.replace('"B"', '"buy"'), text.replace('"0.25"', '"-0.25"'),
    text.replace('"0.25"', "0.25"), text.replace('"2000.5"', '"2e3"'), text.replace("{", '{"cloid":"0x1",'),
    JSON.stringify(fill(-1)), text, JSON.stringify(fill(0)),
  ]) {
    const read = await readFills(source(`[${JSON.stringify(fill(1))},${text},${bad}]`));
    assert.equal("reason" in read && read.reason, "invalid-response", bad);
  }
  const tooOld = await readFills(source(`[${JSON.stringify(fill(-1))}]`));
  assert.equal("reason" in tooOld && tooOld.reason, "invalid-response");
  // An account that trades with itself has two fills with one trade ID.
  const selfTrade = await readPage(source(`[${text},${text.replace('"oid":42', '"oid":43').replace('"B"', '"A"')}]`));
  assert.equal(selfTrade.fills.length, 2);
});

test("a spot dust conversion counts as an unmatched fill", async () => {
  // The venue makes these rows itself. Each one has trade ID 0.
  const dust = (at: number, oid: number) => fill(at, oid, {
    coin: "PURR/USDC", px: "4.5347", sz: "0.9972", side: "A", tid: 0, dir: "Spot Dust Conversion",
  });
  const { venue } = fillVenue([fill(5), dust(10, 67_697_800_536), dust(10, 67_697_800_537)]);
  const read = await readPage(venue, { knownOrders: [42] });
  assert.deepEqual([read.status, read.covered, read.unmatchedFills],
    ["complete", { fromMs: start, toMs: start + 500_000 }, 2]);
  assert.deepEqual(read.fills.map(({ orderId, tradeId, known }) => [orderId, tradeId, known]),
    [[42n, 1_005n, true], [67_697_800_536n, 0n, false], [67_697_800_537n, 0n, false]]);
  const repeated = await readFills(fillVenue([dust(10, 43), dust(10, 43)]).venue);
  assert.equal("reason" in repeated && repeated.reason, "invalid-response");
});

test("fill IDs keep every uint64 digit", async () => {
  const text = JSON.stringify(fill(5))
    .replace('"oid":42', '"oid":9007199254740993').replace("1005", "18446744073709551615");
  for (const [id, unmatchedFills] of [[9_007_199_254_740_993n, 0], [9_007_199_254_740_992n, 1]] as const) {
    const read = await readPage(source(`[${text}]`), { knownOrders: [id] });
    assert.deepEqual([read.fills[0]!.orderId, read.fills[0]!.tradeId, read.unmatchedFills],
      [9_007_199_254_740_993n, 18_446_744_073_709_551_615n, unmatchedFills]);
  }
});

const big = 2n ** 53n;
/** A client ID that ends in these digits. */
const client = (digits: string) => "0x" + digits.padStart(32, "0");
interface Ids { readonly tid: bigint; readonly oid: bigint; readonly cloid?: string | null }
/** One fill of the venue. JSON.stringify refuses a bigint, so IDs go in as text. */
const fillText = ({ tid, oid, cloid = null }: Ids, more: object = {}) =>
  JSON.stringify(fill(0, 0, { cloid, ...more })).replace(/"oid":0,"tid":\d+/, `"oid":${oid},"tid":${tid}`);

/** The check before it used sets. It answers for each fill whether the order is known, or undefined for a repeated fill. */
function nestedCheck(page: readonly Ids[], known: readonly (bigint | string)[]): readonly boolean[] | undefined {
  const earlier: Ids[] = [], answer: boolean[] = [];
  for (const { tid, oid, cloid = null } of page) {
    if (earlier.some((other) => other.tid === tid && other.oid === oid)) return undefined;
    earlier.push({ tid, oid });
    answer.push(known.includes(oid) || (cloid !== null && known.includes(cloid)));
  }
  return answer;
}

test("only the same trade ID with the same order ID is a repeated fill", async () => {
  const readRows = (rows: readonly string[]) => readFills(source(`[${rows.join()}]`));
  const pages: readonly (readonly Ids[])[] = [
    [{ tid: 7n, oid: 42n }, { tid: 7n, oid: 43n }], // an account that trades with itself
    [{ tid: 7n, oid: 42n }, { tid: 8n, oid: 42n }], // two parts of one order
    [{ tid: 1n, oid: 12n }, { tid: 11n, oid: 2n }], // the same digits in a row
    [{ tid: 5n, oid: 9n }, { tid: 9n, oid: 5n }],
    [{ tid: big, oid: 42n }, { tid: big + 1n, oid: 42n }], // one number after rounding
    [{ tid: 7n, oid: big }, { tid: 7n, oid: big + 1n }],
    Array.from({ length: 1_999 }, (_, at) => ({ tid: BigInt(at), oid: 42n })),
  ];
  for (const page of pages) {
    const rows = page.map((ids) => fillText(ids)), read = await readRows(rows);
    assert.ok("fills" in read);
    assert.deepEqual(read.fills.map(({ tradeId, orderId }) => ({ tid: tradeId, oid: orderId })), page);
    for (const ids of [page[0]!, page.at(-1)!]) {
      // The same IDs refuse the page, whatever else the row says.
      const again = fillText(ids, { side: "A", px: "1", cloid: clientOrderId, time: start + 9 });
      const refused = await readRows([...rows, again]);
      assert.deepEqual(refused, {
        network: "testnet", user, startMs: start, endMs: start + 500_000, status: "unknown", reason: "invalid-response",
      });
    }
  }
});

test("a known order matches by its exact number or its client ID, never across", async () => {
  // As digits this client ID is 42, and as a hexadecimal number 66.
  const cloid = client("42");
  const page = [42n, 66n, big, big + 1n, big + 2n].map((oid) => ({ tid: 1n, oid }));
  const rows = [...page, { tid: 1n, oid: 1n, cloid }].map((ids) => fillText(ids));
  for (const [knownOrders, matches] of [
    [[cloid], [1n]], [[42, 66n], [42n, 66n]], [[big + 1n], [big + 1n]], [[big, big + 2n], [big, big + 2n]],
    [[big - 1n, big + 3n, client("1"), client("0")], []], [[1, cloid], [1n]], [[], []],
  ] as const) {
    const read = await readPage(source(`[${rows.join()}]`), { knownOrders });
    assert.deepEqual(read.fills.filter((one) => one.known).map(({ orderId }) => orderId), matches);
    assert.equal(read.unmatchedFills, rows.length - matches.length);
  }
});

test("4,000 random pages get the answer of the nested check", async () => {
  const ids = [1n, 2n, 11n, 12n, big, big + 1n, 2n ** 64n - 1n];
  const clients = [client("12"), client("c"), clientOrderId, "0x" + clientOrderId.slice(2).toUpperCase()];
  const row = fc.record({
    tid: fc.constantFrom(0n, ...ids), oid: fc.constantFrom(...ids), cloid: fc.constantFrom(null, null, null, ...clients),
  });
  const orders = fc.array(fc.constantFrom(12, ...ids, ...clients), { maxLength: 4 });
  const met = { repeated: 0, selfTrade: 0, knownByNumber: 0, knownByClient: 0, unmatched: 0 };
  await fc.assert(fc.asyncProperty(fc.array(row, { maxLength: 9 }), orders, async (page, knownOrders) => {
    const known = knownOrders.map((id) => typeof id === "string" ? id.toLowerCase() : BigInt(id));
    const plain = page.map(({ tid, oid, cloid }) => ({ tid, oid, cloid: cloid?.toLowerCase() ?? null }));
    const answer = nestedCheck(plain, known);
    const read = await readFills(source(`[${page.map((one) => fillText(one)).join()}]`), { knownOrders });
    const interval = { network: "testnet", user, startMs: start, endMs: start + 500_000 };
    if (!answer) {
      met.repeated++;
      assert.deepEqual(read, { ...interval, status: "unknown", reason: "invalid-response" });
      return;
    }
    if (new Set(page.map(({ tid }) => tid)).size < page.length) met.selfTrade++;
    if (plain.some(({ oid }) => known.includes(oid))) met.knownByNumber++;
    if (plain.some(({ oid }, at) => answer[at] && !known.includes(oid))) met.knownByClient++;
    if (answer.includes(false)) met.unmatched++;
    assert.deepEqual(read, {
      ...interval, status: "complete", covered: { fromMs: start, toMs: start + 500_000 },
      unmatchedFills: answer.filter((one) => !one).length,
      fills: plain.map(({ tid, oid, cloid }, at) => ({
        coin: "ETH", orderId: oid, clientOrderId: cloid, tradeId: tid, side: "buy", price: "2000.5", size: "0.25",
        timeMs: start, known: answer[at],
      })),
    });
  }), { numRuns: 4_000, seed: 20270102 });
  for (const [kind, pages] of Object.entries(met)) assert.ok(pages > 400, `${kind}: only ${pages} pages`);
});

test("budget: the p50 is under 20 ms for 2,000 fills and 2,000 known orders", async (t) => {
  // No fill has a known order, so the nested check compares each ID with the whole list.
  const page = Array.from({ length: 2_000 }, (_, at) => (
    { tid: BigInt(at), oid: BigInt(at + 1), cloid: client(at.toString(16)) }));
  const knownOrders = page.map(({ oid }) => oid + big);
  const venue = source(`[${page.map((ids) => fillText(ids)).join()}]`);
  const p50 = (times: readonly number[]) => [...times].sort((a, b) => a - b)[Math.ceil(times.length / 2) - 1]!;
  const since = (begin: bigint) => Number(process.hrtime.bigint() - begin) / 1e6;
  const round = async (runs: number) => {
    const reads: number[] = [], scans: number[] = [];
    for (let run = 0; run < runs; run++) {
      const reading = process.hrtime.bigint(), read = await readPage(venue, { knownOrders });
      reads.push(since(reading));
      assert.equal(read.unmatchedFills, 2_000);
      const scanning = process.hrtime.bigint(), answer = nestedCheck(page, knownOrders);
      scans.push(since(scanning));
      assert.equal(answer?.length, 2_000);
    }
    // Other processes slow down both. Then the limit is the time of the nested check alone.
    // A read that still contains that check takes longer.
    return { read: p50(reads), limit: Math.max(20, p50(scans)) };
  };
  await round(5); // warm-up
  let best = await round(11);
  for (let more = 0; more < 4 && best.read >= best.limit; more++) best = await round(11);
  t.diagnostic(`p50 ${best.read.toFixed(1)} ms, limit ${best.limit.toFixed(1)} ms`);
  assert.ok(best.read < best.limit, `p50 ${best.read.toFixed(1)} ms, limit ${best.limit.toFixed(1)} ms`);
});

test("refuses bad fill lookups before calling the transport", async () => {
  const { venue, queries } = fillVenue([]);
  for (const change of [
    { user: "0x" }, { startMs: -1 }, { startMs: 1.5 }, { startMs: NaN }, { endMs: start - 1 }, { endMs: Infinity },
    { endMs: undefined }, { knownOrders: undefined }, { knownOrders: clientOrderId }, { knownOrders: { length: 1 } },
    { knownOrders: [0] }, { knownOrders: ["42"] }, { knownOrders: [null] }, { knownOrders: Array(2) },
    { knownOrders: Array(2_001).fill(1) },
  ]) {
    await assert.rejects(readFills(venue, change as Partial<HyperliquidFillLookup>), TypeError);
  }
  await assert.rejects(readFills({ ...venue, network: "mainnet" } as unknown as HyperliquidTestnetSource), /testnet/);
  await assert.rejects(readHyperliquidTestnetFills(venue, fillLookup, undefined, () => NaN), TypeError);
  assert.equal(queries.length, 0);
  assert.equal((await readPage(venue, { knownOrders: Array(2_000).fill(1) })).status, "complete");
});
