import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, before, describe, it } from "node:test";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const gitDir = execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: root, encoding: "utf8" }).trim();

// Every call below that reads or writes the scratch index still uses the source
// Git directory, so its configuration must not reach back into it: no hook
// (post-index-change, fsmonitor) runs, and no shared index file is written there.
const isolation = [["core.hooksPath", "/dev/null"], ["core.fsmonitor", "false"], ["core.splitIndex", "false"]] as const;
const isolated = isolation.flatMap(([key, value]) => ["-c", key + "=" + value]);

// The preflight starts Git itself, so it gets the same overrides through its
// environment, where they outrank the repository's own configuration like -c.
function preflight(cwd: string, gitDirectory: string, index: string, config: readonly (readonly [string, string])[] = isolation) {
  return spawnSync(process.execPath, [join(root, "scripts/runner-preflight.mjs"), "--json"], {
    cwd,
    env: {
      PATH: process.env.PATH, GIT_DIR: gitDirectory, GIT_WORK_TREE: cwd, GIT_INDEX_FILE: index,
      GIT_CONFIG_COUNT: String(config.length),
      ...Object.fromEntries(config.flatMap(([key, value], n) => [["GIT_CONFIG_KEY_" + n, key], ["GIT_CONFIG_VALUE_" + n, value]])),
    },
    encoding: "utf8",
  });
}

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
    // writable developer machine. Compare a materialized HEAD to a scratch index
    // of HEAD; do not copy any uncommitted tracked or untracked source.
    return execFileSync("git", [
      ...isolated, "--no-optional-locks", "--git-dir=" + gitDir, "--work-tree=" + checkout,
      "status", "--porcelain=v1", "-z", "--untracked-files=all",
    ], { cwd: checkout, encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: index } });
  }

  before(async () => {
    scratch = mkdtempSync(join(tmpdir(), "bark-tree-hygiene-"));
    checkout = join(scratch, "checkout");
    mkdirSync(checkout);
    // Stream HEAD without a fixed buffer (see extractHead below).
    await extractHead(root, checkout);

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
    // The real index records the stat data of the developer's checkout, so against the extracted files every
    // status would hash the whole tree again. Record the extracted files' stat data once, in a scratch index.
    // It is read from HEAD, not copied: a copied split index still points at the shared index file in the source
    // Git directory, and Git updates that file's timestamp on every read.
    index = join(scratch, "index");
    for (const args of [["read-tree", "HEAD"], ["update-index", "-q", "--refresh"]]) {
      execFileSync("git", [...isolated, "--git-dir=" + gitDir, "--work-tree=" + checkout, ...args],
        { cwd: checkout, env: { ...process.env, GIT_INDEX_FILE: index } });
    }
    assert.equal(status(), "", "isolated checkout must start clean");
  });

  after(() => {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  });

  it("preflight reports clean and dirty copies without changing either", () => {
    const clean = preflight(checkout, gitDir, index);
    assert.ifError(clean.error);
    assert.equal(clean.status, 0, clean.stderr);
    assert.deepEqual(JSON.parse(clean.stdout), { clean: true, entries: [] });
    const probe = join(checkout, "hygiene-probe.synthetic.json");
    try {
      const content = '{"synthetic":true}\n';
      writeFileSync(probe, content);
      const dirty = preflight(checkout, gitDir, index);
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

  it("preflight never runs a filesystem monitor configured in the repository", () => {
    // A throwaway repository, so the source repository's configuration is not touched.
    const repository = join(scratch!, "monitored");
    const metadata = join(repository, ".git");
    // Git runs the monitor through a shell at the top of the work tree. Relative paths keep the temporary
    // directory's name, which may hold shell metacharacters, out of that shell and of the script.
    const recorded = join(metadata, "monitor-calls");
    const git = (...args: string[]) => execFileSync("git", [...isolated, ...args], {
      cwd: repository, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    });
    mkdirSync(repository);
    git("init", "-q");
    writeFileSync(join(repository, "tracked.synthetic.txt"), "synthetic\n");
    git("add", ".");
    git("-c", "user.name=synthetic", "-c", "user.email=synthetic@example.invalid", "commit", "-q", "-m", "synthetic");
    writeFileSync(join(metadata, "monitor.sh"), "#!/bin/sh\necho call >> .git/monitor-calls\nexit 1\n", { mode: 0o755 });
    git("config", "core.fsmonitor", "sh .git/monitor.sh");
    const run = (config?: typeof isolation | readonly []) => preflight(repository, metadata, join(metadata, "index"), config);

    assert.equal(run().status, 0);
    writeFileSync(join(repository, "hygiene-probe.synthetic.json"), "{}\n");
    assert.equal(run().status, 1);
    assert.equal(existsSync(recorded), false, "preflight ran the configured filesystem monitor");
    // Control: without the overrides the same call does reach the monitor.
    run([]);
    assert.equal(existsSync(recorded), true, "the recording monitor is not reachable, so this test proves nothing");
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
