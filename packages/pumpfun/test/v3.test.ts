import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PublicKey } from "@bark/solana";
import {
  V3_INSTRUCTIONS,
  decodeFeeConfig,
  decodeV3Instruction,
  identifyV3Instruction,
  selectFeeTier,
} from "../src/v3.js";
import { DISCRIMINATORS } from "../src/programs.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}
function putU64(bytes: number[], value: bigint): void {
  let v = value;
  for (let i = 0; i < 8; i += 1) { bytes.push(Number(v & 0xffn)); v >>= 8n; }
}
function putU32(bytes: number[], value: number): void {
  for (let i = 0; i < 4; i += 1) bytes.push((value >>> (i * 8)) & 0xff);
}
function putU128(bytes: number[], value: bigint): void {
  let v = value;
  for (let i = 0; i < 16; i += 1) { bytes.push(Number(v & 0xffn)); v >>= 8n; }
}

test("v3 instructions are identified by the IDL's discriminators", () => {
  for (const [name, hex] of Object.entries(V3_INSTRUCTIONS)) {
    const data = Uint8Array.from([...hexBytes(hex), ...new Array(40).fill(0)]);
    assert.equal(identifyV3Instruction(data), name);
  }
  assert.equal(identifyV3Instruction(Uint8Array.from(hexBytes("66063d1201daebea"))), null);
});

test("buy_v3 and sell_v3 decode their two amounts", () => {
  const buy = [...hexBytes(V3_INSTRUCTIONS.buy_v3)];
  putU64(buy, 1_000n);
  putU64(buy, 2_500n);
  buy.push(1);
  const decodedBuy = decodeV3Instruction(Uint8Array.from(buy));
  assert.deepEqual(decodedBuy, { kind: "buy_v3", amount: 1_000n, maxSolCost: 2_500n, partialFillRaw: 1 });
  const sell = [...hexBytes(V3_INSTRUCTIONS.sell_v3)];
  putU64(sell, 500n);
  putU64(sell, 900n);
  assert.deepEqual(decodeV3Instruction(Uint8Array.from(sell)), { kind: "sell_v3", amount: 500n, minSolOutput: 900n });
});

test("multi_hop_curve_swap carries its hop_fees bytes", () => {
  const data = [...hexBytes(V3_INSTRUCTIONS.multi_hop_curve_swap)];
  putU64(data, 77n);
  putU32(data, 3);
  data.push(9, 8, 7);
  assert.deepEqual(decodeV3Instruction(Uint8Array.from(data)), {
    kind: "multi_hop_curve_swap",
    amountIn: 77n,
    hopFees: Uint8Array.from([9, 8, 7]),
  });
});

test("a truncated v3 instruction is refused", () => {
  assert.throws(() => decodeV3Instruction(Uint8Array.from(hexBytes(V3_INSTRUCTIONS.sell_v3))), /truncated/);
});

type SyntheticFeeTier = { threshold: bigint; lp: bigint; protocol: bigint; creator: bigint };
function buildFeeConfig(tiers: SyntheticFeeTier[], stable: SyntheticFeeTier[] = []): Uint8Array {
  const bytes = [...hexBytes(DISCRIMINATORS.feeConfigAccount), 255];
  for (let i = 0; i < 32; i += 1) bytes.push(i + 1);
  putU64(bytes, 10n); putU64(bytes, 20n); putU64(bytes, 30n);
  for (const vector of [tiers, stable]) {
    putU32(bytes, vector.length);
    for (const tier of vector) {
      putU128(bytes, tier.threshold);
      putU64(bytes, tier.lp); putU64(bytes, tier.protocol); putU64(bytes, tier.creator);
    }
  }
  putU64(bytes, 1n); putU64(bytes, 2n); putU64(bytes, 3n);
  return Uint8Array.from(bytes);
}

