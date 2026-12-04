import { encodeBase58 } from "@bark/solana";
import { eventId } from "@bark/stream";
import { DISCRIMINATORS as PUMP_DISCRIMINATORS, PUMP_PROGRAM_ID,
  BONDING_CURVE_CURRENT_LENGTH, GLOBAL_CURRENT_LENGTH, TRADE_EVENT_V2_MIN_BODY_LENGTH } from "@bark/pumpfun";
import { DISCRIMINATORS as POOL_DISCRIMINATORS, PUMPSWAP_PROGRAM_ID, POOL_DECODED_LENGTH } from "@bark/pumpswap";
import { METEORA_DBC_PROGRAM_ID, METEORA_DAMM_V2_PROGRAM_ID, ACCOUNT_SIZES, ACCOUNT_DISCRIMINATORS,
  DBC_VIRTUAL_POOL_OFFSETS as DBC, DAMM_V2_POOL_OFFSETS as DAMM } from "@bark/bags";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID, LAUNCHLAB_POOL_SIZE, LAUNCHLAB_POOL_DISCRIMINATOR } from "@bark/venues";
import type { FixtureEvent, FixturePayload } from "../../src/index.js";

/** Arbitrary public address bytes, not derived from keys, chain data or captured transactions. */
export const key = (value: number): string => encodeBase58(new Uint8Array(32).fill(value));
export const PUMP = PUMP_PROGRAM_ID.toString();
export const PUMP_SWAP = PUMPSWAP_PROGRAM_ID.toString();
export const DBC_PROGRAM = METEORA_DBC_PROGRAM_ID;
export const DAMM_PROGRAM = METEORA_DAMM_V2_PROGRAM_ID;
export const LAUNCHLAB = RAYDIUM_LAUNCHLAB_PROGRAM_ID;
export const PUMP_MINT = key(11);
export const PUMP_CURVE = key(12);
export const PUMP_POOL = key(13);
export const METEORA_MINT = key(21);
export const METEORA_CURVE = key(22);
export const METEORA_POOL = key(23);

export const blockTime = (slot: number) => 1_800_000_000 + slot;
export const time = (unixSeconds: number) => new Date(unixSeconds * 1000).toISOString();

export function fixture(signature: string, slot: number, payload: FixturePayload,
  overrides: Partial<Omit<FixtureEvent,"payload">> = {}): FixtureEvent {
  const event: Omit<FixtureEvent, "id"> = {
    "synthetic": true, signature, index: 0, slot, blockTime: blockTime(slot),
    kind: payload.type === "trade" || payload.type === "pump-trade" ? "trade"
      : payload.type === "migration" ? "graduation" : payload.type === "holders" ? "liquidity" : "launch",
    source: "pumpfun", projectId: "project-pump", chain: "solana-localnet", mint: PUMP_MINT,
    programId: PUMP, commitment: "confirmed", observedAt: time(blockTime(slot) + 10), payload, ...overrides,
  };
  // AUD-017: new fixtures carry the qualified identity, after source/kind/index overrides.
  return {...event, id: overrides.id ?? eventId(event.signature, event.index, event.source, event.kind)};
}

function tagged(length: number, discriminator: string): Buffer {
  const bytes = Buffer.alloc(length);
  bytes.set(Buffer.from(discriminator, "hex"));
  return bytes;
}

