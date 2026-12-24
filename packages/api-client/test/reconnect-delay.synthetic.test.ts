import assert from "node:assert/strict";
import { test } from "node:test";
import { catchUpDelayMs, failuresAfter, RECONNECT, reconnectDelayMs } from "../src/reconnect-delay.js";

// Synthetic timing only: these tests compute delays and never wait for one.
const longestDelayMs = 2_147_483_647;
const none = () => 0;
const half = () => 0.5;
/** Outside [0, 1), so the whole window is waited. */
const full = () => 1;
const absent = [undefined, 0, -0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

test("the window doubles from 1 s and stops at 30 s once retry: is known", () => {
  const serverRetryMs = 3_000;
  const windows = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000];
  windows.forEach((windowMs, failures) => {
    assert.equal(reconnectDelayMs({ failures, serverRetryMs }, none), serverRetryMs);
    assert.equal(reconnectDelayMs({ failures, serverRetryMs }, half), serverRetryMs + windowMs / 2);
    assert.equal(reconnectDelayMs({ failures, serverRetryMs }, full), serverRetryMs + windowMs);
  });
  for (const failures of [1_000, 2 ** 31, Number.MAX_SAFE_INTEGER]) {
    assert.equal(reconnectDelayMs({ failures, serverRetryMs }, full), serverRetryMs + 30_000);
  }
});

test("an unknown retry: widens only the first window to 5 s", () => {
  const windows = [5_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000];
  for (const serverRetryMs of absent) {
    windows.forEach((windowMs, failures) => {
      assert.equal(reconnectDelayMs({ failures, serverRetryMs }, none), 0);
      assert.equal(reconnectDelayMs({ failures, serverRetryMs }, full), windowMs);
    });
  }
  assert.equal(reconnectDelayMs({ failures: 0 }, full), 5_000);
});

test("a count that is not a positive safe integer means no failure", () => {
  for (const failures of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    assert.equal(reconnectDelayMs({ failures }, full), 5_000);
    assert.equal(reconnectDelayMs({ failures, serverRetryMs: 3_000 }, full), 4_000);
  }
});

test("Retry-After sets the floor in seconds and spreads clients over at least 10 s", () => {
  const windows = [10_000, 10_000, 10_000, 10_000, 16_000, 30_000, 30_000];
  windows.forEach((windowMs, failures) => {
    assert.equal(reconnectDelayMs({ failures, retryAfterSeconds: 7 }, none), 7_000);
    assert.equal(reconnectDelayMs({ failures, retryAfterSeconds: 7 }, full), 7_000 + windowMs);
  });
  // The longer of the two server waits is the floor; they are not added together.
  assert.equal(reconnectDelayMs({ failures: 0, serverRetryMs: 9_000, retryAfterSeconds: 7 }, none), 9_000);
  assert.equal(reconnectDelayMs({ failures: 0, serverRetryMs: 2_000, retryAfterSeconds: 7 }, none), 7_000);
  assert.equal(reconnectDelayMs({ failures: 0, serverRetryMs: 9_000, retryAfterSeconds: 7 }, full), 19_000);
  for (const retryAfterSeconds of absent) {
    assert.equal(reconnectDelayMs({ failures: 0, serverRetryMs: 3_000, retryAfterSeconds }, full), 4_000);
  }
});

