#!/usr/bin/env node
// Shared read-only Git provenance for self-referencing register rows (merge-aware),
// and the writer of new protected change rows into per-item fragment files.
// Usage: node scripts/register-self-row.mjs [--id <item-id>] <region> <sha256> <reason>
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { historyBlobs, nulFields } from "./security-scan-io.mjs";

export function registerGit(root, args, input, statuses = [0]) {
  const command = spawnSync("git", args, {
    cwd: root, input, maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
  // `statuses` lists the exit codes that are answers rather than failures (for
  // example `git merge-base` exits 1 when two histories share no commit).
  if (command.error || !statuses.includes(command.status)) throw new Error("cannot read local register history");
  return command.stdout;
}

// A registerGit for one read-only pass over a repository that does not change
// meanwhile (tcw-script-gates): each distinct call runs Git once and later
// calls get the same bytes. A failing call is not stored and fails each time.
// Callers make a new one per pass, so a later pass reads the repository again.
const realMemoizedGit = new WeakSet();
export function memoizedRegisterGit() {
  const answers = new Map();
  const fn = (root, args, input, statuses = [0]) => {
    const key = JSON.stringify([root, args, input === undefined ? null : Buffer.from(input).toString("base64"), statuses]);
    if (!answers.has(key)) answers.set(key, registerGit(root, args, input, statuses));
    return answers.get(key);
  };
  realMemoizedGit.add(fn);
  return fn;
}

// Answers about full object ids never change within a repository: the same commit always has the
// same tree, parents and ancestors. Each is asked once per process. A name that can move ("HEAD")
// is never cached across passes, and neither is a failure.
const FULL_OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const fixedAnswers = new Map();
function fixedGit(root, revisions, args, git = registerGit) {
  const isRealGit = git === registerGit || realMemoizedGit.has(git);
  if (!isRealGit) return git(root, args);
  if (!revisions.every(revision => FULL_OID.test(revision))) return git(root, args);
  const key = JSON.stringify([root, args]);
  let answer = fixedAnswers.get(key);
  if (answer === undefined) fixedAnswers.set(key, answer = registerGit(root, args));
  return answer;
}

export function readGitFile(root, revision, path, git = registerGit) {
  const entries = nulFields(fixedGit(root, [revision], ["--literal-pathspecs", "ls-tree", "-z", revision, "--", path], git));
  if (!entries.length) return null;
  const entry = /^(?:100644|100755) blob ([0-9a-f]{40,64})\t([\s\S]+)$/.exec(entries[0]);
  if (entries.length !== 1 || !entry || entry[2] !== path) throw new Error("invalid historical register entry: " + path);
  return fixedGit(root, [entry[1]], ["cat-file", "blob", entry[1]], git);
}

// The protected changes register: the frozen shared file plus one fragment
// file per queue item or pull request, `<item-id>.md`, in the directory.
export const PROTECTED_CHANGES = "docs/audit/protected-changes.md";
export const PROTECTED_FRAGMENTS = "docs/audit/protected-changes.d/";
export const PROTECTED_REGISTER = Object.freeze([PROTECTED_CHANGES, PROTECTED_FRAGMENTS]);
// The directory's own notes, never a fragment.
export const PROTECTED_FRAGMENTS_README = PROTECTED_FRAGMENTS + "README.md";
const ITEM = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const PROTECTED_TABLE = "| Region | New SHA-256 | Commit | Reason | Frontier review |\n| --- | --- | --- | --- | --- |\n";

// True for a fragment of the register directory `dir` (a path ending in
// "/"): a direct child named `<item-id>.md`, other than README.md.
export function isFragment(dir, path) {
  if (!path.startsWith(dir) || path === dir + "README.md") return false;
  const name = path.slice(dir.length);
  return name.endsWith(".md") && ITEM.test(name.slice(0, -3));
}

// Blobs already read in this process, by object id: an object id names the
// same bytes in every repository, so the cache never goes stale.
const blobCache = new Map();

// The files of a register at `revision`: each plain path that exists there,
// in the given order, then the fragments of each directory path (ending in
// "/") in sorted path order. A plain path that is not a regular file fails
// closed. Other directory entries hold no rows here; the worktree check
// refuses them. One `ls-tree` per revision, and one batched read of the
// blobs not seen before.
export function registerFilesAt(root, revision, paths, git = registerGit) {
  const plain = [];
  const fragments = [];
  for (const record of nulFields(fixedGit(root, [revision], ["--literal-pathspecs", "ls-tree", "-z", revision, "--", ...paths], git))) {
    const tab = record.indexOf("\t");
    const path = record.slice(tab + 1);
    const entry = /^(?:100644|100755) blob ([0-9a-f]{40,64})$/.exec(record.slice(0, tab));
    if (paths.includes(path)) {
      if (tab < 0 || !entry) throw new Error("invalid historical register entry: " + path);
      plain.push({ path, oid: entry[1] });
    } else if (entry && paths.some(dir => dir.endsWith("/") && isFragment(dir, path))) {
      fragments.push({ path, oid: entry[1] });
    }
  }
  plain.sort((a, b) => paths.indexOf(a.path) - paths.indexOf(b.path));
  fragments.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const files = [...plain, ...fragments];
  const unseen = files.filter(({ oid }) => !blobCache.has(oid));
  for (const [oid, blob] of historyBlobs(unseen, (args, input) => git(root, args, input))) blobCache.set(oid, blob);
  return files.map(({ path, oid }) => ({ path, source: blobCache.get(oid) }));
}

// `path` is one register file, or a list of register paths (see
// registerFilesAt) whose files together form one register: a row counts as
// present at a revision when any of its files holds it, so it is valid or
// invalid whichever file holds it.
// `git` is registerGit or a memoizedRegisterGit shared by the calls of one pass.
export function resolveSelfRow(root, path, matches, git = registerGit) {
  const paths = Array.isArray(path) ? path : [path];
  const hasRow = revision => registerFilesAt(root, revision, paths, git).some(({ source }) => matches(source.toString("utf8")));
  // A new worktree row can only have prospective provenance relative to HEAD;
  // callers must independently check the associated changed content.
  // Every step below reads this one commit, so a moving HEAD cannot mix two histories.
  const head = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).toString("ascii").trim();
  if (!hasRow(head)) return { commit: null, parents: [head], mergedOnto: [] };

  const ambiguous = () => new Error("self row has no unambiguous introducing change");
  // True when `commit` is `descendant` or one of its ancestors. Any Git
  // failure throws, so an unreadable history never reads as "not an ancestor".
  const reachableFrom = (commit, descendant) =>
    fixedGit(root, [commit, descendant], ["rev-list", "--max-count=1", commit, "--not", descendant], git).length === 0;
  const mergedOnto = [];
  // Follow the row's uninterrupted presence along the first-parent history of
  // `start`. Unrelated prose/row additions do not move its provenance forward;
  // a deleted and re-added exact row instead has a new introduction.
  const introduction = start => {
    const history = fixedGit(root, [start], ["--literal-pathspecs", "log", "--first-parent", "--full-history", "--format=%H", start, "--", ...paths], git)
      .toString("ascii").trim().split("\n").filter(Boolean);
    let commit;
    for (const revision of history) {
      if (!hasRow(revision)) break;
      commit = revision;
    }
    if (!commit) throw new Error("cannot resolve self row introduction");
    const parents = fixedGit(root, [commit], ["show", "-s", "--format=%P", commit], git).toString("ascii").trim().split(" ").filter(Boolean);
    if (!parents.length || hasRow(parents[0])) throw ambiguous();
    const carriers = parents.slice(1).filter(hasRow);
    // No parent has the row: this commit wrote it (an ordinary commit, or a
    // merge that records its own resolution). Callers compare every parent.
    if (!carriers.length) return { commit, parents };
    // A merge only carried the row over from the merged side. The row belongs
    // to the commit inside that side which added it, found by the same walk.
    // Exactly one merged side may carry the row (an octopus merge of two
    // carriers is refused), and the commit found must not already be history
    // of the branch merged into: a row that was dropped there and comes back
    // through a merge has no single introduction.
    if (carriers.length !== 1) throw ambiguous();
    const found = introduction(carriers[0]);
    if (reachableFrom(found.commit, parents[0])) throw ambiguous();
    mergedOnto.push(parents[0]);
    return found;
  };
  // `mergedOnto` lists the first parent of every merge that carried the row
  // towards HEAD. Callers must also show that the recorded change was new to
  // each of them, so a merge cannot deliver a late row for an edit that the
  // branch merged into already had.
  return { ...introduction(head), mergedOnto };
}

// The fragment file of a queue item.
export function fragmentPath(id) {
  if (typeof id !== "string" || !ITEM.test(id) || id === "README") throw new Error("invalid protected changes fragment id: " + id);
  return PROTECTED_FRAGMENTS + id + ".md";
}

// The queue item of a runner branch `queue/<item-id>-<YYYY-MM-DD>`, or null.
export function itemFromBranch(branch) {
  const match = /^queue\/([A-Za-z0-9][A-Za-z0-9._-]*)-\d{4}-\d{2}-\d{2}$/.exec(branch);
  return match ? match[1] : null;
}

// One new pending self row, in the exact form check-protected.mjs accepts.
export function selfRow({ region, sha256, reason }) {
  const cell = value => typeof value === "string" && value === value.trim() && value !== "" && !/[|\r\n]/.test(value);
  if (!cell(region) || !/^[a-f0-9]{64}$/.test(sha256) || !cell(reason)) throw new Error("invalid protected change row");
  return "| " + region + " | " + sha256 + " | self | " + reason + " | frontier review: pending |";
}

// Append a self row to the item's fragment (created with the register's
// table header when missing); never to the shared file. Returns the path.
export function writeSelfRow(root, { id, region, sha256, reason }) {
  const path = fragmentPath(id);
  const row = selfRow({ region, sha256, reason });
  let text;
  try {
    text = readFileSync(join(root, path), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (text === undefined) {
    mkdirSync(join(root, PROTECTED_FRAGMENTS), { recursive: true });
    text = "# Protected source changes: " + id + "\n\n" + PROTECTED_TABLE;
  } else {
    if (text.replace(/\r\n/g, "\n").split("\n").includes(row)) throw new Error("protected change row already recorded in " + path);
    if (text && !text.endsWith("\n")) text += "\n";
  }
  writeFileSync(join(root, path), text + row + "\n");
  return path;
}

function main() {
  try {
    const args = process.argv.slice(2);
    let id;
    if (args[0] === "--id") {
      id = args[1];
      args.splice(0, 2);
    }
    if (args.length !== 3 || args.some(arg => arg.startsWith("--"))) {
      throw new Error("usage: register-self-row.mjs [--id <item-id>] <region> <sha256> <reason>");
    }
    const root = process.cwd();
    if (id === undefined) {
      const branch = registerGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]).toString("utf8").trim();
      id = itemFromBranch(branch);
      if (id === null) throw new Error("no --id given and branch " + branch + " is not queue/<item-id>-<date>");
    }
    const [region, sha256, reason] = args;
    console.log("protected change row written to " + writeSelfRow(root, { id, region, sha256, reason }));
  } catch (error) {
    console.error("register self row failed: " + error.message);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
