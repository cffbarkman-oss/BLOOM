import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import fc from "fast-check";
import { checkBlockerFiles, checkBlockers } from "./blockers-check.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = join(REPO, "scripts/blockers-check.mjs");

const claim = (id) => ({ id });
const entry = (id, changes = {}) => ({
  id,
  planItem: "#1 synthetic item",
  whatUnblocks: "a synthetic deployment",
  evidence: "docs/evidence.md",
  ...changes,
});
const planned = (id, changes = {}) => ({ id, why: "synthetic: nothing is claimed yet", ...changes });

/** Two registers that agree on the claims alpha and beta, with gamma as plan-only. */
const unverified = (claims = [claim("alpha"), claim("beta")]) => ({ claims });
const register = (claims = [entry("alpha"), entry("beta")], planOnly = [planned("gamma")]) => ({ claims, planOnly });

/** A synthetic repository. A string becomes the file as it is. */
function repository(t, claimsFile, blockersFile) {
  const root = mkdtempSync(join(tmpdir(), "bark-blockers-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs/evidence.md"), "synthetic\n");
  for (const [file, content] of [["unverified", claimsFile], ["blockers", blockersFile]]) {
    if (content === undefined) continue;
    writeFileSync(join(root, "docs", file + ".json"), typeof content === "string" ? content : JSON.stringify(content));
  }
  return root;
}

const run = (cwd, args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  return { status, stdout, stderr };
};

test("synthetic registers that agree pass in any order", () => {
  assert.deepEqual(checkBlockers(unverified(), register()), []);
  assert.deepEqual(checkBlockers(unverified(), register([entry("beta"), entry("alpha")])), []);
  assert.deepEqual(checkBlockers(unverified([]), register([], [])), []);
});

test("synthetic repeated ids fail once each in all three lists", () => {
  const twice = [claim("alpha"), claim("beta"), claim("alpha"), claim("alpha")];
  assert.deepEqual(checkBlockers(unverified(twice), register()), ["unverified claims repeat the id alpha"]);
  assert.deepEqual(checkBlockers(unverified(), register([entry("alpha"), entry("beta"), entry("beta")])), [
    "blocker entries repeat the id beta",
  ]);
  assert.deepEqual(checkBlockers(unverified(), register(undefined, [planned("gamma"), planned("gamma")])), [
    "plan-only entries repeat the id gamma",
  ]);
});

test("synthetic unregistered claims and orphaned entries both fail", () => {
  assert.deepEqual(checkBlockers(unverified(), register([entry("alpha")])), ["unverified claim with no blocker entry: beta"]);
  assert.deepEqual(checkBlockers(unverified([claim("alpha")]), register()), [
    "blocker entry for a claim that is not unverified: beta",
  ]);
  assert.deepEqual(checkBlockers(unverified([claim("alpha")]), register([entry("beta")])), [
    "unverified claim with no blocker entry: alpha",
    "blocker entry for a claim that is not unverified: beta",
  ]);
});

test("synthetic missing and malformed ids fail by position", () => {
  const unusable = [
    undefined, null, "alpha", 7, [], {},
    ...[undefined, null, 7, true, ["alpha"], "", " ", "Alpha", " alpha", "alpha ", "alpha\n", "al pha", "alph\u0430", "alpha\u200b", "-alpha", "alpha-", "al--pha"].map(claim),
  ];
  for (const bad of unusable) {
    const shown = JSON.stringify(bad) ?? "undefined";
    // The same bad value on both sides must not count as a match.
    const badEntry = typeof bad === "object" && bad !== null && !Array.isArray(bad) ? entry("x", { id: bad.id }) : bad;
    const problems = checkBlockers(
      unverified([claim("alpha"), bad]),
      register([entry("alpha"), badEntry], [planned("gamma"), bad]),
    );
    for (const name of ["unverified claims", "blocker entries", "plan-only entries"]) {
      assert.ok(problems.includes(name + " item 2 has a missing or malformed id"), name + " " + shown);
    }
    assert.ok(problems.every((problem) => problem.includes(" item 2 ")), shown + ": " + problems.join("; "));
  }
  // A hole is an entry too: iteration must not skip it.
  assert.deepEqual(checkBlockers(unverified([claim("alpha"), , claim("beta")]), register()), [
    "unverified claims item 2 has a missing or malformed id",
  ]);
});

