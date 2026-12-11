import assert from "node:assert/strict";
import test from "node:test";
import { supportSlaReport, ROUTING_CATEGORIES, replayCase, inMemoryCaseRepository } from "../src/index.js";
import type { CaseEntry, SlaCaseHistory, SlaReportPolicy } from "../src/index.js";
import { baseEntry, opening, resolution, clock, reconciliation } from "./fixtures/case.synthetic.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

const targets = Object.fromEntries(ROUTING_CATEGORIES.map(category => [category, 3_600_000])) as SlaReportPolicy["responseTargetsMs"];
const policy: SlaReportPolicy = { windowMs: 86_400_000, responseTargetsMs: targets, resolutionTargetsMs: targets };
const response = { ...baseEntry, type: "response-recorded", id: "response-demo", text: "Review started." } as const;
const matched = { ...baseEntry, type: "reconciliation-recorded", id: "matched-demo",
  observation: { reconciliationId: reconciliation.id, state: "observed", verdict: "matched" } } as const;
const nonMoney = { ...opening, financialImpact: "not-money-related" } as const;
const now = () => "2026-01-01T02:00:00.000Z";
function history(id: string, entries: readonly CaseEntry[]): readonly CaseEntry[] {
  return entries.map(entry => ({ ...entry, caseId: id }));
}
test("SLA groups by routing category and uses observed elapsed time", () => {
  const rows: SlaCaseHistory[] = [
    { category: "wallet", entries: [opening, response] },
    { category: "wallet", entries: history("second-case", [nonMoney, matched, resolution]) },
    { category: "abuse", entries: history("third-case", [nonMoney, matched, resolution,
      { ...baseEntry, id: "reopen-demo", type: "status-changed", status: "open" }]) },
    { category: null, entries: history("unrouted-case", [nonMoney]) },
    { category: "fees", entries: [{ ...opening, caseId: "old-case", at: "2025-12-30T00:00:00Z" }] },
  ];
  const report = supportSlaReport(rows, policy, now);
  assert.equal(report.basis, "reporting-only");
  assert.equal(report.windowStart, "2025-12-31T02:00:00.000Z");
  assert.equal(report.windowEnd, now());
  const wallet = report.categories.find(row => row.category === "wallet")!;
  assert.equal(wallet.caseCount, 2);
  const metric = { targetMs: 3_600_000, observedCount: 1, metCount: 1, pendingCount: 0,
    breachedCount: 1, unavailableCount: 0, meanElapsedMs: 3_600_000 };
  assert.deepEqual(wallet.firstResponse, metric);
  assert.deepEqual(wallet.resolution, metric);
  const abuse = report.categories.find(row => row.category === "abuse")!;
  assert.equal(abuse.resolution.observedCount, 0);
  assert.equal(abuse.resolution.breachedCount, 1);
  assert.equal(abuse.resolution.meanElapsedMs, null);
  const unrouted = report.categories.find(row => row.category === "unrouted")!;
  assert.equal(unrouted.firstResponse.targetMs, null);
  assert.equal(unrouted.firstResponse.unavailableCount, 1);
  assert.equal(report.categories.find(row => row.category === "fees")?.caseCount, 0);
});

test("SLA deadlines, stale clocks and invalid target policies", () => {
  const rows = [{ category: "fees" as const, entries: [opening] }];
  const deadline = supportSlaReport(rows, policy, () => baseEntry.at);
  assert.equal(deadline.categories.find(row => row.category === "fees")?.resolution.pendingCount, 1);
  assert.throws(() => supportSlaReport(rows, policy, () => "2025-12-30T00:00:00Z"), /precedes/);
  assert.throws(() => supportSlaReport(rows, { ...policy, windowMs: 0 }, now));
  assert.throws(() => supportSlaReport(rows, { ...policy, resolutionTargetsMs: { ...targets, claims: 0 } }, now));
  assert.throws(() => supportSlaReport([...rows, ...rows], policy, now), /Duplicate/);
  let accessed = false;
  const malformed = { get category() { accessed = true; return "fees"; }, entries: [opening] };
  assert.throws(() => supportSlaReport([malformed] as unknown as SlaCaseHistory[], policy, now));
  assert.equal(accessed, false);
});

test("money history cannot resolve after relabeling or importing payment facts", () => {
  const repo = inMemoryCaseRepository(clock);
  repo.append(opening, 0);
  repo.append(matched, 1);
  const relabeled = { ...baseEntry, id: "reclassify-demo", type: "financial-impact-recorded", financialImpact: "not-money-related" } as const;
  repo.append(relabeled, 2);
  assert.throws(() => repo.append(resolution, 3), /frontier-pending/);
  assert.equal(repo.get(opening.caseId)?.status, "open");
  assert.deepEqual(repo.history(opening.caseId), [opening, matched, relabeled]);
  const imported = { ...baseEntry, id: "payment-demo", type: "payment-instruction-recorded", instruction: paymentFixture.approved } as const;
  assert.throws(() => replayCase([nonMoney, matched, imported, resolution]), /frontier-pending/);
  assert.throws(() => replayCase([nonMoney, matched, resolution, imported]), /frontier-pending/);
});

test.todo("TODO(frontier: F10) authoritative settlement resolution remains unavailable");
test.todo("TODO(frontier: F15) reviewed compensation and support payment resolution");
