import assert from "node:assert/strict";
import { test } from "node:test";
import { HelpContentStore, type HelpContentActor } from "@bark/community";
import { CompliancePendingError } from "@bark/compliance";
import { RANKING_VERSION } from "../src/search.js";
import { searchHelpContent } from "../src/help-content.js";

const author: HelpContentActor = { id: "help-writer", role: "author" };
const reviewer: HelpContentActor = { id: "help-reviewer", role: "reviewer" };

test("published help search uses current locale-scoped visibility before ranking and suggestions", () => {
  const store = new HelpContentStore();
  const content = { slug: "privacy", locale: "en", kind: "article" as const, title: "Privacy export",
    body: "Request a synthetic copy of your observed records" };
  store.create(author, content);
  const empty = { synthetic: true, rankingVersion: RANKING_VERSION, items: [], total: 0, suggestions: [] };
  assert.deepEqual(searchHelpContent(store, "en", "privacy"), empty);
  store.submit(author, content, 1);
  assert.deepEqual(searchHelpContent(store, "en", "privacy"), empty);
  const published = store.publish(reviewer, content, 2);
  const foreign = { ...content, locale: "sv", title: "Privacy svenska" };
  store.create(author, foreign);
  store.submit(author, foreign, 1);
  store.publish(reviewer, foreign, 2);
  const hidden = { ...content, slug: "draft-privacy", title: "Unpublished privacy draft" };
  store.create(author, hidden);

  assert.deepEqual(searchHelpContent(store, "en", "PRIVACY"), {
    synthetic: true, rankingVersion: RANKING_VERSION, items: [published], total: 1, suggestions: ["Privacy export"],
  });
  assert.deepEqual(searchHelpContent(store, "en", "synthe obse").items, [published]);
  assert.equal(searchHelpContent(store, "sv", "privacy").total, 1);
  assert.deepEqual(searchHelpContent(store, "en-US", "privacy"), empty);

  const edited = store.edit(author, content, 3, { title: "Access requests", body: "Read a copy status" });
  assert.deepEqual(searchHelpContent(store, "en", "privacy"), empty);
  assert.deepEqual(searchHelpContent(store, "en", "access"), empty);
  const review = store.submit(author, content, edited.version);
  const replacement = store.publish(reviewer, content, review.version);
  assert.deepEqual(searchHelpContent(store, "en", "access").items, [replacement]);
  store.delete(author, content, replacement.version);
  assert.deepEqual(searchHelpContent(store, "en", "access"), empty);
  assert.equal(searchHelpContent(store, "sv", "privacy").total, 1);
});

test("help search preserves checklist kind and neutral deterministic text ranking", () => {
  const store = new HelpContentStore();
  for (const slug of ["second", "first"]) {
    const input = { slug, locale: "en", kind: "checklist" as const, title: "Getting started",
      body: "- [ ] Read the discovery page" };
    store.create(author, input);
    store.submit(author, input, 1);
    store.publish(reviewer, input, 2);
  }
  const result = searchHelpContent(store, "en", "DISCOVERY");
  assert.deepEqual(result.items.map(({ slug, kind }) => ({ slug, kind })), [
    { slug: "first", kind: "checklist" }, { slug: "second", kind: "checklist" },
  ]);
  assert.deepEqual(result.suggestions, ["Getting started"]);
  assert.equal(result.total, 2);
  assert.throws(() => searchHelpContent(store, "en", " "), RangeError);
  assert.throws(() => searchHelpContent(store, "en", "x".repeat(257)), RangeError);
});

test("help search withholds retained publications in every non-test profile", () => {
  const old = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const store = new HelpContentStore();
    const input = { slug: "observations", locale: "en", kind: "article" as const,
      title: "Observations", body: "Recorded context" };
    store.create(author, input);
    store.submit(author, input, 1);
    store.publish(reviewer, input, 2);
    assert.equal(searchHelpContent(store, "en", "observations").total, 1);
    for (const profile of ["localnet", "devnet", "production", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => searchHelpContent(store, "en", "observations"), CompliancePendingError);
    }
  } finally {
    if (old === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = old;
  }
});
