// synthetic: true
// Unit tests for the provenance marker gate. Every path, line and Git answer here is invented.
// No test starts Git: each reader is a stub that records its calls and refuses unexpected ones.
// Marker names are joined from parts, because the gate scans this file too.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BLOOM_PIN, RETAINED_FILES, bloomOwnedTree, pinnedMarkerLines, retainedKey, retainedSource,
  scanSource, scopeFindings, unpinnedFindings, validateSourceApprovals,
} from "./forbidden-source-check.mjs";

const RAYDIUM = "raydium-" + "sdk-v2";
const HYPERLIQUID = "hyperliquid-" + "source";
const METEORA_NAMES = ["damm-v2", "dynamic-bonding-curve", "dynamic-amm", "mercurial-dynamic-amm", "dynamic-vault", "dlmm"];
const meteora = (name, separator = "/") => "meteoraag" + separator + name;
const DLMM = meteora("dlmm");
const FILE = "docs/notes.synthetic.md";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const blobId = (bytes, algorithm = "sha1") => createHash(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
const finding = (kind, line, text) => ({ kind, line, digest: sha256(text) });
const approval = (path, kind, text) => ({ path, kind, digest: sha256(text), reason: "Synthetic citation only." });
const approve = (...entries) => validateSourceApprovals(entries);

// --- validateSourceApprovals ---

const VALID = Object.freeze({ path: FILE, kind: "raydium-sdk", digest: sha256("a synthetic line"), reason: "Synthetic citation only." });
const refused = (message) => ({ name: "Error", message });
const INVALID_LIST = refused("Invalid forbidden-source allowlist");
const INVALID_ENTRY = refused("Invalid forbidden-source allowlist entry");
const DUPLICATE_ENTRY = refused("Duplicate forbidden-source allowlist entry");

test("an allowlist that is not an array is refused", () => {
  for (const list of [undefined, null, {}, { length: 0 }, VALID, "[]", 0, true, new Set([VALID])]) {
    assert.throws(() => validateSourceApprovals(list), INVALID_LIST);
  }
});

test("a malformed allowlist entry is refused, whatever field is wrong", () => {
  const without = (field) => Object.fromEntries(Object.entries(VALID).filter(([name]) => name !== field));
  const hex = VALID.digest;
  const malformed = {
    "not an object": [undefined, null, 1, true, "entry", [], [VALID], Object.assign(() => VALID, VALID)],
    "wrong fields": [
      {}, ...Object.keys(VALID).map(without), { ...VALID, line: 3 }, { ...without("reason"), Reason: VALID.reason },
      JSON.parse('{"__proto__":1,' + JSON.stringify(VALID).slice(1)), Object.create(VALID),
    ],
    path: ["", "/", "/etc/notes.md", "docs\\notes.md", "docs//notes.md", "docs/", ".", "..", "./notes.md", "docs/./notes.md",
      "../notes.md", "docs/../notes.md", "docs/..", undefined, null, 7, [FILE]].map((path) => ({ ...VALID, path })),
    kind: ["", "raydium", "Raydium-SDK", "raydium-sdk ", "constructor", undefined, null, 0, ["raydium-sdk"]]
      .map((kind) => ({ ...VALID, kind })),
    reason: ["", "eleven char", " ".repeat(40), "  eleven char  ", undefined, null, 123456789012, Array(12).fill("x")]
      .map((reason) => ({ ...VALID, reason })),
    digest: ["", hex.slice(1), hex + "0", hex.toUpperCase(), "g" + hex.slice(1), hex + "\n", " " + hex.slice(1), undefined, null, 0, [hex]]
      .map((digest) => ({ ...VALID, digest })),
  };
  for (const [field, entries] of Object.entries(malformed)) {
    for (const [i, entry] of entries.entries()) {
      assert.throws(() => validateSourceApprovals([entry]), INVALID_ENTRY, `${field} case ${i}`);
      // One bad entry refuses the whole list, wherever it stands.
      assert.throws(() => validateSourceApprovals([{ ...VALID, path: "docs/other.md" }, entry]), INVALID_ENTRY, `${field} case ${i}, second`);
    }
  }
  assert.throws(() => validateSourceApprovals(new Array(1)), INVALID_ENTRY, "a hole is not an entry");
});

test("well-formed allowlist entries are accepted without changing them", () => {
  assert.deepEqual(validateSourceApprovals([]), new Set());
  const paths = [".github/notes.md", "a", "...", "docs/a..b/.hidden", "docs/with space/\u00e9t\u00e9.md"];
  const kinds = ["meteora-program", "raydium-sdk", "hyperliquid"];
  const entries = [
    ...paths.map((path) => ({ ...VALID, path })),
    ...kinds.map((kind) => ({ ...VALID, path: "docs/kinds.md", kind })),
    // Twelve characters is the shortest reason. Field order does not matter.
    { reason: "twelve chars", digest: VALID.digest, kind: VALID.kind, path: "docs/short.md" },
    { ...VALID, path: "docs/padded.md", reason: "  twelve chars  " },
  ].map(Object.freeze);
  const approvals = validateSourceApprovals(Object.freeze(entries));
  assert.ok(approvals instanceof Set);
  assert.equal(approvals.size, entries.length);
});

test("the same path, kind and digest twice is a duplicate, even with another reason", () => {
  const duplicate = { ...VALID, reason: "A second synthetic reason." };
  assert.throws(() => validateSourceApprovals([VALID, duplicate]), DUPLICATE_ENTRY);
  assert.throws(() => validateSourceApprovals([VALID, { ...VALID, path: "docs/between.md" }, VALID]), DUPLICATE_ENTRY);
  const near = [VALID, { ...VALID, path: "docs/other.md" }, { ...VALID, kind: "hyperliquid" }, { ...VALID, digest: sha256("another line") }];
  assert.equal(validateSourceApprovals(near).size, near.length);
});

// --- scanSource ---

test("every marker name is found in lines and in paths, in any case", () => {
  const cases = [
    ...METEORA_NAMES.flatMap((name) => [[meteora(name), "meteora-program"], [meteora(name, "\\"), "meteora-program"]]),
    [RAYDIUM, "raydium-sdk"],
    [HYPERLIQUID, "hyperliquid"],
  ];
  for (const [marker, kind] of cases) {
    for (const text of [marker, marker.toUpperCase(), "see <" + marker + ">.", marker + "/src/lib.rs"]) {
      assert.deepEqual(scanSource(FILE, text), [finding(kind, 1, text)]);
      assert.deepEqual(scanSource("vendor/" + text, "clean"), [finding(kind, 0, "vendor/" + text)]);
    }
  }
});

test("neighbouring names and clean text are not markers", () => {
  const near = [
    ...METEORA_NAMES.flatMap((name) => ["-sdk", "_x", "x", "X", "3"].map((suffix) => meteora(name + suffix))),
    ...METEORA_NAMES.flatMap((name) => [name, meteora(name, "-"), meteora(name, " "), meteora(name, "//")]),
    "raydium-sdk", "raydium sdk v2", "hyperliquid", "hyperliquid source", "",
  ];
  for (const text of near) {
    assert.deepEqual(scanSource(FILE, text), []);
    assert.deepEqual(scanSource("vendor/" + text, ""), []);
  }
  // A marker split over two lines is not one marker.
  assert.deepEqual(scanSource(FILE, RAYDIUM.replace("sdk", "\nsdk")), []);
});

test("findings list the path first, then every kind on each line in order", () => {
  const all = [HYPERLIQUID, RAYDIUM, DLMM].join(" ");
  const twice = RAYDIUM + " and " + RAYDIUM;
  const path = "vendor/" + RAYDIUM + "/notes.md";
  const expected = [
    finding("raydium-sdk", 0, path),
    finding("raydium-sdk", 2, twice),
    finding("meteora-program", 4, all),
    finding("raydium-sdk", 4, all),
    finding("hyperliquid", 4, all),
    finding("raydium-sdk", 5, twice),
  ];
  const text = ["clean", twice, "", all, twice].join("\n");
  assert.deepEqual(scanSource(path, text), expected);
  // A second scan gives the same answer: no pattern keeps a position between calls.
  assert.deepEqual(scanSource(path, text), expected);
});

test("Windows line ends change neither line numbers nor digests, and a bare return ends no line", () => {
  const lines = ["first", "see " + RAYDIUM, "", DLMM];
  const expected = [finding("raydium-sdk", 2, lines[1]), finding("meteora-program", 4, DLMM)];
  assert.deepEqual(scanSource(FILE, lines.join("\n")), expected);
  assert.deepEqual(scanSource(FILE, lines.join("\r\n")), expected);
  assert.deepEqual(scanSource(FILE, "first\r" + RAYDIUM), [finding("raydium-sdk", 1, "first\r" + RAYDIUM)]);
});

test("a look-alike spelling is found, and its digest is of the line as written", () => {
  // Full-width letters, digits and punctuation normalise to plain ASCII under NFKC.
  const wide = (text) => text.replace(/[!-~]/gu, (char) => String.fromCodePoint(char.codePointAt(0) + 0xfee0));
  for (const [marker, kind] of [[DLMM, "meteora-program"], [RAYDIUM, "raydium-sdk"], [HYPERLIQUID, "hyperliquid"]]) {
    const line = "copied from " + wide(marker);
    assert.ok(!line.includes(marker) && line.normalize("NFKC") === "copied from " + marker);
    assert.deepEqual(scanSource(FILE, line), [finding(kind, 1, line)]);
    // Approving the plain spelling does not approve the look-alike.
    assert.deepEqual(scanSource(FILE, line, approve(approval(FILE, kind, "copied from " + marker))), [finding(kind, 1, line)]);
    assert.deepEqual(scanSource(FILE, line, approve(approval(FILE, kind, line))), []);
  }
});

test("an approval covers exactly its own path, kind and line text", () => {
  const line = "Excluded upstream: " + RAYDIUM + " and " + HYPERLIQUID;
  const both = [finding("raydium-sdk", 1, line), finding("hyperliquid", 1, line)];
  assert.deepEqual(scanSource(FILE, line), both, "nothing is approved by default");
  assert.deepEqual(scanSource(FILE, line, approve()), both);

  const raydium = approval(FILE, "raydium-sdk", line);
  assert.deepEqual(scanSource(FILE, line, approve(raydium)), [both[1]], "one kind of the two is approved");
  assert.deepEqual(scanSource(FILE, line, approve(raydium, approval(FILE, "hyperliquid", line))), []);
  // The approval follows the text, not the line number.
  assert.deepEqual(scanSource(FILE, "moved down\n" + line + "\n" + line, approve(raydium)).map(({ kind, line: at }) => [kind, at]),
    [["hyperliquid", 2], ["hyperliquid", 3]]);

  for (const other of [
    approval("docs/copy.synthetic.md", "raydium-sdk", line),
    approval(FILE, "meteora-program", line),
    approval(FILE, "raydium-sdk", line + " "),
    approval(FILE, "raydium-sdk", RAYDIUM),
  ]) {
    assert.deepEqual(scanSource(FILE, line, approve(other)), both);
  }
  assert.deepEqual(scanSource(FILE, line + ".", approve(raydium)), [finding("raydium-sdk", 1, line + "."), finding("hyperliquid", 1, line + ".")]);
});

test("a marker in a path cannot be approved", () => {
  const path = "vendor/" + RAYDIUM + "/index.ts";
  const approvals = approve(approval(path, "raydium-sdk", path));
  assert.deepEqual(scanSource(path, "clean", approvals), [finding("raydium-sdk", 0, path)]);
  // The same entry does approve a line that holds exactly the path text.
  assert.deepEqual(scanSource(path, path, approvals), [finding("raydium-sdk", 0, path)]);
});

// --- bloomOwnedTree ---

const COMMIT = "c0".repeat(20);
const NO_GIT = refused("Git repository read failed");
const failRead = () => { throw new Error("Git repository read failed"); };
const record = (path, { mode = "100644", type = "blob", oid = blobId(Buffer.from(path)) } = {}) => `${mode} ${type} ${oid}\t${path}\0`;
const pinOf = (...paths) => ({ commit: COMMIT, paths: paths.length, names: sha256(paths.map((path) => path + "\n").join("")) });
const CALLS = Object.freeze({
  exists: `--no-replace-objects cat-file -e ${COMMIT}^{commit}`,
  ancestor: `--no-replace-objects merge-base --is-ancestor ${COMMIT} HEAD`,
  listing: `--no-replace-objects ls-tree -r -z --full-tree ${COMMIT}`,
});

/** Git stub. An answer is a Buffer, or a function that throws. A call without an answer is refused.
 * The gate catches some read errors, so a test that expects no call must also check `calls`. */
function gitStub(answers) {
  const calls = [];
  const read = (args) => {
    const call = args.join(" ");
    calls.push(call);
    assert.ok(Object.hasOwn(answers, call), "unexpected Git call: " + call);
    const answer = answers[call];
    return typeof answer === "function" ? answer() : answer;
  };
  return { read, calls };
}
const listed = (listing) => gitStub({
  [CALLS.exists]: Buffer.alloc(0), [CALLS.ancestor]: Buffer.alloc(0),
  [CALLS.listing]: typeof listing === "string" ? Buffer.from(listing) : listing,
});

test("a listing that matches its pin gives every path with its blob id", () => {
  const paths = ["a.synthetic.md", "docs/with space\tand tab.md", "docs/\u00e9t\u00e9.md", "tools/run.sh"];
  const long = sha256("a repository with SHA-256 object ids");
  const git = listed(record(paths[0]) + record(paths[1]) + record(paths[2], { oid: long }) + record(paths[3], { mode: "100755" }));
  assert.deepEqual([...bloomOwnedTree(git.read, pinOf(...paths))], [
    [paths[0], blobId(Buffer.from(paths[0]))], [paths[1], blobId(Buffer.from(paths[1]))],
    [paths[2], long], [paths[3], blobId(Buffer.from(paths[3]))],
  ]);
  assert.deepEqual(git.calls, [CALLS.exists, CALLS.ancestor, CALLS.listing]);
});

test("nothing is BLOOM-owned when HEAD does not contain the pinned commit", () => {
  const absent = gitStub({ [CALLS.exists]: failRead });
  assert.deepEqual(bloomOwnedTree(absent.read, pinOf("a.md")), new Map());
  assert.deepEqual(absent.calls, [CALLS.exists]);
  const unrelated = gitStub({ [CALLS.exists]: Buffer.alloc(0), [CALLS.ancestor]: failRead });
  assert.deepEqual(bloomOwnedTree(unrelated.read, pinOf("a.md")), new Map());
  assert.deepEqual(unrelated.calls, [CALLS.exists, CALLS.ancestor]);
});

test("an unexpected manifest entry is refused, even when the pin would fit it", () => {
  const oid = blobId(Buffer.from("entry"));
  const entries = [
    record("link", { mode: "120000" }), record("module", { mode: "160000", type: "commit" }), record("folder", { mode: "040000", type: "tree" }),
    record("group", { mode: "100664" }), record("file", { type: "tree" }), record("short", { oid: oid.slice(1) }),
    record("long", { oid: sha256("x") + "0" }), record("upper", { oid: oid.toUpperCase() }), record(""),
    ` ${record("indented")}`, record("spaced").replace("\t", " "), "\0", "100644 blob\0",
  ];
  for (const entry of entries) {
    const path = entry.slice(entry.indexOf("\t") + 1, -1);
    assert.throws(() => bloomOwnedTree(listed(entry).read, pinOf(path)), refused("Unsupported BLOOM manifest entry"), JSON.stringify(entry));
    // A good entry before it changes nothing.
    assert.throws(() => bloomOwnedTree(listed(record("a.md") + entry).read, pinOf("a.md", path)), refused("Unsupported BLOOM manifest entry"));
  }
  // A path listed twice would collapse to one map key and match a pin of one path.
  const other = record("a.md", { oid });
  for (const twice of [record("a.md") + record("a.md"), record("a.md") + other]) {
    assert.throws(() => bloomOwnedTree(listed(twice).read, pinOf("a.md")), refused("Unsupported BLOOM manifest entry"));
  }
});

test("a tampered listing or pin is refused", () => {
  const paths = ["a.md", "b.md"];
  const mismatch = refused("BLOOM manifest does not match its pin");
  const owned = (listing, pin = pinOf(...paths)) => bloomOwnedTree(listed(listing).read, pin);
  const good = paths.map((path) => record(path)).join("");
  assert.equal(owned(good).size, 2);
  for (const listing of [
    "", record("a.md"), good + record("c.md"), record("a.md") + record("c.md"), record("b.md") + record("a.md"),
    // One path with a newline joins to the same text. Only the count tells them apart.
    record("a.md\nb.md"),
  ]) {
    assert.throws(() => owned(listing), mismatch, JSON.stringify(listing));
  }
  const pin = pinOf(...paths);
  for (const wrong of [
    { paths: 1 }, { paths: 3 }, { paths: "2" }, { paths: undefined },
    { names: pin.names.toUpperCase() }, { names: sha256("other") }, { names: undefined },
  ]) {
    assert.throws(() => owned(good, { ...pin, ...wrong }), mismatch, JSON.stringify(wrong));
  }
});

test("an unreadable listing fails the gate and never counts as an empty scope", () => {
  const pin = pinOf("a.md");
  assert.throws(() => bloomOwnedTree(listed(failRead).read, pin), NO_GIT);
  assert.throws(() => bloomOwnedTree(listed(record("a.md").slice(0, -1)).read, pin), refused("Incomplete Git record"));
  const invalidText = Buffer.concat([Buffer.from(record("a.md").slice(0, -1)), Buffer.from([0xff, 0])]);
  assert.throws(() => bloomOwnedTree(listed(invalidText).read, pin), TypeError);
});

test("the committed pin applies when none is given", () => {
  assert.ok(Object.isFrozen(BLOOM_PIN));
  const calls = [];
  const read = (args) => { calls.push(args); return args[1] === "ls-tree" ? Buffer.from(record("a.md")) : Buffer.alloc(0); };
  assert.throws(() => bloomOwnedTree(read), refused("BLOOM manifest does not match its pin"));
  assert.deepEqual(calls.map((args) => args.find((arg) => arg.startsWith(BLOOM_PIN.commit))),
    [BLOOM_PIN.commit + "^{commit}", BLOOM_PIN.commit, BLOOM_PIN.commit]);
});

// --- retainedSource, pinnedMarkerLines, unpinnedFindings and scopeFindings ---

/** A BLOOM-owned file with these bytes, reviewed at the pin with this many findings. */
function retainedFixture(path, content, findings, algorithm = "sha1") {
  const bytes = Buffer.from(content);
  const oid = blobId(bytes, algorithm);
  const git = gitStub({ ["--no-replace-objects cat-file blob " + oid]: bytes });
  return { bytes, oid, owned: new Map([[path, oid]]), retained: new Set([retainedKey(path, oid, findings)]), git };
}

test("a register key is the first 96 bits of SHA-256 over path, blob id and finding count", () => {
  const oid = blobId(Buffer.from("x"));
  assert.equal(retainedKey(FILE, oid, 2), sha256(FILE + "\0" + oid + "\0" + 2).slice(0, 24));
  assert.ok(Object.isFrozen(RETAINED_FILES) && RETAINED_FILES.length > 0);
  assert.equal(new Set(RETAINED_FILES).size, RETAINED_FILES.length);
  for (const key of RETAINED_FILES) assert.match(key, /^[0-9a-f]{24}$/);
});

test("a file is retained only as the reviewed bytes, path and finding count", () => {
  // Git's own ids for a blob that holds "hello" and a newline, in both object formats.
  const bytes = Buffer.from("hello\n");
  const ids = ["ce013625030ba8dba906f756967f9e9ca394464a", "2cf8d83d9ee29543b34a87727421fdecb7e3f3a183d337639025de576db9ebb4"];
  for (const oid of ids) {
    const owned = new Map([[FILE, oid]]);
    const retained = new Set([retainedKey(FILE, oid, 0), retainedKey(FILE, oid, 2)]);
    assert.equal(retainedSource(FILE, bytes, 2, owned, retained), true);
    assert.equal(retainedSource(FILE, bytes, 0, owned, retained), false, "a file without findings is never set aside");
    assert.equal(retainedSource(FILE, bytes, 1, owned, retained), false);
    assert.equal(retainedSource(FILE, bytes, 3, owned, retained), false);
    assert.equal(retainedSource(FILE, Buffer.from("hello"), 2, owned, retained), false);
    assert.equal(retainedSource(FILE, Buffer.from("Hello\n"), 2, owned, retained), false);
    assert.equal(retainedSource("docs/copy.md", bytes, 2, owned, retained), false, "not BLOOM-owned");
    assert.equal(retainedSource("docs/copy.md", bytes, 2, new Map([["docs/copy.md", oid]]), retained), false, "owned, but not reviewed");
    assert.equal(retainedSource(FILE, bytes, 2, owned), false, "the committed register does not list a synthetic file");
  }
  // Two owned files cannot trade registers: the key binds the blob id as well as the path.
  const other = Buffer.from("other\n");
  assert.equal(retainedSource(FILE, other, 2, new Map([[FILE, blobId(other)]]), new Set([retainedKey(FILE, ids[0], 2)])), false);
});

test("pinned marker lines are counted from the reviewed blob, without its path marker", () => {
  const path = "docs/" + RAYDIUM + ".md";
  const both = RAYDIUM + " " + DLMM;
  const file = retainedFixture(path, [RAYDIUM, "clean", both, RAYDIUM].join("\r\n"), 5);
  assert.deepEqual(pinnedMarkerLines(path, file.owned, new Set(), file.git.read, file.retained), new Map([
    ["raydium-sdk\0" + sha256(RAYDIUM), 2], ["meteora-program\0" + sha256(both), 1], ["raydium-sdk\0" + sha256(both), 1],
  ]));
  assert.equal(file.git.calls.length, 1);
});

test("a pinned blob that is not text is still read byte by byte", () => {
  const bytes = Buffer.concat([Buffer.from([0xff, 0xfe, 0x20]), Buffer.from(RAYDIUM)]);
  const file = retainedFixture(FILE, bytes, 1);
  assert.deepEqual(pinnedMarkerLines(FILE, file.owned, new Set(), file.git.read, file.retained),
    new Map([["raydium-sdk\0" + sha256(bytes.toString("latin1")), 1]]));
});

test("no pinned line counts unless the reviewed blob itself was read", () => {
  const file = retainedFixture(FILE, "see " + RAYDIUM + "\n", 1);
  const lines = ({ path = FILE, owned = file.owned, read = file.git.read, retained = file.retained } = {}) =>
    pinnedMarkerLines(path, owned, new Set(), read, retained).size;
  assert.equal(lines(), 1);
  const unread = gitStub({});
  assert.equal(lines({ path: "docs/copy.md", read: unread.read }), 0);
  assert.equal(lines({ owned: new Map(), read: unread.read }), 0);
  assert.deepEqual(unread.calls, [], "a path that is not owned reads nothing");
  assert.equal(lines({ read: failRead }), 0);
  assert.equal(lines({ read: () => Buffer.from("say " + RAYDIUM + "\n") }), 0, "other bytes under the pinned id");
  assert.equal(lines({ retained: new Set() }), 0);
  assert.equal(lines({ retained: new Set([retainedKey(FILE, file.oid, 2)]) }), 0, "reviewed with another finding count");
});

test("pinned lines cover only the first copies of a line, in every order", () => {
  const path = finding("raydium-sdk", 0, "x"), raydium = finding("raydium-sdk", 1, "x"), hyperliquid = finding("hyperliquid", 1, "x");
  const id = ({ kind, digest }) => kind + "\0" + digest;
  let orders = [[]], cases = 0;
  const wrong = [];
  for (let length = 0; length <= 5; length++) {
    for (const order of orders) {
      // Fresh objects, numbered as lines, so that the result shows which copies were kept.
      const findings = order.map((item, i) => ({ ...item, line: item.line && i + 1 }));
      for (const a of [0, 1, 2]) for (const b of [0, 1, 2]) {
        const pinned = new Map([[id(raydium), a], [id(hyperliquid), b], ["hyperliquid\0" + sha256("absent"), 1]]);
        const before = [...pinned];
        // The oracle keeps every path finding. It keeps a line once earlier copies have used up the pinned count.
        const expected = findings.filter((item, i) => item.line === 0 ||
          findings.slice(0, i).filter((earlier) => earlier.line !== 0 && id(earlier) === id(item)).length >= pinned.get(id(item)));
        const open = unpinnedFindings(findings, pinned);
        const same = open.length === expected.length && open.every((item, i) => item === expected[i]);
        if (!same || JSON.stringify([...pinned]) !== JSON.stringify(before)) wrong.push({ order: order.map(({ kind, line }) => kind + line), a, b });
        cases++;
      }
    }
    orders = orders.flatMap((order) => [path, raydium, hyperliquid].map((item) => [...order, item]));
  }
  assert.equal(cases, 364 * 9);
  assert.deepEqual(wrong.slice(0, 3), []);
  // A line with other text, and a file with nothing pinned, stay in scope.
  const other = [finding("raydium-sdk", 1, "y")];
  assert.deepEqual(unpinnedFindings(other, new Map([[id(raydium), 1]])), other);
  assert.deepEqual(unpinnedFindings(other, new Map()), other);
});

test("only the new marker lines of an edited retained file stay in scope", () => {
  const old = "see " + RAYDIUM, added = "new copy of " + RAYDIUM;
  const file = retainedFixture(FILE, ["intro", old, old, ""].join("\n"), 2);
  const scope = (text, { owned = file.owned, read = file.git.read, retained = file.retained, path = FILE } = {}) =>
    scopeFindings(path, Buffer.from(text), scanSource(path, text), owned, { readGit: read, retained });
  assert.deepEqual(scope(file.bytes.toString()), { open: [], whole: true });
  assert.deepEqual(scope("intro"), { open: [], whole: false });
  assert.deepEqual(file.git.calls, [], "unchanged bytes, or an edit without markers, need no pinned blob");
  assert.deepEqual(scope([old, "intro, moved", old].join("\n")), { open: [], whole: false });
  assert.deepEqual(scope([added, old, old, old].join("\n")),
    { open: [finding("raydium-sdk", 1, added), finding("raydium-sdk", 4, old)], whole: false });
  const all = { open: [finding("raydium-sdk", 1, old)], whole: false };
  const unread = gitStub({});
  assert.deepEqual(scope(old, { path: "docs/copy.md", read: unread.read }), all);
  assert.deepEqual(scope(old, { owned: new Map(), read: unread.read }), all);
  assert.deepEqual(unread.calls, [], "a file outside BLOOM is not looked up");
  // A blob that cannot be read, or that nobody reviewed, sets nothing aside.
  assert.deepEqual(scope(old, { read: failRead }), all);
  assert.deepEqual(scope(old, { retained: new Set() }), all);
  // The committed register does not list this file, so the default sets nothing aside.
  assert.deepEqual(scopeFindings(FILE, file.bytes, all.open, file.owned, { readGit: file.git.read }), all);
});

test("a path marker of an edited retained file stays in scope", () => {
  const path = "docs/" + HYPERLIQUID + ".md";
  const file = retainedFixture(path, HYPERLIQUID + "\n", 2);
  const options = { readGit: file.git.read, retained: file.retained };
  const scope = (text) => scopeFindings(path, Buffer.from(text), scanSource(path, text), file.owned, options);
  assert.deepEqual(scope(HYPERLIQUID + "\n"), { open: [], whole: true });
  assert.deepEqual(scope(HYPERLIQUID + "\nedited\n"), { open: [finding("hyperliquid", 0, path)], whole: false });
});

test("approved lines are left out of the pinned finding count too", () => {
  const cited = "cited " + RAYDIUM, retainedLine = "kept " + RAYDIUM;
  const approvals = approve(approval(FILE, "raydium-sdk", cited));
  // With the approval in force, the review saw one finding here.
  const file = retainedFixture(FILE, cited + "\n" + retainedLine, 1);
  const edited = [cited, retainedLine, "edited", retainedLine].join("\n");
  const findings = scanSource(FILE, edited, approvals);
  assert.deepEqual(findings.map(({ line }) => line), [2, 4]);
  const options = { readGit: file.git.read, retained: file.retained };
  assert.deepEqual(scopeFindings(FILE, Buffer.from(edited), findings, file.owned, { ...options, approvals }),
    { open: [finding("raydium-sdk", 4, retainedLine)], whole: false });
  // Without it, the pinned blob no longer has the reviewed count, and nothing is set aside.
  assert.deepEqual(scopeFindings(FILE, Buffer.from(edited), findings, file.owned, options), { open: findings, whole: false });
});

// --- command line ---

test("the command refuses other arguments, and fails when the repository cannot be read", () => {
  const script = fileURLToPath(new URL("./forbidden-source-check.mjs", import.meta.url));
  // This path holds no Git program, so the command can list no file.
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { PATH: "/nonexistent.synthetic" } });
    return { status, stdout, stderr };
  };
  const usage = { status: 2, stdout: "", stderr: "Usage: node scripts/forbidden-source-check.mjs --check\n" };
  assert.deepEqual(run(), usage);
  assert.deepEqual(run("--check", "--quiet"), usage);
  assert.deepEqual(run("--check"), { status: 1, stdout: "", stderr: "forbidden-source: could not complete repository or allowlist read\n" });
});
