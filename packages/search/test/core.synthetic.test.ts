import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  confusableSkeleton, foldText, MAX_QUERY_LENGTH, RANKING_CONFIG, RANKING_VERSION, SEARCH_KINDS, SearchIndex, tokenize,
  type SearchAudience, type SearchDocument,
} from "../src/index.js";

function document(id: string, fields: Partial<SearchDocument> = {}): SearchDocument {
  return {
    synthetic: true, kind: "project", id, title: "Synthetic Sample", ticker: null, text: "",
    address: null, ownerId: null, visibility: "public", state: "visible", observedAt: null,
    barkLaunched: null, verifiedProject: null, ...fields,
  };
}
const audience: SearchAudience = { viewerId: "viewer", canView: () => true };
const anonymous: SearchAudience = { viewerId: null, canView: () => true };
const ids = (result: ReturnType<SearchIndex["search"]>) => result.items.map(row => row.id);

test("Unicode words and case folding", () => {
  assert.deepEqual(tokenize("Ｆｕｌｌ—Ｗｉｄｔｈ １２"), ["full", "width", "12"]);
  assert.equal(foldText("Straße"), foldText("STRASSE"));
  assert.equal(foldText("Σίγμας"), foldText("σίγμασ"));
  assert.equal(foldText("Café"), foldText("Cafe\u0301"));
  assert.equal(foldText("Ꭰ"), foldText("ꭰ"));
  assert.notEqual(foldText("ı"), foldText("I"));
  assert.equal(foldText("ﬃ"), "ffi");
  assert.deepEqual(tokenize("🌱 東京—Δelta!"), ["東京", "δelta"]);
  assert.throws(() => tokenize("\ud800"), RangeError);
});

test("Conservative name skeleton", () => {
  assert.equal(confusableSkeleton("ＣＡＴ"), confusableSkeleton("СΑТ"));
  assert.equal(confusableSkeleton("CAFÉ"), confusableSkeleton("САFЕ\u0301"));
  assert.equal(confusableSkeleton("Alpha"), confusableSkeleton("Al\u200Dpha"));
  assert.notEqual(confusableSkeleton("Cafe"), confusableSkeleton("Café"));
  assert.notEqual(confusableSkeleton("Cedar"), confusableSkeleton("Amber"));
});

test("All five kinds support multiword prefix", () => {
  const index = new SearchIndex();
  for (const kind of SEARCH_KINDS) {
    index.upsert(document("item", { kind, title: "Synthetic Orchard", text: "Spring notes" }));
  }
  index.upsert(document("partial", { title: "Synthetic alone" }));
  const result = index.search("synt orch", audience);
  assert.equal(result.total, 5);
  assert.deepEqual(new Set(result.items.map(row => row.kind)), new Set(SEARCH_KINDS));
  assert.equal(index.search("spr notes", audience).total, 5);
  assert.equal(index.search("orch mer", audience).total, 0);
  assert.equal(index.search("orchard", audience).items[0]!.components.textMatch, 2);
  assert.equal(index.search("synthetic orchard", audience).items[0]!.components.textMatch, 3);
  assert.equal(result.items[0]!.components.textMatch, 1);
  assert.equal(result.rankingVersion, RANKING_VERSION);
  assert.deepEqual(result.suggestions, ["Synthetic Orchard"]);
  assert.equal(new Set(ids(result)).size, 5);
});

test("Replacement and removal refresh postings", () => {
  const index = new SearchIndex();
  index.upsert(document("same", { title: "Cedar", ticker: "CDR", text: "old details", address: "MintOld" }));
  index.upsert(document("same", { kind: "token", title: "Cedar" }));
  assert.equal(index.search("ced", audience).total, 2);
  index.upsert(document("same", { title: "Birch", ticker: "BRC", text: "new facts", address: "MintNew" }));
  assert.deepEqual(ids(index.search("ced", audience)), ["token:same"]);
  for (const query of ["CDR", "old", "MintOld"]) assert.equal(index.search(query, audience).total, 0);
  for (const query of ["BRC", "new", "MintNew"]) assert.deepEqual(ids(index.search(query, audience)), ["project:same"]);
  index.remove("project", "same");
  index.remove("project", "same");
  assert.equal(index.search("MintNew", audience).total, 0);
  assert.equal(index.search("Bir", audience).total, 0);
  assert.equal(index.search("ced", audience).total, 1);
});

