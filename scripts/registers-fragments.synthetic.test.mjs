// synthetic: true
// Conflict-free registers (docs-registers-conflict-free): the per-package fragments in
// docs/registers.d/, the pull request and main modes of the index and counts gates, and
// scripts/registers-refresh.mjs, exercised on a throwaway Git repository under the temp folder
// that copies only the files the generators read. Nothing here writes to the checkout.
//
// Usage: node --test scripts/registers-fragments.synthetic.test.mjs
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { modeFlag, registersMode } from "./counts.mjs";

const SOURCE = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPTS = join(SOURCE, "scripts");
const INPUTS = ["README.md", "docs/claims.json", "docs/audit/protected-regions.json", "docs/frontier-todos.md",
  "docs/package-index.md", "docs/e2e-golden.json", "docs/research/bark-map.md", "docs/architecture.md",
  "docs/state-of-the-project.md", "docs/surfaces.json"];
const folders = [];

// Only the trunk ref is set; the pull request base defaults to it (BARK_COMMIT_SCOPE_BASE unset).
const baseEnv = (trunk = "main") => ({ PATH: process.env.PATH, BARK_BASE_REF: trunk });
const IDENTITY = ["-c", "user.name=synthetic", "-c", "user.email=synthetic@example.invalid", "-c", "commit.gpgsign=false"];

