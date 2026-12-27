import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { describe } from "node:test";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { checkProtected, parseApprovals, regionHash, wholeHash, requiredWholePaths, WHOLE_PATHS, legacyApprovalPolicy, repoPaths,
  parseRegister, fragmentPaths, gitHistory, main } from "./check-protected.mjs";
import { writeSelfRow, itemFromBranch, memoizedRegisterGit, readGitFile, registerFilesAt, resolveSelfRow, PROTECTED_REGISTER } from "./register-self-row.mjs";
import { indexRows, formatMergedView } from "./protected-changes-index.mjs";
import { createSyntheticRepo } from "./register-git.synthetic.mjs";

const file = "packages/example/src/source.synthetic.ts";
const protectedFile = "packages/execution/fixture.synthetic.ts";
const initial = "// synthetic: true\nexport function pinned() { return 1; }\nexport function ordinary() { return 2; }\n";
const table = "| Region | New SHA-256 | Commit | Reason | Frontier review |\n| --- | --- | --- | --- | --- |\n";
function fixture(t, repo) {
  const root = repo?.root ?? mkdtempSync(join(tmpdir(), "bark-regions-synthetic-"));
  if (!repo) t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, source) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), source);
  };
  write(file, initial);
  write(protectedFile, "// synthetic: true\n");
  const paths = [file, protectedFile];
  const region = { id: "pinned", file, selector: { kind: "symbol", name: "pinned" }, auditIds: ["AUD-001"] };
  region.sha256 = regionHash(root, region);
  // Historical non-Git unit fixture keeps its original coarse-boundary
  // assertions; the CLI fixtures always exercise the actual granular gate.
  const scopes = repo ? requiredWholePaths(paths) : WHOLE_PATHS;
  const registry = {
    synthetic: true, version: 1, normalization: "CRLF-to-LF only", regions: [region],
    wholePaths: scopes.map(path => ({ id: "whole:" + path, path, sha256: wholeHash(root, path, paths) })),
  };
  const findings = [{ synthetic: true, id: "AUD-001", moneyMoving: true, files: [file + ":2"] }];
  const check = (changes = table) => checkProtected({
    root, registry, findings, paths, approvals: parseApprovals(changes),
    requiredPaths: scopes,
    commitExists: commit => {
      try { repo?.git("merge-base", "--is-ancestor", commit, "HEAD"); return Boolean(repo); }
      catch { return false; }
    },
  });
  return { root, write, check, registry, region, paths };
}

const changesPath = "docs/audit/protected-changes.md";
const approvalRow = (id, hash) => `| ${id} | ${hash} | self | Synthetic reason | frontier review: pending |\n`;
// The gate's verdict on each distinct baseline state, keyed by its HEAD and
// rows base commits. Fixed names, dates and contents give every fixture with
// the same extra paths the same commits, and a clean worktree holds nothing
// else the gate reads. So the gate runs once per state, and every fixture
// built in that state asserts its verdict.
const baselineChecks = new Map();
// The promise of run() for the first caller with this key, which every later
// caller with the key shares.
function shared(memo, key, run) {
  if (!memo.has(key)) memo.set(key, run());
  return memo.get(key);
}
async function gitFixture(t, extraPaths = []) {
  const repo = createSyntheticRepo(t);
  const f = fixture(t, repo);
  for (const path of extraPaths) {
    f.write(path, "// synthetic: true\n");
    f.paths.push(path);
  }
  f.registry.wholePaths = requiredWholePaths(f.paths).map(path => ({
    id: "whole:" + path, path, sha256: wholeHash(f.root, path, f.paths),
  }));
  f.registry.baselineCommit = repo.commit("synthetic source baseline");
  // The default rows base (origin/main) predates the register, as on a local
  // clone; tests that judge rows pass their own base (as CI does).
  repo.git("update-ref", "refs/remotes/origin/main", f.registry.baselineCommit);
  repo.write("docs/audit/protected-regions.json", JSON.stringify(f.registry));
  repo.write("docs/audit/findings.json", JSON.stringify([{ synthetic: true, id: "AUD-001", moneyMoving: true, files: [file + ":2"] }]));
  repo.write(changesPath, table);
  repo.commit("synthetic baseline");
  assert.equal(repo.git("status", "--porcelain", "--untracked-files=all"), "");
  const state = repo.git("rev-parse", "HEAD", "refs/remotes/origin/main");
  assert.equal((await shared(baselineChecks, state, () => cliCheck(repo.root))).status, 0);
  return { ...repo, ...f };
}

// The gate's command line, run in this process (see inProcessGate). The rows
// base is always given with --base, which takes precedence over the base CI
// sets in the environment (a real commit, never a synthetic one): the given
// synthetic base, or else the fixture's origin/main.
async function cliCheck(root, base = "origin/main") {
  return inProcessGate(["--base", base], root);
}

// main() of check-protected.mjs with the arguments and working directory the
// command gets, in spawnSync's result shape: each printed line ends in a
// newline, as console.log and console.error print it. A test below proves the
// result equals the command's own. The gate runs synchronously, so its result
// belongs to the repository state when it is called. A run here saves the Node
// start and the TypeScript import that a gate process costs (most of its CPU).
function inProcessGate(argv, cwd) {
  let stdout = "";
  let stderr = "";
  const status = main(argv, { cwd, log: line => { stdout += line + "\n"; }, error: line => { stderr += line + "\n"; } });
  return { status, signal: null, stdout, stderr };
}

// A script of this folder in its own Node process, started the way spawnSync
// started it: the same arguments, working directory and inherited environment,
// with stdin at end of file. It runs asynchronously, so other tests of the
// suite below go on meanwhile. The result has spawnSync's shape.
function runScript(script, args, cwd, nodeOptions = []) {
  return inSlot(() => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...nodeOptions, fileURLToPath(new URL(script, import.meta.url)), ...args], {
      cwd, stdio: ["ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout.on("data", chunk => out.push(chunk));
    child.stderr.on("data", chunk => err.push(chunk));
    child.on("error", reject);
    child.on("close", (status, signal) => resolve({
      status, signal, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"),
    }));
  }));
}

