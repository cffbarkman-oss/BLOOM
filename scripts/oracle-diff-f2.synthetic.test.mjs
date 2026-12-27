import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import {
  basis, expectedProjection, pathName, runF2Diff, runFinalFillDiff, signedFraction,
} from "./oracle-diff-f2.mjs";

const report = new URL("../docs/oracles/f2-diffs.synthetic.json", import.meta.url);
const zeroLane = "F2 zero-fee engine parity";
const feeLane = "F1 synthetic fee engine";
const zero = [0n, 0n, 0n, 0n];
const paid = [0n, 0n, 0n, 1n];
// Both policies open with reserves of 16 and 3.
const opening = {
  path: "meteora", policy: "rational", sale: 12n, pool: 3n, target: 9n,
  sold: 0n, backing: 0n, feeBps: zero, mode: "exact-out", amount: 1n, cap: 1n, minimum: 1n,
};
const vector = (id, fields) => ({ id, synthetic: true, input: { ...opening, ...fields } });

test("signedFraction reduces signed residues exactly beyond safe integers", () => {
  const odd = (1n << 80n) + 1n;
  for (const [n, d, numerator, denominator] of [
    [0n, odd, 0n, 1n], [18n, 24n, 3n, 4n], [-18n, 24n, -3n, 4n],
    [-42n, 7n, -6n, 1n], [3n * odd, 6n, odd, 2n], [-3n * odd, 6n, -odd, 2n],
  ]) {
    assert.deepEqual(signedFraction(n, d), { numerator, denominator });
  }
});

test("signedFraction requires bigint components and a positive denominator", () => {
  for (const n of [-1n, 0n, 1n]) {
    for (const d of [0n, -1n]) assert.throws(() => signedFraction(n, d), RangeError);
  }
  for (const value of [undefined, null, 1, "1"]) {
    assert.throws(() => signedFraction(value, 1n), TypeError);
    assert.throws(() => signedFraction(1n, value), TypeError);
  }
});

test("only known paths and complete fee tuples select lanes", () => {
  assert.equal(pathName("meteora"), "dbc-damm");
  assert.equal(pathName("raydium"), "launchlab-cpmm");
  for (const path of [undefined, "unknown", "launchlab-cpmm"]) {
    assert.throws(() => pathName(path), RangeError);
  }
  assert.equal(basis({ feeBps: zero }), zeroLane);
  for (let i = 0; i < 4; i++) assert.equal(basis({ feeBps: zero.with(i, 1n) }), feeLane);
  assert.equal(basis({ feeBps: [0n, 1n, 2n, 9996n] }), feeLane);
  for (const feeBps of [undefined, {}, [], zero.slice(1), [...zero, 0n], [0n, , 0n, 0n],
    [0n, 0n, 0n, 0], ["1", 0n, 0n, 0n]]) {
    assert.throws(() => basis({ feeBps }), TypeError);
  }
  for (const feeBps of [[-1n, 1n, 0n, 0n], [0n, 5000n, 5000n, 0n], [0n, 0n, 0n, 1n << 80n]]) {
    assert.throws(() => basis({ feeBps }), RangeError);
  }
});

for (const path of ["meteora", "raydium"]) {
  test(path + " projects ceil, floor and clipped zero-fee residues", () => {
    const input = { ...opening, path };
    // One token costs 3/15. Two quote units buy 32/5 tokens.
    assert.deepEqual(expectedProjection(input), {
      basis: zeroLane, status: "fill", debit: 1n, receipt: 1n,
      rounding: { direction: "ceil-debit", residual: { numerator: 4n, denominator: 5n }, sign: "positive" },
    });
    assert.deepEqual(expectedProjection({ ...input, mode: "bounded-exact-in", amount: 2n, cap: 2n, minimum: 7n }), {
      basis: zeroLane, status: "outside-intent", debit: 2n, receipt: 6n,
      rounding: { direction: "floor-receipt", residual: { numerator: -2n, denominator: 5n }, sign: "negative" },
    });
    // Integer reserves give 25/2 before clipping to ten available tokens.
    assert.deepEqual(expectedProjection({ ...input, policy: "integer", sale: 10n, pool: 6n, target: 1n,
      mode: "partial-fill", amount: 3n, cap: 3n, minimum: 10n }), {
      basis: zeroLane, status: "fill", debit: 2n, receipt: 10n,
      rounding: { direction: "floor-receipt", residual: { numerator: 0n, denominator: 1n }, sign: "zero" },
    });
  });

  test(path + " retains the synthetic fee split and principal witnesses", () => {
    const input = { ...opening, path, feeBps: paid };
    const quote = {
      basis: feeLane, status: "fill", debit: 2n, receipt: 1n, fee: 1n, feeParts: [0n, 0n, 0n, 1n],
      principal: 1n, rawFloor: 4n, stage: { numerator: 4n, denominator: 1n },
      principalExcess: { numerator: 4n, denominator: 5n },
    };
    assert.deepEqual(expectedProjection(input), { ...quote, status: "outside-intent" });
    assert.deepEqual(expectedProjection({ ...input, cap: 2n }), quote);
  });

  for (const [feeBps, lane] of [[zero, zeroLane], [paid, feeLane]]) {
    test(path + " matches refusal reasons for " + lane, async () => {
      const input = { path, feeBps };
      const vectors = [
        vector("above-budget", { ...input, mode: "bounded-exact-in", amount: 11n, cap: 11n }),
        vector("sale-complete", { ...input, sold: 12n, backing: 9n }),
        vector("above-inventory", { ...input, amount: 13n }),
      ];
      const rows = await runFinalFillDiff(vectors);
      assert.deepEqual(rows, vectors.map(({ id }) => {
        const refused = { basis: lane, status: "refused", reason: id };
        return { id, synthetic: true, oracle: refused, implementation: refused, verdict: "agree" };
      }));
    });
  }
}

