import assert from "node:assert/strict";
import test from "node:test";
import type { AlertRule } from "../src/alerts.js";
import type { AlertChannel, Delivery } from "../src/delivery.js";
import { createEngine } from "../src/engine.js";

const fixture = {
  synthetic: true,
  watchlistId: "synthetic-private-list",
  mint: "SyntheticToken",
  at: 1_000,
};

test("a scoped watchlist reference is private rule metadata, not a delivery payload or predicate", async () => {
  const rule: AlertRule = {
    id: "synthetic-alert", source: { kind: "token", mint: fixture.mint },
    channels: ["app", "telegram"], firstTouchOnly: true,
  };
  const run = async (candidate: AlertRule) => {
    const deliveries: Delivery[] = [];
    const channel: AlertChannel = {
      channel: "app",
      async send(delivery) {
        deliveries.push(delivery);
        return { channel: "app", ok: true, error: null };
      },
    };
    const engine = createEngine({ rules: [candidate], channels: [channel] });
    const first = await engine.handle({ mint: fixture.mint, quoteSize: 1n, at: fixture.at }, "synthetic-1");
    const second = await engine.handle({ mint: fixture.mint, quoteSize: 1n, at: fixture.at + 1 }, "synthetic-2");
    return { first, second, deliveries };
  };
  const baseline = await run(rule);
  const scoped = await run({ ...rule, watchlistId: fixture.watchlistId });
  assert.deepEqual(scoped, baseline);
  assert.equal(scoped.first.sent, 1);
  assert.equal(scoped.first.failed, 1);
  assert.equal(scoped.second.fired.length, 0);
  assert.ok(!JSON.stringify(scoped).includes(fixture.watchlistId));
});
