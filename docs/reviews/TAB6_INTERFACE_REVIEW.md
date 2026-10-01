# Tab 6 — Interface and Scenario Review

Reviewer: Tab 6 (Bloom interface-and-scenario review session)
Scope: `docs/TOKEN_PAGE_SPEC.md` and `docs/TOKEN_PAGE_WIREFRAME.md`, read-only. No edits made to either file, to `docs/DECISIONS.md`, `docs/FOUNDATION.md`, or `docs/PARALLEL_WORK.md`. No contract, provider adapter, intelligence engine, or live integration implemented. Per instructions, the following remain explicitly unresolved and are **not** resolved or pre-empted anywhere below: bundle/insider ownership, "source match" verification methodology, developer-history activity classification/thresholds.

Status note: no AstraSol work was reported during this session; the review ran to completion.

---

## 1. Observable issues

Concrete, checkable inconsistencies or gaps between the two documents, or between a document and its own stated requirements. Ordered roughly by significance to contract clarity and future provider-substitution readiness.

### 1.1 The formal contract has no `"unknown"` value, even though the spec treats "unknown" and "unavailable" as meaningfully different

Spec §8 (`TOKEN_PAGE_SPEC.md:167`) defines `Field<T>.state` as `"loading" | "mock" | "live" | "unavailable" | "stale" | "error"` — there is no `"unknown"` value. The `coverage` enum (`:170`) is `"complete" | "partial" | "none"` — also no `"unknown"`.

Yet the spec's own prose repeatedly insists "unknown" and "unavailable" are distinct concepts with different meanings: §4.4 (`:80`) requires risk flags to be independently "observed-true / observed-false / unknown," and the Scenario B wireframe annotation (`TOKEN_PAGE_WIREFRAME.md:331-334`) spells out the distinction explicitly: *"LP locked is unknown because it wasn't checked; source match is unavailable because no methodology exists — different reasons, neither reads as 'safe'."* The wireframe then renders this distinction visually — `LP locked: UNKNOWN` vs. `source match: Unavailable — definition pending` (`TOKEN_PAGE_WIREFRAME.md:60-61`, `141-143`, `325-328`) — as if they were different contract states.

But nothing in §8's `Field<T>` schema actually carries this distinction. Both must currently collapse onto the same `state: "unavailable"` (with `value: null`), meaning the choice of whether to render "UNKNOWN" vs. "Unavailable — [reason]" text is left to undocumented, ad hoc UI convention rather than being driven by the contract. This is the most consequential contract-clarity gap in the document set: a future real provider integration has no principled way to decide which fields get the "UNKNOWN" treatment and which get the "Unavailable — reason" treatment, because the schema doesn't model the difference the product explicitly cares about.

*(This is a schema-completeness observation, not a proposal to define source-match methodology — that stays open per instructions.)*

### 1.2 `Section` has no `coverage` property, but the wireframe repeatedly displays section-level coverage

`Section` (`TOKEN_PAGE_SPEC.md:175-179`) has only `section_id`, `fields`, and `section_state` (`"loading" | "mock" | "live" | "unavailable" | "stale" | "error" | "partial"` — note: no `"complete"` value either). There is no separate `coverage` field on `Section` the way there is on `Field<T>`.

The wireframe nonetheless displays section-level coverage text that doesn't map onto any defined property:
- `TOKEN_PAGE_WIREFRAME.md:268`: `coverage: COMPLETE` (Market, Scenario A) — `"COMPLETE"` isn't a legal `section_state` value.
- `TOKEN_PAGE_WIREFRAME.md:271-272`: `coverage: 3/4 flags observed; source match pending definition` (Risk, Scenario A) — a free-text fractional summary with no contract representation at all.
- `TOKEN_PAGE_WIREFRAME.md:296-301` (mobile chips): `[complete]`, `[3/4; source match pending]`, `[partial]` — same issue.

Either `Section` needs a `coverage` property mirroring `Field<T>`'s, or the spec needs to state explicitly that these display strings are computed client-side from the per-field data rather than being part of the wire contract. Right now a reader can't tell which is intended, which matters directly for "can a real provider be substituted in behind this interface without UI changes" — the UI currently depicts data that the contract doesn't promise to deliver.

### 1.3 Several spec-listed fields never appear in any wireframe frame

For each section below, the spec (§4) lists proposed fields that are absent from every wireframe frame — base layout, all three scenarios, desktop and mobile:

