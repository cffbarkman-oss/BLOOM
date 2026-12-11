import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { DAMM_V2_POOL_OFFSETS as DAMM, DBC_VIRTUAL_POOL_OFFSETS as DBC } from "@bark/bags";
import {
  BONDING_CURVE_CURRENT_LENGTH, BONDING_CURVE_V2_LENGTH, GLOBAL_CURRENT_LENGTH,
  TRADE_EVENT_V2_MIN_BODY_LENGTH,
} from "@bark/pumpfun";
import { POOL_DECODED_LENGTH } from "@bark/pumpswap";
import { LAUNCHLAB_POOL_SIZE } from "@bark/venues";
import {
  createVenueRegistry, FixtureReplaySource, projectEvents, type AccountPayload, type FixtureEvent,
  type FixturePayload, type VenueDefinition, type Observation,
} from "../src/index.js";
import {
  DAMM_PROGRAM, DBC_PROGRAM, fixture, key, LAUNCHLAB, launchLabCurve, METEORA_MINT,
  meteoraCurve, meteoraPool, PUMP_SWAP, pumpCurve, pumpGlobal, pumpPool, pumpTrade,
} from "./fixtures/replay.synthetic.js";

const MAX_U64 = (1n << 64n) - 1n;

function accountPayload(payload: FixturePayload): AccountPayload {
  if (payload.type !== "account") assert.fail("expected account fixture");
  return payload;
}
function replaceBytes<T extends {dataHex: string}>(payload: T, change: (data: Buffer) => void): T {
  const data = Buffer.from(payload.dataHex, "hex");
  change(data);
  return {...payload, dataHex: data.toString("hex")};
}
function track(event: FixtureEvent) {
  return projectEvents(new FixtureReplaySource([event])).projects.get(event.projectId)![event.commitment];
}
function value<T>(observation: Observation<T>): T {
  if (observation.status !== "observed") assert.fail("expected observed evidence");
  return observation.value;
}
function dammFact(layoutVersion: number, amountA: bigint, amountB: bigint) {
  const payload = replaceBytes(accountPayload(meteoraPool()), data => {
    data[DAMM.layout_version] = layoutVersion;
    data.writeBigUInt64LE(amountA, DAMM.token_a_amount);
    data.writeBigUInt64LE(amountB, DAMM.token_b_amount);
  });
  const event = fixture("damm-layout", 201, payload, {programId: DAMM_PROGRAM, mint: METEORA_MINT});
  const projected = track(event);
  assert.equal(projected.poolState.status, "observed");
  const fact = value(projected.poolState);
  if (fact.venue !== "meteora-damm-v2") assert.fail("expected DAMM pool");
  assert.equal(fact.layoutVersion, layoutVersion);
  assert.deepEqual(projected.poolState.evidence, {id: event.id, observedAt: event.observedAt, source: event.source});
  assert.equal(projected.swapState.status, "unavailable");
  assert.equal(projected.risk.status, "unknown");
  return fact;
}

test("DAMM layout 0 lacks tracked token amount evidence even when reserved bytes are nonzero", () => {
  // The pinned MIT IDL distinguishes untracked v0 amounts from tracked v1 amounts.
  for (const amount of [0n, 9_007_199_254_740_993n, MAX_U64]) {
    const fact = dammFact(0, amount, amount);
    assert.equal(fact.tokenAAmount, null);
    assert.equal(fact.tokenBAmount, null);
    assert.ok("tokenAmountsStatus" in fact);
    assert.equal(fact.tokenAmountsStatus, "unavailable");
    assert.ok("tokenAmountsUnavailableReason" in fact && typeof fact.tokenAmountsUnavailableReason === "string");
    assert.match(fact.tokenAmountsUnavailableReason, /layout 0/);
  }
});

test("DAMM unknown layout versions do not assert tracked token amounts", () => {
  for (const version of [2, 255]) {
    const fact = dammFact(version, MAX_U64, 0n);
    assert.equal(fact.tokenAAmount, null);
    assert.equal(fact.tokenBAmount, null);
    assert.ok("tokenAmountsStatus" in fact);
    assert.equal(fact.tokenAmountsStatus, "unavailable");
    assert.ok("tokenAmountsUnavailableReason" in fact && typeof fact.tokenAmountsUnavailableReason === "string");
    assert.match(fact.tokenAmountsUnavailableReason, new RegExp("layout " + version));
  }
});

