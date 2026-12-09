# Legal brief: an MIT licence at the repository root, next to retained third-party research excerpts

| | |
| --- | --- |
| Date | 9 Dec 2026 (Europe/Stockholm) |
| Status | **Draft brief for Charlie to forward to the existing legal team.** It asks questions and states what Bark proposes. It draws no legal conclusions of its own. |
| Queue item | `legal-01-mit-root-brief` |
| BLOOM read | `main` at `2ec567a45e0d52dd804cae93a3126fb35618520d` |
| bark-recon read | `origin/frontier/round3b-2026-12` at `97d64975` (local remote-tracking ref, read with `git show`; nothing fetched or changed) |
| Evidence pack | `res-import-licence-inventory` (queue report, 8 Dec 2026; BLOOM `d94fce84`, recon `765cf3f4`). Every BLOOM licence file it lists was re-checked at `2ec567a4` for this brief: all 18 are still present with the same first lines. |
| Owner basis | 6 Dec #6 (programme-specific licence clearance), #10 (use the existing legal team, now), #11 (factual reference with attribution and exact licence verification); 8 Dec I1–I3 (root-level import), I6 (take recon's root files unchanged; ask legal now), R1–R5 (devnet rehearsal); 8 Dec evening B9 (what the legal answers gate; Charlie sends the twelve questions); 9 Dec O7 (licence gate and "retained, not shipped" register). Lines: `docs/bark/context/DECISIONS.md:40,44,45,242,244,267,304,325`. |
| Review kind | Same-model (Claude) review only. Not an audit, not legal advice. Nothing here is cleared for real funds. |

Part A is written for the legal team and can be forwarded as is. Part B is for Charlie only.

---

## Part A: for the legal team

### A1. Context (one page)

**What Bark is.** Bark is a product in development: a place to launch and trade Solana tokens, starting with a launchpad, then a wider token marketplace. Users keep control of their own funds. It is built by a small team with AI coding agents. Today it runs only on Solana test networks (devnet and localnet). No product is live, no real funds are used, and mainnet use needs an outside security audit first.

**Two private repositories become one.**
- `bark-recon` holds Bark's own code: decoders, curve maths, venue adapters and the on-chain programs Bark wrote itself. All of its 71 package manifests say `"license": "MIT"`. Its root `LICENSE` reads "MIT License / Copyright (c) 2026 Bark" (recon `LICENSE:1-3`), and its `README.md:295` says "MIT licensed. Built to be absorbed into Bark and then abandoned."
- `BLOOM` is the main Bark repository. It holds plans, specs, a chart prototype and research records. It has **no root licence, NOTICE, README or package.json** today.
- The owner decided to merge recon into BLOOM at the root and to take recon's root `README.md`, `package.json` and MIT `LICENSE` **unchanged** (8 Dec I1–I3, I6). After the merge, that MIT file is the only licence at the root of the combined repository.

**What BLOOM retains, and why.** While designing Bark, the team read other projects' public code and docs to understand how existing Solana launchpads and pools work. BLOOM keeps pinned copies (whole files or line ranges) of what was read, as research evidence: each has its upstream repository, commit and a SHA-256 hash. The research checker treats them as data only: "Never imports or executes vendor code" (`phase-a/launchpad/research/verify_evidence.py:2`). The licences involved:

| Licence | Retained material (detail in A3) |
| --- | --- |
| Meteora non-commercial licences (two variants) | Meteora Dynamic Bonding Curve (DBC) and DAMM v2 program-code excerpts |
| GPL-3.0 | Raydium SDK V2 and its demo package |
| AGPL-3.0 | Squads v4 program excerpts |
| Apache-2.0 | Raydium cp-swap program excerpts; TradingView Lightweight Charts; OpenAI Codex SDK |
| MIT | Meteora cp-amm SDK, dockview core, two quarantined trading-app evaluations, a third-party mirror of pump.fun program code, fancy-canvas (declared only) |
| No licence retained (unknown) | Raydium IDL files, pump.fun public docs, 18 web-doc captures, 3 OpenAI docs-page captures, the full licence texts of the Raydium SDK demo and of the archived Codex 0.164.0 SDK sources |

