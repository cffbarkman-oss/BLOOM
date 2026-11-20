import { PublicKey } from "@bark/solana";
import { DISCRIMINATORS } from "./programs.js";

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

function hexOf(data: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += (data[offset + i] as number).toString(16).padStart(2, "0");
  return out;
}

export function identifyV3Instruction(data: Uint8Array): PumpV3Name | null {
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

export type PumpV3Args =
  | { kind: "buy_v3"; amount: bigint; maxSolCost: bigint; partialFillRaw: number | null }
  | { kind: "sell_v3"; amount: bigint; minSolOutput: bigint }
  | { kind: "buy_exact_quote_in_v3"; spendableQuoteIn: bigint; minTokensOut: bigint; partialFillRaw: number | null }
  | { kind: "multi_hop_curve_swap"; amountIn: bigint; hopFees: Uint8Array }
  | { kind: "claim_cashback" } | { kind: "claim_cashback_v2" };

export function decodeV3Instruction(data: Uint8Array): PumpV3Args {
  const kind = identifyV3Instruction(data);
  if (kind === null) throw new Error("Not a pump.fun v3 instruction");
  if (kind === "claim_cashback" || kind === "claim_cashback_v2") return { kind };
  if (kind === "sell_v3") return { kind, amount: readU64(data, 8, "amount"), minSolOutput: readU64(data, 16, "minSolOutput") };
  if (kind === "buy_v3") {
    return { kind, amount: readU64(data, 8, "amount"), maxSolCost: readU64(data, 16, "maxSolCost"), partialFillRaw: data.length > 24 ? (data[24] as number) : null };
  }
  if (kind === "buy_exact_quote_in_v3") {
    return { kind, spendableQuoteIn: readU64(data, 8, "spendableQuoteIn"), minTokensOut: readU64(data, 16, "minTokensOut"), partialFillRaw: data.length > 24 ? (data[24] as number) : null };
  }
  // multi_hop_curve_swap: u64 amount_in followed by bytes (u32 length prefix, then that many bytes)
  const amountIn = readU64(data, 8, "amountIn");
  if (data.length < 20) throw new Error("pump v3: truncated hop_fees length");
  const len = (data[16] as number) | ((data[17] as number) << 8) | ((data[18] as number) << 16) | ((data[19] as number) << 24);
  if (len > 64) throw new Error("pump v3: implausible hop_fees length " + len);
  if (data.length < 20 + len) throw new Error("pump v3: truncated hop_fees");
  return { kind: "multi_hop_curve_swap", amountIn, hopFees: data.slice(20, 20 + len) };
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

export interface FeeConfigAccount {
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
  const count = (data[offset] as number) | ((data[offset + 1] as number) << 8) | ((data[offset + 2] as number) << 16) | ((data[offset + 3] as number) << 24);
  if (count > 32) throw new Error("pump fee config: implausible tier count " + count);
  let cursor = offset + 4;
  const tiers: FeeTier[] = [];
  for (let i = 0; i < count; i += 1) {
    if (data.length < cursor + 40) throw new Error("pump fee config: truncated tier");
    let threshold = 0n;
    for (let b = 15; b >= 0; b -= 1) threshold = (threshold << 8n) | BigInt(data[cursor + b] as number);
    tiers.push({ marketCapLamports: threshold, fees: readFees(data, cursor + 16) });
    cursor += 40;
  }
  return { tiers, next: cursor };
}

export function decodeFeeConfig(address: PublicKey | string, data: Uint8Array): FeeConfigAccount {
  if (data.length < 8 + 1 + 32 + 24) throw new Error("pump fee config: truncated account");
  if (hexOf(data, 0, 8) !== DISCRIMINATORS.feeConfigAccount) throw new Error("Not a pump.fun FeeConfig account");
  const admin = readPubkey(data, 9);
  const flatFees = readFees(data, 41);
  const first = readTiers(data, 65);
  const second = readTiers(data, first.next);
  const exoticFlatFees = readFees(data, second.next);
  return { address: new PublicKey(address), admin, flatFees, feeTiers: first.tiers, stableFeeTiers: second.tiers, exoticFlatFees };
}

/** The tier that applies at a market cap, or the flat fee when no threshold is reached. */
export function selectFeeTier(config: FeeConfigAccount, marketCapLamports: bigint): Fees {
  let chosen: FeeTier | null = null;
  for (const tier of config.feeTiers) {
    if (tier.marketCapLamports <= marketCapLamports && (chosen === null || tier.marketCapLamports > chosen.marketCapLamports)) chosen = tier;
  }
  return chosen === null ? config.flatFees : chosen.fees;
}
