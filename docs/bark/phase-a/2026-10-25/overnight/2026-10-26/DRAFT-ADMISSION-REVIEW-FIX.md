# N24 review correction — new-write admission and known slot binding

26 October 2026. Bounded correction only, based on `40f81d2645880475d0df5d4aa58f1ae4a7face62`; no new engineering stage, funds, policy or product scope. Independent findings were the Unicode URL new-write P2 and same-revision slot-body rebinding P3. Exact reviewer fixture and reproductions remain at `ac2866a8bc606143d0dfcdb6291d99bd641347fc`.

The actual HTTP server now opens a narrow `draft-admission.mjs` facade using original `initialDraftStorage` and `reduceDraftStorage` functions. Only genuinely new IDs require normalized appearance to revalidate and roundtrip. Raw request identity is preserved when dispatching. Known IDs still use original journal exact-content comparison, integrity checking and duplicate acknowledgement. A short104-character Unicode URL expanding to744 canonical characters is rejected before append for new IDs. Exact legacy retry remains200, conflicting reuse409, tampered storage503 unknown. No old log/manifest, slot or request is rewritten.

The original validator (`ad9d6bc1965cb8299a8c85cb8d0a660f055e31ab8cfb4eba57dc5b2dad7e2c5c`), complete legacy storage module/reducer (`261e8b6b839b8a950b69623c93541f45220bf5add33d26f1f8ad40621e4e46e5`) and current export model (`08d20aff45f7891531ce3ed8b4049150d270d398d5def2c5616f807a5f3b10c0`) are byte-identical. Old N11/N24/N28 receipts remain unchanged. A new versioned integration receipt binds current facade/server/UI bytes and exact fixture provenance.

UI metadata adoption now enforces same-revision body equality for each previously known slot across higher global versions. A legitimate direct revision cannot rewrite unchanged curve revision1, and the reciprocal case also rejects. Valid other-slot advancement still succeeds. Failed/older refresh and malformed actual-load metadata preserve known watermark/bodies and unsaved editor text; no false acknowledgement is displayed.

Validation completed: **19 Node checks pass** (six new source/actual-HTTP, eight original storage and five export/replay/runtime compatibility); **five focused actual-browser groups pass**, with three new desktop/390/320px captures. HTTP checks cover both paths, preappend rejection, exact independent legacy replay/retry/conflict, unchanged log/manifest/restart, normal loads and tampered duplicate storage. Browser checks verify both negative slot-binding directions, positive advances, failed reads/older results and malformed load response without editor replacement. Browser/runtime/CSP checks pass; serial browser/profile/harness/disposable-directory cleanup runs in `finally`. `git diff --check` passes.

**Remaining legacy limitation:** the old744-character canonical slot still replays and is returned in raw metadata unchanged. Exact retry retains its acknowledgement/current state, but loading remains409 and the existing UI reports legacy metadata unavailable. This correction prevents new acknowledgements of that form; it does not claim legacy UI recovery. Compatible legacy viewing/editing or migration needs separate explicit handling. Nothing was truncated, reset, deleted or silently marked valid.

New evidence under `phase-a/launchpad/overnight/creator-studio/draft-admission-2026-10-26/`:

- `SOURCE-RECORD.json` SHA-256 `30526720a7f8745502f515c09c97f2f0de435a127684e996a35a5ad57efff400`.
- `INTEGRATION.json` SHA-256 `745b15168318bb7bc27e751a430db8f9a88493e4cf4476ac4337460b9cbb9f0c`.
- `NODE-RESULTS.txt` SHA-256 `2325f533b4c0851e75f4861bfc8d67dc1fe89109b493381f06e5fc4017fcf07c`.
- `BROWSER-RESULTS.json` SHA-256 `c1c1a02bddfc1e3f00f979680813506fbc5b2eb3a7233a9eec3b3defa113cd73`.
- `previews/mobile-slot-conflict-retained.png` SHA-256 `9f4c15d9dba0cf57943a6affd16bad475d56dfa283566936624ea01ec6107db9`.
- `previews/desktop-current-slots.png` SHA-256 `9add69c9ef9839f5093f0c7a68dfe53af4be5ca278c3d25819bbc010e144426a`.
- `previews/narrow-current-slots.png` SHA-256 `7ccf66310b6aa7f0afc157575eb3c9792a8f0a435cf779767f729c2765b0cd61`.

Independent correction acceptance is pending. N29/current assembly refresh remains coordinated after active source work freezes; no old active-runtime pin is weakened here. No real data, provider/chain calls, signing, new spending, permissions change, financial stage, deployment, publication or merge. Same11:43:19Z/$0 window. Next action is the existing independent review, not a new implementation dispatch.

## N28 active-runtime receipt follow-up

A broader integrated check correctly flagged N28's earlier `draft-ui.js` runtime hash after this authorized correction. Original N28 `REUSE-RECORD.json` hashes are retained. The import tests now verify original sources at their original Git base and explicitly verify changed live facade/server/UI plus unchanged legacy sources via `draft-admission-2026-10-26/IMPORT-COMPATIBILITY.json` and frozen N24 integration candidate `82dde6fd93021d17aca0289ca8aaa58d401f943b`. Actual bytes must match declared hashes and corresponding frozen Git blobs; injected corruption of facade, server, UI or validator fails. There is no pattern-only exemption for an active dependency.

The complete studio/import/export/admission/N18 test selection now has **43 passing tests**. Application, model and validator bytes are unchanged by this follow-up. Earlier19-test results, five browser groups/captures and all old receipts remain byte-identical. New evidence:

- `IMPORT-COMPATIBILITY.json` SHA-256 `2739abc9d1583591dcb6256db21284cea3e6f5b544392c680b629ca4b5b4cf2b`.
- `runtime-check.mjs` SHA-256 `2c66b222636eee282fa6aa850a74f3a6110e396f5445bb326223f16d9095317c`.
- `COMPATIBILITY-NODE-RESULTS.txt` SHA-256 `f7035ee628ceddda14f7765a08fb057dfca00d72ad3a285b4c8a2f779e8dd899`.

Independent final correction/compatibility acceptance remains pending. The previously stated legacy load/UI limitation is unchanged and is not silently marked repaired.
