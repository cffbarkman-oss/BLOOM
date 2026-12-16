import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PublicKey } from "@bark/solana";
import { feeBreakdown, initialCurveState, marketCapQuote, type CurveState } from "../src/curve.js";
import { DISCRIMINATORS } from "../src/programs.js";
import { decodeFeeConfig, selectFeeTier, type FeeConfigAccount, type FeeTier, type Fees } from "../src/v3.js";

/**
 * Fee-tier selection and rounding fidelity against pump.fun's published rule.
 *
 * Reference: pump-fun/pump-public-docs at 639b87fb45c3adeffa6f7c4a1bf0cb85e392bf22 (the commit
 * pinned in phase-a/launchpad/research/REPOSITORY-PINS.json), docs/FEE_PROGRAM_README.md
 * (sha256 c03c0cc79970456f9af1a54283d56bf8f752667dd95511640f42a4fb743cd72d): calculateFeeTier,
 * marked "rust reference: pump-fees-math::calculate_fee_tier()", and bondingCurveMarketCap.
 *
 * - The market cap is floor(virtual quote x mint supply / virtual tokens) and refuses zero
 *   virtual tokens. marketCapQuote computes it with the curve's token total supply.
 * - At or above the first tier's threshold the program scans the tier vector from the end and
 *   charges the first tier whose threshold is at or below the market cap: account order decides,
 *   not threshold size.
 * - Fee lamports round up per component (feeBreakdown, pinned to an on-chain trade in curve.ts).
 *
 * Below the first tier's threshold the program charges the first tier; selectFeeTier still
 * returns flatFees there because test/v3.test.ts pins that, and that file is outside this item.
 * Both recorded accounts start at threshold 0, so no recorded market cap reaches that case.
 *
 * Recorded inputs: the two mainnet FeeConfig accounts in fixtures/ (captured 2026-11-20). All
 * other accounts and curve states are synthetic. Offline. These are venue fees; Bark adds 0 bps.
 */

const dir = join(process.cwd(), "packages/pumpfun/test/fixtures");
const ADDRESS = "11111111111111111111111111111111";
const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = (1n << 128n) - 1n;

function recorded(name: string): FeeConfigAccount {
  const json = JSON.parse(readFileSync(join(dir, name), "utf8")) as { meta: { address: string }; dataBase64: string };
  return decodeFeeConfig(new PublicKey(json.meta.address), Buffer.from(json.dataBase64, "base64"));
}

const tiered = recorded("feecfg-tiered.json");
const flat = recorded("feecfg-flat.json");

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}
function putU32(bytes: number[], value: number): void {
  for (let i = 0; i < 4; i += 1) bytes.push((value >>> (i * 8)) & 0xff);
}
function putLittleEndian(bytes: number[], value: bigint, width: number): void {
  let v = value;
  for (let i = 0; i < width; i += 1) { bytes.push(Number(v & 0xffn)); v >>= 8n; }
}

type SyntheticTier = { threshold: bigint; fees: readonly [bigint, bigint, bigint] };

/** Flat fees 10/20/30 differ from every synthetic tier, so a flat answer is never mistaken for one. */
function syntheticConfig(tiers: SyntheticTier[]): FeeConfigAccount {
  const bytes = [...hexBytes(DISCRIMINATORS.feeConfigAccount), 255];
  for (let i = 0; i < 32; i += 1) bytes.push(i + 1);
  for (const v of [10n, 20n, 30n]) putLittleEndian(bytes, v, 8);
  putU32(bytes, tiers.length);
  for (const tier of tiers) {
    putLittleEndian(bytes, tier.threshold, 16);
    for (const v of tier.fees) putLittleEndian(bytes, v, 8);
  }
  putU32(bytes, 0);
  for (const v of [7n, 8n, 9n]) putLittleEndian(bytes, v, 8);
  return decodeFeeConfig(ADDRESS, Uint8Array.from(bytes));
}

function same(bps: bigint): Fees {
  return { lpFeeBps: bps, protocolFeeBps: bps, creatorFeeBps: bps };
}
function rates(fees: Fees): { protocolFeeBps: number; creatorFeeBps: number } {
  return { protocolFeeBps: Number(fees.protocolFeeBps), creatorFeeBps: Number(fees.creatorFeeBps) };
}

