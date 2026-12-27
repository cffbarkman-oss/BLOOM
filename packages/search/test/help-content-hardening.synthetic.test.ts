import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HelpContentError, HelpContentStore,
  type HelpContentActor, type HelpContentInput, type HelpContentRevision,
} from "@bark/community";
import { MAX_QUERY_LENGTH } from "../src/tokenizer.js";
import { RANKING_VERSION } from "../src/search.js";
import { searchHelpContent, type HelpContentSearchResult } from "../src/help-content.js";

// Offline synthetic fixtures only: no network, no environment reads, no clock.
const author: HelpContentActor = { id: "help-writer", role: "author" };
const reviewer: HelpContentActor = { id: "help-reviewer", role: "reviewer" };
const ENVELOPE_KEYS = ["synthetic", "rankingVersion", "items", "total", "suggestions"];
const EMPTY = { synthetic: true, rankingVersion: RANKING_VERSION, items: [], total: 0, suggestions: [] };

const WALLET: HelpContentInput = { slug: "wallet-safety", locale: "en", kind: "article",
  title: "Wallet safety", body: "Check the recipient before you sign a synthetic order" };
const FEES: HelpContentInput = { slug: "fees", locale: "en", kind: "article",
  title: "Fee disclosure", body: "Synthetic rows show each venue cost" };
const RECOVERY: HelpContentInput = { slug: "recovery", locale: "en", kind: "checklist",
  title: "Recovery checklist", body: "- [ ] Read the synthetic receipt" };
const SWEDISH: HelpContentInput = { ...WALLET, locale: "sv", title: "Plånbok", body: "Kontrollera mottagaren" };

function publishAll(inputs: readonly HelpContentInput[]): { store: HelpContentStore; rows: Map<string, HelpContentRevision> } {
  const store = new HelpContentStore();
  const rows = new Map<string, HelpContentRevision>();
  for (const input of inputs) {
    store.create(author, input);
    store.submit(author, input, 1);
    rows.set(input.locale + ":" + input.slug, store.publish(reviewer, input, 2));
  }
  return { store, rows };
}

/** Duck-typed store recording each list call; returns a fixed value. */
function recordingStore(listed: unknown): { store: HelpContentStore; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const store = {
    list(this: unknown, ...args: unknown[]): unknown {
      calls.push([this === store, ...args]);
      return listed;
    },
  };
  return { store: store as unknown as HelpContentStore, calls };
}

function assertEnvelope(result: HelpContentSearchResult): void {
  assert.deepEqual(Object.keys(result), ENVELOPE_KEYS);
  assert.equal(result.synthetic, true);
  assert.equal(result.rankingVersion, RANKING_VERSION);
  assert.equal(result.total, result.items.length);
  assert.ok(Object.isFrozen(result), "envelope is frozen");
  assert.ok(Object.isFrozen(result.items), "items array is frozen");
  assert.ok(Object.isFrozen(result.suggestions), "suggestions array is frozen");
  for (const item of result.items) {
    assert.equal(item.synthetic, true);
    assert.equal(item.status, "published");
    assert.ok(Object.isFrozen(item), "each item is the frozen store snapshot");
  }
}

test("malformed stores fail with TypeError before any read", () => {
  const malformed: readonly unknown[] = [
    null, undefined, 0, 1n, true, "store", Symbol("store"), [], {}, Object.create(null),
    { list: "list" }, { list: null }, { list: {} }, Object.assign(() => [], { list: () => [] }),
  ];
  for (const value of malformed) {
    assert.throws(() => searchHelpContent(value as HelpContentStore, "en", "wallet"),
      { name: "TypeError", message: "help content search: store must be an object with a list method" });
  }
  for (const listed of [null, undefined, "rows", 3, { length: 0 }, new Set<HelpContentRevision>()]) {
    const probe = recordingStore(listed);
    assert.throws(() => searchHelpContent(probe.store, "en", "wallet"),
      { name: "TypeError", message: "help content search: store list must return an array" });
    assert.equal(probe.calls.length, 1);
  }
  // A well-formed duck store is read once, bound to itself, as the help-search reader.
  const probe = recordingStore([]);
  assert.deepEqual(searchHelpContent(probe.store, "sv", "wallet"), EMPTY);
  assert.deepEqual(probe.calls, [[true, { id: "help-search", role: "reader" }, "sv"]]);
});

