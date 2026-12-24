import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkInventory, checkRetentionCoverage, fragmentEvidence, parseInventory, parseRuntimeInventory, readFragments, storageSignals,
} from "./privacy-data-map.mjs";

test("storage review detects an added collection and field", () => {
  const path = "packages/example/src/index.ts";
  const original = "class State { readonly rows = new Map<string, number>(); }";
  const changed = "class State { readonly rows = new Map<string, number>(); readonly privateData = new Map<string, string>(); }";
  const first = storageSignals(path, original);
  assert.ok(first.length > 0);
  assert.deepEqual(storageSignals(path, "class State { // spacing\n readonly rows = new Map < string, number > ( ); }"), first);
  assert.notDeepEqual(storageSignals(path, changed), first);
  assert.notDeepEqual(storageSignals(path, "class State { readonly users = new Map<string, number>(); }"), first);
  assert.ok(storageSignals(path, "export interface NewStore { read(): void }").length > 0);
  assert.ok(storageSignals(path, "const users = new Map()").length > 0);
  assert.ok(storageSignals(path, "const records = []").length > 0);
});

test("storage review sees aliased disk writes and table declarations", () => {
  assert.ok(storageSignals("module.ts", 'import { writeFileSync as save } from "node:fs"; save(path, data);').some(signal => signal.startsWith("file-operation:")));
  assert.ok(storageSignals("module.ts", 'import * as fs from "node:fs/promises"; fs.appendFile(path, data);').some(signal => signal.startsWith("file-operation:")));
  assert.deepEqual(storageSignals("01.sql", '-- CREATE TABLE skipped;\nCREATE TABLE IF NOT EXISTS users (id text);\n/* CREATE TABLE ignored; */\nCREATE UNLOGGED TABLE public.other (id text);'), ["table:public.other", "table:users"]);
});

const fingerprint = "1111111111111111-2222222222222222-3333333333333333-4444444444444444";
const newer = "5555555555555555-6666666666666666-7777777777777777-8888888888888888";
const fixturePath = "packages/example/src/state.ts";
const fixtureGroup = "| `example` | `retention.example.seconds` | review-required | synthetic store | synthetic subject | TODO(Q05) |";
const fixtureEvidence = "| `example` | `" + fixturePath + "` | `" + fingerprint + "` |";
const fixtureDocs = fixtureGroup + "\n" + fixtureEvidence;
const fixtureRuntime = 'export const PRIVACY_STORES = [{ id: "example", retentionKey: "retention.example.seconds", disposition: "review-required" }] as const;';

test("map gate detects missing, changed and stale evidence", () => {
  const docs = parseInventory(fixtureDocs);
  const runtime = parseRuntimeInventory(fixtureRuntime);
  assert.deepEqual(checkInventory(new Map([[fixturePath, fingerprint]]), docs, runtime), []);
  assert.deepEqual(checkInventory(new Map([[fixturePath, newer], ["packages/foo/src/store.ts", fingerprint]]), docs, runtime),
    ["changed storage evidence: " + fixturePath, "unregistered storage evidence: packages/foo/src/store.ts"]);
  assert.deepEqual(checkInventory(new Map(), docs, runtime), ["stale storage evidence: " + fixturePath]);
});

test("map gate requires actual registered group and retention key", () => {
  assert.throws(() => parseInventory(fixtureDocs.replace("retention.example.seconds", "retention.other.seconds")), /Invalid or duplicate/);
  assert.throws(() => parseInventory(fixtureDocs + "\n" + fixtureGroup), /Invalid or duplicate/);
  assert.throws(() => parseInventory(fixtureDocs + "\n" + fixtureEvidence), /Duplicate store evidence/);
  assert.throws(() => parseInventory(fixtureGroup + "\n" + fixtureEvidence.replace("`example`", "`other`")), /Unknown or duplicate group/);
  assert.throws(() => parseRuntimeInventory(fixtureRuntime.replace("retention.example.seconds", "retention.other.seconds")), /Invalid runtime/);
  assert.throws(() => parseRuntimeInventory('const PRIVACY_STORES = generated();'), /literal entries/);
  assert.throws(() => parseRuntimeInventory(fixtureRuntime.replace("review-required", "not-known")), /Invalid runtime/);
  const runtime = parseRuntimeInventory(fixtureRuntime.replace("review-required", "purge"));
  assert.deepEqual(checkInventory(new Map([[fixturePath, fingerprint]]), parseInventory(fixtureDocs), runtime),
    ["runtime/document store mismatch: example"]);
});

