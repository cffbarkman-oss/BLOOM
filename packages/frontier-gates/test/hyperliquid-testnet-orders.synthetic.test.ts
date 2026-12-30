import assert from "node:assert/strict";
import { test } from "node:test";
import { ClusterNotAllowed, requireCluster } from "../src/cluster.js";
import {
  buildHyperliquidTestnetOrder, HyperliquidOrderRefused,
  type HyperliquidOrderRefusal, type HyperliquidTestnetOrderDraft,
} from "../src/hyperliquid-testnet-orders.js";

// Synthetic testnet market and order. No venue or account access.
const draft = Object.freeze({
  venue: "hyperliquid", network: "testnet", realFunds: false,
  asset: 0, sizeDecimals: 4, side: "buy", size: "0.5000", limitPrice: "3000.50",
  reduceOnly: false, timeInForce: "Gtc",
} as const satisfies HyperliquidTestnetOrderDraft);

// Exercise the runtime boundary as an untyped caller.
function refused(gate: unknown, order: unknown, reason: HyperliquidOrderRefusal): void {
  assert.throws(() => buildHyperliquidTestnetOrder(gate as boolean, order as HyperliquidTestnetOrderDraft),
    (error: unknown) => {
      assert.ok(error instanceof HyperliquidOrderRefused);
      assert.equal(error.reason, reason);
      assert.equal(error.message, reason);
      assert.equal(error.cause, undefined);
      return true;
    });
}

test("the open gate returns only an unsigned Hyperliquid testnet intent", () => {
  const input = { ...draft };
  const intent = buildHyperliquidTestnetOrder(true, input);
  assert.deepEqual(input, draft);
  Object.assign(input, { network: "mainnet", realFunds: true, size: "9" });
  assert.deepEqual(intent, {
    kind: "perp-limit", unsigned: true, venue: "hyperliquid", network: "testnet", realFunds: false,
    asset: 0, sizeDecimals: 4, side: "buy", size: "0.5", limitPrice: "3000.5",
    reduceOnly: false, timeInForce: "Gtc", barkFeeBps: 0n,
  });
  assert.ok(Object.isFrozen(intent));
  assert.equal(Reflect.set(intent, "network", "mainnet"), false);
  assert.equal(Reflect.set(intent, "barkFeeBps", 1n), false);
});

test("a closed or missing gate refuses every order before inspection", () => {
  const { network, ...missing } = draft;
  const sell = { ...draft, side: "sell", reduceOnly: true } as const;
  assert.equal(buildHyperliquidTestnetOrder(true, sell).network, network);
  for (const gate of [false, undefined, null, 0, 1, "true", "on", new Boolean(true), {}, [true]]) {
    for (const order of [draft, sell, missing, { ...draft, network: "mainnet" },
      { ...draft, realFunds: true }, { ...draft, testnetEnabled: true }, undefined]) {
      refused(gate, order, "gate-closed");
    }
  }
});

test("mainnet, other venues and ambiguous network names are refused", () => {
  for (const network of ["mainnet", "MAINNET", "hyperliquid-mainnet", "devnet", "localnet", "Testnet",
    "testnet ", "testnet\n", "testnet\0mainnet", "", undefined, null, true, ["testnet"], new String("testnet")]) {
    refused(true, { ...draft, network }, "network-not-allowed");
  }
  for (const venue of ["solana", "hyperliquid-mainnet", "Hyperliquid", undefined, null]) {
    refused(true, { ...draft, venue }, "network-not-allowed");
  }
});

test("the testnet intent grants no Solana cluster access", async () => {
  const { network } = buildHyperliquidTestnetOrder(true, draft);
  const syntheticPin = "1".repeat(32);
  const provider = { getGenesisHash: async () => syntheticPin };
  await assert.rejects(requireCluster(provider, network as Parameters<typeof requireCluster>[1], syntheticPin),
    ClusterNotAllowed);
});

test("real funds and ambiguous funding declarations fail closed", () => {
  for (const realFunds of [true, undefined, null, 0, 1, "false", new Boolean(false), []]) {
    refused(true, { ...draft, realFunds }, "funds-not-allowed");
  }
});

