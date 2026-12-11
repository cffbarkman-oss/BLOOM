import assert from "node:assert/strict";
import { test } from "node:test";
import type { LaunchpadAmount, LaunchpadEvidence } from "../src/launchpad.js";
import {
  buildDiscovery, buildStudio, buildProject, buildQuote, buildActivity, buildLifecycle, buildClaims,
  mapEvidence, mapSource, pending, r1Envelope, r1CoreSchemas, sourceState, unknownEvidence,
  type DraftSource, type DiscoverySource, type LifecycleSource, type ReceiptSource, type ClaimStatusSource,
} from "../src/views/r1/core.js";

const when = "2026-01-02T03:04:05.000Z";
const money: LaunchpadAmount = { asset: { kind: "projectToken", chain: "solana:localnet", projectId: "synthetic-project", decimals: 6 },
  units: "9007199254740993000000000" };
const observed = <T>(value: T, coverage: "observed" | "unknown" | "partial" | "truncated" = "observed"): LaunchpadEvidence<T> =>
  ({ state: "observed", value, source: "synthetic-fixture", observedAt: when, coverage });
const draft: DraftSource = { synthetic: true, evidence: observed({
  id: "synthetic-project", identity: { name: "Synthetic", symbol: "SYN", description: "Synthetic draft" }, chain: "solana:localnet",
  templateVersion: "synthetic-version", path: { kind: "curve" }, supply: {
    fixedSupply: money, team: { kind: "linear", allocationBps: 321, cliffMonths: 3, linearMonths: 12 }, ecosystemBps: 654,
  },
}) };
const lifecycle: LifecycleSource = { synthetic: true, evidence: observed({
  state: "awaiting-reconciliation", step: {
    stepId: "synthetic-step", actualStage: observed("curve-trading"), confirmation: observed("confirmed"), finality: unknownEvidence(),
    amountsSpent: observed([money]), unusedReserves: observed([money]),
    permittedNextActions: observed(["inspect-evidence", "request-reconciliation"]),
  },
}) };
const receipt = { id: "synthetic-claim-receipt", kind: "claimReceipt", recordedAt: when, amount: observed(money), synthetic: true as const };
const receipts: ReceiptSource = { evidence: observed({ items: [receipt], nextCursor: "opaque" }) };
const status: ClaimStatusSource = { synthetic: true, evidence: observed({ facts: [receipt] }) };
const discovery: DiscoverySource = { synthetic: true, evidence: observed({ items: [{
  id: "synthetic-project", commitment: "confirmed", facts: {
    stage: observed("curve-trading"), tokenId: observed({ chain: "solana:localnet", address: "synthetic-address" }),
    curveId: observed("synthetic-curve"), curveProgramId: observed("synthetic-program"), poolId: unknownEvidence(),
    poolProgramId: unknownEvidence(), migrationTime: unknownEvidence(), lastObservedActivity: observed(when),
  }, interpretation: { group: "new" },
}], nextCursor: "opaque" }) };

test("common view contract does not relabel missing or fresh-by-fetch data", () => {
  const missing = mapSource<number, number>(null, n => n);
  assert.equal(sourceState(missing), "partial");
  assert.deepEqual(missing.evidence, unknownEvidence());
  const stale = r1Envelope("R1-01", "demo", "stale", missing, true);
  assert.equal(stale.freshness, "stale");
  assert.equal(stale.action, "blocked");
  assert.equal(stale.synthetic, true);
});

test("incomplete and invalid source provenance are unavailable rather than fresh facts", () => {
  const invalid: LaunchpadEvidence<string> = { ...observed("x"), state: "observed", value: "x", observedAt: "2026-02-30T00:00:00.000Z", source: "synthetic-fixture", coverage: "observed" };
  const unavailable = mapEvidence(invalid, value => value);
  assert.deepEqual(unavailable, { state: "unavailable", value: null, source: "synthetic-fixture", observedAt: null, coverage: "unknown" });
  const precise: LaunchpadEvidence<string> = { state: "observed", value: "x", observedAt: "2026-01-02T03:04:05.1Z", source: "synthetic-fixture", coverage: "partial" };
  assert.deepEqual(mapEvidence(precise, value => value), precise);
  assert.equal(mapEvidence({ ...precise, source: "" }, value => value).state, "unavailable");
});