const FIRST_TIER: Fees = { lpFeeBps: 2n, protocolFeeBps: 93n, creatorFeeBps: 30n };
const SECOND_TIER: Fees = { lpFeeBps: 20n, protocolFeeBps: 5n, creatorFeeBps: 95n };
const LAST_TIER: Fees = { lpFeeBps: 20n, protocolFeeBps: 5n, creatorFeeBps: 5n };
const CURVE_TIER: Fees = { lpFeeBps: 0n, protocolFeeBps: 95n, creatorFeeBps: 30n };

test("each recorded tier edge selects that tier, one lamport below selects the previous tier", () => {
  const tiers = tiered.feeTiers;
  assert.equal(tiers.length, 25);
  for (let i = 0; i < tiers.length; i += 1) {
    const tier = tiers[i] as FeeTier;
    const edge = tier.marketCapLamports;
    const nextEdge = tiers[i + 1]?.marketCapLamports ?? U128_MAX + 1n;
    assert.deepEqual(selectFeeTier(tiered, edge), tier.fees, "at " + edge);
    assert.deepEqual(selectFeeTier(tiered, edge + 1n), tier.fees, "above " + edge);
    assert.deepEqual(selectFeeTier(tiered, nextEdge - 1n), tier.fees, "under " + nextEdge);
    if (i > 0) {
      const previous = tiers[i - 1] as FeeTier;
      // Neighbouring tiers differ, so each check below tells them apart.
      assert.notDeepEqual(previous.fees, tier.fees);
      assert.deepEqual(selectFeeTier(tiered, edge - 1n), previous.fees, "below " + edge);
    }
  }
  // The first and last steps, written out: 420 SOL and 98,240 SOL.
  assert.deepEqual(selectFeeTier(tiered, 419_999_999_999n), FIRST_TIER);
  assert.deepEqual(selectFeeTier(tiered, 420_000_000_000n), SECOND_TIER);
  assert.deepEqual(selectFeeTier(tiered, 98_239_999_999_999n), { lpFeeBps: 20n, protocolFeeBps: 5n, creatorFeeBps: 8n });
  assert.deepEqual(selectFeeTier(tiered, 98_240_000_000_000n), LAST_TIER);
});

test("market cap zero and the u128 maximum select the first and last tiers", () => {
  assert.deepEqual(selectFeeTier(tiered, 0n), FIRST_TIER);
  assert.deepEqual(selectFeeTier(tiered, U128_MAX), LAST_TIER);
  assert.equal(flat.feeTiers.length, 1);
  for (const cap of [0n, 1n, U128_MAX]) assert.deepEqual(selectFeeTier(flat, cap), CURVE_TIER);

  // A top threshold of u128::MAX and u64::MAX rates decode exactly and select at the very edge.
  const config = syntheticConfig([
    { threshold: 0n, fees: [1n, 1n, 1n] },
    { threshold: U128_MAX, fees: [U64_MAX, U64_MAX, U64_MAX] },
  ]);
  assert.equal(config.feeTiers[1]?.marketCapLamports, U128_MAX);
  assert.deepEqual(selectFeeTier(config, U128_MAX - 1n), same(1n));
  assert.deepEqual(selectFeeTier(config, U128_MAX), same(U64_MAX));
});

test("the floored market cap keeps a fractional cap just under an edge in the lower tier", () => {
  // Synthetic reserves: virtual tokens are three times the supply, so the cap is vQ / 3.
  const state = (virtualQuoteReserves: bigint, virtualTokenReserves = 3_000_000_000_000_000n): CurveState => ({
    virtualQuoteReserves,
    virtualTokenReserves,
    realTokenReserves: 0n,
    realQuoteReserves: 0n,
    tokenTotalSupply: 1_000_000_000_000_000n,
    complete: false,
  });
  // 1,259,999,999,999 / 3 = 419,999,999,999.67: floored, it stays under the 420 SOL edge.
  // Rounding up would reach the edge and charge the second tier instead.
  assert.equal(marketCapQuote(state(1_259_999_999_999n)), 419_999_999_999n);
  assert.deepEqual(selectFeeTier(tiered, marketCapQuote(state(1_259_999_999_999n))), FIRST_TIER);
  assert.equal(marketCapQuote(state(1_260_000_000_000n)), 420_000_000_000n);
  assert.deepEqual(selectFeeTier(tiered, marketCapQuote(state(1_260_000_000_000n))), SECOND_TIER);
  assert.equal(marketCapQuote(state(1_260_000_000_001n)), 420_000_000_000n);
  assert.deepEqual(selectFeeTier(tiered, marketCapQuote(state(1_260_000_000_001n))), SECOND_TIER);

  // The launch state: 30 SOL x 1bn / 1,073m tokens = 27,958,993,476.2 lamports, floored.
  assert.equal(marketCapQuote(initialCurveState()), 27_958_993_476n);
  // The published formula refuses zero virtual tokens; so does this.
  assert.throws(() => marketCapQuote(state(1n, 0n)), /Division by zero/);
});

