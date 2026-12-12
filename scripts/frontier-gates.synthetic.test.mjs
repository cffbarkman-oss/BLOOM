// Offline selftest for the frontier-gates qualification wording probe (gates-03c). Synthetic fixtures, plus one
// local run of the gate over the tracked docs/frontier files (no network).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

// The gate reads docs/frontier relative to the current directory when the module loads.
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const { checkQualificationWording, droppedWording } = await import("./frontier-gates.mjs");

const reviewer = "Two reviewers from different Claude models, each independent of the author, with qualified named human coverage.";
const clean = () => ({
  gate: "G2",
  status: "pending external reviewer",
  requirements: [
    {path: "synthetic-path", required: "Bind the synthetic configuration to its integer fields."},
    {scope: "G2 review", required: reviewer},
  ],
  contractKit: {vectorNeeded: [{id: "synthetic-vector", required: "Record one synthetic vector."}]},
  requiredEvidence: [{id: "synthetic-evidence", required: "Keep the synthetic evidence row."}],
  required: {finalFills: 100, migrations: 20},
});
const file = "docs/frontier/SYNTHETIC-QUALIFICATION.json";
const run = data => () => checkQualificationWording([[file, data]]);

test("a clean qualification fixture passes, including numeric required objects", () => {
  assert.equal(run(clean())(), 4);
  assert.equal(checkQualificationWording([]), 0);
});

const phrases = [
  ["non-GPT", "A non-GPT reviewer independent of the author."],
  ["model famil", "A reviewer from another model family."],
  ["model famil (plural)", "Reviewers from two model families."],
  ["cross-family", "One cross-family reviewer."],
  ["case-insensitive", "One CROSS-FAMILY reviewer and a Non-Gpt check."],
];
for (const [name, text] of phrases) {
  test("dropped phrase fails the probe at every required location: " + name, () => {
    assert.ok(droppedWording.test(text));
    const places = [
      ["requirements[1].required", data => { data.requirements[1].required = text; }],
      ["contractKit.vectorNeeded[0].required", data => { data.contractKit.vectorNeeded[0].required = text; }],
      ["requiredEvidence[0].required", data => { data.requiredEvidence[0].required = text; }],
      ["required", data => { data.required = text; }],
      ["required.note", data => { data.required.note = text; }],
      ["required[0]", data => { data.required = [text]; }],
    ];
    for (const [at, mutate] of places) {
      const data = clean();
      mutate(data);
      assert.throws(run(data), error => error.message.includes(file + " " + at + ": " + JSON.stringify(text)), at);
    }
  });
}

test("dropped wording outside a required key is not this probe's concern", () => {
  const data = clean();
  data.requirements[0].scope = "A cross-family note kept as history.";
  data.status = "non-GPT history";
  assert.doesNotThrow(run(data));
});

test("every finding is named with its file", () => {
  const first = clean();
  first.requirements[0].required = "A non-GPT reviewer.";
  const second = clean();
  second.requiredEvidence[0].required = "A cross-family reviewer.";
  assert.throws(() => checkQualificationWording([["docs/frontier/A-QUALIFICATION.json", first], ["docs/frontier/B-QUALIFICATION.json", second]]),
    error => error.message.includes("docs/frontier/A-QUALIFICATION.json requirements[0].required") &&
      error.message.includes("docs/frontier/B-QUALIFICATION.json requiredEvidence[0].required"));
});

test("the gate runs the probe over the tracked qualification files", () => {
  const files = readdirSync(root + "docs/frontier").filter(name => /-QUALIFICATION\.json$/.test(name)).length;
  const result = spawnSync(process.execPath, ["scripts/frontier-gates.mjs"], {cwd: root, encoding: "utf8"});
  assert.equal(result.status, 0, result.stderr);
  const match = /qualification wording checked in (\d+) files \((\d+) required strings\)/.exec(result.stdout);
  assert.ok(match, result.stdout);
  assert.equal(Number(match[1]), files);
  assert.ok(files > 0 && Number(match[2]) >= files - 1);
});
