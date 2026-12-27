/**
 * Input hardening for temporal splits and training thresholds (synthetic, offline).
 *
 * Every sample below is a synthetic fixture built in this file; no network, file, clock or
 * environment is read. The cases cover the split point check that assertNoLeakage used to skip
 * (a split point outside the gap between the newest training and oldest test sample was
 * accepted) and the sample lists that reached the loops unchecked: non-arrays, sparse arrays,
 * null or primitive entries, and zero-positive training data.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Labeled } from "../src/metrics.js";
import { assertNoLeakage, temporalSplit, thresholdForF1, thresholdFromTraining, type Split } from "../src/split.js";

function sample(id: string, label: 0 | 1, score: number, at?: number): Labeled {
  return at === undefined ? { id, label, score } : { id, label, score, at };
}

const EARLIER = sample("earlier", 0, 0.2, 1);
const LATER = sample("later", 1, 0.8, 2);

/** The next double above 1 and above 2: one unit in the last place over each timestamp. */
const JUST_AFTER_ONE = 1 + 2 ** -52;
const JUST_AFTER_TWO = 2 + 2 ** -51;

/** A list with a hole at index 1; an elision literal would type as `(Labeled | undefined)[]`. */
function holed(first: Labeled, last: Labeled): Labeled[] {
  const list: Labeled[] = [first];
  list[2] = last;
  return list;
}

/** Inputs that are not arrays; the cast is deliberate. */
function nonArrays(...entries: Labeled[]): unknown[] {
  return [
    null,
    undefined,
    42,
    "samples",
    new Set(entries),
    { length: entries.length, ...Object.fromEntries(entries.map((entry, index) => [index, entry])) },
  ];
}

const SELECTORS = [thresholdFromTraining, thresholdForF1] as const;

test("the leakage check refuses a split point later than the oldest test sample", () => {
  for (const splitAt of [3, JUST_AFTER_TWO, 1_000]) {
    assert.throws(
      () => assertNoLeakage({ train: [EARLIER], test: [LATER], splitAt }),
      /leakage: the test set starts at 2, before the split point/,
    );
  }
});

test("the leakage check refuses a split point at or before the newest training sample", () => {
  for (const splitAt of [1, 0.5, -1_000]) {
    assert.throws(
      () => assertNoLeakage({ train: [EARLIER], test: [LATER], splitAt }),
      /leakage: training data runs to 1, not strictly before the split point/,
    );
  }
});

test("the leakage check accepts every split point from just after training to the first test sample", () => {
  for (const splitAt of [JUST_AFTER_ONE, 1.5, 2]) {
    assert.doesNotThrow(() => assertNoLeakage({ train: [EARLIER], test: [LATER], splitAt }));
  }
});

test("overlapping sides still report the overlap before the split point", () => {
  assert.throws(
    () => assertNoLeakage({ train: [LATER], test: [EARLIER], splitAt: 1.5 }),
    /leakage: the test set starts at 1 but training data runs to 2/,
  );
});

test("every temporalSplit result passes the leakage check and a shifted split point fails it", () => {
  // A fixed linear congruential generator, so the cases are deterministic but not hand-picked.
  let state = 20_261_220;
  const next = (bound: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return state % bound;
  };
  for (let round = 0; round < 200; round += 1) {
    const size = 2 + next(30);
    const series = Array.from({ length: size }, (_, index) => sample("unit-" + index, (index % 2) as 0 | 1, 0.5, next(50)));
    const times = series.map(entry => entry.at as number);
    const low = Math.min(...times);
    const high = Math.max(...times);
    if (low === high) continue;
    const splitAt = low + 1 + next(high - low);
    const split = temporalSplit(series, splitAt);
    assert.doesNotThrow(() => assertNoLeakage(split));
    const newestTrain = Math.max(...split.train.map(entry => entry.at as number));
    const oldestTest = Math.min(...split.test.map(entry => entry.at as number));
    assert.ok(newestTrain < splitAt && splitAt <= oldestTest);
    assert.throws(() => assertNoLeakage({ ...split, splitAt: newestTrain }), /leakage/);
    assert.throws(() => assertNoLeakage({ ...split, splitAt: oldestTest + 0.5 }), /leakage/);
  }
});

test("the leakage check refuses a split that is not an object", () => {
  for (const split of [null, undefined, 42, "split", true]) {
    assert.throws(() => assertNoLeakage(split as unknown as Split), /split must be an object with train, test and splitAt/);
  }
});

test("the leakage check refuses a non-number split point", () => {
  for (const splitAt of ["2", null, undefined, 2n]) {
    const split = { train: [EARLIER], test: [LATER], splitAt } as unknown as Split;
    assert.throws(() => assertNoLeakage(split), /split point must be finite/);
  }
});

test("the leakage check refuses non-array train or test sides", () => {
  for (const side of nonArrays(EARLIER)) {
    const badTrain = { train: side, test: [LATER], splitAt: 2 } as unknown as Split;
    const badTest = { train: [EARLIER], test: side, splitAt: 2 } as unknown as Split;
    assert.throws(() => assertNoLeakage(badTrain), /split\.train must be an array of samples/);
    assert.throws(() => assertNoLeakage(badTest), /split\.test must be an array of samples/);
  }
});

