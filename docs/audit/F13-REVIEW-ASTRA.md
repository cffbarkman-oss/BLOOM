# F13 independent review of Astra frontier code

Date: 2026-12-05. Reviewer: GPT-6.2-Sol (independent of the reviewed Astra implementation). Review head: `10197c7` (`frontier/astra-2026-12-r2`).

## Gate verdicts

| Gate | Frontier verdict | Evidence needed to change verdict |
| --- | --- | --- |
| G6 | **Fail** for gate closure. Evidence provenance, consistency, and synthetic accounting admission defects below remain open; Charlie has not confirmed the assumption register. | Owning Astra prompts correct or independently disposition every finding, supply reviewed regressions and a coherent synthetic evidence contract, and Charlie confirms the assumption register. Retain the independent recon verdict separately. |
| G11 (frontier part) | **Fail** for release. No qualification by review completion or test success. Native F1–F10 and F15 gaps, unresolved F16/F17 and the findings below, counsel, owner and external signer requirements remain. | Close the applicable G2–G10 evidence requirements, independently verify corrections or explicitly fence outstanding paths, retain external G7/G8 review and obtain Charlie's release authorization. |

These verdicts do not change the generated [gate register](../frontier/GATES.md); all gates remain open. The existing decision fences and denied roots stay in force. No production-ready assessment, real funds, mainnet use, or provider qualification. The companion [recon review](F13-REVIEW-RECON.md) is separate; the combined [catalog](F13-FINDINGS.json) retains its findings without changing their status.

## 1. Independence and scope proof

Round 1 A21 (original `a29943a`; rebased `b4642a4`) stopped because Astra was asked to review its own implementation. This session authored none of the reviewed code. The runner identifies Astra commits by `astra-` subjects and trailers and assigns this review to Sol. Git uses the same recorded author account for the runner commits, so account identity alone cannot prove model authorship. The runner provenance and the authorship statements in individual handoffs are necessary evidence, not inferred signatures.

The read-only history shows **36** reachable Astra prompt commits through this head, **23** touching the named review code paths. The same named-path log has zero commits with `wave3-`, `wave2-`, `recon prompt` or `harden harden-` subjects. All 23 code-affecting commits have the `astra-` prefix, including STOP-RECORDED commits that retained code. The actual scope is the Astra-authored code at HEAD in their named-path footprint, not every file in each historical diff. A21b-2 and the doc-only STOPs are not implementation scope; Astra's A07b non-frontier recon edits are excluded under the runner boundary and its existing G8 dispositions stay open. A02b and A06b are absent from the checked-out history, not claimed to exist.

There is one explicit additional authorship exclusion: [A05b](../handoff/astra-A05b-f5-ledger-rerun.md) credits GPT-6.2-Sol with independently authoring the F5 oracle at `packages/frontier-ledger/test/oracle.synthetic.test.ts`. Exclude that test (including its later integration changes) from this independent verdict; treat its existing results as prior reviewer evidence only. The handoff also credits Sol with identifying two reservation issues; the subsequent owner implementation is not credited as Sol-authored code. [A03b](../handoff/astra-A03b-f3-atomic-consent-store.md) credits Sol with a prior static review, not implementation. It is not used as a substitute for this review. The runner-only `d5b5a37` adaptation edits in `flags.ts`, `apps/web/src/data.ts`, `apps/web/src/lifecycle.tsx` and `apps/web/test/release-two.test.ts` are integration context, not Astra-authored changes. Their unchanged Astra-authored portions remain in scope.

Reproducible scope commands, read-only from the checked-out workspace:

```sh
git log --format='%h %s' HEAD -- packages/frontier-* programs apps scripts/frontier
git log --format='%h %s' --grep='^wave3-' --grep='^wave2-' --grep='^recon prompt' --grep='^harden harden-' HEAD -- packages/frontier-* programs apps scripts/frontier
git log --format='%h %an %(trailers:key=Prompt,valueonly) %(trailers:key=Gate,valueonly) %(trailers:key=Result,valueonly)' --grep='^astra-' --grep='^STOP-RECORDED astra-' HEAD
git show --stat d5b5a37 -- packages/frontier-* programs apps scripts/frontier
```