test("DAMM layout 1 preserves observed zero and u64 balances exactly without safety inference", () => {
  for (const amount of [0n, 1n, (1n << 53n) - 1n, 1n << 53n, (1n << 53n) + 1n, MAX_U64]) {
    const fact = dammFact(1, amount, MAX_U64 - amount);
    assert.ok("tokenAmountsStatus" in fact);
    assert.equal(fact.tokenAmountsStatus, "observed");
    assert.equal(fact.tokenAAmount, amount);
    assert.equal(fact.tokenBAmount, MAX_U64 - amount);
  }
});

const accounts = [
  {name: "Pump curve", payload: pumpCurve(), overrides: {}, minLength: BONDING_CURVE_CURRENT_LENGTH, error: /unexpected length/},
  {name: "Pump global", payload: pumpGlobal(), overrides: {}, minLength: GLOBAL_CURRENT_LENGTH, error: /unexpected length/},
  {name: "PumpSwap", payload: pumpPool(), overrides: {programId: PUMP_SWAP}, minLength: POOL_DECODED_LENGTH, error: /Buffer underflow/},
  {name: "DBC", payload: meteoraCurve(), overrides: {programId: DBC_PROGRAM, mint: METEORA_MINT},
    minLength: DBC.creator_quote_fee + 8, error: /truncated/},
  {name: "DAMM v2", payload: meteoraPool(), overrides: {programId: DAMM_PROGRAM, mint: METEORA_MINT},
    minLength: DAMM.layout_version + 1, error: /truncated/},
  {name: "LaunchLab", payload: launchLabCurve(), overrides: {programId: LAUNCHLAB, mint: key(41)},
    minLength: LAUNCHLAB_POOL_SIZE, error: /must be 429 bytes/},
];
test("registered account decoders reject a truncated required field and wrong discriminator", () => {
  for (const {name, payload, overrides, minLength, error} of accounts) {
    const account = accountPayload(payload);
    const shortened = {...account, dataHex: account.dataHex.slice(0, 2 * (minLength - 1))};
    assert.throws(() => track(fixture(`short-${name}`, 101, shortened, overrides)), error, name);
    const wrongTag = replaceBytes(account, data => data.fill(0, 0, 8));
    assert.throws(() => track(fixture(`foreign-${name}`, 101, wrongTag, overrides)), /Not (?:a|the)/, name);
    // The same account with its complete known prefix really does decode.
    const complete = {...account, dataHex: account.dataHex.slice(0, minLength * 2)};
    assert.doesNotThrow(() => track(fixture(`complete-${name}`, 101, complete, overrides)), name);
  }
});

test("every venue with a decoded mint refuses an unrelated project binding", () => {
  for (const {name, payload, overrides} of accounts.slice(2)) {
    const event = fixture(`mint-mismatch-${name}`, 101, payload, {...overrides, mint: key(99)});
    assert.throws(() => track(event), /Decoded mint does not match project binding/, name);
  }
  const event = fixture("mint-mismatch-trade", 102, pumpTrade(), {mint: key(99)});
  assert.throws(() => track(event), /Decoded mint does not match project binding/);
});