// At most this many script processes run at once: one per spare CPU, up to
// eight. A finished run hands its slot to the run that has waited longest.
const slots = Math.max(1, Math.min(8, availableParallelism() - 1));
const waiting = [];
let running = 0;
async function inSlot(run) {
  if (running < slots) running += 1;
  else await new Promise(resolve => waiting.push(resolve));
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

// Every test below that needs a repository makes its own temporary one, so all
// of them start at once and take turns at each await. Gate runs happen in this
// process. The few commands still started (the index and self-row commands,
// the spawn count, the command and main comparison) share the slots above.
describe("check-protected.mjs on synthetic repositories", { concurrency: true }, () => {
  test("self approvals bind exact regional and whole-path changes before and after the runner commit", async t => {
    const f = await gitFixture(t);
    f.write(file, initial.replace("return 1", "return 4"));
    const addition = "packages/execution/addition.synthetic.ts";
    f.write(addition, "// synthetic: true; added\n");
    f.paths.push(addition);
    const changes = table + approvalRow("pinned", regionHash(f.root, f.region)) +
      approvalRow("whole:packages/execution/", wholeHash(f.root, "packages/execution/", f.paths));
    f.write(changesPath, changes);
    let check = await cliCheck(f.root);
    assert.equal(check.status, 0, check.stderr);
    f.commit("synthetic runner change");
    check = await cliCheck(f.root);
    assert.equal(check.status, 0, check.stderr);
    f.write(file, initial.replace("return 1", "return 4").replace("return 2", "return 3"));
    f.write(changesPath, changes + "\nLater synthetic documentation.\n");
    f.commit("synthetic later adjacent edit");
    check = await cliCheck(f.root);
    assert.equal(check.status, 0, check.stderr);
    // Original approvals must continue resolving their own digests even after
    // a later, distinct protected change has a new self approval.
    f.write(protectedFile, "// synthetic: true; changed again\n");
    const later = approvalRow("whole:packages/execution/", wholeHash(f.root, "packages/execution/", f.paths));
    f.write(changesPath, changes + later + "\nLater synthetic documentation.\n");
    check = await cliCheck(f.root);
    assert.equal(check.status, 0, check.stderr);
    f.commit("synthetic second protected edit");
    check = await cliCheck(f.root);
    assert.equal(check.status, 0, check.stderr);
  });

  test("self approval rejects a row that did not introduce an exact protected digest change", async t => {
    const f = await gitFixture(t);
    f.write(file, initial.replace("return 2", "return 3"));
    f.write(changesPath, table + approvalRow("pinned", regionHash(f.root, f.region)));
    let check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /self.*protected digest/);
    f.commit("synthetic adjacent-only change");
    check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /self.*protected digest/);
    f.write(file, initial.replace("return 1", "return 4"));
    f.commit("synthetic protected edit without approval row");
    f.write(changesPath, table + approvalRow("pinned", regionHash(f.root, f.region)));
    check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /self.*protected digest/);
    f.commit("synthetic approval row added after protected edit");
    check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /self.*protected digest/);
  });

  test("self approval cannot reuse a historical digest for a different introducing change", async t => {
    const f = await gitFixture(t);
    f.write(file, initial.replace("return 1", "return 4"));
    const wrongHash = regionHash(f.root, f.region);
    f.write(file, initial.replace("return 1", "return 5"));
    f.write(changesPath, table + approvalRow("pinned", wrongHash));
    const check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /self.*protected digest/);
  });

  test("protected region allows adjacent edits and normalizes CRLF only", t => {
    const f = fixture(t);
    assert.deepEqual(f.check(), []);
    f.write(file, initial.replace("return 2", "return 3").replaceAll("\n", "\r\n"));
    assert.deepEqual(f.check(), []);
    f.write(file, initial.replace("return 1", "return  1"));
    assert.match(f.check().join("\n"), /protected digest changed/);
  });

  test("protected region missing, ambiguous or no longer mapped fails closed", t => {
    const f = fixture(t);
    f.write(file, initial.replace("pinned", "renamed"));
    assert.match(f.check().join("\n"), /found 0/);
    f.write(file, initial + "function pinned() {}\n");
    assert.match(f.check().join("\n"), /found 2/);
    f.write(file, initial);
    f.registry.regions.length = 0;
    assert.match(f.check().join("\n"), /unprotected money-moving citation/);
  });

  test("pending frontier review is bound to region, exact digest and an existing commit", async t => {
    const f = await gitFixture(t);
    f.write(file, initial.replace("return 1", "return 4"));
    const hash = regionHash(f.root, f.region);
    const changed = f.commit("synthetic protected digest change");
    const row = "| pinned | " + hash + " | " + changed + " | Synthetic review reason | frontier review: pending |\n";
    assert.match(f.check().join("\n"), /protected digest changed/);
    assert.deepEqual(f.check(table + row), []);
    assert.match(f.check(table + row.replace(changed, "def5678")).join("\n"), /commit does not exist/);
    assert.throws(() => f.check(table + row.replace("Synthetic review reason", "")), /malformed/);
    assert.throws(() => f.check(table + row.replace("frontier review: pending", "reviewed")), /malformed/);
    assert.throws(() => f.check(table + row + row), /duplicate/);
    f.write(file, initial.replace("return 1", "return 5"));
    assert.match(f.check(table + row).join("\n"), /protected digest changed/);
  });

  test("whole-path protection includes prospective additions and refuses missing scope", t => {
    const f = fixture(t);
    f.write(protectedFile, "// synthetic: true; changed\n");
    assert.match(f.check().join("\n"), /whole:packages\/execution\/.*digest changed/);
    f.write(protectedFile, "// synthetic: true\n");
    const path = "apps/fixture.synthetic.ts";
    f.write(path, "// synthetic: true\n");
    f.paths.push(path);
    assert.match(f.check().join("\n"), /whole:apps\/.*digest changed/);
    f.registry.wholePaths.pop();
    assert.match(f.check().join("\n"), /scope does not match/);
  });

  test("named method, test, branch and anchored range selectors are unique and relocatable", t => {
    const f = fixture(t);
    const source = '// synthetic: true\nclass Sample { method() { return 1; } }\n' +
      'test("fixture", () => { assert.ok(true); });\n' +
      'function dispatch() { if (flag === "sample") { return 1; } }\n' +
      '// anchor start\nconst value = 1;\n// anchor end\n';
    f.write(file, source);
    const selectors = [
      { kind: "symbol", name: "Sample.method" },
      { kind: "test", name: "fixture" },
      { kind: "branch", symbol: "dispatch", condition: 'flag === "sample"' },
      { kind: "range", name: "sample", start: "// anchor start", end: "// anchor end" },
    ];
    const hashes = selectors.map(selector => regionHash(f.root, { file, selector }));
    f.write(file, "\n// unrelated\n" + source);
    assert.deepEqual(selectors.map(selector => regionHash(f.root, { file, selector })), hashes);
    f.write(file, source + "// anchor start\n");
    assert.throws(() => regionHash(f.root, { file, selector: selectors[3] }), /found 2/);
  });

  test("explicit historical approval must actually introduce the exact protected digest", async t => {
    const f = await gitFixture(t);
    f.write(file, initial.replace("return 1", "return 4"));
    const hash = regionHash(f.root, f.region);
    const changed = f.commit("synthetic protected source change");
    f.write(file, initial.replace("return 1", "return 4").replace("return 2", "return 3"));
    const adjacent = f.commit("synthetic adjacent-only change");
    const row = commit => `| pinned | ${hash} | ${commit} | Synthetic reason | frontier review: pending |\n`;
    f.write(changesPath, table + row(changed));
    assert.equal((await cliCheck(f.root)).status, 0);
    f.write(changesPath, table + row(adjacent));
    const check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /approval.*protected digest/);
  });

  test("granular app, frontier and program protections require separate exact-digest approvals", async t => {
    const paths = [
      "packages/frontier-curve/fixture.synthetic.ts",
      "packages/frontier-ledger/fixture.synthetic.ts",
      "apps/web/fixture.synthetic.ts",
      "programs/bark-liquidity-controller/fixture.synthetic.c",
    ];
    const f = await gitFixture(t, paths);
    assert.equal((await cliCheck(f.root)).status, 0);
    f.write(paths[0], "// synthetic: true; changed\n");
    const scope = "packages/frontier-curve/";
    const row = approvalRow("whole:" + scope, wholeHash(f.root, scope, f.paths));
    f.write(changesPath, table + row);
    assert.equal((await cliCheck(f.root)).status, 0);
    for (const path of paths.slice(1)) {
      f.write(path, "// synthetic: true; separately changed\n");
      const check = await cliCheck(f.root);
      assert.notEqual(check.status, 0);
      assert.match(check.stderr, /protected digest changed/);
      f.write(path, "// synthetic: true\n");
    }
    const unregistered = "programs/another-synthetic-program/new.synthetic.c";
    f.write(unregistered, "// synthetic: true\n");
    let check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /scope does not match/);
    // The package's own registry entry starts at an empty digest; it also
    // needs its own approval of the newly created content.
    const newScope = "programs/another-synthetic-program/";
    f.registry.wholePaths.push({ id: "whole:" + newScope, path: newScope, sha256: wholeHash(f.root, newScope, []) });
    f.paths.push(unregistered);
    f.write("docs/audit/protected-regions.json", JSON.stringify(f.registry));
    check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /protected digest changed/);
    f.write(changesPath, table + row + approvalRow("whole:" + newScope, wholeHash(f.root, newScope, f.paths)));
    assert.equal((await cliCheck(f.root)).status, 0);
    f.commit("synthetic independent region changes");
    assert.equal((await cliCheck(f.root)).status, 0);
  });

  test("new scope cannot reset baseline digest", async t => {
    const f = await gitFixture(t);
    const path = "programs/new-synthetic-program/fixture.synthetic.c";
    const scope = "programs/new-synthetic-program/";
    f.write(path, "// synthetic: true\n");
    f.paths.push(path);
    f.registry.wholePaths.push({ id: "whole:" + scope, path: scope, sha256: wholeHash(f.root, scope, f.paths) });
    f.write("docs/audit/protected-regions.json", JSON.stringify(f.registry));
    const check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /baseline digest/);
  });

  test("known package scopes survive missing paths and root-file replacements are protected", () => {
    const scopes = requiredWholePaths([
      "apps", "programs", "packages/frontier-new-synthetic/fixture.synthetic.ts",
      "apps/another-synthetic-app/fixture.synthetic.ts", "programs/another-synthetic-program/fixture.synthetic.c",
      "apps/fixture.synthetic.ts",
    ]);
    for (const scope of ["apps", "programs", "apps/web/", "programs/bark-liquidity-controller/",
      "packages/frontier-gates/", "packages/frontier-new-synthetic/", "apps/another-synthetic-app/",
      "programs/another-synthetic-program/", "apps/fixture.synthetic.ts"]) {
      assert.ok(scopes.includes(scope), "missing protection: " + scope);
    }
    assert.ok(!scopes.includes("apps/") && !scopes.includes("packages/frontier-*/"));
  });

  test("explicit legacy approvals freeze at the synthetic S85 migration snapshot", async t => {
    const f = await gitFixture(t);
    f.write(file, initial.replace("return 1", "return 4"));
    const hash = regionHash(f.root, f.region);
    const historical = f.commit("synthetic round2 protected change");
    const row = `| pinned | ${hash} | ${historical} | Synthetic migration reason | frontier review: pending |\n`;
    const [approval] = parseApprovals(table + row).values();
    assert.ok(legacyApprovalPolicy(f.root, historical)(approval));
    f.registry.syntheticMigration = true;
    f.write("docs/audit/protected-regions.json", JSON.stringify(f.registry));
    f.write(changesPath, table + row);
    f.commit("wave4-85(synthetic-migration): synthetic approval snapshot", "Prompt: wave4-85");
    const policy = legacyApprovalPolicy(f.root, historical);
    assert.ok(policy(approval));
    assert.ok(!policy({ ...approval, reason: "Synthetic new explicit approval" }));
    f.write(file, initial.replace("return 1", "return 5"));
    const later = f.commit("synthetic later change");
    assert.ok(!policy({ ...approval, commit: later }));
  });

  // Merge-aware provenance. Every branch below lives in one synthetic tmpdir
  // repository; a "trunk" is whichever branch a merge is committed on.
  const exec = "whole:packages/execution/";
  const curveFile = "packages/frontier-curve/fixture.synthetic.ts";
  const curve = "whole:packages/frontier-curve/";
  const registryPath = "docs/audit/protected-regions.json";
  const scopeHash = (f, id) => wholeHash(f.root, id.slice("whole:".length), repoPaths(f.root));
  const appendRow = (f, id, hash) => f.write(changesPath, f.read(changesPath) + approvalRow(id, hash));
  const branchAt = (f, name, start) => f.git("checkout", "--quiet", "-b", name, start);
  function mergeCommit(f, branches, resolve, ...flags) {
    // --no-ff: always a real merge commit, as GitHub's "Create a merge commit"
    // and its pull-request checkout produce. The first parent is the branch
    // merged into.
    try { f.git("merge", "--no-ff", "--no-commit", ...flags, ...[branches].flat()); }
    catch (error) { assert.ok(resolve, "unexpected synthetic merge conflict: " + error.message); }
    resolve?.();
    const merge = f.commit("synthetic merge of " + [branches].flat().join(" and "));
    assert.equal(f.git("show", "-s", "--format=%P", merge).split(" ").length, [branches].flat().length + 1);
    return merge;
  }
  async function passes(f, base) {
    const check = await cliCheck(f.root, base);
    assert.equal(check.status, 0, check.stderr);
  }
  async function fails(f, pattern, base) {
    const check = await cliCheck(f.root, base);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, pattern);
    return check;
  }
  // The fork point, plus a trunk that moved on with an unrelated commit.
  function forkedTrunk(f) {
    const fork = f.git("rev-parse", "HEAD");
    f.write("unrelated.synthetic.md", "Synthetic unrelated trunk change.\n");
    return { fork, base: f.commit("synthetic unrelated trunk change") };
  }
  // One valid commit: a protected package edit together with its own row.
  function validRowBranch(f, name, start, marker = name) {
    branchAt(f, name, start);
    f.write(protectedFile, "// synthetic: true; " + marker + "\n");
    appendRow(f, exec, scopeHash(f, exec));
    return f.commit("synthetic edit with its row");
  }

  test("self rows from a row branch validate after a squash, a rebase and a two-parent merge", async t => {
    const f = await gitFixture(t);
    const { fork, base } = forkedTrunk(f);
    branchAt(f, "rows", fork);
    f.write(file, initial.replace("return 1", "return 4"));
    appendRow(f, "pinned", regionHash(f.root, f.region));
    const first = f.commit("synthetic region change with its row");
    f.write(protectedFile, "// synthetic: true; changed\n");
    appendRow(f, exec, scopeHash(f, exec));
    const second = f.commit("synthetic package change with its row");
    await passes(f);

    // The shape GitHub checks out for a pull request and leaves on the trunk
    // with "Create a merge commit": before this change every carried row failed.
    branchAt(f, "merged", base);
    mergeCommit(f, "rows");
    await passes(f);
    f.write("later.synthetic.md", "Synthetic later trunk change.\n");
    f.commit("synthetic later trunk change");
    await passes(f);
    // A further valid row on top of the merge keeps the carried rows valid.
    f.write(protectedFile, "// synthetic: true; changed after the merge\n");
    appendRow(f, exec, scopeHash(f, exec));
    await passes(f);
    f.commit("synthetic package change after the merge");
    await passes(f);

    branchAt(f, "squashed", base);
    f.git("merge", "--squash", "rows");
    f.commit("synthetic squash of the row branch");
    assert.equal(f.git("show", "-s", "--format=%P", "HEAD"), base);
    await passes(f);

    branchAt(f, "rebased", base);
    f.git("cherry-pick", first, second);
    assert.equal(f.git("rev-list", "--count", "--merges", base + "..HEAD"), "0");
    await passes(f);
  });

  test("a long-lived branch with several row commits and its own recorded merge validates after a two-parent merge", async t => {
    const f = await gitFixture(t, [curveFile]);
    const trunk = f.git("symbolic-ref", "--short", "HEAD");
    branchAt(f, "long-lived", trunk);
    f.write(protectedFile, "// synthetic: true; branch change\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic branch package change");
    f.write(file, initial.replace("return 1", "return 4"));
    appendRow(f, "pinned", regionHash(f.root, f.region));
    f.commit("synthetic branch region change");
    const branchRows = f.read(changesPath);

    // Meanwhile the trunk records a change in another package and one in the
    // package the branch also changed.
    f.git("checkout", "--quiet", trunk);
    f.write(curveFile, "// synthetic: true; trunk change\n");
    appendRow(f, curve, scopeHash(f, curve));
    f.write("packages/execution/trunk.synthetic.ts", "// synthetic: true; trunk addition\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic trunk changes with their rows");
    const trunkRows = f.read(changesPath).slice(table.length);
    await passes(f);

    // The branch merges the trunk. Both register tails conflict; the merged
    // package has a digest neither side recorded, so the merge is red until the
    // merge commit itself records it.
    branchAt(f, "unrecorded-merge", "long-lived");
    mergeCommit(f, trunk, () => f.write(changesPath, branchRows + trunkRows));
    await fails(f, /whole:packages\/execution\/: protected digest changed/);
    f.git("checkout", "--quiet", "long-lived");
    mergeCommit(f, trunk, () => {
      f.write(changesPath, branchRows + trunkRows);
      appendRow(f, exec, scopeHash(f, exec));
    });
    await passes(f);
    f.write(protectedFile, "// synthetic: true; branch change after its merge\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic later branch package change");
    await passes(f);

    f.git("checkout", "--quiet", trunk);
    f.write("unrelated.synthetic.md", "Synthetic unrelated trunk change.\n");
    f.commit("synthetic unrelated trunk change");
    mergeCommit(f, "long-lived");
    await passes(f);
    assert.equal(parseApprovals(f.read(changesPath)).size, 6);
  });

  test("rows carried by a merge still fail when late, split from their edit, re-baselined, reworded or ambiguous", async t => {
    const f = await gitFixture(t);
    const { fork, base } = forkedTrunk(f);
    const notIntroduced = /whole:packages\/execution\/: self approval did not introduce the recorded protected digest/;
    const ambiguous = /whole:packages\/execution\/: cannot validate self approval protected digest: self row has no unambiguous introducing change/;

    // A row added later, in the merged side, to cover an earlier edit.
    branchAt(f, "late", fork);
    f.write(protectedFile, "// synthetic: true; late\n");
    f.commit("synthetic edit without a row");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic row after the edit");
    branchAt(f, "late-trunk", base);
    mergeCommit(f, "late");
    await fails(f, notIntroduced);

    // A row and its edit in different commits, row first.
    branchAt(f, "split", fork);
    f.write(protectedFile, "// synthetic: true; split\n");
    const splitHash = scopeHash(f, exec);
    f.write(protectedFile, "// synthetic: true\n");
    appendRow(f, exec, splitHash);
    f.commit("synthetic row before the edit");
    f.write(protectedFile, "// synthetic: true; split\n");
    f.commit("synthetic edit after the row");
    branchAt(f, "split-trunk", base);
    mergeCommit(f, "split");
    await fails(f, notIntroduced);

    // A merged side that moves the registered baseline digest instead of adding a row.
    branchAt(f, "rebaseline", fork);
    f.write(protectedFile, "// synthetic: true; rebaselined\n");
    const moved = structuredClone(f.registry);
    moved.wholePaths.find(entry => entry.id === exec).sha256 = scopeHash(f, exec);
    f.write(registryPath, JSON.stringify(moved));
    f.commit("synthetic edit hidden by a moved baseline digest");
    branchAt(f, "rebaseline-trunk", base);
    mergeCommit(f, "rebaseline");
    await fails(f, /whole:packages\/execution\/: registered baseline digest disagrees with baseline commit/);

    // A valid row whose text the merge commit rewrites is a new row written by
    // the merge, and the merge did not change the digest.
    const valid = validRowBranch(f, "valid", fork);
    branchAt(f, "reworded-trunk", base);
    mergeCommit(f, "valid", () => f.write(changesPath, f.read(changesPath).replace("Synthetic reason", "Synthetic reworded reason")));
    await fails(f, notIntroduced);

    // Two merged sides that both carry the row: no single side introduced it.
    for (const arm of ["arm-one", "arm-two"]) {
      branchAt(f, arm, valid);
      f.write(arm + ".synthetic.md", "Synthetic unrelated branch change.\n");
      f.commit("synthetic unrelated branch change");
    }
    branchAt(f, "octopus-trunk", base);
    mergeCommit(f, ["arm-one", "arm-two"]);
    await fails(f, ambiguous);

    // A row the trunk dropped cannot come back through a merge of a branch that
    // still has it: its commit is already trunk history.
    branchAt(f, "dropping-trunk", base);
    f.git("cherry-pick", valid);
    await passes(f);
    const droppedRows = f.read(changesPath);
    branchAt(f, "stale", "dropping-trunk");
    f.write("stale.synthetic.md", "Synthetic unrelated branch change.\n");
    f.commit("synthetic unrelated branch change");
    f.git("checkout", "--quiet", "dropping-trunk");
    f.write(protectedFile, "// synthetic: true; replaced\n");
    f.write(changesPath, table + approvalRow(exec, scopeHash(f, exec)));
    f.commit("synthetic replacement that drops the earlier row");
    await passes(f);
    mergeCommit(f, "stale", () => f.write(changesPath, droppedRows + f.read(changesPath).slice(table.length)));
    await fails(f, ambiguous);
  });

  test("an evil merge fails, and no later row or parallel copy of an edit covers an unrecorded change", async t => {
    const f = await gitFixture(t, [curveFile]);
    const { fork, base } = forkedTrunk(f);
    validRowBranch(f, "valid", fork);

    // The merge commit changes the merged package again and records nothing.
    branchAt(f, "evil-trunk", base);
    mergeCommit(f, "valid", () => f.write(protectedFile, "// synthetic: true; changed inside the merge\n"));
    await fails(f, /whole:packages\/execution\/: protected digest changed/);
    // A row committed afterwards is a late row for the merge's edit.
    appendRow(f, exec, scopeHash(f, exec));
    await fails(f, /whole:packages\/execution\/: self approval did not introduce the recorded protected digest/);
    f.commit("synthetic row after the evil merge");
    await fails(f, /whole:packages\/execution\/: self approval did not introduce the recorded protected digest/);

    // The merge commit changes a protected package that neither side touched.
    branchAt(f, "evil-other-trunk", base);
    mergeCommit(f, "valid", () => f.write(curveFile, "// synthetic: true; changed inside the merge\n"));
    await fails(f, /whole:packages\/frontier-curve\/: protected digest changed/);

    // The trunk already has the edit without a row. Merging a branch that makes
    // the same edit together with a row must not launder the trunk's edit.
    branchAt(f, "unrecorded-trunk", base);
    f.write(protectedFile, "// synthetic: true; valid\n");
    f.commit("synthetic trunk edit without a row");
    await fails(f, /whole:packages\/execution\/: protected digest changed/);
    mergeCommit(f, "valid");
    await fails(f, /whole:packages\/execution\/: self approval did not introduce the recorded protected digest/);
  });

  test("a nested merge cannot launder a branch's unrecorded edit through a row branch that makes the same edit", async t => {
    const f = await gitFixture(t);
    const { fork, base } = forkedTrunk(f);
    const notIntroduced = /whole:packages\/execution\/: self approval did not introduce the recorded protected digest/;
    validRowBranch(f, "valid", fork);
    // Branch X holds the edit without a row and merges the row branch (X is the
    // first parent). The trunk then merges X: the row is carried two levels
    // deep, and X's own first parent already had the digest.
    branchAt(f, "unrecorded-x", base);
    f.write(protectedFile, "// synthetic: true; valid\n");
    f.commit("synthetic branch edit without a row");
    mergeCommit(f, "valid");
    await fails(f, notIntroduced);
    branchAt(f, "nested-trunk", base);
    f.write("nested.synthetic.md", "Synthetic unrelated trunk change.\n");
    f.commit("synthetic unrelated trunk change");
    mergeCommit(f, "unrecorded-x");
    await fails(f, notIntroduced);
  });

  test("a merge whose resolution drops a recorded protected change fails until the merge records its own digest", async t => {
    const f = await gitFixture(t);
    const { fork, base } = forkedTrunk(f);
    const dropped = /whole:packages\/execution\/: merge [0-9a-f]{40} drops a protected change of one parent and adds no self row for its digest/;
    const sideSource = "// synthetic: true; side\n";
    const trunkSource = "// synthetic: true; trunk\n";
    validRowBranch(f, "side", fork, "side");
    const sideRows = f.read(changesPath).slice(table.length);
    validRowBranch(f, "trunk-rows", base, "trunk");
    const trunkRows = f.read(changesPath).slice(table.length);
    await passes(f);
    const resolve = source => () => {
      f.write(protectedFile, source);
      f.write(changesPath, table + trunkRows + sideRows);
    };

    // The conflict resolution keeps the trunk's recorded change and drops the
    // merged side's, whose row stays (F3, S9b) ...
    branchAt(f, "keep-trunk", "trunk-rows");
    mergeCommit(f, "side", resolve(trunkSource));
    await fails(f, dropped);
    // ... or keeps the side's and drops the trunk's.
    branchAt(f, "keep-side", "trunk-rows");
    mergeCommit(f, "side", resolve(sideSource));
    await fails(f, dropped);
    // A merge that goes back to the baseline content drops the side's change too.
    branchAt(f, "keep-baseline", base);
    mergeCommit(f, "side", () => f.write(protectedFile, "// synthetic: true\n"));
    await fails(f, dropped);

    // The same drop inside a branch's update merge (the branch is the first
    // parent) fails there and still fails once the trunk merges that branch.
    branchAt(f, "update", "side");
    mergeCommit(f, "trunk-rows", resolve(sideSource));
    await fails(f, dropped);
    branchAt(f, "updated-trunk", "trunk-rows");
    mergeCommit(f, "update");
    await fails(f, dropped);

    // An honest resolution that combines both changes records its own digest
    // in the merge commit and passes, also after the trunk merges it.
    branchAt(f, "recorded", "side");
    mergeCommit(f, "trunk-rows", () => {
      resolve("// synthetic: true; side and trunk\n")();
      appendRow(f, exec, scopeHash(f, exec));
    });
    await passes(f);
    branchAt(f, "recorded-trunk", "trunk-rows");
    mergeCommit(f, "recorded");
    await passes(f);
  });

  test("a dropped merge stays red after later recorded changes and the trunk merge, and a deleted merge row records nothing", async t => {
    const f = await gitFixture(t);
    const { fork, base } = forkedTrunk(f);
    const dropped = /whole:packages\/execution\/: merge [0-9a-f]{40} drops a protected change of one parent/;
    const noParent = /whole:packages\/execution\/: merge [0-9a-f]{40} ends with a protected digest that no parent has/;
    validRowBranch(f, "side", fork, "side");
    const sideRows = f.read(changesPath).slice(table.length);
    validRowBranch(f, "trunk-rows", base, "trunk");
    const trunkRows = f.read(changesPath).slice(table.length);
    const resolve = source => () => {
      f.write(protectedFile, source);
      f.write(changesPath, table + trunkRows + sideRows);
    };

    // The branch's update merge keeps its own change and drops the trunk's.
    // A review-fix commit then records a new digest for the same package, and
    // the trunk merges the branch: the drop is still in the history (L1).
    branchAt(f, "update", "side");
    mergeCommit(f, "trunk-rows", resolve("// synthetic: true; side\n"));
    await fails(f, dropped);
    f.write(protectedFile, "// synthetic: true; side after a review fix\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic review fix with its row");
    await fails(f, dropped);
    branchAt(f, "fixed-trunk", "trunk-rows");
    mergeCommit(f, "update");
    await fails(f, dropped);

    // A merge that keeps the baseline (dropping the side's change) and adds a
    // row for that digest is red; deleting the row later does not clear it.
    branchAt(f, "bogus-row", base);
    mergeCommit(f, "side", () => {
      f.write(protectedFile, "// synthetic: true\n");
      f.write(changesPath, table + sideRows + approvalRow(exec, scopeHash(f, exec)));
    });
    await fails(f, dropped);
    f.write(changesPath, table + sideRows);
    f.commit("synthetic deletion of the merge row");
    await fails(f, dropped);

    // Both parents changed and the merge goes back to the baseline content with
    // its own valid row; once that row is deleted the merge is unrecorded.
    branchAt(f, "own-row", "trunk-rows");
    mergeCommit(f, "side", () => {
      resolve("// synthetic: true\n")();
      appendRow(f, exec, scopeHash(f, exec));
    });
    await passes(f);
    f.write(changesPath, table + trunkRows + sideRows);
    f.commit("synthetic deletion of the merge row");
    await fails(f, noParent);

    // The merge resolves to the side's older recorded digest (S9): no parent
    // has it, and the carried row of the older commit is no record of the merge.
    branchAt(f, "side-later", "side");
    f.write(protectedFile, "// synthetic: true; side later\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic later side change with its row");
    const sideLaterRows = f.read(changesPath).slice(table.length);
    branchAt(f, "older-side", "trunk-rows");
    mergeCommit(f, "side-later", () => {
      f.write(protectedFile, "// synthetic: true; side\n");
      f.write(changesPath, table + trunkRows + sideLaterRows);
    });
    await fails(f, noParent);
  });

  test("a merge whose resolution drops a recorded change of a protected region fails", async t => {
    const f = await gitFixture(t);
    const { fork, base } = forkedTrunk(f);
    const edit = (name, start, value) => {
      branchAt(f, name, start);
      f.write(file, initial.replace("return 1", "return " + value));
      appendRow(f, "pinned", regionHash(f.root, f.region));
      f.commit("synthetic region change with its row");
      return f.read(changesPath).slice(table.length);
    };
    const sideRows = edit("region-side", fork, 5);
    const trunkRows = edit("region-trunk", base, 4);
    await passes(f);
    const resolve = value => () => {
      f.write(file, initial.replace("return 1", "return " + value));
      f.write(changesPath, table + trunkRows + sideRows);
    };
    branchAt(f, "region-keep-trunk", "region-trunk");
    mergeCommit(f, "region-side", resolve(4));
    await fails(f, /pinned: merge [0-9a-f]{40} drops a protected change of one parent/);
    branchAt(f, "region-baseline", "region-trunk");
    mergeCommit(f, "region-side", resolve(1));
    await fails(f, /pinned: merge [0-9a-f]{40} ends with a protected digest that no parent has/);
  });

  test("a criss-cross merge that git merges cleanly passes, and a hand resolution that drops a change still fails", async t => {
    const f = await gitFixture(t);
    const { fork, base } = forkedTrunk(f);
    const other = "packages/execution/other.synthetic.ts";
    validRowBranch(f, "side", fork, "side");
    const sideRows = f.read(changesPath).slice(table.length);
    branchAt(f, "trunk-other", base);
    f.write(other, "// synthetic: true; trunk\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic trunk package change with its row");
    const trunkRows = f.read(changesPath).slice(table.length);
    const registerOnly = rows => () => f.write(changesPath, table + rows);
    // Two merges of the same pair in parallel: both have the trunk and the
    // side as merge bases, and neither is the other's ancestor.
    branchAt(f, "merged-trunk", "trunk-other");
    mergeCommit(f, "side", registerOnly(trunkRows + sideRows));
    branchAt(f, "merged-side", "side");
    mergeCommit(f, "trunk-other", registerOnly(trunkRows + sideRows));
    f.write(protectedFile, "// synthetic: true; side after the update merge\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic side change with its row after the update merge");
    const laterRows = f.read(changesPath).slice(table.length);
    assert.equal(f.git("merge-base", "--all", "merged-trunk", "merged-side").split("\n").length, 2);

    // Git merges the package cleanly (its virtual base is the first merge's
    // content); only the register needs a hand resolution.
    branchAt(f, "criss-cross", "merged-trunk");
    mergeCommit(f, "merged-side", registerOnly(laterRows));
    await passes(f);
    // The same merge resolved by hand to the first merge's content drops the
    // side's later recorded change.
    branchAt(f, "criss-cross-drop", "merged-trunk");
    mergeCommit(f, "merged-side", () => {
      registerOnly(laterRows)();
      f.git("checkout", "merged-trunk", "--", protectedFile);
    });
    await fails(f, /whole:packages\/execution\/: merge [0-9a-f]{40} drops a protected change of one parent/);
  });

  test("an import of unrelated histories that keeps one side's copy of a protected path fails", async t => {
    const f = await gitFixture(t);
    const source = f.git("rev-parse", "HEAD");
    f.git("checkout", "--quiet", "--orphan", "host");
    f.git("rm", "-r", "--quiet", "--force", ".");
    f.write(protectedFile, "// synthetic: true; host copy\n");
    f.commit("synthetic host root with its own copy");
    mergeCommit(f, source, () => f.write(protectedFile, "// synthetic: true\n"), "--allow-unrelated-histories");
    await fails(f, /whole:packages\/execution\/: merge [0-9a-f]{40} drops a protected change of one parent/);
  });

  test("a clean merge of disjoint recorded changes reports only its unrecorded digest, which a later recorded change clears", async t => {
    const f = await gitFixture(t);
    const trunk = f.git("symbolic-ref", "--short", "HEAD");
    const { fork } = forkedTrunk(f);
    const other = "packages/execution/other.synthetic.ts";
    validRowBranch(f, "first", fork, "first");
    branchAt(f, "second", fork);
    f.write(other, "// synthetic: true; second\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic second package change with its row");
    const secondRows = f.read(changesPath).slice(table.length);
    f.git("checkout", "--quiet", trunk);
    mergeCommit(f, "first");
    await passes(f);
    const firstRows = f.read(changesPath);
    // Both changes were reviewed, but the combined package digest never was:
    // the existing unrecorded-digest error is the only one reported.
    mergeCommit(f, "second", () => f.write(changesPath, firstRows + secondRows));
    const check = await cliCheck(f.root);
    assert.notEqual(check.status, 0);
    assert.match(check.stderr, /whole:packages\/execution\/: protected digest changed/);
    assert.doesNotMatch(check.stderr, /merge [0-9a-f]{40}/);
    // The next change to the package records its own digest (no re-baseline).
    f.write(protectedFile, "// synthetic: true; recorded after both merges\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic package change with its row after both merges");
    await passes(f);
  });

  test("history imported under merge commits keeps self rows and the S85 snapshot resolvable", async t => {
    const f = await gitFixture(t);
    f.write(file, initial.replace("return 1", "return 4"));
    const historical = f.commit("synthetic round2 protected change");
    const row = `| pinned | ${regionHash(f.root, f.region)} | ${historical} | Synthetic migration reason | frontier review: pending |\n`;
    f.registry.syntheticMigration = true;
    f.write(registryPath, JSON.stringify(f.registry));
    f.write(changesPath, table + row);
    const migration = f.commit("wave4-85(synthetic-migration): synthetic approval snapshot", "Prompt: wave4-85");
    f.write(protectedFile, "// synthetic: true; changed after the migration\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic package change with its row");
    f.write(file, initial.replace("return 1", "return 5"));
    appendRow(f, "pinned", regionHash(f.root, f.region));
    f.commit("synthetic region change with its row");
    await passes(f);
    const source = f.git("rev-parse", "HEAD");
    const [approval] = parseApprovals(table + row).values();
    const frozen = () => {
      const policy = legacyApprovalPolicy(f.root, historical);
      assert.ok(policy(approval));
      assert.ok(!policy({ ...approval, reason: "Synthetic new explicit approval" }));
      assert.ok(!policy({ ...approval, commit: migration }));
    };
    frozen();

    // An unrelated host repository takes the whole history in as the second
    // parent of a merge (the pull-request head), then merges that pull request
    // with a second merge commit (the host trunk). No protected file, register
    // or registry exists on either first parent.
    f.git("checkout", "--quiet", "--orphan", "host");
    f.git("rm", "-r", "--quiet", "--force", ".");
    f.write("host.synthetic.md", "Synthetic host repository.\n");
    const hostRoot = f.commit("synthetic host root");
    assert.equal(f.git("show", "-s", "--format=%P", hostRoot), "");
    branchAt(f, "import", hostRoot);
    mergeCommit(f, source, undefined, "--allow-unrelated-histories");
    await passes(f);
    frozen();
    f.git("checkout", "--quiet", "host");
    f.write("host-later.synthetic.md", "Synthetic later host change.\n");
    f.commit("synthetic later host change");
    mergeCommit(f, "import");
    await passes(f);
    frozen();
    // New rows keep working on top of the imported history.
    f.write(protectedFile, "// synthetic: true; changed after the import\n");
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic package change after the import");
    await passes(f);
    frozen();
  });

  test("the S85 lookup follows only one merged side that contains round 2, onto a first parent without a registry", t => {
    const repo = createSyntheticRepo(t);
    repo.write("round2.synthetic.md", "Synthetic round 2 history without a registry.\n");
    const round2 = repo.commit("synthetic round2 tip");
    repo.git("checkout", "--quiet", "--orphan", "host");
    repo.git("rm", "-r", "--quiet", "--force", ".");
    repo.write("host.synthetic.md", "Synthetic host repository.\n");
    repo.commit("synthetic host root");
    mergeCommit(repo, round2, undefined, "--allow-unrelated-histories");
    // No registry change after round 2 yet: only pre-migration commits count.
    assert.ok(legacyApprovalPolicy(repo.root, round2)({ commit: round2 }));
    const host = repo.git("rev-parse", "HEAD");

    // A separate root commit that claims to be the migration.
    repo.git("checkout", "--quiet", "--orphan", "forged");
    repo.git("rm", "-r", "--quiet", "--force", ".");
    repo.write(registryPath, JSON.stringify({ synthetic: true }));
    repo.write(changesPath, table);
    const forged = repo.commit("wave4-85(synthetic-forgery): synthetic forged snapshot", "Prompt: wave4-85");
    repo.git("checkout", "--quiet", "host");
    mergeCommit(repo, forged, undefined, "--allow-unrelated-histories");
    assert.equal(repo.git("merge-base", "--is-ancestor", round2, "HEAD"), "");
    assert.throws(() => legacyApprovalPolicy(repo.root, round2), /cannot identify S85 protected-region migration/);

    // Two merged sides that both contain round 2 and both carry a registry are
    // refused as well; one such side alone is followed to its migration commit.
    for (const side of ["first-side", "second-side"]) {
      repo.git("checkout", "--quiet", "-b", side, round2);
      repo.write(registryPath, JSON.stringify({ synthetic: true }));
      repo.write(changesPath, table);
      repo.write(side + ".synthetic.md", "Synthetic side history.\n");
      repo.commit("wave4-85(synthetic-" + side + "): synthetic approval snapshot", "Prompt: wave4-85");
    }
    repo.git("checkout", "--quiet", "--detach", host);
    mergeCommit(repo, ["first-side", "second-side"]);
    assert.throws(() => legacyApprovalPolicy(repo.root, round2), /cannot identify S85 protected-region migration/);
    repo.git("checkout", "--quiet", "--detach", host);
    mergeCommit(repo, "first-side");
    assert.equal(typeof legacyApprovalPolicy(repo.root, round2), "function");

    // A first parent that has its own registry is never left: a migration that
    // reaches such a trunk through a merge commit is refused, as before.
    repo.git("checkout", "--quiet", "--orphan", "registered");
    repo.git("rm", "-r", "--quiet", "--force", ".");
    repo.write(registryPath, JSON.stringify({ synthetic: true, original: true }));
    const registered = repo.commit("synthetic round2 tip with a registry");
    branchAt(repo, "migration-side", registered);
    repo.write(registryPath, JSON.stringify({ synthetic: true }));
    repo.write(changesPath, table);
    repo.commit("wave4-85(synthetic-side-migration): synthetic approval snapshot", "Prompt: wave4-85");
    assert.equal(typeof legacyApprovalPolicy(repo.root, registered), "function");
    repo.git("checkout", "--quiet", "registered");
    repo.write("registered.synthetic.md", "Synthetic unrelated trunk change.\n");
    repo.commit("synthetic unrelated trunk change");
    mergeCommit(repo, "migration-side");
    assert.throws(() => legacyApprovalPolicy(repo.root, registered), /cannot identify S85 protected-region migration/);
  });

  test("a single-base merge after a rebase-merge that git merges cleanly passes, and a hand resolution that drops a change still fails", async t => {
    const f = await gitFixture(t);
    const { base } = forkedTrunk(f);
    const dropped = /whole:packages\/execution\/: merge [0-9a-f]{40} drops a protected change of one parent/;
    // Twelve lines, so that changes to the first and last lines are far
    // enough apart for Git to merge them without a conflict.
    const lines = ["// synthetic: true", ...Array.from({ length: 11 }, (_, i) => "// synthetic line " + i)];
    const source = edits => lines.map((line, i) => edits[i] ?? line).join("\n") + "\n";
    const recordedEdit = (name, start, edits) => {
      branchAt(f, name, start);
      f.write(protectedFile, source(edits));
      appendRow(f, exec, scopeHash(f, exec));
      return f.commit("synthetic package change with its row");
    };
    recordedEdit("twelve", base, {});
    const rows = () => f.read(changesPath).slice(table.length);
    const startRows = rows();
    // PR p changes the first line; PR stacked is built on p and changes the
    // last line. p is rebase-merged into the trunk (N4), so the trunk holds a
    // copy of p's commit and p itself is not in the trunk.
    const p = recordedEdit("p", "twelve", { 1: "// synthetic line 0; p" });
    const pRow = rows().slice(startRows.length);
    recordedEdit("stacked", "p", { 1: "// synthetic line 0; p", 11: "// synthetic line 10; stacked" });
    const stackedRow = rows().slice(startRows.length + pRow.length);
    branchAt(f, "trunk", "twelve");
    f.write("later.synthetic.md", "Synthetic later trunk change.\n");
    f.commit("synthetic later trunk change");
    f.git("cherry-pick", p);
    await passes(f);
    // The register is resolved by hand, keeping both rows, as a person would.
    const registerBoth = () => f.write(changesPath, table + startRows + pRow + stackedRow);

    // Shape 1: the trunk merges the stacked branch (also the pull-request
    // checkout). One merge base, both parents changed, Git merges cleanly.
    branchAt(f, "trunk-merges-stacked", "trunk");
    const merge = mergeCommit(f, "stacked", registerBoth);
    assert.equal(f.git("merge-base", "--all", merge + "^1", merge + "^2").split("\n").length, 1);
    assert.equal(f.read(protectedFile), source({ 1: "// synthetic line 0; p", 11: "// synthetic line 10; stacked" }));
    await passes(f);
    // Shape 2: the stacked branch's own update merge of the trunk, and the
    // trunk's later merge of that branch.
    branchAt(f, "stacked-update", "stacked");
    mergeCommit(f, "trunk", registerBoth);
    await passes(f);
    branchAt(f, "trunk-merges-update", "trunk");
    mergeCommit(f, "stacked-update");
    await passes(f);
    // Shape 3: the trunk records a later change far from p's line, and the
    // original branch p then merges the trunk.
    branchAt(f, "trunk-later", "trunk");
    f.write(protectedFile, source({ 1: "// synthetic line 0; p", 11: "// synthetic line 10; trunk" }));
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic later trunk package change with its row");
    const trunkLaterRows = rows();
    branchAt(f, "p-update", "p");
    mergeCommit(f, "trunk-later", () => f.write(changesPath, table + trunkLaterRows));
    await passes(f);

    // The same single-base merge resolved by hand to the trunk's content drops
    // the stacked branch's recorded change.
    branchAt(f, "trunk-drops-stacked", "trunk");
    mergeCommit(f, "stacked", () => {
      registerBoth();
      f.git("checkout", "trunk", "--", protectedFile);
    });
    await fails(f, dropped);
    // And the stacked branch's update merge that keeps only its own content
    // drops the trunk's later change.
    branchAt(f, "stacked-drops-trunk", "stacked");
    mergeCommit(f, "trunk-later", () => {
      f.write(changesPath, table + trunkLaterRows + stackedRow);
      f.git("checkout", "stacked", "--", protectedFile);
    });
    await fails(f, dropped);
  });

  test("a merge cannot pass as git's clean merge through merge attributes it commits itself", async t => {
    const f = await gitFixture(t);
    const { base } = forkedTrunk(f);
    const dropped = /whole:packages\/execution\/: merge [0-9a-f]{40} drops a protected change of one parent/;
    const three = middle => ["// synthetic: true", ...middle, "// synthetic end"].join("\n") + "\n";
    branchAt(f, "three", base);
    f.write(protectedFile, three(["// synthetic middle"]));
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic package change with its row");
    const rows = () => f.read(changesPath).slice(table.length);
    const startRows = rows();
    // The trunk deletes the middle line with its row; the side edits the same
    // line with its row. Git leaves this conflicted.
    branchAt(f, "trunk-deletes", "three");
    f.write(protectedFile, three([]));
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic deletion with its row");
    const trunkRow = rows().slice(startRows.length);
    branchAt(f, "side-edits", "three");
    f.write(protectedFile, three(["// synthetic middle; side"]));
    appendRow(f, exec, scopeHash(f, exec));
    f.commit("synthetic edit with its row");
    const sideRow = rows().slice(startRows.length);
    await passes(f);

    // The merge keeps the side's content, dropping the trunk's recorded
    // deletion, and fails ...
    const keepSide = () => {
      f.write(changesPath, table + startRows + trunkRow + sideRow);
      f.git("checkout", "side-edits", "--", protectedFile);
    };
    branchAt(f, "drops-deletion", "trunk-deletes");
    mergeCommit(f, "side-edits", keepSide);
    await fails(f, dropped);
    // ... also when the merge commits a union merge rule, under which Git's
    // merge of the two parents would be exactly the side's content.
    branchAt(f, "union-drops-deletion", "trunk-deletes");
    mergeCommit(f, "side-edits", () => {
      keepSide();
      f.write(".gitattributes", "packages/** merge=union\n");
    });
    await fails(f, dropped);
  });

  // F6 of the second #46 review: the register's rows are append-only against
  // the merge base with the base the change is checked against.
  const rowsOf = f => f.read(changesPath).slice(table.length).split(/(?<=\n)/).filter(Boolean);
  const setRows = (f, rows) => f.write(changesPath, table + rows.join(""));
  const deletedRow = /protected change row of merge base [0-9a-f]{40} was deleted or rewritten: \| whole:packages\/execution\/ \|/;
  function recordedChanges(f, markers) {
    for (const marker of markers) {
      f.write(protectedFile, "// synthetic: true; " + marker + "\n");
      appendRow(f, exec, scopeHash(f, exec));
      f.commit("synthetic package change " + marker + " with its row");
    }
    return f.git("rev-parse", "HEAD");
  }
  // Every other rule accepts the register; only the append-only rule reports.
  async function onlyRowError(f, pattern, base) {
    const check = await fails(f, pattern, base);
    assert.doesNotMatch(check.stderr, /approval|digest changed|merge [0-9a-f]{40} (?:drops|ends)/);
  }

  test("protected change rows are append-only: appending passes; deleting, rewriting, reordering or inserting a row fails", async t => {
    const f = await gitFixture(t);
    const base = recordedChanges(f, ["first", "second"]);
    const [first, second] = rowsOf(f);
    await passes(f, base);

    // Deleting a row that is no longer current passed every gate before (S11).
    branchAt(f, "deletes", base);
    setRows(f, [second]);
    await onlyRowError(f, deletedRow, base);
    f.commit("synthetic deletion of a recorded row");
    await onlyRowError(f, deletedRow, base);

    branchAt(f, "rewrites", base);
    setRows(f, [first.replace("Synthetic reason", "Synthetic reworded reason"), second]);
    await fails(f, deletedRow, base);
    setRows(f, [first.replace(" | self | ", " |  self | "), second]);
    await fails(f, deletedRow, base);

    branchAt(f, "reorders", base);
    setRows(f, [second, first]);
    await onlyRowError(f, /protected change row of merge base [0-9a-f]{40} was moved out of its order: \| whole:packages\/execution\//, base);
    f.commit("synthetic reordering of the recorded rows");
    await onlyRowError(f, /was moved out of its order/, base);

    branchAt(f, "appends", base);
    f.write(file, initial.replace("return 1", "return 4"));
    const row = approvalRow("pinned", regionHash(f.root, f.region));
    setRows(f, [first, row, second]);
    await onlyRowError(f, /protected change row was inserted before the last row of merge base [0-9a-f]{40} instead of appended: \| pinned \|/, base);
    setRows(f, [first, second, row]);
    await passes(f, base);
    f.commit("synthetic region change with its appended row");
    await passes(f, base);
    f.write("later.synthetic.md", "Synthetic later change.\n");
    f.commit("synthetic later change");
    await passes(f, base);

    // A base that does not resolve fails closed.
    await fails(f, /cannot check that protected change rows are append-only against refs\/heads\/synthetic-missing/,
      "refs/heads/synthetic-missing");
  });

  test("a trunk update merge and the pull-request merge checkout may interleave the rows they carry, but never drop or move a trunk row", async t => {
    const f = await gitFixture(t);
    const trunk = f.git("symbolic-ref", "--short", "HEAD");
    const fork = recordedChanges(f, ["first"]);
    branchAt(f, "pr", fork);
    f.write(file, initial.replace("return 1", "return 4"));
    appendRow(f, "pinned", regionHash(f.root, f.region));
    f.commit("synthetic region change with its row");
    const [first, prRow] = rowsOf(f);
    f.git("checkout", "--quiet", trunk);
    const trunkTip = recordedChanges(f, ["trunk"]);
    const [, trunkRow] = rowsOf(f);

    // Both register tails conflict; either order of the two sides' rows keeps
    // every trunk row in its order. The stale fork base passes as well.
    for (const [name, rows] of [["branch-first", [first, prRow, trunkRow]], ["trunk-first", [first, trunkRow, prRow]]]) {
      branchAt(f, name, "pr");
      mergeCommit(f, trunk, () => setRows(f, rows));
      await passes(f, trunkTip);
      await passes(f, fork);
      // A row added after the update merge is appended.
      f.write(protectedFile, "// synthetic: true; " + name + " after the update merge\n");
      appendRow(f, exec, scopeHash(f, exec));
      f.commit("synthetic package change after the update merge");
      await passes(f, trunkTip);
    }
    // GitHub's pull-request checkout merges the head onto the trunk tip.
    f.git("checkout", "--quiet", "--detach", trunkTip);
    mergeCommit(f, "branch-first");
    await passes(f, trunkTip);

    // A head that inserted its row before a row of its own merge base is
    // refused in GitHub's merge checkout as well, where the head is the merged
    // side: Git merges the two registers cleanly, and the merged side is
    // judged against its own merge base.
    branchAt(f, "inserts", fork);
    f.write(file, initial.replace("return 1", "return 5"));
    setRows(f, [approvalRow("pinned", regionHash(f.root, f.region)), first]);
    f.commit("synthetic region change with an inserted row");
    const inserted = /protected change row was inserted before the last row of merge base [0-9a-f]{40} instead of appended/;
    await onlyRowError(f, inserted, trunkTip);
    f.git("checkout", "--quiet", "--detach", trunkTip);
    mergeCommit(f, "inserts");
    await onlyRowError(f, new RegExp(inserted.source + " \\(in merged side [0-9a-f]{40}\\): \\| pinned \\|"), trunkTip);

    branchAt(f, "drops-trunk-row", "pr");
    mergeCommit(f, trunk, () => setRows(f, [first, prRow]));
    await fails(f, deletedRow, trunkTip);
    branchAt(f, "moves-trunk-row", "pr");
    mergeCommit(f, trunk, () => setRows(f, [trunkRow, first, prRow]));
    await onlyRowError(f, /protected change row of merge base [0-9a-f]{40} was moved out of its order: \| whole:packages\/execution\//, trunkTip);
  });

  test("an import of unrelated histories passes without judging the imported history again, and later rows stay append-only", async t => {
    const f = await gitFixture(t);
    recordedChanges(f, ["first", "second"]);
    const [, second] = rowsOf(f);
    // The imported history once deleted a row that was no longer current.
    setRows(f, [second]);
    const source = f.commit("synthetic deletion of a recorded row");
    f.git("checkout", "--quiet", "--orphan", "host");
    f.git("rm", "-r", "--quiet", "--force", ".");
    f.write("host.synthetic.md", "Synthetic host repository.\n");
    const hostRoot = f.commit("synthetic host root");
    // The import head shares no history with the host: no row predates it.
    f.git("checkout", "--quiet", "--detach", source);
    await passes(f, hostRoot);
    branchAt(f, "import", hostRoot);
    mergeCommit(f, source, undefined, "--allow-unrelated-histories");
    await passes(f, hostRoot);
    f.git("checkout", "--quiet", "host");
    mergeCommit(f, "import");
    const host = recordedChanges(f, ["after the import"]);
    await passes(f, host);
    const [kept, afterImport] = rowsOf(f);
    assert.equal(kept, second);
    branchAt(f, "deletes-after-import", host);
    setRows(f, [afterImport]);
    await onlyRowError(f, deletedRow, host);
  });

  // Fragments: one register file per queue item in docs/audit/protected-changes.d/.
  const fragmentDir = "docs/audit/protected-changes.d/";
  const fragment = name => fragmentDir + name + ".md";
  function appendFragmentRow(f, name, id, hash) {
    let text = table;
    try { text = f.read(fragment(name)); } catch { /* a new fragment starts with the table header */ }
    f.write(fragment(name), text + approvalRow(id, hash));
  }
  const fragmentRows = (f, name) => f.read(fragment(name)).slice(table.length).split(/(?<=\n)/).filter(Boolean);
  const setFragmentRows = (f, name, rows) => f.write(fragment(name), table + rows.join(""));

  test("rows in a fragment are accepted before and after the commit and through a two-parent merge", async t => {
    const f = await gitFixture(t);
    const { fork, base } = forkedTrunk(f);
    branchAt(f, "fragment-rows", fork);
    f.write(file, initial.replace("return 1", "return 4"));
    appendFragmentRow(f, "item-a", "pinned", regionHash(f.root, f.region));
    await passes(f);
    f.commit("synthetic region change with its fragment row");
    await passes(f);
    f.write(protectedFile, "// synthetic: true; changed\n");
    appendFragmentRow(f, "item-a", exec, scopeHash(f, exec));
    f.commit("synthetic package change with a second fragment row");
    await passes(f);
    // The pull-request merge shape: the carried fragment rows keep their
    // introducing commits inside the merged side.
    branchAt(f, "merged-fragments", base);
    mergeCommit(f, "fragment-rows");
    await passes(f, base);
    // A second item's fragment on top; the shared file never changes.
    f.write(protectedFile, "// synthetic: true; changed by item b\n");
    appendFragmentRow(f, "item-b", exec, scopeHash(f, exec));
    await passes(f, base);
    f.commit("synthetic package change with its own fragment");
    await passes(f, base);
    assert.equal(f.read(changesPath), table);
    // A row is valid or invalid whichever file holds it: a fragment row for an
    // adjacent-only edit fails exactly like a shared-file row.
    f.write(file, initial.replace("return 1", "return 6"));
    const other = regionHash(f.root, f.region);
    f.write(file, initial.replace("return 1", "return 4").replace("return 2", "return 3"));
    appendFragmentRow(f, "item-c", "pinned", other);
    await fails(f, /pinned: self approval did not introduce the recorded protected digest/, base);
  });

  test("the same row in the shared file and a fragment, or in two fragments, fails as a duplicate", async t => {
    const f = await gitFixture(t);
    f.write(file, initial.replace("return 1", "return 4"));
    const row = approvalRow("pinned", regionHash(f.root, f.region));
    f.write(changesPath, table + row);
    await passes(f);
    f.write(fragment("item-a"), table + row);
    await fails(f, /duplicate protected change approval: pinned \(docs\/audit\/protected-changes\.d\/item-a\.md\)/);
    f.write(changesPath, table);
    await passes(f);
    f.write(fragment("item-b"), table + row);
    await fails(f, /duplicate protected change approval: pinned \(docs\/audit\/protected-changes\.d\/item-b\.md\)/);
    rmSync(join(f.root, fragment("item-b")));
    await passes(f);
  });

  test("a malformed fragment fails; README.md is ignored and any other entry in the directory fails", async t => {
    const f = await gitFixture(t);
    f.write(fragmentDir + "README.md", "# Synthetic notes\n\n" + table + "| not | a | row |\n");
    await passes(f);
    f.write(fragment("item-a"), table);
    await passes(f);
    for (const [text, pattern] of [
      ["No table in this synthetic fragment.\n", /item-a\.md: protected changes table: expected one region, found 0/],
      [table + table, /item-a\.md: protected changes table: expected one region, found 2/],
      [table.replace("| --- | --- |", "| --- |"), /item-a\.md: malformed protected changes table/],
      [table + "| pinned | not-a-digest | self | Synthetic reason | frontier review: pending |\n", /item-a\.md: malformed protected change row/],
      [table + approvalRow("pinned", "a".repeat(64)).replace("frontier review: pending", "frontier review: done"), /item-a\.md: malformed protected change row/],
    ]) {
      f.write(fragment("item-a"), text);
      await fails(f, pattern);
    }
    rmSync(join(f.root, fragment("item-a")));
    await passes(f);
    for (const stray of ["notes.txt", "nested/item-c.md", "bad name.md", ".hidden.md", "README.txt"]) {
      f.write(fragmentDir + stray, table);
      await fails(f, /unexpected entry in docs\/audit\/protected-changes\.d\//);
      rmSync(join(f.root, fragmentDir + stray.split("/")[0]), { recursive: true });
    }
    await passes(f);
    // A missing directory is fine.
    rmSync(join(f.root, fragmentDir), { recursive: true });
    await passes(f);
  });

  test("register order is stable: the shared file, then fragments in sorted file-name order", async t => {
    const shared = approvalRow("whole:packages/one/", "1".repeat(64));
    const rowA = approvalRow("whole:packages/two/", "2".repeat(64));
    const rowB = approvalRow("whole:packages/three/", "3".repeat(64));
    assert.deepEqual(fragmentPaths(["x.md", fragment("b"), fragmentDir + "README.md", fragment("a"), fragment("A")]),
      [fragment("A"), fragment("a"), fragment("b")]);
    const files = [
      { path: changesPath, source: "# Title\n\n" + table + shared },
      { path: fragment("a"), source: table + rowA },
      { path: fragment("b"), source: Buffer.from(table + rowB) },
    ];
    assert.deepEqual([...parseRegister(files).keys()],
      ["whole:packages/one/:" + "1".repeat(64), "whole:packages/two/:" + "2".repeat(64), "whole:packages/three/:" + "3".repeat(64)]);
    assert.equal(parseRegister([]).size, 0);
    assert.equal(formatMergedView(indexRows(files)),
      "| Source | Region | New SHA-256 | Commit | Reason | Frontier review |\n| --- | --- | --- | --- | --- | --- |\n" +
      "| " + changesPath + " " + shared + "| " + fragment("a") + " " + rowA + "| " + fragment("b") + " " + rowB);
    assert.throws(() => indexRows([...files, { path: fragment("c"), source: table + rowA }]), /duplicate protected change approval/);
    // Git history gives the same order, whatever order the files were written in.
    const repo = createSyntheticRepo(t);
    repo.write(fragment("b"), table + rowB);
    repo.write(fragment("a"), table + rowA);
    repo.write(fragmentDir + "README.md", "Synthetic.\n");
    repo.write(fragmentDir + "nested/c.md", table);
    repo.write(changesPath, table + shared);
    repo.commit("synthetic register");
    assert.deepEqual(registerFilesAt(repo.root, "HEAD", PROTECTED_REGISTER).map(entry => entry.path), [changesPath, fragment("a"), fragment("b")]);
    const index = await runScript("./protected-changes-index.mjs", ["--revision", "HEAD"], repo.root);
    assert.equal(index.status, 0, index.stderr);
    assert.equal(index.stdout, formatMergedView(indexRows(files)));
  });

  test("register-self-row writes new rows to the item's fragment, never to the shared file", async t => {
    const f = await gitFixture(t);
    f.write(file, initial.replace("return 1", "return 4"));
    const hash = regionHash(f.root, f.region);
    const header = id => "# Protected source changes: " + id + "\n\n" + table;
    assert.equal(writeSelfRow(f.root, { id: "item-a", region: "pinned", sha256: hash, reason: "Synthetic reason" }), fragment("item-a"));
    assert.equal(f.read(fragment("item-a")), header("item-a") + approvalRow("pinned", hash));
    assert.equal(f.read(changesPath), table);
    await passes(f);
    assert.throws(() => writeSelfRow(f.root, { id: "item-a", region: "pinned", sha256: hash, reason: "Synthetic reason" }), /already recorded/);
    for (const bad of [{ id: "../item" }, { id: "README" }, { id: "" }, { region: "pin|ned" }, { region: " pinned" },
      { sha256: "abc" }, { reason: "" }, { reason: "two\nlines" }]) {
      assert.throws(() => writeSelfRow(f.root, { id: "item-z", region: "pinned", sha256: hash, reason: "Synthetic reason", ...bad }), /invalid/);
    }
    f.commit("synthetic region change with its fragment row");
    await passes(f);

    // The CLI takes the item from the queue branch name.
    const cli = (...args) => runScript("./register-self-row.mjs", args, f.root);
    branchAt(f, "queue/item-b-2026-12-12", "HEAD");
    f.write(protectedFile, "// synthetic: true; changed\n");
    let run = await cli(exec, scopeHash(f, exec), "Synthetic reason");
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /docs\/audit\/protected-changes\.d\/item-b\.md/);
    assert.equal(f.read(fragment("item-b")), header("item-b") + approvalRow(exec, scopeHash(f, exec)));
    assert.equal(f.read(changesPath), table);
    await passes(f);
    // --id names the item explicitly; another branch needs it.
    branchAt(f, "plain-branch", "HEAD");
    run = await cli(exec, scopeHash(f, exec), "Synthetic reason");
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /not queue\/<item-id>-<date>/);
    f.write(file, initial.replace("return 1", "return 5"));
    run = await cli("--id", "item-c", "pinned", regionHash(f.root, f.region), "Synthetic reason");
    assert.equal(run.status, 0, run.stderr);
    assert.equal(f.read(fragment("item-c")), header("item-c") + approvalRow("pinned", regionHash(f.root, f.region)));
    await passes(f);
    assert.notEqual((await cli("pinned", "x")).status, 0);
    assert.equal(itemFromBranch("queue/gate-g2b-protected-changes-fragments-2026-12-12"), "gate-g2b-protected-changes-fragments");
    assert.equal(itemFromBranch("main"), null);
    assert.equal(itemFromBranch("queue/item-2026-12"), null);
  });

  test("fragment rows are append-only in their own file: appending passes; deleting, rewriting, reordering, moving or deleting the fragment fails", async t => {
    const f = await gitFixture(t);
    for (const marker of ["first", "second"]) {
      f.write(protectedFile, "// synthetic: true; " + marker + "\n");
      appendFragmentRow(f, "item-a", exec, scopeHash(f, exec));
      f.commit("synthetic package change " + marker + " with its fragment row");
    }
    const base = f.git("rev-parse", "HEAD");
    const [first, second] = fragmentRows(f, "item-a");
    await passes(f, base);
    const deleted = /item-a\.md: protected change row of merge base [0-9a-f]{40} was deleted or rewritten: \| whole:packages\/execution\/ \|/;

    branchAt(f, "fragment-deletes", base);
    setFragmentRows(f, "item-a", [second]);
    await onlyRowError(f, deleted, base);
    f.commit("synthetic deletion of a recorded fragment row");
    await onlyRowError(f, deleted, base);

    branchAt(f, "fragment-rewrites", base);
    setFragmentRows(f, "item-a", [first.replace("Synthetic reason", "Synthetic reworded reason"), second]);
    await fails(f, deleted, base);

    branchAt(f, "fragment-reorders", base);
    setFragmentRows(f, "item-a", [second, first]);
    await onlyRowError(f, /item-a\.md: protected change row of merge base [0-9a-f]{40} was moved out of its order/, base);

    // A row never moves to another file, not even to the shared file.
    branchAt(f, "fragment-moves", base);
    setFragmentRows(f, "item-a", [second]);
    setFragmentRows(f, "item-b", [first]);
    await onlyRowError(f, deleted, base);
    rmSync(join(f.root, fragment("item-b")));
    f.write(changesPath, table + first);
    await onlyRowError(f, deleted, base);

    branchAt(f, "fragment-removed", base);
    f.write(changesPath, table);
    rmSync(join(f.root, fragment("item-a")));
    await fails(f, deleted, base);
    f.commit("synthetic deletion of a fragment");
    await fails(f, deleted, base);

    branchAt(f, "fragment-appends", base);
    f.write(file, initial.replace("return 1", "return 4"));
    const row = approvalRow("pinned", regionHash(f.root, f.region));
    setFragmentRows(f, "item-a", [first, row, second]);
    await onlyRowError(f, /item-a\.md: protected change row was inserted before the last row of merge base [0-9a-f]{40} instead of appended: \| pinned \|/, base);
    setFragmentRows(f, "item-a", [first, second, row]);
    await passes(f, base);
    f.commit("synthetic region change with its appended fragment row");
    await passes(f, base);
  });

  // The tests above run the gate in-process; this one runs the command too and
  // proves both give the same status, output and errors byte for byte.
  test("in-process main gives the command's exit status, standard output and standard error, and leaves the process exit code alone", async t => {
    const f = await gitFixture(t);
    const same = async (argv, status) => {
      const command = await runScript("./check-protected.mjs", argv, f.root);
      const exitCode = process.exitCode;
      assert.deepEqual(inProcessGate(argv, f.root), command, JSON.stringify(argv));
      assert.equal(process.exitCode, exitCode);
      // No --base: both read the same base from the environment, so only
      // their agreement is asserted, not a verdict.
      if (status !== undefined) assert.equal(command.status, status, command.stderr);
      return command;
    };
    let command = await same(["--base", "origin/main"], 0);
    assert.match(command.stdout, /^protected regions ok: 1 regions, \d+ whole-path protections\n$/);
    assert.equal(command.stderr, "");
    await same([]);
    for (const argv of [["--base"], ["--base", ""], ["--base", "-x"], ["--other", "origin/main"], ["--base", "origin/main", "extra"]]) {
      command = await same(argv, 1);
      assert.equal(command.stderr, "protected regions check failed: usage: check-protected.mjs [--base <ref>]\n");
      assert.equal(command.stdout, "");
    }
    // A failing check with several error lines, one of them from the base.
    f.write(file, initial.replace("return 1", "return 4"));
    command = await same(["--base", "refs/heads/synthetic-missing"], 1);
    assert.match(command.stderr, /^protected regions check failed: pinned: protected digest changed .*\ncannot check that protected change rows are append-only against refs\/heads\/synthetic-missing: .*\n$/);
    assert.equal(command.stdout, "");
    // Inputs only an in-process caller can give fail closed with the usage error.
    for (const argv of [undefined, "--base origin/main", ["--base", 5]]) {
      assert.deepEqual(inProcessGate(argv, f.root), { status: 1, signal: null, stdout: "",
        stderr: "protected regions check failed: usage: check-protected.mjs [--base <ref>]\n" });
    }
  });

  // The gate run as the CLI, counting every Git process it starts: a preload
  // outside the repository wraps spawnSync and writes the count on exit.
  async function countedCheck(t, root, base) {
    const dir = mkdtempSync(join(tmpdir(), "bark-regions-spawns-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const counter = join(dir, "count.mjs");
    writeFileSync(counter, [
      "import childProcess from \"node:child_process\";",
      "import { writeFileSync } from \"node:fs\";",
      "import { syncBuiltinESMExports } from \"node:module\";",
      "const spawn = childProcess.spawnSync;",
      "let count = 0;",
      "childProcess.spawnSync = function (...args) { count += 1; return spawn.apply(this, args); };",
      "syncBuiltinESMExports();",
      "process.on(\"exit\", () => writeFileSync(new URL(\"./count.txt\", import.meta.url), String(count)));",
    ].join("\n"));
    const check = await runScript("./check-protected.mjs", ["--base", base], root, ["--import", pathToFileURL(counter).href]);
    return { check, spawns: Number(readFileSync(join(dir, "count.txt"), "utf8")) };
  }

  test("the gate batches its Git reads: the processes it starts do not grow with the number of merged row branches", async t => {
    const spawnsAfter = async merges => {
      const f = await gitFixture(t);
      const trunk = f.git("symbolic-ref", "--short", "HEAD");
      for (let i = 0; i < merges; i++) {
        branchAt(f, "item-" + i, trunk);
        f.write(file, initial.replace("return 1", "return " + (10 + i)));
        appendFragmentRow(f, "item-" + i, "pinned", regionHash(f.root, f.region));
        f.write("packages/execution/item-" + i + ".synthetic.ts", "// synthetic: true\n");
        appendFragmentRow(f, "item-" + i, exec, scopeHash(f, exec));
        f.commit("synthetic item " + i + " with its rows");
        f.git("checkout", "--quiet", trunk);
        mergeCommit(f, "item-" + i);
      }
      const { check, spawns } = await countedCheck(t, f.root, "origin/main");
      assert.equal(check.status, 0, check.stderr);
      assert.match(check.stdout, /^protected regions ok: /);
      return spawns;
    };
    // Before the batching, every merged row branch added more than twenty
    // processes (a log, ls-tree and show per row and revision).
    const few = await spawnsAfter(2);
    assert.ok(few < 60, "spawned " + few + " Git processes");
    assert.equal(await spawnsAfter(7), few);
  });

  test("the history reader's first-parent register history, parents, ancestry and merge bases equal Git's own", t => {
    const repo = createSyntheticRepo(t);
    const write = (path, text) => repo.write(path, text);
    write(changesPath, table);
    write("other.synthetic.md", "synthetic\n");
    repo.commit("synthetic root");
    const trunk = repo.git("symbolic-ref", "--short", "HEAD");
    const merge = (...args) => repo.git("merge", "--quiet", "--no-ff", ...args);
    // A merge equal to its second parent's register (listed), one equal to its
    // first parent's only (not listed), a mode-only change and criss-cross merges.
    repo.git("checkout", "--quiet", "-b", "rows");
    write(fragmentDir + "item-a.md", table + approvalRow("pinned", "a".repeat(64)));
    repo.commit("synthetic fragment row");
    repo.git("checkout", "--quiet", trunk);
    write("other.synthetic.md", "synthetic trunk\n");
    repo.commit("synthetic unrelated trunk change");
    merge("-m", "synthetic merge carrying a row", "rows");
    repo.git("checkout", "--quiet", "-b", "dropped", "HEAD~1");
    write(changesPath, table + approvalRow("pinned", "b".repeat(64)));
    repo.commit("synthetic shared-file row");
    repo.git("checkout", "--quiet", trunk);
    merge("-s", "ours", "-m", "synthetic merge keeping the first parent", "dropped");
    chmodSync(join(repo.root, changesPath), 0o755);
    repo.commit("synthetic mode change");
    repo.git("checkout", "--quiet", "-b", "cross-a");
    write("a.synthetic.md", "a\n");
    repo.commit("synthetic a");
    repo.git("checkout", "--quiet", "-b", "cross-b", trunk);
    write("b.synthetic.md", "b\n");
    repo.commit("synthetic b");
    merge("-m", "synthetic b takes a", "cross-a");
    repo.git("checkout", "--quiet", "cross-a");
    merge("-m", "synthetic a takes b", "cross-b~1");
    write(fragmentDir + "item-b.md", table + approvalRow("pinned", "c".repeat(64)));
    repo.commit("synthetic second fragment");
    merge("-m", "synthetic criss-cross merge", "cross-b");
    repo.git("checkout", "--quiet", trunk);
    merge("-m", "synthetic trunk takes the criss-cross", "cross-a");

    const history = gitHistory(repo.root);
    const commits = repo.git("rev-list", "HEAD").split("\n");
    for (const start of ["HEAD", ...commits]) {
      assert.deepEqual(history.firstParentLog(start), repo.git("--literal-pathspecs", "log", "--first-parent", "--full-history",
        "--format=%H", start, "--", ...PROTECTED_REGISTER).split("\n").filter(Boolean), start);
    }
    let crissCross = 0;
    for (const line of repo.git("rev-list", "--merges", "--parents", "HEAD").split("\n")) {
      const parents = line.split(" ").slice(1);
      const bases = repo.git("merge-base", "--all", ...parents).split("\n").sort();
      if (bases.length > 1) crissCross += 1;
      assert.deepEqual([...history.mergeBases(parents)].sort(), bases, line);
    }
    assert.equal(crissCross, 1);
    // The row keys and the self-row walk agree with register-self-row.
    assert.deepEqual(history.selfRow({ id: "pinned", hash: "c".repeat(64), commit: "self", reason: "Synthetic reason" }).commit,
      repo.git("rev-parse", "cross-a~1"));
  });

  // Running tests at once is safe only while every test awaits its gate runs.
  // A run that is not awaited races the next change to its repository, and an
  // assertion on its pending promise checks nothing.
  test("gate runs are asynchronous, and every test awaits each run before it changes its repository again", () => {
    const source = ts.createSourceFile("check-protected.synthetic.test.mjs", readFileSync(fileURLToPath(import.meta.url), "utf8"),
      ts.ScriptTarget.Latest, true);
    const nameOf = node => ts.isFunctionDeclaration(node) ? node.name?.text
      : (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && ts.isVariableDeclaration(node.parent) &&
        ts.isIdentifier(node.parent.name) ? node.parent.name.text : undefined;
    const functions = [];
    const collect = node => {
      if (nameOf(node)) functions.push(node);
      ts.forEachChild(node, collect);
    };
    collect(source);
    // What a function returns: its expression body, or the value of each of its
    // own return statements.
    const results = fn => {
      if (!ts.isBlock(fn.body)) return [fn.body];
      const values = [];
      const walk = node => {
        if (ts.isReturnStatement(node) && node.expression) values.push(node.expression);
        else if (!ts.isFunctionLike(node)) ts.forEachChild(node, walk);
      };
      ts.forEachChild(fn.body, walk);
      return values;
    };
    // The named functions of this file that give a promise: async ones, one
    // that builds a promise, and any that returns a call to such a function.
    const promising = new Set();
    for (let grew = true; grew;) {
      grew = false;
      for (const fn of functions) {
        if (promising.has(nameOf(fn))) continue;
        if (fn.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword) || results(fn).some(value =>
          ts.isNewExpression(value) && value.expression.getText(source) === "Promise" ||
          ts.isCallExpression(value) && ts.isIdentifier(value.expression) && promising.has(value.expression.text))) {
          promising.add(nameOf(fn));
          grew = true;
        }
      }
    }
    for (const name of ["runScript", "cliCheck", "gitFixture", "passes", "fails", "onlyRowError", "countedCheck"]) {
      assert.ok(promising.has(name), name + " is missing or gives no promise");
    }
    const unawaited = [];
    const visit = node => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && promising.has(node.expression.text)) {
        let parent = node.parent;
        while (ts.isParenthesizedExpression(parent)) parent = parent.parent;
        if (!ts.isAwaitExpression(parent) && !ts.isReturnStatement(parent) && !(ts.isArrowFunction(parent) && parent.body === node)) {
          unawaited.push("line " + (source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1) + ": " + node.getText(source));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    assert.deepEqual(unawaited, []);
  });
});

test("self row lookups remember only answers that cannot change: never HEAD, never a failure", t => {
  const repo = createSyntheticRepo(t);
  const path = "docs/synthetic-register.md";
  const write = source => {
    mkdirSync(dirname(join(repo.root, path)), { recursive: true });
    writeFileSync(join(repo.root, path), source);
  };
  const lookup = () => resolveSelfRow(repo.root, path, markdown => markdown.includes("| synthetic row |"));
  write("before\n");
  repo.commit("register without the row");
  assert.equal(lookup().commit, null);
  assert.equal(readGitFile(repo.root, "HEAD", path).toString("utf8"), "before\n");

  // HEAD moves: the same calls in the same process must read the new commit.
  write("| synthetic row |\n");
  const added = repo.commit("add the row");
  assert.equal(lookup().commit, added);
  assert.equal(readGitFile(repo.root, "HEAD", path).toString("utf8"), "| synthetic row |\n");
  write("after\n");
  const removed = repo.commit("remove the row");
  assert.equal(lookup().commit, null);

  // A commit this repository does not have yet fails, and is read normally once it arrives.
  const other = createSyntheticRepo(t);
  mkdirSync(dirname(join(other.root, path)), { recursive: true });
  writeFileSync(join(other.root, path), "from elsewhere\n");
  const foreign = other.commit("a commit from another repository");
  assert.throws(() => readGitFile(repo.root, foreign, path), /cannot read local register history/);
  repo.git("fetch", "--quiet", other.root, foreign);
  assert.equal(readGitFile(repo.root, foreign, path).toString("utf8"), "from elsewhere\n");
  // The answers already remembered for full ids are still right.
  assert.equal(readGitFile(repo.root, added, path).toString("utf8"), "| synthetic row |\n");
  assert.equal(readGitFile(repo.root, removed, path).toString("utf8"), "after\n");
});

test("resolveSelfRow pins prospective parents to the resolved HEAD commit when HEAD moves between validations", t => {
  const repo = createSyntheticRepo(t);
  const regPath = "docs/synthetic-register.md";
  const findingPath = "packages/demo/finding.txt";
  const write = (rel, source) => {
    mkdirSync(dirname(join(repo.root, rel)), { recursive: true });
    writeFileSync(join(repo.root, rel), source);
  };
  write(regPath, "header\n");
  write(findingPath, "v0\n");
  repo.commit("base commit before row-1");
  write(regPath, "header\n| row-1 |\n");
  write(findingPath, "v1\n");
  const commitA = repo.commit("commit A with row-1 and finding v1");

  const git = memoizedRegisterGit();
  const first = resolveSelfRow(repo.root, regPath, md => md.includes("| row-1 |"), git);
  assert.equal(first.commit, commitA);

  // Move HEAD from A to B while the same pass's memoizedRegisterGit is still active:
  // B adds row-2 without changing findingPath. Worktree still has findingPath = v1.
  write(regPath, "| row-1 |\n| row-2 |\n");
  const commitB = repo.commit("commit B adds row-2 without changing finding");
  assert.notEqual(commitA, commitB);

  // Prospective lookup for row-2 sees cached HEAD = commitA, so parents MUST be [commitA]
  // (never literal "HEAD"), preventing a comparison against moved HEAD (commitB).
  const second = resolveSelfRow(repo.root, regPath, md => md.includes("| row-2 |"), git);
  assert.equal(second.commit, null);
  assert.deepEqual(second.parents, [commitA]);
  // Comparing worktree findingPath ("v1\n") against second.parents[0] (commitA) sees no change.
  assert.equal(readGitFile(repo.root, second.parents[0], findingPath, git).toString("utf8"), "v1\n");
});
