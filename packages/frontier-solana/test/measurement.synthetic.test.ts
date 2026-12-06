import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { InvalidFeeEvidence, replayPrerequisite } from "../src/conduct.js";
import { researchReport, serializeReport, validateReportProvenance, validateWindowProvenance } from "../src/measurement.js";
import { intents, trades, window } from "./fixtures/opening.synthetic.js";

const trade = trades[0];
const claim = { ...intents[0], finalizedSignature: trade.projection.signature };

test("finalized positions and claims match exactly once independently of event delivery", () => {
  const otherEvent = { ...trade, projection: { ...trade.projection, index: 1 } };
  const clean = researchReport(window, [otherEvent, trade, trade], [claim, claim]);
  assert.equal(clean.verdict, "clean");
  assert.deepEqual(clean.issues, []);
  for (const [records, assignments, kinds] of [
    [[trade], [], ["unmatched-position"]],
    [[], [claim], ["unmatched-intent"]],
    [[trade], [claim, { ...claim, id: "another" }], ["unmatched-position", "unmatched-intent", "unmatched-intent"]],
    [[trade], [intents[0]], ["unmatched-position", "unmatched-intent"]],
  ] as const) {
    const report = researchReport(window, records, assignments);
    assert.equal(report.verdict, "incomplete");
    assert.deepEqual(report.issues.map(issue => issue.kind), kinds);
  }
  for (const changed of [{ slot: 101 }, { transactionIndex: 1 }, { signature: "other" }]) {
    const conflicting = { ...otherEvent, projection: { ...otherEvent.projection, ...changed } };
    const report = researchReport(window, [trade, conflicting], [claim]);
    assert.deepEqual(researchReport(window, [conflicting, trade], [claim]), report);
    assert.equal(report.verdict, "incomplete");
    assert.equal(report.opening.totalUnits, null);
    assert.equal(report.opening.patternWindows, null);
    assert.deepEqual(report.issues.map(issue => issue.kind), ["unmatched-position", "unmatched-position", "unmatched-intent"]);
  }
});

test("serialized F11 evidence retains immutable execution provenance at each profile", () => {
  const report = researchReport(window, [trade], [claim]);
  assert.ok(Object.isFrozen(report));
  assert.ok(Object.isFrozen(report.window));
  const parsed = JSON.parse(serializeReport(report));
  for (const key of ["profile", "cluster", "genesisHash", "adapterVersions", "lane"]) {
    assert.equal(Object.hasOwn(parsed, key), true);
    const copy = { ...report };
    Reflect.deleteProperty(copy, key);
    assert.throws(() => validateReportProvenance(copy), /provenance/);
    assert.throws(() => serializeReport(copy), /provenance/);
  }
  assert.throws(() => serializeReport({ ...report, profile: "devnet" }), /provenance/);
  const stripped = { ...report, toJSON: () => ({ synthetic: true }) };
  assert.throws(() => serializeReport(stripped), /provenance/);
  for (const profile of ["test", "localnet", "devnet"]) {
    const child = spawnSync(process.execPath, ["scripts/frontier-f11-measurement.mjs"],
      { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    const output = JSON.parse(child.stdout);
    assert.equal(output.profile, profile);
    assert.equal(output.comparisons[0].pairs[0].provenance.profile, profile);
    assert.equal(output.synthetic, true);
    assert.equal(output.devnet.status, "unavailable");
  }
});

test("F11 fee evidence enforces bigint domains at both entries", () => {
  const plan = claim.plan!;
  for (const side of ["scheduledFee", "feeCeiling"] as const) {
    for (const field of ["units", "decimals"] as const) {
      const max = field === "units" ? (1n << 64n) - 1n : 255n;
      for (const bad of [0, "0", 1.5, -1n, max + 1n, undefined]) {
        const malformed = { ...plan, [side]: { ...plan[side], [field]: bad } };
        const typed = (e: unknown) => e instanceof InvalidFeeEvidence && e.field === side + "." + field;
        assert.throws(() => replayPrerequisite("native-fee-decay", malformed), typed);
        assert.throws(() => researchReport(window, [], [{ ...claim, plan: malformed }]), typed);
      }
      for (const limit of [0n, max]) {
        const amount = { ...plan.scheduledFee!, [field]: limit };
        assert.equal(replayPrerequisite("native-fee-decay", { ...plan, scheduledFee: amount, feeCeiling: amount }), "matches");
      }
    }
  }
});

test("every F11 activation path denies Q04 in non-test execution profiles", () => {
  const script = `
    import assert from "node:assert/strict";
    import { controls, checkPlannerOptions } from "./packages/frontier-solana/dist/src/conduct.js";
    import { decodeRaydiumArguments } from "./packages/frontier-solana/dist/src/instruction-data.js";
    import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
    const pending = e => e instanceof OwnerDecisionPending && e.message.includes("Q04");
    for (const control of controls) {
      const options = { [control]: true };
      assert.throws(() => checkPlannerOptions(options), pending);
      assert.throws(() => decodeRaydiumArguments("", new Uint8Array(), options), pending);
    }
    await assert.rejects(import("@bark/frontier-solana"), pending);
  `;
  for (const profile of ["localnet", "devnet"]) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script],
      { env: { BARK_FRONTIER_PROFILE: profile, BARK_FRONTIER_F11: profile }, encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
  }
});

test("detached F11 windows retain checked provenance through serialization", () => {
  const report = researchReport(window, [trade], [claim]);
  const parsed = JSON.parse(serializeReport(report));
  assert.deepEqual(parsed.window.provenance, parsed.opening.provenance);
  validateWindowProvenance(parsed.window, "test");
  assert.throws(() => validateWindowProvenance(parsed.window, "localnet"), /provenance/);
  for (const key of Object.keys(parsed.opening.provenance)) {
    const changed = structuredClone(parsed);
    delete changed.window.provenance[key];
    assert.throws(() => validateWindowProvenance(changed.window, "test"), /provenance/);
    assert.throws(() => validateReportProvenance(changed), /provenance/);
  }
  parsed.window.chain = "devnet";
  assert.throws(() => validateReportProvenance(parsed), /provenance/);
});
