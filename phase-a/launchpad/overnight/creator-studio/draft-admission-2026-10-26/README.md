# N24 admission and slot-binding review corrections

The new `draft-admission.mjs` facade is the active studio HTTP storage entry. It reuses the original initial state and reducer through the unchanged journal. The original `appearance.mjs`, `draft-storage.mjs` and `model.mjs` bytes remain unchanged; old receipt/replay semantics are not edited.

For a genuinely new request ID, the facade validates appearance, verifies that the normalized result itself revalidates/idempotently roundtrips, then dispatches the **original unmodified request appearance**. Non-roundtripping canonical links are rejected before append. Recognized request IDs bypass only new admission and go through the journal's original exact-content conflict, storage-integrity and acknowledgement path. Historical acknowledgement and current saved state remain separate. Conflicting IDs still reject and unknown writes remain unknown. No normalization changes old request identity.

The original storage adapter remains the historical replay/compatibility source; the live server explicitly imports the admitted facade. Neither reducer/validator behavior nor historical events are migrated. The journal's existing request/version serialization remains authoritative.

`draft-ui.js` now compares each incoming slot with its prior known slot: an unchanged revision cannot acquire a different normalized appearance even when the other slot advances the global version. Adoption remains atomic. Legitimate other-slot revisions advance normally. Conflicts, failed reads/loads and older metadata retain known bodies/watermarks and local editor text. The new rejection has an actionable encoded-link explanation.

Validation:

```sh
node --test phase-a/launchpad/overnight/creator-studio/draft-storage.test.mjs phase-a/launchpad/overnight/creator-studio/export-boundary-2026-10-26/compatibility.test.mjs phase-a/launchpad/overnight/creator-studio/draft-admission-2026-10-26/admission.test.mjs
node phase-a/launchpad/overnight/creator-studio/draft-admission-2026-10-26/browser-check.mjs
```

Nineteen Node checks pass: six new source/actual-HTTP checks, eight existing appearance-storage checks and five export/replay/runtime compatibility checks. The exact independent legacy fixture is read from its pinned Git blob and hash, not reconstructed. New bad saves on both paths never change log/manifest; exact legacy retries, conflicts, restart and current-vs-historical acknowledgement are tested. Known-ID retry still checks tampered storage and fails unknown rather than accepting corrupted bytes.

Five browser groups pass at desktop/390/320px: same-revision body conflicts across global advancement rejected in both slots; legitimate other-slot advancement accepted; failed/older refresh retains watermark; malformed higher-global load metadata cannot replace the local editor. These tests are mock local evidence, not native-device or participant acceptance. Fresh captures/results stay here; historical artifacts are not overwritten.

**Legacy limitation:** a previously acknowledged744-character canonical URL remains in raw metadata/replay exactly as stored. Its exact retry still returns200 with the original acknowledgement, while load remains409 and the existing editor regards that legacy metadata as unavailable. This guard prevents new writes from creating that state; it does not repair, truncate, delete, reset or silently label legacy data as valid. A compatible legacy viewing/editing or migration path would require separate explicit handling. No such task is dispatched here.

[Integration receipt](INTEGRATION.json) binds actual new server/facade/UI bytes and unchanged legacy runtime. [Source record](SOURCE-RECORD.json) retains the prior base and exact independent fixture pin. Independent P2/P3 closure is pending. N29 runtime-assembly refresh is deliberately left to the coordinator after other active feature changes freeze. No financial model/authority, stage, economic decision, provider, SDK, paid service, publication, deployment or merge is introduced.

## N28 current-runtime compatibility follow-up

The wider suite correctly detected that N28's original runtime-held pin for `draft-ui.js` described the earlier candidate. `import-contract.test.mjs` now verifies all original N28 source hashes at their original Git base, then explicitly checks changed active runtime through `IMPORT-COMPATIBILITY.json` and the frozen N24 `INTEGRATION.json` at `82dde6fd93021d17aca0289ca8aaa58d401f943b`. The verifier checks the current facade/server/UI and unchanged legacy sources against declared hashes and their frozen candidate Git blobs. Injected changes to any of those three active files or the unchanged validator reject. No active source is exempted as copied pattern, and original N28 receipt hashes remain intact.

All **43 tests** pass across studio, import, export, admission and N18 model/runtime sets. The new output is `COMPATIBILITY-NODE-RESULTS.txt`; original19-test output, five-group browser output and captures remain unchanged. This follow-up changes tests/receipts only, with no application/model/validator behavior change. Independent compatibility acceptance remains pending.
