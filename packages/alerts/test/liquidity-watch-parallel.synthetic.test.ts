import assert from "node:assert/strict";
import { test } from "node:test";
import { LiquidityWatch } from "../src/liquidity-watch.js";

/** One macrotask turn: every promise step that can run without a new settlement has run. */
const turn = () => new Promise<void>(resolve => { setImmediate(resolve); });

interface Read {
  mint: string;
  resolve: (usd: number | null) => void;
  reject: (reason?: unknown) => void;
}

/** A provider whose reads stay in flight until the test settles them. */
function heldProvider() {
  const started: string[] = [];
  const inFlight: Read[] = [];
  let peak = 0;
  const provider = (mint: string) => new Promise<number | null>((resolve, reject) => {
    const leave = () => { inFlight.splice(inFlight.indexOf(read), 1); };
    const read: Read = {
      mint,
      resolve: usd => { leave(); resolve(usd); },
      reject: reason => { leave(); reject(reason); },
    };
    started.push(mint);
    inFlight.push(read);
    peak = Math.max(peak, inFlight.length);
  });
  const find = (mint: string): Read => {
    const read = inFlight.find(candidate => candidate.mint === mint);
    assert.ok(read, mint + " is not in flight");
    return read;
  };
  return { provider, started, inFlight, find, peak: () => peak };
}

const names = (count: number) => Array.from({ length: count }, (_, index) => "m" + index);

test("a long list keeps exactly four reads in flight until fewer mints remain", async () => {
  const held = heldProvider();
  const mints = names(9);
  const round = new LiquidityWatch().poll(mints, held.provider, 1);
  await turn();
  for (let settled = 0; settled < mints.length; settled += 1) {
    assert.equal(held.inFlight.length, Math.min(4, mints.length - settled), "after " + settled + " settled");
    // The newest read settles first, so a freed slot refills while older reads still wait.
    held.inFlight.at(-1)!.resolve(settled);
    await turn();
  }
  assert.equal(held.peak(), 4);
  assert.deepEqual(held.started, mints);
  assert.equal((await round).observed, 9);
});

test("a round of twenty equally slow mints takes five waits", async () => {
  const held = heldProvider();
  const round = new LiquidityWatch().poll(names(20), held.provider, 1);
  await turn();
  let waits = 0;
  while (held.inFlight.length > 0) {
    waits += 1;
    for (const read of [...held.inFlight]) read.resolve(100);
    await turn();
  }
  assert.equal(waits, 5);
  assert.equal((await round).observed, 20);
});

test("a short list starts one read per mint and an empty list starts none", async () => {
  for (const count of [0, 1, 3, 4]) {
    const held = heldProvider();
    const round = new LiquidityWatch().poll(names(count), held.provider, 1);
    await turn();
    assert.deepEqual(held.started, names(count));
    for (const read of [...held.inFlight]) read.resolve(5);
    const result = await round;
    assert.deepEqual(result.readings.map(reading => reading.mint), names(count));
    assert.equal(result.observed, count);
    assert.deepEqual(result.failed, []);
  }
});

test("results follow input order when the first mint is slowest", async () => {
  const held = heldProvider();
  const watch = new LiquidityWatch();
  for (const mint of ["slow", "b", "c"]) watch.observe(mint, 100, 1);
  const before = watch.toJSON();
  const round = watch.poll(["slow", "x", "b", "c", "y", "d"], held.provider, 2);
  await turn();
  held.find("c").resolve(20);
  held.find("b").resolve(30);
  held.find("x").reject(new Error("synthetic outage"));
  await turn();
  held.find("d").resolve(7);
  held.find("y").reject(new Error("synthetic outage"));
  await turn();
  assert.deepEqual(held.inFlight.map(read => read.mint), ["slow"]);
  assert.deepEqual(watch.toJSON(), before, "no baseline moves while a read is still in flight");
  held.find("slow").resolve(40);

  const result = await round;
  assert.deepEqual(result.readings, [
    { mint: "slow", usd: 40, observedAt: 2 },
    { mint: "b", usd: 30, observedAt: 2 },
    { mint: "c", usd: 20, observedAt: 2 },
    { mint: "d", usd: 7, observedAt: 2 },
  ]);
  assert.deepEqual(result.alerts.map(alert => [alert.mint, alert.dropBps]), [["slow", 6000], ["b", 7000], ["c", 8000]]);
  assert.deepEqual(result.failed, ["x", "y"]);
  assert.equal(result.observed, 4);
});

