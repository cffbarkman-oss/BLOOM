import assert from "node:assert/strict";
import { test } from "node:test";
import type { AlertChannel } from "../src/delivery.js";
import { deliverGraduation, graduationDelivery } from "../src/graduation-delivery.js";

const fired = { fire: true, state: "imminent" as const, text: "funding 99.412% (994118 ppm) - 84500000000 of 85000000000 lamports", reason: "entered the imminent band" };
const quiet = { fire: false, state: "open" as const, text: null, reason: "below the imminent band" };
const context = { pool: "114cttHr3d3LTZJhMFxmta14tXRtAyhC4e3i6ZJz17E", mint: "BrZsHBZPkXZdhQBHEc9S2kbnc9Mk5HNC7Rv14yHbonk", at: 1_700_000_000, channels: ["telegram"] as const };

test("a quiet signal produces no delivery at all", () => {
  assert.equal(graduationDelivery(quiet, { ...context, channels: [...context.channels] }), null);
});

test("a firing signal becomes a delivery naming the state, the pool and the text", () => {
  const delivery = graduationDelivery(fired, { ...context, channels: [...context.channels] });
  assert.equal(delivery?.ruleId, "launchlab-graduation");
  assert.equal(delivery?.channels[0], "telegram");
  assert.equal(delivery?.message.startsWith("LaunchLab imminent: funding 99.412%"), true);
  assert.equal(delivery?.message.includes("114cttHr..."), true);
});

test("a firing signal without text is refused rather than sent blank", () => {
  assert.throws(() => graduationDelivery({ ...fired, text: null }, { ...context, channels: [...context.channels] }), /must carry text/);
});

test("delivery counts successes and failures and does not hide an exception", async () => {
  const ok: AlertChannel = { channel: "telegram", send: async () => ({ channel: "telegram", ok: true, error: null }) };
  const outcome = await deliverGraduation(fired, { ...context, channels: ["telegram"] }, [ok]);
  assert.deepEqual({ attempted: outcome.attempted, sent: outcome.sent, failed: outcome.failed }, { attempted: true, sent: 1, failed: 0 });
  const throws: AlertChannel = { channel: "telegram", send: async () => { throw new Error("ECONNREFUSED"); } };
  const bad = await deliverGraduation(fired, { ...context, channels: ["telegram"] }, [throws]);
  assert.equal(bad.results[0]?.error, "ECONNREFUSED");
  assert.equal(bad.failed, 1);
  assert.equal((await deliverGraduation(quiet, { ...context, channels: ["telegram"] }, [ok])).attempted, false);
});

test("graduation delivery translates the wrapper but interpolates caller text opaquely", () => {
  const message = graduationDelivery({ ...fired, text: "opaque {pool}" }, {
    ...context, channels: ["telegram"], locale: "sv",
  });
  assert.equal(message?.message, "LaunchLab nära förestående: opaque {pool} (pool 114cttHr...)");
});