// Coverage checking deliberately uses the documented groups, independently of
// the policy config. Deciding to defer a store still requires an explicit row.
const purgeGroup = "| `removable` | `retention.removable.seconds` | purge | synthetic store | synthetic subject | TODO(Q05) |";
const historyGroup = "| `history` | `retention.history.seconds` | retain-history | synthetic journal | synthetic subject | TODO(Q05) |";
const coverageGroups = parseInventory([
  fixtureDocs, purgeGroup, historyGroup,
  fixtureEvidence.replace("`example`", "`removable, history`").replace(fixturePath, "packages/example/src/journal.ts"),
].join("\n")).groups;

function policy(store, retain = "decision-needed") {
  return {
    store, fields: ["syntheticSubject"], basis: "decision-needed: Q05",
    retain, periodSeconds: retain === "placeholder" ? 90 * 86400 : null,
  };
}
function config(policies) {
  return { synthetic: true, version: 1, policies };
}

test("retention coverage accepts explicit Q05 deferrals and a removable placeholder", () => {
  assert.deepEqual(checkRetentionCoverage(coverageGroups, config([
    policy("example"), policy("removable", "placeholder"), policy("history"),
  ])), []);
  assert.deepEqual(checkRetentionCoverage(coverageGroups, config([
    policy("example"), policy("removable"), policy("history"),
  ])), []);
});

test("retention coverage rejects missing and stale store policies", () => {
  assert.deepEqual(checkRetentionCoverage(coverageGroups, config([
    policy("removable"), policy("history"), policy("stale"),
  ])), ["unknown retention store: stale", "missing retention policy: example"]);
});

test("retention coverage rejects duplicate policies", () => {
  assert.deepEqual(checkRetentionCoverage(coverageGroups, config([
    policy("example"), policy("removable"), policy("history"), policy("history"),
  ])), ["duplicate retention policy: history"]);
});

test("retention coverage refuses purge placeholders for history or unknown treatment", () => {
  assert.deepEqual(checkRetentionCoverage(coverageGroups, config([
    policy("example", "placeholder"), policy("history", "placeholder"), policy("removable"),
  ])), ["retention placeholder forbidden: example", "retention placeholder forbidden: history"]);
});

// Per-item fragments, docs/privacy-data-map.d/<item-id>.md. A row holds a changed digest for a source
// that the base map registers. Everything else still needs the base map.
const older = "9999999999999999-aaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-cccccccccccccccc";
const fragmentDir = "docs/privacy-data-map.d/";
const itemFile = fragmentDir + "st-01.md";
const laterFile = fragmentDir + "st-03.md";
const tableHead = "| Store group(s) | Reviewed source | Storage-surface fingerprint |\n| --- | --- | --- |\n";
const evidence = (digest, { ids = "example", path = fixturePath } = {}) => "| `" + ids + "` | `" + path + "` | `" + digest + "` |";
const fragment = (...rows) => "# st-01: synthetic item\n\nOne new field, same subjects.\n\n" + tableHead + rows.join("\n") + "\n";
const baseMap = parseInventory([fixtureDocs, historyGroup, evidence(older, { ids: "example, history", path: "packages/example/src/journal.ts" })].join("\n"));
const baseRuntime = parseRuntimeInventory(fixtureRuntime.replace("}]", '}, { id: "history", retentionKey: "retention.history.seconds", disposition: "retain-history" }]'));
const journalPath = "packages/example/src/journal.ts";
const rowsOf = (markdown, file = itemFile) => fragmentEvidence(file, markdown, baseMap.groups);
/** Issues when the state source has `digest` and the journal source is unchanged. */
const issuesAt = (digest, ...rows) =>
  checkInventory(new Map([[journalPath, older], [fixturePath, digest]]), baseMap, baseRuntime, rows.flat());

