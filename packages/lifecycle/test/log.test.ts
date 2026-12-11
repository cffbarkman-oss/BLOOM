import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  FileEventLog, InMemoryEventLog, LIFECYCLE_EVENT_TYPES, LifecycleLogError, lifecycleEventId,
} from "../src/index.js";
import type { AmountReceipt, LifecycleEvent, LoggedLifecycleEvent } from "../src/index.js";
import type { Amount, Evidence } from "@bark/project";
import {
  SYNTHETIC_AMOUNT, SYNTHETIC_EVIDENCE, SYNTHETIC_TIME, syntheticEvent,
} from "./fixtures/event.synthetic.js";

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

test("every event variant round-trips both asset identities and signed bigint boundary amounts", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const dates = ["2028-02-29T23:59:59.123456+05:30", "2027-01-01T00:00:00-03:30"];
  let ticks = 0;
  const log = new FileEventLog(path, () => dates[ticks++ % dates.length]);
  const expected: LoggedLifecycleEvent[] = [];
  let sample = 42n;
  for (const type of LIFECYCLE_EVENT_TYPES) {
    // Include zero and adjacent integers around safe Number, uint64, and wider boundaries.
    for (const exponent of [0, 53, 64, 128]) {
      const boundary = 1n << BigInt(exponent);
      // Fixed-seed bounded sampling as well as exact boundary values.
      sample = (sample * 6364136223846793005n + 1n) & ((1n << 64n) - 1n);
      const units = [0n, boundary - 1n, boundary, boundary + 1n, -boundary - 1n, sample, -sample];
      const amounts: Amount[] = units.map((value, index) => ({
        asset: index % 2 === 0
          ? { kind: "projectToken", projectId: "synthetic-token", chain: "simulation", decimals: 0 }
          : { ...SYNTHETIC_AMOUNT.asset, decimals: Number.MAX_SAFE_INTEGER },
        units: value,
      }));
      const input = syntheticEvent(type, "synthetic-key-" + expected.length);
      const event: LifecycleEvent = {
        ...input,
        step: {
          ...input.step,
          amountsSpent: { status: "observed", evidence: SYNTHETIC_EVIDENCE, value: amounts },
        },
      };
      const record = {
        id: lifecycleEventId(event),
        recordedAt: dates[expected.length % dates.length],
        event,
      };
      expected.push(record);
      assert.deepEqual(log.append(event), record);
    }
  }
  assert.equal(ticks, expected.length);
  const bytes = readFileSync(path, "utf8");
  const lines = bytes.trimEnd().split("\n");
  assert.equal(lines.length, expected.length);
  for (const [index, entry] of expected.entries()) {
    const spent = entry.event.step.amountsSpent;
    if (spent.status !== "observed") assert.fail("synthetic spent observation");
    assert.deepEqual(JSON.parse(lines[index]).event.step.amountsSpent.value.map(
      (amount: { units: string }) => amount.units,
    ), spent.value.map(amount => amount.units.toString()));
  }
  const reopened = new FileEventLog(path, () => { throw new Error("duplicate must not use clock"); });
  assert.deepEqual(reopened.replay(), expected);
  function reverseKeys(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(reverseKeys);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).reverse().map(([key, child]) => [key, reverseKeys(child)]));
    }
    return value;
  }
  for (const entry of expected) {
    const reordered = reverseKeys(entry.event) as LifecycleEvent;
    assert.notDeepEqual(Object.keys(reordered.step), Object.keys(entry.event.step));
    assert.deepEqual(reopened.append(reordered), entry);
  }
  assert.equal(readFileSync(path, "utf8"), bytes);
});

