import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { after, before, describe, it } from "node:test";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const gitDir = execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: root, encoding: "utf8" }).trim();

// Exercise the actual existing offline harnesses for lane-A persistence and
// capture. The scripts they import use synthetic transports or offline inputs.
const modes = [
  ["labels store and recovery", "labels", ["store.test.js", "observability.synthetic.test.js"]],
  ["lifecycle store, policy and generated-doc check", "lifecycle", [
    "log.test.js", "provider.test.js", "repository-contract.synthetic.test.js", "doc.test.js",
  ]],
  ["projection store, replay, and recorder", "projection", [
    "observability.synthetic.test.js", "pipeline-boundaries.synthetic.test.js",
    "pipeline-store.test.js", "repository-contract.synthetic.test.js", "rpc-record.synthetic.test.js", "source.test.js",
  ]],
  ["stream backfill", "stream", ["backfill-run.test.js"]],
  ["eval capture, decay, samplers and frozen reports", "eval", [
    "audit-files.test.js", "capture-provider.test.js", "holdout-protocol.test.js", "sampler-provider.test.js",
  ]],
] as const;

describe("offline tool tree hygiene", { concurrency: false }, () => {
  let scratch: string | undefined;
  let checkout: string;
  let index: string;

  function status(): string {
    // No clone/check-out/index-refresh writes to Git metadata, even on a normal
    // writable developer machine. Compare a materialized HEAD to a private copy of
    // the index, refreshed once in `before`. Git then re-reads only files whose stat
    // data changed, instead of hashing the whole tree at every call. Do not copy any
    // uncommitted tracked or untracked source.
    return execFileSync("git", [
      "--no-optional-locks", "--git-dir=" + gitDir, "--work-tree=" + checkout,
      "-c", "core.fsmonitor=false",
      "status", "--porcelain=v1", "-z", "--untracked-files=all",
    ], { cwd: checkout, encoding: "utf8", env: gitEnvWithIndex(process.env, index) });
  }

  before(async () => {
    scratch = mkdtempSync(join(tmpdir(), "bark-tree-hygiene-"));
    checkout = join(scratch, "checkout");
    mkdirSync(checkout);
    // Stream HEAD without a fixed buffer (see extractHead below).
    await extractHead(root, checkout);

    // Record this checkout's stat data in a standalone private index without touching
    // source Git metadata (including split-index sharedindex.* files) or executing hooks.
    index = preparePrivateIndex(gitDir, checkout, scratch);

    // Copy ignored compiler outputs, including the current versions of the
    // test harnesses. Workspace links point only into the disposable checkout.
    for (const name of readdirSync(join(checkout, "packages"))) {
      const dir = join(checkout, "packages", name);
      const manifest = join(dir, "package.json");
      if (!existsSync(manifest)) continue;
      const built = join(root, "packages", name, "dist");
      if (existsSync(built)) cpSync(built, join(dir, "dist"), { recursive: true });
      const { name: packageName } = JSON.parse(readFileSync(manifest, "utf8")) as { name: string };
      if (!packageName.startsWith("@bark/")) continue;
      const modules = join(checkout, "node_modules", "@bark");
      mkdirSync(modules, { recursive: true });
      symlinkSync(relative(modules, dir), join(modules, packageName.slice("@bark/".length)), "dir");
    }
    assert.equal(status(), "", "isolated checkout must start clean");
  });

  after(() => {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  });

  it("preflight reports clean and dirty copies without changing either", () => {
    const preflight = () => spawnSync(process.execPath, [join(root, "scripts/runner-preflight.mjs"), "--json"], {
      cwd: checkout,
      env: {
        PATH: process.env.PATH,
        GIT_DIR: gitDir,
        GIT_WORK_TREE: checkout,
        GIT_INDEX_FILE: index,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "core.fsmonitor",
        GIT_CONFIG_VALUE_0: "false",
      },
      encoding: "utf8",
    });
    const clean = preflight();
    assert.ifError(clean.error);
    assert.equal(clean.status, 0, clean.stderr);
    assert.deepEqual(JSON.parse(clean.stdout), { clean: true, entries: [] });
    const probe = join(checkout, "hygiene-probe.synthetic.json");
    try {
      const content = '{"synthetic":true}\n';
      writeFileSync(probe, content);
      const dirty = preflight();
      assert.ifError(dirty.error);
      assert.equal(dirty.status, 1, dirty.stderr);
      assert.deepEqual(JSON.parse(dirty.stdout), {
        clean: false,
        entries: [{ status: "??", path: "hygiene-probe.synthetic.json", classification: "unknown" }],
      });
      assert.equal(readFileSync(probe, "utf8"), content);
      assert.equal(status(), "?? hygiene-probe.synthetic.json\0");
    } finally {
      rmSync(probe, { force: true });
    }
    assert.equal(status(), "");
  });

  for (const [mode, packageName, files] of modes) {
    it(mode, () => {
      const externalTemp = mkdtempSync(join(scratch!, "outside-"));
      try {
        const result = spawnSync(process.execPath, [
          "--test", "--test-reporter=tap", ...files.map(file => join("packages", packageName, "dist", "test", file)),
        ], {
          cwd: checkout,
          // No ambient provider endpoints or remote execution flags.
          env: { PATH: process.env.PATH, TMPDIR: externalTemp, TMP: externalTemp, TEMP: externalTemp },
          encoding: "utf8",
          timeout: 60_000,
          maxBuffer: 8 * 1024 * 1024,
        });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.equal(status(), "", "offline tool left checkout dirty");
        assert.deepEqual(readdirSync(externalTemp), [], "offline tool left temporary data");
      } finally {
        rmSync(externalTemp, { recursive: true, force: true });
      }
    });
  }
});

