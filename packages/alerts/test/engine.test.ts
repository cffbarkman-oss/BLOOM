import assert from "node:assert/strict";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { stdoutChannel, type AlertChannel } from "../src/delivery.js";
import type { AlertRule } from "../src/alerts.js";
import { BoundedSeenSet } from "../src/seen-set.js";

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

test("overlapping events preserve first-touch order across rules during slow delivery", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const deliveries: Array<{ ruleId: string; at: number }> = [];
  const channel: AlertChannel = {
    channel: "app",
    async send(delivery) {
      deliveries.push({ ruleId: delivery.ruleId, at: delivery.at });
      if (delivery.ruleId === "a" && delivery.at === 1_000) await blocked;
      return { channel: "app", ok: true, error: null };
    },
  };
  const engine = createEngine({
    rules: [rule("a", { firstTouchOnly: true }), rule("b", { firstTouchOnly: true })],
    channels: [channel],
  });
  const first = engine.handle(event(1_000), "e1");
  const second = engine.handle(event(1_001), "e2");
  release();
  const [earlier, later] = await Promise.all([first, second]);

  assert.deepEqual(earlier.fired, ["a", "b"]);
  assert.equal(earlier.sent, 2);
  assert.deepEqual(later.fired, []);
  assert.equal(later.sent, 0);
  assert.deepEqual(later.suppressed, [
    { ruleId: "a", reason: "already alerted on this token" },
    { ruleId: "b", reason: "already alerted on this token" },
  ]);
  assert.deepEqual(deliveries, [
    { ruleId: "a", at: 1_000 },
    { ruleId: "b", at: 1_000 },
  ]);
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

test("AUD-109: partial delivery explicitly accounts for every requested channel", async () => {
  const { channel } = collector();
  const engine = createEngine({
    rules: [rule("a", { channels: ["app", "telegram"], firstTouchOnly: true })],
    channels: [channel],
  });
  const first = await engine.handle(event(1_000), "e1");
  assert.equal(first.sent, 1);
  assert.equal(first.failed, 1);
  assert.deepEqual(first.outcomes[0]?.results, [
    { channel: "app", ok: true, error: null },
    { channel: "telegram", ok: false, error: "requested channel is not configured" },
  ]);
  const second = await engine.handle(event(1_001), "e2");
  assert.deepEqual(second.suppressed, [{ ruleId: "a", reason: "already alerted on this token" }]);
  assert.equal(second.sent + second.failed, 0);
});

test("AUD-119: engine validates identifiers before accepting a rule configuration", () => {
  const { channel } = collector();
  assert.throws(() => createEngine({ rules: [rule(" ")], channels: [channel] }), /nonempty/);
  assert.throws(() => createEngine({
    rules: [rule("same"), rule("same", { minQuote: 10n, firstTouchOnly: true })],
    channels: [channel],
  }), /duplicate alert rule id/);
  const engine = createEngine({ rules: [rule("same"), rule("other")], channels: [channel] });
  assert.deepEqual(Object.keys(engine.state()), ["same", "other"]);
});

test("AUD-162: first-touch retention has a count window independent of event dedupe", async () => {
  const { channel } = collector();
  const engine = createEngine({
    rules: [rule("wallet", { source: { kind: "wallet", address: "sample" }, firstTouchOnly: true })],
    channels: [channel],
    firstTouchCapacity: 2,
  }, new BoundedSeenSet(5));
  const handle = (mint: string, at: number) => engine.handle({ mint, wallet: "sample", quoteSize: 1n, at }, "e" + at);
  assert.equal((await handle("A", 1)).sent, 1);
  assert.equal((await handle("B", 2)).sent, 1);
  const before = engine.state();
  assert.equal((await handle("A", 3)).sent, 0);
  assert.equal((await handle("C", 4)).sent, 1);
  assert.deepEqual(before.wallet?.seen, { "wallet:A": true, "wallet:B": true }, "snapshots are independent of later fires");
  assert.deepEqual(engine.firstTouch().wallet, { size: 2, capacity: 2, evictions: 1 });
  assert.deepEqual(engine.seen(), { size: 4, capacity: 5, evictions: 0 });
  const snapshot = engine.state().wallet!;
  delete snapshot.seen["wallet:B"];
  assert.equal((await handle("B", 5)).sent, 0, "changing a snapshot does not change indexed history");
  assert.equal((await handle("A", 6)).sent, 1, "expired first-touch markers can fire again");
});
