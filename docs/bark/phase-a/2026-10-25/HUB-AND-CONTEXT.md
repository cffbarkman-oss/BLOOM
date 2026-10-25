# WORKING hub and context receipt

25 October 2026. `/workspace/BARK` is the WORKING reference hub. [WORKING-HUB.json](WORKING-HUB.json) records actual paths and [HUB-VERIFICATION.json](HUB-VERIFICATION.json) records the reproducible local checks. Its symlinks expose the active isolated repository, complete extracted strategy, decision history, portable scaffold and independently restored scaffold reference. **It is a local reference hub, not a self-contained backup or automatic sync.** Nothing was moved or reset.

Private `cffbarkman-oss/BLOOM`, its pinned commits and `docs/bark/CURRENT-PLAN.json` remain shared authority. Reviewed PR #9 head `01bb17c35157db3ecf5f5447fc977f98572bd710` is the preserved comparison base; later evaluation commits extend it on the same review branch. The Mac hub at `/Users/charlesbarkman/Documents/Codex/BARK` was reported complete by PROMPTS: 507 checked Git blobs and 2,518 source/evidence files before receipt additions. WORKING cannot read or independently verify that path.

Context checks re-hash all three extracted source manifests (667 + 1,094 + 237 files), the 1,053-line owner attachment and 1,623 message bodies. The separate handoff check revalidates 607 user references, 393 governance retrieval pairs, 1,270 mapped paths and independent restoration of 231 scaffold sources plus exact original dirty status/diff/inventory. D01–D44, pre-149 approvals, 149 answers, C/P decisions, later supersessions and model/preflight packs remain accessible. They are not interchangeable decision universes. START-RECEIPT.json acknowledges all 32 sections of the fully read owner attachment; this repeat hash check is not a claim to have re-reviewed every archived source line. Original inaccessible-old-chat limitations remain.

## Refreshing snapshots without overwriting edits

1. After independent review, pin the accepted exact Git commit and archive digests; do not resolve a moving branch as the snapshot identity. Keep the previous snapshot/index intact.
2. Inspect destination changes read-only. Materialize a **new versioned directory**, for example `snapshots/<full-commit>/repository`, using only that commit's Git blobs. Never copy over an existing snapshot, local edit, scaffold or original checkout. Local work is a separate checkout/patch, not something a refresh silently discards.
3. Verify each exported Git blob against its Git object ID, plus archives/manifests and extracted entry hashes. Reuse immutable archives only after their digest matches; no retransmission is needed merely because engineering advanced. Recreate relative hub references for that machine; do not copy WORKING absolute paths into Mac settings.
4. Write a new manifest identifying commit, counts, digest results, local additions and unavailable/ignored data. Switch the small hub index only after successful validation. Keep a pointer to the prior receipt for rollback. Record snapshot versus live-checkout semantics explicitly.
5. A receiver verifies its own receipt. A sender's successful export is not proof the other machine received it. No automatic watcher, cross-chat message, overwrite, checkout switch or merge is introduced by this procedure.

Mac ignored caches/builds/local database were never a backup claim. Runtime code remains in `/workspace/BARK-phase-a-2026-10-25`; original `/workspace/BLOOM` remains clean at `bc5b78ff3dfe05310fe07b6fa82f98e83c4e1d07`.

Reproduce: `python3 phase-a/evaluation/coordinator/verify_hub.py` and `python3 phase-a/tools/handoff_check.py` from the active repository. The first command intentionally checks this WORKING hub's local paths; it is not a portable Mac path verifier.