// Materialize HEAD by streaming `git archive HEAD` into `tar -x`. Git's stdout
// pipe is handed to tar as its stdin, so the archive passes through a kernel
// pipe and is never held in memory: no fixed buffer for a large tree to overflow
// (a combined repository's archive is hundreds of MB). This process closes its
// copy of the pipe, so a failed tar stops git with SIGPIPE instead of blocking
// it. `git archive` only reads objects and writes no Git metadata. Both
// children must exit 0.
async function extractHead(cwd: string, target: string): Promise<void> {
  const git = spawn("git", ["archive", "HEAD"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  const tar = spawn("tar", ["-x", "-C", target], { stdio: [git.stdout!, "ignore", "pipe"] });
  git.stdout!.destroy();
  const exited = (child: ChildProcess, label: string) => {
    let stderr = "";
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    return new Promise<string | undefined>(done => {
      child.once("error", error => done(label + ": " + error.message));
      child.once("close", (code, signal) => done(code === 0 ? undefined
        : label + " exited with " + (signal ?? code) + ": " + stderr.trim()));
    });
  };
  const failures = (await Promise.all([exited(git, "git archive HEAD"), exited(tar, "tar -x")]))
    .filter(failure => failure !== undefined);
  assert.deepEqual(failures, [], "streaming git archive HEAD into tar failed");
}

const INHERITED_GIT_CONTEXT_KEYS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE",
  "GIT_SUPER_PREFIX",
] as const;

function gitEnvWithIndex(baseEnv: NodeJS.ProcessEnv, indexFile: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of INHERITED_GIT_CONTEXT_KEYS) delete env[key];
  env.GIT_INDEX_FILE = indexFile;
  return env;
}