test("no wait is shorter than the server asked for or longer than a timer can hold", () => {
  const retries = [undefined, 0.25, 1, 2_999.5, 60_000, longestDelayMs - 1, longestDelayMs, longestDelayMs + 1, Number.MAX_VALUE];
  const afters = [undefined, 0.0001, 0.3, 1, 120, 86_400, 2_147_483.647, 2_147_484, Number.MAX_VALUE];
  const draws = [0, Number.MIN_VALUE, 0.1, 0.5, 1 - 2 ** -53];
  const bounded = (waitMs: number, floorMs: number, windowMs: number, label: string) => {
    assert.ok(Number.isSafeInteger(waitMs), label);
    assert.ok(waitMs >= Math.min(floorMs, longestDelayMs), label);
    assert.ok(waitMs <= Math.min(Math.ceil(floorMs + windowMs), longestDelayMs), label);
  };
  for (const drawn of draws) for (const retryAfterSeconds of afters) {
    const afterMs = (retryAfterSeconds ?? 0) * 1_000;
    for (const first of [true, false]) {
      bounded(catchUpDelayMs(first, retryAfterSeconds, () => drawn), afterMs, 10_000, `catch-up ${retryAfterSeconds} ${drawn}`);
    }
    for (const serverRetryMs of retries) for (const failures of [0, 1, 5, 60]) {
      bounded(reconnectDelayMs({ failures, serverRetryMs, retryAfterSeconds }, () => drawn),
        Math.max(serverRetryMs ?? 0, afterMs), 30_000, `${failures} ${serverRetryMs} ${retryAfterSeconds} ${drawn}`);
    }
  }
  assert.equal(reconnectDelayMs({ failures: 0, serverRetryMs: longestDelayMs - 500 }, half), longestDelayMs);
  assert.equal(reconnectDelayMs({ failures: 0, serverRetryMs: longestDelayMs - 501 }, half), longestDelayMs - 1);
  assert.equal(reconnectDelayMs({ failures: 0, retryAfterSeconds: Number.MAX_VALUE }, none), longestDelayMs);
  assert.equal(catchUpDelayMs(true, Number.MAX_VALUE, none), longestDelayMs);
  // A fraction of a millisecond rounds up; rounding down would return too early.
  assert.equal(reconnectDelayMs({ failures: 0, serverRetryMs: 1_000.25 }, none), 1_001);
  assert.equal(catchUpDelayMs(false, 0.0001, none), 1);
});

