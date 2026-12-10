import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { findingReferences } from "./findings-refs-check.mjs";
import { reporterProblems, reporterScope } from "./test-reporter-pinned.mjs";
import { urlInventory } from "./urls-check.mjs";

// Synthetic source snippets only; nothing is executed. Substitution avoids
// confusing negative control examples with this file's real commands.
const synthetic = true;
const fixture = source => source.replaceAll("TEST_FLAG", "--test").replaceAll("REPORTER_FLAG", "--test-reporter");
function problems(source, path = "scripts/example.synthetic.mjs") {
  assert.equal(synthetic, true);
  return reporterProblems(path, fixture(source));
}

test("literal test argv needs a reporter (direct or aliased calls)", () => {
  for (const source of [
    'spawnSync(process.execPath, ["TEST_FLAG", "example.test.js"])',
    'execFile("node", ["TEST_FLAG", "example.test.js"])',
    'const args = ["TEST_FLAG", file]; launch(process.execPath, args)',
    'const gates = [["node", "TEST_FLAG", file]]',
  ]) assert.equal(problems(source).length, 1, source);
});

test("both explicit reporter forms and multiline argument arrays pass", () => {
  for (const source of [
    'spawnSync(process.execPath, ["TEST_FLAG", "REPORTER_FLAG=tap", file])',
    "const args = [\n 'TEST_FLAG',\n 'REPORTER_FLAG', 'spec', file\n]",
    'const gates = [["node", "TEST_FLAG", "REPORTER_FLAG=tap", file]]',
  ]) assert.deepEqual(problems(source), [], source);
});

test("destination, empty, missing and post-terminator reporter flags do not pin a reporter", () => {
  for (const source of [
    'spawnSync("node", ["TEST_FLAG", "REPORTER_FLAG-destination=output.txt", file])',
    'spawnSync("node", ["TEST_FLAG", "REPORTER_FLAG=", file])',
    'spawnSync("node", ["TEST_FLAG", "REPORTER_FLAG"])',
    'spawnSync("node", ["TEST_FLAG", "REPORTER_FLAG", "--other-flag"])',
    'spawnSync("node", ["TEST_FLAG", "--", "REPORTER_FLAG=tap"])',
  ]) assert.equal(problems(source).length, 1, source);
});

test("string commands and root npm scripts require a reporter on each invocation", () => {
  assert.equal(problems('execSync("node TEST_FLAG example.test.js")').length, 1);
  assert.equal(problems('execSync("node TEST_FLAG REPORTER_FLAG=tap x.js && node TEST_FLAG y.js")').length, 1);
  assert.deepEqual(problems('execSync("node TEST_FLAG REPORTER_FLAG=tap example.test.js")'), []);
  assert.equal(problems(JSON.stringify({ scripts: { test: "node TEST_FLAG example.test.js" } }), "package.json").length, 1);
  assert.deepEqual(problems(JSON.stringify({ scripts: { test: "node TEST_FLAG REPORTER_FLAG tap example.test.js" } }), "package.json"), []);
  assert.equal(problems("node TEST_FLAG x.js", "scripts/example.synthetic.sh").length, 1);
  assert.equal(problems('execSync(`node TEST_FLAG ${file}`)').length, 1);
  assert.equal(problems('execSync(`${process.execPath} TEST_FLAG REPORTER_FLAG=${reporter} ${file}`)').length, 1);
  assert.deepEqual(problems('execSync(`${process.execPath} TEST_FLAG REPORTER_FLAG=tap ${file}`)'), []);
});

test("test-name patterns, ordinary Node programs and commented commands are not test invocations", () => {
  assert.deepEqual(problems('// spawnSync("node", ["TEST_FLAG"])\nspawnSync("node", ["TEST_FLAG-name-pattern", "pattern"])'), []);
  assert.deepEqual(problems('spawnSync("node", ["scripts/task.mjs", "--", "TEST_FLAG"])'), []);
  assert.deepEqual(problems("# node TEST_FLAG x.js", "scripts/example.synthetic.sh"), []);
});

test("root runtime metadata specifies the supported Node range and runner pin", () => {
  const root = new URL("../", import.meta.url);
  assert.equal(JSON.parse(readFileSync(new URL("package.json", root), "utf8")).engines.node, ">=22.12 <25");
  assert.equal(readFileSync(new URL(".nvmrc", root), "utf8").trim(), "22.23.5");
});

// Combined BLOOM + bark-recon tree, rules CG-R1, CG-U1 and CG-N1. Paths and
// contents are invented in the shape of the BLOOM files that failed the
// rehearsal; `owned` stands in for the pinned BLOOM path list (rule CG-0).
const bloomReview = "docs/bark/workstreams/example-synthetic/reviews/p04-source-api-audit.mjs";
const bloomSources = "docs/bark/workstreams/example-synthetic/SOURCES.md";
const bloomRecord = "docs/bark/engineering/example-synthetic/received/AE-PILOT-01.json";
const owned = new Map([bloomReview, bloomSources, bloomRecord].map(path => [path, "0".repeat(40)]));