test("fee lamports round up per component on the selected tier", () => {
  const curveFees = selectFeeTier(flat, marketCapQuote(initialCurveState()));
  assert.deepEqual(curveFees, CURVE_TIER);
  // These are venue fees: lp, protocol and creator. There is no Bark share to add.
  assert.deepEqual(Object.keys(curveFees).sort(), ["creatorFeeBps", "lpFeeBps", "protocolFeeBps"]);
  const curve = rates(curveFees);
  // The on-chain pair from curve.ts: 1,559,679,685 lamports at 95 and 30 bps.
  assert.deepEqual(feeBreakdown(1_559_679_685n, curve), { protocol: 14_816_958n, creator: 4_679_040n, total: 19_495_998n });
  assert.deepEqual(feeBreakdown(U64_MAX, curve), {
    protocol: 175_244_068_700_240_741n,
    creator: 55_340_232_221_128_655n,
    total: 230_584_300_921_369_396n,
  });

  // The 420 SOL tier (5 protocol, 95 creator): 2,000 lamports is exact, one lamport more rounds both up.
  const step = rates(selectFeeTier(tiered, 420_000_000_000n));
  assert.deepEqual(feeBreakdown(0n, step), { protocol: 0n, creator: 0n, total: 0n });
  assert.deepEqual(feeBreakdown(1n, step), { protocol: 1n, creator: 1n, total: 2n });
  assert.deepEqual(feeBreakdown(2_000n, step), { protocol: 1n, creator: 19n, total: 20n });
  assert.deepEqual(feeBreakdown(2_001n, step), { protocol: 2n, creator: 20n, total: 22n });
});

test("a zero-fee tier charges nothing at any amount", () => {
  const config = syntheticConfig([
    { threshold: 0n, fees: [2n, 93n, 30n] },
    { threshold: 1_000n, fees: [0n, 0n, 0n] },
  ]);
  assert.deepEqual(selectFeeTier(config, 999n), FIRST_TIER);
  const zero = selectFeeTier(config, 1_000n);
  assert.deepEqual(zero, same(0n));
  for (const amount of [0n, 1n, 9_999n, 10_000n, U64_MAX]) {
    assert.deepEqual(feeBreakdown(amount, rates(zero)), { protocol: 0n, creator: 0n, total: 0n });
  }
});

test("repeated thresholds resolve to the later tier in account order", () => {
  const config = syntheticConfig([
    { threshold: 0n, fees: [1n, 1n, 1n] },
    { threshold: 1_000n, fees: [2n, 2n, 2n] },
    { threshold: 1_000n, fees: [3n, 3n, 3n] },
    { threshold: 5_000n, fees: [4n, 4n, 4n] },
  ]);
  assert.deepEqual(selectFeeTier(config, 999n), same(1n));
  assert.deepEqual(selectFeeTier(config, 1_000n), same(3n));
  assert.deepEqual(selectFeeTier(config, 4_999n), same(3n));
  assert.deepEqual(selectFeeTier(config, 5_000n), same(4n));
});

test("an unsorted tier vector is scanned backwards in account order, like the program", () => {
  const config = syntheticConfig([
    { threshold: 0n, fees: [1n, 1n, 1n] },
    { threshold: 5_000n, fees: [2n, 2n, 2n] },
    { threshold: 1_000n, fees: [3n, 3n, 3n] },
  ]);
  assert.deepEqual(selectFeeTier(config, 999n), same(1n));
  assert.deepEqual(selectFeeTier(config, 1_000n), same(3n));
  // The 5,000 tier sits before the 1,000 tier, so the backward scan reaches 1,000 first.
  assert.deepEqual(selectFeeTier(config, 5_000n), same(3n));
  assert.deepEqual(selectFeeTier(config, U128_MAX), same(3n));
});

test("an empty tier vector is refused instead of priced at the flat fees", () => {
  const config = syntheticConfig([]);
  assert.equal(config.feeTiers.length, 0);
  for (const cap of [0n, 1n, U128_MAX]) {
    assert.throws(() => selectFeeTier(config, cap), { message: "pump fee config: no fee tiers" });
  }
});