test("every possible completion order of a round gives the same result and saved state", async () => {
  // "twice" is listed two times: its second reading must win, whichever read finishes first.
  const mints = ["drop", "twice", "failed", "none", "twice", "fresh"];
  const answers = [40, 50, new Error("synthetic outage"), null, 90, 10];
  const expected = {
    alerts: [["drop", 6000], ["twice", 5000]],
    observed: 4,
    readings: [
      { mint: "drop", usd: 40, observedAt: 2 },
      { mint: "twice", usd: 50, observedAt: 2 },
      { mint: "twice", usd: 90, observedAt: 2 },
      { mint: "fresh", usd: 10, observedAt: 2 },
    ],
    failed: ["failed"],
  };
  const saved = JSON.stringify({
    drop: { usd: 40, observedAt: 2, peakUsd: 100, lastAlertAt: 2 },
    twice: { usd: 90, observedAt: 2, peakUsd: 100, lastAlertAt: 2 },
    failed: { usd: 100, observedAt: 1, peakUsd: 100 },
    none: { usd: 100, observedAt: 1, peakUsd: 100 },
    fresh: { usd: 10, observedAt: 2, peakUsd: 10 },
  });

  /** Runs one schedule. Each choice picks which read in flight settles next; returns the options at each step. */
  const run = async (choices: number[]): Promise<number[]> => {
    const watch = new LiquidityWatch();
    for (const mint of ["drop", "twice", "failed", "none"]) watch.observe(mint, 100, 1);
    const settlers: ((() => void) | undefined)[] = [];
    let calls = 0;
    const round = watch.poll(mints, () => new Promise((resolve, reject) => {
      const position = calls++;
      const answer = answers[position];
      settlers[position] = () => { if (answer instanceof Error) reject(answer); else resolve(answer!); };
    }), 2);
    await turn();
    const options: number[] = [];
    for (let step = 0; step < mints.length; step += 1) {
      const waiting = settlers.flatMap((settle, position) => settle === undefined ? [] : [position]);
      options.push(waiting.length);
      const position = waiting[choices[step] ?? 0]!;
      settlers[position]!();
      settlers[position] = undefined;
      await turn();
    }
    const result = await round;
    const label = "schedule " + choices.join("");
    assert.deepEqual({ ...result, alerts: result.alerts.map(alert => [alert.mint, alert.dropBps]) }, expected, label);
    assert.equal(JSON.stringify(watch), saved, label);
    return options;
  };

  // Counts through the schedules like an odometer whose wheel sizes are the options seen at each step.
  let schedules = 0;
  let choices: number[] | undefined = mints.map(() => 0);
  while (choices !== undefined) {
    const current: number[] = choices;
    const options = await run(current);
    schedules += 1;
    let wheel = current.length - 1;
    while (wheel >= 0 && current[wheel]! + 1 >= options[wheel]!) wheel -= 1;
    choices = wheel < 0 ? undefined : current.map((choice, step) => step < wheel ? choice : step === wheel ? choice + 1 : 0);
  }
  // Four reads to choose from while mints are left to start, then three, two and one.
  assert.equal(schedules, 4 * 4 * 4 * 3 * 2 * 1);
});