test("Exact address is case-sensitive", () => {
  const index = new SearchIndex();
  index.upsert(document("address", { kind: "token", address: "MintSyntheticA", title: "MintSyntheticA", text: "MintSyntheticA" }));
  const exact = index.search("MintSyntheticA", audience);
  assert.equal(exact.total, 1);
  assert.equal(exact.items[0]!.components.exactAddress, true);
  assert.equal(exact.items[0]!.components.textMatch, 0);
  for (const query of ["mintsynthetica", "MintSynth", "ＭintSyntheticA", " MintSyntheticA "]) {
    assert.equal(index.search(query, audience).total, 0);
  }
});

for (const [rule, fields] of [
  ["hidden", { state: "hidden" }],
  ["removed", { state: "removed" }],
  ["private", { visibility: "private" }],
  ["unknown state", { state: "unknown" }],
  ["unknown visibility", { visibility: "unknown" }],
] as const) {
  test(rule + " is absent from discovery", () => {
    const index = new SearchIndex();
    index.upsert(document("visible", { title: "Public Cedar" }));
    const secret = document("excluded", {
      title: "Hidden Cedar", ticker: "HIDDEN", text: "unlisted details", address: "MintExcluded",
      ownerId: "viewer", verifiedProject: true,
    });
    index.upsert(secret);
    assert.equal(index.search("cedar", audience).total, 2);
    index.upsert({ ...secret, ...fields });
    const used: string[] = [];
    const current: SearchAudience = { viewerId: "viewer", canView: doc => { used.push(doc.id); return true; } };
    assert.deepEqual(index.search("cedar", current), {
      synthetic: true, rankingVersion: RANKING_VERSION,
      items: index.search("cedar", audience).items, total: 1, suggestions: ["Public Cedar"],
    });
    assert.deepEqual(used, ["visible"]);
    for (const q of ["HIDDEN", "unlisted", "MintExcluded"]) {
      const result = index.search(q, current);
      assert.equal(result.total, 0);
      assert.deepEqual(result.items, []);
      assert.deepEqual(result.suggestions, []);
    }
  });
}

test("Current block prevents every observable match", () => {
  const index = new SearchIndex();
  index.upsert(document("a", { title: "Cedar North", ownerId: "author" }));
  index.upsert(document("b", { title: "Cedar South", ticker: "BLOCKED", ownerId: "blocked", address: "MintBlocked" }));
  let blocked = false;
  const current: SearchAudience = {
    viewerId: "viewer", canView: doc => !blocked || doc.ownerId !== "blocked",
  };
  assert.equal(index.search("cedar", current).total, 2);
  blocked = true;
  const filtered = index.search("cedar", current);
  assert.deepEqual(ids(filtered), ["project:a"]);
  assert.equal(filtered.total, 1);
  assert.deepEqual(filtered.suggestions, ["Cedar North"]);
  assert.equal(index.search("MintBlocked", current).total, 0);
  assert.deepEqual(index.search("BLOCKED", current).suggestions, []);
  blocked = false;
  assert.equal(index.search("cedar", current).total, 2);
});

test("Restricted audiences need current host grants", () => {
  const index = new SearchIndex();
  index.upsert(document("public", { visibility: "public" }));
  index.upsert(document("followers", { visibility: "followers" }));
  index.upsert(document("friends", { visibility: "friends" }));
  assert.deepEqual(ids(index.search("sample", anonymous)), ["project:public"]);
  assert.equal(index.search("sample", audience).total, 3);
  assert.deepEqual(ids(index.search("sample", {
    viewerId: "viewer", canView: doc => doc.visibility !== "friends",
  })), ["project:followers", "project:public"]);
  assert.equal(index.search("sample", { viewerId: "viewer", canView: () => { throw Error("unavailable"); } }).total, 0);
  assert.equal(index.search("sample", { viewerId: "viewer", canView: () => undefined } as unknown as SearchAudience).total, 0);
  assert.equal(index.search("sample", {} as SearchAudience).total, 0);
  assert.equal(index.search("sample", null as unknown as SearchAudience).total, 0);
});