test("Pump v2 trade adapter preserves distinct quote and token amounts without interpreting zero Block 0 bytes", () => {
  const payload = pumpTrade();
  if (payload.type !== "pump-trade") assert.fail("expected trade fixture");
  // Distinct SOL and quote values ensure a v2 event cannot accidentally expose the SOL quantity.
  const current = replaceBytes(payload, data => {
    data.writeBigUInt64LE(MAX_U64, 48);
    data.fill(30, 8 + 291, 8 + 323); // Synthetic non-SOL quote mint.
    data.writeBigUInt64LE(9_007_199_254_740_993n, 8 + 323);
    data.writeBigUInt64LE(0n, 8 + TRADE_EVENT_V2_MIN_BODY_LENGTH + 8);
    data[56] = 0;
  });
  const v2 = value(track(fixture("trade-v2", 101, current)).tradeHistory)[0]!.value;
  assert.equal(v2.baseSize, MAX_U64);
  assert.equal(v2.quoteSize, 9_007_199_254_740_993n);
  assert.equal(value(v2.side), "sell");
  assert.equal(v2.block0Fee.status, "unavailable");
  assert.equal(v2.block0Fee.evidence?.id, fixture("trade-v2", 101, current).id);
  assert.equal("value" in v2.block0Fee, false);
  assert.equal(v2.price.status, "unknown");
  const extended = value(track(fixture("trade-v2-future", 102,
    {...current, dataHex: current.dataHex + "a1b2c3"})).tradeHistory)[0]!.value;
  assert.equal(extended.baseSize, v2.baseSize);
  assert.equal(extended.quoteSize, v2.quoteSize);
  assert.equal(extended.quoteMint, key(30));
  assert.equal(extended.block0Fee.status, "unavailable");
  assert.deepEqual(extended.extension, {layout: "extended-unknown",
    unknownTail: {length: 3, sha256: createHash("sha256").update(Buffer.from("a1b2c3", "hex")).digest("hex")}});
  assert.equal(extended.price.status, "unknown");
});

test("legacy Pump TradeEvent v1 length mismatch fails closed rather than fabricating a trade", () => {
  const payload = pumpTrade();
  if (payload.type !== "pump-trade") assert.fail("expected trade fixture");
  // Keep the original invalid 161-byte body independently of the corrected
  // historical layout constant (217 bytes; covered by pumpfun's event tests).
  const legacy = {...payload, dataHex: payload.dataHex.slice(0, 2 * (8 + 161))};
  assert.throws(() => track(fixture("trade-v1", 102, legacy)), /matches no known layout/);
});

test("partial Pump v2 trade tail is rejected while an entirely absent Block 0 field is unavailable", () => {
  const payload = pumpTrade();
  if (payload.type !== "pump-trade") assert.fail("expected trade fixture");
  for (const [missingBytes, reason] of [[1, /partial block0_fee/], [9, /partial quote_transfer_fee/]] as const) {
    const truncated = {...payload, dataHex: payload.dataHex.slice(0, -2 * missingBytes)};
    assert.throws(() => track(fixture("truncated-trade", 102, truncated)), reason);
  }
  const historical = fixture("historical-trade-tail", 103, {...payload, dataHex: payload.dataHex.slice(0, -16)});
  const trade = value(track(historical).tradeHistory)[0]!.value;
  assert.equal(trade.block0Fee.status, "unavailable");
  assert.equal(trade.block0Fee.evidence?.id, historical.id);
  assert.equal("value" in trade.block0Fee, false);
});

test("historical Pump v2 curve prefix keeps unavailable extensions and observed false distinct", () => {
  const current = accountPayload(pumpCurve());
  const historical = {...current, dataHex: current.dataHex.slice(0, 2 * BONDING_CURVE_V2_LENGTH)};
  const event = fixture("curve-v2-historical", 101, historical);
  const projected = track(event);
  const state = value(projected.curveState);
  if (state.venue !== "pumpfun") assert.fail("expected Pump curve");
  assert.equal(state.layout, "v2");
  assert.equal(state.complete, false);
  for (const missing of [projected.createdAtSlot, projected.taxExemptCreator]) {
    assert.equal(missing.status, "unavailable");
    assert.equal(missing.coverage, "unknown");
    assert.equal(missing.evidence?.id, event.id);
    assert.equal("value" in missing, false);
  }
});

test("registry entries detach caller descriptors and accounts and refuse blank program ids", () => {
  const def = {programId: key(78), name: "synthetic registry item", role: "curve" as const,
    accounts: {curve: (): ReturnType<NonNullable<VenueDefinition["accounts"]["curve"]>> =>
      ({kind: "curve", value: {venue: "other", fields: {synthetic: true}}})}};
  const registry = createVenueRegistry([def]);
  const originalDecoder = def.accounts.curve;
  def.name = "changed";
  def.accounts.curve = () => assert.fail("caller mutation must not affect copied decoder");
  assert.equal(registry.get(def.programId)?.name, "synthetic registry item");
  assert.equal(registry.get(def.programId)?.accounts.curve, originalDecoder);
  assert.throws(() => createVenueRegistry([{...def, programId: " "}]), /Duplicate or empty/);
});
