import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateF1Vector, f1Vectors, toy } from "../docs/oracles/staged/dist/src/f1-vectors.synthetic.js";
import { rational } from "../docs/oracles/staged/dist/src/rational.js";
import * as f1 from "./oracle-diff-f1.mjs";

const report = new URL("../docs/oracles/f1-diffs.synthetic.json", import.meta.url);
const script = fileURLToPath(new URL("./oracle-diff-f1.mjs", import.meta.url));
const tagged = n => ({ $bigint: n.toString() });
const fraction = (n, d = 1n) => ({ numerator: tagged(n), denominator: tagged(d) });
const refused = reason => ({ status: "refused", reason });
const exactOut = "not-compared: continuous debit not exposed by engine";

async function withProfile(value, run) {
  const previous = process.env.BARK_FRONTIER_PROFILE;
  try {
    if (value === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = value;
    return await run();
  } finally {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  }
}

test("F1 reproduces the fixed report under both permitted test worker profiles", async () => {
  const before = readFileSync(report);
  const rows = await withProfile(undefined, f1.runF1Diff);
  assert.deepEqual(await withProfile("test", f1.runF1Diff), rows);
  assert.deepEqual(rows.map(row => row.id), f1Vectors.map(vector => vector.id));
  assert.deepEqual(Buffer.from(JSON.stringify(rows, null, 2) + "\n"), before);
  assert.deepEqual(readFileSync(report), before);

  // The engine closes both sides at graduation. The oracle still quotes this sell.
  const disagreements = rows.filter(row => row.verdict === "disagree");
  assert.deepEqual(disagreements.map(row => row.id), ["f1.preferred.graduated-sell-one"]);
  assert.equal(disagreements[0].oracle.status, "quoted");
  assert.deepEqual(disagreements[0].implementation, refused("sale-complete"));
  assert.equal(rows.filter(row => row.verdict === "agree").length, 43);
});

test("F1 checks the exact profile on every call after engine import", async () => {
  await withProfile("test", f1.runF1Diff);
  for (const profile of ["", " ", " test", "test ", "test\n", "TEST", "Test", "undefined",
    "localnet", "devnet", "mainnet", "production", "unknown"]) {
    await assert.rejects(withProfile(profile, f1.runF1Diff), /require the synthetic test profile.*BARK_FRONTIER_PROFILE=test/);
  }
});

test("F1 --check is deterministic and requires read access to the report", () => {
  const before = readFileSync(report);
  const adapter = ["scripts", "package.json", "docs/oracles/staged"];
  const engine = [...adapter, "node_modules", "packages", "docs/frontier"];
  const readable = [...engine, fileURLToPath(report)];
  const check = (profile, paths, ...args) => spawnSync(process.execPath,
    ["--permission", ...paths.map(path => "--allow-fs-read=" + path), script, "--check", ...args],
    { cwd: new URL("../", import.meta.url), encoding: "utf8", env: { BARK_FRONTIER_PROFILE: profile } });
  for (let i = 0; i < 2; i++) {
    const result = check("test", readable);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "F1 synthetic oracle differences: 43 agree, 1 disagree (report only)\n");
    assert.equal(result.stderr, "");
  }
  const missing = check("test", engine);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /oracle-diff report missing/);
  assert.equal(missing.stdout, "");
  // Refuse the profile before even reading engine code.
  const blocked = check("devnet", adapter);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /require the synthetic test profile/);
  assert.equal(blocked.stdout, "");
  const invalid = check("test", adapter, "--check");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /usage: node scripts\/oracle-diff-f1\.mjs/);
  assert.deepEqual(readFileSync(report), before);
});