test("a fragment row accepts the changed digest of a registered source", () => {
  const rows = rowsOf(fragment(evidence(newer)));
  assert.deepEqual(rows, [{ file: itemFile, path: fixturePath, ids: ["example"], digest: newer }]);
  assert.deepEqual(issuesAt(newer), ["changed storage evidence: " + fixturePath]);
  assert.deepEqual(issuesAt(newer, rows), []);
  // The same row with CRLF line ends, and a row that names several groups.
  assert.deepEqual(rowsOf(fragment(evidence(newer)).replaceAll("\n", "\r\n")), rows);
  const journal = rowsOf(fragment(evidence(newer, { ids: "example, history", path: journalPath })));
  assert.deepEqual(checkInventory(new Map([[journalPath, newer], [fixturePath, fingerprint]]), baseMap, baseRuntime, journal), []);
});

test("without fragments every verdict of the base map stays the same", () => {
  const foo = "packages/foo/src/store.ts";
  for (const [candidates, issues] of [
    [[[journalPath, older], [fixturePath, fingerprint]], []],
    [[[journalPath, older], [fixturePath, newer]], ["changed storage evidence: " + fixturePath]],
    [[[journalPath, older]], ["stale storage evidence: " + fixturePath]],
    [[[journalPath, older], [fixturePath, fingerprint], [foo, newer]], ["unregistered storage evidence: " + foo]],
  ]) {
    assert.deepEqual(checkInventory(new Map(candidates), baseMap, baseRuntime), issues);
    assert.deepEqual(checkInventory(new Map(candidates), baseMap, baseRuntime, []), issues);
  }
});

test("a fragment row with a wrong digest fails, whether or not its source changed", () => {
  const wrong = rowsOf(fragment(evidence(older)));
  const unmatched = "unmatched fragment evidence: " + fixturePath + " (" + itemFile + ")";
  assert.deepEqual(issuesAt(newer, wrong), ["changed storage evidence: " + fixturePath, unmatched]);
  assert.deepEqual(issuesAt(fingerprint, wrong), [unmatched]);
  // A row accepts its digest only for the path it names.
  const other = rowsOf(fragment(evidence(newer, { ids: "example, history", path: journalPath })));
  assert.deepEqual(issuesAt(newer, other),
    ["changed storage evidence: " + fixturePath, "unmatched fragment evidence: " + journalPath + " (" + itemFile + ")"]);
});

test("an older fragment row is valid only while a newer one matches the source", () => {
  const first = rowsOf(fragment(evidence(older)));
  const second = rowsOf(fragment(evidence(newer)), laterFile);
  assert.deepEqual(issuesAt(newer, first, second), []);
  assert.deepEqual(issuesAt(newer, second, first), []);
  // Two items that record the same digest agree, so neither fails.
  assert.deepEqual(issuesAt(newer, second, rowsOf(fragment(evidence(newer)))), []);
  const third = "dddddddddddddddd-eeeeeeeeeeeeeeee-ffffffffffffffff-0000000000000000";
  assert.deepEqual(issuesAt(third, first, second), [
    "changed storage evidence: " + fixturePath,
    "unmatched fragment evidence: " + fixturePath + " (" + itemFile + ")",
    "unmatched fragment evidence: " + fixturePath + " (" + laterFile + ")",
  ]);
});

