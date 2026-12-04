/** Storage contracts for existing bounded mutable state and local append-only
 * delivery output; no external channels, host choice or delivery guarantees. */
import assert from "node:assert/strict";
import type { AlertChannel, BoundedSeenSet, Delivery, Engine, EngineOptions, LiquidityWatch } from "../src/index.js";

const fixture = { synthetic: true, mint: "SyntheticMint", secondMint: "OtherSyntheticMint", at: 1_000, ruleId: "synthetic-rule" };

export interface LiquidityCheckpoint {
  // Use a new handle each time; save is the adapter's atomic checkpoint action.
  use(run: (watch: Pick<LiquidityWatch, "entry" | "observe" | "reset" | "toJSON">, save: () => void) => Promise<void>): Promise<void>;
}

export async function liquidityCheckpointRepositoryContract(repository: LiquidityCheckpoint): Promise<void> {
  await repository.use(async (watch, save) => {
    assert.equal(watch.entry(fixture.mint), undefined);
    assert.equal(watch.observe(fixture.mint, 100.5, fixture.at), null);
    save();
  });
  const baseline = { usd: 100.5, observedAt: fixture.at, peakUsd: 100.5 };
  await repository.use(async (watch, save) => {
    assert.deepEqual(watch.entry(fixture.mint), baseline);
    Object.assign(watch.entry(fixture.mint)!, { usd: 0 });
    assert.deepEqual(watch.entry(fixture.mint), baseline, "entry is a detached read");
    assert.equal(watch.observe(fixture.mint, null, fixture.at + 1), null);
    assert.throws(() => watch.observe(fixture.mint, 20, fixture.at - 1));
    assert.deepEqual(watch.entry(fixture.mint), baseline);
    assert.ok(watch.observe(fixture.mint, 20.25, fixture.at + 1));
    save();
  });
  await repository.use(async (watch, save) => {
    assert.deepEqual(watch.toJSON(), { [fixture.mint]: { usd: 20.25, observedAt: fixture.at + 1, peakUsd: 100.5, lastAlertAt: fixture.at + 1 } });
    assert.equal(watch.observe(fixture.mint, 10, fixture.at + 2), null, "persisted cooldown suppresses the next observation");
    watch.reset(fixture.mint);
    assert.equal(watch.entry(fixture.mint), undefined);
    watch.observe(fixture.secondMint, 1.25, fixture.at + 2);
    save();
  });
  await repository.use(async watch => {
    assert.equal(watch.entry(fixture.mint), undefined, "reset is a deletion from the checkpoint");
    assert.deepEqual(watch.toJSON(), { [fixture.secondMint]: { usd: 1.25, observedAt: fixture.at + 2, peakUsd: 1.25 } });
  });
}

export function seenSetRepositoryContract(seen: Pick<BoundedSeenSet, "add" | "has" | "contains" | "stats" | "snapshot">): void {
  const a = "synthetic-a", b = "synthetic-b", c = "synthetic-c", d = "synthetic-d";
  assert.deepEqual(seen.stats(), { size: 0, capacity: 2, evictions: 0 });
  seen.add(a);
  seen.add(b);
  assert.equal(seen.has(a), true, "dedupe refreshes recency");
  assert.equal(seen.contains(b), true, "plain membership does not refresh recency");
  seen.add(c);
  assert.deepEqual(seen.stats(), { size: 2, capacity: 2, evictions: 1 });
  assert.deepEqual(seen.snapshot(), { [a]: true, [c]: true });
  const snapshot = seen.snapshot();
  delete snapshot[a];
  assert.equal(seen.contains(a), true);
  seen.add(a);
  assert.deepEqual(seen.stats(), { size: 2, capacity: 2, evictions: 1 });
  seen.add(d);
  assert.equal(seen.contains(c), false);
  assert.equal(seen.contains(a), true);
  assert.equal(seen.contains(d), true);
}

export async function alertEngineRepositoryContract(
  open: (options: EngineOptions) => Engine,
): Promise<void> {
  const delivered: Delivery[] = [];
  const channel: AlertChannel = { channel: "app", async send(delivery) {
    delivered.push(structuredClone(delivery));
    return { channel: "app", ok: true, error: null };
  } };
  const engine = open({
    rules: ["synthetic-rule-a", "synthetic-rule-b"].map(id => ({
      id, source: { kind: "token" as const, mint: fixture.mint }, firstTouchOnly: true, channels: ["app"],
    })),
    channels: [channel], firstTouchCapacity: 2,
  });
  const event = { mint: fixture.mint, quoteSize: 9_007_199_254_740_993n, at: fixture.at };
  assert.equal((await engine.handle(event, "synthetic-event")).sent, 2);
  const duplicate = await engine.handle(event, "synthetic-event");
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.sent, 0);
  const state = engine.state();
  delete state["synthetic-rule-a"]?.seen["synthetic-rule-a:" + fixture.mint];
  assert.equal((await engine.handle(event, "synthetic-next-event")).sent, 0);
  assert.equal(delivered.length, 2);
  assert.equal(Object.keys(engine.state()["synthetic-rule-a"]!.seen).length, 1);
  assert.equal(Object.keys(engine.state()["synthetic-rule-b"]!.seen).length, 1);
}

export interface DeliveryLog {
  channel(): AlertChannel;
  rows(): readonly unknown[];
}
export async function deliveryRepositoryContract(log: DeliveryLog): Promise<void> {
  const delivery: Delivery = { ruleId: fixture.ruleId, mint: fixture.mint,
    channels: ["app"], message: "Synthetic delivery", at: fixture.at };
  assert.deepEqual(log.rows(), []);
  assert.deepEqual(await log.channel().send(delivery), { channel: "app", ok: true, error: null });
  const first = { ...structuredClone(delivery), channel: "app" };
  assert.deepEqual(log.rows(), [first]);
  assert.deepEqual(await log.channel().send(delivery), { channel: "app", ok: true, error: null });
  // The channel is a writer, not event dedupe. Equal calls remain two rows.
  assert.deepEqual(log.rows(), [first, first]);
  delivery.channels.push("telegram");
  assert.deepEqual(log.rows(), [first, first], "mutating the caller's delivery cannot rewrite recorded rows");
}
