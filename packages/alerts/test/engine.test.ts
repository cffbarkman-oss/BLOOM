import assert from "node:assert/strict";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { stdoutChannel, type AlertChannel } from "../src/delivery.js";
import type { AlertRule } from "../src/alerts.js";

const collector = (): { channel: AlertChannel; lines: string[] } => {
  const lines: string[] = [];
  return { channel: stdoutChannel("app", (line) => lines.push(line)), lines };
};

const rule = (id: string, overrides: Partial<AlertRule> = {}): AlertRule => ({ id, source: { kind: "token", mint: "MINT" }, channels: ["app"], ...overrides });
const event = (at: number) => ({ mint: "MINT", quoteSize: 5_000n, at });

test("two rules on the same token both fire, and both deliver", async () => {
  const { channel, lines } = collector();
  const engine = createEngine({ rules: [rule("a"), rule("b")], channels: [channel] });
  const outcome = await engine.handle(event(1_000), "e1");
  assert.deepEqual(outcome.fired.sort(), ["a", "b"]);
  assert.equal(outcome.sent, 2);
  assert.equal(lines.length, 2);
});

test("a duplicate event is dropped before any rule sees it", async () => {
  const { channel, lines } = collector();
  const engine = createEngine({ rules: [rule("a")], channels: [channel] });
  await engine.handle(event(1_000), "e1");
  const second = await engine.handle(event(1_000), "e1");
  assert.equal(second.duplicate, true);
  assert.equal(second.sent, 0);
  assert.equal(lines.length, 1, "the retried event did not notify twice");
});

test("first-touch state is per rule, so one rule cannot silence another", async () => {
  const { channel } = collector();
  const engine = createEngine({
    rules: [rule("a", { firstTouchOnly: true }), rule("b", { firstTouchOnly: true })],
    channels: [channel],
  });
  const first = await engine.handle(event(1_000), "e1");
  assert.equal(first.fired.length, 2);
  const second = await engine.handle(event(1_001), "e2");
  assert.equal(second.fired.length, 0, "both consumed their own markers");
  assert.match(second.suppressed.map((entry) => entry.reason).join(" "), /already alerted/);
});

test("a throttled rule reports the reason instead of firing quietly", async () => {
  const { channel } = collector();
  const engine = createEngine({ rules: [rule("a", { throttleSeconds: 600 })], channels: [channel] });
  await engine.handle(event(1_000), "e1");
  const second = await engine.handle(event(1_060), "e2");
  assert.equal(second.fired.length, 0);
  assert.equal(second.suppressed[0]?.reason, "throttled");
});

test("a failing channel is counted per rule and the engine keeps going", async () => {
  const broken: AlertChannel = { channel: "app", send: async () => { throw new Error("down"); } };
  const engine = createEngine({ rules: [rule("a"), rule("b")], channels: [broken] });
  const outcome = await engine.handle(event(1_000), "e1");
  assert.equal(outcome.failed, 2);
  assert.equal(outcome.sent, 0);
  assert.equal(outcome.fired.length, 2);
});
