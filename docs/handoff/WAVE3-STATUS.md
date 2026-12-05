# Wave 3 status

Consolidation as of 2026-12-05, at wave-3 prompt 78 commit `1957b62` on
`build/wave3-2026-12`. Includes all prompts 39–78: **33 done, 1 partial,
6 STOP, 0 not run**. Wave 3 prompt 79 is the consolidation itself and
does not appear in the table.

This table is derived from the individual [handoffs](INDEX.md) and the
corresponding runner commit trailers in local history. `done` means the
requested local deliverable was recorded without a STOP and does not
imply production enablement or closure of inherited frontier work.
`partial` marks the locally completed prompt 45 with an explicitly
partial assigned audit finding; `STOP` preserves an explicit original
STOP even where permitted work was subsequently committed. `not run`
would denote a missing prompt, not a failed test. No prompt was skipped.
No status here constitutes independent security review or production
readiness.

Workspace test counts are the final registered / pass / TODO / fail
runtime suite of each handoff, excluding separate system/script/e2e
runs to avoid double counting; delta is relative to the preceding
prompt's final suite. Wave-2 baseline (prompt 38, `fc16b41`):
**2,582 / 2,496 / 86 / 0**. Wave 3 at prompt 78:
**3,686 / 3,551 / 135 / 0** (delta **+1,104 / +1,055 / +49 / 0**).
These are recorded historical results, not a claim of new verification.

