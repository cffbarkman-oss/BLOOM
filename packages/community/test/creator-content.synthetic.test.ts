import assert from "node:assert/strict";
import test from "node:test";
import {
  CreatorContent, InMemoryMediaStore, loadCreatorContentPolicy, parseCreatorContentPolicy,
  type CreatorContentPolicy, type ExistingTicker, type MediaInput, type MediaRecord, type MediaStore,
  type ProjectContentMetadata,
} from "../src/creator-content.js";

const owner = "synthetic-creator";
const other = "synthetic-other";
const project = "synthetic-fox-project";
const differentProject = "synthetic-owl-project";
const denied = { name: "CreatorContentError", code: "denied" };
const invalid = { name: "CreatorContentError", code: "invalid" };
const conflict = { name: "CreatorContentError", code: "conflict" };
const unavailable = { name: "CreatorContentError", code: "unavailable" };
const policy = { synthetic: true, status: "local-planning-Q04", prohibitedWords: ["fictionalblocked"] } as const;
const defaultMetadata = {
  name: "Synthetic Fox", ticker: "FOX", description: "Synthetic example", links: [], mediaIds: [],
} satisfies ProjectContentMetadata;
const draft = (expectedVersion = 0, metadata: Partial<ProjectContentMetadata> = {}) => ({
  expectedVersion, metadata: { ...defaultMetadata, ...metadata },
});
const mediaInput = { sha256: "a".repeat(64), mimeType: "image/png", sizeBytes: 123 } satisfies MediaInput;

function setup(mediaStore?: MediaStore, contentPolicy: CreatorContentPolicy = policy) {
  let now = 123;
  let catalog: readonly ExistingTicker[] | null = [];
  const owners = new Map([[project, owner], [differentProject, other]]);
  const content = new CreatorContent({ synthetic: true, clock: () => now,
    ownerOf: id => owners.get(id) ?? null, existingTickers: () => catalog,
    policy: contentPolicy, mediaStore });
  return { content, owners, clock: (at: number) => { now = at; }, catalog: (rows: readonly ExistingTicker[] | null) => { catalog = rows; } };
}

test("creator content records scope, versions, immutable metadata snapshots and reports", () => {
  const { content, clock } = setup();
  assert.deepEqual(content.read(owner, project), { synthetic: true, projectId: project, drafts: [], media: [], launchRequests: [] });
  const input = draft();
  const saved = content.saveDraft(owner, project, "draft-1", input);
  assert.deepEqual(saved, { synthetic: true, projectId: project, version: 1, createdAt: 123,
    metadata: defaultMetadata, validation: { status: "valid", policy: "local-planning-Q04", issues: [] } });
  input.metadata.name = "Modified input";
  (saved.metadata as { name: string }).name = "Modified output";
  assert.equal(content.read(owner, project).drafts[0].metadata.name, defaultMetadata.name);
  clock(124);
  const changed = content.saveDraft(owner, project, "draft-2", draft(1, { description: "Second version" }));
  assert.equal(changed.version, 2);
  assert.equal(changed.createdAt, 124);
  assert.deepEqual(content.read(owner, project).drafts.map(v => v.version), [1, 2]);
  // Stale exact replay returns its own immutable historical fact, not the latest.
  assert.deepEqual(content.saveDraft(owner, project, "draft-1", draft()), content.read(owner, project).drafts[0]);
  assert.throws(() => content.saveDraft(owner, project, "new-key", draft()), conflict);
  assert.throws(() => content.saveDraft(owner, project, "draft-1", draft(2)), conflict);
  assert.throws(() => content.addMedia(owner, project, "draft-1", mediaInput), conflict);
  assert.throws(() => content.read(other, project), denied);
  assert.throws(() => content.read(other, "synthetic-absent"), denied);
  assert.throws(() => content.saveDraft(other, project, "draft-1", draft()), denied);
});

test("creator content denies implicit transfer of local histories even with rebinding", () => {
  const { content, owners } = setup();
  content.saveDraft(owner, project, "first", draft());
  owners.set(project, other);
  assert.throws(() => content.read(owner, project), denied);
  assert.throws(() => content.read(other, project), denied);
  assert.throws(() => content.saveDraft(other, project, "first", draft()), denied);
  assert.throws(() => content.addMedia(other, project, "media", mediaInput), denied);
  owners.set(project, owner);
  assert.equal(content.read(owner, project).drafts.length, 1);
  content.pinOwner(other, differentProject);
  owners.set(differentProject, owner);
  assert.throws(() => content.read(owner, differentProject), denied);
});

