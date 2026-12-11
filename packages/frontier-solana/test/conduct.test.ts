import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import fc from "fast-check";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import { controls } from "../src/conduct.js";
import { decodeRaydiumArguments } from "../src/instruction-data.js";
import { researchReport } from "../src/measurement.js";
import { intents, trades, window } from "./fixtures/opening.synthetic.js";

test("each F11 option leaves F6 argument inspection unchanged while off and rejects activation", () => {
  const fixture = JSON.parse(readFileSync(new URL("../../test/fixtures/trade-data.synthetic.json", import.meta.url), "utf8"));
  for (const { program, data } of fixture.cases) {
    const bytes = Uint8Array.from(data);
    const ordinary = decodeRaydiumArguments(program, bytes);
    for (const c of controls) {
      assert.deepEqual(decodeRaydiumArguments(program, bytes, { [c]: false }), ordinary);
      assert.throws(() => decodeRaydiumArguments(program, bytes, { [c]: true }), OwnerDecisionPending);
    }
  }
  for (const profile of ["test", "devnet", "localnet", "production"]) {
    const probe = spawnSync(process.execPath, ["--input-type=module", "-e", 'await import("@bark/frontier-solana")'],
      { env: { BARK_FRONTIER_PROFILE: profile, BARK_FRONTIER_F11: profile }, encoding: "utf8" });
    assert.equal(probe.status, 1);
    assert.match(probe.stderr, /OwnerDecisionPending/);
  }
});

test("V8 exact buy-flow distribution and ordered-pattern counts survive permutation and duplicate delivery", () => {
  const expected = researchReport(window, trades, intents);
  assert.deepEqual(expected.opening, { provenance: { synthetic: true, environment: "simulation",
    profile: "test", cluster: "synthetic", genesisHash: null, adapterVersions: { "synthetic-opening": "1" }, lane: "rpc" },
    status: "observed", totalUnits: 10n, hhi: { numerator: 19n, denominator: 50n },
    topShare: { numerator: 4n, denominator: 5n }, patternWindows: 1n });
  for (const seed of [20261203, 1, 42, 314159, 2147483647]) {
    fc.assert(fc.property(fc.shuffledSubarray(trades, { minLength: trades.length }), events =>
      assert.deepEqual(researchReport(window, [...events, ...events], [...intents].reverse()), expected)), { seed, numRuns: 100 });
  }
});

test("conflicts, unverified receipt, phase mismatch and partial coverage withhold window totals", () => {
  const row = trades[0];
  for (const changed of [{ ...row, evidenceStatus: "stale" as const }, { ...row, receipt: null }, { ...row, projection: { ...row.projection, pool: "successor" } },
    { ...row, projection: { ...row.projection, slot: 110 } }]) {
    assert.equal(researchReport(window, [...trades, changed], intents).opening.totalUnits, null);
  }
  assert.equal(researchReport({ ...window, complete: false }, trades, intents).opening.patternWindows, null);
  assert.equal(researchReport(window, [], []).opening.topShare, null);
  assert.equal(researchReport(window, trades.map(r => ({ ...r, projection: { ...r.projection, transactionIndex: undefined } })), []).opening.patternWindows, null);
});

test("assigned, pre-admission and submitted denominators retain all nonfill and unknown branches", () => {
  const report = researchReport(window, trades, [...intents, intents[0]]);
  assert.deepEqual(report.baseline.assigned.availability, { numerator: 1n, denominator: 5n });
  assert.equal(report.baseline.preAdmissionEligible.intents, 3n);
  assert.equal(report.baseline.eligibleSubmitted.counts.partial, 1n);
  assert.equal(report.baseline.unknownEligibility.counts.held, 1n);
  assert.equal(report.comparisons[0].assigned.counts.unresolved, 3n);
  for (const c of report.comparisons) {
    assert.equal(c.pairs.length, 5);
    assert.equal(c.eligibleSubmitted.intents, 1n);
    assert.equal(c.pairs.find(p => p.intent === "early")?.prerequisite, "would-hold");
    assert.equal(c.pairs.find(p => p.intent === "public")?.prerequisite, "matches");
    assert.equal(c.pairs.find(p => p.intent === "failed")?.prerequisite, "unknown");
  }
  assert.throws(() => researchReport(window, [], [...intents, { ...intents[0], attempts: null }]), /Conflicting/);
  assert.equal(researchReport(window, [], []).baseline.assigned.availability, null);
});

test("Charlie's replay is reproducible and labels coverage and limitations", () => {
  const run = () => spawnSync(process.execPath, ["scripts/frontier-f11-measurement.mjs"], { encoding: "utf8" });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, run().stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.synthetic, true);
  assert.equal(report.devnet.status, "unavailable");
  assert.match(report.limitations.join(" "), /efficacy remain unmeasured/);
  assert.doesNotMatch(result.stdout, /MEV-proof|bot-free|guaranteed protection|sniper score/i);
});