bark-recon itself retains no third-party program code. It keeps six layout-only IDL JSON files from Meteora's npm SDK packages and from Raydium's docs repository, each with an MIT notice (`packages/bags/idl/LICENSE`, `packages/bags/idl/NOTICE`, `packages/venues/idl/LICENSE.raydium-docs-v1`, `packages/venues/idl/NOTICE`, `packages/frontier-solana/LICENSE.raydium-docs-v1`).

**Nothing is public.** Both repositories are private (`gh repo view --json visibility` returned `PRIVATE` for both on 9 Dec 2026). Nothing has been published or distributed. The owner decided that your answers gate any step that makes the repository or the product public (private alpha onward), and the devnet use of Meteora's deployed programs. They do not gate the merge of the two private repositories (8 Dec evening B9).

**What we are not asking.** We are not asking you to approve Bark's own MIT code, the product, any fee or money logic, or any mainnet use.

### A2. What Bark proposes overall

1. Keep the root `LICENSE` exactly as recon has it (owner decision I6).
2. Add a separate root `NOTICE` that says the MIT licence covers only Bark's own work and that each retained third-party file keeps its own licence. Draft wording: [NOTICE-DRAFT.md](NOTICE-DRAFT.md). It is a draft for your approval and is not in the repository yet.
3. List every retained third-party item by path and licence in a "retained, not shipped" register. A licence check then fails on anything unlisted or unknown (9 Dec O7).
4. Follow your answers on what may stay, what must be removed, and what must be added before any public step (8 Dec evening B9).

### A3. The twelve questions

Paths are in the BLOOM repository unless marked "recon". "Pinned" means the upstream commit and SHA-256 are recorded in the named manifest.

#### Q1. MIT at the root

| Files | Licence |
| --- | --- |
| recon `LICENSE` (becomes the root `LICENSE`) | MIT, "Copyright (c) 2026 Bark" |
| recon `package.json:5`, recon `README.md:295` | declare MIT |
| All retained material in Q2–Q11 | various (see the table in A1) |

**Question.** After the merge, the MIT file is the only root licence of a repository that also keeps the third-party texts listed below. Is that acceptable if a root `NOTICE` says the MIT covers only Bark's own work and that the retained files keep their own licences? What exact wording do you approve?

**Bark proposes.** Keep `LICENSE` unchanged (I6) and add the scoped `NOTICE` in [NOTICE-DRAFT.md](NOTICE-DRAFT.md). If you do not accept a root MIT next to this material, an alternative layout keeps recon's files under a `recon/` sub-folder, so that its MIT applies only there (`docs/bark/recon-import/IMPORT-PLAN.md:165,420`); the owner would decide that.

#### Q2. Meteora DBC program excerpts

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| `phase-a/launchpad/research/sources/MeteoraAg__dynamic-bonding-curve/` (README, licence, 3 Rust files) | 5 | Meteora "Non-commercial Licence" (`license.md.txt:1-2`) | `MeteoraAg/dynamic-bonding-curve` at `91e696ee`, pinned in `phase-a/launchpad/research/SOURCE-MANIFEST.json` |
| `phase-a/launchpad/qualification/source-excerpts/` (31 DBC line ranges, 1 `libs/damm-v2` line range, the licence) | 33 | same text (`license.md/1-54.txt:1-2`) | same commit (`qualification/SOURCE-EVIDENCE.json`) |

The licence permits noncommercial purposes and personal research "without any anticipated commercial application" (`damm-v2/license.md/1-54.txt:24-28`; the DBC text has the same clauses). Its safe harbour for noncommercial organisations excludes "any organization which is affiliated with a blockchain project or protocol" (:31). Copies and derivative works stay under the licence (:19). It allows no sublicensing (:37).

