import assert from "node:assert/strict";
import test from "node:test";
import { checkCommitScope, parseCommitRecords } from "./check-commit-scope.mjs";
import { WHOLE_PATHS } from "./check-protected.mjs";

const base = "a".repeat(40);
const one = "b".repeat(40);
const two = "c".repeat(40);
const file = "packages/example/src/module.synthetic.ts";
const initial = "// synthetic: true\nexport function pinned() { return 1; }\nexport function plain() { return 2; }\n";
const changed = initial.replace("return 1", "return 3");
const registry = {
  synthetic: true, version: 1, normalization: "CRLF-to-LF only",
  wholePaths: WHOLE_PATHS.map(path => ({ path })),
  regions: [{ id: "pinned", file, selector: { kind: "symbol", name: "pinned" } }],
};
const commit = (id, parents = [base], prompts = ["wave3-synthetic"]) => ({ id, parents, prompts });
function scenario({ commits = [commit(one)], paths = [file], sources = { [base]: initial, [one]: initial } } = {}) {
  return checkCommitScope({
    commits, registry,
    changedPaths: () => paths,
    readSource: (id, path) => {
      assert.equal(path, file);
      if (sources[id] === undefined) throw new Error("missing synthetic file");
      return sources[id];
    },
  });
}

test("commit records preserve multiple actual Prompt trailers", () => {
  const records = Buffer.from([one, base, "wave2-synthetic\x1fwave3-synthetic", two, one, ""].join("\0") + "\0");
  assert.deepEqual(parseCommitRecords(records), [
    commit(one, [base], ["wave2-synthetic", "wave3-synthetic"]),
    commit(two, [one], [""]),
  ]);
  assert.throws(() => parseCommitRecords(Buffer.from(one + "\0")), /invalid commit records/);
  assert.throws(() => parseCommitRecords(Buffer.from("bad\0" + base + "\0\0")), /invalid commit identity/);
});

test("only wave3 trailer commits are checked", () => {
  const result = scenario({
    commits: [commit(one, [base], ["wave2-synthetic"]), commit(two, [one], ["not-wave3-synthetic"])],
    paths: ["apps/example/source.synthetic.ts"],
  });
  assert.deepEqual(result, { checked: 0, errors: [] });
  assert.equal(scenario({ commits: [commit(one, [base], ["wave2-synthetic", "wave3-synthetic"])] }).checked, 1);
});

test("whole-path changes are refused", () => {
  const result = scenario({ paths: [
    "packages/frontier-example/src/index.synthetic.ts", "apps/sample/source.synthetic.ts",
    "packages/execution/src/example.synthetic.ts", "packages/orders/src/keeper.ts",
    "packages/runner/src/market.ts", "packages/frontier-example",
  ] });
  assert.equal(result.errors.length, 6);
  assert.ok(result.errors.every(error => error.endsWith("protected path changed")));
  assert.deepEqual(scenario({ paths: ["packages/frontier/src/index.ts", "apps-other/source.synthetic.ts"] }).errors, []);
});

test("adjacent code and CRLF changes retain the protected text", () => {
  const after = initial.replace("return 2", "return 4").replaceAll("\n", "\r\n");
  assert.deepEqual(scenario({ sources: { [base]: initial, [one]: after } }), { checked: 1, errors: [] });
});

test("intermediate region changes remain violations after a revert", () => {
  const result = scenario({
    commits: [commit(one), commit(two, [one])],
    sources: { [base]: initial, [one]: changed, [two]: initial },
  });
  assert.equal(result.checked, 2);
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors.every(error => error.endsWith("protected region changed: pinned")));
});

test("missing and ambiguous regions fail closed", () => {
  assert.match(scenario({ sources: { [base]: initial } }).errors.join("\n"), /cannot read both/);
  for (const after of [initial.replace("pinned", "renamed"), initial + "function pinned() {}\n"]) {
    assert.match(scenario({ sources: { [base]: initial, [one]: after } }).errors.join("\n"), /missing or ambiguous protected region/);
  }
});

test("merge commits compare against every parent", () => {
  const result = scenario({
    commits: [commit(two, [base, one])],
    sources: { [base]: initial, [one]: changed, [two]: initial },
  });
  assert.equal(result.checked, 1);
  assert.equal(result.errors.length, 1);
  assert.ok(result.errors[0].includes("parent " + one));
  assert.match(scenario({ commits: [commit(one, [])] }).errors[0], /no parent/);
});

test("malformed registry scopes fail closed", () => {
  assert.throws(() => checkCommitScope({
    commits: [], registry: { ...registry, wholePaths: [] },
  }), /invalid protected whole-path scope/);
});