test("the leakage check refuses sparse sides and null or primitive entries", () => {
  const before = sample("before", 0, 0.1, 0);
  const after = sample("after", 1, 0.9, 3);
  assert.throws(() => assertNoLeakage({ train: holed(before, EARLIER), test: [LATER], splitAt: 2 }), /split\.train must not be sparse: index 1/);
  assert.throws(() => assertNoLeakage({ train: [EARLIER], test: holed(LATER, after), splitAt: 2 }), /split\.test must not be sparse: index 1/);
  for (const [entry, kind] of [[null, "null"], [undefined, "undefined"], [7, "number"], ["row", "string"]] as const) {
    const bad = [EARLIER, entry] as unknown as Labeled[];
    assert.throws(() => assertNoLeakage({ train: bad, test: [LATER], splitAt: 2 }), new RegExp("split\\.train index 1 must be a sample object, not " + kind));
    assert.throws(() => assertNoLeakage({ train: [EARLIER], test: [LATER, entry] as unknown as Labeled[], splitAt: 2 }), new RegExp("split\\.test index 1 must be a sample object, not " + kind));
  }
});

test("temporalSplit refuses non-array input, even an iterable Set", () => {
  for (const samples of nonArrays(EARLIER, LATER)) {
    assert.throws(() => temporalSplit(samples as Labeled[], 2), /samples must be an array of samples/);
  }
});

test("temporalSplit refuses sparse input instead of reporting a missing timestamp", () => {
  const before = sample("before", 0, 0.1, 0);
  assert.throws(() => temporalSplit(holed(before, LATER), 2), /samples must not be sparse: index 1 holds no sample/);
  const trailing = [EARLIER, LATER];
  trailing.length = 3;
  assert.throws(() => temporalSplit(trailing, 2), /samples must not be sparse: index 2/);
});

test("an inherited prototype index does not fill a hole", () => {
  const inherited = Object.create(Array.prototype, { 1: { value: EARLIER } }) as Labeled[];
  const list = holed(sample("before", 0, 0.1, 0), LATER);
  Object.setPrototypeOf(list, inherited);
  assert.equal(Array.isArray(list), true);
  assert.equal(1 in list, true);
  assert.throws(() => temporalSplit(list, 2), /samples must not be sparse: index 1/);
  assert.throws(() => thresholdForF1(list), /training samples must not be sparse: index 1/);
});

test("temporalSplit names the index of a null or primitive entry", () => {
  for (const [entry, kind] of [[null, "null"], [undefined, "undefined"], [7, "number"], ["row", "string"]] as const) {
    const series = [EARLIER, entry, LATER] as unknown as Labeled[];
    assert.throws(() => temporalSplit(series, 2), new RegExp("samples index 1 must be a sample object, not " + kind));
  }
});

test("temporalSplit keeps the caller's sample objects and leaves the input unchanged", () => {
  const series = [LATER, EARLIER];
  const split = temporalSplit(series, 2);
  assert.equal(split.train[0], EARLIER);
  assert.equal(split.test[0], LATER);
  assert.deepEqual(series, [LATER, EARLIER]);
});

test("each slot is read once, so a getter cannot swap a sample after validation", () => {
  let reads = 0;
  const list: Labeled[] = [LATER];
  Object.defineProperty(list, 1, {
    enumerable: true,
    get() {
      reads += 1;
      return reads === 1 ? EARLIER : null;
    },
  });
  assert.deepEqual(temporalSplit(list, 2).train, [EARLIER]);
  assert.equal(reads, 1);
  reads = 0;
  const training: Labeled[] = [sample("p", 1, 0.9)];
  Object.defineProperty(training, 1, {
    enumerable: true,
    get() {
      reads += 1;
      return reads === 1 ? sample("n", 0, 0.1) : null;
    },
  });
  assert.equal(thresholdForF1(training, 0.5), 0.9);
  assert.equal(reads, 1);
});

test("threshold selection refuses training input that is not an array", () => {
  for (const select of SELECTORS) {
    for (const train of nonArrays(sample("p", 1, 0.9), sample("n", 0, 0.1))) {
      assert.throws(() => select(train as Labeled[], 0.5), /training samples must be an array of samples/);
    }
  }
});

test("threshold selection refuses sparse training data and null or primitive entries", () => {
  for (const select of SELECTORS) {
    assert.throws(() => select(holed(sample("p", 1, 0.9), sample("n", 0, 0.1)), 0.5), /training samples must not be sparse: index 1/);
    for (const [entry, kind] of [[null, "null"], [undefined, "undefined"], [0.5, "number"], ["row", "string"]] as const) {
      const train = [sample("p", 1, 0.9), entry] as unknown as Labeled[];
      assert.throws(() => select(train, 0.5), new RegExp("training samples index 1 must be a sample object, not " + kind));
    }
  }
});

test("zero-positive training data disables selection at every precision floor", () => {
  const negatives = [0, 0.004, 0.5, 0.5, 0.999, 1].map((score, index) => sample("negative-" + index, 0, score));
  for (const select of SELECTORS) {
    for (const floor of [0, 0.01, 0.5, 0.99, 1]) {
      const threshold = select(negatives, floor);
      assert.equal(threshold, null);
    }
  }
});

test("zero-positive training data is still validated before selection is disabled", () => {
  for (const select of SELECTORS) {
    assert.throws(() => select([sample("n", 0, 0.1), sample("bad", 0, Number.NaN)], 0.5), /training score must be within 0\.\.1/);
    const boolean = { id: "b", label: false, score: 0.1 } as unknown as Labeled;
    assert.throws(() => select([sample("n", 0, 0.1), boolean], 0.5), /training label must be 0 or 1/);
    assert.throws(() => select([sample("n", 0, 0.1)], Number.NaN), /precision floor must be within 0\.\.1/);
  }
});
