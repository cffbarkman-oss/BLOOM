import { PublicKey } from "@bark/solana";
import { DISCRIMINATORS } from "./programs.js";
import { extensionMetadata, type ExtendedLayout } from "./layout.js";

/**
 * pump.fun v3 instructions and the fee-tier account, from the 4.3.1 IDL.
 *
 * Discriminators are the IDL's own bytes, not recovered from logs. The OptionBool field of buy_v3
 * and buy_exact_quote_in_v3 is carried as a raw byte because its enum encoding is not stated in the
 * IDL; guessing 0/1/2 would be a made-up mapping. decodeFeeConfig carries the tiers so a caller can
 * price a trade in the quote mint instead of applying the flat rate.
 */

export type PumpV3Name =
  | "buy_v3"
  | "sell_v3"
  | "buy_exact_quote_in_v3"
  | "multi_hop_curve_swap"
  | "claim_cashback"
  | "claim_cashback_v2";

export const V3_INSTRUCTIONS: Record<PumpV3Name, string> = {
  buy_v3: "07051dc4f5176550",
  sell_v3: "1c92de7726c469d5",
  buy_exact_quote_in_v3: "e1f7501ed5b38488",
  multi_hop_curve_swap: "e19a7516d756f667",
  claim_cashback: "253a237ebe35e4c5",
  claim_cashback_v2: "7af3cc415e741d37",
};

const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = (1n << 128n) - 1n;

/**
 * Refuses any input that is not a byte array before a decoder indexes it. A string or a plain
 * number array also has a length and indexes, so without this a hex string would read as a
 * different tag and an array of numbers would decode as an instruction. A Node Buffer is a
 * Uint8Array and passes.
 */
function requireBytes(data: unknown, what: string): asserts data is Uint8Array {
  if (!(data instanceof Uint8Array)) throw new TypeError(what + " must be a Uint8Array");
}

function hexOf(data: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += (data[offset + i] as number).toString(16).padStart(2, "0");
  return out;
}

export function identifyV3Instruction(data: Uint8Array): PumpV3Name | null {
  requireBytes(data, "pump v3: instruction data");
  if (data.length < 8) return null;
  const tag = hexOf(data, 0, 8);
  for (const [name, hex] of Object.entries(V3_INSTRUCTIONS)) {
    if (tag === hex) return name as PumpV3Name;
  }
  return null;
}

