// An ordinary merge commit (what GitHub creates for a pull_request checkout and
// for a merged PR) must not fail the commit-scope gate when it changes nothing.
// Pure in-memory call: no git commands, no commits.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkCommitScope } from "../../scripts/check-commit-scope.mjs";
import { WHOLE_PATHS } from "../../scripts/check-protected.mjs";

test("a no-change merge commit without a Prompt trailer passes commit scope", () => {
  const head = "a".repeat(40);
  const result = checkCommitScope({
    commits: [{
      id: head, parents: ["b".repeat(40), "c".repeat(40)], prompts: [""], results: [""],
      subject: "Merge " + "c".repeat(40) + " into " + "b".repeat(40), round3: true,
    }],
    registry: {
      version: 1, normalization: "CRLF-to-LF only", regions: [],
      wholePaths: WHOLE_PATHS.map(path => ({ path })),
    },
    changedPaths: () => [],
    readSource: (_revision, path) => readFileSync(path, "utf8"),
    readPolicy: () => ({ version: 1, allow: [] }),
    auditIds: () => new Set(),
    protectedApproval: () => false,
    validateRunnerSkip: () => false,
    headPaths: [],
  });
  assert.deepEqual(result.errors, []);
});