- **Identity (§4.1, `:49`)**: `network` is listed as a proposed field; it never appears anywhere in `TOKEN_PAGE_WIREFRAME.md`.
- **Market (§4.3, `:68`)**: of eight listed fields, three never appear anywhere — **price change (1h/24h)**, **market cap and/or FDV**, and **primary pool/DEX**. Every Market frame (base `:56-67`, Scenario A `:264-272`, B `:324-333`, C `:398-406`) shows only price, liquidity, volume, and inconsistently holders/pool age.
- **Wallet intelligence (§4.5, `:85`)**: **new-wallet inflow rate** is listed but never shown.
- **Social context (§4.8, `:110`)**: **platform breakdown** (share of mentions by platform) is listed but never shown.
- **Risk (§4.4, `:77`)**: **honeypot/transfer-restriction indicators** is listed as a fifth risk flag; every Risk frame in the wireframe shows only four flags (mint authority, freeze authority, LP locked, source match) — this field is entirely absent from the document set.

None of these may be a real problem — the wireframe may simply be illustrative rather than exhaustive — but as written there's no statement to that effect, and the spec's own acceptance criteria (§11) imply the wireframe should let a reviewer confirm field-level behavior, which isn't possible for fields that never appear.

### 1.4 Internal inconsistency: holder count is placed in different sections across frames

The spec itself lists "holder count" twice — once under Market (§4.3, `:68`, last field) and once under Wallet intelligence (§4.5, `:85`, second field) — without stating whether this is the same value intentionally surfaced in two places or two distinct fields.

The wireframe then realizes this ambiguity inconsistently:
- Base layout (`TOKEN_PAGE_WIREFRAME.md:65`) and Scenario A (`:268`, `holders: 5,102`) place holder count under **Market**; Wallet Intelligence in the base layout shows only `wallet labels` and concentration/trend, no raw count (`:69-75`).
- Scenario B (`:335-338`) places `holders: 88` under **Wallet Intelligence** instead, and Market in that same scenario has no holder-count line at all (`:324-328`).

Because no frame ever shows both placements side by side, a reader can't tell whether this is one field redundantly displayed, two independently-fetched fields that happen to share a label, or a drafting inconsistency. This should be resolved one way or the other before the contract is treated as stable.

### 1.5 Internal inconsistency: Identity's freeze-authority label doesn't match the spec's own stated vocabulary, and doesn't match Risk's label for the same fact in the same frame

Spec §4.1 (`TOKEN_PAGE_SPEC.md:49`) defines both authority fields with the same vocabulary: "mint-authority status (present/revoked), freeze-authority status (present/revoked)."

In the base-layout desktop frame, Identity renders `freeze auth: ACTIVE (obs.)` (`TOKEN_PAGE_WIREFRAME.md:44`) — "ACTIVE" is not one of the spec's own defined values ("present" or "revoked"). In the very same frame, four lines later, the Risk section renders the identical underlying fact as `freeze auth present: TRUE` (`:59`) — which does match the spec's vocabulary. So within a single frame, the same fact is labeled two different ways, and only one of the two matches the document that's supposed to govern both. (Mint authority doesn't have this problem — both Identity's "REVOKED" and Risk's "revoked: TRUE" are consistent.)

This is exactly the kind of label mismatch that would need to be caught before any real provider sits behind this contract — if Identity and Risk are meant to display the same on-chain fact via two separately-fetched `Field` instances (per §8's shape, each `Section` has its own independent `fields` map), label drift like this is a predictable failure mode, not a one-off typo.

### 1.6 Internal inconsistency: deployer address vs. deployer wallet age shown in different scenarios, never together

Spec §4.6 (`TOKEN_PAGE_SPEC.md:95`) lists both "deployer address" and "deployer wallet age" as proposed fields. Base layout shows only the address (`deployer: 7qZ...k1Lx (mock)`, `TOKEN_PAGE_WIREFRAME.md:70`); Scenario C shows only the age (`deployer: new wallet (2 days)`, `:415`), with no address visible. No frame shows both together, so it's unclear whether both fields are meant to always co-exist in the summary or whether one is meant to replace the other under certain conditions.

### 1.7 "Last observed activity" is specified per prior token, but the wireframe only ever shows one aggregate value for the deployer

Spec §4.6 (`TOKEN_PAGE_SPEC.md:95`) frames "last observed activity" as a field reported **per prior token** ("count of prior tokens deployed, last observed activity per prior token"). Every wireframe frame that shows Developer History (base `:71-75`, Scenario A implied via base, Scenario C `:414-418`, mobile `:152-157`) lists "prior tokens: 3" (or similar) alongside a single `last observed activity` line — not three. There's no indication anywhere (including in the collapsed/expanded evidence note) of how per-prior-token activity would actually be laid out once there's more than one prior token to report on.

### 1.8 Two explicit per-section-fixture requirements from the spec are not demonstrated in any of the three scenarios

- §4.6 (`TOKEN_PAGE_SPEC.md:98`) requires: *"fixtures should include a case where attribution confidence is low enough that the section says so rather than asserting a clean history."* Across all three scenarios, Developer History's attribution confidence is either `MEDIUM` (base, and implicitly Scenario A), `HIGH` (Scenario C, `TOKEN_PAGE_WIREFRAME.md:417`), or the whole section is `⚠ UNAVAILABLE` (Scenario B, `:342-346`, which shows no attribution-confidence value at all since the section doesn't resolve). No scenario ever shows a present-but-LOW attribution confidence, so this specific spec requirement is not actually satisfied by the current wireframe.
- §4.8 (`TOKEN_PAGE_SPEC.md:112`) requires: *"include a case where volume is known but sentiment classification is unavailable (coverage is per-field, not all-or-nothing)."* Scenario A and C both show mention volume and sentiment together, fully resolved; Scenario B shows the entire Social Context section as `⚠ UNAVAILABLE` (section-level, not per-field). No scenario demonstrates the specific per-field partial case the spec asks for, which is also the one case that would prove Social Context's coverage model is genuinely per-field rather than all-or-nothing.

