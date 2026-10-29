# Preservation, cutover and rollback

**No cutover event has occurred.** The target CONTROL appointment is owner-approved; operational authority depends on this verified transition. Do not silently reassign old leases or mutate an old controller merely to inspect it.

Verified Mac preservation set: 6,956 source files read back with SHA-256 checks; three Git bundles verified; dirty HEAD patches and repository/status/ref inventories preserved. Archive is 256,109,532 bytes, SHA-256 `610ccc4887914af6d6ffec16d71473bda42f888fd0784522fd510c212e9db2b3`. Local location is in the migration preservation manifest. Dependency/build caches are excluded. SQLite databases use read-only backup API copies; no application controller initialization occurs. Cloud state is a separate required preservation set. The private cloud export at6718032159bb00547d43d1223a2b5a1bc5f9e800 is now independently retrieved/restored: all112snapshots,199refs/1275commits/17635objects and source-journal snapshots verify. Five original missing commits are recovered; nine remote-only tips and205filemodes are covered by the existing verified Mac bundle. Actual destination generation4 backup is now independently verified at629959bf7710d2f08ca64f46596b4ff872a6120d (evidence/SDK-DESTINATION-PRESERVATION-VERIFIED.json). Current writers and the explicit authority fence remain separate required gates.

Baseline set:

- Published carrier `d9d282f871a105c2c7944383d1fc9d46ab89f05c`.
- Accepted finite I11 runtime `a0bb766c805b749a0009de01af3f5c4343710616` and independent review `378c466e494803d60897de25424f91599cde51e6`.
- Cloud metadata d01a4aa30b9b86c81792f63dd0a27c76b241597c: originalcommit/delta preserved in the verified export; review/reconcile its11documentation/register files before adoption. No runtime change inferred.
- CP-C04 packet 7113229c: publication is not execution.
- CP-C03 original candidate `74536f6d462695dc2ffc1ef15c4dee512bb3ba42` remains unaccepted; original failing browser evidence preserved. Mac correction SHA-256 `d08c0d02a7c52dc77bfb05c00127d349ab95d27f074ddee65ece8dc2d2b80435` is verified as saved evidence, not accepted code.
- CP-R01 actual saved session `8685ffa2-985b-498b-b3d6-fdb039621942` reviewed the original candidate, not the correction; result pending adjudication. Do not replay its stale not-started reservation.
- CP-C02/P17 already accepted into I11; stale RUNNING summaries must not replay them.
- SDK pilot destination ownership and source relinquishment remain distinct; do not restore the old source database as a live replacement.

Cutover procedure, in order:

1. Verify cloud and Mac actual writers/agents/schedulers and any pending operations. Let healthy work checkpoint using its documented procedure; do not kill indiscriminately. Preserve intent and verify children stop before changing authority.
2. Capture all refs, stashes, dirty/untracked/ignored source, task registers, guard sidecars, outboxes, receipts, consistent SQLite backups and destination ownership records. Verify sizes, hashes, bundle readback and reconstructability. Resolve inaccessible state explicitly.
3. Reconcile every unfinished task/lease/result, including unpublished metadata and Mac corrections. Accepted composition, delivered candidates and unverified packets remain distinct. No automatic old-to-V2 task import.
4. Record an explicit fence against old task admission/integration and replay: old authority identity, exact responsibilities, final operation IDs/epochs, snapshot hashes and effective point. Preserve original leases, fence stale results, and record owner-approved disposition without silent revocation.
5. Independently validate the V2 contract and technical permissions. Replace active AGENTS.md/CLAUDE.md only then, preserving their original contents and supersession chain. Establish the local shared Git repository/worktrees without overwriting any old checkout.
6. Complete all model/auth/context/isolation/handoff checks, Grok/Opus integration, hosted CI, independent human approval and real-task end-to-end pilot including post-merge recovery. A failed/untested gate blocks activation.
7. Record the authority-transfer event: old coordinator fenced; PROMPTS planner; BARK – CONTROL exclusive integrator; thirteen potential implementors; only individually qualified capacity available; Opus design architect; Grok research; GitHub authoritative records. No feature assignment until owner requests PROMPTS assignments.

Rollback always starts by quiescing and fencing V2. Preserve all post-cutover work, operation IDs, candidate snapshots and acknowledgements. Reconcile uncertain effects before retrying. Restore only the nominated old authority/state set, with explicit owner authority, and never reset Git/delete worktrees/replay queues to recreate an old appearance. Rollback does not itself resume feature development.

Keep the migration ledger in GitHub and local preservation storage. A fresh session must read it, refresh mutable GitHub/thread/process state, and continue only incomplete actions. Unknown outcomes require readback, not blind retry.

Verified freeze update29October2026: original export e6aa8577 records owner-authority freeze with unchanged original leases/epochs/ACKs. All18files verify and the request is byte-identical. Source-host evidence is bounded (112worktrees,199refs,0pendingGitoperations,3dirtyworktrees). External session checks timed out and scheduler inventory was unavailable. The notice is not consumed by old entrypoints and is not a daemon fence. Continue scoped investigation/retirement of actual automatic/live paths, current external observations and tested intake rejection; do not invent a required global kill switch or require completion of old product candidates. CONTROL still has no transferred authority. See evidence/OLD-WORKING-FREEZE-ASSESSMENT.json.
