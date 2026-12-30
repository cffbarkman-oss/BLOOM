import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readHyperliquidTestnetOrderStatus,
  type HyperliquidTestnetSource,
} from "../src/hyperliquid-testnet-status.js";

const endpoint = "https://api.hyperliquid-testnet.xyz/info";
const user = "0x" + "ab".repeat(20);
const lookup = { user, coin: "ETH", orderId: 42 };
const identity = { network: "testnet", coin: "ETH", orderId: 42n };

// Synthetic orderStatus reply. Keep the oid token verbatim, even for malformed numbers.
function order(status: unknown, oid = "42", coin = "ETH"): string {
  return JSON.stringify({
    status: "order",
    order: {
      order: { coin, oid: "OID", sz: "0.0", origSz: "1.25", children: [], cloid: null },
      status, statusTimestamp: 1_700_000_000_000,
    },
  }).replace('"OID"', oid);
}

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
  assert.deepEqual(result, { ...identity, status: "open" });
});

test("only explicit venue states map to filled, cancelled or rejected", async () => {
  assert.deepEqual(await read(order("filled")), { ...identity, status: "filled" });
  for (const status of [
    "canceled", "marginCanceled", "vaultWithdrawalCanceled", "openInterestCapCanceled",
    "selfTradeCanceled", "reduceOnlyCanceled", "siblingFilledCanceled", "delistedCanceled",
    "liquidatedCanceled", "scheduledCancel",
  ]) {
    assert.deepEqual(await read(order(status)), { ...identity, status: "cancelled" }, status);
  }
  for (const status of [
    "rejected", "tickRejected", "minTradeNtlRejected", "perpMarginRejected", "reduceOnlyRejected",
    "badAloPxRejected", "iocCancelRejected", "badTriggerPxRejected", "marketOrderNoLiquidityRejected",
    "positionIncreaseAtOpenInterestCapRejected", "positionFlipAtOpenInterestCapRejected",
    "tooAggressiveAtOpenInterestCapRejected", "openInterestIncreaseRejected", "oracleRejected",
    "perpMaxPositionRejected",
  ]) {
    assert.deepEqual(await read(order(status)), { ...identity, status: "rejected" }, status);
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
  assert.deepEqual(result, { ...identity, coin, orderId: 43n, status: "open" });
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
    assert.deepEqual(result, { ...identity, orderId, status: "filled" });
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
  assert.deepEqual(await read(quoted), { ...identity, status: "filled" });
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
