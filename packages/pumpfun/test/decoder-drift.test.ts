import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

  const { createdAtSlot, taxExemptCreator, createdAtSlotRaw, taxExemptCreatorRaw, trailing, ...prefix } =
    decodeBondingCurve(address, DRIFT_FIXTURES.oldCurve);
  assert.equal(createdAtSlot, null);
  assert.equal(taxExemptCreator, null);
  assert.equal(createdAtSlotRaw, null);
  assert.equal(taxExemptCreatorRaw, null);
  assert.equal(trailing.length, 0);
  assert.equal(prefix.virtualTokenReserves, 123_456n);
  assert.equal(prefix.postCompleteQuoteIn, 432_100n);

  const {
    createdAtSlot: slot,
    taxExemptCreator: exemptCreator,
    createdAtSlotRaw: slotRaw,
    taxExemptCreatorRaw: exemptCreatorRaw,
    trailing: extendedTail,
    ...extendedPrefix
  } = decodeBondingCurve(address, DRIFT_FIXTURES.newCurve);
  assert.equal(slot, null);
  assert.equal(exemptCreator, null);
  assert.ok(slotRaw !== null && exemptCreatorRaw !== null);
  assert.equal(Buffer.from(slotRaw).readBigUInt64LE(), 9_007_199_254_740_993n);
  assert.equal(Buffer.from(exemptCreatorRaw).toString("hex"), "5a".repeat(32));
  assert.equal(extendedTail.length, 0);
  assert.deepEqual(extendedPrefix, prefix);
});

test("bonding curve retains future extensions without weakening its known-prefix check", () => {
  const expected = decodeBondingCurve(address, DRIFT_FIXTURES.newCurve);
  const actual = decodeBondingCurve(address, Buffer.concat([DRIFT_FIXTURES.newCurve, futureTail]));
  assert.deepEqual(actual, { ...expected, layout: "extended-unknown", trailing: futureTail,
    unknownTail: { length: futureTail.length, sha256: createHash("sha256").update(futureTail).digest("hex") } });
  assert.throws(() => decodeBondingCurve(address, DRIFT_FIXTURES.newCurve.subarray(0, 167)),
    AccountDecodeError);
  assert.throws(() => decodeBondingCurve(address, DRIFT_FIXTURES.newCurve.subarray(0, 205)),
    AccountDecodeError);
});

test("synthetic historical and extended global accounts decode their full known layouts", () => {
  assert.equal(DRIFT_FIXTURES.oldGlobal.length, GLOBAL_LENGTH);
  assert.equal(DRIFT_FIXTURES.newGlobal.length, GLOBAL_CURRENT_LENGTH);
  const { layout, minConfigurableCreatorFeeBps, block0TaxBps, minConfigurableCreatorFeeBpsRaw,
    block0TaxBpsRaw, trailing, ...prefix } = decodeGlobalConfig(address, DRIFT_FIXTURES.oldGlobal);
  assert.equal(layout, "v1");
  assert.equal(minConfigurableCreatorFeeBps, null);
  assert.equal(block0TaxBps, null);
  assert.equal(minConfigurableCreatorFeeBpsRaw, null);
  assert.equal(block0TaxBpsRaw, null);
  assert.equal(trailing.length, 0);
  assert.equal(prefix.maxCurveDepth, 9);

  const {
    layout: extendedLayout,
    minConfigurableCreatorFeeBps: minimum,
    block0TaxBps: tax,
    minConfigurableCreatorFeeBpsRaw: minimumRaw,
    block0TaxBpsRaw: taxRaw,
    trailing: extendedTail,
    ...extendedPrefix
  } = decodeGlobalConfig(address, DRIFT_FIXTURES.newGlobal);
  assert.equal(extendedLayout, "v2");
  assert.equal(minimum, null);
  assert.equal(tax, null);
  assert.ok(minimumRaw !== null && taxRaw !== null);
  assert.equal(Buffer.from(minimumRaw).readBigUInt64LE(), 101n);
  assert.equal(Buffer.from(taxRaw).readBigUInt64LE(), 202n);
  assert.equal(extendedTail.length, 0);
  assert.deepEqual(extendedPrefix, prefix);
});