test("full synthetic fill preserves fee ordering and conserves the gross debit", async () => {
  const [row] = await runFinalFillDiff([vector("split", {
    policy: "integer", amount: 12n, minimum: 12n, target: 4500n, cap: 5000n, feeBps: [0n, 200n, 300n, 500n],
  })]);
  assert.equal(row.verdict, "agree");
  assert.deepEqual(row.implementation, row.oracle);
  assert.equal(row.oracle.basis, feeLane);
  assert.equal(row.oracle.status, "fill");
  assert.deepEqual(row.oracle.debit, { $bigint: "5000" });
  assert.deepEqual(row.oracle.principal, { $bigint: "4500" });
  assert.deepEqual(row.oracle.fee, { $bigint: "500" });
  assert.deepEqual(row.oracle.feeParts, ["0", "100", "150", "250"].map(value => ({ $bigint: value })));
});

test("unmapped engine refusals stay visible as disagreements", async () => {
  for (const [feeBps, lane] of [[zero, zeroLane], [paid, feeLane]]) {
    const [row] = await runFinalFillDiff([vector("zero-request", { feeBps, amount: 0n })]);
    assert.deepEqual(row.oracle, { basis: lane, status: "refused", reason: "invalid-domain" });
    assert.deepEqual(row.implementation, { basis: lane, status: "refused", reason: "invalid request" });
    assert.equal(row.verdict, "disagree");
  }
});

test("malformed vectors cannot produce a fallback quote or agreement", async () => {
  await assert.rejects(runFinalFillDiff([{ ...vector("unmarked", {}), synthetic: false }]), /synthetic/);
  for (const feeBps of [zero, paid]) {
    for (const invalid of [{ path: "unknown" }, { policy: "unknown" }, { feeBps: [] }]) {
      const [row] = await runFinalFillDiff([vector("invalid", { feeBps, ...invalid })]);
      assert.deepEqual(row.implementation, { $evaluation: "threw" });
      assert.equal(row.verdict, "disagree");
    }
  }
});

test("runF2Diff rechecks profile after loading the test engines", () => {
  // A standalone process has no implicit node:test profile or write permission.
  execFileSync(process.execPath, ["--permission", "--allow-fs-read=.", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { runF2Diff } from "./scripts/oracle-diff-f2.mjs";
    await runF2Diff();
    for (const profile of ["devnet", "localnet", "mainnet", "production", "unknown", "TEST", "test ", ""]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      await assert.rejects(runF2Diff(), /require the synthetic test profile/, profile);
    }
    delete process.env.BARK_FRONTIER_PROFILE;
    await assert.rejects(runF2Diff(), /require the synthetic test profile/, "unset");
  `], { cwd: new URL("../", import.meta.url), env: { BARK_FRONTIER_PROFILE: "test" } });
});

test("runF2Diff reproduces the full report twice without rewriting it", async () => {
  const before = readFileSync(report, "utf8");
  const modified = statSync(report, { bigint: true }).mtimeNs;
  for (let i = 0; i < 2; i++) {
    const rows = await runF2Diff();
    assert.equal(rows.length, 556);
    assert.equal(rows.filter(row => row.verdict === "disagree").length, 140);
    assert.equal(JSON.stringify(rows, null, 2) + "\n", before);
  }
  assert.equal(readFileSync(report, "utf8"), before);
  assert.equal(statSync(report, { bigint: true }).mtimeNs, modified);
});
