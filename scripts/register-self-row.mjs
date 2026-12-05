// Shared read-only Git provenance for self-referencing register rows.
import { spawnSync } from "node:child_process";
import { nulFields } from "./security-scan-io.mjs";

export function registerGit(root, args, input) {
  const command = spawnSync("git", args, {
    cwd: root, input, maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
  if (command.error || command.status !== 0) throw new Error("cannot read local register history");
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
  if (!hasRow("HEAD")) return { commit: null, parents: ["HEAD"] };

  // Follow the current row's uninterrupted presence along HEAD's first-parent
  // history. Unrelated prose/row additions do not move its provenance forward;
  // a deleted and re-added exact row instead has a new introduction.
  const history = registerGit(root, ["--literal-pathspecs", "log", "--first-parent", "--full-history", "--format=%H", "HEAD", "--", path])
    .toString("ascii").trim().split("\n").filter(Boolean);
  let commit;
  for (const revision of history) {
    if (!hasRow(revision)) break;
    commit = revision;
  }
  if (!commit) throw new Error("cannot resolve self row introduction");
  const parents = registerGit(root, ["show", "-s", "--format=%P", commit]).toString("ascii").trim().split(" ").filter(Boolean);
  if (!parents.length || parents.some(hasRow)) throw new Error("self row has no unambiguous introducing change");
  return { commit, parents };
}