test("file round-trip keeps unknown, unavailable and observed transfer receipts and finality independent", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const log = new FileEventLog(path, clock);
  const expected: LifecycleEvent[] = [];
  function observation<T>(index: number, value: T): Evidence<T> {
    if (index === 0) return { status: "unknown" };
    if (index === 1) return { status: "unavailable", reason: "synthetic unavailable" };
    return { status: "observed", evidence: SYNTHETIC_EVIDENCE, value };
  }
  function receipt(label: string, units: bigint): AmountReceipt {
    return {
      receiptId: "synthetic-receipt-" + label, accountId: "synthetic-account-" + label,
      amount: { ...SYNTHETIC_AMOUNT, units },
    };
  }
  // Every combination of independent statuses, including observed zero/empty values.
  for (const source of [0, 1, 2]) {
    for (const transit of [0, 1, 2]) {
      for (const destination of [0, 1, 2]) {
        const input = syntheticEvent("incomplete-recorded", "synthetic-status-" + expected.length);
        const event: LifecycleEvent = {
          ...input,
          step: {
            ...input.step,
            confirmation: observation(source, "confirmed" as const),
            finality: observation(destination, "finalized" as const),
            actualStage: observation(transit, "funding" as const),
            amountsSpent: observation(source, []),
            unusedReserves: observation(transit, [{ ...SYNTHETIC_AMOUNT, units: 0n }]),
            receipts: {
              sourceDebit: observation(source, receipt("source", 0n)),
              inTransit: observation(transit, receipt("transit", 2n)),
              destinationSpendability: observation(destination, receipt("destination", 3n)),
            },
          },
        };
        expected.push(event);
        log.append(event);
      }
    }
  }
  assert.equal(expected.length, 27);
  assert.deepEqual(new FileEventLog(path, clock).replay().map(entry => entry.event), expected);
});

test("nested changes under the same idempotency key conflict without consuming clock or writing", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  let ticks = 0;
  const log = new FileEventLog(path, () => { ticks++; return SYNTHETIC_TIME; });
  const original = log.append(syntheticEvent());
  const bytes = readFileSync(path, "utf8");
  const changed = syntheticEvent();
  const reserves = changed.step.unusedReserves;
  if (reserves.status !== "observed") assert.fail("synthetic reserve observation");
  Object.assign(reserves.value[0], { units: SYNTHETIC_AMOUNT.units + 1n });
  assert.throws(() => log.append(changed), /conflicting reuse/);
  assert.equal(ticks, 1);
  assert.deepEqual(log.replay(), [original]);
  assert.equal(readFileSync(path, "utf8"), bytes);
});

test("malformed evidence shapes and asset precision cannot enter the log or consume clock values", () => {
  let ticks = 0;
  const log = new InMemoryEventLog(() => { ticks++; return SYNTHETIC_TIME; });
  const malformedSteps = [
    { actualStage: { status: "observed", value: "incomplete", evidence: SYNTHETIC_EVIDENCE } },
    { finality: { status: "unknown", value: "finalized" } },
    { ownership: { status: "unavailable", reason: "" } },
    { amountsSpent: { status: "observed", value: [] } },
    { unusedReserves: { status: "observed", value: Array(1), evidence: SYNTHETIC_EVIDENCE } },
    { permittedNextActions: { status: "observed", value: ["unknown"], evidence: SYNTHETIC_EVIDENCE } },
    { receipts: { sourceDebit: { status: "unknown" }, inTransit: { status: "unknown" } } },
  ];
  for (const fields of malformedSteps) {
    const input = syntheticEvent();
    Object.assign(input.step, fields);
    assert.throws(() => log.append(input), LifecycleLogError, JSON.stringify(fields));
  }
  for (const decimals of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity]) {
    const input = syntheticEvent();
    const spent = input.step.amountsSpent;
    if (spent.status !== "observed") assert.fail("synthetic spent observation");
    Object.assign(spent.value[0].asset, { decimals });
    assert.throws(() => log.append(input), LifecycleLogError, String(decimals));
  }
  assert.equal(ticks, 0);
  assert.deepEqual(log.replay(), []);
});

test("file reload rejects noncanonical amount units, blank lines and unterminated complete records", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  new FileEventLog(path, clock).append(syntheticEvent());
  const valid = readFileSync(path, "utf8");
  for (const units of ["00", "-0", "+1", " 1", "1 ", "1.0", "1e2", "1\n"]) {
    const invalid = valid.replace('"units":"0"', '"units":' + JSON.stringify(units));
    assert.notEqual(invalid, valid);
    writeFileSync(path, invalid);
    assert.throws(() => new FileEventLog(path, clock), /invalid lifecycle log line 1/, units);
    assert.equal(readFileSync(path, "utf8"), invalid);
  }
  for (const invalid of [valid + "\n", valid.slice(0, -1)]) {
    writeFileSync(path, invalid);
    assert.throws(() => new FileEventLog(path, clock), LifecycleLogError);
    assert.equal(readFileSync(path, "utf8"), invalid);
  }
});

