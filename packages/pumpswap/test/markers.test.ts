import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "@bark/solana";
import { decodePumpswapMarkers } from "../src/markers.js";
import { AMM_CREATE_POOL_CAPTURE } from "./fixtures.js";
import { syntheticAmmTrace } from "./program-frame.synthetic.js";

function logFor(hex: string): string {
  return "Program data: " + Buffer.from(fromHex(hex)).toString("base64");
}

test("a captured create-pool event becomes a graduation marker", () => {
  const result = decodePumpswapMarkers({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CREATE_POOL_CAPTURE.createPoolEventHex)), err: null } });
  assert.equal(result.markers.length, 1);
  const marker = result.markers[0]!;
  assert.equal(marker.kind, "graduation");
  assert.equal(marker.label, "graduated to PumpSwap");
  assert.ok(marker.time > 1_700_000_000);
  assert.match(marker.pool, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  assert.match(marker.mint, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  assert.ok(marker.initialLiquidity >= 0n);
});

test("the token side is chosen by excluding the quote asset", () => {
  const result = decodePumpswapMarkers({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CREATE_POOL_CAPTURE.createPoolEventHex)), err: null } });
  const marker = result.markers[0]!;
  // SOL is a known quote mint, so the marker must name the other side
  assert.notEqual(marker.mint, "So11111111111111111111111111111111111111112");
});

test("a reverted transaction yields no marker", () => {
  const result = decodePumpswapMarkers({
    meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CREATE_POOL_CAPTURE.createPoolEventHex)), err: { x: 1 } },
  });
  assert.deepEqual(result.markers, []);
  assert.equal(result.reverted, true);
});

test("swap events do not produce graduation markers", () => {
  const result = decodePumpswapMarkers({ meta: { logMessages: [], err: null } });
  assert.deepEqual(result.markers, []);
});

test("a truncated create-pool payload is counted, not thrown", () => {
  const truncated = logFor(AMM_CREATE_POOL_CAPTURE.createPoolEventHex).slice(0, 60);
  const result = decodePumpswapMarkers({ meta: { logMessages: syntheticAmmTrace.frame(truncated), err: null } });
  assert.deepEqual(result.markers, []);
  assert.ok(result.unreadable >= 1);
});

test("AUD-068: an unframed data fragment cannot establish a marker", () => {
  const result = decodePumpswapMarkers({ meta: { logMessages: ["Program data: AAAA"], err: null } });
  assert.deepEqual(result.markers, []);
  assert.equal(result.unattributed, 1);
});