test("FeeConfig decodes its tiers and picks the one that applies", () => {
  const data = buildFeeConfig([
    { threshold: 1_000n, lp: 5n, protocol: 25n, creator: 5n },
    { threshold: 50_000n, lp: 1n, protocol: 5n, creator: 0n },
  ]);
  const config = decodeFeeConfig(new PublicKey("11111111111111111111111111111111"), data);
  assert.equal(config.feeTiers.length, 2);
  assert.deepEqual(config.flatFees, { lpFeeBps: 10n, protocolFeeBps: 20n, creatorFeeBps: 30n });
  assert.deepEqual(selectFeeTier(config, 500n), config.flatFees);
  assert.deepEqual(selectFeeTier(config, 1_000n), { lpFeeBps: 5n, protocolFeeBps: 25n, creatorFeeBps: 5n });
  assert.deepEqual(selectFeeTier(config, 99_999n), { lpFeeBps: 1n, protocolFeeBps: 5n, creatorFeeBps: 0n });
});

test("a wrong discriminator is refused", () => {
  const data = buildFeeConfig([]);
  data[0] = 0;
  assert.throws(() => decodeFeeConfig(new PublicKey("11111111111111111111111111111111"), data), /Not a pump.fun FeeConfig/);
});

const lengthFixture = JSON.parse(readFileSync("packages/pumpfun/test/fixtures/v3-lengths.synthetic.json", "utf8")) as {
  synthetic: true;
  hopFees: { empty: number[]; ordinary: number[]; acceptedLimit: number };
  feeTiers: { acceptedLimit: number; tierBytes: number };
  u32Boundaries: number[];
};

test("AUD-070: V3 and fee tier length fields are unsigned and respect decoder bounds", () => {
  assert.equal(lengthFixture.synthetic, true);
  for (const count of [lengthFixture.hopFees.acceptedLimit + 1, ...lengthFixture.u32Boundaries]) {
    const data = [...hexBytes(V3_INSTRUCTIONS.multi_hop_curve_swap)];
    putU64(data, 77n);
    putU32(data, count);
    assert.throws(() => decodeV3Instruction(Uint8Array.from(data)), {
      message: "pump v3: implausible hop_fees length " + count,
    });
  }
  const address = "11111111111111111111111111111111";
  for (const offset of [65, 69]) {
    for (const count of [lengthFixture.feeTiers.acceptedLimit + 1, ...lengthFixture.u32Boundaries]) {
      const account = buildFeeConfig([]);
      new DataView(account.buffer, account.byteOffset, account.byteLength).setUint32(offset, count, true);
      assert.throws(() => decodeFeeConfig(address, account), {
        message: "pump fee config: implausible tier count " + count,
      });
    }
  }
});

test("AUD-070: vector decoding is bounded by the supplied byte view", () => {
  const address = "11111111111111111111111111111111";
  for (const fees of [lengthFixture.hopFees.empty, lengthFixture.hopFees.ordinary,
    Array.from({ length: lengthFixture.hopFees.acceptedLimit }, () => 3)]) {
    const data = [...hexBytes(V3_INSTRUCTIONS.multi_hop_curve_swap)];
    putU64(data, 77n);
    putU32(data, fees.length);
    const view = Uint8Array.from([0, ...data, ...fees, 0]).subarray(1, 1 + data.length + fees.length);
    assert.deepEqual(decodeV3Instruction(view), {
      kind: "multi_hop_curve_swap", amountIn: 77n, hopFees: Uint8Array.from(fees),
    });
    assert.throws(() => decodeV3Instruction(view.subarray(0, 19)), /truncated hop_fees length/);
    if (fees.length > 0) assert.throws(() => decodeV3Instruction(view.subarray(0, -1)), /truncated hop_fees/);
  }
  const tiers = Array.from({ length: lengthFixture.feeTiers.acceptedLimit }, (_, i) => ({
    threshold: BigInt(i), lp: 1n, protocol: 2n, creator: 3n,
  }));
  const account = buildFeeConfig(tiers, tiers);
  const view = Uint8Array.from([0, ...account, 0]).subarray(1, 1 + account.length);
  const decoded = decodeFeeConfig(address, view);
  assert.equal(decoded.feeTiers.length, tiers.length);
  assert.equal(decoded.stableFeeTiers.length, tiers.length);
  assert.deepEqual(decoded.feeTiers, decoded.stableFeeTiers);
  assert.throws(() => decodeFeeConfig(address, view.subarray(0, 69 + tiers.length * lengthFixture.feeTiers.tierBytes - 1)), /truncated tier/);
  assert.throws(() => decodeFeeConfig(address, view.subarray(0, -1)), /truncated/);
});