test("synthetic lists that are missing or not arrays fail without blaming the other list", () => {
  for (const bad of [undefined, null, "alpha", 2, {}, { length: 0 }, { 0: claim("alpha"), length: 1 }]) {
    const shown = JSON.stringify(bad) ?? "undefined";
    assert.deepEqual(checkBlockers({ claims: bad }, register()), ["unverified claims are not a list"], shown);
    assert.deepEqual(checkBlockers(unverified(), { claims: bad, planOnly: [] }), ["blocker entries are not a list"], shown);
    assert.deepEqual(checkBlockers(unverified(), { claims: [entry("alpha"), entry("beta")], planOnly: bad }), [
      "plan-only entries are not a list",
    ], shown);
  }
  for (const bad of [undefined, null, [], "text", 0]) {
    assert.deepEqual(checkBlockers(bad, bad), [
      "unverified claims are not a list",
      "blocker entries are not a list",
      "plan-only entries are not a list",
    ]);
  }
});

test("synthetic entries need an unblock condition and a plan item", () => {
  const only = (changes) => checkBlockers(unverified([claim("alpha")]), register([entry("alpha", changes)]));
  for (const text of [undefined, null, 12, "", "elevenchars", " ".repeat(40), "  elevenchars  "]) {
    assert.deepEqual(only({ whatUnblocks: text }), ["alpha does not say what would unblock it"]);
  }
  assert.deepEqual(only({ whatUnblocks: "twelve chars" }), []);
  for (const text of [undefined, null, 1, "", "  "]) assert.deepEqual(only({ planItem: text }), ["alpha names no plan item"]);
  assert.deepEqual(only({ whatUnblocks: "", planItem: "", evidence: "" }), [
    "alpha does not say what would unblock it",
    "alpha names no plan item",
    "alpha cites no evidence path inside the repository",
  ]);
});

test("synthetic plan-only entries need a reason and no claim", () => {
  for (const why of [undefined, null, 20, "", "x".repeat(19), " ".repeat(40)]) {
    assert.deepEqual(checkBlockers(unverified(), register(undefined, [planned("gamma", { why })])), [
      "gamma is plan-only without a reason",
    ]);
  }
  assert.deepEqual(checkBlockers(unverified(), register(undefined, [planned("gamma", { why: "x".repeat(20) })])), []);
  assert.deepEqual(checkBlockers(unverified(), register(undefined, [planned("beta")])), [
    "beta is listed as plan-only but appears as an unverified claim",
  ]);
});

test("synthetic evidence must be a path that stays inside the repository", (t) => {
  const outside = "cites no evidence path inside the repository";
  // Joined to the root, most of these name a real folder.
  for (const evidence of [undefined, null, 1, ["docs"], "", " ", ".", "./", "..", "../", "/", "/docs", "docs/", "docs//evidence.md", "docs/..", "docs/../docs", "./docs/evidence.md"]) {
    const blockers = register([entry("alpha", { evidence })]);
    assert.deepEqual(checkBlockers(unverified([claim("alpha")]), blockers), ["alpha " + outside], String(evidence));
    assert.deepEqual(checkBlockerFiles(repository(t, unverified([claim("alpha")]), blockers)).problems, ["alpha " + outside]);
  }
});

test("synthetic files pass with counts and fail without evidence", (t) => {
  assert.deepEqual(checkBlockerFiles(repository(t, unverified(), register())), { claims: 2, planOnly: 1, problems: [] });

  const gone = register([entry("alpha", { evidence: "docs/gone.md" }), entry("beta", { evidence: "docs/dangling.md" })]);
  const root = repository(t, unverified(), gone);
  symlinkSync(join(root, "docs/removed.md"), join(root, "docs/dangling.md"));
  assert.deepEqual(checkBlockerFiles(root).problems, [
    "alpha cites evidence that does not exist: docs/gone.md",
    "beta cites evidence that does not exist: docs/dangling.md",
  ]);

  // Missing evidence is reported next to the other problems, also for an entry with no usable id.
  const nameless = register([entry("alpha"), entry("", { evidence: "gone.md" })]);
  assert.deepEqual(checkBlockerFiles(repository(t, unverified([claim("alpha")]), nameless)).problems, [
    "blocker entries item 2 has a missing or malformed id",
    "blocker entries item 2 cites evidence that does not exist: gone.md",
  ]);
});