test("a fragment cannot reclassify a source", () => {
  for (const [ids, path] of [
    ["nonstore", fixturePath], ["history", fixturePath], ["example, history", fixturePath], ["example, example", fixturePath],
    ["example", journalPath], ["history, example", journalPath],
  ]) {
    const rows = rowsOf(fragment(evidence(newer, { ids, path })));
    const candidates = new Map([[journalPath, older], [fixturePath, fingerprint]]).set(path, newer);
    assert.deepEqual(checkInventory(candidates, baseMap, baseRuntime, rows), [
      "changed storage evidence: " + path,
      "fragment groups differ from the base row: " + path + " (" + itemFile + ")",
    ], ids + " " + path);
  }
  // A row with the wrong groups does not keep an older row valid either.
  assert.deepEqual(issuesAt(newer, rowsOf(fragment(evidence(older))), rowsOf(fragment(evidence(newer, { ids: "nonstore" })), laterFile)), [
    "changed storage evidence: " + fixturePath,
    "unmatched fragment evidence: " + fixturePath + " (" + itemFile + ")",
    "fragment groups differ from the base row: " + fixturePath + " (" + laterFile + ")",
  ]);
});

test("a fragment can neither register a new source nor keep a deleted one", () => {
  const path = "packages/foo/src/store.ts";
  const rows = rowsOf(fragment(evidence(newer, { path })));
  const candidates = new Map([[journalPath, older], [fixturePath, fingerprint]]);
  assert.deepEqual(checkInventory(new Map([...candidates, [path, newer]]), baseMap, baseRuntime, rows),
    ["unregistered storage evidence: " + path, "fragment evidence without a base row: " + path + " (" + itemFile + ")"]);
  assert.deepEqual(checkInventory(candidates, baseMap, baseRuntime, rows), ["stale fragment evidence: " + path + " (" + itemFile + ")"]);
  // The source is gone, but both of its rows remain.
  assert.deepEqual(checkInventory(new Map([[journalPath, older]]), baseMap, baseRuntime, rowsOf(fragment(evidence(newer)))),
    ["stale storage evidence: " + fixturePath, "stale fragment evidence: " + fixturePath + " (" + itemFile + ")"]);
});

test("a fragment line that the gate cannot read fails closed", () => {
  const row = evidence(newer);
  const malformed = [
    ["short digest", row.replace("8888888888888888", "888888888888888")],
    ["upper-case digest", evidence(older.toUpperCase())],
    ["unquoted path", row.replace("`" + fixturePath + "`", fixturePath)],
    ["empty groups", row.replace("`example`", "``")],
    ["extra cell", row + " note |"],
    ["missing cell", "| `example` | `" + fixturePath + "` |"],
    ["leading space", " " + row],
    ["trailing space", row + " "],
    ["no outer pipes", row.slice(2, -2)],
    ["group row", historyGroup],
    ["second table head", tableHead + row],
  ];
  for (const [name, line] of malformed) {
    // Line 8 follows the title, the prose, the table head and one good row.
    assert.throws(() => rowsOf(fragment(evidence(older, { ids: "example, history", path: journalPath }), line)),
      { message: "Malformed fragment row " + itemFile + ":8" }, name);
  }
  assert.throws(() => rowsOf(row + "\n"), { message: "Malformed fragment row " + itemFile + ":1" });
  assert.throws(() => rowsOf(fragment(row).replace("| --- | --- | --- |\n", "")), { message: "Malformed fragment row " + itemFile + ":6" });
  assert.throws(() => rowsOf("a | b\n\n" + fragment(row)), { message: "Malformed fragment row " + itemFile + ":1" });
  for (const empty of ["", "# st-01\n", "# st-01\n\n" + tableHead]) {
    assert.throws(() => rowsOf(empty), { message: "Missing evidence rows in fragment " + itemFile });
  }
  assert.throws(() => rowsOf(fragment(evidence(newer, { ids: "example, unknown" }))), { message: "Unknown group in fragment row " + itemFile + ":7" });
  assert.throws(() => rowsOf(fragment(evidence(newer, { ids: "example,history" }))), { message: "Unknown group in fragment row " + itemFile + ":7" });
  assert.throws(() => rowsOf(fragment(row, evidence(older))), { message: "Duplicate fragment evidence " + fixturePath + " (" + itemFile + ")" });
});