test("a throw, a rejection and an undefined result each fail only their own mint", async () => {
  const watch = new LiquidityWatch();
  const bad: Record<string, () => unknown> = {
    throws: () => { throw new Error("synthetic synchronous failure"); },
    rejects: () => Promise.reject(new Error("synthetic outage")),
    rejectsEmpty: () => Promise.reject(undefined),
    undefinedResult: () => Promise.resolve(undefined),
    bareUndefined: () => undefined,
    text: () => Promise.resolve("100"),
    notANumber: () => Promise.resolve(NaN),
    negative: () => Promise.resolve(-1),
  };
  const mints = Object.keys(bad).flatMap(mint => [mint, "good-" + mint]);
  for (const mint of Object.keys(bad)) watch.observe(mint, 100, 1);
  const provider = (mint: string) => (Object.hasOwn(bad, mint) ? bad[mint]!() : Promise.resolve(70)) as Promise<number | null>;

  const result = await watch.poll(mints, provider, 2);
  assert.deepEqual(result.failed, Object.keys(bad));
  assert.deepEqual(result.readings.map(reading => reading.mint), Object.keys(bad).map(mint => "good-" + mint));
  assert.equal(result.observed, 8);
  assert.deepEqual(result.alerts, [], "a failed read is never a drop to zero");
  for (const mint of Object.keys(bad)) assert.deepEqual(watch.entry(mint), { usd: 100, observedAt: 1, peakUsd: 100 });
});

test("failed reads free their slot, so a dead provider cannot stall the rest of the list", async () => {
  const calls: string[] = [];
  const mints = names(11);
  const result = await new LiquidityWatch().poll(mints, async mint => {
    calls.push(mint);
    if (mint !== "m10") throw new Error("synthetic outage");
    return 100;
  }, 1);
  assert.deepEqual(calls, mints);
  assert.deepEqual(result.failed, names(10));
  assert.deepEqual(result.readings, [{ mint: "m10", usd: 100, observedAt: 1 }]);
});

test("rounds never overlap, even when an earlier read of the round has already failed", async () => {
  const watch = new LiquidityWatch();
  const first = heldProvider();
  const second = heldProvider();
  const third = heldProvider();
  const finished: number[] = [];
  const mints = names(5);
  const rounds = [first, second, third].map((held, index) =>
    watch.poll(mints, held.provider, index + 1).then(result => { finished.push(index + 1); return result; }));
  // Each round reads the list as it was when it was requested.
  mints.push("late");
  await turn();
  assert.equal(first.inFlight.length, 4);

  first.find("m1").reject(new Error("synthetic outage"));
  await turn();
  for (const mint of ["m2", "m3", "m4"]) first.find(mint).resolve(100);
  await turn();
  assert.deepEqual(first.inFlight.map(read => read.mint), ["m0"]);
  assert.deepEqual(second.started, [], "one slow read holds back the whole next round");
  assert.deepEqual(finished, []);

  first.find("m0").resolve(100);
  await turn();
  assert.deepEqual(finished, [1]);
  assert.deepEqual(second.started, names(4));
  assert.deepEqual(third.started, []);

  // A round in which every read fails still hands over to the next one.
  while (second.inFlight.length > 0) {
    second.inFlight[0]!.reject(new Error("synthetic outage"));
    await turn();
  }
  assert.deepEqual(finished, [1, 2]);
  assert.deepEqual(third.started, names(4));
  while (third.inFlight.length > 0) {
    third.inFlight[0]!.resolve(60);
    await turn();
  }

  const [one, two, three] = await Promise.all(rounds);
  assert.deepEqual(finished, [1, 2, 3]);
  assert.deepEqual(one!.failed, ["m1"]);
  assert.deepEqual(two!.failed, names(5));
  assert.deepEqual(three!.failed, []);
  assert.deepEqual(three!.alerts.map(alert => alert.mint), ["m0", "m2", "m3", "m4"]);
  assert.equal(watch.entry("late"), undefined);
});
