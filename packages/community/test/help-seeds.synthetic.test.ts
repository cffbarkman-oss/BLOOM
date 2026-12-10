import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { HelpContentStore, type HelpContentActor } from "../src/help-content.js";
import { ENGLISH_HELP_SEED_SLUGS, parseEnglishHelpSeed, readEnglishHelpSeeds } from "../src/help-seeds.js";

// Minimal test-only synthetic placeholders exercise the manifest and parser
// without importing, checking in, or substituting for actual editorial copy.
function fixtureSource(slug: string): string {
  return [
    "---", "synthetic: true", "slug: " + slug, "locale: en",
    "kind: " + (slug === "getting-started" ? "checklist" : "article"),
    "version: 1", "status: draft", "reviewerId: null",
    "title: Synthetic " + slug + " fixture", "---",
    "Draft pending review.", "", "Synthetic test fixture; to be written after counsel review.", "",
  ].join("\n");
}
const source = fixtureSource("discovery");

function withTempDirectory(run: (directory: URL) => void): void {
  const temp = mkdtempSync(join(tmpdir(), "help-seeds-synthetic-"));
  try { run(pathToFileURL(temp + "/")); }
  finally { rmSync(temp, { recursive: true, force: true }); }
}

function populateFixtures(directory: URL): void {
  for (const slug of ENGLISH_HELP_SEED_SLUGS) {
    writeFileSync(new URL(slug + ".md", directory), fixtureSource(slug));
  }
}

test("English synthetic help seed article and checklist inputs are pending review", () => withTempDirectory(directory => {
  populateFixtures(directory);
  const expected = ["alerts", "discovery", "getting-started", "paper-trading", "privacy-export", "token-pages"];
  assert.deepEqual(ENGLISH_HELP_SEED_SLUGS, expected);
  assert.deepEqual(readdirSync(directory).sort(), expected.map(slug => slug + ".md"));
  const seeds = readEnglishHelpSeeds(directory);
  assert.deepEqual(seeds.map(row => row.slug), expected);
  for (const seed of seeds) {
    assert.equal(seed.synthetic, true);
    assert.equal(seed.locale, "en");
    assert.equal(seed.version, 1);
    assert.equal(seed.status, "draft");
    assert.equal(seed.reviewerId, null);
    assert.equal(seed.kind, seed.slug === "getting-started" ? "checklist" : "article");
    assert.match(seed.body, /^Draft pending review\./);
    assert.match(seed.body, /to be written after counsel review\.$/);
    assert.doesNotMatch(seed.title + "\n" + seed.body, /\b(?:money|fees?|eligib\w*|invest\w*|funds?|payouts?|financial)\b/i);
  }
}));

test("English help seed parser rejects altered metadata and unsafe markdown", () => {
  for (const invalid of [
    source.replace("synthetic: true", "synthetic: false"),
    source.replace("status: draft", "status: published"),
    source.replace("locale: en", "locale: fr"),
    source.replace("slug: discovery", "slug: alerts"),
    source.replace("version: 1", "version: 2"),
    source.replace("reviewerId: null", "reviewerId: synthetic-reviewer"),
    source.replace("kind: article", "kind: checklist"),
    source.replace("status: draft\n", "status: draft\nstatus: published\n"),
    source.replace("title: Synthetic discovery fixture", "title:"),
    source.replace("Draft pending review.", "Review complete."),
    source.replace("Draft pending review.", "Draft pending review. <strong>Raw markup</strong>"),
    source.replace("Draft pending review.", "Draft pending review. [external](https://example.invalid)"),
    source.replace("to be written after counsel review.", "review completed."),
    source.replace("to be written", "fees are included; to be written"),
    source.replace("Draft pending review.", "Draft pending review.\u0000"),
  ]) assert.throws(() => parseEnglishHelpSeed("discovery", invalid), RangeError);
  assert.throws(() => parseEnglishHelpSeed("../outside", source), RangeError);
});

test("English help seed loader is restricted to a complete local manifest", () => withTempDirectory(directory => {
  for (const invalid of [
    new URL("https://example.invalid/"), new URL("discovery.md", directory),
    new URL("?alternate", directory), new URL("#fragment", directory),
  ]) assert.throws(() => readEnglishHelpSeeds(invalid), RangeError);
  // Empty and partial input are unavailable; no fallback or partial result.
  assert.throws(() => readEnglishHelpSeeds(directory), { code: "ENOENT" });
  writeFileSync(new URL("alerts.md", directory), fixtureSource("alerts"));
  assert.throws(() => readEnglishHelpSeeds(directory), { code: "ENOENT" });
  populateFixtures(directory);
  assert.deepEqual(readEnglishHelpSeeds(directory),
    ENGLISH_HELP_SEED_SLUGS.map(slug => parseEnglishHelpSeed(slug, fixtureSource(slug))));
  writeFileSync(new URL("token-pages.md", directory), Buffer.from([255]));
  assert.throws(() => readEnglishHelpSeeds(directory), TypeError);
}));

test("English seed content loads into new draft revisions only", () => withTempDirectory(directory => {
  populateFixtures(directory);
  const author: HelpContentActor = { id: "synthetic-help-seed-author", role: "author" };
  const store = new HelpContentStore();
  const reader: HelpContentActor = { id: "synthetic-help-seed-reader", role: "reader" };
  for (const { slug, locale, kind, title, body } of readEnglishHelpSeeds(directory)) {
    const revision = store.create(author, { slug, locale, kind, title, body });
    assert.equal(revision.synthetic, true);
    assert.equal(revision.status, "draft");
    assert.equal(revision.version, 1);
    assert.equal(revision.reviewerId, null);
    assert.throws(() => store.get(reader, { slug, locale }), { code: "not_found" });
  }
  assert.deepEqual(store.list(reader, "en"), []);
}));