| Prompt | Disposition | Commit | Tests after (registered / pass / TODO / fail) | Test delta | Work delivered and open items |
| --- | --- | --- | --- | --- | --- |
| [wave3-39](wave3-39-audit-status-truth.md) | done | `245cc88` | 2,582 / 2,496 / 86 / 0 | 0 / 0 / 0 / 0 | Machine-derived audit status, source rows and open inventory; inherited frontier deferrals remain. |
| [wave3-40](wave3-40-protected-regions.md) | done | `228df07` | 2,582 / 2,496 / 86 / 0 | 0 / 0 / 0 / 0 | Function-scoped protection baseline and CLI relocation; existing protected overlaps and F17 remain. |
| [wave3-41](wave3-41-frontier-boundary-gate.md) | done | `c414511` | 2,584 / 2,498 / 86 / 0 | +2 / +2 / 0 / 0 | Frontier package-boundary gate; no deferred implementation authorized. |
| [wave3-42](wave3-42-health-store-freshness.md) | done | `163f1df` | 2,599 / 2,513 / 86 / 0 | +15 / +15 / 0 / 0 | Read-health/freshness fixes AUD-169/170/175; F13, F17 and existing frontier work remain. |
| [wave3-43](wave3-43-server-surface-tokenpage.md) | done | `c8878f5` | 2,618 / 2,532 / 86 / 0 | +19 / +19 / 0 / 0 | Read-server/token-page fixes AUD-171/176/179/185/186; existing frontier work remains. |
| [wave3-44](wave3-44-cli-exact-inputs.md) | done | `a50da03` | 2,652 / 2,566 / 86 / 0 | +34 / +34 / 0 / 0 | Exact CLI input and baseline fixes AUD-172/173/174; shared numeric contract (AUD-073) remains F16. |
| [wave3-45](wave3-45-cli-lows.md) | partial | `706cff5` | 2,663 / 2,585 / 78 / 0 | +11 / +19 / -8 / 0 | Nine CLI-low findings locally fixed; AUD-069 remains partial (non-holder callers outside assigned holder scope). |
| [wave3-46](wave3-46-decoder-ws-transport-lows.md) | STOP | `b059ae6` | 2,679 / 2,603 / 76 / 0 | +16 / +18 / -2 / 0 | F16: AUD-068/071/113 still partial, AUD-073 document-only; AUD-070/164 locally fixed. |
| [wave3-47](wave3-47-remaining-lows.md) | STOP | `4b7deaf` | 2,711 / 2,642 / 69 / 0 | +32 / +39 / -7 / 0 | F16: AUD-021/033/053/054/064 partial, AUD-112 open; 12 other assigned findings locally fixed, including AUD-187 guidance only. |
| [wave3-48](wave3-48-audit-regression-map.md) | STOP | `5e2a7dc` | 2,712 / 2,643 / 69 / 0 | +1 / +1 / 0 / 0 | Regression mapping and local gate delivered; historical mutation verification not performed. See [mutation record](../audit/MUTATION-CHECK.md). |
| [wave3-49](wave3-49-harden-ledger-api.md) | done | `b20622a` | 2,752 / 2,683 / 69 / 0 | +40 / +40 / 0 / 0 | Ledger/API hardening; F3/F4/F5/F9 authority, Q08 production datastore and atomic reservation remain open. |
| [wave3-50](wave3-50-harden-community-support.md) | done | `77400ac` | 2,803 / 2,734 / 69 / 0 | +51 / +51 / 0 / 0 | Community/support hardening; F14 promotional publication and F15 payment approval remain fail-closed. |
| [wave3-51](wave3-51-harden-evidence-market.md) | done | `e1c7414` | 2,885 / 2,816 / 69 / 0 | +82 / +82 / 0 / 0 | Evidence/market hardening; F14/F15 admission, provider/policy and production datastore remain unqualified. |
| [wave3-52](wave3-52-harden-paper-harness.md) | done | `cb61edb` | 2,956 / 2,887 / 69 / 0 | +71 / +71 / 0 / 0 | Paper/harness hardening; F15/Q09 calibration, F14/Q05 qualification, Q03 ranking and Q08 durability remain open. |
| [wave3-53](wave3-53-verify-ingest-read-paths.md) | STOP | `632b133` | 2,972 / 2,903 / 69 / 0 | +16 / +16 / 0 / 0 | Read-ingest reverification; original Raydium source comparison unavailable offline, layouts unqualified; F4/F6/F8/F14/F15 and Q07–Q09 remain open. |
| [wave3-54](wave3-54-verify-social-privacy.md) | STOP | `46581cb` | 2,988 / 2,919 / 69 / 0 | +16 / +16 / 0 / 0 | Social/privacy hardening; Q04 identity/content/abuse and Q05 discovery, retention, deletion and holds require owner policy. |
| [wave3-55](wave3-55-api-fuzz-contract.md) | done | `14feaa6` | 3,003 / 2,934 / 69 / 0 | +15 / +15 / 0 / 0 | HTTP and typed-client contract coverage; F3/F5/F9 effects, Q02 identity and Q08 durable idempotency remain unqualified. |
| [wave3-56](wave3-56-verify-ops-cli-supplychain.md) | done | `fc1baab` | 3,010 / 2,941 / 69 / 0 | +7 / +7 / 0 / 0 | Observability/read CLI/supply-chain reverification; Q05/Q08/Q09 and F4/F5/F14 remain unqualified. |
| [wave3-57](wave3-57-frontier-contract-kits.md) | done | `8ddd5c6` | 3,029 / 2,956 / 73 / 0 | +19 / +15 / +4 / 0 | Abstract frontier contract kits; F1/F3/F4/F5 complete acceptance vectors and witnesses still needed. |
| [wave3-58](wave3-58-recorded-tx-fixtures.md) | done | `bf82224` | 3,029 / 2,956 / 73 / 0 | 0 / 0 / 0 / 0 | Opt-in read-only fixture capture; qualified F2/F6 historical/native parity corpus and Q01 qualification unavailable. |
| [wave3-59](wave3-59-sql-repository-parity.md) | done | `d757570` | 3,078 / 3,000 / 78 / 0 | +49 / +44 / +5 / 0 | SQL schemas/repository parity contracts; real missing durable adapters and Q08 qualification remain TODO. |
| [wave3-60](wave3-60-compliance-plumbing.md) | done | `a77a697` | 3,102 / 3,022 / 80 / 0 | +24 / +22 / +2 / 0 | Domain-only compliance interfaces; F14/Q05 trusted eligibility, consent, holds and retention policy remain pending. |
| [wave3-61](wave3-61-r1-read-models.md) | done | `f1af0eb` | 3,153 / 3,061 / 92 / 0 | +51 / +39 / +12 / 0 | R1 synthetic read models; authoritative fields (F1–F9), real-purpose identity/data, Q08 and F12 UI remain unqualified. |
| [wave3-62](wave3-62-r2-read-models.md) | done | `000c6c3` | 3,200 / 3,102 / 98 / 0 | +47 / +41 / +6 / 0 | R2 synthetic read models; F3/F6/F14/F15 conditional, social and paper boundaries, Q02/Q04–Q09/Q14 remain open. |
| [wave3-63](wave3-63-notifications.md) | done | `fc918db` | 3,250 / 3,146 / 104 / 0 | +50 / +44 / +6 / 0 | Synthetic notifications and preferences; Q05/F14 delivery consent, privacy, real channels and retention unqualified. |
| [wave3-64](wave3-64-search.md) | done | `7d16aa9` | 3,291 / 3,183 / 108 / 0 | +41 / +37 / +4 / 0 | Synthetic cross-entity search; Q04/Q05 identity/discovery, Q08 incremental durability and Q09 additional evidence remain open. |
| [wave3-65](wave3-65-wallet-tracking-read.md) | done | `d7cd6c0` | 3,330 / 3,219 / 111 / 0 | +39 / +36 / +3 / 0 | Private synthetic wallet-activity tracking; Q05/Q14 consent/privacy/retention and Q08 durable replay remain pending. |
| [wave3-66](wave3-66-moderation-workflow.md) | done | `e5c2676` | 3,363 / 3,250 / 113 / 0 | +33 / +31 / +2 / 0 | Synthetic moderation workspace; Q04/Q05 conduct/data, Q06 reviewers/SLA and Q08 production recovery unqualified. |
| [wave3-67](wave3-67-creator-project-content.md) | done | `60a7419` | 3,408 / 3,291 / 117 / 0 | +45 / +41 / +4 / 0 | Creator content scaffold; Q04/Q05 content/publication, Q06 staffing and Q08 storage/ownership remain pending; F6/F8/F9 effects unavailable. |
| [wave3-68](wave3-68-support-extensions.md) | done | `565803b` | 3,452 / 3,330 / 122 / 0 | +44 / +39 / +5 / 0 | Support routing, metadata and record extensions; Q02/Q05/Q06/Q08 and F10/F15 payment/settlement authority remain open. |
| [wave3-69](wave3-69-listing-workflow.md) | done | `46723c4` | 3,485 / 3,361 / 124 / 0 | +33 / +31 / +2 / 0 | Synthetic listing workflow; Q07 admission/relisting/payment, F14/Q05 actual publication, Q08 coordination and Q09 origin remain open. |
| [wave3-70](wave3-70-candles-market-data.md) | done | `15b2747` | 3,509 / 3,385 / 124 / 0 | +24 / +24 / 0 / 0 | Observed candle/display statistics; Q09 source/USD qualification, Q08, F14 and F4 finality remain open; legacy audit residuals unchanged. |
| [wave3-71](wave3-71-paper-orders-records.md) | done | `3c4a604` | 3,537 / 3,409 / 128 / 0 | +28 / +24 / +4 / 0 | Synthetic paper order records, resets and exports; F15 quote review, limit model/calibration, F14 competition policy and Q08 durability unavailable. |
| [wave3-72](wave3-72-astrasol-contract.md) | done | `948f4dc` | 3,566 / 3,437 / 129 / 0 | +29 / +28 / +1 / 0 | AstraSol synthetic v1 contract/model cards; F15/Q09 provider/model qualification, predictions and F14/Q05 real attribution remain unavailable. |
| [wave3-73](wave3-73-rate-limit-abuse.md) | done | `43c29b9` | 3,589 / 3,460 / 129 / 0 | +23 / +23 / 0 / 0 | Unified local rate/abuse controls; Q04/F11 conduct and Q05/F14 identity, purpose and retention policies remain open. |
| [wave3-74](wave3-74-privacy-export-delete.md) | STOP | `d88c551` | 3,621 / 3,489 / 132 / 0 | +32 / +29 / +3 / 0 | Synthetic privacy jobs and data map; Q05 legal basis, retention, holds, export and deletion decisions required; existing source records retained. |
| [wave3-75](wave3-75-product-analytics-events.md) | done | `3ae1306` | 3,650 / 3,517 / 133 / 0 | +29 / +28 / +1 / 0 | Synthetic product analytics and metric schema; Q11 targets unanswered, Q05/F14 real-data purposes and retention plus Q08 durability unavailable. |
| [wave3-76](wave3-76-ingest-replay-tooling.md) | done | `2727583` | 3,686 / 3,551 / 135 / 0 | +36 / +34 / +2 / 0 | Offline replay tooling and detached comparison; Q08/Q05 atomic adoption, F4/Q09 source qualification and real data remain unavailable. |
| [wave3-77](wave3-77-f13-review-packet.md) | done | `0019907` | 3,686 / 3,551 / 135 / 0 | 0 / 0 / 0 / 0 | F13 packet and review inventory; F13 independent review itself not performed; all existing F16/F17 dispositions retained. |
| [wave3-78](wave3-78-docs-adrs-runbooks.md) | done | `1957b62` | 3,686 / 3,551 / 135 / 0 | 0 / 0 / 0 / 0 | ADRs, operator runbooks and package documentation (protected package companions); Q01–Q17 remain as recorded, Q06 incident ownership undecided. |

## Current follow-up, not historical disposition

The original STOPs and prompt-45 partial assignment are retained above.
The current machine-generated [open audit register](../audit/OPEN.md)
has per-ID disposition and provenance. In particular, AUD-069 remains
partial outside the holder scope. The protected F16 residuals (including
the explicit prompt-46 and prompt-47 STOP findings) remain unresolved,
as does [F17 KEEP](../adr/0007-f17-keep-pending-review.md) for AUD-016.
A regression mapping is not a completed independent mutation assessment.

The prompt-53 source qualification and prompt-54/74 policy decisions
remain pending. Later synthetic interfaces neither supply independent
provider evidence nor resolve ownership, legal or privacy decisions.

Next review sources:
[regression catalog](../audit/regressions.json),
[frontier TODO registry](../frontier-todos.md),
[review known gaps](../review/known-gaps.md),
[contract kits](../frontier-contract-kits.md) and
[frontier designs](../frontier/README.md).
All local results are limited to code written and tests passing;
independent review (F13) and production readiness remain separate.