| Commit | Prompt trailer | Gate trailer | Result trailer | Git author (shared) | Scope |
| --- | --- | --- | --- | --- | --- | --- |
| `ae651ed` | astra-A01 | G6 | pass | cffbarkman-oss | Code footprint |
| `2c8f72f` | astra-A02 | G2 | stop | cffbarkman-oss | No named code changes |
| `0c51ee3` | astra-A03 | G3 | stop | cffbarkman-oss | No named code changes |
| `bbc35ea` | astra-A04 | G4 (then G7 with native evidence) | stop | cffbarkman-oss | No named code changes |
| `f56c153` | astra-A07 | G8 | stop | cffbarkman-oss | No named code changes |
| `c4dcdb6` | astra-A05 | G5 | stop | cffbarkman-oss | Code footprint |
| `3a739a3` | astra-A06 | G8 | stop | cffbarkman-oss | No named code changes |
| `33a75c6` | astra-A08 | G7 | stop | cffbarkman-oss | Code footprint |
| `462723d` | astra-A09 | G7 | stop | cffbarkman-oss | Code footprint |
| `9f964ff` | astra-A10 | G7 | stop | cffbarkman-oss | No named code changes |
| `e19abe0` | astra-A11 | G8 | pass | cffbarkman-oss | Code footprint |
| `c48b475` | astra-A12 | G7 + G8 external | stop | cffbarkman-oss | No named code changes |
| `52f31e9` | astra-A13 | G7 | stop | cffbarkman-oss | No named code changes |
| `4204b40` | astra-A14 | G8 external | stop | cffbarkman-oss | No named code changes |
| `a1c5e60` | astra-A15 | G8 | pass | cffbarkman-oss | Code footprint |
| `73ff9c9` | astra-A16 | G10 | stop | cffbarkman-oss | Code footprint |
| `c44ff5f` | astra-A17 | G11 (plus G7 for the decoder and G8 for payments) | stop | cffbarkman-oss | No named code changes |
| `4141261` | astra-A18 | G9 | pass | cffbarkman-oss | Code footprint |
| `2bd3e62` | astra-A19 | G9 + G10 | stop | cffbarkman-oss | Code footprint |
| `2cfae50` | astra-A20 | G9 + G10 | stop | cffbarkman-oss | Code footprint |
| `b4642a4` | astra-A21 | G6 + G11 | stop | cffbarkman-oss | No named code changes |
| `dbc3281` | astra-A03b | G3 | stop | cffbarkman-oss | Code footprint |
| `5f341da` | astra-A04b | G4 (G7 later) | pass-with-limitations | cffbarkman-oss | Code footprint |
| `c510da0` | astra-A05b | G5 | pass-with-limitations | cffbarkman-oss | Code footprint |
| `f237f2b` | astra-A07b | G8 | stop | cffbarkman-oss | No named code changes |
| `2f69c60` | astra-A08b | G7 (binding stays open) | pass-with-limitations | cffbarkman-oss | Code footprint |
| `9a7e905` | astra-A09b | G7 | pass-with-limitations | cffbarkman-oss | Code footprint |
| `1c935aa` | astra-A10b | G7 (qualification stays open) | pass-with-limitations | cffbarkman-oss | Code footprint |
| `fa5ddf5` | astra-A12b | G7 (G8 external later) | pass-with-limitations | cffbarkman-oss | Code footprint |
| `9754aa2` | astra-A13b | G7 | pass-with-limitations | cffbarkman-oss | Code footprint |
| `1e8c7e4` | astra-A16b | G10 | pass-with-limitations | cffbarkman-oss | Code footprint |
| `5dec7b6` | astra-A17b | G11 (G7 decoder, G8 payments) | pass-with-limitations | cffbarkman-oss | Code footprint |
| `9ae2178` | astra-A19b | G9 (G10 later) | pass-with-limitations | cffbarkman-oss | Code footprint |
| `bb1774d` | astra-A20b | G9 (G10 later) | pass-with-limitations | cffbarkman-oss | Code footprint |
| `4498789` | astra-A22 | G4 (synthetic lane only) | pass-with-limitations | cffbarkman-oss | Code footprint |
| `c184299` | astra-A21b-2 | G6 + G11 (recon part) | pass | cffbarkman-oss | No named code changes |