test("file reload rejects fractional asset precision before JSON number rounding", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const original = new FileEventLog(path, clock).append(syntheticEvent());
  const valid = readFileSync(path, "utf8");
  for (const literal of ["9.0", "90e-1", "0.9e1"]) {
    const exact = valid.replace('"decimals":9', '"decimals":' + literal);
    assert.notEqual(exact, valid);
    writeFileSync(path, exact);
    assert.deepEqual(new FileEventLog(path, clock).replay(), [original]);
  }
  for (const literal of ["9.0000000000000001", "9007199254740990.9", "1e-400"]) {
    const invalid = valid.replace('"decimals":9', '"decimals":' + literal);
    assert.notEqual(invalid, valid);
    writeFileSync(path, invalid);
    assert.throws(() => new FileEventLog(path, clock), /invalid lifecycle log line 1/, literal);
    assert.equal(readFileSync(path, "utf8"), invalid);
  }
});

test("invalid clock observations leave no persisted entry and a later valid clock permits retry", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  let current = "";
  const log = new FileEventLog(path, () => current);
  for (const timestamp of [
    "1900-02-29T00:00:00Z", "2026-04-31T00:00:00Z", "2026-01-01T24:00:00Z",
    "2026-01-01T00:60:00Z", "2026-01-01T00:00:00", "2026-01-01T00:00:00+24:00",
    "2026-01-01T00:00:00Z\n",
  ]) {
    current = timestamp;
    assert.throws(() => log.append(syntheticEvent()), LifecycleLogError, timestamp);
    assert.deepEqual(log.replay(), []);
    assert.equal(existsSync(path), false);
  }
  current = "2000-02-29T00:00:00-05:30";
  const result = log.append(syntheticEvent());
  assert.equal(result.recordedAt, current);
  assert.deepEqual(new FileEventLog(path, clock).replay(), [result]);
});

test("write failure after a successful append retains readable committed records and latches further writes", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const backup = join(dir, "backup.synthetic.jsonl");
  const log = new FileEventLog(path, clock);
  const original = log.append(syntheticEvent());
  const bytes = readFileSync(path, "utf8");
  renameSync(path, backup);
  mkdirSync(path);
  assert.throws(() => log.append(syntheticEvent("failure-recorded", "synthetic-second")), /append failed/);
  assert.deepEqual(log.replay(), [original]);
  rmSync(path, { recursive: true });
  renameSync(backup, path);
  assert.deepEqual(log.append(syntheticEvent()), original); // Read-only idempotent lookup.
  assert.throws(() => log.append(syntheticEvent("failure-recorded", "synthetic-third")), /writes stopped/);
  assert.equal(readFileSync(path, "utf8"), bytes);
  assert.deepEqual(new FileEventLog(path, clock).replay(), [original]);
});

test("an accidental recursive append from the injected clock cannot publish a duplicate record", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  let clockCalls = 0;
  const input = syntheticEvent();
  const log = new FileEventLog(path, () => {
    if (++clockCalls === 1) log.append(input);
    return SYNTHETIC_TIME;
  });
  assert.throws(() => log.append(input), LifecycleLogError);
  assert.equal(clockCalls, 1);
  assert.deepEqual(log.replay(), []);
  assert.equal(existsSync(path), false);
  const result = log.append(input);
  assert.equal(clockCalls, 2);
  assert.deepEqual(log.replay(), [result]);
  assert.deepEqual(new FileEventLog(path, clock).replay(), [result]);
});

test("a relative event-log path remains bound to its original file after a working-directory change", t => {
  const dir = mkdtempSync(join(tmpdir(), "lifecycle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const originalDir = join(dir, "initial");
  const otherDir = join(dir, "other");
  mkdirSync(originalDir);
  mkdirSync(otherDir);
  const relativePath = "events.synthetic.jsonl";
  const originalPath = join(originalDir, relativePath);
  const otherPath = join(otherDir, relativePath);
  const prior = new FileEventLog(originalPath, clock).append(syntheticEvent());
  const priorCwd = process.cwd();
  try {
    process.chdir(originalDir);
    const log = new FileEventLog(relativePath, clock);
    process.chdir(otherDir);
    const result = log.append(syntheticEvent("failure-recorded", "synthetic-second"));
    assert.deepEqual(new FileEventLog(originalPath, clock).replay(), [prior, result]);
    assert.equal(existsSync(otherPath), false);
  } finally {
    process.chdir(priorCwd);
  }
});
