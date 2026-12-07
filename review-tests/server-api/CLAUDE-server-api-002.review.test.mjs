// CLAUDE-server-api-002: one listed project whose (creator-chosen) name contains "safe", "clean",
// "trusted" or "scam" makes the whole R2 marketplace response throw, hiding every other project.
import assert from "node:assert/strict";
import test from "node:test";
import { buildMarketplace, missingMarketObservation } from "../../packages/api/dist/src/index.js";

const observed = (value, method) => ({ kind: "fact", state: "observed", value, source: "synthetic-source",
  observedAt: 1_700_000_000, method, coverage: { examined: 1, total: 1 }, confidence: null, modelCard: null });
const age = { observedAt: null, asOf: null, ageSeconds: null, limitSeconds: null, freshness: "unknown" };
const missing = () => missingMarketObservation("synthetic-method");

function row(id, name) {
  return {
    id, name: observed(name, "synthetic-name"), symbol: missing(), address: missing(),
    rankingInputs: { recency: missing(), volume: missing(), holders: missing(), graduationProgress: missing() },
    listing: observed({ status: "listed", originState: "observed", delistReason: null, history: [],
      admission: { state: "admitted", reason: "bark-origin-observed",
        evidenceReferences: [{ id: "synthetic-evidence", source: "synthetic-source", observedAt: "2026-01-01T00:00:00Z" }] } },
    "synthetic-listing"),
    commitment: "finalized", stage: missing(), group: "unknown", streamCoverage: missing(), projectionAge: age,
    fieldAges: { name: age, symbol: age, address: age, stage: age,
      rankingInputs: { recency: age, volume: age, holders: age, graduationProgress: age } },
    match: "browse",
  };
}
const page = (rows) => ({ query: "", sort: "recency", ordering: ["project-id-asc"], rankingInputs: ["recency"],
  total: rows.length, results: rows, state: "observed", coverage: { examined: rows.length, total: rows.length } });

test("control: an ordinary catalog renders", () => {
  assert.equal(buildMarketplace("demo", page([row("p1", "Good Dog")]), 50).data.results.length, 1);
});

test("a creator-chosen token name cannot take down the whole marketplace", () => {
  const source = page([row("p1", "Good Dog"), row("p2", "SafeDog")]);
  assert.doesNotThrow(() => buildMarketplace("demo", source, 50));
});