test("combined tree: a BLOOM-owned script leaves the reporter lint by exact path only", () => {
  const unpinnedReview = 'const run = spawnSync(process.execPath, ["TEST_FLAG", "p04.test.mjs"])';
  // The same source is a real finding wherever the file is in scope.
  assert.equal(problems(unpinnedReview, bloomReview).length, 1);
  const neighbour = "docs/bark/workstreams/example-synthetic/reviews/p05-source-api-audit.mjs";
  const paths = ["package.json", bloomReview, neighbour, "scripts/run.synthetic.sh", "docs/notes.synthetic.md"];
  assert.deepEqual(reporterScope(paths), ["package.json", bloomReview, neighbour, "scripts/run.synthetic.sh"]);
  // Only the listed path leaves; a new file beside it and every bark-recon file stay.
  assert.deepEqual(reporterScope(paths, owned), ["package.json", neighbour, "scripts/run.synthetic.sh"]);
  assert.deepEqual(reporterScope(paths, new Map()), reporterScope(paths));
});

test("combined tree: a BLOOM-owned doc is outside the url inventory, its hosts are not allowlisted", () => {
  const docs = new Map([
    ["docs/research/note.synthetic.md", "Cited at https://cited.example/paper and served on http://localhost:8787/."],
    ["docs/serve.synthetic.md", "Run it on http://localhost:8787."],
    [bloomSources, "Fetched https://bloom-only.invalid/a, https://second-bloom-only.invalid and https://cited.example/b."],
  ]);
  const read = file => docs.get(file);
  const appendix = new Set(["cited.example"]);
  const allow = [{ host: "localhost:8787", reason: "Local server named in the runbook.", namedIn: "docs/serve.synthetic.md" }];
  const alone = urlInventory([...docs.keys()], read, appendix, allow);
  assert.equal(alone.outside, 0);
  assert.deepEqual(alone.problems.map(problem => problem.split(" ")[0]), ["bloom-only.invalid", "second-bloom-only.invalid"]);
  const combined = urlInventory([...docs.keys()], read, appendix, allow, owned);
  assert.deepEqual(combined, { hosts: 2, outside: 1, problems: [] });
  // The scope is the path, never the host: a bark-recon doc naming the same host still fails,
  // and so does a new doc beside the BLOOM one.
  for (const file of ["docs/new.synthetic.md", "docs/bark/workstreams/example-synthetic/NEW.md"]) {
    docs.set(file, "See https://bloom-only.invalid/a.");
    const result = urlInventory([...docs.keys()], read, appendix, allow, owned);
    assert.equal(result.problems.length, 1, file);
    assert.match(result.problems[0], /^bloom-only\.invalid is named in /);
    assert(result.problems[0].includes(file) && !result.problems[0].includes(bloomSources));
    docs.delete(file);
  }
  // Stale exceptions still fail in the combined tree.
  const stale = [...allow, { host: "gone.invalid", reason: "No doc names this host any more.", namedIn: "docs/serve.synthetic.md" }];
  assert.deepEqual(urlInventory([...docs.keys()], read, appendix, stale, owned).problems, ["allowlist entry matches nothing: gone.invalid"]);
});

test("combined tree: an F number in a BLOOM-owned file is not resolved against the map", () => {
  const missing = "F" + 841;
  const docs = new Map([
    ["docs/research/note.synthetic.md", "F2 and F840 hold."],
    [bloomRecord, JSON.stringify({ id: "AE-PILOT-01", finding: missing, note: "numbered in the pilot record" })],
  ]);
  const read = file => docs.get(file);
  const known = new Set([1, 2, 840]);
  const alone = findingReferences([...docs.keys()], read, known);
  assert.deepEqual(alone, { references: 3, outside: 0, problems: [bloomRecord + " cites " + missing + ", which the map does not have"] });
  // The BLOOM file is neither read nor changed; bark-recon references are counted as before.
  assert.deepEqual(findingReferences([...docs.keys()], read, known, owned), { references: 2, outside: 1, problems: [] });
  // A bark-recon doc citing the same number still fails, as does a new file beside the BLOOM one.
  for (const file of ["docs/review/new.synthetic.md", "docs/bark/engineering/example-synthetic/received/AE-PILOT-02.json"]) {
    docs.set(file, "See " + missing + ".");
    assert.deepEqual(findingReferences([...docs.keys()], read, known, owned).problems, [file + " cites " + missing + ", which the map does not have"]);
    docs.delete(file);
  }
});
