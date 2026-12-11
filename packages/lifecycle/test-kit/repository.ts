/** Development-only repository checks for observation records, not transitions. */
import assert from "node:assert/strict";
import { lifecycleEventId, type LifecycleEventLog } from "../src/log.js";
import type { LifecycleEvent } from "../src/events.js";
import { syntheticEvent, SYNTHETIC_AMOUNT } from "../test/fixtures/event.synthetic.js";

export interface LifecycleRepositoryAdapter {
  open(clock: () => string): LifecycleEventLog;
  /** Durable adapters must reopen the same isolated journal, not reuse a handle. */
  reopen?(clock: () => string): LifecycleEventLog;
}

export function lifecycleRepositoryContract(adapter: LifecycleRepositoryAdapter): void {
  let now = "2026-02-02T00:00:00.123456+05:30";
  let calls = 0;
  const clock = () => { calls++; return now; };
  let log = adapter.open(clock);
  assert.deepEqual(log.replay(), []);

  const event = syntheticEvent();
  const original = structuredClone(event);
  const expected = { id: lifecycleEventId(original), recordedAt: now, event: original };
  const entry = log.append(event);
  assert.deepEqual(entry, expected);
  assert.equal(calls, 1);
  // Replay is structural, not dependent on object key order.
  const { type, ...fields } = original;
  assert.deepEqual(log.append({ ...fields, type }), expected);
  assert.equal(calls, 1);
  Reflect.set(event.step, "stepId", "synthetic-mutated-input");
  Reflect.set(entry.event.step, "stepId", "synthetic-mutated-result");
  Reflect.set(log.replay()[0].event.step, "stepId", "synthetic-mutated-read");
  assert.deepEqual(log.replay(), [expected]);

  log = adapter.reopen?.(clock) ?? log;
  assert.deepEqual(log.replay(), [expected]);
  assert.deepEqual(log.append(original), expected);
  assert.throws(() => log.append(syntheticEvent("failure-recorded")), { name: "LifecycleLogError" });
  assert.equal(calls, 1);
  const otherLaunch = { ...syntheticEvent(), launchId: "synthetic-other-launch" };
  now = "2026-01-01T00:00:00Z";
  const second = { id: lifecycleEventId(otherLaunch), recordedAt: now, event: otherLaunch };
  assert.deepEqual(log.append(otherLaunch), second);
  const malformed = syntheticEvent("incomplete-recorded", "synthetic-invalid");
  Reflect.set(malformed.step, "amountsSpent", { status: "observed", value: [{ ...SYNTHETIC_AMOUNT, units: 1 }] });
  assert.throws(() => log.append(malformed as LifecycleEvent), { name: "LifecycleLogError" });
  assert.equal(calls, 2);
  assert.notEqual(expected.id, second.id);

  log = adapter.reopen?.(clock) ?? log;
  assert.deepEqual(log.replay(), [expected, second]);
  const [first] = log.replay();
  assert.deepEqual(first.event.step.finality, { status: "unknown" });
  assert.deepEqual(first.event.step.receipts.inTransit, { status: "unavailable", reason: "synthetic receipt unavailable" });
  if (first.event.step.unusedReserves.status !== "observed") assert.fail("missing supplied reserves");
  assert.equal(first.event.step.unusedReserves.value[0].units, SYNTHETIC_AMOUNT.units);
  assert.deepEqual(log.append(otherLaunch), second);
  assert.equal(calls, 2);
}