test("Stable component order and unknown facts", () => {
  assert.equal(RANKING_VERSION, "search-rank-v1");
  assert.deepEqual(RANKING_CONFIG.order, ["verifiedMatch", "exactAddress", "textMatch", "recency", "barkLaunched", "id"]);
  assert.equal(RANKING_CONFIG.unknownLast, true);
  const documents = [
    document("text", { title: "Another", text: "cedar", observedAt: 9999, barkLaunched: true }),
    document("address", { title: "Another", address: "cedar" }),
    document("unknown", { title: "Cedar", observedAt: null, barkLaunched: null }),
    document("old", { title: "Cedar", observedAt: 1, barkLaunched: true }),
    document("fresh-no", { title: "Cedar", observedAt: 2, barkLaunched: false }),
    document("fresh-unknown", { title: "Cedar", observedAt: 2, barkLaunched: null }),
    document("fresh-yes-b", { title: "Cedar", observedAt: 2, barkLaunched: true }),
    document("fresh-yes-a", { title: "Cedar", observedAt: 2, barkLaunched: true }),
  ];
  const forward = new SearchIndex(), reverse = new SearchIndex();
  for (const doc of documents) forward.upsert(doc);
  for (const doc of [...documents].reverse()) reverse.upsert(doc);
  const result = forward.search("cedar", audience);
  assert.deepEqual(result, reverse.search("cedar", audience));
  assert.deepEqual(result.items.map(item => item.subjectId),
    ["address", "fresh-yes-a", "fresh-yes-b", "fresh-no", "fresh-unknown", "old", "unknown", "text"]);
  const byId = new Map(result.items.map(item => [item.subjectId, item.components]));
  assert.deepEqual(byId.get("address"), {
    verifiedMatch: false, exactAddress: true, textMatch: 0, recency: null, barkLaunched: null,
  });
  assert.deepEqual(byId.get("unknown"), {
    verifiedMatch: false, exactAddress: false, textMatch: 3, recency: null, barkLaunched: null,
  });
  assert.equal(byId.get("fresh-no")?.barkLaunched, false);
});

test("Verified first with neutral name labels", () => {
  const index = new SearchIndex();
  const verified = document("verified", {
    title: "Cat Grove", ticker: "CAT", verifiedProject: true, observedAt: 1, address: "MintCat",
  });
  index.upsert(verified);
  index.upsert(document("same", { title: "Another Grove", ticker: "СΑТ", observedAt: 1000, barkLaunched: true }));
  index.upsert(document("same-name", { title: "СΑТ Grove", ticker: "OTHER", observedAt: 1000 }));
  index.upsert(document("linked", {
    kind: "token", title: "Cat Grove", ticker: "CAT", address: "MintCat", associatedProjectId: "verified",
  }));
  index.upsert(document("unrelated", {
    kind: "token", title: "Cat Grove", ticker: "CAT", address: "MintCat", associatedProjectId: "other-project",
  }));
  index.upsert(document("snippet", { kind: "post", title: "Cat Grove" }));
  index.upsert(document("text", { kind: "post", title: "Tree notes", text: "cat grove" }));
  for (const query of ["cat", "СΑТ", "Cat Grove"]) {
    const result = index.search(query, audience);
    assert.equal(result.items[0]!.subjectId, "verified");
    assert.equal(result.items[0]!.components.verifiedMatch, true);
    assert.equal(result.items[0]!.label, null);
    const same = result.items.find(row => row.subjectId === (query === "Cat Grove" ? "same-name" : "same"))!;
    assert.equal(same.label, "similar name");
    const text = result.items.find(row => row.subjectId === "text");
    const snippet = result.items.find(row => row.subjectId === "snippet");
    if (query === "СΑТ") {
      assert.equal(text, undefined);
      assert.equal(snippet, undefined);
    } else {
      assert.equal(text?.label, null);
      assert.equal(snippet?.label, null);
    }
    assert.equal(result.items.find(row => row.subjectId === "linked")?.label, null);
    assert.equal(result.items.find(row => row.subjectId === "unrelated")?.label, "similar name");
    assert.equal(Object.hasOwn(result.items.find(row => row.subjectId === "linked")!, "associatedProjectId"), false);
  }
  // No visibility-dependent identity signal may escape through a label.
  const denyVerified: SearchAudience = { viewerId: "viewer", canView: doc => doc.id !== "verified" };
  assert.ok(index.search("cat", denyVerified).items.every(row => row.label === null && !row.components.verifiedMatch));
  index.upsert({ ...verified, state: "hidden" });
  assert.ok(index.search("cat", audience).items.every(row => row.label === null && !row.components.verifiedMatch));
});