test("global account retains future extensions but rejects truncated known fields", () => {
  const expected = decodeGlobalConfig(address, DRIFT_FIXTURES.newGlobal);
  const actual = decodeGlobalConfig(address, Buffer.concat([DRIFT_FIXTURES.newGlobal, futureTail]));
  assert.deepEqual(actual, { ...expected, layout: "extended-unknown", trailing: futureTail,
    unknownTail: { length: futureTail.length, sha256: createHash("sha256").update(futureTail).digest("hex") } });
  for (const length of [1087, 1089, 1103]) {
    assert.throws(() => decodeGlobalConfig(address, DRIFT_FIXTURES.newGlobal.subarray(0, length)),
      AccountDecodeError);
  }
});

test("observed zero account extension fields remain distinct from unavailable ones", () => {
  const curve = Buffer.from(DRIFT_FIXTURES.newCurve);
  curve.fill(0, 166);
  const decodedCurve = decodeBondingCurve(address, curve);
  assert.equal(decodedCurve.createdAtSlot, null);
  assert.equal(decodedCurve.taxExemptCreator, null);
  assert.deepEqual(decodedCurve.createdAtSlotRaw, new Uint8Array(8));
  assert.deepEqual(decodedCurve.taxExemptCreatorRaw, new Uint8Array(32));

  const global = Buffer.from(DRIFT_FIXTURES.newGlobal);
  global.fill(0, 1088);
  const decodedGlobal = decodeGlobalConfig(address, global);
  assert.equal(decodedGlobal.minConfigurableCreatorFeeBps, null);
  assert.equal(decodedGlobal.block0TaxBps, null);
  assert.deepEqual(decodedGlobal.minConfigurableCreatorFeeBpsRaw, new Uint8Array(8));
  assert.deepEqual(decodedGlobal.block0TaxBpsRaw, new Uint8Array(8));
});

function trade(bytes: Uint8Array) {
  const decoded = decodeTradeEvent(bytes);
  if (decoded.layout === "v1") {
    assert.fail("expected extended trade event");
  }
  return decoded;
}

test("synthetic trade event fee extensions follow the variable-length prefix", () => {
  const { quoteTransferFee, block0Fee, block0FeeRaw, trailing, ...prefix } = trade(DRIFT_FIXTURES.eventPrefix);
  assert.equal(quoteTransferFee, null);
  assert.equal(block0Fee, null);
  assert.equal(block0FeeRaw, null);
  assert.equal(trailing.length, 0);
  assert.equal(prefix.shareholders.length, 1);
  assert.equal(prefix.shareholders[0]?.shareBps, 321);
  assert.equal(prefix.creatorFeeUnclaimed, 123n);

  const oldEvent = trade(DRIFT_FIXTURES.oldEvent);
  assert.deepEqual(oldEvent, { ...prefix, quoteTransferFee: 19n, block0Fee: null, block0FeeRaw: null, trailing });
  const newEvent = trade(DRIFT_FIXTURES.newEvent);
  assert.deepEqual(newEvent, { ...prefix, quoteTransferFee: 19n, block0Fee: null,
    block0FeeRaw: Uint8Array.from(DRIFT_FIXTURES.newEvent.subarray(-8)), trailing });
});

test("trade event retains its future tail and rejects partial fee fields", () => {
  const expected = trade(DRIFT_FIXTURES.newEvent);
  assert.deepEqual(trade(Buffer.concat([DRIFT_FIXTURES.newEvent, futureTail])),
    { ...expected, layout: "extended-unknown", prefixLayout: "v2",
      unknownTail: { length: futureTail.length, sha256: createHash("sha256").update(futureTail).digest("hex") },
      trailing: futureTail });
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
  assert.equal(decoded.block0Fee, null);
  assert.deepEqual(decoded.block0FeeRaw, new Uint8Array(8));
  assert.equal(decoded.trailing.length, 0);
});

