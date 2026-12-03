import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey } from "@bark/solana";
import {
  AccountDecodeError,
  BONDING_CURVE_CURRENT_LENGTH,
  BONDING_CURVE_V2_LENGTH,
  GLOBAL_CURRENT_LENGTH,
  GLOBAL_LENGTH,
  decodeBondingCurve,
  decodeGlobalConfig,
} from "../src/accounts.js";
import { EventDecodeError, decodeTradeEvent } from "../src/events.js";
import { DRIFT_FIXTURES } from "./fixtures/decoder-drift.synthetic.js";

const address = new PublicKey(DRIFT_FIXTURES.address);
const futureTail = Buffer.from([0xab, 0xcd, 0xef]);

test("synthetic historical and extended bonding curves decode their full known layouts", () => {
  assert.equal(DRIFT_FIXTURES.synthetic, true);
  assert.equal(DRIFT_FIXTURES.oldCurve.length, BONDING_CURVE_V2_LENGTH);
  assert.equal(DRIFT_FIXTURES.newCurve.length, BONDING_CURVE_CURRENT_LENGTH);

  const { createdAtSlot, taxExemptCreator, trailing, ...prefix } =
    decodeBondingCurve(address, DRIFT_FIXTURES.oldCurve);
  assert.equal(createdAtSlot, null);
  assert.equal(taxExemptCreator, null);
  assert.equal(trailing.length, 0);
  assert.equal(prefix.virtualTokenReserves, 123_456n);
  assert.equal(prefix.postCompleteQuoteIn, 432_100n);

  const {
    createdAtSlot: slot,
    taxExemptCreator: exemptCreator,
    trailing: extendedTail,
    ...extendedPrefix
  } = decodeBondingCurve(address, DRIFT_FIXTURES.newCurve);
  assert.equal(slot, 9_007_199_254_740_993n);
  assert.ok(exemptCreator !== null);
  assert.equal(Buffer.from(exemptCreator.toBytes()).toString("hex"), "5a".repeat(32));
  assert.equal(extendedTail.length, 0);
  assert.deepEqual(extendedPrefix, prefix);
});

test("bonding curve retains future extensions without weakening its known-prefix check", () => {
  const expected = decodeBondingCurve(address, DRIFT_FIXTURES.newCurve);
  const actual = decodeBondingCurve(address, Buffer.concat([DRIFT_FIXTURES.newCurve, futureTail]));
  assert.deepEqual(actual, { ...expected, trailing: futureTail });
  assert.throws(() => decodeBondingCurve(address, DRIFT_FIXTURES.newCurve.subarray(0, 167)),
    AccountDecodeError);
  assert.throws(() => decodeBondingCurve(address, DRIFT_FIXTURES.newCurve.subarray(0, 205)),
    AccountDecodeError);
});

test("synthetic historical and extended global accounts decode their full known layouts", () => {
  assert.equal(DRIFT_FIXTURES.oldGlobal.length, GLOBAL_LENGTH);
  assert.equal(DRIFT_FIXTURES.newGlobal.length, GLOBAL_CURRENT_LENGTH);
  const { minConfigurableCreatorFeeBps, block0TaxBps, trailing, ...prefix } =
    decodeGlobalConfig(address, DRIFT_FIXTURES.oldGlobal);
  assert.equal(minConfigurableCreatorFeeBps, null);
  assert.equal(block0TaxBps, null);
  assert.equal(trailing.length, 0);
  assert.equal(prefix.maxCurveDepth, 9);

  const {
    minConfigurableCreatorFeeBps: minimum,
    block0TaxBps: tax,
    trailing: extendedTail,
    ...extendedPrefix
  } = decodeGlobalConfig(address, DRIFT_FIXTURES.newGlobal);
  assert.equal(minimum, 101n);
  assert.equal(tax, 202n);
  assert.equal(extendedTail.length, 0);
  assert.deepEqual(extendedPrefix, prefix);
});

test("global account retains future extensions but rejects truncated known fields", () => {
  const expected = decodeGlobalConfig(address, DRIFT_FIXTURES.newGlobal);
  const actual = decodeGlobalConfig(address, Buffer.concat([DRIFT_FIXTURES.newGlobal, futureTail]));
  assert.deepEqual(actual, { ...expected, trailing: futureTail });
  for (const length of [1087, 1089, 1103]) {
    assert.throws(() => decodeGlobalConfig(address, DRIFT_FIXTURES.newGlobal.subarray(0, length)),
      AccountDecodeError);
  }
});

test("observed zero account extension fields remain distinct from unavailable ones", () => {
  const curve = Buffer.from(DRIFT_FIXTURES.newCurve);
  curve.fill(0, 166);
  const decodedCurve = decodeBondingCurve(address, curve);
  assert.equal(decodedCurve.createdAtSlot, 0n);
  assert.ok(decodedCurve.taxExemptCreator !== null);
  assert.deepEqual(Array.from(decodedCurve.taxExemptCreator.toBytes()), new Array(32).fill(0));

  const global = Buffer.from(DRIFT_FIXTURES.newGlobal);
  global.fill(0, 1088);
  const decodedGlobal = decodeGlobalConfig(address, global);
  assert.equal(decodedGlobal.minConfigurableCreatorFeeBps, 0n);
  assert.equal(decodedGlobal.block0TaxBps, 0n);
});

function trade(bytes: Uint8Array) {
  const decoded = decodeTradeEvent(bytes);
  if (decoded.layout !== "v2") {
    assert.fail("expected extended trade event");
  }
  return decoded;
}

test("synthetic trade event fee extensions follow the variable-length prefix", () => {
  const { quoteTransferFee, block0Fee, trailing, ...prefix } = trade(DRIFT_FIXTURES.eventPrefix);
  assert.equal(quoteTransferFee, null);
  assert.equal(block0Fee, null);
  assert.equal(trailing.length, 0);
  assert.equal(prefix.shareholders.length, 1);
  assert.equal(prefix.shareholders[0]?.shareBps, 321);
  assert.equal(prefix.creatorFeeUnclaimed, 123n);

  const oldEvent = trade(DRIFT_FIXTURES.oldEvent);
  assert.deepEqual(oldEvent, { ...prefix, quoteTransferFee: 19n, block0Fee: null, trailing });
  const newEvent = trade(DRIFT_FIXTURES.newEvent);
  assert.deepEqual(newEvent, { ...prefix, quoteTransferFee: 19n, block0Fee: 41n, trailing });
});

test("trade event retains its future tail and rejects partial fee fields", () => {
  const expected = trade(DRIFT_FIXTURES.newEvent);
  assert.deepEqual(trade(Buffer.concat([DRIFT_FIXTURES.newEvent, futureTail])),
    { ...expected, trailing: futureTail });
  assert.throws(() => trade(DRIFT_FIXTURES.newEvent.subarray(0, DRIFT_FIXTURES.oldEvent.length - 1)),
    EventDecodeError);
  assert.throws(() => trade(DRIFT_FIXTURES.newEvent.subarray(0, DRIFT_FIXTURES.newEvent.length - 1)),
    EventDecodeError);
});

test("observed zero trade event fees are not unavailable", () => {
  const bytes = Buffer.from(DRIFT_FIXTURES.newEvent);
  bytes.fill(0, DRIFT_FIXTURES.eventPrefix.length);
  const decoded = trade(bytes);
  assert.equal(decoded.quoteTransferFee, 0n);
  assert.equal(decoded.block0Fee, 0n);
  assert.equal(decoded.trailing.length, 0);
});