### 1.9 No frame ever illustrates an expanded `▸ evidence` state — which undermines a specific, named acceptance criterion

Every `▸ evidence`, `▸ evidence & sources`, and `▸ Read full analysis` affordance in the wireframe (e.g. `TOKEN_PAGE_WIREFRAME.md:62`, `75`, `79`, `99-100`, `136`, `145`, `157`, `161`, `171`) is shown only in its collapsed state. No frame anywhere in the document — base layout, any of the three scenarios, desktop or mobile — shows what appears after a click/tap expansion.

This has two concrete downstream effects worth flagging separately from the general point:

1. **Per-field provenance/coverage/confidence is asserted but never shown.** Acceptance criterion in §11 (`TOKEN_PAGE_SPEC.md:231`) requires: *"Every section's fields each carry provenance, freshness, coverage, and confidence (or explicit null confidence) — not just a section-level label."* As drawn, most fields show only an inline `mock · Xs*` tag; `coverage` and `confidence` values are never visibly rendered for ordinary fields (price, liquidity, volume, holders, etc. — only a handful of fields like bundle flag and attribution confidence show a confidence qualifier inline). Since the expanded state is never drawn, there's no way to confirm from the document set that this criterion is actually met rather than merely asserted.
2. **Evidence IDs cited by AI Research can't be cross-checked against an `evidence[]` array.** §8.1 (`TOKEN_PAGE_SPEC.md:213`) requires fixtures to *"give the AI research section's `cited_evidence_ids` values that actually match `evidence[].id` values present elsewhere in the same fixture."* Because no field's `evidence[]` array is ever rendered anywhere in the wireframe, a reader can't actually verify (e.g.) that Scenario A's `cites: E1,E2,E3,E4` (`:279`) correspond to real evidence entries attached to the mint-authority, freeze-authority, LP, and source-match fields — the correspondence is asserted by the AI Research prose itself, not demonstrated by the underlying fields it claims to cite. The acceptance-criteria checklist item "AI research narrative cites specific fixture evidence IDs" (`:235`) is therefore checkable only at the level of "the prose mentions IDs," not at the level the spec actually describes.

For a document set whose stated purpose is to let a future real provider be substituted in behind this interface without UI changes, the absence of any illustrated expanded state is the single biggest gap in verifying that the field-level contract shape and the UI are actually in agreement.

### 1.10 Acceptance-criteria wording doesn't match the wireframe's own organizational choice for 5 of the 8 required states