test("bonding curve accepts complete historical layouts but rejects every other short length", () => {
  const bytes = DRIFT_FIXTURES.newCurve;
  for (let length = 0; length < 206; length += 1) {
    if (length === 49 || length === 166) {
      const historical = decodeBondingCurve(address, bytes.subarray(0, length));
      assert.equal(historical.layout, length === 49 ? "v1" : "v2");
      assert.equal(historical.createdAtSlot, null);
      assert.equal(historical.taxExemptCreator, null);
      assert.equal(historical.trailing.length, 0);
    } else {
      assert.throws(() => decodeBondingCurve(address, bytes.subarray(0, length)),
        AccountDecodeError, "length " + length);
    }
  }
});

test("global account rejects every incomplete known layout length", () => {
  for (let length = 0; length < 1104; length += 1) {
    if (length === 1088) {
      const historical = decodeGlobalConfig(address, DRIFT_FIXTURES.newGlobal.subarray(0, length));
      assert.equal(historical.minConfigurableCreatorFeeBps, null);
      assert.equal(historical.block0TaxBps, null);
      assert.equal(historical.trailing.length, 0);
    } else {
      assert.throws(() => decodeGlobalConfig(address, DRIFT_FIXTURES.newGlobal.subarray(0, length)),
        AccountDecodeError, "length " + length);
    }
  }
});

test("global account requires initialization in historical, current and future-tail layouts", () => {
  const bytes = Buffer.concat([DRIFT_FIXTURES.newGlobal, futureTail]);
  bytes[8] = 0;
  for (const length of [1088, 1104, bytes.length]) {
    assert.throws(() => decodeGlobalConfig(address, bytes.subarray(0, length)), /not initialised/);
  }
});

const U64_MAX = (1n << 64n) - 1n;
const U64_BOUNDARIES = [0n, 1n, (1n << 32n) - 1n, 1n << 32n, (1n << 53n) - 1n,
  1n << 53n, (1n << 53n) + 1n, U64_MAX - 1n, U64_MAX];

test("account extension u64 fields retain exact values over bigint boundaries", () => {
  for (const value of U64_BOUNDARIES) {
    const curve = Buffer.from(DRIFT_FIXTURES.newCurve);
    curve.writeBigUInt64LE(value, 166);
    const decodedCurve = decodeBondingCurve(address, curve);
    assert.equal(decodedCurve.createdAtSlot, null);
    assert.ok(decodedCurve.createdAtSlotRaw !== null);
    assert.equal(Buffer.from(decodedCurve.createdAtSlotRaw).readBigUInt64LE(), value);

    const global = Buffer.from(DRIFT_FIXTURES.newGlobal);
    global.writeBigUInt64LE(value, 1088);
    global.writeBigUInt64LE(U64_MAX - value, 1096);
    const decoded = decodeGlobalConfig(address, global);
    assert.equal(decoded.minConfigurableCreatorFeeBps, null);
    assert.equal(decoded.block0TaxBps, null);
    assert.ok(decoded.minConfigurableCreatorFeeBpsRaw !== null && decoded.block0TaxBpsRaw !== null);
    assert.equal(Buffer.from(decoded.minConfigurableCreatorFeeBpsRaw).readBigUInt64LE(), value);
    assert.equal(Buffer.from(decoded.block0TaxBpsRaw).readBigUInt64LE(), U64_MAX - value);
  }
});