test("invalid metadata can be saved privately with a closed, historical report", () => {
  const { content } = setup();
  const m = content.saveDraft(owner, project, "invalid-fields", draft(0, {
    name: " ", ticker: "FÖX", description: "fictionalblocked " + "x".repeat(4000),
    links: [{ label: "Read", url: "ftp://example.invalid/info" }], mediaIds: ["missing-record", "missing-record"],
  }));
  const issues = m.validation.issues;
  assert.equal(m.validation.status, "invalid");
  assert.ok(issues.some(i => i.field === "name" && i.code === "length"));
  assert.ok(issues.some(i => i.field === "ticker" && i.code === "characters"));
  assert.ok(issues.some(i => i.field === "description" && i.code === "length"));
  assert.ok(issues.some(i => i.field === "description" && i.code === "prohibited-word"));
  assert.ok(issues.some(i => i.field === "links" && i.code === "url-scheme" && i.index === 0));
  assert.ok(issues.some(i => i.field === "mediaIds" && i.code === "unknown-media" && i.index === 0));
  assert.ok(issues.some(i => i.field === "mediaIds" && i.code === "duplicate-reference" && i.index === 1));
  assert.throws(() => content.submit(owner, project, "submit", { draftVersion: 1 }), invalid);
  assert.equal(content.read(owner, project).launchRequests.length, 0);
  const corrected = content.saveDraft(owner, project, "correct", draft(1));
  assert.equal(corrected.validation.status, "valid");
  assert.deepEqual(content.read(owner, project).drafts[0].validation, m.validation);
});

test("structural HTTPS references: no link safety assertion", () => {
  const { content } = setup();
  const first = content.saveDraft(owner, project, "links", draft(0, {
    links: [
      { label: "About", url: "https://example.invalid/info" },
      { label: "Duplicate", url: "https://EXAMPLE.invalid/info" },
      { label: "Not approved", url: "http://example.invalid/info" },
      { label: "No credentials", url: "https://fixture@example.invalid/info" },
      { label: "No port", url: "https://example.invalid:443/info" },
      { label: "Bad host", url: "https://exämple.invalid/info" },
      { label: "<b>Text</b>", url: "https://example.invalid/path" },
    ],
  }));
  assert.deepEqual(first.validation.issues, [
    { field: "links", code: "duplicate-reference", index: 1 },
    { field: "links", code: "url-scheme", index: 2 },
    ...[3, 4, 5].map(index => ({ field: "links", code: "url-format", index })),
    { field: "links", code: "characters", index: 6 },
  ]);
  const second = content.saveDraft(owner, project, "fixed-links", draft(1, {
    links: [{ label: "About", url: "https://example.invalid/info" }], description: "Synthetic\nexample",
  }));
  assert.deepEqual(second.validation, { status: "valid", policy: "local-planning-Q04", issues: [] });
  assert.equal(second.metadata.links[0].url, "https://example.invalid/info");
});

test("ticker comparison checks case, digit lookalikes and compatibility scripts without exposing catalog records", () => {
  const { content, catalog } = setup();
  for (const [index, ticker] of ["fox", "F0X", "ＦＯＸ", "FОХ"].entries()) {
    catalog([{ projectId: "synthetic-other-project", ticker }]);
    const row = content.saveDraft(owner, project, "test-" + index, draft(index));
    assert.deepEqual(row.validation, { status: "invalid", policy: "local-planning-Q04",
      issues: [{ field: "ticker", code: "confusable-ticker" }] });
    assert.ok(!JSON.stringify(row.validation).includes("synthetic-other-project"));
  }
  catalog([{ projectId: project, ticker: "F0X" }]);
  assert.equal(content.saveDraft(owner, project, "same-project", draft(4)).validation.status, "valid");
  catalog([]);
  const duplicate = content.saveDraft(other, differentProject, "different-project", draft(0, { ticker: "F0X" }));
  // Unpublished private drafts are not observable through ticker probing.
  assert.equal(duplicate.validation.status, "valid");
});

test("missing, malformed and unsupported catalog coverage remains unavailable", () => {
  const { content, catalog } = setup();
  catalog(null);
  const first = content.saveDraft(owner, project, "no-catalog", draft());
  assert.deepEqual(first.validation, { status: "unavailable", policy: "local-planning-Q04",
    issues: [{ field: "ticker", code: "catalog-unavailable" }] });
  assert.throws(() => content.submit(owner, project, "submit", { draftVersion: 1 }), unavailable);
  catalog([{ projectId: "synthetic-existing", ticker: "猫" }]);
  assert.equal(content.saveDraft(owner, project, "unsupported", draft(1)).validation.status, "unavailable");
  catalog([{ projectId: "synthetic-existing", ticker: "" }]);
  assert.equal(content.saveDraft(owner, project, "empty-ticker", draft(2)).validation.status, "unavailable");
  catalog([]);
  assert.throws(() => content.submit(owner, project, "submit", { draftVersion: 3 }), unavailable);
  assert.equal(content.saveDraft(owner, project, "available", draft(3)).validation.status, "valid");
  assert.equal(content.submit(owner, project, "submit", { draftVersion: 4 }).status, "frontier-pending (F6/F8/F9)");
});

