# Runner preflight (before every prompt)

This is a **T3 runner** procedure, not authorization for an unattended agent to
write Git metadata. Keep the existing no-build-on-uncommitted-work rule. The
runner owns Git operations, prompts and the single reviewed commit protocol.

## 1. Read-only classification

In the worktree about to receive a prompt, clear incidental Git context
overrides (in particular `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, and
`GIT_COMMON_DIR`) so Git resolves that checkout's own metadata. Then run:

```sh
node scripts/runner-preflight.mjs --json
```

Until the other lane contains the script, invoke the lane-A script by absolute
path with the *target lane* as the working directory. Do not read or change a
different lane's source as part of an agent prompt. Set temporary directories
outside all checkouts and keep evidence/reports separate. See the [writer
inventory](../tree-hygiene.md).

- Exit **0**: `{"clean":true,"entries":[]}`. Start the prompt only after this
  result and the existing branch/base checks.
- Exit **1**: `clean: false`, one entry for each non-ignored status record, with
  the two-character Git `status`, path, `classification` and (for a matched
  candidate) `source`. Renames/copies also retain the `originalPath` and
  `originalClassification`; cross-category moves/copies are `unknown`. Invalid
  UTF-8 names retain exact bytes as a hexadecimal field. The NUL-based parser
  does not split at spaces, tabs, newlines or ` -> `.
- Exit **2**: inspection/usage failure, `clean: false` and an `error` field in
  JSON mode. Do not start a prompt on unavailable or incomplete status.

The default human output and `--check` also return these status codes. The
script calls `git --no-optional-locks status --porcelain=v1 -z --untracked-files=all --ignore-submodules=none`;
no index update, stage, restore, deletion or network call. A path match is only
an inventory hint. Specifically, `generated register` does not mean all edits
in a partly generated document are machine-generated; `known tool output`
does not mean disposable, safe or attributable to the preceding tool. `unknown`
includes caller-selected output files and unrecognized source/config edits.
Ignored files are outside porcelain scope; preflight is not a secret scanner.

## 2. Preserve and resolve before dispatch

1. Record the target worktree/branch, parent commit, prompt ID, timestamp and
   full preflight JSON file list in the runner log **outside** the repository.
   Do not log file contents, credentials or unrelated private data. An
   interrupted gate is not proof that a changed file belongs to that gate.
2. If there are any `unknown` entries, the authorized T3 runner preserves the
   outstanding work with a named stash, including untracked files:

   ```sh
   git stash push -u -m preflight-<prompt>
   ```

   Replace `<prompt>` with the prompt identity, and record the resulting stash
   identity with the original file list. This stashes all outstanding
   tracked/untracked changes together; do not selectively delete files or
   automatically pop/apply the stash to the next prompt. Never put known or
   suspected secret/key material in Git objects; suspend dispatch for such a
   path and use the existing secure owner-review/quarantine procedure instead.
   If stash cannot safely preserve the tree (e.g. unmerged paths or Git error),
   record the failure and do not dispatch until T3 has preserved/resolved it.
3. If only generated/known-output candidates exist, still preserve the diff
   and files in runner-owned storage or a named stash before remediation.
   Regenerate an actually generated register using its listed generator only
   after review of its inputs and diff. Retain durable records and captured
   evidence in approved external staging for review; do not silently overwrite
   or truncate. Commit intended reviewed changes through the existing runner
   protocol, never by the next prompt. Treat ambiguity as unknown and preserve.
4. Run the preflight again. **Only exit 0 admits the next prompt.** A dirty or
   failed result remains a runner-side blocker, not a new agent building on
   preceding work. Re-run after each check/opt-in tool and after the runner's
   commit. If cleanup or an interrupted command causes repeated dirt, record
   the producer and hand it to its owning lane. Fix the producer rather than
   weakening the admission rule or broadening ignore patterns.

## 3. Verification and ownership

The `npm test` groups `synthetic runner preflight` (indexer) and `offline tool
tree hygiene` (eval) exercise parser/CLI refusal, a clean disposable materialized
HEAD, a deliberate non-destructive dirt probe, and each existing lane-A
file-writing offline harness. They require a local repository and, for the
materialized-HEAD check, an index matching HEAD, as provided by this runner.
All tests are offline and deterministic; no network or localnet opt-in is needed.
Do not register a clean-worktree CLI as a CI gate during an agent's uncommitted
implementation. A preflight is a dispatch boundary; the parser/isolated
checkout assertions are the ordinary npm test gate. T3 owns deployment of this
preflight in both lanes and the deferred producer repairs in the inventory.