## 2. Coverage and assessment

Input review: round-1 A21 first; all 36 Astra handoffs present in the checkout; [GATES](../frontier/GATES.md), [ASSUMPTIONS](../frontier/ASSUMPTIONS.md), question register and owner vision (read-only context); [wave3-77 packet](../handoff/wave3-77-f13-review-packet.md), [attack surface](../review/attack-surface.md), [STRIDE threat model](../review/threat-model.md), [frontier seams](../review/frontier-seams.md), six data-flow maps and [known gaps](../review/known-gaps.md). The packet predates Astra; it is an entry-point inventory, not review of the implementation. The independent reviewer inspected runtime source, package manifests, private import surfaces, associated existing tests and scripts. A finding is based on source inspection; no deliberately failing test was run.

| Reviewed component | Decision, cluster, authority and boundary | Arithmetic, replay, provenance and outstanding limits |
| --- | --- | --- |
| frontier-gates (A01) | Exact profile and feature-switch admission; all unanswered owner decisions throw. Registered assumptions are profile-scoped and frozen. Cluster checks compare genesis to configured expected cluster and exclude mainnet; endpoint authenticity and operator-supplied local pin remain trust assumptions. | Public-only identity and external file/CLI signing adapter, restricted external file checks, discarded child stderr, ephemeral test signer; no key bytes inspected. Genesis is not endpoint authentication or key provenance. Runner integration literals excluded from authorship. |
| frontier-curve (A10b, A17b) | Test-only candidate adapters and report lane; no selected Q01/Q03 provider or native instruction dispatch. | Exact bigint state and ideal rational comparisons, separate recorded intake, holdout calibration remains reference-naive. Case identity finding F13-ASTRA-003; A02 exact reserve representation unresolved, A02b absent. No G2/G7 qualification. |
| frontier-fees (A03b) | Q03/Q05/Q08 test-only scope; compliance hook and immutable review binding. No transport or selected database. | Grouped ceiling/inverse and exact allocations, CAS reservation, one-use grant and resource hold, retained conflict and terminal evidence, external checkpoint expectation. F13-ASTRA-008 on event labels. Driver-neutral SQL and same-process checkpoint tests are not ACID or durable multi-writer qualification. |
| frontier-reconcile (A04b) | Q01/Q06/Q08 test-only assumptions; sealed root, fixed synthetic genesis, native graduation/direct-pool/restore guards deny where unqualified. | Bigint movement and balance checks; catalog binding, idempotent reservation/replay and journal writer fence, scoped synthetic observations. The scalar unresolved result preserves foreign evidence source rather than qualifying it; mixed provenance should remain explicit. F13-ASTRA-002 is an end-to-end continuity gap beyond local matching. |
| frontier-ledger (A05b, A17b) | Q03/settlement assumption and Q06 review-only; root exposes no operational values and the internal implementation rejects non-test. Public flag activation throws. | Exact rationals, per-version rights and holder-period integration, segregated custody, isolated review witnesses, one-use handoff and matched delivery, hash-chained replay. F13-ASTRA-001 and 007. Sol-authored oracle excluded. No qualified F10 delivery or shared-store operational authority. |
| frontier-solana (A08/A09/A09b/A15/A17b) | Q01-gated read-only decoders and unqualified planners; Q04 enabling native conduct controls denies; F15 test-only pause registry defaults empty. No live plan, authority or send capability. | Bigint u64 arguments; SDK/IDL mismatch remains unqualified; pause evidence bound to executable/layout/freshness. F13-ASTRA-004–006 on F11 report integrity and exact domains. No observed efficacy or pause qualification. |
| frontier-wallet (A11, A16b) | Q02/Q05 and test-only stage-specific checks; external wallet rehearsal, embedded transport denied. Cluster and bounded consent checks re-evaluated by the signing pipeline. | Review and exact transfer/message binding, signed simulation stage and one-use marker fence; sanitized external failures, ephemeral fixture keys. Durable cross-process F3/F4 coupling, real signer/identity/recovery and external G8 review remain open. |
| frontier-liquidity and programs/bark-liquidity-controller (A12b) | Q01 test/localnet-only witness; immutable loader and ownership/authority checks; isolated loopback harness with generated ephemeral keys. No native production authority. | Exact bigint/u64 intake, separate mint authorities and restricted prefix witness. Localnet deployment and synthetic prefix proof do not establish lifetime provider or production protection. No external F7 reviewer approval. |
| frontier-migration (A13b) | Two candidate descriptions selected by parameter only; default native plan/protection and F10 fee destination deny. Q01 assumed solely in test. | Per-asset exact partition, project/mint/successor/prefix identity and rights binding, no-dispatch and receipt replay, checkpoint writer fence. Synthetic provider ports are not observed native migration. |
| frontier-compliance (A16/A16b) | Q05 test-only matrix with absent, expired and unapproved contexts denied; scoped host evaluation, no actual publication or payout authority. | Scoped/versioned terms review, monotonic bigint time, per-adapter/replay checks, synthetic retention/hold evaluation. F13-ASTRA-011 receipt-label gap. Direct recon worker/call-site coverage and counsel remain open. |
| apps/web (A18–A20b) | Q13 preview assumptions, Q07/Q09/Q14 conservative fixture behavior; listing history test only, loopback GET, restrictive CSP, no wallet or real action transport. | Exact displayed decimal amounts, disconnected read states, client provenance check and local preferences; fixture transfer is simulated. F13-ASTRA-009/010 (detached metadata, state fidelity). Independent G9 disclosure/accessibility and G10 still needed. |
| frontier-e2e (A22) | Test-only sealed composition, no external send, private frontier peers, candidate parameters not promotion. | Exact transfer/claim mechanics, enumerated interruptions/replay, seam version/hash pins; A22's self-funded observations are not coherent global backing proof (F13-ASTRA-002). No G4 native qualification or G7/G8 evidence. |
| scripts/frontier/* | Inspected all 14 files: devnet read-only probes, synthetic parity/calibration/SDK reports, recorded-candidate intake, devnet denial/smoke scripts and isolated localnet wallet simulation. No live script run. | Read-only devnet endpoints and genesis checks, ephemeral local keys and exact conversions, stdout reports limited to public facts; synthetic/localnet labels, separate recorded candidates, bound archive hashes. The devnet balance is runner-reported zero; no new transactions or qualification. |

### Cross-cutting check against Sol 77

- **B1/B2 (provider → observation → journal/replay):** A08b returns descriptive IDL difference evidence, not a qualified ABI. A09b fixed-account planners remain unqualified; F2/F15 admit only labelled model rows for fit. F3/F4/F5/F8 model ledgers have scoped evidence, one-use or monotonic-head checks, and working synthetic invariants; the findings identify where completeness, history or label integrity falls short. Recorded read-only facts are not evidence of a qualified provider effect.
- **B3–B6 (auth, social, support, market):** recon-to-frontier authority handoffs remain pending. F9 fixture proofs and F12 read models cannot authorize an action; F15 independent payment-role rehearsal issues no execution authorization. A16b documents incomplete direct recon publication/worker coverage. UI findings are disclosure/state evidence, not a real account or publication incident.
- **B7 (paper):** synthetic-only holdout math and unqualified model labels cannot become observed trading performance. F11 measurement and profile deficiencies remain open; no native controls or relay selected.
- **B8 (privacy/logging):** source review followed store/checkpoint and returned-artifact boundaries. No private key material was accessed, printed or copied. Exceptions on wallet/CLI/RPC paths are bounded/sanitized in the reviewed composition; no new real data or public log channel admitted. Privacy storage register remains open; local records, redaction and file restrictions do not demonstrate production retention/erasure or operational audit guarantees.
- **B9 (operator/build):** test/localnet guard evidence is scoped to trusted local configuration; neither static scanning nor genesis equality authenticates a hostile host. Disconnected preview and script allow-list do not prove deployed runtime isolation.
- **B10 (economic seams):** all candidate assumptions are development-only. Per-operation reconciliation, same-process CAS and fixture-funded claims establish mechanics only. Time/continuity findings prevent relying on those models as complete authoritative financial evidence. F16 order replacement, fee rate basis and retained protected findings, plus F17 keeper limitations, remain open (see [OPEN](OPEN.md), [F17](F17-REVIEW.md), [AUTH-THREATS](AUTH-THREATS.md)).
- **B11 (outbound delivery):** reviewed UI and frontier composition introduce no configured alert sender; Q14 remains off. A hypothetical control or a fixture result does not authorize delivery.

### Dependency and import boundary

All frontier npm runtime dependencies in the reviewed manifests are internal MIT workspaces. The private UI uses React and React DOM 19.3.1, Scheduler 0.28.0 (MIT); esbuild-wasm 0.28.2 (MIT) and playwright-core 1.56.1 (Apache-2.0) are development tools. Types and transitives are inventoried in the repository licence/lock records. The C controller links no third-party SDK; it uses validator-provided syscalls and the legacy token program. A09/A09b retain the MIT archive notice and pinned source hashes; the A08b probe's SDK/archive evidence is limited to its labelled comparison. This review uses repository provenance; it does not independently qualify remote source availability, full deployed layouts or remaining-account semantics. No forbidden source consulted or dependency introduced.

Reviewed the manifest/import direction against [frontier boundary](../frontier-boundary.md) and [dependencies](../frontier/DEPENDENCIES.md): frontier implementations depend on internal recon public interfaces; no reverse recon-to-frontier import identified. Runtime entry points remain gated. Static scanning and the locked dependency inventory are necessary checks, not an enforceable deployment sandbox. No licence or import-direction finding in this scope.

## 3. Findings

Eleven open findings (five medium, six low; two money-moving-model classifications, zero live effects). Severity describes the reviewed invariant and possible consequence if relied on, not a demonstrated exploit. `moneyMoving: true` marks synthetic accounting/authorization-path defects rather than a real transaction. Other findings concern evidence provenance, exact-domain admission and UI state fidelity. All retain open status in the existing findings.json-shaped F13 catalog; no prior recon row is overwritten.

Each entry links a Markdown-only non-executed defensive regression. For money-path and evidence-conflict cases the source-contract assertion intentionally checks the defensive implementation requirement without constructing a misuse or attack sequence. The source-contract assertions are narrow checks of the current implementation shape, not complete behavioral proofs or executed test results; the owning prompt must supply independently reviewed invariant/property evidence during remediation. Benign shape checks inspect existing synthetic fixtures in-process. Neither type is compiled or discovered by npm test.

### F13-ASTRA-001

**Medium · moneyMoving: true · owner: A05b (F5).** Ledger session does not share the history wrapper's monotonic clock fence.

The internal test-profile session checks grant, price, earning and period times against a supplied clock. The monotonic, bigint clock validation lives in the separate history wrapper, not the session implementing the accounting predicates. The requirement for a non-regressive trusted clock is therefore not established for every internal session entry. This is an accounting-model defect, not an observed claim or signing incident. The sealed root supplies no payout function.

**Suggested fix / closure evidence:** Centralize exact, monotonic trusted-time admission inside the session and bind its accepted high-water mark to recovery. Route every time-dependent operation through that boundary. Refusal must retain existing reservations and irreversible history; independently verify clock failure, restart and freshness invariants with the F5 model before admission.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-001.repro.md)

### F13-ASTRA-002

**Medium · moneyMoving: true · owner: A22 (composition), with A04b (F4) and A03b (F3).** Composed synthetic accounting lacks a continuous balance-history witness.

The F4 classifier reconciles individual effects using their declared opening and closing balances. The composed A22 setup and final-fill witnesses are local snapshots, not a coherent ordered physical-resource history; the setup reuses a fixed balance pair even though the shared resource version advances. Per-effect conservation and resource-version advancement do not establish conservation over the entire composed history. This limits A22's claimed synthetic conservation evidence, not the separately scoped per-effect classifier. Fixture money funds the fixture's own payout.

**Suggested fix / closure evidence:** Require an explicit ordered account/asset balance-continuity witness in the composition: each known opening must follow the preceding closing, with independently represented external movements and an explicit unknown state for gaps. Check exact telescoping per physical account/asset, including fees, before calling the trace complete. Keep the native guards closed.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-002.repro.md)

### F13-ASTRA-003

**Medium · moneyMoving: false · owner: A10b (F2).** Synthetic parity deduplication does not retain all case identity bindings.

The runner uses the distinct semantic-input list to enforce case-identity consistency. That list intentionally collapses semantic aliases. Consequently the identity registry is not independent of the deduplication registry, and evidence traceability for the entire corpus is not established. The report is still synthetic and supplies no recorded provider acceptance.

**Suggested fix / closure evidence:** Maintain a separate complete ID-to-canonical-input binding before collapsing equivalent cases. Check representable aliases and conflicts independently, preserve the semantic coverage counter, and retain recorded-candidate exclusion.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-003.repro.md)

### F13-ASTRA-004

**Medium · moneyMoving: false · owner: A15 (F11).** F11 finalized-position validation is not bidirectional.

The opening-window measurement retains occurrence identity and position-to-transaction consistency, but lacks the reverse transaction-to-position consistency invariant. It therefore cannot establish coherent finalized position evidence for all accepted observations. This undermines completeness and order-sensitive synthetic statistics. No actual field misconduct or efficacy conclusion is supported.

**Suggested fix / closure evidence:** Check a bidirectional transaction-identity/position invariant independently of occurrence deduplication. Withhold complete-window or ordering-dependent values when contradictory evidence makes those values unknown. Keep the synthetic label and no-native-effect policy.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-004.repro.md)

### F13-ASTRA-005

**Medium · moneyMoving: false · owner: A15 (F11).** F11 report omits the execution-profile provenance.

The report explicitly has synthetic=true, a simulation environment and an assumed status. It omits the actual execution profile, though the assumption result supplies it. The detached report and independently consumed nested measurement rows cannot provide the full required lane provenance. This is evidence integrity, not actual provider qualification.

**Suggested fix / closure evidence:** Carry the actual assumption profile, not a hardcoded environment inference, in the immutable report and any separately consumed evidence output. Preserve synthetic=true and the unavailable native status through serialization.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-005.repro.md)

### F13-ASTRA-006

**Low · moneyMoving: false · owner: A15 (F11).** F11 hypothetical fee evidence lacks runtime bigint validation.

The fee-decay prerequisite compares fee and cap units and decimals by value after checking their identities, but does not establish the runtime bigint representation of these fields. TypeScript types are not runtime validation of detached evidence. The function is a scripted hypothetical prerequisite, not a fee or planner authorization.

**Suggested fix / closure evidence:** Validate both quantities and both decimal representations against an exact integer runtime schema before comparisons. Malformed evidence remains unknown; retain Q04's hard denial for enabling controls.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-006.repro.md)

### F13-ASTRA-007

**Low · moneyMoving: false · owner: A05b (F5).** Detached F5 accounting snapshots and history checkpoints lack lane metadata.

The session emits a detached accounting snapshot without a top-level synthetic label or profile. Serialized journal frames carry synthetic=true but not the profile, and the checkpoint envelope lacks both. The test-only constructor is not machine-readable provenance for separately retained outputs. Anchor comparison remains a useful integrity fence, but does not supply the missing metadata.

**Suggested fix / closure evidence:** Bind synthetic=true and profile=test to snapshot, frame and checkpoint schemas and their restore validation. Preserve exact frame hashing and independent expected-head recovery; do not relabel historical bytes as qualified.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-007.repro.md)

### F13-ASTRA-008

**Low · moneyMoving: false · owner: A03b (F3).** F3 conflict journal event lacks its own provenance discriminator.

Reservation, terminal and quarantine events are explicitly labelled, but the conflict variant and its emitted envelope are not. Nested disputed terminal evidence has a label; a consumer of a detached event must not infer its lane from one particular nested subtype. This is not evidence that conflict detection or the freeze itself is absent.

**Suggested fix / closure evidence:** Make synthetic and profile required on the conflict variant and every construction/restoration path, preferably via a shared discriminated envelope. Keep conflict preservation and resource freezing unchanged.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-008.repro.md)

### F13-ASTRA-009

**Low · moneyMoving: false · owner: A20b (F12).** R2 fixture response bodies do not consistently preserve synthetic provenance.

The loopback fixture HTTP host sets a synthetic header and the client checks it. Several market and social responses carry raw domain values without a consistent synthetic/profile body envelope. A detached successful response no longer has the full lane evidence. The listing archive is explicitly labelled and the UI has a synthetic banner; neither fixes the detached JSON contract.

**Suggested fix / closure evidence:** Preserve an explicit synthetic/profile envelope on every fixture response, including empty pages and array-shaped views. Validate that envelope with the header at the UI boundary and keep the read-only host restrictions. Coordinate the contract with the recon wire types without extending effect authority.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-009.repro.md)

### F13-ASTRA-010

**Low · moneyMoving: false · owner: A20b (F12).** R2 stale and partial scenarios are not bound to stale and partial data.

The shell exposes stale and partial fixture presentation states while the R2 read component still loads the ordinary archive on mount. The component is not passed scenario-scoped freshness or coverage. Presentation of a warning alone does not establish that the data shown belongs to the asserted state. This weakens fixture state-acceptance evidence; the host remains disconnected and effect controls disabled.

**Suggested fix / closure evidence:** Bind each displayed scenario to an appropriate immutable stale/partial observation and explain the coverage at the field level, or withhold the ordinary archive in the affected scenario. Add assertions pairing the banner with observation metadata, not just visibility.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-010.repro.md)

### F13-ASTRA-011

**Low · moneyMoving: false · owner: A16 (F14), A16b integration.** Synthetic terms acceptance receipts lack explicit lane metadata.

The internal terms rehearsal is test-profile guarded and maintains frozen, scoped acceptance records. Acceptance objects do not carry synthetic or profile metadata despite being returned independently of the store. They must remain distinguishable from any future counsel-approved terms evidence. The actual Q05 gate remains deny-effectful.

**Suggested fix / closure evidence:** Make synthetic=true and profile=test part of the immutable receipt contract. Verify them in any persistence or downstream consumption; do not infer legal approval from this type or from a fixture acceptance.

[Source locations](F13-FINDINGS.json) · [Non-executed defensive regression](f13-repros/F13-ASTRA-011.repro.md)

## 4. Release disposition and limitations

The review is delivered for Charlie and the owning prompts, not a fix. No existing tests, source, package roots, disabled features, owner decisions, or gate state have been changed. The safe next evidence is closure of the named invariants by the owning author and independent review of those corrections. Native receipt qualification (F6/F7/F8/F10/F15), approved decisions (especially Q01, Q02, Q03, Q05, Q06, Q08, Q09), legally approved policy, external audit and a signed release record are separate prerequisites. Devnet funds were unavailable according to the runner. No key read, new property seed, RPC call, transaction, or executed failing reproduction. Existing offline verification exercises labelled synthetic fixtures; a fixture that supplies its own payout proves mechanics only. No G7/G8 credit.

The F13 reviewer has no authority to choose any of the seventeen open decisions. No runtime assumption was invoked by the static review. The normal existing offline suite exercises its own registered assumptions and seeds at their source-defined scope; those runs are not new evidence of owner approval. The [handoff](../handoff/astra-A21b-1-f13-review-astra-code.md) records the verification counts and limitations.

## 2026-12-06 — S100 bounded review reconciliation

All eleven original F13-ASTRA findings have recorded bounded model-review confirmations. This reconciles the catalog for F13-ASTRA-002 (A22c `60d420d`, S91) and F13-ASTRA-008 (A03c `3fc9af8`, S90): original static scripts failed on the respective historical parent and passed at `59a7f8d`; current runtime regressions for continuous balance history and explicit/unknown conflict provenance pass. The other nine existing confirmations are preserved (003–006 also rerun during S100). These findings concern synthetic regressions only; the separate round-3 qualification findings and gate verdicts remain in [R3-OPEN.md](R3-OPEN.md). See [S100 handoff](../handoff/wave4-100-review-closure-r3-fixes.md).