test("prohibited metadata uses immutable synthetic-configured normalized whole words", () => {
  assert.deepEqual(loadCreatorContentPolicy(), { synthetic: true, status: "local-planning-Q04", prohibitedWords: ["syntheticblockedword"] });
  assert.throws(() => parseCreatorContentPolicy({ ...policy, prohibitedWords: ["BAD"] }), invalid);
  assert.throws(() => parseCreatorContentPolicy({ ...policy, prohibitedWords: ["bad", "bad"] }), invalid);
  assert.throws(() => parseCreatorContentPolicy({ ...policy, synthetic: false }), invalid);
  const mutable = { ...policy, prohibitedWords: ["fictionalblocked"] };
  const { content } = setup(undefined, mutable);
  mutable.prohibitedWords.length = 0;
  const row = content.saveDraft(owner, project, "words", draft(0, {
    name: "ＦＩＣＴＩＯＮＡＬＢＬＯＣＫＥＤ", description: "fictionalblockedness",
    links: [{ label: "FICTIONALBLOCKED", url: "https://example.invalid/info" }],
  }));
  assert.deepEqual(row.validation.issues, [
    { field: "name", code: "prohibited-word" },
    { field: "links", code: "prohibited-word", index: 0 },
  ]);
});

test("media records: descriptor only, pinned project scope", () => {
  const store = new InMemoryMediaStore();
  const { content } = setup(store);
  const stored = content.addMedia(owner, project, "first-media", mediaInput);
  assert.deepEqual(stored, { synthetic: true, id: stored.id, ...mediaInput });
  assert.deepEqual(content.addMedia(owner, project, "first-media", mediaInput), stored);
  assert.deepEqual(content.addMedia(owner, project, "other-key", mediaInput), stored);
  assert.throws(() => content.addMedia(owner, project, "different-metadata", { ...mediaInput, sizeBytes: 124 }), conflict);
  (stored as { sizeBytes: number }).sizeBytes = 999;
  const listed = content.read(owner, project).media[0];
  assert.equal(listed.sizeBytes, mediaInput.sizeBytes);
  const copy = store.list(owner, project)[0];
  (copy as { sizeBytes: number }).sizeBytes = 999;
  assert.equal(store.list(owner, project)[0].sizeBytes, mediaInput.sizeBytes);
  assert.deepEqual(store.list(other, project), []);
  assert.deepEqual(content.read(other, differentProject).media, []);
  const scoped = content.saveDraft(owner, project, "with-media", draft(0, { mediaIds: [listed.id] }));
  assert.equal(scoped.validation.status, "valid");
  const wrongScope = content.saveDraft(other, differentProject, "bad-media", draft(0, { ticker: "OWL", mediaIds: [listed.id] }));
  assert.deepEqual(wrongScope.validation.issues, [{ field: "mediaIds", code: "unknown-media", index: 0 }]);
});

test("malformed or financially-shaped inputs never append records", () => {
  const { content } = setup();
  for (const input of [
    { ...draft(), curve: "unsupported" },
    draft(0, { ...defaultMetadata, fixedSupply: "unsupported" } as ProjectContentMetadata),
    draft(-0), draft(0.5), draft(Number.MAX_SAFE_INTEGER + 1),
    draft(0, { mediaIds: new Array<string>(1) }),
    draft(0, { links: [{ label: "Info", url: "https://example.invalid", extra: true } as { label: string; url: string }] }),
    draft(0, { description: "x".repeat(8193) }),
  ]) assert.throws(() => content.saveDraft(owner, project, "bad", input), invalid);
  for (const input of [
    { ...mediaInput, sha256: "a" }, { ...mediaInput, sizeBytes: 0 }, { ...mediaInput, sizeBytes: 10 * 1024 * 1024 + 1 },
    { ...mediaInput, sizeBytes: 1.2 }, { ...mediaInput, mimeType: "image/svg+xml" }, { ...mediaInput, bytes: "not a metadata field" },
    { ...mediaInput, url: "https://example.invalid" },
  ]) assert.throws(() => content.addMedia(owner, project, "bad", input), invalid);
  assert.throws(() => content.submit(owner, project, "bad", { draftVersion: 1, allocation: "not accepted" }), invalid);
  assert.throws(() => content.saveDraft(owner, project, "space key", draft()), invalid);
  assert.deepEqual(content.read(owner, project), { synthetic: true, projectId: project, drafts: [], media: [], launchRequests: [] });
});

