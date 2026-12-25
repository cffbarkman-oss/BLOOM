// ci-07 (T3 t296, 13 Dec 2026): the two-tier classifier, its light gate subset and the CI result rule.
// Synthetic only: temporary Git repositories under the OS temp folder, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { GATES, LIGHT_GATES, runChecks } from "./check-all.mjs";
import {
  HEAVY_GATE_DOCS, HEAVY_READ_DOCS, LIGHT_EXCLUDED_PREFIXES, REQUIRED_BY_TIER, changedFiles, classify,
  classifyRange, evaluateResult, isResultCall, lightEligible,
} from "./ci-tier.mjs";

const CLASSIFIER = new URL("./ci-tier.mjs", import.meta.url).pathname;
const names = GATES.map(([name]) => name);

/** A throwaway repository with one base commit and one head commit that writes `files`. */
function repository(files, { remove = [], base = { "docs/base.md": "base\n", "scripts/x.md": "x\n" } } = {}) {
  const root = mkdtempSync(join(tmpdir(), "bark-ci-tier.synthetic."));
  const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
    "-c", "user.name=synthetic", "-c", "user.email=synthetic@example.invalid", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });
  const put = entries => {
    for (const [path, text] of Object.entries(entries)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  git("init", "--quiet");
  put(base);
  git("add", "--all");
  git("commit", "--quiet", "-m", "synthetic base");
  const baseSha = git("rev-parse", "HEAD").trim();
  for (const path of remove) git("rm", "--quiet", path);
  put(files);
  git("add", "--all");
  git("commit", "--quiet", "--allow-empty", "-m", "synthetic head");
  const headSha = git("rev-parse", "HEAD").trim();
  return { root, base: baseSha, head: headSha, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Run the CLI the way the `changes` job does; it must always exit 0 and print exactly one tier line. */
function cli(root, args) {
  const run = spawnSync(process.execPath, [CLASSIFIER, ...args], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^tier=(light|heavy)\n$/);
  assert.match(run.stderr, /^ci-tier: (light|heavy): /);
  return run.stdout.trim().slice("tier=".length);
}

test("light-eligible paths: Markdown under docs/ or at the root, outside the excluded folders and heavy-read docs", () => {
  for (const path of ["docs/foo.md", "README.md", "AGENTS.md", "docs/bark/context/STATE.md", "docs/ci.md"]) {
    assert.equal(lightEligible(path), true, path);
  }
  for (const path of [
    "docs/audit/x.md", "docs/review/x.md", "docs/frontier/x.md", "docs/x.json", ".github/x.md", ".github/workflows/ci.yml",
    "scripts/x.md", "packages/a/README.md", "apps/web/README.md", "programs/x/README.md", "docs/audit/protected-changes.d/x.md",
    "docs/x/protected-changes.md", "docs/README.MD", "docs/foo.markdown", "docs/foo", "docs", "",
    "/docs/foo.md", "docs//foo.md", "docs/../scripts/x.md", "./docs/foo.md", "docs/a b.md", "\"docs/\\303\\244.md\"", "docs/foo.md\n",
  ]) assert.equal(lightEligible(path), false, JSON.stringify(path));
  assert.equal(lightEligible(undefined), false);
  assert.deepEqual(LIGHT_EXCLUDED_PREFIXES, ["docs/audit/", "docs/review/", "docs/frontier/"]);
});

test("a doc read by a heavy-only gate is never light; a folder entry covers everything below it", () => {
  assert.ok(HEAVY_READ_DOCS.length > 0);
  for (const entry of HEAVY_READ_DOCS) {
    assert.match(entry, /^docs\/[A-Za-z0-9._/-]+(?:\.md|\/)$/, entry);
    assert.equal(lightEligible(entry.endsWith("/") ? entry + "any.md" : entry), false, entry);
    // Each entry names a real file or folder, so a renamed doc cannot leave a stale exclusion behind.
    assert.ok(existsSync(new URL("../" + entry, import.meta.url)), entry + " exists");
  }
  // The heavy-read list is exactly the union of the per-gate lists.
  assert.deepEqual(HEAVY_READ_DOCS, [...new Set(Object.values(HEAVY_GATE_DOCS).flat())].sort());
  // Spot checks that carry the reasoning in docs/ci.md and the PR proof.
  for (const path of ["docs/gates.md", "docs/env.md", "docs/recon/final-report.md", "docs/eval/holdout-2026-12-04.md",
    "docs/research/bark-map.md", "docs/state-of-the-project.md"]) assert.equal(lightEligible(path), false, path);
});

test("every gate is classified: in LIGHT_GATES, or in HEAVY_GATE_DOCS with the docs it reads", () => {
  for (const name of names) {
    const light = LIGHT_GATES.includes(name);
    const heavy = Object.hasOwn(HEAVY_GATE_DOCS, name);
    assert.ok(light !== heavy, name + " must be in exactly one of LIGHT_GATES and HEAVY_GATE_DOCS");
  }
  for (const name of Object.keys(HEAVY_GATE_DOCS)) assert.ok(names.includes(name), "unknown gate " + name);
});

test("LIGHT_GATES are names from GATES, unique, in GATES order, and include the required fast tree-wide gates", () => {
  assert.ok(LIGHT_GATES.length > 0);
  for (const name of LIGHT_GATES) assert.ok(names.includes(name), "light gate missing from GATES: " + name);
  assert.equal(new Set(LIGHT_GATES).size, LIGHT_GATES.length);
  const positions = LIGHT_GATES.map(name => names.indexOf(name));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  for (const name of ["test-reporter-pinned", "lockfile integrity", "commit scope", "runtime dependencies", "licences and notices",
    "secret scan", "forbidden sources", "protected-regions", "claims", "index", "package READMEs", "counts", "frontier TODO registry",
    "test TODO registry", "history pins", "audit-status", "R3 audit status", "project docs", "commands doc",
    // gates that walk every Markdown file: without them in the light tier no doc could be light
    "SBOM", "urls", "findings refs"]) assert.ok(LIGHT_GATES.includes(name), name);
  // The suites and build-dependent gates stay heavy.
  for (const name of ["unit tests", "system tests", "e2e dry run", "selftest", "documentation selftests", "cli", "review attack surface"]) {
    assert.equal(LIGHT_GATES.includes(name), false, name);
  }
});

test("check-all --tier light runs exactly LIGHT_GATES with the same commands, in order, and keeps going", () => {
  const gates = [["a", ["cmd-a"]], ["b", ["cmd-b"]], ["c", ["cmd-c"]], ["d", ["cmd-d"]]];
  const root = mkdtempSync(join(tmpdir(), "bark-ci-tier-checkall.synthetic."));
  try {
    const out = [], err = [], calls = [];
    const spawn = (command, args) => { calls.push([command, ...args]); return { status: command === "cmd-b" ? 1 : 0, stdout: "", stderr: "" }; };
    const sink = list => ({ write: text => { list.push(text); return true; } });
    const code = runChecks({ root, args: ["--tier", "light"], gates, light: ["b", "d"], synthetic: true, spawn, clock: () => 0, stdout: sink(out), stderr: sink(err) });
    assert.equal(code, 1);
    assert.deepEqual(calls, [["cmd-b"], ["cmd-d"]]);
    assert.equal(err.join(""), "failed: b\n");
    const passing = runChecks({ root, args: ["--tier", "light"], gates, light: ["a", "c"], synthetic: true,
      spawn: () => ({ status: 0, stdout: "", stderr: "" }), clock: () => 0, stdout: sink(out), stderr: sink(err) });
    assert.equal(passing, 0);
    assert.match(out.join(""), /all 2 gates ok\n$/);
    // Unknown tiers, unknown or duplicate light names and an empty list are invalid requests (exit 2, nothing runs).
    for (const [args, light] of [[["--tier", "heavy"], ["a"]], [["--tier", "light"], ["a", "zz"]], [["--tier", "light"], ["a", "a"]],
      [["--tier", "light"], []], [["--tier"], ["a"]]]) {
      const ran = [];
      assert.equal(runChecks({ root, args, gates, light, synthetic: true, spawn: command => { ran.push(command); return { status: 0 }; },
        clock: () => 0, stdout: sink([]), stderr: sink([]) }), 2, JSON.stringify([args, light]));
      assert.deepEqual(ran, []);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("classify: light only for a non-empty all-light list", () => {
  assert.equal(classify(["docs/foo.md"]).tier, "light");
  assert.equal(classify(["README.md", "docs/foo.md"]).tier, "light");
  assert.equal(classify(["docs/foo.md", "scripts/x.mjs"]).tier, "heavy");
  assert.equal(classify(["docs/foo.md", "docs/audit/x.md"]).tier, "heavy");
  assert.equal(classify([]).tier, "heavy");
  assert.equal(classify(undefined).tier, "heavy");
});

test("the CLI classifies a real base...head range (light cases)", () => {
  for (const files of [{ "docs/foo.md": "new\n" }, { "README.md": "readme\n" }, { "docs/base.md": "changed\n", "docs/notes/new.md": "n\n" }]) {
    const repo = repository(files);
    try {
      assert.equal(cli(repo.root, ["--base", repo.base, "--head", repo.head]), "light", JSON.stringify(Object.keys(files)));
    } finally { repo.cleanup(); }
  }
  const deleted = repository({}, { remove: ["docs/base.md"] });
  try {
    assert.equal(cli(deleted.root, ["--base", deleted.base, "--head", deleted.head]), "light", "deleting a light doc");
  } finally { deleted.cleanup(); }
});

test("the CLI classifies a real base...head range (heavy cases)", () => {
  const cases = [
    { "docs/audit/x.md": "a\n" }, { "docs/x.json": "{}\n" }, { ".github/x.md": "g\n" }, { "scripts/y.md": "s\n" },
    { "docs/audit/protected-changes.d/ci-07-synthetic.md": "p\n" }, { "packages/a/README.md": "p\n" },
    { "docs/foo.md": "light\n", "scripts/z.mjs": "heavy\n" }, { "docs/gates.md": "heavy read\n" },
  ];
  for (const files of cases) {
    const repo = repository(files);
    try {
      assert.equal(cli(repo.root, ["--base", repo.base, "--head", repo.head]), "heavy", JSON.stringify(Object.keys(files)));
    } finally { repo.cleanup(); }
  }
  // A rename out of a heavy path is a deletion plus an addition, never only the new name.
  const renamed = repository({ "docs/x.md": "x\n" }, { remove: ["scripts/x.md"] });
  try {
    assert.deepEqual(changedFiles(renamed.base, renamed.head, { git: args => execFileSync("git", args, { cwd: renamed.root, encoding: "utf8" }) }).sort(),
      ["docs/x.md", "scripts/x.md"]);
    assert.equal(cli(renamed.root, ["--base", renamed.base, "--head", renamed.head]), "heavy");
  } finally { renamed.cleanup(); }
});

test("the CLI fails closed: empty diff, bad refs, bad arguments and git trouble are heavy", () => {
  const empty = repository({});
  try {
    assert.equal(cli(empty.root, ["--base", empty.base, "--head", empty.head]), "heavy", "empty diff");
    assert.equal(cli(empty.root, ["--base", "0".repeat(40), "--head", empty.head]), "heavy", "unknown base");
    assert.equal(cli(empty.root, ["--base", "no-such-ref", "--head", empty.head]), "heavy", "bad base ref");
    assert.equal(cli(empty.root, ["--base", "--output=/tmp/x", "--head", empty.head]), "heavy", "option-like ref");
    assert.equal(cli(empty.root, ["--base", empty.base + "..x", "--head", empty.head]), "heavy", "range-like ref");
    assert.equal(cli(empty.root, ["--base", "", "--head", empty.head]), "heavy", "empty ref");
    assert.equal(cli(empty.root, ["--head", empty.head, "--base", empty.base]), "heavy", "arguments out of order");
    assert.equal(cli(empty.root, []), "heavy", "no arguments");
  } finally { empty.cleanup(); }
  const outside = mkdtempSync(join(tmpdir(), "bark-ci-tier-nogit.synthetic."));
  try {
    assert.equal(cli(outside, ["--base", "a".repeat(40), "--head", "b".repeat(40)]), "heavy", "not a repository");
  } finally { rmSync(outside, { recursive: true, force: true }); }
  const fake = output => ({ git: () => output });
  for (const output of ["docs/foo.md", "docs/foo.md\0\0", "\0", "docs/a.md\ndocs/b.md\0", Buffer.from("docs/foo.md\0"), undefined]) {
    assert.equal(classifyRange(["--base", "a", "--head", "b"], fake(output)).tier, "heavy", JSON.stringify(String(output)));
  }
  assert.equal(classifyRange(["--base", "a", "--head", "b"], { git: () => { throw new Error("fatal: bad object\nmore"); } }).reason,
    "cannot list changed files: fatal: bad object");
  assert.equal(classifyRange(["--base", "a", "--head", "b"], fake("docs/foo.md\0README.md\0")).tier, "light");
});

test("CI result: each tier needs its jobs, and no job may fail or be cancelled", () => {
  const all = (tier, results = {}) => ["tier=" + tier, ...["changes", "light", "build", "unit", "system", "shards", "gates"]
    .map(job => job + "=" + (results[job] ?? "success"))];
  assert.deepEqual(REQUIRED_BY_TIER, { light: ["changes", "light"], heavy: ["changes", "build", "shards", "gates"], full: ["changes", "build", "system", "shards", "gates", "unit"] });
  for (const tier of ["light", "heavy", "full"]) assert.equal(evaluateResult(all(tier)).ok, true, tier);
  // Jobs a tier does not need may be skipped, but never failed or cancelled.
  assert.equal(evaluateResult(all("light", { build: "skipped", unit: "skipped", system: "skipped", shards: "skipped", gates: "skipped" })).ok, true);
  assert.equal(evaluateResult(all("heavy", { light: "skipped", unit: "skipped", system: "skipped" })).ok, true);
  assert.equal(evaluateResult(all("light", { gates: "failure" })).ok, false);
  assert.equal(evaluateResult(all("heavy", { light: "cancelled" })).ok, false);
  for (const [tier, job] of [["light", "light"], ["light", "changes"], ["heavy", "build"], ["heavy", "shards"], ["heavy", "gates"], ["full", "system"], ["full", "unit"]]) {
    for (const value of ["failure", "cancelled", "skipped", ""]) assert.equal(evaluateResult(all(tier, { [job]: value })).ok, false, tier + " " + job + "=" + value);
  }
  for (const tier of ["", "medium", "LIGHT"]) assert.equal(evaluateResult(all(tier)).ok, false, "tier " + JSON.stringify(tier));
  assert.equal(evaluateResult(all("light").slice(0, -1)).ok, false, "missing job");
  assert.equal(evaluateResult([...all("light"), "gates=success"]).ok, false, "duplicate job");
  assert.equal(evaluateResult([...all("light"), "extra=success"]).ok, false, "unknown job");
  assert.equal(evaluateResult([...all("light"), "--force"]).ok, false, "stray argument");
  const { lines } = evaluateResult(all("heavy", { light: "skipped" }));
  assert.deepEqual(lines, ["tier: heavy", "changes: success", "light: skipped", "build: success", "unit: success", "system: success", "shards: success", "gates: success"]);
  const run = spawnSync(process.execPath, [CLASSIFIER, "--result", ...all("full", { unit: "failure" })], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /^tier: full\n[\s\S]*unit: failure\n[\s\S]*CI result: FAIL\n$/);
  assert.match(run.stderr, /CI result: unit failure/);
  const pass = spawnSync(process.execPath, [CLASSIFIER, "--result", ...all("light", { build: "skipped" })], { encoding: "utf8" });
  assert.equal(pass.status, 0);
  assert.match(pass.stdout, /CI result: pass\n$/);
});

// w13-12: ways a malformed input could still have reached `tier=light` or a passing CI result.
const RESULT_ARGS = Object.freeze(["changes", "light", "build", "unit", "system", "shards", "gates"]);
const resultArgs = (tier, results = {}) => ["tier=" + tier, ...RESULT_ARGS.map(job => job + "=" + (results[job] ?? "success"))];

test("classify: a hole, a non-string or an anomalous path anywhere in the list is heavy", () => {
  const holed = ["docs/foo.md", "docs/bar.md"];
  delete holed[1];
  for (const files of [holed, new Array(1), [undefined], [null], [["docs/foo.md"]], [{ toString: () => "docs/foo.md" }], "docs/foo.md", { 0: "docs/foo.md", length: 1 }]) {
    assert.equal(classify(files).tier, "heavy");
  }
  for (const path of [
    "docs/../docs/foo.md", "docs/x/../../scripts/x.md", "../docs/foo.md", "docs/..", "docs/./foo.md", "docs\\..\\x.md", "docs/%2e%2e/x.md",
    "docs/foo.md\0", "docs/\0foo.md", "docs/a\tb.md", "docs/a\rb.md", "docs/a\u001bb.md", "docs/a\u007fb.md", "docs/a\u0085b.md",
    "docs/a\u202eb.md", "docs/a\u200bb.md", "docs/\uff0e\uff0e/x.md", "docs/{a => b}.md", "R100\tdocs/a.md", "docs/" + "a".repeat(4096) + ".md",
  ]) {
    for (const files of [[path], ["docs/foo.md", path], [path, "docs/foo.md"]]) assert.equal(classify(files).tier, "heavy", JSON.stringify(path.slice(0, 40)));
  }
});

test("excluded folders and heavy-read docs stay heavy in any letter case", () => {
  for (const prefix of LIGHT_EXCLUDED_PREFIXES) assert.equal(lightEligible("docs/" + prefix.slice(5).toUpperCase() + "x.md"), false, prefix);
  for (const entry of HEAVY_READ_DOCS) {
    const path = entry.endsWith("/") ? entry + "any.md" : entry;
    assert.equal(lightEligible("docs/" + path.slice(5, -3).toUpperCase() + ".md"), false, entry);
  }
  assert.equal(lightEligible("docs/x/Protected-Changes.md"), false);
  // The rule only folds case for the exclusions; ordinary upper-case names stay light.
  assert.equal(lightEligible("docs/bark/context/STATE.md"), true);
});

test("a control character in any listed name is a parse failure, whatever its neighbours", () => {
  for (const code of [...Array(0x20).keys()].slice(1).concat(0x7f, 0x85)) {
    const { tier, reason } = classifyRange(["--base", "a", "--head", "b"], { git: () => "docs/foo.md\0docs/a" + String.fromCharCode(code) + ".md\0" });
    assert.deepEqual([tier, reason], ["heavy", "cannot list changed files: git diff output could not be parsed"], "code " + code);
  }
});

test("classifyRange: every argument list but the exact one is heavy, and git never runs for it", () => {
  const ran = [];
  const options = { git: args => { ran.push(args); return "docs/foo.md\0"; } };
  for (const args of [undefined, null, "--base a --head b", [], ["--base", "a"], ["--base", "a", "--head"], ["--base", "a", "--head", "b", "c"],
    ["--base=a", "--head=b"], ["--base", "a", "--base", "b"], ["--BASE", "a", "--head", "b"], ["--base", "a", "--head", undefined],
    ["--base", ["a"], "--head", "b"], ["--base", "a\0", "--head", "b"], ["--base", "a\n", "--head", "b"], ["--base", "a b", "--head", "b"],
    ["--base", "a..b", "--head", "b"], ["--base", "a", "--head", "-b"], ["--base", "a^", "--head", "b"], ["--base", "a", "--head", "b:docs"],
    ["--base", "a", "--head", "b".repeat(201)]]) {
    assert.equal(classifyRange(args, options).tier, "heavy", JSON.stringify(args));
  }
  assert.deepEqual(ran, []);
  assert.equal(classifyRange(["--base", "a", "--head", "b"], options).tier, "light");
  assert.deepEqual(ran, [["--no-lazy-fetch", "-c", "protocol.allow=never", "diff", "--name-only", "-z", "--no-renames", "--no-relative", "--ignore-submodules=none", "a...b", "--"]]);
});

test("a move between a heavy and a light folder is heavy both ways, also when Git is set to detect renames", () => {
  const text = "same content\n".repeat(20);
  for (const [from, to] of [["scripts/moved.md", "docs/moved.md"], ["docs/moved.md", "scripts/moved.md"], ["docs/audit/moved.md", "docs/moved.md"],
    ["docs/moved.md", "docs/audit/moved.md"], ["docs/moved.md", "docs/moved.json"], ["docs/moved.md", "docs/recon/moved.md"]]) {
    const repo = repository({ [to]: text }, { remove: [from], base: { "docs/base.md": "base\n", [from]: text } });
    try {
      execFileSync("git", ["config", "diff.renames", "copies"], { cwd: repo.root });
      assert.equal(cli(repo.root, ["--base", repo.base, "--head", repo.head]), "heavy", from + " to " + to);
    } finally { repo.cleanup(); }
  }
  // Control: the same move inside the light area stays light.
  const light = repository({ "docs/new.md": text }, { remove: ["docs/moved.md"], base: { "docs/moved.md": text } });
  try {
    assert.equal(cli(light.root, ["--base", light.base, "--head", light.head]), "light");
  } finally { light.cleanup(); }
});

test("Git settings cannot hide a heavy path from the list", () => {
  const relative = repository({ "docs/foo.md": "light\n", "scripts/z.mjs": "heavy\n" });
  try {
    execFileSync("git", ["config", "diff.relative", "true"], { cwd: relative.root });
    assert.equal(cli(join(relative.root, "docs"), ["--base", relative.base, "--head", relative.head]), "heavy", "diff.relative");
  } finally { relative.cleanup(); }
  const modules = repository({}, { base: { "docs/base.md": "base\n", ".gitmodules": "[submodule \"v\"]\n\tpath = v\n\turl = ./v\n\tignore = all\n" } });
  try {
    const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=synthetic",
      "-c", "user.email=synthetic@example.invalid", ...args], { cwd: modules.root, encoding: "utf8", stdio: "pipe" }).trim();
    const pin = digit => git("update-index", "--add", "--cacheinfo", "160000," + digit.repeat(40) + ",v");
    pin("1");
    git("commit", "--quiet", "-m", "synthetic pointer");
    const base = git("rev-parse", "HEAD");
    writeFileSync(join(modules.root, "docs/base.md"), "changed\n");
    git("add", "docs/base.md");
    pin("2");
    git("commit", "--quiet", "-m", "synthetic pointer move");
    assert.equal(cli(modules.root, ["--base", base, "--head", git("rev-parse", "HEAD")]), "heavy", "ignored submodule");
  } finally { modules.cleanup(); }
});

test("a partial clone with missing objects is heavy and fetches nothing", () => {
  // The promisor remote is a local folder, so even the control fetch below stays on this machine.
  const origin = repository({ "docs/foo.md": "light\n" });
  const clones = mkdtempSync(join(tmpdir(), "bark-ci-tier-partial.synthetic."));
  try {
    const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" });
    git(origin.root, "config", "uploadpack.allowFilter", "true");
    git(origin.root, "config", "uploadpack.allowAnySHA1InWant", "true");
    const clone = name => {
      git(clones, "clone", "--quiet", "--no-checkout", "--filter=tree:0", pathToFileURL(origin.root).href, name);
      // The clone itself allows the transport, so only the classifier's own options can stop the fetch.
      git(join(clones, name), "config", "protocol.file.allow", "always");
      return join(clones, name);
    };
    const missing = root => git(root, "rev-list", "--objects", "--all", "--missing=print").split("\n").filter(line => line.startsWith("?")).length;
    const range = ["--base", origin.base, "--head", origin.head];
    const partial = clone("partial");
    const before = missing(partial);
    assert.ok(before > 0, "the clone lacks objects");
    assert.equal(cli(partial, range), "heavy");
    assert.equal(missing(partial), before, "nothing was fetched");
    // Control: plain Git fetches the trees by itself, and with them present the same range is light.
    const control = clone("control");
    assert.equal(git(control, "diff", "--name-only", origin.base + "..." + origin.head), "docs/foo.md\n");
    assert.equal(cli(control, range), "light");
  } finally {
    rmSync(clones, { recursive: true, force: true });
    origin.cleanup();
  }
});

test("CI result: a job result GitHub never gives fails every tier, required or not", () => {
  for (const tier of ["light", "heavy", "full"]) {
    for (const job of RESULT_ARGS) {
      for (const value of ["", "neutral", "succes", "pending", "constructor"]) {
        const { ok, problems } = evaluateResult(resultArgs(tier, { [job]: value }));
        assert.equal(ok, false, tier + " " + job + "=" + value);
        assert.ok(problems.includes(job + " has the unknown result " + JSON.stringify(value)), problems.join("; "));
      }
      assert.equal(evaluateResult(resultArgs(tier).filter(arg => !arg.startsWith(job + "="))).ok, false, tier + " without " + job);
      const skipped = evaluateResult(resultArgs(tier, { [job]: "skipped" })).ok;
      assert.equal(skipped, !REQUIRED_BY_TIER[tier].includes(job), tier + " " + job + "=skipped");
      for (const value of ["failure", "cancelled"]) assert.equal(evaluateResult(resultArgs(tier, { [job]: value })).ok, false, tier + " " + job + "=" + value);
    }
  }
  for (const args of [undefined, null, "tier=light", [], [["tier=light"], ...resultArgs("light").slice(1)], [...resultArgs("light"), undefined],
    resultArgs("light").slice(1), [...resultArgs("light"), "tier=light"], resultArgs("constructor"), resultArgs("light", { light: "success\n" }),
    resultArgs("light", { light: "SUCCESS" }), resultArgs("light", { light: "success=success" })]) {
    assert.equal(evaluateResult(args).ok, false, JSON.stringify(args));
  }
});

test("the CLI never answers a malformed CI result call with exit 0", () => {
  const good = resultArgs("light");
  const run = (args, script = CLASSIFIER) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  for (const args of [good, [...good, "--result"], ["--results", ...good], ["--result=" + good[0], ...good.slice(1)], ["--result", "--result", ...good],
    ["--result"], ["", "--result", ...good], ["--result", good.join(" ")], ["gates=success"]]) {
    const { status, stdout } = run(args);
    assert.equal(status, 1, JSON.stringify(args));
    assert.match(stdout, /CI result: FAIL\n$/);
    assert.doesNotMatch(stdout, /^tier=|CI result: pass/m);
  }
  assert.match(run(good).stderr, /CI result: --result must be the first argument/);
  // A classification call keeps its exit 0 and heavy answer even when a value looks like a result.
  assert.equal(isResultCall(["--base", "--result", "--head", "tier=light"]), false);
  assert.equal(cli(tmpdir(), ["--base", "--result", "--head", "tier=light"]), "heavy");
  // Through a symlink the script must still run: doing nothing would exit 0.
  const root = mkdtempSync(join(tmpdir(), "bark-ci-tier-link.synthetic."));
  try {
    const link = join(root, "linked.mjs");
    symlinkSync(CLASSIFIER, link);
    assert.equal(run(["--result", ...resultArgs("heavy", { gates: "failure" })], link).status, 1);
    assert.equal(run(["--result", ...good], link).status, 0);
    assert.equal(run([], link).stdout, "tier=heavy\n");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
