import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { reporterProblems } from "./test-reporter-pinned.mjs";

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
