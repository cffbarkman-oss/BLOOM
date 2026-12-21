import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DISCRIMINATORS } from "../src/programs.js";
import {
  V3_INSTRUCTIONS,
  decodeFeeConfig,
  decodeV3Instruction,
  identifyV3Instruction,
  selectFeeTier,
  type FeeConfigAccount,
  type FeeTier,
  type Fees,
} from "../src/v3.js";

// Synthetic, offline inputs only. No capture, network or environment is read.
// These are venue fee rates; Bark adds 0 bps.

const ADDRESS = "11111111111111111111111111111111";
const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = (1n << 128n) - 1n;

function hexBytes(hex: string): number[] {
  return Array.from(Buffer.from(hex, "hex"));
}
function putLittleEndian(bytes: number[], value: bigint, width: number): void {
  let v = value;
  for (let i = 0; i < width; i += 1) { bytes.push(Number(v & 0xffn)); v >>= 8n; }
}

type TierRow = readonly [threshold: bigint, lp: bigint, protocol: bigint, creator: bigint];

/** FeeConfig bytes: tag, bump, admin, flat fees 10/20/30, two tier vectors, exotic fees 7/8/9. */
function feeConfigBytes(tiers: readonly TierRow[], stable: readonly TierRow[]): Uint8Array {
  const bytes = [...hexBytes(DISCRIMINATORS.feeConfigAccount), 254];
  for (let i = 0; i < 32; i += 1) bytes.push(i + 1);
  for (const v of [10n, 20n, 30n]) putLittleEndian(bytes, v, 8);
  for (const vector of [tiers, stable]) {
    putLittleEndian(bytes, BigInt(vector.length), 4);
    for (const [threshold, ...fees] of vector) {
      putLittleEndian(bytes, threshold, 16);
      for (const v of fees) putLittleEndian(bytes, v, 8);
    }
  }
  for (const v of [7n, 8n, 9n]) putLittleEndian(bytes, v, 8);
  return Uint8Array.from(bytes);
}

/** The first `length` bytes as a view whose parent buffer continues with 0xff bytes on both sides. */
function framed(bytes: Uint8Array, length: number): Uint8Array {
  const parent = new Uint8Array(length + 66).fill(0xff);
  parent.set(bytes.subarray(0, length), 1);
  return parent.subarray(1, 1 + length);
}

function same(bps: bigint): Fees {
  return { lpFeeBps: bps, protocolFeeBps: bps, creatorFeeBps: bps };
}

/** A decoded config with thresholds 0, 1,000 and 5,000 and fee rates 1, 2 and 3. */
function sortedConfig(): FeeConfigAccount {
  return decodeFeeConfig(ADDRESS, feeConfigBytes([[0n, 1n, 1n, 1n], [1_000n, 2n, 2n, 2n], [5_000n, 3n, 3n, 3n]], []));
}

/** The config with its tier vector or flat fees swapped for a hand-built value. */
function withTiers(feeTiers: unknown): FeeConfigAccount {
  return { ...sortedConfig(), feeTiers: feeTiers as FeeTier[] };
}

const BUY_TAG = hexBytes(V3_INSTRUCTIONS.buy_v3);

// Each value has a length or indexes, or both, but is not a Uint8Array.
const NOT_BYTES: readonly (readonly [label: string, value: unknown])[] = [
  ["hex string", V3_INSTRUCTIONS.buy_v3],
  ["number array", [...BUY_TAG, ...new Array(17).fill(1)]],
  ["array-like object", { length: 25, 0: 7, 1: 5 }],
  ["Int8Array", Int8Array.from(BUY_TAG)],
  ["Uint8ClampedArray", Uint8ClampedArray.from(BUY_TAG)],
  ["Uint16Array", Uint16Array.from(BUY_TAG)],
  ["ArrayBuffer", Uint8Array.from(BUY_TAG).buffer],
  ["DataView", new DataView(Uint8Array.from(BUY_TAG).buffer)],
  ["undefined", undefined],
  ["null", null],
  ["number", 7],
];

