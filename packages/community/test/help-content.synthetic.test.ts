import assert from "node:assert/strict";
import { test } from "node:test";
import { CompliancePendingError } from "@bark/compliance";
import { HelpContentStore, HelpContentError, canonicalHelpLocale, validateHelpMarkdown,
  MAX_HELP_CONTENT_ENTRIES, MAX_HELP_CONTENT_REVISIONS,
  type HelpContentActor, type HelpContentInput } from "../src/help-content.js";

const author: HelpContentActor = { id: "help-writer", role: "author" };
const other: HelpContentActor = { id: "other-writer", role: "author" };
const reviewer: HelpContentActor = { id: "help-reviewer", role: "reviewer" };
const reader: HelpContentActor = { id: "help-reader", role: "reader" };
const article: HelpContentInput = {
  slug: "discovery", locale: "en", kind: "article", title: "Discovery",
  body: "# Overview\n\nRead observed records. **Unknown** stays unknown.",
};
const checklist: HelpContentInput = {
  slug: "discovery", locale: "sv", kind: "checklist", title: "Upptäck",
  body: "# Börja\n\n- [ ] Läs informationen\n- [x] Öppna sidan",
};
const code = (name: HelpContentError["code"]) => (err: unknown) =>
  err instanceof HelpContentError && err.code === name;

test("help revisions are locale-scoped, immutable and monotonically versioned", () => {
  const store = new HelpContentStore();
  const first = store.create(author, article);
  assert.deepEqual(first, { synthetic: true, ...article, version: 1, status: "draft",
    authorId: author.id, reviewerId: null });
  assert.equal(Object.isFrozen(first), true);
  assert.deepEqual(store.create(author, checklist), { synthetic: true, ...checklist, version: 1,
    status: "draft", authorId: author.id, reviewerId: null });
  assert.throws(() => store.create(author, article), code("conflict"));
  const second = store.edit(author, first, 1, { title: "Discover records", body: "Revised copy" });
  assert.equal(second.version, 2);
  assert.equal(second.status, "draft");
  assert.equal(second.reviewerId, null);
  assert.equal(first.title, "Discovery");
  assert.equal(store.get(author, checklist).version, 1);
  assert.deepEqual(store.history(author, article), [first, second]);
  assert.throws(() => store.edit(author, article, 1, { title: "Stale copy", body: "Stale" }), code("conflict"));
  assert.equal(store.get(author, article), second);
});

test("help markdown accepts passive prose, headings, emphasis and checklist items only", () => {
  for (const body of [article.body, checklist.body, "1. Read the page\n2. Check `observed` time", "Äldre uppgifter"]) {
    assert.doesNotThrow(() => validateHelpMarkdown(body));
  }
  for (const body of ["", " ", "plain\u0000text", "a\r\nb", "raw <b>text</b>", "&lt;b&gt;", "＜b＞",
    "[link](https://example.invalid)", "![image](https://example.invalid)", "[reference]: /local",
    "[link][reference]", "plain https://example.invalid", "www.example.invalid", "escaped \\<b>",
    "a".repeat(4097), "\ud800", "`a`\n\n---\n[not a checklist]"]) {
    assert.throws(() => validateHelpMarkdown(body), code("bad_request"));
  }
  assert.equal(canonicalHelpLocale("en-US"), "en-US");
  assert.equal(canonicalHelpLocale("zh-Hant"), "zh-Hant");
  for (const locale of ["EN", "en-us", "", "en_US", "x-private", "iw", "en-u-ca-gregory", "../en"])
    assert.throws(() => canonicalHelpLocale(locale), code("bad_request"));
  const store = new HelpContentStore();
  for (const slug of ["../article", "a b", "a\n", "search", "editor", "create", "a".repeat(81)]) {
    assert.throws(() => store.create(author, { ...article, slug }), code("bad_request"));
  }
  assert.throws(() => store.create(author, { ...article, title: "# <tag>" }), code("bad_request"));
  assert.throws(() => store.create(author, { ...article, kind: "unknown" } as unknown as HelpContentInput), code("bad_request"));
  assert.deepEqual(store.list(author, "en"), []);
  assert.throws(() => store.create({ ...author, id: "writer\n" }, article), code("unauthorized"));
});

