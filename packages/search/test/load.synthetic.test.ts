import assert from "node:assert/strict";
import test from "node:test";
import { MAX_SUGGESTIONS, SEARCH_KINDS, SearchIndex, type SearchAudience, type SearchDocument } from "../src/index.js";

test("100k synthetic index under time budget", t => {
  // Measured local reference budget, not a production SLO. Include cold
  // vocabulary construction, a broad query with visibility checks, exact
  // and prefix lookup, then incremental replacement and deletion.
  const start = performance.now();
  const index = new SearchIndex();
  const docs = 100_000;
  const row = (i: number): SearchDocument => ({
    synthetic: true, id: "row-" + i, kind: SEARCH_KINDS[i % SEARCH_KINDS.length]!,
    title: "Synthetic record " + String(i).padStart(6, "0"), ticker: null, text: "reference notes",
    address: "FixtureMint" + i, ownerId: i % 10 === 0 ? "blocked" : "visible",
    visibility: "public", state: "visible", observedAt: i, barkLaunched: null, verifiedProject: null,
  });
  for (let i = 0; i < docs; i++) index.upsert(row(i));
  const built = performance.now();
  const audience: SearchAudience = { viewerId: "fixture-viewer", canView: doc => doc.ownerId !== "blocked" };

  const narrow = index.search("record 0999", audience);
  assert.equal(narrow.total, 90);
  assert.equal(narrow.items[0]!.subjectId, "row-99999");
  const broad = index.search("synthetic", audience);
  assert.equal(broad.total, 90_000);
  assert.equal(broad.items[0]!.subjectId, "row-99999");
  assert.equal(broad.suggestions.length, MAX_SUGGESTIONS);
  assert.ok(broad.items.every(hit => Number(hit.subjectId.slice(4)) % 10 !== 0));
  assert.equal(index.search("FixtureMint99999", audience).items[0]!.components.exactAddress, true);
  assert.equal(index.search("FixtureMint99990", audience).total, 0);

  const updated = row(99999);
  index.upsert({ ...updated, title: "Revised fixture", address: "ReplacementMint" });
  assert.equal(index.search("FixtureMint99999", audience).total, 0);
  assert.equal(index.search("record 0999", audience).total, 89);
  assert.equal(index.search("ReplacementMint", audience).items[0]!.subjectId, updated.id);
  index.remove(updated.kind, updated.id);
  assert.equal(index.search("ReplacementMint", audience).total, 0);

  const elapsed = performance.now() - start;
  const buildMs = built - start;
  t.diagnostic("index " + buildMs.toFixed(0) + " ms; total " + elapsed.toFixed(0) + " ms");
  assert.ok(elapsed < 30_000, "30-second synthetic reference budget exceeded");
});