function preparePrivateIndex(
  sourceGitDir: string,
  checkoutDir: string,
  scratchDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
): string {
  const emptyHooks = join(scratchDir, "empty-hooks");
  mkdirSync(emptyHooks, { recursive: true });
  const privateIndex = join(scratchDir, "index");
  const sharedIndexes = readdirSync(sourceGitDir).filter(name => name.startsWith("sharedindex."));
  if (sharedIndexes.length > 0) {
    // Isolate split-index reads in a scratch git-dir so Git never freshens, creates, or
    // expires sharedindex.* files in sourceGitDir while still preserving staged entries.
    const scratchGitDir = join(scratchDir, "split-git-dir");
    mkdirSync(scratchGitDir, { recursive: true });
    try {
      copyFileSync(join(sourceGitDir, "index"), join(scratchGitDir, "index"));
      copyFileSync(join(sourceGitDir, "HEAD"), join(scratchGitDir, "HEAD"));
      for (const shared of sharedIndexes) {
        copyFileSync(join(sourceGitDir, shared), join(scratchGitDir, shared));
      }
      for (const entry of ["objects", "refs", "packed-refs"]) {
        const src = join(sourceGitDir, entry);
        if (existsSync(src)) symlinkSync(src, join(scratchGitDir, entry));
      }
      const commonFile = join(sourceGitDir, "commondir");
      if (existsSync(commonFile)) {
        const resolvedCommon = resolve(sourceGitDir, readFileSync(commonFile, "utf8").trim());
        writeFileSync(join(scratchGitDir, "commondir"), resolvedCommon + "\n");
      }
      const staged = execFileSync("git", [
        "--no-optional-locks", "--git-dir=" + scratchGitDir,
        "-c", "core.splitIndex=false",
        "-c", "core.fsmonitor=false",
        "-c", "core.hooksPath=" + emptyHooks,
        "ls-files", "--stage", "-z",
      ], { cwd: checkoutDir, maxBuffer: 64 * 1024 * 1024, env: gitEnvWithIndex(baseEnv, join(scratchGitDir, "index")) });
      execFileSync("git", [
        "--git-dir=" + sourceGitDir, "--work-tree=" + checkoutDir,
        "-c", "core.splitIndex=false",
        "-c", "core.fsmonitor=false",
        "-c", "core.hooksPath=" + emptyHooks,
        "update-index", "-z", "--index-info",
      ], { cwd: checkoutDir, input: staged, env: gitEnvWithIndex(baseEnv, privateIndex) });
    } finally {
      rmSync(scratchGitDir, { recursive: true, force: true });
    }
  } else {
    copyFileSync(join(sourceGitDir, "index"), privateIndex);
  }
  execFileSync("git", [
    "--git-dir=" + sourceGitDir, "--work-tree=" + checkoutDir,
    "-c", "core.splitIndex=false",
    "-c", "core.fsmonitor=false",
    "-c", "core.hooksPath=" + emptyHooks,
    "update-index", "-q", "--refresh",
  ], { cwd: checkoutDir, env: gitEnvWithIndex(baseEnv, privateIndex) });
  return privateIndex;
}

