import assert from "node:assert/strict";
import { test } from "node:test";
import type { AlertChannel } from "../src/delivery.js";
import { deliverSpread, spreadDelivery } from "../src/spread-delivery.js";

const fired = { fire: true, spreadBps: 108.7, above: true, reason: "crossed the threshold", text: "venue spread 108.7 bps (threshold 50): raydium-amm-v4 68.2392 vs raydium-clmm 68.3512" };
const quiet = { fire: false, spreadBps: 12, above: false, reason: "below threshold", text: null };
const context = { pair: "SOL/USDC", at: 1_700_000_000, channels: ["webhook"] as const };

test("a quiet spread produces no delivery", () => {
  assert.equal(spreadDelivery(quiet, { ...context, channels: [...context.channels] }), null);
});

test("a firing spread names the pair and the bps", () => {
  const delivery = spreadDelivery(fired, { ...context, channels: [...context.channels] });
  assert.equal(delivery?.ruleId, "venue-spread");
  assert.equal(delivery?.mint, "SOL/USDC");
  assert.equal(delivery?.message.startsWith("SOL/USDC 108.7 bps across venues:"), true);
  assert.equal(delivery?.message.includes("raydium-clmm"), true);
});

test("firing without text is refused, and an unmatched channel throws", async () => {
  assert.throws(() => spreadDelivery({ ...fired, text: null }, { ...context, channels: [...context.channels] }), /must carry text/);
  const channel: AlertChannel = { channel: "telegram", send: async () => ({ channel: "telegram", ok: true, error: null }) };
  await assert.rejects(() => deliverSpread(fired, { ...context, channels: ["webhook"] }, [channel]), /no configured channel/);
});

test("deliverSpread counts a success and an exception without swallowing either", async () => {
  const ok: AlertChannel = { channel: "webhook", send: async () => ({ channel: "webhook", ok: true, error: null }) };
  const good = await deliverSpread(fired, { ...context, channels: ["webhook"] }, [ok]);
  assert.deepEqual({ attempted: good.attempted, sent: good.sent, failed: good.failed }, { attempted: true, sent: 1, failed: 0 });
  const broken: AlertChannel = { channel: "webhook", send: async () => { throw new Error("ETIMEDOUT"); } };
  const bad = await deliverSpread(fired, { ...context, channels: ["webhook"] }, [broken]);
  assert.equal(bad.results[0]?.error, "ETIMEDOUT");
  assert.equal(bad.failed, 1);
  assert.equal((await deliverSpread(quiet, { ...context, channels: ["webhook"] }, [ok])).attempted, false);
});

test("spread delivery can render Swedish without changing the signal", () => {
  const delivery = spreadDelivery(fired, { ...context, channels: ["webhook"], locale: "sv" });
  assert.equal(delivery?.message, "SOL/USDC 108,7 bps mellan handelsplatser: " + fired.text);
  assert.equal(fired.spreadBps, 108.7);
});
