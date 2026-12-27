// Internal read-only layout inspection. Attribution and evidence limits in
// docs/frontier/F6-LAUNCHLAB-OBSERVED.md apply to all three account schemas.
import { requireAssumption } from "@bark/frontier-gates/decisions";
import { launchLab } from "./instruction-data.js";

type Encoding = "u8" | "u16" | "u64" | number;
type FieldGroup = readonly [Encoding, ...string[]];
interface Layout {
  kind: string;
  size: number;
  groups: readonly FieldGroup[];
}

const layouts: ReadonlyMap<string, Layout> = new Map<string, Layout>([
  ["f7ede3f5d7c3de46", { kind: "pool_state", size: 429, groups: [
    ["u64", "epoch"], ["u8", "auth_bump", "status", "base_decimals", "quote_decimals", "migrate_type"],
    ["u64", "supply", "total_base_sell", "virtual_base", "virtual_quote", "real_base", "real_quote",
      "total_quote_fund_raising", "quote_protocol_fee", "platform_fee", "migrate_fee",
      "vesting_schedule.total_locked_amount", "vesting_schedule.cliff_period", "vesting_schedule.unlock_period",
      "vesting_schedule.start_time", "vesting_schedule.allocated_share_amount"],
    [32, "global_config", "platform_config", "base_mint", "quote_mint", "base_vault", "quote_vault", "creator"],
    ["u8", "token_program_flag", "amm_creator_fee_on"], ["u64", "platform_vesting_share"], [54, "padding"],
  ] }],
  ["95089ccaa0fcb0d9", { kind: "global_config", size: 371, groups: [
    ["u64", "epoch"], ["u8", "curve_type"], ["u16", "index"],
    ["u64", "migrate_fee", "trade_fee_rate", "max_share_fee_rate", "min_base_supply", "max_lock_rate",
      "min_base_sell_rate", "min_base_migrate_rate", "min_quote_fund_raising"],
    [32, "quote_mint", "protocol_fee_owner", "migrate_fee_owner", "migrate_to_amm_wallet", "migrate_to_cpswap_wallet"],
    [8, "padding_alignment"], [120, "padding"],
  ] }],
  ["a04e8000f853e6a0", { kind: "platform_config", size: 944, groups: [
    ["u64", "epoch"], [32, "platform_fee_wallet", "platform_nft_wallet"],
    ["u64", "platform_scale", "creator_scale", "burn_scale", "fee_rate"], [64, "name"], [256, "web", "img"],
    [32, "cpswap_config"], ["u64", "creator_fee_rate"], [32, "transfer_fee_extension_auth", "platform_vesting_wallet"],
    ["u64", "platform_vesting_scale"], [32, "platform_cp_creator"], ["u8", "restrict_global_config", "restrict_curve_param"],
    [32, "curve_rule_manager"], [78, "padding"],
  ] }],
]);

const unsupported = Object.freeze({ status: "unsupported" } as const);

export function inspectLaunchAccount(owner: string, data: Uint8Array) {
  requireAssumption("ASSUME-Q01-CANDIDATE-PATHS");
  const bytes = Buffer.from(data instanceof Uint8Array ? data : []); // Buffer.from alone also reads arrays and wider views.
  const layout = layouts.get(bytes.subarray(0, 8).toString("hex"));
  if (owner !== launchLab || !layout || bytes.length !== layout.size) return unsupported;
  const fields: Record<string, number | bigint | Uint8Array> = {};
  let offset = 8;
  for (const [encoding, ...names] of layout.groups) {
    for (const name of names) {
      switch (encoding) {
        case "u8": fields[name] = bytes.readUInt8(offset); offset++; break;
        case "u16": fields[name] = bytes.readUInt16LE(offset); offset += 2; break;
        case "u64": fields[name] = bytes.readBigUInt64LE(offset); offset += 8; break;
        default: fields[name] = bytes.subarray(offset, offset + encoding); offset += encoding;
      }
    }
  }
  if (offset !== bytes.length) return unsupported;
  return { status: "documented", verification: "unverified", kind: layout.kind, fields } as const;
}