test("synthetic missing and malformed files fail and name the file", (t) => {
  for (const broken of [undefined, "", "{", '{"claims":[]', "\ufeff{}", "{'claims':[]}"]) {
    const first = checkBlockerFiles(repository(t, broken, register())).problems;
    assert.equal(first.length, 1);
    assert.match(first[0], /^docs\/unverified\.json cannot be read: ./);
    const second = checkBlockerFiles(repository(t, unverified(), broken)).problems;
    assert.equal(second.length, 1);
    assert.match(second[0], /^docs\/blockers\.json cannot be read: ./);
  }
  assert.equal(checkBlockerFiles(repository(t)).problems.length, 2);
  // Valid JSON of the wrong shape is refused as well, and never throws.
  for (const wrong of ["null", "[]", "0", '"text"', "{}", '{"claims":null,"planOnly":null}']) {
    assert.deepEqual(checkBlockerFiles(repository(t, wrong, wrong)).problems, [
      "unverified claims are not a list",
      "blocker entries are not a list",
      "plan-only entries are not a list",
    ], wrong);
  }
});

test("synthetic random registers pass exactly when unique ids match", () => {
  const ids = fc.array(fc.constantFrom("a", "b", "c", "d"), { maxLength: 4 });
  const tally = { pass: 0, fail: 0 };
  fc.assert(fc.property(ids, ids, ids, fc.boolean(), (claims, others, planOnly, same) => {
    const blockers = same ? claims.toReversed() : others;
    const count = (list, id) => list.filter((item) => item === id).length;
    const agree = ["a", "b", "c", "d"].every((id) => {
      const [left, right, plan] = [count(claims, id), count(blockers, id), count(planOnly, id)];
      return left <= 1 && left === right && left + plan <= 1;
    });
    const input = [unverified(claims.map(claim)), register(blockers.map((id) => entry(id)), planOnly.map((id) => planned(id)))];
    const before = structuredClone(input);
    assert.equal(checkBlockers(...input).length === 0, agree);
    assert.deepEqual(input, before);
    tally[agree ? "pass" : "fail"] += 1;
  }), { seed: 1519, numRuns: 1000 });
  assert.ok(tally.pass >= 100 && tally.fail >= 100, JSON.stringify(tally));
});

test("synthetic command line reports every problem and exits 1", (t) => {
  assert.deepEqual(run(repository(t, unverified(), register()), [SCRIPT]), {
    status: 0,
    stdout: "blocker register ok: 2 unverified claims, 1 plan-only items\n",
    stderr: "",
  });
  assert.deepEqual(run(repository(t, unverified(), register([entry("alpha"), entry("alpha")])), [SCRIPT]), {
    status: 1,
    stdout: "blocker register failed:\n  - blocker entries repeat the id alpha\n  - unverified claim with no blocker entry: beta\n",
    stderr: "",
  });
  const broken = run(repository(t, "{", register()), [SCRIPT]);
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /^blocker register failed:\n {2}- docs\/unverified\.json cannot be read: /);
  assert.equal(broken.stderr, "");
});

test("synthetic symlinked run still checks, plain import does not", (t) => {
  const root = repository(t, unverified(), register([entry("alpha")]));
  const link = join(root, "link.mjs");
  symlinkSync(SCRIPT, link);
  for (const args of [[link], ["--preserve-symlinks-main", link]]) {
    const { status, stdout } = run(root, args);
    assert.equal(status, 1, args.join(" "));
    assert.match(stdout, /unverified claim with no blocker entry: beta/);
  }
  const source = "import " + JSON.stringify(pathToFileURL(SCRIPT).href) + "; console.log('imported');";
  assert.deepEqual(run(root, ["--input-type=module", "--eval", source]), { status: 0, stdout: "imported\n", stderr: "" });
});

test("the real registers pass, and fail once an entry is dropped", (t) => {
  const real = (file) => JSON.parse(readFileSync(join(REPO, "docs", file), "utf8"));
  const [claims, blockers] = [real("unverified.json"), real("blockers.json")];
  assert.deepEqual(checkBlockerFiles(REPO), {
    claims: claims.claims.length,
    planOnly: blockers.planOnly.length,
    problems: [],
  });
  assert.ok(blockers.claims.length > 0);
  const [dropped, ...rest] = blockers.claims;
  assert.deepEqual(checkBlockers(claims, { ...blockers, claims: rest }), [
    "unverified claim with no blocker entry: " + dropped.id,
  ]);
  assert.equal(run(REPO, [SCRIPT]).status, 0);
});
