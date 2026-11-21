import assert from "node:assert/strict";
import { test } from "node:test";
import { PROGRAM_LABELS, labelProgram } from "@bark/market-intel";
import { PUMP_FEE_PROGRAM_ID, PUMP_PROGRAM_ID } from "@bark/pumpfun";
import {
  BONKSWAP_PROGRAM_ID,
  BOOP_PROGRAM_ID,
  METEORA_DLMM_PROGRAM_ID,
  MOONSHOT_PROGRAM_ID,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  RAYDIUM_AMM_V4_PROGRAM_ID,
  RAYDIUM_CLMM_PROGRAM_ID,
  RAYDIUM_CPMM_PROGRAM_ID,
  RAYDIUM_LAUNCHLAB_PROGRAM_ID,
} from "@bark/venues";

test("every decoder program id is in the label registry, and nothing is double-labelled", () => {
  const decoderIds = [
    PUMP_PROGRAM_ID.toBase58(),
    PUMP_FEE_PROGRAM_ID.toBase58(),
    BONKSWAP_PROGRAM_ID,
    BOOP_PROGRAM_ID,
    METEORA_DLMM_PROGRAM_ID,
    MOONSHOT_PROGRAM_ID,
    ORCA_WHIRLPOOL_PROGRAM_ID,
    RAYDIUM_AMM_V4_PROGRAM_ID,
    RAYDIUM_CLMM_PROGRAM_ID,
    RAYDIUM_CPMM_PROGRAM_ID,
    RAYDIUM_LAUNCHLAB_PROGRAM_ID,
  ];
  for (const id of decoderIds) assert.equal(labelProgram(id).known, true, id);
  const ids = PROGRAM_LABELS.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
});
