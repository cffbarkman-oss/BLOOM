import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ACCOUNT_DISCRIMINATORS,
  ACCOUNT_SIZES,
  DAMM_V2_POOL_OFFSETS,
  DBC_VIRTUAL_POOL_OFFSETS,
} from "../src/index.js";

interface DerivedLayout {
  discriminator: string;
  accountSize: number;
  offsets: Record<string, number>;
}

const script = fileURLToPath(new URL("../../../../scripts/meteora-offsets.mjs", import.meta.url));
const layouts = JSON.parse(execFileSync(process.execPath, [script], { encoding: "utf8" })) as {
  dammV2Pool: DerivedLayout;
  dbcVirtualPool: DerivedLayout;
};

test("DAMM v2 decoder constants match the pinned MIT cp-amm-sdk IDL", () => {
  const layout = layouts.dammV2Pool;
  assert.equal(ACCOUNT_DISCRIMINATORS.pool, layout.discriminator);
  assert.equal(ACCOUNT_SIZES.pool, layout.accountSize);
  for (const [field, offset] of Object.entries(DAMM_V2_POOL_OFFSETS)) {
    assert.equal(offset, layout.offsets[field], field);
  }
});

test("DBC decoder constants match the pinned MIT dynamic-bonding-curve-sdk IDL", () => {
  const layout = layouts.dbcVirtualPool;
  assert.equal(ACCOUNT_DISCRIMINATORS.virtualPool, layout.discriminator);
  assert.equal(ACCOUNT_SIZES.virtualPool, layout.accountSize);
  for (const [field, offset] of Object.entries(DBC_VIRTUAL_POOL_OFFSETS)) {
    assert.equal(offset, layout.offsets[`pool_state.${field}`], field);
  }
});

test("IDL walker counts nested structs and fixed-width padding and struct arrays beyond decoded fields", () => {
  const damm = layouts.dammV2Pool;
  const dbc = layouts.dbcVirtualPool;
  // Nested BaseFeeInfo.data[32] and the containing BaseFeeStruct's u64 padding.
  assert.equal(damm.offsets["pool_fees.base_fee.base_fee_info.data"], 8);
  assert.equal(damm.offsets["pool_fees.base_fee.padding_1"], 8 + 32);
  assert.equal(damm.offsets["pool_fees.protocol_fee_percent"], 8 + 32 + 8);
  // DAMM tail: padding_4 = u8[7], padding_5 = u64[3], reward_infos = RewardInfo[2].
  assert.equal(damm.offsets.padding_4, 697);
  assert.equal(damm.offsets.padding_5, 697 + 7);
  assert.equal(damm.offsets.reward_infos, 697 + 7 + 3 * 8);
  const rewardInfoWidth = 2 + 6 + 8 + 3 * 32 + 2 * 8 + 16 + 32 + 2 * 8;
  assert.equal(damm.accountSize, 697 + 7 + 3 * 8 + 2 * rewardInfoWidth);
  // Nested DBC volatility tracker: u64, u8[8], u128[3].
  assert.equal(dbc.offsets["pool_state.volatility_tracker.last_update_timestamp"], 8);
  assert.equal(dbc.offsets["pool_state.volatility_tracker.sqrt_price_reference"], 8 + 8 + 8);
  assert.equal(dbc.offsets["pool_state.config"], 8 + 8 + 8 + 3 * 16);
  // DBC tail: final padding is u64[3], not three bytes.
  assert.equal(dbc.offsets["pool_state._padding_2"], 400);
  assert.equal(dbc.accountSize, 400 + 3 * 8);
});

test("decode the DAMM v2 circuit-breaker bitmask", {
  todo: "TODO(frontier: F15): obtain an IDL documenting the bitmask layout; pool_status is not sufficient",
}, () => {});
