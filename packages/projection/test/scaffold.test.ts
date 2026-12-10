import test from "node:test";
import assert from "node:assert/strict";
import { dedupe, orderEvents, slotGaps, missingSlotCount } from "@bark/stream";
import { FileEventStore } from "@bark/runner";
import { decodeBondingCurve } from "@bark/pumpfun";
import { decodePool } from "@bark/pumpswap";
import { decodeDbcVirtualPool, decodeDammV2Pool } from "@bark/bags";
import { decodeRaydiumLaunchPool } from "@bark/venues";
import { paginate } from "@bark/api";

test("projection workspace resolves the existing offline primitives", () => {
  for (const primitive of [dedupe, orderEvents, slotGaps, missingSlotCount, FileEventStore,
    decodeBondingCurve, decodePool, decodeDbcVirtualPool, decodeDammV2Pool, decodeRaydiumLaunchPool, paginate]) {
    assert.equal(typeof primitive, "function");
  }
});
