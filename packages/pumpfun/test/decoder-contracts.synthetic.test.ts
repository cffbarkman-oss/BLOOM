import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PublicKey, concatBytes, fromHex } from "@bark/solana";
import { AccountDecodeError, decodeBondingCurve, decodeGlobalConfig } from "../src/accounts.js";
import { EventDecodeError, decodeCompleteEvent, decodeCreateEvent, decodePumpEvent, decodeTradeEvent } from "../src/events.js";
import { decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import { quoteBuy } from "../src/curve.js";
import type { LayoutRead, VenuePause } from "../src/layout.js";
import { DISCRIMINATORS } from "../src/programs.js";
import { TRADE_CAPTURE, LAUNCH_CAPTURE } from "./fixtures.js";
import { DRIFT_FIXTURES } from "./fixtures/decoder-drift.synthetic.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

// A complete, ordinary synthetic completion event, not a historical capture.
const completion = {
  synthetic: true,
  bytes: concatBytes(fromHex(DISCRIMINATORS.completeEvent),
    new Uint8Array(32).fill(1), new Uint8Array(32).fill(2), new Uint8Array(32).fill(3),
    new Uint8Array(8), new Uint8Array(32)),
} as const;
const address = new PublicKey(DRIFT_FIXTURES.address);

describe("synthetic pump.fun decoder contracts", () => {
  it("decodes complete recorded and synthetic layouts consistently across byte views", () => {
    assert.equal(DRIFT_FIXTURES.synthetic, true);
    assert.equal(completion.synthetic, true);
    const cases: { bytes: Uint8Array; decode: (data: Uint8Array) => unknown }[] = [
      { bytes: fromHex(TRADE_CAPTURE.bondingCurveHex), decode: bytes => decodeBondingCurve(address, bytes) },
      { bytes: fromHex(TRADE_CAPTURE.globalHex), decode: bytes => decodeGlobalConfig(address, bytes) },
      { bytes: Uint8Array.from(DRIFT_FIXTURES.newCurve), decode: bytes => decodeBondingCurve(address, bytes) },
      { bytes: Uint8Array.from(DRIFT_FIXTURES.newGlobal), decode: bytes => decodeGlobalConfig(address, bytes) },
      { bytes: fromHex(TRADE_CAPTURE.tradeEventHex), decode: decodeTradeEvent },
      { bytes: fromHex(LAUNCH_CAPTURE.buyEventHex), decode: decodeTradeEvent },
      { bytes: fromHex(LAUNCH_CAPTURE.createEventHex), decode: decodeCreateEvent },
      { bytes: completion.bytes, decode: decodeCompleteEvent },
    ];
    for (const { bytes, decode } of cases) {
      const padded = concatBytes(new Uint8Array(1), bytes, new Uint8Array(1));
      assert.deepEqual(decode(bytes), decode(padded.subarray(1, -1)));
    }
    assert.equal(decodePumpEvent(fromHex(TRADE_CAPTURE.tradeEventHex)).kind, "trade");
    assert.equal(decodePumpEvent(completion.bytes).kind, "complete");
    assert.equal(decodeCompleteEvent(completion.bytes).quoteMint, null);
  });

  it("reports typed refusals for empty and incomplete account records", () => {
    for (const decode of [
      (bytes: Uint8Array) => decodeBondingCurve(address, bytes),
      (bytes: Uint8Array) => decodeGlobalConfig(address, bytes),
    ]) {
      assert.throws(() => decode(new Uint8Array()), AccountDecodeError);
    }
    assert.throws(() => decodeBondingCurve(address, fromHex(TRADE_CAPTURE.bondingCurveHex).subarray(0, -1)), AccountDecodeError);
    assert.throws(() => decodeGlobalConfig(address, fromHex(TRADE_CAPTURE.globalHex).subarray(0, -1)), AccountDecodeError);
  });

  it("reports event decoder errors for ordinary incomplete event records", () => {
    const cases = [
      { decode: decodeTradeEvent, bytes: fromHex(TRADE_CAPTURE.tradeEventHex) },
      { decode: decodeCreateEvent, bytes: fromHex(LAUNCH_CAPTURE.createEventHex) },
      { decode: decodeCompleteEvent, bytes: completion.bytes },
    ];
    for (const { decode, bytes } of cases) {
      assert.throws(() => decode(new Uint8Array()), EventDecodeError);
      assert.throws(() => decode(bytes.subarray(0, 40)), EventDecodeError);
    }
  });

  it("keeps missing invocation context distinct from a decoded event", () => {
    const log = "Program data: " + Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex)).toString("base64");
    const result = decodePumpfunTransactionDetailed({ meta: { err: null, logMessages: syntheticPumpTrace.frame(log) } });
    assert.equal(result.trades.length, 1);
    const unframed = decodePumpfunTransactionDetailed({ meta: { err: null, logMessages: [log] } });
    assert.equal(unframed.trades.length, 0);
    assert.equal(unframed.unattributed, 1);
  });
});