describe("pump v3 decoders refuse inputs that are not byte arrays", () => {
  it("a hex string or number array throws TypeError instead of decoding", () => {
    // On main the string read as another tag (null) and the array as buy_v3.
    assert.throws(() => identifyV3Instruction(V3_INSTRUCTIONS.buy_v3 as unknown as Uint8Array), {
      name: "TypeError", message: "pump v3: instruction data must be a Uint8Array",
    });
    assert.throws(() => identifyV3Instruction(BUY_TAG as unknown as Uint8Array), {
      name: "TypeError", message: "pump v3: instruction data must be a Uint8Array",
    });
  });

  it("every non-Uint8Array shape is refused by all three decoders", () => {
    for (const [label, value] of NOT_BYTES) {
      const data = value as Uint8Array;
      assert.throws(() => identifyV3Instruction(data), { name: "TypeError", message: "pump v3: instruction data must be a Uint8Array" }, label);
      assert.throws(() => decodeV3Instruction(data), { name: "TypeError", message: "pump v3: instruction data must be a Uint8Array" }, label);
      assert.throws(() => decodeFeeConfig(ADDRESS, data), { name: "TypeError", message: "pump fee config: account data must be a Uint8Array" }, label);
    }
  });

  it("Buffers and offset views still decode as before", () => {
    const sell = hexBytes(V3_INSTRUCTIONS.sell_v3);
    putLittleEndian(sell, 500n, 8);
    putLittleEndian(sell, U64_MAX, 8);
    assert.equal(identifyV3Instruction(Buffer.from(sell)), "sell_v3");
    assert.deepEqual(decodeV3Instruction(framed(Uint8Array.from(sell), sell.length)), { kind: "sell_v3", amount: 500n, minSolOutput: U64_MAX });
    assert.equal(identifyV3Instruction(new Uint8Array(7)), null);
    const config = decodeFeeConfig(ADDRESS, Buffer.from(feeConfigBytes([[0n, 1n, 2n, 3n]], [])));
    assert.deepEqual(config.feeTiers, [{ marketCapLamports: 0n, fees: { lpFeeBps: 1n, protocolFeeBps: 2n, creatorFeeBps: 3n } }]);
  });
});

describe("decodeFeeConfig names the field a truncation cuts", () => {
  // Two fee tiers, one stable tier: 65+4+80+4+40+24 = 217 bytes.
  const full = feeConfigBytes([[0n, 1n, 1n, 1n], [U128_MAX, U64_MAX, U64_MAX, U64_MAX]], [[42n, 4n, 5n, 6n]]);

  function expected(length: number): string {
    if (length < 65) return "pump fee config: truncated account";
    if (length < 69) return "pump fee config: truncated tier count";
    if (length < 149) return "pump fee config: truncated tier";
    if (length < 153) return "pump fee config: truncated tier count";
    if (length < 193) return "pump fee config: truncated tier";
    return "pump fee config: truncated exoticFlatFees";
  }

  it("each cut length throws a plain Error naming the cut field", () => {
    assert.equal(full.length, 217);
    for (let length = 0; length < full.length; length += 1) {
      // Requiring name "Error" also rules out a TypeError from reading a missing byte.
      assert.throws(() => decodeFeeConfig(ADDRESS, framed(full, length)), { name: "Error", message: expected(length) }, "length " + length);
    }
  });

  it("the full account inside a larger buffer decodes exactly", () => {
    const config = decodeFeeConfig(ADDRESS, framed(full, full.length));
    assert.deepEqual(config.flatFees, { lpFeeBps: 10n, protocolFeeBps: 20n, creatorFeeBps: 30n });
    assert.deepEqual(config.feeTiers, [
      { marketCapLamports: 0n, fees: same(1n) },
      { marketCapLamports: U128_MAX, fees: same(U64_MAX) },
    ]);
    assert.deepEqual(config.stableFeeTiers, [{ marketCapLamports: 42n, fees: { lpFeeBps: 4n, protocolFeeBps: 5n, creatorFeeBps: 6n } }]);
    assert.deepEqual(config.exoticFlatFees, { lpFeeBps: 7n, protocolFeeBps: 8n, creatorFeeBps: 9n });
    assert.equal(config.layout, undefined);
  });
});