test("F1 maps engine refusals and groups only sell inventory failures", async () => {
  await withProfile("test", async () => {
    const { createTestEngine } = await import("../packages/frontier-curve/dist/src/engine.js");
    const { ExactRationalPolicy } = await import("../packages/frontier-curve/dist/src/policy.js");
    const engine = createTestEngine({
      ...toy, tokenDecimals: 0, quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
      openingPrice: { numerator: 3n, denominator: 16n }, terminalPrice: { numerator: 3n, denominator: 1n },
      feeRates: { serviceBps: 1000, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
    }, ExactRationalPolicy, "bounded-exact-in");

    // At 9 sold, 3 tokens remain. A 4-unit sell receipt needs 5 units of backing.
    for (const [side, mode, amount, sold, backing, message, reason] of [
      ["buy", "exact-in", 0n, 0n, 0n, "invalid request", "invalid-request"],
      ["buy", "exact-in", 1n, 12n, 9n, "sale closed", "sale-complete"],
      ["buy", "exact-in", 8n, 9n, 4n, "above remaining budget", "above-budget"],
      ["buy", "exact-out", 4n, 9n, 4n, "output exceeds inventory", "above-inventory"],
      ["sell", "exact-in", 10n, 9n, 4n, "oversell", "sell-inventory-or-backing"],
      ["sell", "exact-out", 3n, 9n, 4n, "oversell", "sell-inventory-or-backing"],
      ["sell", "exact-out", 4n, 9n, 4n, "insufficient backing", "insolvent"],
    ]) {
      const input = { operation: "quote", config: toy, sold, backing, request: { side, mode, amount } };
      const rawReason = message === "oversell" ? "above-inventory" : reason;
      assert.deepEqual(evaluateF1Vector(input), refused(rawReason));
      assert.deepEqual(f1.expectedProjection(input), refused(reason));
      const state = engine.snapshot(sold, backing);
      assert.throws(() => engine.quote(state, side, mode, amount), error => {
        assert.equal(error.message, message);
        assert.deepEqual(f1.quoteRefusal(error), refused(reason));
        return true;
      });
    }
  });
});

test("F1 propagates unrecognized errors without inventing a refusal", () => {
  for (const error of [new RangeError("oversell "), new RangeError("foreign state"),
    new Error("oversell"), new TypeError("invalid request"), { message: "sale closed" }]) {
    assert.throws(() => f1.quoteRefusal(error), thrown => thrown === error);
  }
});

test("F1 preserves exact-in entitlements and compares only shared exact-out fields", async () => {
  const rows = await withProfile("test", f1.runF1Diff);
  for (const [id, debit, receipt, principal, stage, exact] of [
    ["f1.toy.buy-five", 5n, 9n, 4n, fraction(64n, 7n), fraction(48n, 5n)],
    ["f1.toy.buy-nine-out", 5n, 9n, 4n, fraction(64n, 7n), exactOut],
    ["f1.toy.sell-nine", 9n, 2n, 3n, fraction(63n, 16n), fraction(567n, 160n)],
    ["f1.toy.sell-two-out", 6n, 2n, 3n, fraction(42n, 13n), exactOut],
    ["f1.toy.buy-dust", 1n, 0n, 0n, fraction(0n), fraction(48n, 13n)],
  ]) {
    const row = rows.find(candidate => candidate.id === id);
    assert.deepEqual(row.implementation, row.oracle, id);
    const { state, ...quote } = row.implementation;
    assert.deepEqual(quote, {
      status: "quoted", debit: tagged(debit), receipt: tagged(receipt), principal: tagged(principal),
      stage, exact, executable: receipt > 0n, fees: [1n, 0n, 0n, 0n].map(tagged), feeTotal: tagged(1n),
    }, id);
  }
});

test("F1 conserves sold tokens, backing and both fractional reserves", async () => {
  const rows = await withProfile("test", f1.runF1Diff);
  const reduced = (n, d) => {
    const { numerator, denominator } = rational(n, d);
    return fraction(numerator, denominator);
  };
  let checked = 0;
  for (const [index, { id, input }] of f1Vectors.entries()) {
    const result = rows[index].implementation;
    const { saleInventory: s, netPoolTokens: b, netQuoteTarget: r } = input.config;
    let sold = 0n, backing = 0n, state = result;
    if (input.operation === "quote" && result.status === "quoted") {
      const buy = input.request.side === "buy";
      const debit = BigInt(result.debit.$bigint);
      const receipt = BigInt(result.receipt.$bigint);
      const fees = result.fees.reduce((sum, fee) => sum + BigInt(fee.$bigint), 0n);
      const principal = buy ? debit - fees : receipt + fees;
      assert.deepEqual(result.feeTotal, tagged(fees), id);
      assert.deepEqual(result.principal, tagged(principal), id);
      sold = input.sold + (buy ? receipt : -debit);
      backing = input.backing + (buy ? principal : -principal);
      state = result.state;
    } else if (input.operation !== "opening") continue;

    // Effective reserves move by discrete token and principal deltas.
    const scale = s - b;
    assert.deepEqual(state, {
      sold: tagged(sold), backing: tagged(backing),
      x: reduced(s * s - sold * scale, scale), y: reduced(r * b + backing * scale, scale),
    }, id);
    checked++;
  }
  assert.equal(checked, 30); // Three openings and 27 quotes, including max-u64 debit.
});

test("F1 disclosure differences retain sign and canonical magnitude", async () => {
  const rows = await withProfile("test", f1.runF1Diff);
  const preferred = rows.find(row => row.id === "f1.preferred.integer-disclosure").implementation;
  const coarse = rows.find(row => row.id === "f1.coarse.integer-disclosure").implementation;
  assert.deepEqual(preferred.openingTokenDifference, { sign: "negative", magnitude: fraction(2n, 3n) });
  assert.deepEqual(preferred.openingQuoteDifference, { sign: "positive", magnitude: fraction(2n, 3n) });
  assert.deepEqual(coarse.openingTokenDifference, { sign: "zero", magnitude: fraction(0n, 1n) });
  // 4/15 - 1/6 reduces to 1/10.
  assert.deepEqual(coarse.terminalPriceDifference, { sign: "positive", magnitude: fraction(1n, 10n) });
});