/** Reads a little-endian u64 at an offset; throws when the buffer is too short. */
function readU64(data: Uint8Array, offset: number, what: string): bigint {
  if (data.length < offset + 8) throw new Error("pump v3: truncated " + what);
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

export type PumpV3Args = (
  | { kind: "buy_v3"; amount: bigint; maxSolCost: bigint; partialFillRaw: number | null }
  | { kind: "sell_v3"; amount: bigint; minSolOutput: bigint }
  | { kind: "buy_exact_quote_in_v3"; spendableQuoteIn: bigint; minTokensOut: bigint; partialFillRaw: number | null }
  | { kind: "multi_hop_curve_swap"; amountIn: bigint; hopFees: Uint8Array }
  | { kind: "claim_cashback" } | { kind: "claim_cashback_v2" }
) & ExtendedLayout;

export function decodeV3Instruction(data: Uint8Array): PumpV3Args {
  requireBytes(data, "pump v3: instruction data");
  const kind = identifyV3Instruction(data);
  if (kind === null) throw new Error("Not a pump.fun v3 instruction");
  if (kind === "claim_cashback" || kind === "claim_cashback_v2") return { kind, ...extensionMetadata(data.subarray(8)) };
  if (kind === "sell_v3") return { kind, amount: readU64(data, 8, "amount"), minSolOutput: readU64(data, 16, "minSolOutput"), ...extensionMetadata(data.subarray(24)) };
  if (kind === "buy_v3") {
    return { kind, amount: readU64(data, 8, "amount"), maxSolCost: readU64(data, 16, "maxSolCost"), partialFillRaw: data.length > 24 ? (data[24] as number) : null, ...extensionMetadata(data.subarray(25)) };
  }
  if (kind === "buy_exact_quote_in_v3") {
    return { kind, spendableQuoteIn: readU64(data, 8, "spendableQuoteIn"), minTokensOut: readU64(data, 16, "minTokensOut"), partialFillRaw: data.length > 24 ? (data[24] as number) : null, ...extensionMetadata(data.subarray(25)) };
  }
  // multi_hop_curve_swap: u64 amount_in followed by bytes (u32 length prefix, then that many bytes)
  const amountIn = readU64(data, 8, "amountIn");
  if (data.length < 20) throw new Error("pump v3: truncated hop_fees length");
  const len = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(16, true);
  if (len > 64) throw new Error("pump v3: implausible hop_fees length " + len);
  if (len > data.length - 20) throw new Error("pump v3: truncated hop_fees");
  return { kind: "multi_hop_curve_swap", amountIn, hopFees: Uint8Array.from(data.subarray(20, 20 + len)),
    ...extensionMetadata(data.subarray(20 + len)) };
}

export interface Fees {
  lpFeeBps: bigint;
  protocolFeeBps: bigint;
  creatorFeeBps: bigint;
}

export interface FeeTier {
  marketCapLamports: bigint;
  fees: Fees;
}

export interface FeeConfigAccount extends ExtendedLayout {
  address: PublicKey;
  admin: PublicKey;
  flatFees: Fees;
  feeTiers: FeeTier[];
  stableFeeTiers: FeeTier[];
  exoticFlatFees: Fees;
}

function readPubkey(data: Uint8Array, offset: number): PublicKey {
  return new PublicKey(data.slice(offset, offset + 32));
}

function readFees(data: Uint8Array, offset: number): Fees {
  return { lpFeeBps: readU64(data, offset, "lpFeeBps"), protocolFeeBps: readU64(data, offset + 8, "protocolFeeBps"), creatorFeeBps: readU64(data, offset + 16, "creatorFeeBps") };
}

function readTiers(data: Uint8Array, offset: number): { tiers: FeeTier[]; next: number } {
  if (data.length < offset + 4) throw new Error("pump fee config: truncated tier count");
  const count = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset, true);
  if (count > 32) throw new Error("pump fee config: implausible tier count " + count);
  let cursor = offset + 4;
  if (count > Math.floor((data.length - cursor) / 40)) throw new Error("pump fee config: truncated tier");
  const tiers: FeeTier[] = [];
  for (let i = 0; i < count; i += 1) {
    let threshold = 0n;
    for (let b = 15; b >= 0; b -= 1) threshold = (threshold << 8n) | BigInt(data[cursor + b] as number);
    tiers.push({ marketCapLamports: threshold, fees: readFees(data, cursor + 16) });
    cursor += 40;
  }
  return { tiers, next: cursor };
}

export function decodeFeeConfig(address: PublicKey | string, data: Uint8Array): FeeConfigAccount {
  requireBytes(data, "pump fee config: account data");
  if (data.length < 8 + 1 + 32 + 24) throw new Error("pump fee config: truncated account");
  if (hexOf(data, 0, 8) !== DISCRIMINATORS.feeConfigAccount) throw new Error("Not a pump.fun FeeConfig account");
  const admin = readPubkey(data, 9);
  const flatFees = readFees(data, 41);
  const first = readTiers(data, 65);
  const second = readTiers(data, first.next);
  // Checked here so the error names this field; readU64 alone would report a "pump v3" cut.
  if (data.length < second.next + 24) throw new Error("pump fee config: truncated exoticFlatFees");
  const exoticFlatFees = readFees(data, second.next);
  return { address: new PublicKey(address), admin, flatFees, feeTiers: first.tiers, stableFeeTiers: second.tiers, exoticFlatFees,
    ...extensionMetadata(data.subarray(second.next + 24)) };
}