describe("selectFeeTier refuses inputs outside the program's types", () => {
  it("a negative or oversized market cap throws RangeError", () => {
    const config = sortedConfig();
    // Before the guard -1n fell below the first threshold and was priced at the flat fees.
    for (const cap of [-1n, -U128_MAX, U128_MAX + 1n, 1n << 200n]) {
      assert.throws(() => selectFeeTier(config, cap), { name: "RangeError", message: /^pump fee config: market cap is outside the u128 range$/ }, String(cap));
    }
    assert.deepEqual(selectFeeTier(config, 0n), same(1n));
    assert.deepEqual(selectFeeTier(config, U128_MAX), same(3n));
  });

  it("a market cap that is not a bigint throws TypeError", () => {
    const config = sortedConfig();
    for (const cap of [1_000, -1, 1.5, Number.NaN, "1000", null, undefined, Object(1_000n), [1_000n]]) {
      assert.throws(() => selectFeeTier(config, cap as unknown as bigint), { name: "TypeError", message: "pump fee config: market cap must be a bigint" }, String(cap));
    }
  });

  it("malformed tier vectors and thresholds are refused, not compared loosely", () => {
    const tier = (marketCapLamports: unknown): unknown => ({ marketCapLamports, fees: same(2n) });
    const good = { marketCapLamports: 0n, fees: same(1n) };
    // On main a number or string threshold compared loosely and still picked a tier.
    const cases: readonly (readonly [label: string, tiers: unknown, name: string, message: string])[] = [
      ["undefined vector", undefined, "TypeError", "pump fee config: feeTiers must be an array"],
      ["array-like vector", { length: 1, 0: good }, "TypeError", "pump fee config: feeTiers must be an array"],
      ["null tier", [good, null], "TypeError", "pump fee config: feeTiers[1] is not a tier"],
      ["hole", [good, , tier(1_000n)], "TypeError", "pump fee config: feeTiers[1] is not a tier"],
      ["number threshold", [good, tier(1_000)], "TypeError", "pump fee config: feeTiers[1].marketCapLamports must be a bigint"],
      ["string threshold", [good, tier("1000")], "TypeError", "pump fee config: feeTiers[1].marketCapLamports must be a bigint"],
      ["missing threshold", [tier(undefined)], "TypeError", "pump fee config: feeTiers[0].marketCapLamports must be a bigint"],
      ["negative threshold", [good, tier(-1n)], "RangeError", "pump fee config: feeTiers[1].marketCapLamports is outside the u128 range"],
      ["oversized threshold", [good, tier(U128_MAX + 1n)], "RangeError", "pump fee config: feeTiers[1].marketCapLamports is outside the u128 range"],
    ];
    for (const [label, tiers, name, message] of cases) {
      for (const cap of [0n, 1_000n, U128_MAX]) {
        assert.throws(() => selectFeeTier(withTiers(tiers), cap), { name, message }, label + " at " + cap);
      }
    }
    // The empty-vector refusal keeps its message and type.
    assert.throws(() => selectFeeTier(withTiers([]), 0n), { name: "Error", message: "pump fee config: no fee tiers" });
  });

  it("missing or out-of-range fee rates are refused instead of returned", () => {
    const good = { marketCapLamports: 0n, fees: same(1n) };
    const fees = (fee: unknown): unknown => [good, { marketCapLamports: 1_000n, fees: fee }];
    const cases: readonly (readonly [label: string, config: FeeConfigAccount, name: string, message: string])[] = [
      ["missing fees", withTiers(fees(undefined)), "TypeError", "pump fee config: feeTiers[1].fees is missing"],
      ["number rate", withTiers(fees({ ...same(2n), lpFeeBps: 2 })), "TypeError", "pump fee config: feeTiers[1].fees.lpFeeBps must be a bigint"],
      ["missing rate", withTiers(fees({ lpFeeBps: 2n, protocolFeeBps: 2n })), "TypeError", "pump fee config: feeTiers[1].fees.creatorFeeBps must be a bigint"],
      ["negative rate", withTiers(fees({ ...same(2n), protocolFeeBps: -1n })), "RangeError", "pump fee config: feeTiers[1].fees.protocolFeeBps is outside the u64 range"],
      ["oversized rate", withTiers(fees({ ...same(2n), creatorFeeBps: U64_MAX + 1n })), "RangeError", "pump fee config: feeTiers[1].fees.creatorFeeBps is outside the u64 range"],
      ["null flat fees", { ...sortedConfig(), flatFees: null as unknown as Fees }, "TypeError", "pump fee config: flatFees is missing"],
      ["string flat rate", { ...sortedConfig(), flatFees: { ...same(1n), lpFeeBps: "10" as unknown as bigint } }, "TypeError", "pump fee config: flatFees.lpFeeBps must be a bigint"],
    ];
    // Checked up front, so the result never depends on which tier the cap reaches.
    for (const [label, config, name, message] of cases) {
      for (const cap of [0n, 999n, 1_000n, U128_MAX]) {
        assert.throws(() => selectFeeTier(config, cap), { name, message }, label + " at " + cap);
      }
    }
  });

  it("well-formed configs select exactly as before, in account order", () => {
    const config = sortedConfig();
    assert.equal(selectFeeTier(config, 999n), config.feeTiers[0]?.fees);
    assert.deepEqual(selectFeeTier(config, 1_000n), same(2n));
    assert.deepEqual(selectFeeTier(config, 4_999n), same(2n));
    assert.deepEqual(selectFeeTier(config, 5_000n), same(3n));
    // Rates at the u64 edge and a u128 threshold are valid program values.
    const edge = withTiers([{ marketCapLamports: 0n, fees: same(0n) }, { marketCapLamports: U128_MAX, fees: same(U64_MAX) }]);
    assert.deepEqual(selectFeeTier(edge, U128_MAX - 1n), same(0n));
    assert.deepEqual(selectFeeTier(edge, U128_MAX), same(U64_MAX));
    // Below the first threshold the flat fees apply, as test/v3.test.ts pins.
    assert.deepEqual(selectFeeTier(withTiers([{ marketCapLamports: 1_000n, fees: same(4n) }]), 999n), { lpFeeBps: 10n, protocolFeeBps: 20n, creatorFeeBps: 30n });
    // Order is not refused: the program scans backwards, so 1,000 wins at 5,000 (v3-fee-fidelity pins it).
    const unsorted = withTiers([{ marketCapLamports: 0n, fees: same(1n) }, { marketCapLamports: 5_000n, fees: same(2n) }, { marketCapLamports: 1_000n, fees: same(3n) }]);
    assert.deepEqual(selectFeeTier(unsorted, 5_000n), same(3n));
  });
});