test("Non-project verification cannot promote", () => {
  const index = new SearchIndex();
  index.upsert(document("profile", { kind: "profile", title: "Atlas", verifiedProject: true }));
  index.upsert(document("project", { kind: "project", title: "Atlas", verifiedProject: null }));
  assert.ok(index.search("Atlas", audience).items.every(row => !row.components.verifiedMatch && row.label === null));
});

test("Immutable source snapshots and withdrawn invalid update", () => {
  const index = new SearchIndex();
  const input = document("same", { title: "Old Cedar" });
  index.upsert(input);
  Object.assign(input, { title: "New Cedar", ownerId: "changed" });
  const result = index.search("cedar", audience);
  assert.equal(result.items[0]!.title, "Old Cedar");
  assert.equal(Object.hasOwn(result.items[0]!, "ownerId"), false);
  Object.assign(result.items[0]!, { title: "Mutated" });
  assert.equal(index.search("cedar", audience).items[0]!.title, "Old Cedar");
  assert.throws(() => index.upsert({ ...input, state: "unknown", observedAt: NaN }), RangeError);
  assert.equal(index.search("cedar", audience).total, 0);
});

test("Query validity is independent of corpus", () => {
  const index = new SearchIndex();
  for (const query of ["", " ", "!!!", "\u200D", "\ud800", "x".repeat(MAX_QUERY_LENGTH + 1)]) {
    assert.throws(() => index.search(query, audience), RangeError);
  }
  assert.throws(() => index.upsert(document("invalid", { address: "!!!" })), RangeError);
  index.upsert(document("allowed", { address: "MintAllowed" }));
  index.upsert(document("blocked", { address: "MintDenied" }));
  assert.throws(() => index.search("!!!", { viewerId: "viewer", canView: () => false }), RangeError);
  assert.deepEqual(index.search("MintDenied", { viewerId: "viewer", canView: () => false }), index.search("MintAbsent", audience));
});

test("Unicode query fuzz is deterministic", () => {
  const index = new SearchIndex();
  index.upsert(document("unicode", { title: "Straße Δelta Café 東京" }));
  index.upsert(document("private", { title: "Straße Private", visibility: "private" }));
  fc.assert(fc.property(fc.string({ unit: "grapheme", maxLength: 45 }), input => {
    let actual: ReturnType<SearchIndex["search"]>;
    try { actual = index.search(input, audience); }
    catch (cause) {
      assert.ok(cause instanceof RangeError);
      assert.throws(() => index.search(input, audience), RangeError);
      return;
    }
    assert.deepEqual(actual, index.search(input, audience));
    assert.equal(actual.total, actual.items.length);
    assert.ok(actual.items.every(row => row.subjectId === "unicode"));
    assert.ok(actual.suggestions.every(s => s === "Straße Δelta Café 東京"));
  }), { seed: 64, numRuns: 250 });
});

