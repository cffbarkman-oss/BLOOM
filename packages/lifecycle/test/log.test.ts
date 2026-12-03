import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  FileEventLog, InMemoryEventLog, LifecycleLogError, lifecycleEventId,
} from "../src/index.js";
import type { LifecycleEvent } from "../src/index.js";
import { SYNTHETIC_AMOUNT, SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";

const clock = () => SYNTHETIC_TIME;

test("memory append is deterministic and idempotent without consuming another clock value", () => {
  let ticks = 0;
  const log = new InMemoryEventLog(() => { ticks++; return SYNTHETIC_TIME; });
  const input = syntheticEvent();
  const first = log.append(input);
  const { type, ...rest } = input;
  assert.deepEqual(log.append({ ...rest, type }), first);
  assert.equal(ticks, 1);
  assert.deepEqual(log.replay(), [first]);
  const otherClock = new InMemoryEventLog(() => "2026-02-01T00:00:00.000Z");
  assert.equal(otherClock.append(input).id, first.id);
  assert.match(first.id, /^[a-f0-9]{64}$/);
});

test("same idempotency key conflicts for different event content but is scoped to launch", () => {
  const log = new InMemoryEventLog(clock);
  const a = log.append(syntheticEvent());
  assert.throws(() => log.append(syntheticEvent("publication-observed")), LifecycleLogError);
  const b = log.append({ ...syntheticEvent(), launchId: "synthetic-other-launch" });
  assert.notEqual(a.id, b.id);
  assert.notEqual(
    lifecycleEventId({ launchId: "synthetic:a", idempotencyKey: "b" }),
    lifecycleEventId({ launchId: "synthetic", idempotencyKey: "a:b" }),
  );
  assert.deepEqual(log.replay(), [a, b]);
});

test("log snapshots do not alias input, append result or replay result", () => {
  const log = new InMemoryEventLog(clock);
  const input = syntheticEvent();
  const first = log.append(input);
  const before = log.replay();
  Object.assign(input.step, { stepId: "changed" });
  Object.assign(first.event.step, { stepId: "changed" });
  Object.assign(log.replay()[0].event.step, { stepId: "changed" });
  assert.deepEqual(log.replay(), before);
});

test("file log preserves append order, bigint amounts and independent observation states through reload", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const memory = new InMemoryEventLog(clock);
  const file = new FileEventLog(path, clock);
  const events = [syntheticEvent(), syntheticEvent("incomplete-recorded", "synthetic-key-2")];
  for (const event of events) assert.deepEqual(file.append(event), memory.append(event));
  const bytes = readFileSync(path, "utf8");
  assert.equal(bytes.trimEnd().split("\n").length, 2);
  assert.ok(bytes.includes('"' + SYNTHETIC_AMOUNT.units.toString() + '"'));
  const reopened = new FileEventLog(path, () => { throw new Error("duplicate must not use clock"); });
  assert.deepEqual(reopened.replay(), file.replay());
  assert.deepEqual(reopened.replay(), memory.replay());
  assert.deepEqual(reopened.append(events[0]), file.replay()[0]);
  assert.equal(readFileSync(path, "utf8"), bytes);
  const step = reopened.replay()[1].event.step;
  assert.equal(step.actualStage.status, "observed");
  assert.equal(step.confirmation.status, "observed");
  assert.deepEqual(step.finality, { status: "unknown" });
  assert.equal(step.receipts.sourceDebit.status, "observed");
  assert.equal(step.receipts.inTransit.status, "unavailable");
  assert.equal(step.receipts.destinationSpendability.status, "unknown");
  assert.equal(step.amountsSpent.status === "observed" && step.amountsSpent.value[0].units, 0n);
  assert.equal(step.unusedReserves.status === "observed" && step.unusedReserves.value[0].units, SYNTHETIC_AMOUNT.units);
});

test("file log rejects a conflicting idempotency key across restart, without appending", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const file = new FileEventLog(path, clock);
  file.append(syntheticEvent());
  const bytes = readFileSync(path, "utf8");
  const reopened = new FileEventLog(path, clock);
  assert.throws(() => reopened.append(syntheticEvent("failure-recorded")), LifecycleLogError);
  assert.equal(readFileSync(path, "utf8"), bytes);
});

test("file log refuses torn, malformed, wrong-id and duplicate log lines, not silently skipping them", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  new FileEventLog(path, clock).append(syntheticEvent());
  const valid = readFileSync(path, "utf8");
  for (const corrupt of [
    valid + "{", valid + "{}\n", valid + valid,
    valid.replace(/"id":"[a-f0-9]{64}"/, '"id":"wrong"'),
    valid.replace('"finality":{"status":"unknown"},', ""),
    valid.replace('"units":"0"', '"units":0'),
  ]) {
    writeFileSync(path, corrupt);
    assert.throws(() => new FileEventLog(path, clock), LifecycleLogError);
    assert.equal(readFileSync(path, "utf8"), corrupt);
  }
  const invalidUtf8 = Buffer.from(valid);
  invalidUtf8[invalidUtf8.indexOf("synthetic-launch")] = 0xff;
  writeFileSync(path, invalidUtf8);
  assert.throws(() => new FileEventLog(path, clock), /invalid UTF-8/);
  assert.deepEqual(readFileSync(path), invalidUtf8);
});

test("failed file append is not visible in memory and subsequent writes stop", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const file = new FileEventLog(path, clock);
  mkdirSync(path);
  assert.throws(() => file.append(syntheticEvent()), LifecycleLogError);
  assert.deepEqual(file.replay(), []);
  rmSync(path, { recursive: true });
  assert.throws(() => file.append(syntheticEvent()), /writes stopped/);
  assert.deepEqual(file.replay(), []);
});

test("append refuses missing fields or an amount that was not actually bigint", () => {
  const log = new InMemoryEventLog(clock);
  const malformed = syntheticEvent();
  const { finality: _finality, ...step } = malformed.step;
  assert.throws(() => log.append({ ...malformed, step } as LifecycleEvent), LifecycleLogError);
  const stringAmount = syntheticEvent();
  if (stringAmount.step.amountsSpent.status !== "observed") assert.fail("synthetic evidence");
  Object.assign(stringAmount.step.amountsSpent.value[0], { units: "0" });
  assert.throws(() => log.append(stringAmount), LifecycleLogError);
  const wrongFinality = syntheticEvent();
  Object.assign(wrongFinality.step, { finality: wrongFinality.step.confirmation });
  assert.throws(() => log.append(wrongFinality), LifecycleLogError);
  const invalidClock = new InMemoryEventLog(() => "2026-02-31T00:00:00.000Z");
  assert.throws(() => invalidClock.append(syntheticEvent()), LifecycleLogError);
  assert.deepEqual(invalidClock.replay(), []);
  assert.deepEqual(log.replay(), []);
});

test("file log appends to a reopened log without rewriting prior lines", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  new FileEventLog(path, clock).append(syntheticEvent());
  const before = readFileSync(path, "utf8");
  const reopened = new FileEventLog(path, clock);
  reopened.append(syntheticEvent("failure-recorded", "synthetic-new-key"));
  assert.ok(readFileSync(path, "utf8").startsWith(before));
  assert.deepEqual(new FileEventLog(path, clock).replay(), reopened.replay());
});