**Question.** May Bark, a commercial blockchain project, keep these excerpts in a private company repository at all? Does internal research count as a permitted purpose? Does keeping them in a repository that later becomes public breach the licence?

**Bark proposes.** Keep the DBC copy held for your review, as already decided (6 Dec #6). List the files in the "retained, not shipped" register (O7), never ship them, and remove them before any public step if you say so (B9). Whether the 33 qualification line ranges fall under the same hold is an open owner point (Part B, C2).

#### Q3. Meteora DAMM v2 program excerpts

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| `phase-a/launchpad/holder-comparison/source-excerpts/damm-v2/` (licence, CHANGELOG, 15 Rust excerpts) | 17 | Meteora "Noncommercial Licence", DAMM v2 variant (`license.md/1-54.txt:1-2,8`) | `MeteoraAg/damm-v2` at `5398b5c7` (`holder-comparison/SOURCE-EVIDENCE.json:8`) |

The terms are the same as in Q2. The owner's 6 Dec hold names only "the Meteora DBC copy".

**Question.** The same questions as Q2. Should these be held like the DBC copy, removed, or cleared?

**Bark proposes.** Treat them like the DBC copy until you answer. This extends the 6 Dec #6 hold, so it is an owner point (Part B, C2).

#### Q4. Invoking deployed Meteora programs, and the Meteora IDL files

| Item | Licence |
| --- | --- |
| Calling Meteora's already-deployed DBC and DAMM v2 programs on devnet (no code copied) | Meteora non-commercial (program repositories) |
| recon `packages/bags/idl/` (4 layout-only IDL JSON files from `@meteora-ag/cp-amm-sdk@1.5.1` and `@meteora-ag/dynamic-bonding-curve-sdk@2.0.1`) | MIT, "Copyright (c) 2026 Meteora" (recon `packages/bags/idl/LICENSE:1-3`; `NOTICE` lists each file as MIT) |

**Question.** (a) Is calling the deployed programs on devnet, with no code copied, allowed under the non-commercial licence? (b) Does the SDK packages' MIT licence cover the IDL layout files taken from them, although the program repositories are non-commercial?

**Bark proposes.** (a) The devnet rehearsal calls Meteora's deployed programs only after you confirm, with Raydium LaunchLab as the fallback (8 Dec R1–R5, B9). (b) Keep the IDL files with their MIT notices unless you say otherwise.

#### Q5. Squads v4 (AGPL-3.0)

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| `phase-a/launchpad/holder-comparison/source-excerpts/squads/` (licence, 2 README excerpts, 4 Rust excerpts) | 7 | AGPL-3.0 (`LICENSE/1-661.txt:1-2`) | `Squads-Protocol/v4` at `af94153f` (`holder-comparison/SOURCE-EVIDENCE.json:22`) |

Whether any Bark code was derived from these excerpts has **not** been checked (**unverified**).

**Question.** Does keeping these excerpts create any AGPL obligation for Bark's own code or for a Bark network service? What separation do you require (for example, no derived code and no linking)? Is keeping them, with the licence text, acceptable in a repository whose root says MIT?

**Bark proposes.** Keep them unchanged with the licence text, as research data only, listed in the "retained, not shipped" register (O7). Never link, build or ship them. Follow your answer on separation.

#### Q6. Raydium SDK V2 and demo (GPL-3.0)

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| `phase-a/launchpad/research/sources/raydium-io__raydium-sdk-V2/` | 11 | GPL-3.0 text retained (`LICENSE.txt:1-2`); `package.json.txt:5` declares `"GPL-3.0"` | `raydium-io/raydium-sdk-V2` at `e2e8bcd8`, pinned in `SOURCE-MANIFEST.json` |
| `phase-a/launchpad/research/sources/raydium-io__raydium-sdk-V2-demo/` | 8 | GPL-3.0 declared in `package.json.txt:5`; **no licence text retained** | `raydium-io/raydium-sdk-V2-demo` at `003d9045`, pinned in `SOURCE-MANIFEST.json` |

Bark's own decoders were written by the team. Whether any were written with these excerpts in view, and how closely, is **unverified**.

**Question.** Does writing decoders while these excerpts were available create a GPL derivative-work risk? The owner's rule is "Raydium is cleared per program and version. Record licence and artefact hash before copying" (6 Dec #6). What must a per-program, per-version clearance record contain beyond the licence and the hash, which are already pinned?

**Bark proposes.** A clearance record per program and version with: program, version, upstream commit, file SHA-256, licence, how the material is used (research only, or copied), your decision, the date and the approver (6 Dec #6, O7). Until a record exists, nothing from these packages is copied into Bark code.

#### Q7. Raydium cp-swap (Apache-2.0) and the Raydium docs IDL files (MIT)

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| `phase-a/launchpad/research/sources/raydium-io__raydium-cp-swap/` | 12 | Apache-2.0 text retained (`LICENSE.txt:1-2`) | `raydium-io/raydium-cp-swap` at `f4b9b263` (`SOURCE-MANIFEST.json:7`) |
| recon `packages/venues/idl/` (2 IDL JSON files) and recon `packages/frontier-solana/LICENSE.raydium-docs-v1` | 2 + licence | MIT, "Copyright (c) 2023 Mintlify" | `raydium-io/raydium-docs-v1` at `2d040c47` (recon `packages/venues/idl/NOTICE`) |

**Question.** Is keeping the licence texts plus source, version and hash notices enough attribution for keeping these files and for a later public release?

**Bark proposes.** Keep the licence texts where they are and add a line for each in the root `NOTICE` ([NOTICE-DRAFT.md](NOTICE-DRAFT.md)). The 6 Dec #6 per-program clearance record (Q6) also covers cp-swap.

#### Q8. pump.fun program code from a third-party mirror

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| `docs/bark/workstreams/2026-10-26-ps10/reuse/pump-507ac062/source/` (licence, README, SECURITY, 4 Rust excerpts) | 7 in `source/`, 9 in the folder | MIT, "Copyright (c) 2026 Shaw" (`LICENSE.txt:1-3`) | `lalalune/pumpfun-source` at `507ac062` (`FETCH-RECEIPT.json:2-3`), a mirror, **not** an official pump.fun repository |

Whether the mirror's author had the right to licence pump.fun program code is **unverified**.

**Question.** May Bark rely on the mirror's MIT licence, or does keeping or using these excerpts need pump.fun's own permission?

**Bark proposes.** Treat the licence as "unknown, mirror declaration not verified" in the register until you answer (O7: unknown fails). Use the excerpts only as research data, and never copy them into Bark code.

#### Q9. Retained docs and files with no licence text

| Files | Count | Licence evidence | Upstream |
| --- | ---: | --- | --- |
| `phase-a/launchpad/research/public-docs/` (Raydium, Meteora and Solana docs-site captures) | 18 | Request receipts only; site terms **unverified** | public docs sites |
| `phase-a/launchpad/research/sources/pump-fun__pump-public-docs/` | 3 | none retained; **unverified** | `pump-fun/pump-public-docs` at `639b87fb` |
| `phase-a/launchpad/research/sources/raydium-io__raydium-idl/` (includes a 147 KB launchpad IDL) | 3 | none retained; **unverified** | `raydium-io/raydium-idl` at `e7e0c96f` |
| Raydium SDK V2 demo (Q6) | 8 | GPL-3.0 declared, text not retained | see Q6 |
| `docs/bark/engineering/2026-10-26-ae-pilot/received-5fe03b2/autonomous-engineering-2026-10-26/sources/codex-release-0.164.0/` (OpenAI Codex TypeScript SDK: `package.json` and 3 source files) | 4 | Apache-2.0 declared in `sdk/typescript/package.json:17`; **no licence text in that folder** | `openai/codex` (release 0.164.0, per the folder name and `sources/PACKAGE-VERSIONS.json`); see Q10 |
| same `sources/` folder: `codex-sdk.md`, `models.md`, `speed.md` (OpenAI Codex docs-page captures) | 3 | none retained; site terms **unverified** | OpenAI docs site (`learn.chatgpt.com`, per each file's line 3) |

**Question.** May Bark keep these as quoted research evidence with source URL, date and hash? Where the licence is unknown, what attribution, licence lookup or removal do you require?

**Bark proposes.** Look up each upstream licence and record it, or record "unknown" where it cannot be found (6 Dec #11: factual reference with attribution and exact licence verification). Keep unknown items listed in the register (O7) and follow your answer before any public step (B9).

#### Q10. Chart and SDK components (Apache-2.0, MIT)

| Files | Licence |
| --- | --- |
| `phase-a/launchpad/overnight/chart-study/notices/LICENSE.txt` and `NOTICE.txt`; `phase-a/evaluation/a02/LIGHTWEIGHT-CHARTS-LICENSE.txt` and `-NOTICE.txt` | Apache-2.0 + TradingView NOTICE, for Lightweight Charts 5.2.1 (`notices/PACKAGE.json:5`) |
| `phase-a/launchpad/overnight/chart-study/notices/EMBEDDED-PACKAGE.json:13` | fancy-canvas 2.1.0 declared MIT; **no MIT text retained** |
| `engineering/ae-pilot/LICENSE.codex-sdk`; `docs/bark/engineering/2026-10-26-ae-pilot/received-5fe03b2/autonomous-engineering-2026-10-26/sources/openai__codex/LICENSE` | Apache-2.0, for the OpenAI Codex SDK and an archived copy of its sources (`openai__codex/`, 9 files) |
| `docs/bark/engineering/2026-10-26-ae-pilot/received-5fe03b2/autonomous-engineering-2026-10-26/sources/codex-release-0.164.0/sdk/typescript/` | a second archived copy of the Codex SDK sources (4 files); Apache-2.0 declared in `package.json:17`, **no licence text in that folder** (see Q9) |
| `docs/bark/workstreams/2026-10-26-ps10/reuse/dockview-c26490bf/source/` | dockview-core MIT ("Copyright (c) 2021 mathuo"); the monorepo explainer says "not all of them share the same licence" (`LICENCE.md.txt:1-4`) |
| `phase-a/evaluation/a02/quarantine/` (OpenTerminal, blixtrade) | MIT texts retained for both |

Whether any served page actually embeds Lightweight Charts or fancy-canvas code is **unverified**.

**Question.** Are the retained notices enough for redistribution, including if chart code is embedded in a served page? Must the fancy-canvas MIT text be added? Does the Apache-2.0 text retained in `openai__codex/` also cover the second archived copy in `codex-release-0.164.0/`, or must a copy be added there?

**Bark proposes.** Keep all retained texts, list each item in the root `NOTICE`, and add the fancy-canvas MIT text, or an Apache-2.0 text next to `codex-release-0.164.0/`, in a later change if you require it. The chart UI work is paused (7 Dec 17:26 #4), so no page is being served from it now.

#### Q11. Python dependencies installed by CI

| Package | Licence (public PyPI data, 8 Dec 2026) |
| --- | --- |
| `cryptography 50.0.2` | `Apache-2.0 OR BSD-3-Clause` (either one) |
| `cffi 2.0.0` | MIT |
| `pycparser 3.0` | BSD-3-Clause |

All three are hash-pinned in `requirements-bark-control-app.txt` and installed only in CI. They are not stored in the repository.

**Question.** Is there any obligation beyond attribution for this internal use? For `cryptography`, should Bark record which of the two licences it relies on?

**Bark proposes.** Record the licence choice you recommend in the register. No change to the dependencies.

#### Q12. Sign-off and sequencing

**Question.** Who on the legal team signs off, and in what form? The owner decided that your answers gate any public step (private alpha onward) and the Meteora devnet calls, but not the merge of the two private repositories (B9). Is that the right point, or do you want an earlier one? The root `LICENSE`, `README.md` and `package.json` stay byte-for-byte unchanged (I6), so any scope statement must be an **added** file. Please confirm that a separate `NOTICE` is an acceptable form.

**Bark proposes.** One written answer per question above, from a named lawyer. Bark records each answer in the register with its date, and Charlie's merge of that change records the owner's acceptance (O7: only Charlie's merge changes the register).

---

## Part B: for Charlie only

### B1. What each part of this brief rests on

| Statement | Basis |
| --- | --- |
| Root files taken unchanged; ask legal now | 8 Dec I6 (`DECISIONS.md:244`) |
| Root-level merge | 8 Dec I1–I3 (`DECISIONS.md:242`) |
| Legal answers gate public steps and the Meteora devnet calls, not the private merge; Charlie sends the questions | 8 Dec evening B9 (`DECISIONS.md:304`) |
| Meteora DBC copy held for legal; Raydium cleared per program and version; licence and hash before copying | 6 Dec #6 (`DECISIONS.md:40`) |
| Use the existing legal team | 6 Dec #10 (`DECISIONS.md:44`) |
| Licence verification and attribution for docs | 6 Dec #11 (`DECISIONS.md:45`) |
| Devnet rehearsal waits for the Meteora invocation answer; Raydium LaunchLab fallback | 8 Dec R1–R5 (`DECISIONS.md:267`) |
| "Retained, not shipped" register; unknown fails; only Charlie's merge changes it | 9 Dec O7 (`DECISIONS.md:325`) |
| Chart UI paused | 7 Dec 17:26 #4 |
| Root `NOTICE` that limits the MIT to Bark's own work | **new: needs Charlie** (C1) |
| DAMM v2 excerpts and the DBC qualification line ranges held like the DBC copy | **new: needs Charlie** (C2) |

### B2. Questions for Charlie

**C1. How to scope the root MIT licence (needed before sending, because Q1 and Q12 propose it).**
- (a) Keep `LICENSE` unchanged and add a separate root `NOTICE` that limits the MIT to Bark's own work and lists the retained third-party material ([NOTICE-DRAFT.md](NOTICE-DRAFT.md)). Fits I6. Legal approves the wording.
- (b) Put recon's root files under `recon/` (import layout (a)), so the MIT applies only there. No `NOTICE` needed for scope, but the import plan advises against this layout because of the history-gate redesign it needs (`IMPORT-PLAN.md:165`).
- (c) Change the root `LICENSE` text itself to carry the scope. Contradicts I6 ("unchanged").
- **Recommendation: (a).** It keeps I6 as decided, and (b) stays available if legal rejects a root MIT.

**C2. DAMM v2 excerpts and DBC qualification line ranges before legal answers.**
- (a) Treat all Meteora non-commercial material like the held DBC copy: keep it in the private repository, list it in the register, ship none of it, and remove it before any public step unless legal clears it.
- (b) Remove the DAMM v2 excerpts and the 33 qualification line ranges now, before legal answers. This changes byte-pinned evidence that runtime and evidence checks may pin (**unverified** which ones), so it would need its own reviewed item.
- (c) Keep them without a hold until legal answers.
- **Recommendation: (a).** It applies the 6 Dec #6 hold to the same licence terms, changes no files now, and B9 already keeps everything private until legal answers.

### B3. Unverified items (explicit)

- Upstream licences not retained in the repository: raydium-idl, pump-fun public docs, docs-site terms (including the 3 OpenAI docs-page captures), the Apache-2.0 text for `codex-release-0.164.0/`, and whether the pump.fun mirror had the right to licence the code.
- Whether any Bark code was derived from the Squads, Raydium SDK or pump.fun excerpts.
- Whether any served page embeds Lightweight Charts or fancy-canvas code.
- The recon commit read here (`97d64975`) is the local remote-tracking ref, not freshly fetched. The root files and licence notices quoted here match the inventory's reading at `765cf3f4`.

Same-model review only; not an audit; nothing here is cleared for real funds.
