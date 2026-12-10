import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { PublicKey } from "@bark/solana";
import { decodeBondingCurve, decodeGlobalConfig } from "../src/accounts.js";
import { DISCRIMINATORS } from "../src/programs.js";
import { decodeFeeConfig, decodeV3Instruction, V3_INSTRUCTIONS } from "../src/v3.js";
import { DRIFT_FIXTURES } from "./fixtures/decoder-drift.synthetic.js";

describe("synthetic Pump account and V3 prefix layouts", () => {
  const address = new PublicKey(DRIFT_FIXTURES.address);

  it("synthetic account tax extensions preserve opaque bytes without asserting semantics", () => {
    assert.equal(DRIFT_FIXTURES.synthetic, true);
    const historicalCurve = decodeBondingCurve(address, DRIFT_FIXTURES.oldCurve);
    assert.equal(historicalCurve.createdAtSlotRaw, null);
    assert.equal(historicalCurve.taxExemptCreatorRaw, null);
    const curve = decodeBondingCurve(address, DRIFT_FIXTURES.newCurve);
    assert.equal(curve.createdAtSlot, null);
    assert.equal(curve.taxExemptCreator, null);
    assert.deepEqual(curve.createdAtSlotRaw, Uint8Array.from(DRIFT_FIXTURES.newCurve.subarray(166, 174)));
    assert.deepEqual(curve.taxExemptCreatorRaw, Uint8Array.from(DRIFT_FIXTURES.newCurve.subarray(174, 206)));

    const historicalGlobal = decodeGlobalConfig(address, DRIFT_FIXTURES.oldGlobal);
    assert.equal(historicalGlobal.layout, "v1");
    assert.equal(historicalGlobal.minConfigurableCreatorFeeBpsRaw, null);
    assert.equal(historicalGlobal.block0TaxBpsRaw, null);
    const global = decodeGlobalConfig(address, DRIFT_FIXTURES.newGlobal);
    assert.equal(global.layout, "v2");
    assert.equal(global.minConfigurableCreatorFeeBps, null);
    assert.equal(global.block0TaxBps, null);
    assert.deepEqual(global.minConfigurableCreatorFeeBpsRaw, Uint8Array.from(DRIFT_FIXTURES.newGlobal.subarray(1088, 1096)));
    assert.deepEqual(global.block0TaxBpsRaw, Uint8Array.from(DRIFT_FIXTURES.newGlobal.subarray(1096, 1104)));
  });

  const extensions = {
    synthetic: true,
    tails: [Uint8Array.of(0xab), Uint8Array.of(0xff, 0, 1, 2)],
  };

  const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

  it("synthetic account tail hashes bind only the unknown bytes in the supplied view", () => {
    assert.equal(extensions.synthetic, true);
    for (const tail of extensions.tails) {
      for (const [prefix, decode] of [
        [DRIFT_FIXTURES.newCurve, (bytes: Uint8Array) => decodeBondingCurve(address, bytes)],
        [DRIFT_FIXTURES.newGlobal, (bytes: Uint8Array) => decodeGlobalConfig(address, bytes)],
      ] as const) {
        const bytes = Buffer.concat([Buffer.of(0xff), prefix, tail, Buffer.of(0xff)]);
        const view = bytes.subarray(1, -1);
        const decoded = decode(view);
        assert.equal(decoded.layout, "extended-unknown");
        assert.deepEqual(decoded.unknownTail, { length: tail.length, sha256: hash(tail) });
        assert.deepEqual(decoded.trailing, Buffer.from(tail));
        assert.deepEqual(decoded.unknownTail, decode(Uint8Array.from(view)).unknownTail);
        view[view.length - 1] ^= 0xff;
        assert.deepEqual(decoded.unknownTail, { length: tail.length, sha256: hash(tail) });
        assert.deepEqual(decoded.trailing, Buffer.from(tail));
        assert.equal(decode(prefix).unknownTail, undefined);
      }
    }
  });

  it("synthetic curve/global: raw-extension copy isolation", () => {
    const bytes = Buffer.from(DRIFT_FIXTURES.newCurve);
    const first = decodeBondingCurve(address, bytes);
    const second = decodeBondingCurve(address, bytes);
    assert.ok(first.createdAtSlotRaw && first.taxExemptCreatorRaw);
    bytes.fill(0, 166);
    first.createdAtSlotRaw.fill(0);
    first.taxExemptCreatorRaw.fill(0);
    assert.deepEqual(second.createdAtSlotRaw, Uint8Array.from(DRIFT_FIXTURES.newCurve.subarray(166, 174)));
    assert.deepEqual(second.taxExemptCreatorRaw, Uint8Array.from(DRIFT_FIXTURES.newCurve.subarray(174, 206)));

    const globalBytes = Buffer.from(DRIFT_FIXTURES.newGlobal);
    const g1 = decodeGlobalConfig(address, globalBytes);
    const g2 = decodeGlobalConfig(address, globalBytes);
    assert.ok(g1.minConfigurableCreatorFeeBpsRaw && g1.block0TaxBpsRaw);
    globalBytes.fill(0, 1088);
    g1.minConfigurableCreatorFeeBpsRaw.fill(0);
    g1.block0TaxBpsRaw.fill(0);
    assert.deepEqual(g2.minConfigurableCreatorFeeBpsRaw, Uint8Array.from(DRIFT_FIXTURES.newGlobal.subarray(1088, 1096)));
    assert.deepEqual(g2.block0TaxBpsRaw, Uint8Array.from(DRIFT_FIXTURES.newGlobal.subarray(1096, 1104)));
  });

  it("synthetic V3 instruction variants retain their known prefix and fingerprint trailing data", () => {
    assert.equal(extensions.synthetic, true);
    for (const [name, hex] of Object.entries(V3_INSTRUCTIONS)) {
      const length = name === "claim_cashback" || name === "claim_cashback_v2" ? 8
        : name === "multi_hop_curve_swap" ? 23
        : name === "sell_v3" ? 24 : 25;
      const prefix = Buffer.alloc(length);
      prefix.set(Buffer.from(hex, "hex"));
      if (name === "multi_hop_curve_swap") {
        prefix.writeUInt32LE(3, 16);
        prefix.set([3, 9, 5], 20);
      }
      const known = decodeV3Instruction(prefix);
      assert.equal(known.layout, undefined);
      for (const tail of extensions.tails) {
        const view = Buffer.concat([Buffer.of(0xff), prefix, tail, Buffer.of(0xff)]).subarray(1, -1);
        const extended = decodeV3Instruction(view);
        assert.deepEqual(extended, {
          ...known,
          layout: "extended-unknown",
          unknownTail: { length: tail.length, sha256: hash(tail) },
        });
      }
      const minimum = length === 25 ? 24 : length;
      assert.throws(() => decodeV3Instruction(prefix.subarray(0, minimum - 1)));
    }
  });

  it("synthetic FeeConfig fingerprints a future tail without accepting truncated known fields", () => {
    assert.equal(extensions.synthetic, true);
    // 8-byte tag, one bump byte, 32-byte admin, 24 bytes of flat fees,
    // two 4-byte zero vector counts, and 24 bytes of exotic flat fees.
    const prefix = Buffer.alloc(97);
    prefix.set(Buffer.from(DISCRIMINATORS.feeConfigAccount, "hex"));
    const known = decodeFeeConfig(address, prefix);
    for (const tail of extensions.tails) {
      const extended = decodeFeeConfig(address, Buffer.concat([prefix, tail]));
      assert.deepEqual(extended, {
        ...known,
        layout: "extended-unknown",
        unknownTail: { length: tail.length, sha256: hash(tail) },
      });
    }
    for (let length = 0; length < prefix.length; length++) {
      assert.throws(() => decodeFeeConfig(address, prefix.subarray(0, length)), /truncated/);
    }
  });

  it.todo("TODO(frontier: F3) qualify the observed Block-0 account extension semantics and fee policy independently");
});
