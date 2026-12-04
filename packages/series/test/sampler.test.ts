import assert from "node:assert/strict";
import { test } from "node:test";
import { sampleFor } from "../src/index.js";

function fakeClock() {
  let time = 1_000; // ms
  return {
    now: () => time,
    sleep: async (ms: number) => { time += ms; },
  };
}

test("samples until the duration would be exceeded", async () => {
  const clock = fakeClock();
  let reads = 0;
  const run = await sampleFor({
    intervalMs: 1_000,
    durationMs: 3_000,
    read: async () => { reads += 1; return 1; },
    now: clock.now,
    sleep: clock.sleep,
  });
  assert.equal(reads, 4, "t=0,1,2,3 then t=4 would exceed 3s");
  assert.equal(run.points.length, 4);
});

test("a failing read is counted, never turned into a zero", async () => {
  const clock = fakeClock();
  let call = 0;
  const run = await sampleFor({
    intervalMs: 1_000,
    durationMs: 2_000,
    read: async () => { call += 1; if (call === 2) throw new Error("socket"); return 5; },
    now: clock.now,
    sleep: clock.sleep,
  });
  assert.equal(run.failures, 1);
  assert.equal(run.points.length, 2, "three reads, one failed: two samples");
  assert.deepEqual(run.points.map((point) => point.value), [5, 5]);
});

test("a null read is unmeasured, not a zero and not a failure", async () => {
  const clock = fakeClock();
  const run = await sampleFor({
    intervalMs: 1_000,
    durationMs: 2_000,
    read: async () => null,
    now: clock.now,
    sleep: clock.sleep,
  });
  assert.equal(run.unmeasured, 3);
  assert.equal(run.failures, 0);
  assert.equal(run.points.length, 0);
});

test("onPoint sees each accepted sample with its timestamp", async () => {
  const clock = fakeClock();
  const seen: string[] = [];
  await sampleFor({
    intervalMs: 1_000,
    durationMs: 1_000,
    read: async () => 7,
    now: clock.now,
    sleep: clock.sleep,
    onPoint: (point) => seen.push(point.value + "@" + point.at),
  });
  assert.equal(seen.length, 2);
  assert.match(seen[0] as string, /^7@/);
});


test("AUD-078: a failed sample sink does not acknowledge a point", async () => {
  const clock = fakeClock();
  let reads = 0;
  const run = await sampleFor({
    intervalMs: 1_000,
    durationMs: 3_000,
    read: async () => {
      reads += 1;
      if (reads === 2) throw new Error("read failed");
      return reads === 3 ? null : reads;
    },
    now: clock.now,
    sleep: clock.sleep,
    onPoint: (point) => { if (point.value === 1) throw new Error("write failed"); },
  });
  assert.equal(run.failures, 2);
  assert.equal(run.unmeasured, 1);
  assert.deepEqual(run.points.map((point) => point.value), [4]);
});