test("submit: immutable pending record for the current validated draft", () => {
  const { content, catalog, clock } = setup();
  content.saveDraft(owner, project, "draft", draft());
  catalog([{ projectId: "synthetic-later-project", ticker: "F0X" }]);
  assert.throws(() => content.submit(owner, project, "submit", { draftVersion: 1 }), invalid);
  catalog([]);
  clock(125);
  const pending = content.submit(owner, project, "submit", { draftVersion: 1 });
  assert.deepEqual(pending, { synthetic: true, id: pending.id, projectId: project, createdAt: 125,
    draftVersion: 1, status: "frontier-pending (F6/F8/F9)" });
  assert.deepEqual(content.submit(owner, project, "submit", { draftVersion: 1 }), pending);
  assert.throws(() => content.submit(owner, project, "new-submit", { draftVersion: 1 }), conflict);
  content.saveDraft(owner, project, "draft-2", draft(1));
  assert.throws(() => content.submit(owner, project, "stale", { draftVersion: 1 }), conflict);
  assert.deepEqual(content.submit(owner, project, "submit", { draftVersion: 1 }), pending);
  assert.throws(() => content.submit(owner, project, "submit", { draftVersion: 2 }), conflict);
  assert.equal(content.read(owner, project).launchRequests.length, 1);
  assert.throws(() => content.submit(other, project, "submit", { draftVersion: 1 }), denied);
});

test("owner binding and clock are checked before appending local records", () => {
  let ownerBinding = owner;
  const service = new CreatorContent({ synthetic: true, ownerOf: () => ownerBinding, clock: () => 10, policy,
    existingTickers: () => { ownerBinding = other; return []; } });
  assert.throws(() => service.saveDraft(owner, project, "create", draft()), denied);
  assert.deepEqual(service.read(other, project).drafts, []);
  const { content, clock } = setup();
  content.saveDraft(owner, project, "draft", draft());
  clock(122);
  assert.throws(() => content.saveDraft(owner, project, "stale-time", draft(1)), unavailable);
  assert.throws(() => content.submit(owner, project, "stale-time", { draftVersion: 1 }), unavailable);
  assert.equal(content.read(owner, project).drafts.length, 1);
});

test("unknown media store writes quarantine the scoped local workspace", () => {
  const store = new InMemoryMediaStore();
  const uncertain: MediaStore = {
    list: (principal, projectId) => store.list(principal, projectId),
    put(principal, projectId, record) {
      store.put(principal, projectId, record);
      throw new Error("synthetic write acknowledgement lost");
    },
  };
  const { content } = setup(uncertain);
  assert.throws(() => content.addMedia(owner, project, "store-write", mediaInput), unavailable);
  assert.throws(() => content.addMedia(owner, project, "another-key", mediaInput), unavailable);
  assert.throws(() => content.read(owner, project), unavailable);
  assert.deepEqual(content.read(other, differentProject).media, []);
});

test("inconsistent and preexisting media adapter records are unavailable, not adopted", () => {
  const store = new InMemoryMediaStore();
  const preexisting: MediaRecord = { synthetic: true, id: "synthetic-preexisting", ...mediaInput };
  store.put(owner, project, preexisting);
  const { content } = setup(store);
  assert.throws(() => content.read(owner, project), unavailable);
  assert.throws(() => content.saveDraft(owner, project, "create", draft()), unavailable);
  const missing: MediaStore = { list: () => [], put: () => {} };
  const inconsistent = setup(missing).content;
  assert.throws(() => inconsistent.addMedia(owner, project, "lost-media", mediaInput), unavailable);
  assert.throws(() => inconsistent.read(owner, project), unavailable);
});

test("bounded local histories reject additions rather than truncate the record", () => {
  const { content } = setup();
  for (let i = 0; i < 32; i++) {
    content.saveDraft(owner, project, "draft-" + i, draft(i));
    content.addMedia(owner, project, "media-" + i, { ...mediaInput, sha256: i.toString(16).padStart(64, "0") });
  }
  assert.throws(() => content.saveDraft(owner, project, "at-cap", draft(32)), unavailable);
  assert.throws(() => content.addMedia(owner, project, "at-cap", { ...mediaInput, sha256: "f".repeat(64) }), unavailable);
  assert.equal(content.read(owner, project).drafts.length, 32);
  assert.equal(content.read(owner, project).media.length, 32);
});
test.todo("TODO(frontier: F6) Launch request requires independent qualified creation/transaction planning before any effect");
test.todo("TODO(frontier: F8) Launch request never supplies migration or graduation authority");
test.todo("TODO(frontier: F9) Launch request cannot create signing consent or dispatch authorization");
