// synthetic: true
// Conflict-free registers (docs-registers-conflict-free): the per-package fragments in
// docs/registers.d/, the pull request and main modes of the index and counts gates, and
// scripts/registers-refresh.mjs, exercised on a throwaway Git repository under the temp folder
// that copies only the files the generators read. Nothing here writes to the checkout.
//
// Usage: node --test scripts/registers-fragments.synthetic.test.mjs
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { modeFlag, registersMode, resetRegistersCache, runCountsCli } from "./counts.mjs";
import { runIndexCli } from "./index.mjs";
import { runRefreshCli } from "./registers-refresh.mjs";

const SOURCE = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPTS = join(SOURCE, "scripts");
const INPUTS = ["README.md", "docs/claims.json", "docs/audit/protected-regions.json", "docs/frontier-todos.md",
  "docs/package-index.md", "docs/e2e-golden.json", "docs/research/bark-map.md", "docs/architecture.md",
  "docs/state-of-the-project.md", "docs/surfaces.json", "docs/registers.d/README.md"];
// The packages the cases edit, plus integration, whose system tests the counts gate counts. apps/web and its fragment stay in, so application-path validation is exercised. Every generator call reads
// all the packages it is given, so the other 60-odd made this the slowest test file; the index gate renders them all.
const PACKAGES = ["alerts", "api", "integration", "solana"];
let root;

// Only the trunk ref is set; the pull request base defaults to it (BARK_COMMIT_SCOPE_BASE unset).
const baseEnv = (trunk = "main") => ({ PATH: process.env.PATH, BARK_BASE_REF: trunk });
const IDENTITY = ["-c", "user.name=synthetic", "-c", "user.email=synthetic@example.invalid", "-c", "commit.gpgsign=false"];

function git(...args) {
  const run = spawnSync("git", [...IDENTITY, ...args], { cwd: root, env: baseEnv(), encoding: "utf8" });
  return { status: run.status, output: (run.stdout ?? "") + (run.stderr ?? "") };
}

function gitOk(...args) {
  const run = git(...args);
  assert.equal(run.status, 0, "git " + args.join(" ") + ": " + run.output);
  return run.output;
}