/**
 * The tier pump.fun charges at a market cap, following the program's published rule
 * (pump-public-docs 639b87fb, docs/FEE_PROGRAM_README.md, calculateFeeTier, "rust reference:
 * pump-fees-math::calculate_fee_tier()"): scan the tiers from the end of the account and take the
 * first whose threshold is at or below the market cap. Account order decides, so a repeated
 * threshold resolves to its later tier and an unsorted vector is read the way the program reads it.
 * Pass the program's floored market cap (marketCapQuote for a curve).
 *
 * An empty vector is refused: the program has no tier to charge. Below the first tier's threshold
 * the program charges the first tier, but this still returns flatFees there (test/v3.test.ts pins
 * it); every recorded config starts at threshold 0, where the two agree.
 *
 * Values outside the program's types are refused, never priced. A market cap must be a u128
 * bigint: TypeError for any other type, RangeError for a negative or oversized value. feeTiers must
 * be a non-empty array of tiers with u128 bigint thresholds, and flatFees and every tier's fees must
 * hold u64 bigint rates. Everything is checked before selection, so the answer never depends on
 * which tier the cap reaches. Without this a hand-built config could compare a number or string
 * threshold loosely, skip a missing one, or return missing fees that a caller reads as zero.
 *
 * Threshold order is not checked, on purpose. The program accepts any order, so refusing an
 * unsorted vector would leave a fee the venue really charges unpriced. The account-order reading
 * is pinned in test/v3-fee-fidelity.test.ts.
 */
export function selectFeeTier(config: FeeConfigAccount, marketCapLamports: bigint): Fees {
  checkUnsigned(marketCapLamports, "u128", "market cap");
  const tiers: unknown = config.feeTiers;
  if (!Array.isArray(tiers)) throw new TypeError("pump fee config: feeTiers must be an array");
  if (tiers.length === 0) throw new Error("pump fee config: no fee tiers");
  checkFees(config.flatFees, "flatFees");
  for (let i = 0; i < tiers.length; i += 1) {
    const tier: unknown = tiers[i];
    if (typeof tier !== "object" || tier === null) throw new TypeError("pump fee config: feeTiers[" + i + "] is not a tier");
    checkUnsigned((tier as FeeTier).marketCapLamports, "u128", "feeTiers[" + i + "].marketCapLamports");
    checkFees((tier as FeeTier).fees, "feeTiers[" + i + "].fees");
  }
  const checked = tiers as FeeTier[];
  const first = checked[0] as FeeTier;
  if (marketCapLamports < first.marketCapLamports) return config.flatFees;
  for (let i = checked.length - 1; i > 0; i -= 1) {
    const tier = checked[i] as FeeTier;
    if (tier.marketCapLamports <= marketCapLamports) return tier.fees;
  }
  return first.fees;
}

/** Throws TypeError for a non-bigint, RangeError outside the program's unsigned width. */
function checkUnsigned(value: unknown, width: "u64" | "u128", what: string): void {
  if (typeof value !== "bigint") throw new TypeError("pump fee config: " + what + " must be a bigint");
  if (value < 0n || value > (width === "u64" ? U64_MAX : U128_MAX)) {
    throw new RangeError("pump fee config: " + what + " is outside the " + width + " range");
  }
}

function checkFees(fees: unknown, what: string): void {
  if (typeof fees !== "object" || fees === null) throw new TypeError("pump fee config: " + what + " is missing");
  const { lpFeeBps, protocolFeeBps, creatorFeeBps } = fees as Fees;
  checkUnsigned(lpFeeBps, "u64", what + ".lpFeeBps");
  checkUnsigned(protocolFeeBps, "u64", what + ".protocolFeeBps");
  checkUnsigned(creatorFeeBps, "u64", what + ".creatorFeeBps");
}
