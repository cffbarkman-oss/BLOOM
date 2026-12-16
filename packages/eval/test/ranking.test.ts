import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Labeled } from "../src/metrics.js";
import { averagePrecision, precisionAtK, rankingMetrics, recallAtK, type RankingRate } from "../src/ranking.js";

// Rates are doubles; exact rationals are compared at this documented absolute tolerance.
const TOLERANCE = 1e-12;

function row(id: string, label: 0 | 1, score: number): Labeled & { synthetic: true } {
  return { id: "synthetic-" + id, label, score, synthetic: true };
}

function close(actual: number | null, expected: number, message?: string): void {
  assert.ok(actual !== null, message ?? "expected a value, got null");
  assert.ok(Math.abs(actual - expected) < TOLERANCE, (message ?? "") + " got " + actual + ", want " + expected);
}

function triple(metric: RankingRate, expected: number, worst: number, best: number): void {
  close(metric.value, expected, "expected");
  close(metric.worstTieOrder, worst, "worst");
  close(metric.bestTieOrder, best, "best");
}

/** Labels in rank order with strictly decreasing scores, so there are no ties. */
function untied(labels: Array<0 | 1>): Labeled[] {
  return labels.map((label, index) => row("u" + index, label, 1 - index / 100));
}

describe("ranking metrics with explicit tie handling", () => {
  test("known-answer vector without ties: precision@k, recall@k and average precision", () => {
    const items = untied([1, 0, 1, 0, 0, 1]);
    const result = rankingMetrics(items, [1, 3, 6]);
    assert.equal(result.items, 6);
    assert.equal(result.positives, 3);
    assert.equal(result.tieGroups, 0);
    assert.equal(result.tiedItems, 0);
    const [at1, at3, at6] = result.atK;
    triple(at1!.precision, 1, 1, 1);
    triple(at3!.precision, 2 / 3, 2 / 3, 2 / 3);
    triple(at6!.precision, 1 / 2, 1 / 2, 1 / 2);
    triple(at1!.recall, 1 / 3, 1 / 3, 1 / 3);
    triple(at3!.recall, 2 / 3, 2 / 3, 2 / 3);
    triple(at6!.recall, 1, 1, 1);
    for (const at of result.atK) assert.equal(at.tieAtCutoff, false);
    // AP = (1/1 + 2/3 + 3/6) / 3 = 13/18
    triple(result.averagePrecision, 13 / 18, 13 / 18, 13 / 18);
    assert.equal(result.averagePrecision.support, 3);
    assert.equal(result.averagePrecision.interval, null);
  });

  test("known-answer vector, all four tied with two positives: expectation and both tie bounds", () => {
    const items = [row("a", 1, .5), row("b", 0, .5), row("c", 1, .5), row("d", 0, .5)];
    const result = rankingMetrics(items, [1, 2, 3, 4]);
    assert.equal(result.tieGroups, 1);
    assert.equal(result.tiedItems, 4);
    const [at1, at2, at3, at4] = result.atK;
    triple(at1!.precision, 1 / 2, 0, 1);
    triple(at2!.precision, 1 / 2, 0, 1);
    triple(at3!.precision, 1 / 2, 1 / 3, 2 / 3);
    triple(at4!.precision, 1 / 2, 1 / 2, 1 / 2);
    triple(at1!.recall, 1 / 4, 0, 1 / 2);
    triple(at3!.recall, 3 / 4, 1 / 2, 1);
    assert.deepEqual(result.atK.map(at => at.tieAtCutoff), [true, true, true, false]);
    // The six placements of two positives among four places give AP
    // 1, 5/6, 3/4, 7/12, 1/2 and 5/12, whose mean is 49/72.
    triple(result.averagePrecision, 49 / 72, 5 / 12, 1);
  });

  test("known-answer vector, a tie group straddling the cutoff after untied items", () => {
    // Ranked: [1] then a tie of {1, 0, 0} then [1].
    const items = [
      row("top", 1, .9),
      row("t1", 0, .6), row("t2", 1, .6), row("t3", 0, .6),
      row("tail", 1, .1),
    ];
    const result = rankingMetrics(items, [2, 4, 5]);
    const [at2, at4, at5] = result.atK;
    // k=2: 1 sure hit plus one of three tied places, 1/3 positive.
    triple(at2!.precision, (1 + 1 / 3) / 2, 1 / 2, 1);
    triple(at2!.recall, (1 + 1 / 3) / 3, 1 / 3, 2 / 3);
    // k=4: the whole tie group is inside; no tie at the cutoff.
    triple(at4!.precision, 2 / 4, 2 / 4, 2 / 4);
    assert.equal(at4!.tieAtCutoff, false);
    triple(at5!.precision, 3 / 5, 3 / 5, 3 / 5);
    // The tied positive lands at place 2, 3 or 4 with equal chance:
    // AP = (1 + mean(2/2, 2/3, 2/4) + 3/5) / 3.
    const expected = (1 + (1 + 2 / 3 + 1 / 2) / 3 + 3 / 5) / 3;
    triple(result.averagePrecision, expected, (1 + 2 / 4 + 3 / 5) / 3, (1 + 1 + 3 / 5) / 3);
  });

  /** Every label arrangement inside each tie group, all equally likely under a random tie order. */
  function arrangements(items: Labeled[]): Array<Array<0 | 1>> {
    const sorted = [...items].sort((a, b) => b.score - a.score);
    const groups: Array<Array<0 | 1>> = [];
    sorted.forEach((item, index) => {
      if (index > 0 && sorted[index - 1]!.score === item.score) groups.at(-1)!.push(item.label);
      else groups.push([item.label]);
    });
    let orders: Array<Array<0 | 1>> = [[]];
    for (const group of groups) {
      const size = group.length;
      const positives = group.filter(label => label === 1).length;
      const placements: Array<Array<0 | 1>> = [];
      for (let mask = 0; mask < 1 << size; mask += 1) {
        let bits = 0;
        for (let i = 0; i < size; i += 1) bits += (mask >> i) & 1;
        if (bits !== positives) continue;
        placements.push(Array.from({ length: size }, (_, i) => ((mask >> i) & 1) as 0 | 1));
      }
      orders = orders.flatMap(prefix => placements.map(placement => [...prefix, ...placement]));
    }
    return orders;
  }

  function plainAp(labels: Array<0 | 1>): number {
    let hits = 0;
    let sum = 0;
    labels.forEach((label, index) => {
      if (label === 1) {
        hits += 1;
        sum += hits / (index + 1);
      }
    });
    return sum / hits;
  }

  function plainHits(labels: Array<0 | 1>, k: number): number {
    return labels.slice(0, k).reduce<number>((total, label) => total + label, 0);
  }

  /** Deterministic linear congruential generator (Numerical Recipes constants). */
  function lcg(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
  }

  test("seeded brute force: expectations and bounds match every tie order on small rankings", () => {
    const random = lcg(20261214);
    for (let round = 0; round < 200; round += 1) {
      const size = 1 + Math.floor(random() * 8);
      const levels = 1 + Math.floor(random() * 4);
      const items = Array.from({ length: size }, (_, i) =>
        row("r" + round + "-" + i, random() < .4 ? 1 : 0, Math.floor(random() * levels) / levels));
      const ks = Array.from({ length: size + 1 }, (_, i) => i + 1);
      const result = rankingMetrics(items, ks);
      const orders = arrangements(items);
      const positives = items.filter(item => item.label === 1).length;
      ks.forEach((k, index) => {
        const at = result.atK[index]!;
        const considered = Math.min(k, size);
        const hits = orders.map(order => plainHits(order, k));
        const mean = hits.reduce((a, b) => a + b, 0) / orders.length;
        close(at.precision.value, mean / considered, "round " + round + " k " + k);
        close(at.precision.worstTieOrder, Math.min(...hits) / considered);
        close(at.precision.bestTieOrder, Math.max(...hits) / considered);
        if (positives === 0) assert.equal(at.recall.value, null);
        else close(at.recall.value, mean / positives);
      });
      if (positives === 0) {
        assert.equal(result.averagePrecision.value, null);
        continue;
      }
      const aps = orders.map(plainAp);
      close(result.averagePrecision.value, aps.reduce((a, b) => a + b, 0) / aps.length, "round " + round + " AP");
      close(result.averagePrecision.worstTieOrder, Math.min(...aps));
      close(result.averagePrecision.bestTieOrder, Math.max(...aps));
    }
  });

  test("results do not depend on input order or ids, and the input is not mutated", () => {
    const items = [
      row("a", 1, .7), row("b", 0, .7), row("c", 0, .9), row("d", 1, .2), row("e", 1, .7), row("f", 0, .2),
    ];
    const snapshot = structuredClone(items);
    const base = rankingMetrics(items, [1, 2, 3, 4]);
    assert.deepEqual(items, snapshot);
    const reversed = rankingMetrics([...items].reverse(), [1, 2, 3, 4]);
    assert.deepEqual(reversed, base);
    // Renaming ids so that id order would put positives first inside ties changes nothing:
    // no hidden id tie-break, no label leakage.
    const renamed = items.map(item => ({ ...item, id: (item.label === 1 ? "A" : "Z") + item.id }));
    assert.deepEqual(rankingMetrics(renamed, [1, 2, 3, 4]), base);
  });

  test("small samples are flagged and carry a Wilson interval spanning all tie orders", () => {
    const perfect = precisionAtK([row("p1", 1, .9), row("p2", 1, .8), row("n", 0, .1)], 2);
    assert.equal(perfect.value, 1);
    assert.equal(perfect.support, 2);
    assert.equal(perfect.smallSample, true);
    assert.ok(perfect.interval !== null);
    assert.equal(perfect.interval.high, 1);
    // All successes: the Wilson low end is n / (n + z²), so two hits out of two only bound it above 0.34.
    const z = 1.959963984540054;
    close(perfect.interval.low, 2 / (2 + z * z), "wilson low for 2/2");
    assert.equal(precisionAtK([row("p1", 1, .9), row("p2", 1, .8)], 2, { minSupport: 2 }).smallSample, false);

    // One success in two trials: Wilson endpoints (1 ± z / sqrt(2 + z²)) / 2.
    const half = precisionAtK(untied([1, 0]), 2);
    assert.ok(half.interval !== null);
    close(half.interval.low, .094531205734, "wilson low");
    assert.ok(Math.abs(half.interval.high - .905468794266) < 1e-10);

    // With a tie at the cutoff the interval runs from the worst order's low end to the best's high end.
    const tied = precisionAtK([row("a", 1, .5), row("b", 0, .5)], 1);
    assert.deepEqual(tied.interval, { low: 0, high: 1 });

    const large = untied(Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 1 : 0)));
    const sized = rankingMetrics(large, [10, 30]);
    assert.equal(sized.atK[0]!.precision.smallSample, true);
    assert.equal(sized.atK[1]!.precision.smallSample, false);
    assert.equal(sized.atK[1]!.recall.smallSample, true, "20 positives is below the default floor of 30");
    assert.equal(sized.averagePrecision.smallSample, true);
  });

  test("an absent denominator is null, not zero; a short ranking is truncated, not padded", () => {
    const unmeasured = { value: null, worstTieOrder: null, bestTieOrder: null, interval: null, support: 0, smallSample: true };
    const empty = rankingMetrics([], [5]);
    assert.deepEqual(empty.atK[0]!.precision, unmeasured);
    assert.deepEqual(empty.atK[0]!.recall, unmeasured);
    assert.deepEqual(empty.averagePrecision, unmeasured);

    const negatives = [row("n1", 0, .9), row("n2", 0, .1)];
    assert.equal(precisionAtK(negatives, 1).value, 0, "precision is measured: nothing flagged was positive");
    assert.deepEqual(recallAtK(negatives, 1), unmeasured);
    assert.deepEqual(averagePrecision(negatives), unmeasured);

    const short = rankingMetrics(untied([1, 0, 1]), [10]).atK[0]!;
    assert.equal(short.considered, 3);
    assert.equal(short.truncated, true);
    close(short.precision.value, 2 / 3);
    close(short.recall.value, 1);
  });

  test("malformed input is refused rather than ranked", () => {
    const ok = [row("a", 1, .5)];
    for (const k of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      assert.throws(() => precisionAtK(ok, k), /k must be a positive safe integer/);
    }
    for (const minSupport of [0, 1.5, Number.NaN]) {
      assert.throws(() => averagePrecision(ok, { minSupport }), /minSupport must be a positive safe integer/);
    }
    assert.throws(() => averagePrecision([row("a", 1, .5), row("a", 0, .2)]), /duplicate ranked id/);
    for (const id of ["", " x", "a b", undefined]) {
      assert.throws(() => averagePrecision([{ id, label: 1, score: .5 } as unknown as Labeled]), /nonempty id/);
    }
    for (const label of [true, 2, "1", null]) {
      assert.throws(() => averagePrecision([{ id: "x", label, score: .5 } as unknown as Labeled]), /label must be 0 or 1/);
    }
    for (const score of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "0.5", null]) {
      assert.throws(() => averagePrecision([{ id: "x", label: 1, score } as unknown as Labeled]), /finite number/);
    }
    assert.throws(() => rankingMetrics(ok, 3 as unknown as number[]), /ks must be an array/);
  });
});