export function pumpCurve(current = true, complete = false): FixturePayload {
  const bytes = tagged(current ? BONDING_CURVE_CURRENT_LENGTH : 49, PUMP_DISCRIMINATORS.bondingCurveAccount);
  bytes.writeBigUInt64LE(9_007_199_254_740_993n, 8);
  bytes.writeBigUInt64LE(61n, 16);
  bytes.writeBigUInt64LE(23n, 24);
  bytes.writeBigUInt64LE(42n, 32);
  bytes.writeBigUInt64LE(100n, 40);
  bytes[48] = complete ? 1 : 0;
  if (current) {
    bytes.writeBigUInt64LE(123n, 166);
    bytes.fill(31, 174, 206);
  }
  return {type: "account", accountKind: "curve", address: PUMP_CURVE, dataHex: bytes.toString("hex")};
}
export function pumpGlobal(current = true): FixturePayload {
  const bytes = tagged(current ? GLOBAL_CURRENT_LENGTH : 1088, PUMP_DISCRIMINATORS.globalAccount);
  bytes[8] = 1;
  if (current) {
    bytes.writeBigUInt64LE(101n, 1088);
    bytes.writeBigUInt64LE(202n, 1096);
  }
  return {type: "account", accountKind: "global", address: key(14), dataHex: bytes.toString("hex")};
}
export function pumpTrade(current = true): FixturePayload {
  const bytes = tagged(8 + TRADE_EVENT_V2_MIN_BODY_LENGTH + (current ? 16 : 0), PUMP_DISCRIMINATORS.tradeEvent);
  bytes.fill(11, 8, 40);
  bytes.writeBigUInt64LE(13n, 40);
  bytes.writeBigUInt64LE(17n, 48);
  bytes[56] = 1;
  bytes.writeBigUInt64LE(13n, 8 + 323);
  if (current) {
    bytes.writeBigUInt64LE(41n, 8 + TRADE_EVENT_V2_MIN_BODY_LENGTH + 8);
  }
  return {type: "pump-trade", dataHex: bytes.toString("hex")};
}
export function pumpPool(matching = true): FixturePayload {
  const bytes = tagged(POOL_DECODED_LENGTH, POOL_DISCRIMINATORS.pool);
  bytes.fill(matching ? 11 : 99, 43, 75);
  bytes.fill(30, 75, 107);
  bytes.writeBigUInt64LE(123n, 203);
  return {type: "account", accountKind: "pool", address: PUMP_POOL, dataHex: bytes.toString("hex")};
}
export function meteoraCurve(migrated = false): FixturePayload {
  const bytes = tagged(ACCOUNT_SIZES.virtualPool, ACCOUNT_DISCRIMINATORS.virtualPool);
  bytes.fill(21, DBC.base_mint, DBC.base_mint + 32);
  bytes.writeBigUInt64LE(21n, DBC.base_reserve);
  bytes.writeBigUInt64LE(32n, DBC.quote_reserve);
  bytes[DBC.is_migrated] = migrated ? 1 : 0;
  bytes[DBC.migration_progress] = 7;
  return {type: "account", accountKind: "curve", address: METEORA_CURVE, dataHex: bytes.toString("hex")};
}
export function meteoraPool(): FixturePayload {
  const bytes = tagged(ACCOUNT_SIZES.pool, ACCOUNT_DISCRIMINATORS.pool);
  bytes.fill(21, DAMM.token_a_mint, DAMM.token_a_mint + 32);
  bytes.fill(30, DAMM.token_b_mint, DAMM.token_b_mint + 32);
  bytes.writeBigUInt64LE(78n, DAMM.token_a_amount);
  bytes.writeBigUInt64LE(90n, DAMM.token_b_amount);
  bytes[DAMM.layout_version] = 1;
  return {type: "account", accountKind: "pool", address: METEORA_POOL, dataHex: bytes.toString("hex")};
}
export function launchLabCurve(): FixturePayload {
  const bytes = tagged(LAUNCHLAB_POOL_SIZE, LAUNCHLAB_POOL_DISCRIMINATOR);
  bytes.fill(41, 205, 237);
  bytes.fill(30, 237, 269);
  bytes.writeBigUInt64LE(55n, 69);
  return {type: "account", accountKind: "curve", address: key(42), dataHex: bytes.toString("hex")};
}
export const pumpEvents: readonly FixtureEvent[] = [
  fixture("pump-published", 100, {type:"stage",stage:"published"}),
  fixture("pump-curve", 101, pumpCurve()),
  fixture("pump-global", 102, pumpGlobal()),
  fixture("pump-trade", 103, pumpTrade()),
  fixture("pump-pending", 105, {type:"stage",stage:"graduation-pending"}),
  fixture("pump-migration", 106, {type:"migration",fromCurve:PUMP_CURVE},
    {source:"pumpswap", programId:PUMP_SWAP, pool:PUMP_POOL}),
  fixture("pump-pool", 107, pumpPool(), {source:"pumpswap",programId:PUMP_SWAP,pool:PUMP_POOL}),
  fixture("pump-swap", 108, {type:"trade",baseSize:9007199254740993n,quoteSize:17n,price:1.2,side:"sell"},
    {source:"pumpswap",programId:PUMP_SWAP,pool:PUMP_POOL}),
];
const meteora = (signature: string, slot: number, payload: FixturePayload, overrides: Partial<FixtureEvent> = {}) =>
  fixture(signature, slot, payload, {projectId:"project-meteora",mint:METEORA_MINT,source:"meteora",programId:DBC_PROGRAM,...overrides});
export const meteoraEvents: readonly FixtureEvent[] = [
  meteora("dbc-published",200,{type:"stage",stage:"published"}),
  meteora("dbc-curve",201,meteoraCurve()),
  meteora("dbc-trade",202,{type:"trade",baseSize:11n,quoteSize:21n}),
  meteora("dbc-pending",203,{type:"stage",stage:"migrating"}),
  meteora("dbc-migration",205,{type:"migration",fromCurve:METEORA_CURVE},{programId:DAMM_PROGRAM,pool:METEORA_POOL}),
  meteora("damm-pool",206,meteoraPool(),{programId:DAMM_PROGRAM,pool:METEORA_POOL}),
  meteora("damm-trade",207,{type:"trade",baseSize:7n,quoteSize:8n},{programId:DAMM_PROGRAM,pool:METEORA_POOL}),
];
export const REPLAY_FIXTURES = {"synthetic":true,pumpEvents,meteoraEvents} as const;
