import assert from "node:assert/strict";
import { test } from "node:test";
import { schemas } from "../src/generated.js";
import { schemaProblems } from "../src/index.js";

const unavailableFact = { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" };
const syntheticRow = {
  synthetic: true, id: "synthetic-project", commitment: "confirmed",
  facts: {
    stage: unavailableFact, tokenId: unavailableFact, curveId: unavailableFact,
    curveProgramId: unavailableFact, poolId: unavailableFact, poolProgramId: unavailableFact,
    migrationTime: unavailableFact, lastObservedActivity: unavailableFact,
  },
  interpretation: { group: "unknown" },
};
function observedPage(items: unknown[], pageLabel: unknown = true) {
  return {
    state: "observed", source: "synthetic-fixture", observedAt: "2026-01-01T00:00:00.000Z", coverage: "observed",
    value: { synthetic: pageLabel, items },
  };
}

test("F13 OpenAPI discovery accepts canonical labelled pages and requires observed envelope provenance", () => {
  const problems = (data: unknown) => schemaProblems(schemas.LaunchpadDiscovery!, data, schemas);
  for (const items of [[], [syntheticRow]]) {
    const evidence = observedPage(items);
    assert.deepEqual(problems({ mode: "paper", synthetic: true, evidence }), []);
    assert.notEqual(problems({ mode: "paper", evidence }).length, 0);
    assert.notEqual(problems({ mode: "paper", synthetic: false, evidence }).length, 0);
    assert.notEqual(problems({ mode: "paper", synthetic: true, evidence: observedPage(items, false) }).length, 0);
  }
  assert.notEqual(problems({ mode: "paper", synthetic: true, evidence: observedPage([{ ...syntheticRow, synthetic: false }]) }).length, 0);
  assert.deepEqual(problems({ mode: "paper", evidence: unavailableFact }), []);
  // Compatibility with already-labelled fixture clients; only the canonical server
  // requires duplicate labels inside the page and detached rows.
  const { synthetic: _rowLabel, ...legacyRow } = syntheticRow;
  const { synthetic: _pageLabel, ...legacyValue } = observedPage([legacyRow]).value;
  const legacyEvidence = { ...observedPage([legacyRow]), value: legacyValue };
  assert.deepEqual(problems({ mode: "paper", synthetic: true, evidence: legacyEvidence }), []);
  assert.notEqual(problems({ mode: "paper", evidence: legacyEvidence }).length, 0);
});