test("help drafts and review copies are editorial-only and author cannot self-publish", () => {
  const store = new HelpContentStore();
  store.create(author, article);
  assert.throws(() => store.get(reader, article), code("not_found"));
  assert.throws(() => store.history(reader, article), code("unauthorized"));
  assert.throws(() => store.get(other, article), code("not_found"));
  assert.deepEqual(store.list(other, "en"), []);
  assert.throws(() => store.edit(other, article, 1, { title: article.title, body: article.body }), code("not_found"));
  assert.throws(() => store.create(reader, checklist), code("unauthorized"));
  assert.throws(() => store.create(reviewer, checklist), code("unauthorized"));
  assert.throws(() => store.publish(reviewer, article, 1), code("conflict"));
  const review = store.submit(author, article, 1);
  assert.equal(review.status, "review");
  assert.equal(review.version, 2);
  assert.equal(store.get(reviewer, article), review);
  assert.deepEqual(store.list(reader, "en"), []);
  assert.throws(() => store.publish(author, article, 2), code("unauthorized"));
  assert.throws(() => store.publish({ ...author, role: "reviewer" }, article, 2), code("unauthorized"));
  assert.throws(() => store.publish(reviewer, article, 1), code("conflict"));
  const published = store.publish(reviewer, article, 2);
  assert.equal(published.version, 3);
  assert.equal(published.reviewerId, reviewer.id);
  assert.equal(published.status, "published");
  assert.equal(store.get(reader, article), published);
  assert.throws(() => store.get(other, article), code("not_found"));
  assert.deepEqual(store.list(other, "en"), []);
  assert.deepEqual(store.list(reader, "en"), [published]);
  assert.throws(() => store.history(other, article), code("not_found"));
  const edited = store.edit(author, article, 3, { title: "Next version", body: "Revised copy" });
  assert.equal(edited.version, 4);
  assert.equal(edited.status, "draft");
  assert.equal(edited.reviewerId, null);
  assert.throws(() => store.get(reader, article), code("not_found"));
  assert.deepEqual(store.list(reader, "en"), []);
  assert.equal(store.history(reviewer, article)[2], published);
});

test("help deletion requires current own author version and cannot resurrect a slug", () => {
  const store = new HelpContentStore();
  store.create(author, article);
  store.submit(author, article, 1);
  const published = store.publish(reviewer, article, 2);
  assert.throws(() => store.delete(other, article, 3), code("not_found"));
  assert.throws(() => store.delete(author, article, 2), code("conflict"));
  assert.equal(store.delete(author, article, 3), published);
  assert.throws(() => store.get(reader, article), code("not_found"));
  assert.deepEqual(store.list(author, "en"), []);
  assert.throws(() => store.create(author, article), code("conflict"));
  assert.throws(() => store.edit(author, article, 3, { title: article.title, body: article.body }), code("not_found"));
  assert.equal(store.history(reviewer, article).length, 3);
  assert.doesNotThrow(() => store.create(author, checklist));
});

test("help publish and audience reads deny Q05 in every non-test profile", () => {
  const old = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const store = new HelpContentStore();
    store.create(author, article);
    store.submit(author, article, 1);
    store.publish(reviewer, article, 2);
    store.create(author, checklist);
    const pending = store.submit(author, checklist, 1);
    for (const profile of ["localnet", "devnet", "production", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => store.publish(reviewer, checklist, 2), CompliancePendingError);
      assert.throws(() => store.get(reader, article), CompliancePendingError);
      assert.throws(() => store.list(reader, "en"), CompliancePendingError);
      assert.throws(() => store.list(other, "en"), CompliancePendingError);
      assert.throws(() => store.get(reviewer, checklist), CompliancePendingError);
      assert.throws(() => store.history(author, article), CompliancePendingError);
      assert.throws(() => store.create(author, { ...article, slug: "other" }), CompliancePendingError);
      assert.throws(() => store.edit(author, article, 3, { title: article.title, body: article.body }), CompliancePendingError);
      assert.throws(() => store.submit(author, checklist, 2), CompliancePendingError);
      assert.throws(() => store.delete(author, article, 3), CompliancePendingError);
    }
    process.env.BARK_FRONTIER_PROFILE = "test";
    assert.equal(store.get(reviewer, checklist), pending);
    assert.equal(store.get(reader, article).status, "published");
    assert.deepEqual(store.history(reviewer, article).map(row => row.version), [1, 2, 3]);
  } finally {
    if (old === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = old;
  }
});

test("help storage bounds preserve the last retained revision and tombstone", () => {
  const store = new HelpContentStore();
  let row = store.create(author, article);
  for (let i = 1; i < MAX_HELP_CONTENT_REVISIONS; i++) {
    row = store.edit(author, article, i, { title: article.title, body: "Revision " + i });
  }
  assert.equal(row.version, MAX_HELP_CONTENT_REVISIONS);
  assert.throws(() => store.submit(author, article, row.version), code("conflict"));
  assert.equal(store.get(author, article), row);
  store.delete(author, article, row.version);
  for (let i = 1; i < MAX_HELP_CONTENT_ENTRIES; i++) {
    store.create(author, { ...article, slug: "article-" + i });
  }
  assert.throws(() => store.create(author, { ...article, slug: "overflow" }), code("conflict"));
  assert.throws(() => store.create(author, article), code("conflict"));
  assert.equal(store.list(author, "en").length, MAX_HELP_CONTENT_ENTRIES - 1);
});

test.todo("F14 Q05 approved help publication scope and independent release review");