§11 (`TOKEN_PAGE_SPEC.md:233`) states: *"All eight page/field-level states (loading, empty, invalid address, not found, partial coverage, stale, provider error, mock) appear in at least one of the three required scenarios."* ("the three required scenarios" refers to §9's Scenario A/B/C.)

But the wireframe's own §3 heading (`TOKEN_PAGE_WIREFRAME.md:182-184`) states these micro-states "apply before or instead of the main scenarios" — and indeed, loading, empty, invalid address, not found, and provider error are all drawn exclusively in §3, never inside Scenario A, B, or C. The wireframe's own cross-reference table (§7, `:468-473`) confirms this placement. All 8 states are present somewhere in the combined document set, but the acceptance criterion as literally worded ("in at least one of the three required scenarios") isn't satisfied by 5 of the 8, since the wireframe deliberately keeps them outside those three scenarios. This reads as looseness in the spec's wording rather than a wireframe defect, but since §11 is meant to be a mechanically-checkable list, it's worth tightening one way or the other.

---

## 2. Provenance, freshness, coverage, and unavailable-state handling — assessment

Where the documents are strong:
- The observation/inference/unknown framing (spec §5) is consistently honored in the scenarios that do show it — e.g. Scenario B's explicit "this is NOT 'no bundling found' — it is unassessed" (`TOKEN_PAGE_WIREFRAME.md:339-340`) and "wallet labels: no labels available (not '0 flags')" (`:383`) are good, concrete demonstrations of the "absence must never read as safe" rule from `CLAUDE.md` §6.
- "Stale" and "provider error" are each given their own distinct, non-confusable visual treatment and are explicitly contrasted with "unavailable" in prose (`TOKEN_PAGE_WIREFRAME.md:242-245`, `333-334`), which is exactly the distinction §6 of the spec calls for.
- The Assessment placeholder is consistently inert across all three scenarios and all micro-states, including loading (`TOKEN_PAGE_WIREFRAME.md:214-215`) — it never picks up coverage/freshness language, matching spec §4.2's explicit prohibition.
- Mock labeling and the "simulated freshness" distinction are applied uniformly and correctly footnoted throughout.

Where it's weaker: see 1.1, 1.2, 1.8, and 1.9 above — the per-field mechanics that are supposed to carry this discipline (the `unavailable`/`unknown` distinction, section-level coverage, per-field confidence, evidence arrays) are either underspecified in the contract or never actually rendered, so the discipline is currently demonstrated in prose/summary form rather than proven at the field-schema level.

## 3. Readiness for a future real provider to be substituted in behind the same interface

Partially ready. The high-level shape (`TokenPage` → `Section` → `Field<T>`) is a reasonable, consistent skeleton, and the "mock now, same shape later" framing is applied consistently in the prose. But three concrete gaps would need to close before a real provider swap could happen without UI changes:

1. The `unknown` vs. `unavailable` distinction the product clearly cares about (1.1) has no contract representation.
2. Section-level coverage display (1.2) is UI behavior with no contract backing — a real provider wouldn't know what to populate.
3. No expanded-state mockup exists anywhere (1.9), so the actual mapping from `Field<T>`'s six properties to rendered UI has never been drawn even once — only the top-level summary mapping has.

None of this requires resolving the three explicitly-open methodology questions (bundle/insider ownership, source-match verification, developer-history activity classification) — these are schema/illustration gaps that sit independently of those open product questions.

---

## 4. Subjective proposals (need explicit user/Tab 4 approval — not applied, not assumed)

These are design suggestions only. None are implemented or assumed; several interact with the explicitly-open items and are deliberately framed to avoid pre-resolving them.

1. **Add an explicit `"unknown"` value to `Field<T>.state`** (distinct from `"unavailable"`), to give the UI a principled way to choose between "UNKNOWN" and "Unavailable — [reason]" styling. This is a schema-completeness suggestion only — it does not propose what triggers "unknown" for any specific field (e.g., it does not propose a source-match methodology or an activity-inactivity threshold).
2. **Add a `coverage` property to `Section`** (mirroring `Field<T>.coverage`), or alternatively add a line to §8 stating explicitly that section-level coverage summaries (e.g., "3/4 flags observed") are UI-computed from field data and intentionally not part of the wire contract.
3. **Add at least one wireframe frame showing an expanded `▸ evidence` state** for an ordinary field (e.g., Market's price), so the per-field provenance/freshness/coverage/confidence/evidence-array mapping can actually be reviewed rather than asserted.
4. **Resolve the holder-count duplication (1.4)** one way or the other — either confirm it's the same field intentionally surfaced in two sections (and keep the value identical wherever shown), or treat it as two distinct fields with distinct names.
5. **Align the freeze-authority label (1.5)** to one vocabulary across Identity and Risk (the spec's own "present/revoked" wording would resolve this most simply).
6. **Either add the missing proposed fields to a wireframe frame (1.3) or add a sentence to the spec noting the wireframe is illustrative, not exhaustive**, so it's clear which reading is intended.
7. **Add a developer-history LOW-attribution-confidence case and a social-context volume-known/sentiment-unavailable case** to one of the three scenarios, since the spec already calls for both (1.8) and currently neither is demonstrated.
8. **Consider producing at least one machine-readable (JSON) fixture sample** alongside the ASCII wireframe, since §8.1 describes fixtures as JSON/Markdown documents but only the Markdown/illustrative form currently exists — this would make the contract-to-fixture correspondence directly checkable rather than inferred from prose.

None of the above resolve, or take a position on, bundle/insider ownership, the source-match verification methodology, or developer-history activity classification — those remain open per `docs/DECISIONS.md`.