// Owner pick A8 (8 Dec 2026) and 6 Dec 2026 #4. The drifted records are the recorded events and curve
// with their known Block-0 extension widths (zero bytes) plus three unknown bytes appended: synthetic
// drift, not a captured program change.
describe("synthetic pump.fun layout drift on the read path", () => {
  const unknownBytes = Uint8Array.of(0xab, 0x12, 0xef);
  const drift = { synthetic: true, tail: concatBytes(new Uint8Array(8), unknownBytes) } as const;
  const sell = concatBytes(fromHex(TRADE_CAPTURE.tradeEventHex), drift.tail);
  const buy = concatBytes(fromHex(LAUNCH_CAPTURE.buyEventHex), drift.tail);
  const line = (bytes: Uint8Array) => "Program data: " + Buffer.from(bytes).toString("base64");
  const decodeLines = (...records: Uint8Array[]) =>
    decodePumpfunTransactionDetailed({ meta: { err: null, logMessages: syntheticPumpTrace.frame(...records.map(line)) } });
  const knownCurve = fromHex(TRADE_CAPTURE.bondingCurveHex);
  const driftedCurve = concatBytes(knownCurve, new Uint8Array(40), unknownBytes);
  const refusal = (error: unknown) =>
    error instanceof AccountDecodeError && error.message === "pump.fun unavailable: venue program changed";

  it("counts an extended-unknown sell and buy and keeps their known prefix flagged off mainnet", () => {
    assert.equal(drift.synthetic, true);
    const drifted = decodeLines(sell, buy);
    assert.deepEqual(drifted.extendedUnknown, { events: 2 });
    assert.deepEqual(drifted.trades.map(trade => [trade.side, trade.layout]),
      [["sell", "extended-unknown"], ["buy", "extended-unknown"]]);
    const known = decodeLines(fromHex(TRADE_CAPTURE.tradeEventHex), fromHex(LAUNCH_CAPTURE.buyEventHex));
    assert.deepEqual(known.extendedUnknown, { events: 0 });
    assert.deepEqual(known.trades.map(trade => trade.layout), [undefined, undefined]);
    assert.deepEqual(drifted.trades.map(trade => trade.price), known.trades.map(trade => trade.price));
  });

  it("counts drift in a complete event and in an unpriceable trade", () => {
    const unpriceable = concatBytes(DRIFT_FIXTURES.newEvent, unknownBytes);
    const result = decodeLines(concatBytes(completion.bytes, unknownBytes), unpriceable, fromHex(TRADE_CAPTURE.tradeEventHex));
    assert.equal(result.unpriceable, 1);
    assert.equal(result.trades.length, 1);
    assert.deepEqual(result.extendedUnknown, { events: 2 });
  });

  it("on the mainnet read path a drifted curve pauses pump.fun and the paused venue refuses a quote", () => {
    const pausedVenues: { pumpfun?: VenuePause; pumpswap?: VenuePause } = {};
    const read = { network: "mainnet", pausedVenues } as const;
    assert.ok(quoteBuy(decodeBondingCurve(address, knownCurve, read), 1_000_000n).tokensOut > 0n);
    assert.throws(() => decodeBondingCurve(address, driftedCurve, read), refusal);
    assert.deepEqual(pausedVenues.pumpfun, {
      state: "unavailable",
      reason: "venue-program-changed",
      message: "unavailable: venue program changed",
      evidence: { kind: "account", address: address.toBase58() },
    });
    // The pause covers the whole venue: a known curve and the global account are refused too.
    assert.throws(() => quoteBuy(decodeBondingCurve(address, knownCurve, read), 1_000_000n), refusal);
    assert.throws(() => decodeGlobalConfig(address, fromHex(TRADE_CAPTURE.globalHex), read), refusal);
    // It stays: a later read sharing the host's object is still refused, and nothing removed the entry.
    assert.throws(() => decodeBondingCurve(address, knownCurve, { network: "mainnet", pausedVenues }), refusal);
    assert.equal(pausedVenues.pumpswap, undefined);
    // A drifted global account pauses the venue the same way.
    const fresh: { pumpfun?: VenuePause } = {};
    assert.throws(() => decodeGlobalConfig(address, concatBytes(DRIFT_FIXTURES.newGlobal, unknownBytes),
      { network: "mainnet", pausedVenues: fresh }), refusal);
    assert.equal(fresh.pumpfun?.state, "unavailable");
  });

  // T3 decision t290 (13 Dec 2026): only an explicit "mainnet" takes the mainnet path.
  it("a read context with no network, or an unknown one, never refuses or pauses", () => {
    const driftedGlobal = concatBytes(DRIFT_FIXTURES.newGlobal, unknownBytes);
    const unknown = ["testnet", "Mainnet", "mainnet-beta", "", null] as unknown as LayoutRead["network"][];
    for (const network of [undefined, ...unknown]) {
      for (const withKey of [false, true]) {
        const pausedVenues: { pumpfun?: VenuePause } = {};
        const read: LayoutRead = withKey ? { network, pausedVenues } : { pausedVenues };
        const curve = decodeBondingCurve(address, driftedCurve, read);
        assert.equal(curve.layout, "extended-unknown", String(network));
        assert.ok(quoteBuy(curve, 1_000_000n).tokensOut > 0n);
        assert.equal(decodeGlobalConfig(address, driftedGlobal, read).layout, "extended-unknown");
        assert.deepEqual(pausedVenues, {});
      }
    }
    assert.equal(decodeBondingCurve(address, driftedCurve, {}).layout, "extended-unknown");
  });

  it("a pause made on mainnet is neither applied nor changed by a read with no network or an unknown one", () => {
    const pausedVenues: { pumpfun?: VenuePause } = {};
    assert.throws(() => decodeBondingCurve(address, driftedCurve, { network: "mainnet", pausedVenues }), refusal);
    const pause = pausedVenues.pumpfun;
    assert.ok(pause !== undefined);
    const snapshot = structuredClone(pause);
    const knownGlobal = fromHex(TRADE_CAPTURE.globalHex);
    const unknown = ["testnet", "Mainnet", " mainnet", "mainnet-beta", "", null, 1] as unknown as LayoutRead["network"][];
    for (const network of [undefined, ...unknown]) {
      for (const withKey of [false, true]) {
        // The same host object: off the mainnet path the recorded pause neither refuses nor is replaced.
        const read: LayoutRead = withKey ? { network, pausedVenues } : { pausedVenues };
        assert.ok(quoteBuy(decodeBondingCurve(address, knownCurve, read), 1_000_000n).tokensOut > 0n, String(network));
        assert.deepEqual(decodeGlobalConfig(address, knownGlobal, read), decodeGlobalConfig(address, knownGlobal));
        assert.equal(decodeBondingCurve(address, driftedCurve, read).layout, "extended-unknown");
        assert.equal(pausedVenues.pumpfun, pause);
        assert.deepEqual(pausedVenues, { pumpfun: snapshot });
      }
    }
    // An explicit mainnet read still sees the pause and is refused.
    assert.throws(() => decodeBondingCurve(address, knownCurve, { network: "mainnet", pausedVenues }), refusal);
  });

  it("a paused PumpSwap venue leaves pump.fun curves and quotes working", () => {
    const pumpswap: VenuePause = {
      state: "unavailable",
      reason: "venue-program-changed",
      message: "unavailable: venue program changed",
      evidence: { kind: "account", address: "synthetic-pumpswap-pool" },
    };
    const pausedVenues = { pumpswap };
    const curve = decodeBondingCurve(address, knownCurve, { network: "mainnet", pausedVenues });
    assert.equal(curve.layout, "v2");
    assert.ok(quoteBuy(curve, 1_000_000n).tokensOut > 0n);
    assert.deepEqual(pausedVenues, { pumpswap });
  });

  it("devnet, localnet and synthetic reads count and flag but never pause", () => {
    for (const network of ["devnet", "localnet", "synthetic"] as const) {
      const pausedVenues: { pumpfun?: VenuePause } = {};
      const curve = decodeBondingCurve(address, driftedCurve, { network, pausedVenues });
      assert.equal(curve.layout, "extended-unknown");
      assert.deepEqual(curve.unknownTail?.length, unknownBytes.length);
      assert.ok(quoteBuy(curve, 1_000_000n).tokensOut > 0n);
      assert.deepEqual(pausedVenues, {});
    }
    // Without a read context the decode is unchanged.
    assert.equal(decodeBondingCurve(address, driftedCurve).layout, "extended-unknown");
  });

  it("the paused state is never rendered as safe or as a zero", () => {
    const pausedVenues: { pumpfun?: VenuePause } = {};
    assert.throws(() => decodeBondingCurve(address, driftedCurve, { network: "mainnet", pausedVenues }), refusal);
    const pause = pausedVenues.pumpfun;
    assert.ok(pause !== undefined);
    assert.doesNotMatch(JSON.stringify(pause), /safe|price|"0"|:0[,}]/i);
    assert.notEqual(pause.state, "unknown");
    assert.notEqual(pause.state, "observed");
  });
});