describe("private index isolation", () => {
  it("preserves source split-index metadata, detects tracked edits, and never executes post-index-change hooks", () => {
    const tmp = mkdtempSync(join(tmpdir(), "bark-private-index-iso-"));
    try {
      const repoDir = join(tmp, "repo");
      const workDir = join(tmp, "checkout");
      const scratchDir = join(tmp, "scratch");
      const setupHooks = join(tmp, "setup-hooks");
      mkdirSync(repoDir);
      mkdirSync(workDir);
      mkdirSync(scratchDir);
      mkdirSync(setupHooks);
      const cleanEnv: NodeJS.ProcessEnv = {
        PATH: process.env.PATH,
        HOME: tmp,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
      };
      const git = (...args: string[]) => execFileSync(
        "git",
        ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + setupHooks, ...args],
        { cwd: repoDir, encoding: "utf8", env: cleanEnv },
      );
      git("init", "-q");
      git("config", "user.email", "synthetic@example.invalid");
      git("config", "user.name", "Synthetic");
      git("config", "core.splitIndex", "true");
      git("config", "splitIndex.maxPercentChange", "0");
      git("config", "splitIndex.sharedIndexExpire", "now");
      writeFileSync(join(repoDir, "a.txt"), "one\n");
      git("add", "a.txt");
      git("commit", "-q", "-m", "first");
      writeFileSync(join(repoDir, "b.txt"), "two\n");
      git("add", "b.txt");
      git("commit", "-q", "-m", "second");

      const repoGitDir = join(repoDir, ".git");
      const marker = join(tmp, "hook-ran");
      const hookPath = join(repoGitDir, "hooks", "post-index-change");
      mkdirSync(join(repoGitDir, "hooks"), { recursive: true });
      writeFileSync(hookPath, "#!/bin/sh\ntouch \"" + marker + "\"\n");
      chmodSync(hookPath, 0o755);

      writeFileSync(join(workDir, "a.txt"), "one\n");
      writeFileSync(join(workDir, "b.txt"), "two\n");

      const sharedNames = readdirSync(repoGitDir).filter(name => name.startsWith("sharedindex.")).sort();
      assert.ok(sharedNames.length > 0, "expected a split-index sharedindex.* file");
      const past = new Date(Date.now() - 60_000);
      for (const name of sharedNames) utimesSync(join(repoGitDir, name), past, past);
      const beforeShared = sharedNames.map(name => [name, statSync(join(repoGitDir, name)).mtimeMs]);
      const beforeIndexBytes = readFileSync(join(repoGitDir, "index"));

      const fsmonitorMarker = join(tmp, "fsmonitor-ran");
      const fsmonitorScript = join(tmp, "fsmonitor.sh");
      writeFileSync(fsmonitorScript, ["#!/bin/sh", `touch "${fsmonitorMarker}"`, "printf \"\\0\""].join("\n") + "\n");
      chmodSync(fsmonitorScript, 0o755);
      git("config", "core.fsmonitor", fsmonitorScript);

      // Simulate a hostile inherited GIT_INDEX_FILE pointing at a non-existent relative path.
      const pollutedEnv: NodeJS.ProcessEnv = { ...cleanEnv, GIT_INDEX_FILE: ".git/index" };
      const privateIndex = preparePrivateIndex(repoGitDir, workDir, scratchDir, pollutedEnv);
      const privateStatus = () => execFileSync("git", [
        "--no-optional-locks", "--git-dir=" + repoGitDir, "--work-tree=" + workDir,
        "-c", "core.fsmonitor=false",
        "status", "--porcelain=v1", "-z", "--untracked-files=all",
      ], { cwd: workDir, encoding: "utf8", env: gitEnvWithIndex(pollutedEnv, privateIndex) });

      assert.equal(privateStatus(), "", "private index should report clean checkout");

      // Deliberately mutate a tracked file with same-length content and a controlled mtime change.
      writeFileSync(join(workDir, "a.txt"), "ONE\n");
      const bumped = new Date(Date.now() + 5_000);
      utimesSync(join(workDir, "a.txt"), bumped, bumped);
      assert.equal(privateStatus(), " M a.txt\0", "private index must detect tracked-file modifications");

      const afterShared = readdirSync(repoGitDir)
        .filter(name => name.startsWith("sharedindex."))
        .sort()
        .map(name => [name, statSync(join(repoGitDir, name)).mtimeMs]);
      assert.deepEqual(afterShared, beforeShared, "source sharedindex.* files must not be modified, added, or removed");
      assert.deepEqual(readFileSync(join(repoGitDir, "index")), beforeIndexBytes, "source index bytes must remain untouched");
      assert.equal(existsSync(marker), false, "source post-index-change hook must not run");
      assert.equal(existsSync(fsmonitorMarker), false, "source core.fsmonitor callback must not run");
      assert.equal(git("-c", "core.fsmonitor=false", "status", "--porcelain"), "", "source repository index must remain readable and clean");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
