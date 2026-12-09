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

// --- Added with the fix (queue item rf-lexical-filter) ---
import { buildListingOps } from "../../packages/api/dist/src/index.js";

const VANITY = "7xKpSaFeQm3nVbT9aZs4uWc2RdYhJ6eLgNfPq8Do1iBk";
const names = view => view.data.results.map(r => r.name.value);

test("creator-chosen names are served as the attributed observations they are", () => {
  const view = buildMarketplace("demo", page([row("p1", "Good Dog"), row("p2", "SafeDog"), row("p3", "100% trusted, not a scam")]), 50);
  assert.deepEqual(names(view), ["Good Dog", "SafeDog", "100% trusted, not a scam"]);
  assert.equal(view.data.results[1].name.source, "synthetic-source");
  assert.equal(view.data.results[1].name.method, "synthetic-name");
  assert.equal(view.data.localResultCount, 3);
  assert.equal(view.state, "partial"); // symbols and addresses are missing in this fixture
});

test("a project id or address that spells a listed term is an identifier, not wording", () => {
  const vanity = { ...row("safe-dog", "Good Dog"), address: observed({ chain: "solana-localnet", address: VANITY }, "synthetic-address") };
  const view = buildMarketplace("demo", page([vanity]), 50);
  assert.equal(view.data.results[0].id, "safe-dog");
  assert.equal(view.data.results[0].address.value.address, VANITY);
  // The same project's other views no longer fail either.
  assert.equal(buildListingOps("demo", vanity).data.projectId, "safe-dog");
});

test("a row that fails a real check is withheld alone and the catalog reads partial", () => {
  const control = row("p2", "Bad\u0000Dog");
  const wording = { ...row("p3", "Plain Dog"), name: { ...observed("Plain Dog", "synthetic-name"), source: "a trusted source" } };
  const bare = row("scam", "Plain Dog");
  const view = buildMarketplace("demo", page([row("p1", "Good Dog"), control, wording, bare]), 50);
  assert.deepEqual(view.data.results.map(r => r.id), ["p1"]);
  assert.equal(view.state, "partial");
  assert.equal(view.data.localResultCount, 1);
  assert.equal(view.data.matchingCount, 4);
  assert.ok(!JSON.stringify(view).includes("trusted source"));
});

test("a catalog whose every row was withheld reads partial, never empty", () => {
  const view = buildMarketplace("demo", page([row("p2", "Bad\u0000Dog")]), 50);
  assert.deepEqual(view.data.results, []);
  assert.equal(view.state, "partial");
  assert.equal(buildMarketplace("demo", page([]), 50).state, "empty");
});
