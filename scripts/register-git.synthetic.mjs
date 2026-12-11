// Shared offline Git fixture. Every repository and commit is synthetic and confined to tmpdir.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function createSyntheticRepo(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-register.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Synthetic", GIT_AUTHOR_EMAIL: "synthetic@example.invalid",
    GIT_COMMITTER_NAME: "Synthetic", GIT_COMMITTER_EMAIL: "synthetic@example.invalid",
    GIT_AUTHOR_DATE: "2026-12-05T12:00:00Z", GIT_COMMITTER_DATE: "2026-12-05T12:00:00Z",
  });
  const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], {
    cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const write = (path, contents) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  };
  const read = path => readFileSync(join(root, path), "utf8");
  const commit = (subject, trailers = "") => {
    git("add", "--all");
    git("commit", "--allow-empty", "-m", subject, ...(trailers ? ["-m", typeof trailers === "string" ? trailers : Object.entries(trailers).map(([key, value]) => key + ": " + value).join("\n")] : []));
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet");
  return { root, git, write, read, commit, synthetic: true };
}