test("trade extension fields follow empty, short and multiple-shareholder prefixes with exact u64 values", () => {
  // Recombine the known fixed sections of the synthetic fixture around its string and vector.
  const source = DRIFT_FIXTURES.eventPrefix;
  for (const name of ["", "buy", "sell"]) {
    const nameBytes = Buffer.from(name, "utf8");
    const nameLength = Buffer.alloc(4);
    nameLength.writeUInt32LE(nameBytes.length);
    for (const count of [0, 1, 3]) {
      const vectorLength = Buffer.alloc(4);
      vectorLength.writeUInt32LE(count);
      const shares = Buffer.alloc(34 * count);
      for (let i = 0; i < count; i += 1) {
        shares.fill(i + 1, 34 * i, 34 * i + 32);
        shares.writeUInt16LE(321 + i, 34 * i + 32);
      }
      const prefix = Buffer.concat([
        source.subarray(0, 8 + 250),
        nameLength, nameBytes,
        source.subarray(8 + 258, 8 + 291),
        vectorLength, shares,
        source.subarray(8 + 329),
      ]);
      assert.equal(prefix.length, 8 + 371 + nameBytes.length + 34 * count);
      const historical = trade(prefix);
      assert.equal(historical.ixName, name);
      assert.deepEqual(historical.shareholders, Array.from({ length: count }, (_, i) => ({
        address: new PublicKey(new Uint8Array(32).fill(i + 1)),
        shareBps: 321 + i,
      })));
      assert.equal(historical.creatorFeeUnclaimed, 123n);
      assert.equal(historical.quoteTransferFee, null);
      assert.equal(historical.block0Fee, null);
      assert.equal(historical.block0FeeRaw, null);
      assert.equal(historical.trailing.length, 0);
      for (const value of U64_BOUNDARIES) {
        const fees = Buffer.alloc(16);
        fees.writeBigUInt64LE(value);
        fees.writeBigUInt64LE(U64_MAX - value, 8);
        const oneFee = trade(Buffer.concat([prefix, fees.subarray(0, 8)]));
        assert.deepEqual(oneFee, { ...historical, quoteTransferFee: value });
        const bothFees = trade(Buffer.concat([prefix, fees, futureTail]));
        assert.deepEqual(bothFees, {
          ...historical, layout: "extended-unknown", prefixLayout: "v2", quoteTransferFee: value,
          block0Fee: null, block0FeeRaw: Uint8Array.from(fees.subarray(8)), trailing: futureTail,
          unknownTail: { length: futureTail.length, sha256: createHash("sha256").update(futureTail).digest("hex") },
        });
      }
    }
  }
});

test("trade event rejects incomplete variable-length prefix and every partial optional fee width", () => {
  const bytes = DRIFT_FIXTURES.newEvent;
  // These lengths include the minimum fixed body, but not the full variable-length prefix.
  for (let length = 8 + 371; length < DRIFT_FIXTURES.eventPrefix.length; length += 1) {
    assert.throws(() => decodeTradeEvent(bytes.subarray(0, length)), /underflow/i,
      "length " + length);
  }
  for (const fieldStart of [DRIFT_FIXTURES.eventPrefix.length, DRIFT_FIXTURES.oldEvent.length]) {
    for (let partial = 1; partial < 8; partial += 1) {
      assert.throws(() => decodeTradeEvent(bytes.subarray(0, fieldStart + partial)),
        EventDecodeError, "partial fee width " + partial);
    }
  }
});

// Buffer.slice aliases its input; decoded tail evidence should remain stable when
// the caller reuses a mutable byte buffer or mutates a previously returned tail.
function assertIndependentTail(
  prefix: Uint8Array,
  decode: (data: Uint8Array) => { trailing: Uint8Array },
): void {
  for (const bytes of [
    Buffer.concat([prefix, futureTail]),
    Uint8Array.from(Buffer.concat([prefix, futureTail])),
  ]) {
    const first = decode(bytes);
    const second = decode(bytes);
    bytes[bytes.length - 1] = 0x42;
    assert.deepEqual(Array.from(first.trailing), Array.from(futureTail));
    assert.deepEqual(Array.from(second.trailing), Array.from(futureTail));
    first.trailing[0] = 0x43;
    assert.deepEqual(Array.from(second.trailing), Array.from(futureTail));
    assert.equal(bytes[prefix.length], futureTail[0]);
  }
}

test("bonding curve future-tail evidence is independent of caller buffers and other decodes", () => {
  assertIndependentTail(DRIFT_FIXTURES.newCurve, (data) => decodeBondingCurve(address, data));
});

test("global account future-tail evidence is independent of caller buffers and other decodes", () => {
  assertIndependentTail(DRIFT_FIXTURES.newGlobal, (data) => decodeGlobalConfig(address, data));
});

test("trade event future-tail evidence is independent of caller buffers and other decodes", () => {
  assertIndependentTail(DRIFT_FIXTURES.newEvent, trade);
});
