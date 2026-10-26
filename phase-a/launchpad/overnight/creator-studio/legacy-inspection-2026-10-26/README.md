# N43 / PS02-A — read-only legacy saved-draft inspection

Same original offline window; deadline 2026-10-26T11:43:19Z, $0 additional authorized spend. The stopped 0713668 checkpoint remains history; this does not start another clock or financial stage.

The deliberate **Inspect unavailable saved draft** surface reads the selected persisted curve/direct slot independently of the current valid renderer/editor and normal saved metadata. It shows the complete allowlisted appearance, selected slot/revision and why standard load remains refused. The 744-character canonical URL stays exact, inert text; it is not decoded back into the 104-character request, truncated, repaired, normalized or activated. Other URLs and literal markup also stay text. The original appearance validator/reducer/admission/replay are unchanged.

Inspection recognition is deliberately narrow: only the exact documented canonical URL is permitted beyond the unchanged normal link limit. Other fields are checked with a discarded, non-mutating validation projection using the existing validator; no projected value is returned or saved. Unknown fields, unsupported shapes, noncanonical links, corrupt envelopes and body conflicts fail closed. A normal valid slot is outside this recovery surface; standard load/save behavior is unchanged. Unsupported content in the bounded metadata envelope remains unknown rather than being partially displayed.

## Read-only receipt and its limits

There is no new endpoint. An authenticated opt-in on existing GET `/api/drafts` requests a read-only receipt for the chosen path. Default GET, save/load and acknowledgment bodies are unchanged. The server retains an immutable snapshot around successful journal opening/replay, uses bounded no-follow reads of the existing files and checks exact identity/bytes before issuing a response digest/path/revision receipt. It refuses live tampering, missing files, symlink replacement and reads interleaving with a write. Filesystem failures map to fixed unavailable codes. Receipt headers disclose only digest/path/revision; UI and downloads contain no filesystem paths, tokens or journal records.

The baseline is never learned from a later write or arbitrary cached metadata. A normal authorized write makes inspection unavailable until the same directory is explicitly reopened; normal save/load keeps working. A startup snapshot failure leaves optional inspection unavailable while preserving original operation. A journal-opening recovery that changes the snapshot also requires reopen. Exact legacy retries preserve their acknowledgment and unchanged files. The response digest supplies local integrity/context binding, **not cryptographic authentication against a fully forged first response or malicious host**.

The client verifies the raw response digest, selected path/revision, full bounded envelope and per-slot version/body watermarks. New editor/path/cancel intent and delayed hashing invalidate reads/downloads. Download rechecks the receipt and selected body before exporting. It produces only a distinct `BARK_READONLY_LEGACY_APPEARANCE_RECOVERY_RECORD` with selected appearance/context, not a standard appearance export/import. It excludes tokens, filesystem paths, request IDs, journal records and unrelated slots. It cannot apply, save, load into the editor, repair or attach anything.

## Evidence and provenance

- Exact independent curve fixture: commit ac2866a8bc606143d0dfcdb6291d99bd641347fc; SHA-256 ee34a67ffb69cf46567c7b6f6902a736cc3183fc9932c8b80c96202ead9aad98. Original bytes/hash remain unchanged.
- Direct persisted browser fixture is **separately derived through the unchanged original reducer**, with explicit provenance and log/manifest/body hashes in DERIVED-DIRECT-PROVENANCE.json. It is not relabelled independent curve evidence.
- Contract-only maximum/forged-response cases are synthetic envelope tests, not persisted/deployed evidence. Actual browser persistence claims use the exact curve and separately derived direct on-disk fixtures.

44 Node tests pass: original studio/import/admission checks plus receipt, exact retry/load HTTP409, no-mutation, safe reads, actual held-sync write interleaving, unchanged normal operations/reopen, known body conflict and maximum complete Unicode fields. Six actual Chromium groups cover complete inert display, selected-only actual download, rejected standard import, privacy, source mismatch, known coherent conflicts, delayed reads/hashing/cancel/context, live corruption, keyboard focus and desktop/390/320 layout. Four captures are separate from old evidence. Prior 15 draft, 11 import and eight assistance browser groups also pass with output-only relocation; original artifacts stay unchanged.

```sh
node --test phase-a/launchpad/overnight/creator-studio/*.test.mjs phase-a/launchpad/overnight/creator-studio/{draft-admission,assistance-integration,legacy-inspection}-2026-10-26/*.test.mjs
node phase-a/launchpad/overnight/creator-studio/legacy-inspection-2026-10-26/browser-check.mjs
```

INTEGRATION.json binds changed runtime and explicit predecessor compatibility; SOURCE-RECORD.json retains the complete PS02-A/fixture/source hashes. The server hash must be admitted by the coordinator's later assembly record. No core journal, validator, reducer, admission or replay semantics changed. Independent review, native-device/assistive-technology acceptance and any future editing/migration workflow remain outside this checkpoint.
