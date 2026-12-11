# Independent review readiness

Authorization/register reviewed at `99a9528fae73d7d59a515b92df95390ae934af71`. This is the separate offline window from **2026-10-26T02:43:19Z to 2026-10-26T11:43:19Z**, with $0 new spending. It does not restart Phase A or activate Q1–Q6. N01 and N02 have no reviewed candidates yet; this file is preparation, not an implementation score or acceptance receipt.

Review checkout: `/workspace/BARK-overnight-review`, branch `overnight/independent-review-2026-10-26`. Reviewer output is confined to this `reviews/` directory. Frozen source will be tested in disposable exports/copies; implementer worktrees, journals and tracked evidence will not be changed. Existing context/settings remain unchanged; effective model, effort, speed, token use and inference cost are unobservable.

## N01 — generic durable synthetic journal

| Check | Independent evidence sought |
| --- | --- |
| Restart and replay | Append actual synthetic commands, close the process, reopen the same journal, and compare exact recovered state/version/receipts with acknowledged results. Reading/recovery must not execute new domain actions. |
| Idempotency and stale revision | Retry an identical request before and after restart: same result, no second append/reduction. Same ID with changed payload must reject. Old expected revision must conflict without altering acknowledged state. |
| Corruption and interrupted writes | Exercise actual partial/truncated writes and process interruption at meaningful write/acknowledgement boundaries. Corrupted committed data and ambiguous tails must remain visible and fail closed; explicit recovery must preserve evidence. An append committed before a lost acknowledgement must not execute twice on retry. |
| Durable manifest/head ordering | Check missing log, a cleanly truncated suffix, and manifest/log disagreement. Exercise interruption before/after each durable initialization and commit stage. Distinguish a genuinely fresh journal from interrupted initialization or missing acknowledged history; a duplicate return must validate current durable storage. |
| Concurrent writers | Use separate processes or independent instances against the same path and expected revision. Prove one ordered commit or explicit conflict, with no lost acknowledged record. Inspect lock/lease acquisition and cleanup, not just a sequential mock of concurrency. |
| Concurrent stale-lock recovery | Race multiple reclaimers and a replacement live writer. Verify exclusive recovery prevents a stale observation from deleting or replacing a newly acquired lock; interrupted recovery must not discard acknowledged state. |
| Identity and input limits | Check journal/schema identity, request ordering, bounded serializable input, and any exposed namespace/path boundary. Reject malformed or incompatible state without silently starting a fresh journal. |
| Authority and preservation | Confirm this is generic synthetic storage; accepted domain reducers remain the financial authority. No provider calls, executable payloads, fee-policy replacement, real funds or original-source changes. State filesystem durability limits precisely; process-restart tests do not prove power-loss safety. |

## N02 — mock-backed creator/trader/recovery UI

| Check | Independent evidence sought |
| --- | --- |
| Actual state fidelity | Exercise both creator paths and the offered trader review flow through real controls. Compare displayed and persisted identities, integer amounts, stages and correlated receipts with the accepted domain functions/journal. Source review must rule out independent browser accounting or permission decisions. |
| Review and consent | Edits invalidate prior review/consent; stale versions and altered command/review digests reject. Every mock operation requires the intended explicit action. No automatic activation, retry, claim or reconciliation on load. |
| Recovery across lifecycle | Leave a real mock outcome unknown, reload, restart the local server, and reopen the same state. Unknown remains unknown; replay produces no second economic attempt. Test known failure, explicit correlated reconciliation and any offered reset without hiding or discarding the previous journal. |
| Concurrent/stale views | Exercise two clients/tabs with the same version. A stale submission must not replace newer persisted state or falsely display success. Wait for both persistence and render/focus completion before dependent assertions. |
| Storage faults | Present corruption, unavailable/denied storage and interrupted responses. Verify visible recovery/error state, preserved evidence and no silent fresh account/session or inferred completion. |
| Accessibility and layout | Inspect actual desktop/mobile viewport images and browser states. Exercise keyboard/touch, explicit dialog confirmation, focus restoration and error announcements. Measure primary-action reach, horizontal overflow, labels and touch targets; retain synthetic identity and uncertainty context. |
| Transport and cleanup | Inspect literal-loopback listener, routes/methods, Origin/token checks, body/path bounds and network interception. Observe actual requests and reject external traffic. Close server/browser and remove temporary profiles in finally paths. |
| Existing design/evidence | Preserve accepted originals and artwork byte-for-byte. Keep financial-positive-only green and distinguish mock receipt/status paint from gains. Inspect every new required viewport/comparison image and bind it to candidate, viewport, state and scroll metadata. |

## Acceptance receipt

Each result will name the immutable candidate and scope, commands actually run, independent negative controls, artifact hashes and concrete findings. Source-only, local runtime, browser, and visual evidence will be distinguished. N01 storage acceptance alone does not accept N02 integration; combined acceptance requires both frozen implementations and the real restart/recovery path.

No holder/controller, physical settlement, wallet/provider, SDK, production security, native-device certification or release qualification follows from these tests. Reserved economics and rights remain unchanged. No vendor code, new dependency, external financial/network service, protected resource, new agent, model/tier change, merge or deployment is part of review. Stop at the window deadline or actual review-queue exhaustion, preserving unfinished findings and exact next actions.

The manifest/head and stale-recovery focus above incorporates coordinator-reported pre-freeze concerns. No implementation has been examined or accepted for those concerns; their closure requires independent checks against the supplied immutable candidate.