test("Visibility fuzz cannot affect public outputs", () => {
  fc.assert(fc.property(
    fc.array(fc.record({
      visible: fc.boolean(), public: fc.boolean(), blocked: fc.boolean(), recency: fc.nat({ max: 10000 }),
      launched: fc.option(fc.boolean(), { nil: null }), verified: fc.option(fc.boolean(), { nil: null }),
      title: fc.constantFrom("Synthetic Grove", "Synthetic Meadow", "Synthetіc Grove"),
    }), { maxLength: 40 }),
    fc.constantFrom("synt", "synthetic grove", "meadow"),
    (rows, query) => {
      const all = new SearchIndex(), onlyVisible = new SearchIndex();
      const docs = rows.map((row, i) => document("row-" + i, {
        title: row.title, state: row.visible ? "visible" : "hidden", visibility: row.public ? "public" : "private",
        ownerId: row.blocked ? "blocked" : "allowed", observedAt: row.recency, barkLaunched: row.launched,
        verifiedProject: row.verified,
      }));
      for (const doc of docs) all.upsert(doc);
      for (const doc of [...docs].reverse()) {
        if (doc.state === "visible" && doc.visibility === "public" && doc.ownerId !== "blocked") onlyVisible.upsert(doc);
      }
      assert.deepEqual(all.search(query, { viewerId: "viewer", canView: doc => doc.ownerId !== "blocked" }),
        onlyVisible.search(query, audience));
    },
  ), { seed: 640, numRuns: 120 });
});

test("Unapproved rank signals have no effect", () => {
  const index = new SearchIndex();
  index.upsert({ ...document("b", { title: "Grove" }), ...{ popularity: 999, safety: "claimed" } });
  index.upsert({ ...document("a", { title: "Grove" }), ...{ popularity: 0, safety: "unknown" } });
  const result = index.search("grove", audience);
  assert.deepEqual(ids(result), ["project:a", "project:b"]);
  assert.deepEqual(result.items[0]!.components, result.items[1]!.components);
  for (const row of result.items) {
    assert.deepEqual(Object.keys(row.components).sort(), ["barkLaunched", "exactAddress", "recency", "textMatch", "verifiedMatch"]);
  }
});

test.todo("Q04 and Q05 production identity and discovery policy (F14)");
test.todo("Q09 production popularity and safety signals (F15)");

test("non-test search blocks promotional and eligibility-restricted indexing and stale ranking/count/suggestions", () => {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const index = new SearchIndex();
    const unrestricted = document("external", { title: "Synthetic External", barkLaunched: false });
    const restricted = [
      document("bark", { title: "Synthetic Bark", ticker: "BARK", barkLaunched: true }),
      document("unknown", { title: "Synthetic Unknown", barkLaunched: null }),
      document("token", { kind: "token", title: "Synthetic Token", barkLaunched: true }),
      document("post", { kind: "post", title: "Synthetic Post" }),
      document("room", { kind: "room", title: "Synthetic Room" }),
      document("profile", { kind: "profile", title: "Synthetic Profile" }),
      document("gated", { title: "Synthetic Gated", barkLaunched: false, visibility: "followers" }),
    ];
    index.upsert(unrestricted);
    for (const item of restricted) index.upsert(item);
    assert.equal(index.search("synthetic", audience).total, 1 + restricted.length);
    const unrestrictedHit = index.search("External", audience);
    for (const profile of ["devnet", "localnet", "production", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.deepEqual(index.search("synthetic", audience), unrestrictedHit, "stale rows cannot influence count, rank or suggestions");
      for (const item of restricted) {
        assert.throws(() => index.upsert(item), { code: "compliance-pending", question: "Q05" });
        assert.throws(() => index.upsert({ ...item, id: item.id + "-new" }), { code: "compliance-pending" });
      }
      index.upsert(unrestricted);
      assert.deepEqual(index.search("External", audience), unrestrictedHit);
    }
    process.env.BARK_FRONTIER_PROFILE = "test";
    assert.equal(index.search("synthetic", audience).total, 1, "denied replacement withdrew old terms");
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});
