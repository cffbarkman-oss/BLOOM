# Isolated AE02/AE03 increment

This is a reversible pilot adapter, not Bark's canonical task queue or a new scheduler. Existing WORKING/PS10 definitions and root admission remain authoritative. AE-PILOT-01 activates AE01–AE05; AE-PILOT-02 directs resolution of actual model execution. Nothing here grants financial execution, provider/signing/funds, protected-project access, spending, merge or deployment.

Current boundary: one actual native SDK request reached a persisted session/turn but was rejected by the host proxy with CONNECT403 to `chatgpt.com:443`. No model response, task canary/checkpoint or usage result was produced. The known CLI/controller and turn are terminal. **Host-egress permission is pending; the current native entry point permits preparation only and rejects start/resume before any request.** Native file/network/environment canaries and local synthetic recovery tests are distinct from actual model task acceptance. The inherited-tool metadata issue was resolved by root-authorized name-only projection; it is no longer the active blocker.

- `store.py`: existing Python sqlite3, one flock-protected writer, fencing generations, expected revisions, atomic dispatch outbox and effect identities, duplicate/reordered event handling, exact candidate/review/integration evidence gates. It records execution attempts for already admitted tasks; it does not invent or schedule product tasks.
- `journal.mjs` / `journal-rpc.py`: one local private pipe to that writer; no network daemon. A missing response is unknown, not automatic delivery retry.
- `sdk-adapter.mjs`: official SDK stream parsing and explicit resume parameter, exposed only through an opaque no-auth fixture boundary. `runModelAttempt` currently fails closed. Fixtures are not model task successes.
- `isolation.mjs`: existing bwrap namespaces, dedicated task mount, controller-only wrapper/PID receipt, no host home/workspace, isolated network and PID namespace. Fixture namespace enforcement is separate from qualification of actual model tools and host authentication.
- `native-profile.mjs`: proposed native tool profile/configuration; raw SDK overrides omit `sandboxMode` and `networkAccessEnabled` because their legacy flags override the named permissions profile. Same owner baseline `gpt-6.1-sol`/`xhigh`; no speed/tier request. Existing auth/proxy/runtime selectors are passed by reference from an explicit allowlist, with no value logging or API-key/token fallback.
- `sdk-argv-audit.mjs`: official SDK argument capture without calling a model. Actual wrapper needs `codex --no-daemon exec --ignore-user-config --strict-config ...`; ignore-user-config is EXEC-only. No global setting changes.
- `tasks/route-closure`: genuinely admitted AE-T01 manual implementation/validation. It recursively parses static browser imports from the existing creator/order `/app.js` routes without evaluating modules. Missing deep routes, external/query/bare imports, unsupported dynamic import lookalikes and MIME errors fail explicitly. Its four tests and the 18-module/8-module actual fixed-harness graphs are an unaccepted candidate, not SDK-authored work. AE-T02 is dependency-blocked until the coordinator supplies the accepted/integrated chart/project pin.

## Local checks

From the repository root:

```
python3 -m unittest discover -s engineering/ae-pilot/test -p '*_test.py'
node --test --test-reporter=tap engineering/ae-pilot/test/sdk.test.mjs
node --experimental-vm-modules --test --test-reporter=tap engineering/ae-pilot/tasks/route-closure/closure.test.mjs
node --experimental-vm-modules engineering/ae-pilot/tasks/route-closure/check.mjs
```

The source/fault tests use temporary isolated state/worktrees and synthetic SDK events. No existing financial model tests are rerun. The route check sends static loopback GETs only; it makes no API actions, and checks byte-identical journal contents. Controller-side Git source checks currently need `.git`; actual model tools will not receive `.git` or controller state access, so any real SDK completion needs the admitted narrow source-pin/artifact contract rather than granting Git write access.

The native probes are diagnostic commands, not prerequisites to repeat indefinitely. Original failed profiles/results remain under execution documentation; the successful `:minimal` result is a distinct successor. Do not rerun a failed equivalent configuration or silently relabel old evidence as current.

## State and recovery limits

Use an explicitly owned pilot state directory. Directory/ancestor/database/lock/WAL/SHM symlinks are rejected before opening. An initialization identity in the locked file is checked against the database; missing or cleanly empty acknowledged databases fail closed. Incomplete initialization is preserved for reconciliation. SQLite FULL synchronization and transactions do not prove host-loss availability. The APIs trust the coordinator's selection of an owned directory and do not claim defense against a malicious same-privilege host administrator racing files.

Restart increments the fence and moves nonterminal work to `reconciling`; a dispatch whose delivery was started becomes unknown. There is no automatic resume/retry until current ownership, process/session/worktree evidence and exact authority have been checked. A PID is observation, not a lease or proof of task identity. No operational heartbeat supervisor, external PR-effect reconciler or automatic production progression is implemented in this increment.

Exact-SHA state gates do not verify a human/specialist identity or actual GitHub review signature. The trusted coordinator must supply independently verified receipts from the canonical register; synthetic unit-test receipts are not approvals. Review remains external and mandatory.

## Rollback

Stop admissions in the canonical WORKING register; no model admissions are enabled here. Abort/reconcile any known attempt and verify subprocess termination before releasing reservations. Preserve the state directory, dirty artifacts, exact source/candidate hashes and receipts. Close the private journal writer. Keep existing WORKING/manual execution ownership and accepted product commits; never reset active worktrees. Project-local dependencies can remain inert or be removed from this isolated directory after evidence preservation; root lockfiles and global configuration were not changed. A backup restore uses a new explicit empty directory plus digest validation, then requires reconciliation; it is not an automatic ownership transfer or a second live scheduler.

See `docs/bark/engineering/2026-10-26-ae-pilot/execution/REPORT.md` and the case register. Permanent adoption is not recommended from these partial tests. Actual model task/recovery, independent exact-SHA review, integration and useful successor execution remain required. Current evidence is in execution/CURRENT-RESULT.md and CASE-MATRIX.json; REPORT.md remains the dated partial preflight record.
