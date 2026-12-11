// Shared read-only Git provenance for self-referencing register rows (merge-aware).
import { spawnSync } from "node:child_process";
import { nulFields } from "./security-scan-io.mjs";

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

export function readGitFile(root, revision, path) {
  const entries = nulFields(registerGit(root, ["--literal-pathspecs", "ls-tree", "-z", revision, "--", path]));
  if (!entries.length) return null;
  const entry = /^(?:100644|100755) blob ([0-9a-f]{40,64})\t([\s\S]+)$/.exec(entries[0]);
  if (entries.length !== 1 || !entry || entry[2] !== path) throw new Error("invalid historical register entry: " + path);
  return registerGit(root, ["cat-file", "blob", entry[1]]);
}

export function resolveSelfRow(root, path, matches) {
  const hasRow = revision => {
    const source = readGitFile(root, revision, path);
    return source !== null && matches(source.toString("utf8"));
  };
  // A new worktree row can only have prospective provenance relative to HEAD;
  // callers must independently check the associated changed content.
  if (!hasRow("HEAD")) return { commit: null, parents: ["HEAD"], mergedOnto: [] };

  const ambiguous = () => new Error("self row has no unambiguous introducing change");
  // True when `commit` is `descendant` or one of its ancestors. Any Git
  // failure throws, so an unreadable history never reads as "not an ancestor".
  const reachableFrom = (commit, descendant) =>
    registerGit(root, ["rev-list", "--max-count=1", commit, "--not", descendant]).length === 0;
  const mergedOnto = [];
  // Follow the row's uninterrupted presence along the first-parent history of
  // `start`. Unrelated prose/row additions do not move its provenance forward;
  // a deleted and re-added exact row instead has a new introduction.
  const introduction = start => {
    const history = registerGit(root, ["--literal-pathspecs", "log", "--first-parent", "--full-history", "--format=%H", start, "--", path])
      .toString("ascii").trim().split("\n").filter(Boolean);
    let commit;
    for (const revision of history) {
      if (!hasRow(revision)) break;
      commit = revision;
    }
    if (!commit) throw new Error("cannot resolve self row introduction");
    const parents = registerGit(root, ["show", "-s", "--format=%P", commit]).toString("ascii").trim().split(" ").filter(Boolean);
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
  return { ...introduction("HEAD"), mergedOnto };
}