test("locale must be a non-empty trimmed string before any read", () => {
  const probe = recordingStore([]);
  for (const locale of [undefined, null, 1, 1n, false, {}, ["en"], new String("en"), Symbol("en")]) {
    assert.throws(() => searchHelpContent(probe.store, locale as string, "wallet"),
      { name: "TypeError", message: "help content search: locale must be a string" });
  }
  for (const locale of ["", " ", "\t", "\u3000", " en", "en ", "en\n", "\u00a0en", "\ufeffen", "en\u2028"]) {
    assert.throws(() => searchHelpContent(probe.store, locale, "wallet"),
      { name: "RangeError", message: "help content search: locale must be non-empty and trimmed" });
  }
  assert.equal(probe.calls.length, 0);

  // Trimmed but non-canonical tags stay the store's own bad_request refusal.
  const { store } = publishAll([WALLET]);
  for (const locale of ["EN", "en_US", "en-us", "x".repeat(13)]) {
    assert.throws(() => searchHelpContent(store, locale, "wallet"),
      (cause: unknown) => cause instanceof HelpContentError && cause.code === "bad_request");
  }
  assert.deepEqual(searchHelpContent(store, "en-US", "wallet"), EMPTY);
  assert.deepEqual(searchHelpContent(store, "sv", "wallet"), EMPTY);
});

test("non-string queries fail with TypeError before any read", () => {
  const probe = recordingStore([]);
  const queries: readonly unknown[] = [
    undefined, null, 123, 0, Number.NaN, 1n, true, {}, ["wallet"], new String("wallet"), Symbol("q"), () => "wallet",
  ];
  for (const q of queries) {
    assert.throws(() => searchHelpContent(probe.store, "en", q as string),
      { name: "TypeError", message: "help content search: query must be a string" });
  }
  assert.equal(probe.calls.length, 0);
});

test("blank, term-less and out-of-bound queries keep the index RangeError", () => {
  const { store } = publishAll([WALLET, FEES, RECOVERY]);
  const refused = [
    "", " ", "\t\n", "\u3000", "---", "!!!", ".*", "()", "%_", "'\"", "\\", "/* */",
    "\uD800", "wallet\uDC00", "x".repeat(MAX_QUERY_LENGTH + 1),
  ];
  for (const q of refused) {
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.throws(() => searchHelpContent(store, "en", q), RangeError, JSON.stringify(q));
    }
  }
  // The exact bound is accepted and answers an empty synthetic page.
  const atBound = searchHelpContent(store, "en", "x".repeat(MAX_QUERY_LENGTH));
  assertEnvelope(atBound);
  assert.deepEqual(atBound, EMPTY);
});

test("punctuation and injection-shaped queries answer deterministically", () => {
  const { store, rows } = publishAll([WALLET, FEES, RECOVERY, SWEDISH]);
  const wallet = rows.get("en:wallet-safety")!;
  const expected = { synthetic: true, rankingVersion: RANKING_VERSION, items: [wallet], total: 1,
    suggestions: ["Wallet safety"] };
  const wrapped = [
    "wallet!!!", "(wallet)", "\"wallet\"", "wallet;--", "wallet\\", ".*wallet.*", "${wallet}",
    "[wallet]", "%wallet%", "<wallet>", "{wallet}", "wallet\u0000", "  WALLET  ", "Wallet-Safety",
  ];
  for (const q of wrapped) {
    const first = searchHelpContent(store, "en", q);
    assertEnvelope(first);
    assert.deepEqual(first, expected, JSON.stringify(q));
    assert.equal(first.items[0], wallet, "the published snapshot itself, not a copy");
    assert.deepEqual(searchHelpContent(store, "en", q), first);
  }
  // Every query word must match, so injected extra words leave an empty page.
  const misses = [
    "wallet'; drop table help;--", "' or '1'='1", "$where",
    "__proto__", "constructor", "toString", "hasOwnProperty", "prototype", "zzzz",
  ];
  for (const q of misses) {
    const miss = searchHelpContent(store, "en", q);
    assertEnvelope(miss);
    assert.deepEqual(miss, EMPTY, q);
  }
});

test("output shape is frozen and repeats exactly across insertion orders", () => {
  const forward = publishAll([WALLET, FEES, RECOVERY]).store;
  const reverse = publishAll([RECOVERY, FEES, WALLET]).store;
  const cases: ReadonlyArray<readonly [string, readonly string[], readonly string[]]> = [
    ["synthetic", ["fees", "recovery", "wallet-safety"], ["Fee disclosure", "Recovery checklist", "Wallet safety"]],
    ["SYNTH", ["fees", "recovery", "wallet-safety"], ["Fee disclosure", "Recovery checklist", "Wallet safety"]],
    ["read receipt", ["recovery"], ["Recovery checklist"]],
    ["venue", ["fees"], ["Fee disclosure"]],
    ["nothing matches", [], []],
  ];
  for (const [q, slugs, suggestions] of cases) {
    const first = searchHelpContent(forward, "en", q);
    assertEnvelope(first);
    assert.deepEqual(first.items.map(item => item.slug), slugs, q);
    assert.deepEqual(first.suggestions, suggestions, q);
    assert.deepEqual(searchHelpContent(forward, "en", q), first, q);
    assert.deepEqual(searchHelpContent(reverse, "en", q), first, q);
  }
  const page = searchHelpContent(forward, "en", "synthetic");
  assert.throws(() => (page.items as HelpContentRevision[]).push(page.items[0]!), TypeError);
  assert.throws(() => { (page as { total: number }).total = 0; }, TypeError);
  assert.equal(page.total, 3);
});