test("missing network or any other missing field fails closed", () => {
  for (const key of Object.keys(draft)) {
    const incomplete = { ...draft };
    Reflect.deleteProperty(incomplete, key);
    refused(true, incomplete, "invalid-order");
    refused(true, Object.setPrototypeOf(incomplete, draft), "invalid-order");
  }
  for (const value of [undefined, null, 1, "testnet", [], () => draft]) refused(true, value, "invalid-order");
});

test("no extra routing, fee, signing or funding field is accepted", () => {
  for (const extra of [
    { destination: "mainnet" }, { isMainnet: true }, { funds: "real" }, { barkFeeBps: 1n },
    { builder: { f: 1 } }, { signature: "synthetic" }, { testnetEnabled: true }, { [Symbol()]: true },
  ]) refused(true, { ...draft, ...extra }, "invalid-order");
  refused(true, Object.defineProperty({ ...draft }, "target", { value: "mainnet" }), "invalid-order");
  refused(true, Object.defineProperty({ ...draft }, "realFunds", { enumerable: false }), "invalid-order");
  const { network: _network, ...rest } = draft;
  refused(true, { ...rest, target: "testnet" }, "invalid-order");
});

test("getters and proxies cannot change a checked value or run code", () => {
  let reads = 0;
  const accessor = { ...draft, get network() { reads++; return reads === 1 ? "testnet" : "mainnet"; } };
  refused(true, accessor, "invalid-order");
  const proxy = Proxy.revocable(draft, {
    getPrototypeOf() { reads++; throw new Error("synthetic trap"); },
    ownKeys() { reads++; throw new Error("synthetic trap"); },
  });
  refused(false, proxy.proxy, "gate-closed");
  refused(true, proxy.proxy, "invalid-order");
  proxy.revoke();
  refused(true, proxy.proxy, "invalid-order");
  assert.equal(reads, 0);
});

test("a reduce-only sell preserves exact units beyond Number precision", () => {
  for (const timeInForce of ["Alo", "Ioc", "Gtc"] as const) {
    const sell = { ...draft, asset: 1, side: "sell", reduceOnly: true, timeInForce,
      size: "9007199254740993.0001", limitPrice: "123456" } as const;
    assert.deepEqual(buildHyperliquidTestnetOrder(true, sell),
      { ...sell, kind: "perp-limit", unsigned: true, barkFeeBps: 0n });
  }
});

test("every perpetual scale admits one lot and one tick without rounding", () => {
  const unit = (places: number) => places === 0 ? "1" : "0." + "0".repeat(places - 1) + "1";
  for (let sizeDecimals = 0; sizeDecimals <= 6; sizeDecimals++) {
    const size = unit(sizeDecimals), limitPrice = unit(6 - sizeDecimals);
    const order = { ...draft, sizeDecimals, size, limitPrice };
    const intent = buildHyperliquidTestnetOrder(true, order);
    assert.equal(intent.size, size);
    assert.equal(intent.limitPrice, limitPrice);
    refused(true, { ...order, size: unit(sizeDecimals + 1) }, "invalid-size");
    refused(true, { ...order, limitPrice: unit(7 - sizeDecimals) }, "invalid-price");
  }
  refused(true, { ...draft, limitPrice: "1234.56" }, "invalid-price");
});

test("nonpositive and malformed decimals never reach an intent", () => {
  for (const value of ["0", "0.000", "-1", "+1", "01", ".5", "1.", "1e2", "1\n", " 1", "1.2.3",
    "9".repeat(41), 1, 1n, NaN, Infinity, undefined, null, new String("1")]) {
    refused(true, { ...draft, size: value }, "invalid-size");
    refused(true, { ...draft, limitPrice: value }, "invalid-price");
  }
});

test("spot, builder markets and invalid order options are refused", () => {
  for (const asset of [-1, 0.1, 10_000, 110_000, "0", NaN, Infinity]) {
    refused(true, { ...draft, asset }, "invalid-order");
  }
  for (const sizeDecimals of [-1, 1.5, 7, "4", NaN, Infinity]) {
    refused(true, { ...draft, sizeDecimals }, "invalid-order");
  }
  for (const patch of [{ side: "BUY" }, { side: true }, { reduceOnly: "false" }, { reduceOnly: 0 },
    { timeInForce: "gtc" }, { timeInForce: null }]) {
    refused(true, { ...draft, ...patch }, "invalid-order");
  }
});