test("all core HTTP response schemas insist on a synthetic label and effect denial", () => {
  for (const schema of Object.values(r1CoreSchemas)) {
    assert.ok(schema.required?.includes("synthetic"));
    assert.deepEqual(schema.properties?.synthetic, { const: true });
    assert.deepEqual(schema.properties?.action, { const: "blocked" });
    assert.equal(schema.additionalProperties, false);
  }
  assert.equal(r1CoreSchemas.R1Studio.properties?.data.type, "object");
  assert.equal(r1CoreSchemas.R1Project.properties?.data.type, "object");
});

test("discovery distinguishes observed empty from partial and unobserved empty", () => {
  assert.equal(buildDiscovery("demo", null, "confirmed").state, "partial");
  assert.equal(buildDiscovery("demo", { evidence: observed({ items: [] }) }, "confirmed").state, "empty");
  assert.equal(buildDiscovery("demo", { evidence: observed({ items: [] }, "partial") }, "confirmed").state, "partial");
  assert.equal(buildDiscovery("demo", discovery, "confirmed").state, "partial");
});

test("discovery preserves the supplied commitment, group, original time and opaque cursor", () => {
  const view = buildDiscovery("demo", discovery, "confirmed");
  assert.equal(view.data?.commitment, "confirmed");
  const evidence = view.data?.projects.evidence;
  assert.ok(evidence?.state === "observed");
  assert.equal(evidence.observedAt, when);
  assert.equal(evidence.value.nextCursor, "opaque");
  assert.deepEqual(evidence.value.items[0]?.facts.poolId, unknownEvidence());
  assert.equal(evidence.value.items[0]?.interpretation.group, "new");
  assert.throws(() => buildDiscovery("demo", discovery, "finalized"), /commitment mismatch/);
});

test("studio/project: mandatory disclosures persist without a draft", () => {
  for (const view of [buildStudio("demo", null), buildProject("demo", null)]) {
    assert.equal(view.state, "partial");
    assert.deepEqual(view.data.disclosures.regions, ["identity", "warnings", "authority", "fees"]);
    assert.equal(view.data.draft.evidence.state, "unknown");
    assert.equal(view.data.disclosures.fees.status, "frontier-pending");
    assert.equal(view.action, "blocked");
  }
});

test("draft: requested configuration is not issued supply or financial terms", () => {
  const view = buildStudio("event", draft);
  assert.equal(view.mode, "event");
  assert.equal(view.data.presentation, "requested-configuration");
  assert.equal(view.data.draft.synthetic, true);
  const evidence = view.data.draft.evidence;
  assert.ok(evidence.state === "observed");
  assert.equal(evidence.value.id, "synthetic-project");
  assert.deepEqual(evidence.value.supply.fixedSupply, pending("F1"));
  assert.deepEqual(evidence.value.supply.team.allocationBps, pending("F5"));
  assert.equal(evidence.value.supply.team.cliffMonths, 3);
  assert.deepEqual(evidence.value.supply.ecosystemBps, pending("F5"));
  assert.ok(!JSON.stringify(view).includes(money.units));
});

test("project join preserves independent provenance and cannot infer migration, reserves or trading authority", () => {
  const view = buildProject("paper", draft, lifecycle);
  assert.equal(view.data.presentation, "requested-configuration");
  assert.equal(view.data.lifecycle.evidence.state, "observed");
  assert.deepEqual(view.data.reserves.actualQuoteBacking, pending("F2"));
  assert.deepEqual(view.data.migration, pending("F8"));
  assert.deepEqual(view.data.tradeIntent, pending("F3"));
  assert.ok(!JSON.stringify(view).includes(money.units));
});

test("quote review every waterfall, exposure, retry and consent field stays pending", () => {
  const view = buildQuote("live", true);
  assert.equal(view.state, "frontier-pending");
  assert.equal(view.action, "blocked");
  assert.ok(view.data);
  assert.equal(Object.keys(view.data.waterfall).length, 9);
  for (const fee of Object.values(view.data.waterfall)) assert.deepEqual(fee, pending("F3"));
  for (const key of ["minimumReceipt", "totalPotentialDebit", "aggregateRetryBound", "remainingRetryBound", "consent"] as const) {
    assert.deepEqual(view.data[key], pending("F3"));
  }
});

