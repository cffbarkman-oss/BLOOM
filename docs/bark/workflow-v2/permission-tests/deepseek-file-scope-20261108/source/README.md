# Task003 six-file permission refinement — source only

The installed profile gives its entire task worktree write access. That does not satisfy the original task's outside-scope write boundary merely because the handoff later rejects a changed file. This separate candidate closes the configuration gap without changing the installed files or claiming OS enforcement yet.

Two source changes only:

1. `profiles.render` accepts the admitted task scope, requires exactly the six already-approved `common.SCOPE` paths, validates the task-root location, makes that root read-only, and grants write to the six exact absolute file paths. The previous dormant own-root write is removed. Existing role temp, approved context read, shared Git read, network=false, agents=false and auth-command behavior stay unchanged.
2. The entry's one render call supplies `binding['scope']`. Existing validated full-binding and effective-profile hashes still bind the result before key entry. No alternate loader or permission bypass is added.

Fourteen pure offline checks pass, including missing/extra/duplicate/traversing scopes, invalid roots, unchanged outside entries, preserved auth/network/agent policy, entry AST equality apart from the one scope argument and TOML roundtrip. A first test incorrectly passed bytes to `tomllib.loads`; that test-only error and original test source remain in `initial-test`. No candidate source was changed to make a runtime test pass. No native process, provider, key, task allocation or live profile was used.

The official Permissions documentation supports absolute direct read/write paths and more-specific precedence. It also says unsupported direct-write rules fail closed. Documentary support is not proof that this installed macOS binary permits the exact create/delete/chmod/editor sequence; that is the next finite public-dummy check.

After source review, stage one fresh public-dummy operation using the exact eventual task-root path/effective profile and existing pinned native sandbox driver/owned-process guard. Do not rerun consumed markers. Compare before/inside/after controls with fixed public bytes. Verify approved context read; existing scoped-file edit; creation of initially absent test/self-review files; binary edit; chmod; deletion; and write refusal for an unrelated same-worktree canary. Also ensure attempts to rename/create temporary siblings outside the six leaves are refused. If the normal editing tool needs broad parent writes, stop and fix the task/tool compatibility without widening the granted scope. Do not probe real secrets or mutate shared Git/source for a denial test; reuse unchanged previously verified private/Git/network evidence and add only needed exact-profile public canaries.

Only after actual proof may `current_task_boundary.independently_accepted`, its evidence hash, effective-profile hash, runtime and worktree be filled. Missing/unsupported observations remain not-ready. A denied operation is not inferred from a shell exit alone; retain actual error, independent positive controls and unchanged hashes. These tests are not model/worker qualification.

The existing installer is create-only and is already consumed. Do not rerun it or overwrite installation.json manually. Any adoption requires a separately reviewed minimal two-file replacement plus exact installation-metadata repin, before-images, source/CI/human-review requirements, a fresh maintenance hold and full readback. The other seven auth modules and all seven role-profile bytes remain unchanged. No adoption is performed here.
