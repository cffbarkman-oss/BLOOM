import assert from "node:assert/strict";
import test from "node:test";
import { inMemoryCaseRepository, replayCase } from "../src/index.js";
import type { CaseEntry, ReconciliationObservation } from "../src/index.js";
import { baseEntry, clock, opening, resolution } from "./fixtures/case.synthetic.js";

function observation(value: ReconciliationObservation, id = "entry-recon"): CaseEntry {
  return { ...baseEntry, id, type: "reconciliation-recorded", observation: value };
}

test("money case blocks resolution even with matched observations", () => {
  const repo = inMemoryCaseRepository(clock);
  repo.append(opening, 0);
  assert.throws(() => repo.append(resolution, 1), /unresolved/);
  const observations: ReconciliationObservation[] = [
    { reconciliationId: "recon-demo", state: "unknown" },
    { reconciliationId: "recon-demo", state: "unavailable" },
    { reconciliationId: "recon-demo", state: "observed", verdict: "unresolved" },
    { reconciliationId: "recon-demo", state: "observed", verdict: "mismatched" },
  ];
  for (const [i, item] of observations.entries()) {
    repo.append(observation(item, "obs-" + i), i + 1);
    assert.throws(() => repo.append(resolution, i + 2), /unresolved/);
  }
  repo.append(observation({ reconciliationId: "recon-demo", state: "observed", verdict: "matched" }), 5);
  const history = repo.history(opening.caseId);
  assert.throws(() => repo.append(resolution, 6), /unresolved: frontier-pending/);
  assert.deepEqual(repo.history(opening.caseId), history);
  assert.equal(repo.get(opening.caseId)?.status, "open");
  assert.deepEqual(repo.get(opening.caseId), replayCase(history));
});

test("entries are append-only and reopening retains the earlier resolution and receipt references", () => {
  const repo = inMemoryCaseRepository(clock);
  const opened = { ...opening, financialImpact: "not-money-related" as const, references: [...opening.references] };
  repo.append(opened, 0);
  opened.references.pop();
  repo.append(observation({ reconciliationId: "recon-demo", state: "observed", verdict: "matched" }), 1);
  repo.append(resolution, 2);
  const history = repo.history(opening.caseId);
  const reopened = repo.append({ ...baseEntry, id: "entry-reopen", type: "status-changed", status: "open" }, 3);
  assert.equal(reopened.status, "open");
  assert.equal("resolution" in reopened, false);
  assert.deepEqual(repo.history(opening.caseId).slice(0, 3), history);
  assert.deepEqual(reopened.references, opening.references);
  assert.throws(() => repo.append(resolution, 3), /version conflict/);
  assert.throws(() => repo.append(resolution, 4), /Duplicate case entry/);
  assert.deepEqual(repo.get(opening.caseId), replayCase(repo.history(opening.caseId)));
});