function captureCli(run) {
  let stdout = "";
  let stderr = "";
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args) => { stdout += args.map(String).join(" ") + "\n"; };
  console.error = (...args) => { stderr += args.map(String).join(" ") + "\n"; };
  try {
    const status = run({
      stdout: { write(chunk) { stdout += chunk; return true; } },
      stderr: { write(chunk) { stderr += chunk; return true; } },
    });
    return { status, output: stdout + stderr };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

// In-process gate checks against the synthetic repository. Matrix cases use this path.
function scriptInProcess(name, args = [], trunk = "main", extraEnv = {}) {
  resetRegistersCache();
  const env = { ...baseEnv(trunk), ...extraEnv };
  const io = { root, argv: args, env };
  if (name === "index.mjs") return captureCli(writers => runIndexCli({ ...io, ...writers }));
  if (name === "counts.mjs") return captureCli(writers => runCountsCli({ ...io, ...writers }));
  if (name === "registers-refresh.mjs") return captureCli(writers => runRefreshCli({ root, argv: args, ...writers }));
  throw new Error("unknown registers script " + name);
}

// Real subprocess CLI smoke: entrypoint, argv parsing and exit-code wiring.
function scriptSpawn(name, args = [], trunk = "main", extraEnv = {}) {
  const run = spawnSync(process.execPath, [join(SCRIPTS, name), ...args],
    { cwd: root, env: { ...baseEnv(trunk), ...extraEnv }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { status: run.status, output: (run.stdout ?? "") + (run.stderr ?? "") };
}

// Runs a gate against the synthetic repository. `spawn: true` keeps a real CLI smoke.
function script(name, args = [], trunk = "main", extraEnv = {}, spawn = false) {
  return spawn ? scriptSpawn(name, args, trunk, extraEnv) : scriptInProcess(name, args, trunk, extraEnv);
}

const changedPaths = () => gitOk("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean).map(line => line.slice(3)).sort();

function addTest(pkg) {
  const dir = join(root, "packages", pkg, "test");
  const file = readdirSync(dir).filter(name => name.endsWith(".test.ts")).sort()[0];
  appendFileSync(join(dir, file), "\ntest(\"synthetic registers case " + pkg + "\", () => {});\n");
  return "packages/" + pkg + "/test/" + file;
}

function pullRequest(branch, pkg) {
  gitOk("checkout", "-q", "-b", branch, "main");
  const file = addTest(pkg);
  const written = script("index.mjs");
  assert.equal(written.status, 0, written.output);
  assert.match(written.output, /wrote the fragments only/);
  assert.deepEqual(changedPaths(), ["docs/registers.d/" + pkg + ".json", file].sort());
  gitOk("add", "-A");
  gitOk("commit", "-q", "-m", "synthetic pull request " + pkg);
}

function restore() {
  gitOk("checkout", "-q", "--", ".");
  gitOk("clean", "-q", "-fd");
}

before(() => {
  root = mkdtempSync(join(tmpdir(), "registers-fragments-"));
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--",
    ...PACKAGES.flatMap(name => ["packages/" + name, "docs/registers.d/" + name + ".json"]),
    "apps/web", "docs/registers.d/web.json"],
    { cwd: SOURCE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout.split("\0").filter(Boolean);
  for (const path of [...new Set([...listed, ...INPUTS])]) {
    if (!existsSync(join(SOURCE, path))) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    copyFileSync(join(SOURCE, path), join(root, path));
  }
  gitOk("init", "-q", "-b", "main");
  // Make the copy a current main whatever state the checkout is in: fragments from the source,
  // aggregates from the fragments.
  const generated = script("index.mjs", ["--mode=main"]);
  assert.equal(generated.status, 0, generated.output);
  gitOk("add", "-A");
  gitOk("commit", "-q", "-m", "synthetic main");
});

after(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

test("rendering the aggregates from the fragments on main is byte-identical", () => {
  const check = script("registers-refresh.mjs", ["--check"], "main", {}, true);
  assert.equal(check.status, 0, check.output);
  const write = script("registers-refresh.mjs");
  assert.equal(write.status, 0, write.output);
  assert.match(write.output, /nothing written/);
  assert.deepEqual(changedPaths(), []);
  for (const gate of ["index.mjs", "counts.mjs"]) {
    const run = script(gate, ["--check"], "main", {}, gate === "index.mjs");
    assert.equal(run.status, 0, gate + ": " + run.output);
    assert.match(run.output, gate === "index.mjs" ? /main mode/ : /counts ok/);
  }
});

test("a pull request that adds a test changes only its fragment and passes", () => {
  pullRequest("pr-alerts", "alerts");
  pullRequest("pr-api", "api");
  for (const branch of ["pr-alerts", "pr-api"]) {
    gitOk("checkout", "-q", branch);
    assert.equal(registersMode({ root, env: baseEnv() }), "pr");
    for (const gate of ["index.mjs", "counts.mjs"]) {
      const run = script(gate, ["--check"]);
      assert.equal(run.status, 0, branch + " " + gate + ": " + run.output);
    }
    // The same branch would fail main mode: its aggregates are stale on purpose.
    assert.notEqual(script("index.mjs", ["--check", "--mode=main"]).status, 0);
  }
});

test("two pull requests on different packages merge in either order", () => {
  const rendered = [];
  for (const [branch, order] of [["merged-1", ["pr-alerts", "pr-api"]], ["merged-2", ["pr-api", "pr-alerts"]]]) {
    gitOk("checkout", "-q", "-b", branch, "main");
    for (const pr of order) gitOk("merge", "-q", "--no-ff", "--no-edit", pr);
    // Main mode after the merges: fragments current, aggregates stale until the refresh.
    const index = script("index.mjs", ["--check", "--mode=main"]);
    assert.notEqual(index.status, 0);
    assert.match(index.output, /docs\/package-index\.md is stale/);
    assert.match(index.output, /README\.md package table is stale|README\.md has stale counts/);
    assert.doesNotMatch(index.output, /registers\.d/);
    const counts = script("counts.mjs", ["--check", "--mode=main"]);
    assert.notEqual(counts.status, 0);
    assert.match(counts.output, /README\.md has stale counts/);
    assert.notEqual(script("registers-refresh.mjs", ["--check"]).status, 0);
    const refresh = script("registers-refresh.mjs");
    assert.equal(refresh.status, 0, refresh.output);
    assert.ok(changedPaths().every(path => ["README.md", "docs/package-index.md", "docs/architecture.md",
      "docs/state-of-the-project.md", "docs/research/bark-map.md"].includes(path)), changedPaths().join(", "));
    for (const gate of ["index.mjs", "counts.mjs", "registers-refresh.mjs"]) {
      const run = script(gate, ["--check", ...(gate === "registers-refresh.mjs" ? [] : ["--mode=main"])]);
      assert.equal(run.status, 0, branch + " " + gate + ": " + run.output);
    }
    rendered.push(["README.md", "docs/package-index.md", "docs/state-of-the-project.md"].map(path => readFileSync(join(root, path), "utf8")));
    restore();
  }
  assert.deepEqual(rendered[0], rendered[1]);
});

test("a pull request that edits an aggregate's generated part fails naming the fragment", () => {
  gitOk("checkout", "-q", "pr-alerts");
  // The old habit: regenerate and commit the aggregates on the branch.
  assert.equal(script("index.mjs", ["--mode=main"]).status, 0);
  const index = script("index.mjs", ["--check"]);
  assert.notEqual(index.status, 0);
  assert.match(index.output, /docs\/package-index\.md is stale: this pull request changes a generated part/);
  assert.match(index.output, /refreshed nightly on main/);
  const counts = script("counts.mjs", ["--check"]);
  assert.notEqual(counts.status, 0);
  assert.match(counts.output, /README\.md has stale counts: this pull request changes a generated part/);
  assert.match(counts.output, /refreshed nightly on main/);
  restore();

  // A hand edit of the README package table on a branch that changed no fragment.
  gitOk("checkout", "-q", "-b", "pr-hand-edit", "main");
  const readme = readFileSync(join(root, "README.md"), "utf8");
  writeFileSync(join(root, "README.md"), readme.replace("| [@bark/solana](packages/solana) |", "| [@bark/solana](packages/solana) | hand-edited |"));
  const hand = script("index.mjs", ["--check"]);
  assert.notEqual(hand.status, 0);
  assert.match(hand.output, /README\.md package table is stale: this pull request changes a generated part/);
  assert.match(hand.output, /refreshed nightly on main/);
  restore();

  // Prose outside the generated parts stays the pull request's to change.
  writeFileSync(join(root, "docs/architecture.md"), readFileSync(join(root, "docs/architecture.md"), "utf8") + "\nSynthetic prose.\n");
  for (const gate of ["index.mjs", "counts.mjs"]) assert.equal(script(gate, ["--check"]).status, 0, gate);
  restore();
});

test("a pure refresh pull request passes and a mixed one fails", () => {
  gitOk("checkout", "-q", "-b", "stale-main", "main");
  gitOk("merge", "-q", "--no-ff", "--no-edit", "pr-alerts");
  gitOk("checkout", "-q", "-b", "refresh", "stale-main");
  assert.equal(script("registers-refresh.mjs").status, 0);
  gitOk("commit", "-q", "-am", "synthetic refresh");
  for (const gate of ["index.mjs", "counts.mjs"]) {
    const run = script(gate, ["--check"], "stale-main");
    assert.equal(run.status, 0, gate + ": " + run.output);
  }
  // The same refresh with a package change in it is no longer a pure refresh.
  addTest("api");
  assert.equal(script("index.mjs", ["--mode=pr"], "stale-main").status, 0);
  const mixed = script("index.mjs", ["--check"], "stale-main");
  assert.notEqual(mixed.status, 0);
  assert.match(mixed.output, /refreshed nightly on main/);
  restore();
});

test("a refresh pull request that also updates stale fragments passes; any other path in it still fails", () => {
  // Zero-Waste: pull requests merge without their fragment, so the next refresh changes docs/registers.d/ too.
  gitOk("checkout", "-q", "-b", "stale-fragments-main", "main");
  addTest("api");
  // The fragment of a removed package: the refresh deletes it, and that deletion is also a changed path of the branch.
  copyFileSync(join(root, "docs/registers.d/api.json"), join(root, "docs/registers.d/zz-gone.json"));
  gitOk("add", "-A");
  gitOk("commit", "-q", "-m", "synthetic merge without its fragment");
  const stale = script("registers-refresh.mjs", ["--check"]);
  assert.notEqual(stale.status, 0);
  assert.match(stale.output, /docs\/registers\.d\/api\.json is stale/);

  gitOk("checkout", "-q", "-b", "refresh-fragments", "stale-fragments-main");
  const refresh = script("registers-refresh.mjs");
  assert.equal(refresh.status, 0, refresh.output);
  const changed = changedPaths();
  for (const path of ["docs/registers.d/api.json", "docs/registers.d/zz-gone.json", "README.md"]) assert.ok(changed.includes(path), changed.join(", "));
  gitOk("commit", "-q", "-am", "synthetic refresh with fragments");
  for (const gate of ["index.mjs", "counts.mjs"]) {
    const run = script(gate, ["--check"], "stale-fragments-main");
    assert.equal(run.status, 0, gate + ": " + run.output);
  }

  // Neither the folder's prose, nor a name index.mjs never writes, nor a package change is part of a refresh.
  const stray = path => () => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), "{}\n");
  };
  for (const [name, mutate] of [
    ["folder prose", () => appendFileSync(join(root, "docs/registers.d/README.md"), "\nSynthetic prose.\n")],
    ["nested file", stray("docs/registers.d/nested/api.json")],
    ["other name", stray("docs/registers.d/api.json.bak")],
    ["same name elsewhere", stray("other/docs/registers.d/api.json")],
    ["package change", () => addTest("alerts")],
  ]) {
    mutate();
    for (const gate of ["index.mjs", "counts.mjs"]) {
      const run = script(gate, ["--check"], "stale-fragments-main");
      assert.notEqual(run.status, 0, name + ": " + gate);
      assert.match(run.output, /refreshed nightly on main/, name + ": " + gate);
    }
    restore();
  }

  // Fragments in the refresh do not excuse a stale or hand-edited aggregate.
  const readme = readFileSync(join(root, "README.md"), "utf8");
  writeFileSync(join(root, "README.md"), readme.replace(/All (\d+) tests run offline/, (_, n) => "All " + (Number(n) + 1) + " tests run offline"));
  const wrong = script("counts.mjs", ["--check"], "stale-fragments-main");
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.output, /README\.md has stale counts: this pull request changes a generated part/);
  restore();
});

test("main mode catches a stale fragment, a missing fragment and a hand-edited aggregate", () => {
  gitOk("checkout", "-q", "main");
  const mutations = [
    ["stale fragment", () => {
      const path = join(root, "docs/registers.d/alerts.json");
      const fragment = JSON.parse(readFileSync(path, "utf8"));
      fragment.tests += 1;
      writeFileSync(path, JSON.stringify(fragment, null, 2) + "\n");
    }, /docs\/registers\.d\/alerts\.json is stale/],
    ["missing fragment", () => rmSync(join(root, "docs/registers.d/api.json")), /docs\/registers\.d\/api\.json is missing/],
    ["left-over fragment", () => writeFileSync(join(root, "docs/registers.d/zz-gone.json"),
      readFileSync(join(root, "docs/registers.d/api.json"), "utf8").replace("packages/api", "packages/zz-gone")),
    /docs\/registers\.d\/zz-gone\.json has no package/],
    ["stray file", () => writeFileSync(join(root, "docs/registers.d/notes.txt"), "x\n"), /notes\.txt is not a package fragment/],
    ["malformed fragment", () => writeFileSync(join(root, "docs/registers.d/api.json"), "{}\n"), /docs\/registers\.d\/api\.json is malformed/],
    ["hand-edited package index", () => appendFileSync(join(root, "docs/package-index.md"), "\n| fake-package | 99 |\n"), /docs\/package-index\.md is stale/],
    ["hand-edited README table", () => writeFileSync(join(root, "README.md"), readFileSync(join(root, "README.md"), "utf8")
      .replace("| [@bark/solana](packages/solana) |", "| [@bark/solana](packages/solana) | hand-edited |")), /README\.md package table is stale/],
  ];
  for (const [name, mutate, expected] of mutations) {
    mutate();
    const modes = name.includes("hand-edited") ? ["main", "pr"] : ["main"];
    for (const mode of modes) {
      const run = script("index.mjs", ["--check", "--mode=" + mode]);
      assert.notEqual(run.status, 0, name + " (" + mode + ") was not caught");
      assert.match(run.output, expected, name + " (" + mode + ")");
    }
    restore();
  }
  // Zero-Waste: PR mode computes fragments in memory; adding a test without touching docs/registers.d/*.json passes.
  gitOk("checkout", "-q", "-b", "pr-in-memory", "main");
  addTest("api");
  assert.equal(script("index.mjs", ["--check", "--mode=pr"]).status, 0, "PR --check must compute fragments in memory");
  assert.equal(script("counts.mjs", ["--check", "--mode=pr"]).status, 0, "PR counts --check must pass without fragment commit");
  restore();
  gitOk("checkout", "-q", "main");
  const readme = readFileSync(join(root, "README.md"), "utf8");
  writeFileSync(join(root, "README.md"), readme.replace(/All (\d+) tests run offline/, (_, n) => "All " + (Number(n) + 1) + " tests run offline"));
  const counts = script("counts.mjs", ["--check", "--mode=main"]);
  assert.notEqual(counts.status, 0);
  assert.match(counts.output, /README\.md has stale counts; run node scripts\/counts\.mjs --write/);
  assert.notEqual(script("registers-refresh.mjs", ["--check"]).status, 0);
  restore();
});

test("the mode follows the flag, the branch and the trunk", () => {
  assert.equal(registersMode({ root, env: baseEnv(), mode: "pr" }), "pr");
  assert.equal(registersMode({ root, env: baseEnv(), mode: "main" }), "main");
  assert.throws(() => registersMode({ root, env: baseEnv(), mode: "loose" }), /must be pr or main/);
  assert.equal(modeFlag(["--check", "--mode=pr"]).mode, "pr");
  assert.deepEqual(modeFlag(["--check"]), { mode: undefined, rest: ["--check"] });
  assert.throws(() => modeFlag(["--mode=loose"]), /--mode=pr or --mode=main/);
  assert.throws(() => modeFlag(["--mode=pr", "--mode=main"]), /once/);
  assert.equal(script("index.mjs", ["--check", "--mode=loose"], "main", {}, true).status, 2);
  assert.equal(script("counts.mjs", ["--check", "--mode"]).status, 2);
  gitOk("checkout", "-q", "main");
  assert.equal(registersMode({ root, env: baseEnv() }), "main");
  gitOk("checkout", "-q", "pr-api");
  assert.equal(registersMode({ root, env: baseEnv() }), "pr");
  // CI checks out the event commit detached: a pull request's commit is off the trunk.
  gitOk("checkout", "-q", "--detach", "pr-api");
  assert.equal(registersMode({ root, env: baseEnv() }), "pr");
  gitOk("checkout", "-q", "--detach", "main");
  assert.equal(registersMode({ root, env: baseEnv() }), "main");
  assert.equal(registersMode({ root, env: baseEnv("no-such-ref") }), "main");
  const bare = mkdtempSync(join(tmpdir(), "registers-no-git-"));
  try {
    assert.equal(registersMode({ root: bare, env: {} }), "main");
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});


test("push-to-main emits a non-failing registers-drift notice for package-derived aggregates only", () => {
  gitOk("checkout", "-q", "main");
  // Create a stale aggregate state on main by adding a test and updating only the fragment.
  const testFile = addTest("api");
  const fragOnly = script("index.mjs", ["--mode=pr"]);
  assert.equal(fragOnly.status, 0, fragOnly.output);

  const runWithEnv = (name, args, extraEnv) => script(name, args, "main", extraEnv);

  try {
    const pushEnv = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main" };
    // Push to main: package-derived aggregate drift is a non-failing notice.
    const idxPush = runWithEnv("index.mjs", ["--check"], pushEnv);
    assert.equal(idxPush.status, 0, idxPush.output);
    assert.match(idxPush.output, /registers-drift notice \(push to main\)/);
    const cntPush = runWithEnv("counts.mjs", ["--check"], pushEnv);
    assert.equal(cntPush.status, 0, cntPush.output);
    assert.match(cntPush.output, /registers-drift notice \(push to main\)/);

    // Strict gates stay hard-failing: explicit --mode=main, registers-refresh --check, workflow_dispatch.
    assert.notEqual(runWithEnv("index.mjs", ["--check", "--mode=main"], pushEnv).status, 0);
    assert.notEqual(runWithEnv("counts.mjs", ["--check", "--mode=main"], pushEnv).status, 0);
    assert.notEqual(runWithEnv("registers-refresh.mjs", ["--check"], pushEnv).status, 0);
    assert.notEqual(runWithEnv("index.mjs", ["--check"], { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main" }).status, 0);

    // Non-package count drift still hard-fails even on push to main.
    const mapPath = join(root, "docs/research/bark-map.md");
    const origMap = readFileSync(mapPath, "utf8");
    writeFileSync(mapPath, origMap.replace(/All (\d+) findings with the chapter/, (_, n) => "All " + (Number(n) + 1) + " findings with the chapter"));
    const nonPkgFail = runWithEnv("counts.mjs", ["--check"], pushEnv);
    assert.notEqual(nonPkgFail.status, 0, "non-package count drift must still fail on push to main");
    writeFileSync(mapPath, origMap);

    // Zero-Waste: fragment staleness on push to main emits a non-failing notice; strict main & registers-refresh --check still fail.
    addTest("api");
    const fragNotice = runWithEnv("index.mjs", ["--check"], pushEnv);
    assert.equal(fragNotice.status, 0, "fragment drift on push to main must be notice-only: " + fragNotice.output);
    assert.match(fragNotice.output, /registers-drift notice \(push to main\): docs\/registers\.d\/api\.json is stale/);
    assert.notEqual(runWithEnv("index.mjs", ["--check", "--mode=main"], pushEnv).status, 0);
    assert.notEqual(runWithEnv("registers-refresh.mjs", ["--check"], pushEnv).status, 0);
  } finally {
    gitOk("checkout", "-q", "--", testFile, "docs/registers.d/api.json", "docs/research/bark-map.md");
  }
});

test("the nightly schedule reports register drift as a notice; dispatch, another ref and real errors stay strict", () => {
  gitOk("checkout", "-q", "main");
  const nightly = { GITHUB_EVENT_NAME: "schedule", GITHUB_REF: "refs/heads/main" };
  addTest("api"); // merged without a refresh: the fragment and the aggregates are both stale
  try {
    // The exact pretest command, as a real process: exit 0 lets npm test reach its tests.
    const pretest = script("index.mjs", ["--check"], "main", nightly, true);
    assert.equal(pretest.status, 0, pretest.output);
    assert.match(pretest.output, /registers-drift notice .*docs\/registers\.d\/api\.json is stale/);
    const counts = script("counts.mjs", ["--check"], "main", nightly);
    assert.equal(counts.status, 0, counts.output);
    assert.match(counts.output, /registers-drift notice .*README\.md has stale package-derived counts/);

    for (const gate of ["index.mjs", "counts.mjs"]) {
      for (const env of [{ ...nightly, GITHUB_EVENT_NAME: "workflow_dispatch" }, { ...nightly, GITHUB_REF: "refs/heads/other" }, {}]) {
        assert.notEqual(script(gate, ["--check"], "main", env).status, 0, gate + " " + JSON.stringify(env));
      }
      assert.notEqual(script(gate, ["--check", "--mode=main"], "main", nightly).status, 0, gate);
    }
    assert.notEqual(script("registers-refresh.mjs", ["--check"], "main", nightly, true).status, 0);

    // A malformed fragment and a count that does not come from packages are real errors.
    writeFileSync(join(root, "docs/registers.d/api.json"), "{}\n");
    const malformed = script("index.mjs", ["--check"], "main", nightly);
    assert.notEqual(malformed.status, 0);
    assert.match(malformed.output, /docs\/registers\.d\/api\.json is malformed/);
    const map = join(root, "docs/research/bark-map.md");
    writeFileSync(map, readFileSync(map, "utf8").replace(/All (\d+) findings with the chapter/, (_, n) => "All " + (Number(n) + 1) + " findings with the chapter"));
    const findings = script("counts.mjs", ["--check"], "main", nightly);
    assert.notEqual(findings.status, 0);
    assert.match(findings.output, /docs\/research\/bark-map\.md has stale counts/);
  } finally {
    restore();
  }
});