// The helpers of one synthetic repository. Every test gets its own copy (copyOf below), so
// tests do not share a work tree and can run side by side.
function repository(root) {
  function git(...args) {
    const run = spawnSync("git", [...IDENTITY, ...args], { cwd: root, env: baseEnv(), encoding: "utf8" });
    return { status: run.status, output: (run.stdout ?? "") + (run.stderr ?? "") };
  }

  function gitOk(...args) {
    const run = git(...args);
    assert.equal(run.status, 0, "git " + args.join(" ") + ": " + run.output);
    return run.output;
  }

  // Runs a real gate script from this checkout with the synthetic repository as its working directory.
  const script = (name, args = [], trunk = "main") => runScript(name, args, root, trunk);

  const changedPaths = () => gitOk("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean).map(line => line.slice(3)).sort();

  function addTest(pkg) {
    const dir = join(root, "packages", pkg, "test");
    const file = readdirSync(dir).filter(name => name.endsWith(".test.ts")).sort()[0];
    appendFileSync(join(dir, file), "\ntest(\"synthetic registers case " + pkg + "\", () => {});\n");
    return "packages/" + pkg + "/test/" + file;
  }

  async function pullRequest(branch, pkg) {
    gitOk("checkout", "-q", "-b", branch, "main");
    const file = addTest(pkg);
    const written = await script("index.mjs");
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

  return { root, gitOk, script, changedPaths, addTest, pullRequest, restore };
}

// Runs a gate script in its own Node process with the arguments, working directory,
// environment and closed, empty stdin that spawnSync gave it. The run is asynchronous, so
// other tests go on meanwhile. Like spawnSync it never rejects: a process that fails to start
// gives status null. The result keeps the { status, output } shape of the old helper.
function runScript(name, args, cwd, trunk) {
  const result = inSlot(() => new Promise(resolve => {
    const child = spawn(process.execPath, [join(SCRIPTS, name), ...args], { cwd, env: baseEnv(trunk) });
    const out = [];
    const err = [];
    child.stdout.on("data", chunk => out.push(chunk));
    child.stderr.on("data", chunk => err.push(chunk));
    child.on("error", () => resolve({ status: null, output: "" }));
    child.on("close", status => resolve({ status, output: Buffer.concat(out).toString("utf8") + Buffer.concat(err).toString("utf8") }));
    child.stdin.on("error", () => {});
    child.stdin.end();
  }));
  // A dropped await would read these fields from the promise itself. Fail loudly instead of
  // comparing undefined, which assert.notEqual(..., 0) would accept.
  for (const field of ["status", "output"]) {
    Object.defineProperty(result, field, { get() { throw new Error("await the script() run before reading ." + field); } });
  }
  return result;
}

// At most this many gate processes run at a time: one per spare CPU, up to eight. A finished
// run hands its slot to the run that has waited longest.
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

// Starts start(item) for every item at once; gives [item, result] pairs in item order.
async function each(items, start) {
  const results = await Promise.all(items.map(start));
  return items.map((item, index) => [item, results[index]]);
}

// Waits for every block to settle, then throws the first failure in list order. That is the
// failure the old one-after-another loop stopped at.
async function inOrder(blocks) {
  const settled = await Promise.allSettled(blocks);
  const failed = settled.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
  return settled.map(result => result.value);
}

function folder(prefix = "registers-fragments-") {
  const path = mkdtempSync(join(tmpdir(), prefix));
  folders.push(path);
  return path;
}

// A byte copy of a synthetic repository (work tree, index, refs and objects) for one test. No
// test writes to the repositories it copies from. cpSync is native and takes a fraction of a
// second here. The fs.cp of fs/promises walks the tree in JavaScript, about 15 times slower.
function copyOf(source) {
  const root = folder();
  cpSync(source, root, { recursive: true, verbatimSymlinks: true });
  return repository(root);
}

// The synthetic main repository every test starts from.
let origin;

// The pull requests pr-alerts and pr-api of the second test. Both are made only once, on a
// copy of main, with that test's own checks (pullRequest). Each test that needs them copies the
// result.
let pullRequests;
function withPullRequests() {
  pullRequests ??= (async () => {
    const { root, pullRequest } = copyOf(origin);
    await pullRequest("pr-alerts", "alerts");
    await pullRequest("pr-api", "api");
    return root;
  })();
  return pullRequests;
}

before(async () => {
  const main = repository(folder());
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "packages", "apps", "docs/registers.d"],
    { cwd: SOURCE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout.split("\0").filter(Boolean);
  for (const path of [...new Set([...listed, ...INPUTS])]) {
    if (!existsSync(join(SOURCE, path))) continue;
    mkdirSync(dirname(join(main.root, path)), { recursive: true });
    copyFileSync(join(SOURCE, path), join(main.root, path));
  }
  main.gitOk("init", "-q", "-b", "main");
  // Make the copy a current main whatever state the checkout is in: fragments from the source,
  // aggregates from the fragments.
  const generated = await main.script("index.mjs", ["--mode=main"]);
  assert.equal(generated.status, 0, generated.output);
  main.gitOk("add", "-A");
  main.gitOk("commit", "-q", "-m", "synthetic main");
  origin = main.root;
});

after(() => {
  for (const path of folders) rmSync(path, { recursive: true, force: true });
});

// Each test works on its own copy of the synthetic repository, so the tests start together.
// Their gate runs take turns on the process slots above.
describe("conflict-free registers on synthetic repositories", { concurrency: true }, () => {
  test("rendering the aggregates from the fragments on main is byte-identical", async () => {
    const { script, changedPaths } = copyOf(origin);
    const check = await script("registers-refresh.mjs", ["--check"]);
    assert.equal(check.status, 0, check.output);
    const write = await script("registers-refresh.mjs");
    assert.equal(write.status, 0, write.output);
    assert.match(write.output, /nothing written/);
    assert.deepEqual(changedPaths(), []);
    for (const [gate, run] of await each(["index.mjs", "counts.mjs"], gate => script(gate, ["--check"]))) {
      assert.equal(run.status, 0, gate + ": " + run.output);
      assert.match(run.output, gate === "index.mjs" ? /main mode/ : /counts ok/);
    }
  });

  test("a pull request that adds a test changes only its fragment and passes", async () => {
    const { root, gitOk, script } = copyOf(await withPullRequests());
    for (const branch of ["pr-alerts", "pr-api"]) {
      gitOk("checkout", "-q", branch);
      assert.equal(registersMode({ root, env: baseEnv() }), "pr");
      const mainMode = script("index.mjs", ["--check", "--mode=main"]);
      for (const [gate, run] of await each(["index.mjs", "counts.mjs"], gate => script(gate, ["--check"]))) {
        assert.equal(run.status, 0, branch + " " + gate + ": " + run.output);
      }
      // The same branch would fail main mode, since its aggregates are stale on purpose.
      assert.notEqual((await mainMode).status, 0);
    }
  });

  test("two pull requests on different packages merge in either order", async () => {
    const pullRequestRoot = await withPullRequests();
    // Each merge order works on its own copy, so the two orders run at the same time.
    const rendered = await inOrder([["merged-1", ["pr-alerts", "pr-api"]], ["merged-2", ["pr-api", "pr-alerts"]]].map(async ([branch, order]) => {
      const { root, gitOk, script, changedPaths, restore } = copyOf(pullRequestRoot);
      gitOk("checkout", "-q", "-b", branch, "main");
      for (const pr of order) gitOk("merge", "-q", "--no-ff", "--no-edit", pr);
      // In main mode after the merges, the fragments are current and the aggregates stale until the refresh.
      const [[, index], [, counts], [, stale]] = await each([["index.mjs", ["--check", "--mode=main"]],
        ["counts.mjs", ["--check", "--mode=main"]], ["registers-refresh.mjs", ["--check"]]], ([gate, args]) => script(gate, args));
      assert.notEqual(index.status, 0);
      assert.match(index.output, /docs\/package-index\.md is stale/);
      assert.match(index.output, /README\.md package table is stale|README\.md has stale counts/);
      assert.doesNotMatch(index.output, /registers\.d/);
      assert.notEqual(counts.status, 0);
      assert.match(counts.output, /README\.md has stale counts/);
      assert.notEqual(stale.status, 0);
      const refresh = await script("registers-refresh.mjs");
      assert.equal(refresh.status, 0, refresh.output);
      assert.ok(changedPaths().every(path => ["README.md", "docs/package-index.md", "docs/architecture.md",
        "docs/state-of-the-project.md", "docs/research/bark-map.md"].includes(path)), changedPaths().join(", "));
      for (const [gate, run] of await each(["index.mjs", "counts.mjs", "registers-refresh.mjs"],
        gate => script(gate, ["--check", ...(gate === "registers-refresh.mjs" ? [] : ["--mode=main"])]))) {
        assert.equal(run.status, 0, branch + " " + gate + ": " + run.output);
      }
      const files = ["README.md", "docs/package-index.md", "docs/state-of-the-project.md"].map(path => readFileSync(join(root, path), "utf8"));
      restore();
      return files;
    }));
    assert.deepEqual(rendered[0], rendered[1]);
  });

  test("a pull request that edits an aggregate's generated part fails naming the fragment", async () => {
    const { root, gitOk, script, restore } = copyOf(await withPullRequests());
    gitOk("checkout", "-q", "pr-alerts");
    // The old habit: regenerate and commit the aggregates on the branch.
    assert.equal((await script("index.mjs", ["--mode=main"])).status, 0);
    const [[, index], [, counts]] = await each(["index.mjs", "counts.mjs"], gate => script(gate, ["--check"]));
    assert.notEqual(index.status, 0);
    assert.match(index.output, /docs\/package-index\.md is stale: this pull request changes a generated part/);
    assert.match(index.output, /update docs\/registers\.d\/alerts\.json instead/);
    assert.notEqual(counts.status, 0);
    assert.match(counts.output, /README\.md has stale counts: this pull request changes a generated part/);
    assert.match(counts.output, /docs\/registers\.d\/alerts\.json/);
    restore();

    // Next, a hand edit of the README package table on a branch that changed no fragment.
    gitOk("checkout", "-q", "-b", "pr-hand-edit", "main");
    const readme = readFileSync(join(root, "README.md"), "utf8");
    writeFileSync(join(root, "README.md"), readme.replace("| [@bark/solana](packages/solana) |", "| [@bark/solana](packages/solana) | hand-edited |"));
    const hand = await script("index.mjs", ["--check"]);
    assert.notEqual(hand.status, 0);
    assert.match(hand.output, /README\.md package table is stale: this pull request changes a generated part/);
    assert.match(hand.output, /docs\/registers\.d\/<package directory>\.json/);
    restore();

    // Prose outside the generated parts stays the pull request's to change.
    writeFileSync(join(root, "docs/architecture.md"), readFileSync(join(root, "docs/architecture.md"), "utf8") + "\nSynthetic prose.\n");
    for (const [gate, run] of await each(["index.mjs", "counts.mjs"], gate => script(gate, ["--check"]))) assert.equal(run.status, 0, gate);
    restore();
  });

  test("a pure refresh pull request passes and a mixed one fails", async () => {
    const { gitOk, script, addTest, restore } = copyOf(await withPullRequests());
    gitOk("checkout", "-q", "-b", "stale-main", "main");
    gitOk("merge", "-q", "--no-ff", "--no-edit", "pr-alerts");
    gitOk("checkout", "-q", "-b", "refresh", "stale-main");
    assert.equal((await script("registers-refresh.mjs")).status, 0);
    gitOk("commit", "-q", "-am", "synthetic refresh");
    for (const [gate, run] of await each(["index.mjs", "counts.mjs"], gate => script(gate, ["--check"], "stale-main"))) {
      assert.equal(run.status, 0, gate + ": " + run.output);
    }
    // The same refresh with a package change in it is no longer a pure refresh pull request.
    addTest("api");
    assert.equal((await script("index.mjs", ["--mode=pr"], "stale-main")).status, 0);
    const mixed = await script("index.mjs", ["--check"], "stale-main");
    assert.notEqual(mixed.status, 0);
    assert.match(mixed.output, /docs\/registers\.d\/api\.json/);
    restore();
  });

  test("main mode catches a stale fragment, a missing fragment and a hand-edited aggregate", async () => {
    const mutations = [
      ["stale fragment", root => {
        const path = join(root, "docs/registers.d/alerts.json");
        const fragment = JSON.parse(readFileSync(path, "utf8"));
        fragment.tests += 1;
        writeFileSync(path, JSON.stringify(fragment, null, 2) + "\n");
      }, /docs\/registers\.d\/alerts\.json is stale/],
      ["missing fragment", root => rmSync(join(root, "docs/registers.d/api.json")), /docs\/registers\.d\/api\.json is missing/],
      ["left-over fragment", root => writeFileSync(join(root, "docs/registers.d/zz-gone.json"),
        readFileSync(join(root, "docs/registers.d/api.json"), "utf8").replace("packages/api", "packages/zz-gone")),
      /docs\/registers\.d\/zz-gone\.json has no package/],
      ["stray file", root => writeFileSync(join(root, "docs/registers.d/notes.txt"), "x\n"), /notes\.txt is not a package fragment/],
      ["malformed fragment", root => writeFileSync(join(root, "docs/registers.d/api.json"), "{}\n"), /docs\/registers\.d\/api\.json is malformed/],
      ["hand-edited package index", root => appendFileSync(join(root, "docs/package-index.md"), "\n| fake-package | 99 |\n"), /docs\/package-index\.md is stale/],
      ["hand-edited README table", root => writeFileSync(join(root, "README.md"), readFileSync(join(root, "README.md"), "utf8")
        .replace("| [@bark/solana](packages/solana) |", "| [@bark/solana](packages/solana) | hand-edited |")), /README\.md package table is stale/],
    ];
    // Each mutation works on its own copy of main, and so does the stale count after them.
    const mutated = mutations.map(async ([name, mutate, expected]) => {
      const { root, gitOk, script, restore } = copyOf(origin);
      gitOk("checkout", "-q", "main");
      mutate(root);
      for (const [mode, run] of await each(["main", "pr"], mode => script("index.mjs", ["--check", "--mode=" + mode]))) {
        assert.notEqual(run.status, 0, name + " (" + mode + ") was not caught");
        assert.match(run.output, expected, name + " (" + mode + ")");
      }
      restore();
    });
    const staleCount = (async () => {
      const { root, script, restore } = copyOf(origin);
      const readme = readFileSync(join(root, "README.md"), "utf8");
      writeFileSync(join(root, "README.md"), readme.replace(/All (\d+) tests run offline/, (_, n) => "All " + (Number(n) + 1) + " tests run offline"));
      const [[, counts], [, refresh]] = await each([["counts.mjs", ["--check", "--mode=main"]], ["registers-refresh.mjs", ["--check"]]],
        ([gate, args]) => script(gate, args));
      assert.notEqual(counts.status, 0);
      assert.match(counts.output, /README\.md has stale counts; run node scripts\/counts\.mjs --write/);
      assert.notEqual(refresh.status, 0);
      restore();
    })();
    await inOrder([...mutated, staleCount]);
  });

  test("the mode follows the flag, the branch and the trunk", async () => {
    const { root, gitOk, script } = copyOf(await withPullRequests());
    assert.equal(registersMode({ root, env: baseEnv(), mode: "pr" }), "pr");
    assert.equal(registersMode({ root, env: baseEnv(), mode: "main" }), "main");
    assert.throws(() => registersMode({ root, env: baseEnv(), mode: "loose" }), /must be pr or main/);
    assert.equal(modeFlag(["--check", "--mode=pr"]).mode, "pr");
    assert.deepEqual(modeFlag(["--check"]), { mode: undefined, rest: ["--check"] });
    assert.throws(() => modeFlag(["--mode=loose"]), /--mode=pr or --mode=main/);
    assert.throws(() => modeFlag(["--mode=pr", "--mode=main"]), /once/);
    const [[, index], [, counts]] = await each([["index.mjs", ["--check", "--mode=loose"]], ["counts.mjs", ["--check", "--mode"]]],
      ([gate, args]) => script(gate, args));
    assert.equal(index.status, 2);
    assert.equal(counts.status, 2);
    gitOk("checkout", "-q", "main");
    assert.equal(registersMode({ root, env: baseEnv() }), "main");
    gitOk("checkout", "-q", "pr-api");
    assert.equal(registersMode({ root, env: baseEnv() }), "pr");
    // CI checks out the event commit detached: a pull request's commit is not on the trunk.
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
});


test("push-to-main emits a non-failing registers-drift notice for package-derived aggregates only", () => {
  gitOk("checkout", "-q", "main");
  // Create a stale aggregate state on main by adding a test and updating only the fragment.
  const testFile = addTest("api");
  const fragOnly = script("index.mjs", ["--mode=pr"]);
  assert.equal(fragOnly.status, 0, fragOnly.output);

  const runWithEnv = (name, args, extraEnv) => {
    const run = spawnSync(process.execPath, [join(SCRIPTS, name), ...args],
      { cwd: root, env: { ...baseEnv(), ...extraEnv }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { status: run.status, output: (run.stdout ?? "") + (run.stderr ?? "") };
  };

  try {
    const pushEnv = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main" };
    // Push to main: package-derived aggregate drift is a non-failing notice.
    const idxPush = runWithEnv("index.mjs", ["--check"], pushEnv);
    assert.equal(idxPush.status, 0, idxPush.output);
    assert.match(idxPush.output, /registers-drift notice \(push to main\)/);
    const cntPush = runWithEnv("counts.mjs", ["--check"], pushEnv);
    assert.equal(cntPush.status, 0, cntPush.output);
    assert.match(cntPush.output, /registers-drift notice \(push to main\)/);

    // Strict gates stay hard-failing: explicit --mode=main, registers-refresh --check, schedule, workflow_dispatch.
    assert.notEqual(runWithEnv("index.mjs", ["--check", "--mode=main"], pushEnv).status, 0);
    assert.notEqual(runWithEnv("counts.mjs", ["--check", "--mode=main"], pushEnv).status, 0);
    assert.notEqual(runWithEnv("registers-refresh.mjs", ["--check"], pushEnv).status, 0);
    assert.notEqual(runWithEnv("index.mjs", ["--check"], { GITHUB_EVENT_NAME: "schedule", GITHUB_REF: "refs/heads/main" }).status, 0);
    assert.notEqual(runWithEnv("counts.mjs", ["--check"], { GITHUB_EVENT_NAME: "schedule", GITHUB_REF: "refs/heads/main" }).status, 0);
    assert.notEqual(runWithEnv("index.mjs", ["--check"], { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main" }).status, 0);

    // Non-package count drift still hard-fails even on push to main.
    const mapPath = join(root, "docs/research/bark-map.md");
    const origMap = readFileSync(mapPath, "utf8");
    writeFileSync(mapPath, origMap.replace(/All (\d+) findings with the chapter/, (_, n) => "All " + (Number(n) + 1) + " findings with the chapter"));
    const nonPkgFail = runWithEnv("counts.mjs", ["--check"], pushEnv);
    assert.notEqual(nonPkgFail.status, 0, "non-package count drift must still fail on push to main");
    writeFileSync(mapPath, origMap);

    // Fragment != source still hard-fails even on push to main.
    addTest("api");
    const fragFail = runWithEnv("index.mjs", ["--check"], pushEnv);
    assert.notEqual(fragFail.status, 0, "fragment drift must still fail on push to main");
  } finally {
    gitOk("checkout", "-q", "--", testFile, "docs/registers.d/api.json", "docs/research/bark-map.md");
  }
});