test("a broken random source waits the full window", () => {
  const largest = 1 - 2 ** -53;
  assert.equal(reconnectDelayMs({ failures: 2, serverRetryMs: 1_000 }, () => 0.25), 2_000);
  assert.equal(reconnectDelayMs({ failures: 2, serverRetryMs: 1_000 }, () => largest), 5_000);
  for (const drawn of [Number.NaN, -1, 1, 1.25, 2, -Number.MIN_VALUE, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(reconnectDelayMs({ failures: 2, serverRetryMs: 1_000 }, () => drawn), 5_000, String(drawn));
    assert.equal(reconnectDelayMs({ failures: 0 }, () => drawn), 5_000, String(drawn));
    assert.equal(catchUpDelayMs(false, undefined, () => drawn), 10_000, String(drawn));
  }
});

test("Math.random is the default source and one wait draws once", t => {
  const source = t.mock.method(Math, "random", () => 0.25);
  assert.equal(reconnectDelayMs({ failures: 0 }), 1_250);
  assert.equal(source.mock.callCount(), 1);
  assert.equal(catchUpDelayMs(false), 2_500);
  assert.equal(source.mock.callCount(), 2);
  assert.equal(catchUpDelayMs(true), 0);
  assert.equal(source.mock.callCount(), 2);
});

test("only a healthy stream resets the failure count and a planned close keeps it", () => {
  for (const planned of [true, false]) {
    for (const streamedMs of [30_000, 30_001, 86_400_000]) assert.equal(failuresAfter(4, { streamedMs, planned }), 0);
  }
  for (const streamedMs of [0, 1, 29_999, Number.NaN]) {
    assert.equal(failuresAfter(4, { streamedMs, planned: true }), 4);
    assert.equal(failuresAfter(0, { streamedMs, planned: true }), 0);
    assert.equal(failuresAfter(4, { streamedMs, planned: false }), 5);
    assert.equal(failuresAfter(0, { streamedMs, planned: false }), 1);
  }
});

test("a catch-up read is immediate only as a first read that was not rate limited", () => {
  for (const retryAfterSeconds of absent) {
    assert.equal(catchUpDelayMs(true, retryAfterSeconds, full), 0);
    assert.equal(catchUpDelayMs(false, retryAfterSeconds, none), 0);
    assert.equal(catchUpDelayMs(false, retryAfterSeconds, half), 5_000);
    assert.equal(catchUpDelayMs(false, retryAfterSeconds, full), 10_000);
  }
  for (const first of [true, false]) {
    assert.equal(catchUpDelayMs(first, 7, none), 7_000);
    assert.equal(catchUpDelayMs(first, 7, full), 17_000);
  }
});

test("the shared timing table cannot be changed by a caller", () => {
  assert.ok(Object.isFrozen(RECONNECT));
  assert.deepEqual(RECONNECT, { baseMs: 1_000, capMs: 30_000, healthyMs: 30_000, unknownMs: 5_000, spreadMs: 10_000 });
});

/** mulberry32: small, seeded and good enough to spread synthetic clients. */
function seeded(seed: number): () => number {
  let word = seed;
  return () => {
    word = (word + 0x6d2b79f5) | 0;
    let mixed = Math.imul(word ^ (word >>> 15), word | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Most events in any 1,000 ms span. This is at least the busiest clock second. */
function busiestSecond(times: readonly number[]): number {
  const sorted = [...times].sort((left, right) => left - right);
  let oldest = 0;
  let most = 0;
  sorted.forEach((time, newest) => {
    while (time - sorted[oldest]! >= 1_000) oldest += 1;
    most = Math.max(most, newest - oldest + 1);
  });
  return most;
}

const clients = Array.from({ length: 1_000 }, (_unused, client) => client);
const seeds = [1, 2, 3, 2_026, 0xba4c];

test("1,000 clients that lose one server at once come back spread out", () => {
  for (const seed of seeds) {
    const random = seeded(seed);
    // The server gives each client its own retry: value between 1 and 5 seconds.
    const known = clients.map(() => reconnectDelayMs({ failures: 0, serverRetryMs: 1_000 + Math.floor(random() * 4_001) }, random));
    const unknown = clients.map(() => reconnectDelayMs({ failures: 0 }, random));
    assert.ok(busiestSecond(known) <= 320, `seed ${seed}: ${busiestSecond(known)} reconnects with retry:`);
    assert.ok(busiestSecond(unknown) <= 270, `seed ${seed}: ${busiestSecond(unknown)} reconnects without retry:`);
    for (const reconnects of [known, unknown]) {
      const reads = reconnects.map(time => time + catchUpDelayMs(false, undefined, random));
      assert.ok(busiestSecond(reads) <= 150, `seed ${seed}: ${busiestSecond(reads)} catch-up reads`);
    }
  }
  // The same count without jitter shows the herd that these limits rule out.
  assert.equal(busiestSecond(clients.map(() => reconnectDelayMs({ failures: 0 }, none))), 1_000);
  assert.equal(busiestSecond(clients.map(() => catchUpDelayMs(false, undefined, none))), 1_000);
});

test("1,000 clients back off while the server stays down", () => {
  for (const seed of seeds) {
    const random = seeded(seed);
    const attempts = clients.flatMap(() => {
      const serverRetryMs = 1_000 + Math.floor(random() * 4_001);
      const times: number[] = [];
      let failures = 0;
      for (let time = reconnectDelayMs({ failures, serverRetryMs }, random); time < 300_000;
        time += reconnectDelayMs({ failures, serverRetryMs }, random)) {
        times.push(time);
        failures = failuresAfter(failures, { streamedMs: 0, planned: false });
      }
      return times;
    });
    const settled = attempts.filter(time => time >= 120_000);
    // Each client averages one attempt per 18 s here, so about 56 per second in total.
    assert.ok(settled.length > 180 * 45 && settled.length < 180 * 67, `seed ${seed}: ${settled.length} attempts`);
    // Quick second attempts overlap late first ones, so the peak exceeds one wave's 320.
    assert.ok(busiestSecond(attempts) <= 450, `seed ${seed}: ${busiestSecond(attempts)} at worst`);
    assert.ok(busiestSecond(settled) <= 110, `seed ${seed}: ${busiestSecond(settled)} once backed off`);
  }
});