test("recorded lifecycle stage, status, confirmation and finality do not collapse into reconciliation", () => {
  const view = buildLifecycle("demo", lifecycle);
  const evidence = view.data?.lifecycle.evidence;
  assert.ok(evidence?.state === "observed");
  assert.equal(evidence.value.state, "awaiting-reconciliation");
  assert.equal(evidence.value.step.actualStage.value, "curve-trading");
  assert.equal(evidence.value.step.confirmation.value, "confirmed");
  assert.equal(evidence.value.step.finality.state, "unknown");
  assert.deepEqual(view.data?.reconciliation, pending("F4"));
  assert.deepEqual(evidence.value.step.amountsSpent, pending("F4"));
  assert.ok(!JSON.stringify(view).includes(money.units));
});

test("unsupported recorded lifecycle labels and action vocabulary cannot grant review or effect access", () => {
  const unsupported: LifecycleSource = {
    evidence: observed({
      state: "not-a-lifecycle-state", step: {
        stepId: "synthetic-step", actualStage: observed("not-a-known-stage"),
        confirmation: observed("finalized"), finality: observed("confirmed"),
        amountsSpent: unknownEvidence(), unusedReserves: unknownEvidence(),
        permittedNextActions: observed(["inspect-evidence", "send"]),
      },
    }),
  };
  const view = buildLifecycle("demo", unsupported);
  const evidence = view.data?.lifecycle.evidence;
  assert.ok(evidence?.state === "observed");
  assert.deepEqual(evidence.value.state, { status: "unavailable", reason: "unsupported lifecycle record label" });
  assert.equal(evidence.value.step.actualStage.state, "unavailable");
  assert.equal(evidence.value.step.confirmation.state, "unavailable");
  assert.equal(evidence.value.step.finality.state, "unavailable");
  assert.equal(evidence.value.step.permittedNextActions.state, "unavailable");
  assert.equal(view.action, "blocked");
});

test("receipt metadata never becomes spendable or reconciled money; per-record synthetic flag survives", () => {
  const activity = buildActivity("demo", receipts, lifecycle);
  const recordEvidence = activity.data?.receipts.evidence;
  assert.ok(recordEvidence?.state === "observed");
  assert.deepEqual(recordEvidence.value.items[0], { id: receipt.id, kind: "claimReceipt", recordedAt: when, amount: pending("F5"), synthetic: true });
  assert.deepEqual(activity.data?.destinationSpendability, pending("F4"));
  assert.ok(!JSON.stringify(activity).includes(money.units));
  assert.equal(buildActivity("demo", { evidence: observed({ items: [] }) }).state, "empty");
  assert.equal(buildActivity("demo", null).state, "partial");
});

test("claims: record presence only, financial fields stay pending", () => {
  const view = buildClaims("demo", status, receipts);
  assert.equal(view.state, "frontier-pending");
  assert.deepEqual(view.data?.claimable, pending("F5"));
  assert.deepEqual(view.data?.eligibility, pending("F5"));
  const evidence = view.data?.claimStatus.evidence;
  assert.ok(evidence?.state === "observed");
  assert.deepEqual(evidence.value.facts[0]?.amount, pending("F5"));
  assert.ok(!JSON.stringify(view).includes(money.units));
  assert.equal(buildClaims("demo").data?.claimStatus.evidence.state, "unknown");
});

test.todo("TODO(frontier: F1) — qualify authoritative supply, price and inventory view evidence");
test.todo("TODO(frontier: F2) — qualify actual reserves and final-fill view witnesses");
test.todo("TODO(frontier: F3) — expose reviewed immutable quote, waterfall, consent and retry-bound DTO");
test.todo("TODO(frontier: F4) — qualify independent receipts, ownership, reconciliation, spent and unused reserves");
test.todo("TODO(frontier: F5) — expose reconciled claim entitlement and denomination without computing it in the view");
test.todo("TODO(frontier: F7) — qualify protection and pause as independent view evidence");
test.todo("TODO(frontier: F8) — qualify successor migration, net liquidity and exact parity view evidence");
test.todo("TODO(frontier: F9) — qualified scoped asset balances and authority observations");