/** A disposable tree: `write` adds a file under it. */
function syntheticTree(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-privacy-map-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  return { root, write };
}

test("fragments are read in sorted order and stray entries fail", t => {
  const { root, write } = syntheticTree(t);
  assert.deepEqual(readFragments(root, baseMap.groups), []);
  write(fragmentDir + "README.md", "# Notes\n\n| not | a | row |\n");
  assert.deepEqual(readFragments(root, baseMap.groups), []);
  for (const id of ["w27-10", "st-03", "st-01", "w27-2"]) write(fragmentDir + id + ".md", fragment(evidence(newer)));
  assert.deepEqual(readFragments(root, baseMap.groups).map(row => row.file),
    ["st-01", "st-03", "w27-10", "w27-2"].map(id => fragmentDir + id + ".md"));
  const stray = names => ({ message: "Unexpected entry in " + fragmentDir + " (only <item-id>.md fragments and README.md): " + names });
  for (const name of ["st-04.txt", "st-04", ".st-04.md", "st 04.md", "nested/st-04.md"]) {
    write(fragmentDir + name, fragment(evidence(newer)));
    assert.throws(() => readFragments(root, baseMap.groups), stray(name.split("/")[0]), name);
    rmSync(join(root, fragmentDir, name.split("/")[0]), { recursive: true });
  }
  symlinkSync("st-01.md", join(root, fragmentDir, "st-05.md"));
  mkdirSync(join(root, fragmentDir, "st-04.md"));
  assert.throws(() => readFragments(root, baseMap.groups), stray("st-04.md, st-05.md"));
});

// The real command in a synthetic tree, so the wiring and the exit codes are covered too.
// It loads the compiled retention parser, as the gate itself does.
test("the gate command applies fragments and keeps its output without them", t => {
  const { root, write } = syntheticTree(t);
  const gate = (...args) => {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL("./privacy-data-map.mjs", import.meta.url)), ...args], { cwd: root, encoding: "utf8" });
    return { status: run.status, out: run.stdout, err: run.stderr };
  };
  const source = fields => "export class State {\n" + fields.map(name => "  readonly " + name + " = new Map<string, number>();\n").join("") + "}\n";
  const digestNow = () => gate("--candidates").out.trim().split(" ")[1];
  const line = "privacy data map: 1 groups, 1 reviewed storage evidence files, 1 synthetic fixture policies or explicit Q05 deferrals";
  const changed = "changed storage evidence: " + fixturePath + "\n";

  write(fixturePath, source(["rows"]));
  write("packages/compliance/src/privacy-inventory.ts", fixtureRuntime);
  write("packages/support/test/fixtures/retention-policy.synthetic.json", JSON.stringify(config([policy("example")])));
  write("docs/privacy-data-map.md", fixtureGroup + "\n" + evidence(digestNow()) + "\n");
  assert.deepEqual(gate(), { status: 0, out: line + "\n", err: "" });

  write(fixturePath, source(["rows", "cached"]));
  assert.deepEqual(gate(), { status: 1, out: "", err: changed });
  write(itemFile, fragment(evidence(newer)));
  assert.deepEqual(gate(), { status: 1, out: "", err: changed + "unmatched fragment evidence: " + fixturePath + " (" + itemFile + ")\n" });
  write(itemFile, fragment(evidence(digestNow())));
  assert.deepEqual(gate(), { status: 0, out: line + ", 1 fragment rows (0 superseded)\n", err: "" });

  write(fixturePath, source(["rows", "cached", "pending"]));
  write(laterFile, fragment(evidence(digestNow())));
  assert.deepEqual(gate(), { status: 0, out: line + ", 2 fragment rows (1 superseded)\n", err: "" });
  write(laterFile, "| `example` |\n");
  assert.deepEqual(gate(), { status: 1, out: "", err: "privacy data map: Malformed fragment row " + laterFile + ":1\n" });
});
