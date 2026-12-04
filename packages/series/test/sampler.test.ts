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

test("AUD-164 starts reads only within the elapsed budget, with independent sample timestamps", async () => {
  let elapsed = 0;
  let wall = 10_000;
  const run = await sampleFor({
    intervalMs: 1000,
    durationMs: 2000,
    now: () => wall,
    elapsedNow: () => elapsed,
    sleep: async (ms) => { elapsed += ms + 100; wall += ms; },
    read: async () => 4,
  });
  assert.deepEqual(run.points, [
    { at: new Date(10_000).toISOString(), value: 4 },
    { at: new Date(11_000).toISOString(), value: 4 },
  ]);
});

test("AUD-164 finishes an already-started slow read without starting a new one", async () => {
  const clock = fakeClock();
  const run = await sampleFor({
    intervalMs: 1000,
    durationMs: 1000,
    now: clock.now,
    sleep: clock.sleep,
    read: async () => { await clock.sleep(1500); return 8; },
  });
  assert.deepEqual(run.points, [{ at: new Date(1000).toISOString(), value: 8 }]);
  assert.equal(run.failures, 0);
  assert.equal(run.lateReads, 1);
});

test("AUD-164 reports late completion independently of the read outcome", async () => {
  for (const outcome of ["unavailable", "failure", "sample"]) {
    const clock = fakeClock();
    const run = await sampleFor({
      intervalMs: 1000,
      durationMs: 1000,
      now: clock.now,
      sleep: clock.sleep,
      read: async () => {
        await clock.sleep(1001);
        if (outcome === "failure") throw new Error("read failed");
        return outcome === "unavailable" ? null : 3;
      },
    });
    assert.equal(run.lateReads, 1);
    assert.equal(run.failures, outcome === "failure" ? 1 : 0);
    assert.equal(run.unmeasured, outcome === "unavailable" ? 1 : 0);
    assert.equal(run.points.length, outcome === "sample" ? 1 : 0);
  }
});

test("AUD-164 exact-end completion is not late; sink time is not read time", async () => {
  const clock = fakeClock();
  const run = await sampleFor({
    intervalMs: 1000,
    durationMs: 1000,
    now: clock.now,
    sleep: clock.sleep,
    read: async () => { await clock.sleep(1000); return 8; },
    onPoint: () => { void clock.sleep(1); },
  });
  assert.equal(run.lateReads, 0);
  assert.equal(run.points.length, 1);
});

test("AUD-164 checks the budget immediately before read invocation", async () => {
  let elapsed = 0;
  let reads = 0;
  const run = await sampleFor({
    intervalMs: 1000,
    durationMs: 1000,
    elapsedNow: () => elapsed,
    now: () => { if (reads > 0) elapsed += 1; return 10_000 + elapsed; },
    sleep: async (ms) => { elapsed += ms; },
    read: async () => { reads += 1; return 9; },
  });
  assert.equal(reads, 1);
  assert.equal(run.lateReads, 0);
});

test("AUD-164 a delayed timer cannot schedule a read past the end of the watch", async () => {
  const clock = fakeClock();
  const run = await sampleFor({
    intervalMs: 1000,
    durationMs: 1000,
    now: clock.now,
    sleep: (ms) => clock.sleep(ms + 50),
    read: async () => 5,
  });
  assert.deepEqual(run.points, [{ at: new Date(1000).toISOString(), value: 5 }]);
});

test("AUD-164 a wall-clock correction does not extend the elapsed read budget", async () => {
  let elapsed = 0;
  let wall = 20_000;
  const run = await sampleFor({
    intervalMs: 1000,
    durationMs: 1000,
    now: () => wall,
    elapsedNow: () => elapsed,
    sleep: async (ms) => { elapsed += ms; wall -= 100; },
    read: async () => 2,
  });
  assert.deepEqual(run.points.map((point) => point.at), [
    new Date(20_000).toISOString(), new Date(19_900).toISOString(),
  ]);
});
