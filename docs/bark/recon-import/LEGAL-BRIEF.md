# Legal brief: an all-rights-reserved repository root, next to retained third-party research excerpts

| | |
| --- | --- |
| Date | 9 Dec 2026 (Europe/Stockholm) |
| Status | **Draft brief for Charlie to forward to the existing legal team.** It asks questions and states what Bark proposes. It draws no legal conclusions of its own. |
| Queue item | `legal-01-mit-root-brief` |
| BLOOM read | `main` at `2ec567a45e0d52dd804cae93a3126fb35618520d` |
| bark-recon read | `origin/frontier/round3b-2026-12` at `97d64975` (local remote-tracking ref, read with `git show`; nothing fetched or changed) |
| Evidence pack | `res-import-licence-inventory` (queue report, 8 Dec 2026; BLOOM `d94fce84`, recon `765cf3f4`). Every BLOOM licence file it lists was re-checked at `2ec567a4` for this brief: all 18 are still present with the same first lines. |
| Q8 and Q9 revised | 9 Dec 2026, queue item `legal-01b-q8-q9-evidence`. Evidence: `res-licence-evidence-gaps` (queue report, 9 Dec 2026, web reads 01:10–01:45 UTC; `/home/bark/code/bark-queue/reports/2026-12-09/res-licence-evidence-gaps.md` on netcup, §1 rows A–H, §2 findings 1–7, §4) and its reviewed re-check [LICENCE-EVIDENCE.md](LICENCE-EVIDENCE.md) (9 Dec 2026, 12:41–12:44 UTC). Key upstream facts read again on 9 Dec 2026 at 14:52 UTC (public `curl`, no keys). The A1 licence table and B3 were updated to match. The other ten questions are unchanged. |
| Owner basis | 6 Dec #6 (programme-specific licence clearance), #10 (use the existing legal team, now), #11 (factual reference with attribution and exact licence verification); 8 Dec I1–I3 (root-level import), I6 (take recon's root files unchanged; ask legal now), R1–R5 (devnet rehearsal); 8 Dec evening B9 (what the legal answers gate; Charlie sends the twelve questions); 9 Dec O7 (licence gate and "retained, not shipped" register). Lines: `docs/bark/context/DECISIONS.md:40,44,45,242,244,267,304,325`. 10 Dec Q3 A (a token-facts reader may be published as open source later; `DECISIONS.md:492`). 10 Dec t189-6 and Q26 A (next row). |
| Root licence revised | 10 Dec 2026, queue item `legal-03-pack-licence-openfour-regions`. Owner decision **t189-6** (Charlie, 9 Dec 2026 21:29, relayed by T3 on 10 Dec): the root `LICENSE` becomes "Copyright (c) 2026 Bark. All rights reserved.", superseding 8 Dec I6 for that file. Owner decision **Q26 A** (10 Dec 2026, about 13:10): every own package manifest and its lockfile entry get `"license": "UNLICENSED"` and `"private": true`, recon's README licence line and `docs/licences.md` follow, and the licence check accepts `UNLICENSED` only for the repository's own manifests. Both are in the live copy `/home/bark/bark-context/DECISIONS.md` (the "R12 (cont.)" table and the section "Owner decisions 10 Dec 2026 about 13:00-13:10"), read on 10 Dec 2026; the repository copy does not have them yet. Changed for them: the title, A1, A2, Q1 (rewritten), one sentence in Q5, Q12, and Part B (B1, C1, B3). Q2–Q4 and Q6–Q11 are unchanged. bark-recon read for this revision: trunk `ad70f52e` and the branch of pull request #78 at `46b2c3d1` (local remote-tracking refs, read with `git show`; nothing fetched or changed). The 9 Dec text is in git history (BLOOM `cacf144d`). |
| Archives and cffi added | 12 Dec 2026, queue item `legal-04-archive-and-copyleft-list`. Source: the retained-not-shipped register `docs/licences-retained.json` on BLOOM `main` at `93ef3b74` (the bark-recon import, `99f9e652`, is already on `main`; the register is unchanged since `17663e3c`), and the queue report `import-06-licence-rows-draft` (11 Dec 2026; `/home/bark/code/bark-queue/reports/2026-12-11/import-06-licence-rows-draft.md` on netcup, findings F4, F6 and F11). The archives were **not** opened or listed for this revision; their contents are given exactly as the register reasons state them. Changed: one row in the A1 table, a paragraph and sub-question (g) in Q9, one sentence in Q11, and Part B (B1, B3, new B4). Also reworded, without changing their facts: the upstream citations in the Q2 table (Meteora DBC) and the Q3 table (DAMM v2) and the folder and upstream names in the two Q6 rows and Q9 row 2 now write the repository owner and name apart, or split the SDK V2 folder name. The forbidden-source gate skips a retained BLOOM file only while its bytes match the pinned copy (rule CG-P1, `scripts/forbidden-source-check.mjs`), so editing this brief made it flag those 5 older lines; the folders are unchanged and the register lines are cited instead. The question count (twelve) and numbering are unchanged. |
| Review kind | Same-model (Claude) review only. Not an audit, not legal advice. Nothing here is cleared for real funds. |

Part A is written for the legal team and can be forwarded as is. Part B is for Charlie only.

---

## Part A: for the legal team

### A1. Context (one page)

**What Bark is.** Bark is a product in development: a place to launch and trade Solana tokens, starting with a launchpad, then a wider token marketplace. Users keep control of their own funds. It is built by a small team with AI coding agents. Today it runs only on Solana test networks (devnet and localnet). No product is live, no real funds are used, and mainnet use needs an outside security audit first.

**Two private repositories become one.**
- `bark-recon` holds Bark's own code: decoders, curve maths, venue adapters and the on-chain programs Bark wrote itself. On 10 Dec 2026 the owner decided that its root `LICENSE` reads exactly "Copyright (c) 2026 Bark. All rights reserved." (t189-6). bark-recon pull request #78 (`lic-01`) makes that change; its branch at `46b2c3d1` holds exactly that line. Under a second owner decision of the same day (Q26 A), every package manifest Bark owns (72 at recon trunk `ad70f52e`), with its lockfile entry, will say `"license": "UNLICENSED"` and `"private": true`, and recon's `README.md` licence line and `docs/licences.md` will say the same (`lic-02`). Both changes land in bark-recon before the merge. Neither had merged at trunk `ad70f52e` (10 Dec 2026, 13:32). Until they do, recon is labelled **MIT**: its root `LICENSE` is the MIT licence text ("MIT License", "Copyright (c) 2026 Bark", "Permission is hereby granted, free of charge, to any person obtaining a copy …"), all 72 manifests say `"license": "MIT"`, `README.md` line 295 says "MIT licensed.", and `docs/licences.md` lists Bark's own packages as MIT. An MIT `LICENSE` has been in recon since its first commit (8 Nov 2026).
- `BLOOM` is the main Bark repository. It holds plans, specs, a chart prototype and research records. It has **no root licence, NOTICE, README or package.json** today (re-checked at `cacf144d` on 10 Dec 2026).
- The owner decided to merge recon into BLOOM at the root and to take recon's root `README.md`, `package.json` and `LICENSE` (8 Dec I1–I3). I6 took them unchanged; t189-6 replaces that for the `LICENSE`, and Q26 A changes the licence fields and the README licence line. After the merge, the all-rights-reserved `LICENSE` is the only licence file at the root of the combined repository.
- The merge keeps recon's full history (8 Dec I2: the import pull request is merged with "Create a merge commit" only; `DECISIONS.md:242`). So every recon commit made before `lic-01` and `lic-02` stays in the combined repository's history. At trunk `ad70f52e` that is 1,019 commits; every one has an MIT `LICENSE`, and every manifest in them says `"license": "MIT"`. Q1 asks about this history.

**What BLOOM retains, and why.** While designing Bark, the team read other projects' public code and docs to understand how existing Solana launchpads and pools work. BLOOM keeps pinned copies (whole files or line ranges) of what was read, as research evidence: each has its upstream repository, commit and a SHA-256 hash. The research checker treats them as data only: "Never imports or executes vendor code" (`phase-a/launchpad/research/verify_evidence.py:2`). The licences involved:

| Licence | Retained material (detail in A3) |
| --- | --- |
| Meteora non-commercial licences (two variants) | Meteora Dynamic Bonding Curve (DBC) and DAMM v2 program-code excerpts |
| GPL-3.0 | Raydium SDK V2 and its demo package |
| AGPL-3.0 | Squads v4 program excerpts |
| Apache-2.0 | Raydium cp-swap program excerpts; TradingView Lightweight Charts; OpenAI Codex SDK |
| MIT | Meteora cp-amm SDK, dockview core, two quarantined trading-app evaluations, a third-party reconstruction of pump.fun program code (MIT from the person who rebuilt it; upstream now gone, Q8), fancy-canvas (declared only) |
| MIT or CC-BY-4.0 (the upstream states both) | 14 Raydium docs source files (Q9) |
| GPL-3.0, text not kept beside the files | 2 Solana docs source files (Q9) |
| Meteora Terms of Service (no licence; restricts reproduction) | 1 Meteora docs source file (Q9) |
| No licence found or retained (unknown) | Raydium IDL files, pump.fun public docs, 1 Raydium upgrade notice, 3 OpenAI docs-page captures, the full licence texts of the Raydium SDK demo (none exists upstream either) and of the archived Codex 0.164.0 SDK sources |
| Mixed, inside two zip archives: MIT, Apache-2.0, BSD-3-Clause, GPL-3.0, AGPL-3.0, Ms-PL (Microsoft Public License), and repositories with no licence file | `docs/bark/artifacts/2026-10-25/complete-plan.zip` and `decision-history-supplement.zip`: Bark's own October 2026 plan and decision-history packs, which also hold excerpts of third-party repositories with their licence texts. Retained research records, not shipped (Q9, "Two retained archives") |

bark-recon itself retains no third-party program code. It keeps six layout-only IDL JSON files from Meteora's npm SDK packages and from Raydium's docs repository, each with an MIT notice (`packages/bags/idl/LICENSE`, `packages/bags/idl/NOTICE`, `packages/venues/idl/LICENSE.raydium-docs-v1`, `packages/venues/idl/NOTICE`, `packages/frontier-solana/LICENSE.raydium-docs-v1`).

**Nothing is public.** Both repositories are private (`gh repo view --json visibility` returned `PRIVATE` for both on 9 Dec 2026). Nothing has been published or distributed. The owner decided that your answers gate any step that makes the repository or the product public (private alpha onward), and the devnet use of Meteora's deployed programs. They do not gate the merge of the two private repositories (8 Dec evening B9).

**What we are not asking.** We are not asking you to approve Bark's own code, the product, any fee or money logic, or any mainnet use. One part of Bark's own code, a reader of token facts, may later be published as open source. That happens only after your answers and a clean licence check (10 Dec Q3 A; B9, O7). It is not part of these questions.

### A2. What Bark proposes overall

1. Use the root `LICENSE` the owner decided: one line, "Copyright (c) 2026 Bark. All rights reserved." (10 Dec t189-6, which replaces I6 for this file). Mark every package manifest Bark owns `"license": "UNLICENSED"` and `"private": true` (10 Dec Q26 A).
2. Add a separate root `NOTICE` that says the all-rights-reserved `LICENSE` covers only Bark's own work and that each retained third-party file keeps its own licence. Draft wording: [NOTICE-DRAFT.md](NOTICE-DRAFT.md). It is a draft for your approval and is not in the repository yet.
3. List every retained third-party item by path and licence in a "retained, not shipped" register. A licence check then fails on anything unlisted or unknown (9 Dec O7).
4. Follow your answers on what may stay, what must be removed, and what must be added before any public step (8 Dec evening B9).

### A3. The twelve questions

Paths are in the BLOOM repository unless marked "recon". "Pinned" means the upstream commit and SHA-256 are recorded in the named manifest.

#### Q1. An all-rights-reserved root, with UNLICENSED private manifests

Rewritten on 10 Dec 2026 for owner decisions t189-6 and Q26 A (see the header).

| Files | Licence |
| --- | --- |
| recon `LICENSE` (becomes the root `LICENSE`) | "Copyright (c) 2026 Bark. All rights reserved." and nothing else (t189-6; bark-recon pull request #78, `lic-01`) |
| recon root `package.json` and every other package manifest Bark owns (72 at recon trunk `ad70f52e`), with their `package-lock.json` entries | `"license": "UNLICENSED"` and `"private": true` (Q26 A; `lic-02`, before the import) |
| recon `README.md` licence line (line 295 at trunk `ad70f52e`) and recon `docs/licences.md` | follow the root `LICENSE` (Q26 A; `lic-02`, wording not written yet) |
| Every recon commit made before `lic-01` and `lic-02` (1,019 at trunk `ad70f52e`), kept in the combined repository's history by the merge (8 Dec I2) | MIT: an MIT `LICENSE` and `"license": "MIT"` in every manifest, in every one of those commits (A1) |
| All retained material in Q2–Q11 | various (see the table in A1) |

**Question.** After the merge, the only licence file at the root is the one-line `LICENSE` above, and every package manifest Bark owns says `"license": "UNLICENSED"` with `"private": true`. The same repository keeps the third-party research excerpts and files in Q2–Q11, each under its own licence (the table in A1). Is that acceptable if a root `NOTICE` says that the all-rights-reserved statement covers only Bark's own work and that each retained third-party file keeps its own licence? What exact wording do you approve? Is anything needed in the manifests beyond `UNLICENSED` and `"private": true`? Recon's earlier commits, which the merge keeps, still carry the MIT `LICENSE` and MIT manifests (the table above; A1). Does that kept history need any step before a public step (B9), and if so, which? Both repositories are private, and nothing has been published or distributed (A1).

**Bark proposes.** Use the decided `LICENSE` line and manifest fields (t189-6, Q26 A) and add the scoped `NOTICE` in [NOTICE-DRAFT.md](NOTICE-DRAFT.md). Bark's licence check will accept `UNLICENSED` only in the repository's own manifests, and every outside package will still need a licence from the allowed list (Q26 A; `lic-02`). Keep recon's history as decided (8 Dec I2) and, before any public step, take whatever step you require for its MIT-labelled commits. If you do not accept an all-rights-reserved root next to this material, an alternative layout keeps recon's files under a `recon/` sub-folder, so that its `LICENSE` applies only there (`docs/bark/recon-import/IMPORT-PLAN.md:165,420`; those lines predate t189-6 and still describe the earlier root licence); the owner would decide that.

#### Q2. Meteora DBC program excerpts

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| `phase-a/launchpad/research/sources/MeteoraAg__dynamic-bonding-curve/` (README, licence, 3 Rust files) | 5 | Meteora "Non-commercial Licence" (`license.md.txt:1-2`) | `MeteoraAg`'s `dynamic-bonding-curve` repository at `91e696ee`, pinned in `phase-a/launchpad/research/SOURCE-MANIFEST.json` |
| `phase-a/launchpad/qualification/source-excerpts/` (31 DBC line ranges, 1 `libs/damm-v2` line range, the licence) | 33 | same text (`license.md/1-54.txt:1-2`) | same commit (`qualification/SOURCE-EVIDENCE.json`) |

The licence permits noncommercial purposes and personal research "without any anticipated commercial application" (`damm-v2/license.md/1-54.txt:24-28`; the DBC text has the same clauses). Its safe harbour for noncommercial organisations excludes "any organization which is affiliated with a blockchain project or protocol" (:31). Copies and derivative works stay under the licence (:19). It allows no sublicensing (:37).

**Question.** May Bark, a commercial blockchain project, keep these excerpts in a private company repository at all? Does internal research count as a permitted purpose? Does keeping them in a repository that later becomes public breach the licence?

**Bark proposes.** Keep the DBC copy held for your review, as already decided (6 Dec #6). List the files in the "retained, not shipped" register (O7), never ship them, and remove them before any public step if you say so (B9). Whether the 33 qualification line ranges fall under the same hold is an open owner point (Part B, C2).

#### Q3. Meteora DAMM v2 program excerpts

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| `phase-a/launchpad/holder-comparison/source-excerpts/damm-v2/` (licence, CHANGELOG, 15 Rust excerpts) | 17 | Meteora "Noncommercial Licence", DAMM v2 variant (`license.md/1-54.txt:1-2,8`) | `MeteoraAg`'s `damm-v2` repository at `5398b5c7` (`holder-comparison/SOURCE-EVIDENCE.json:8`) |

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

**Question.** Does keeping these excerpts create any AGPL obligation for Bark's own code or for a Bark network service? What separation do you require (for example, no derived code and no linking)? Is keeping them, with the licence text, acceptable in a repository whose root `LICENSE` reserves all rights (Q1)?

**Bark proposes.** Keep them unchanged with the licence text, as research data only, listed in the "retained, not shipped" register (O7). Never link, build or ship them. Follow your answer on separation.

#### Q6. Raydium SDK V2 and demo (GPL-3.0)

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| SDK V2 folder in `phase-a/launchpad/research/sources/` (`raydium-io__raydium-sdk-` then `V2/`; register `docs/licences-retained.json:239,245`) | 11 | GPL-3.0 text retained (`LICENSE.txt:1-2`); `package.json.txt:5` declares `"GPL-3.0"` | `raydium-io`'s SDK V2 repository (`raydium-sdk-` then `V2`) at `e2e8bcd8`, pinned in `SOURCE-MANIFEST.json` |
| SDK V2 demo folder in `phase-a/launchpad/research/sources/` (`raydium-io__raydium-sdk-` then `V2-demo/`; register `docs/licences-retained.json:233`) | 8 | GPL-3.0 declared in `package.json.txt:5`; **no licence text retained** | `raydium-io`'s SDK V2 demo repository (`raydium-sdk-` then `V2-demo`) at `003d9045`, pinned in `SOURCE-MANIFEST.json` |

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

#### Q8. pump.fun program code: a third-party reconstruction whose upstream is gone

| Files | Count | Licence | Upstream |
| --- | ---: | --- | --- |
| `docs/bark/workstreams/2026-10-26-ps10/reuse/pump-507ac062/source/` (licence, README, SECURITY, 4 Rust excerpts) | 7 in `source/`, 9 in the folder | MIT, "Copyright (c) 2026 Shaw" (`LICENSE.txt:1-3`). The grant is from the person who rebuilt the code, not from pump.fun. | `lalalune/pumpfun-source` at `507ac062` (`FETCH-RECEIPT.json:2-3`). **Not** an official pump.fun repository. **Unavailable**: HTTP 404 on 9 Dec 2026. |

What the evidence shows. Sources: `res-licence-evidence-gaps` §1 row D and finding 1, and its re-check in [LICENCE-EVIDENCE.md](LICENCE-EVIDENCE.md) §1 row D, §3 and §5. All read 9 Dec 2026. The key facts were read again at 14:52 UTC for this revision.

- **A reconstruction, not pump.fun's source.** The kept README says "Reconstructed Rust source for the Pump.fun Solana programs, plus the captured on-chain binaries" (`source/README.md.txt:3-4`) and "None of the four core programs is byte-identical to its deployed binary yet." (:6). An earlier draft of this question called the repository a "mirror". That label was wrong.
- **No official source found.** The `pump-fun` GitHub organisation has five public repositories: `pump-public-docs`, `transfer-hook-authority`, `react-native-pager-view`, `pump-segments-sdk` and `pump-fun-skills` (`api.github.com/orgs/pump-fun/repos`). By name, none holds program source. Only `pump-public-docs` was opened (Q9), so this is **unverified** beyond the names.
- **The upstream is gone.** The GitHub API, the repository page and the raw `LICENSE` at the pinned commit all return HTTP 404. Why is **unknown**. Nobody contacted the author.
- **What still shows the licence.** (1) Bark's kept copy. All 7 files match the sha256 and git blob hashes recorded when they were fetched (`EVIDENCE.json`; recomputed 9 Dec 2026). (2) A Wayback Machine snapshot of the repository page, dated 1 Nov 2026. It shows "MIT License" and the description "Reverse engineering the pump.fun smart contracts" (`http://web.archive.org/web/20261101041035/https://github.com/lalalune/pumpfun-source`, HTTP 200 on 9 Dec 2026). The snapshot is a web page, not a copy of the code.
- Whether any Bark code was written from these excerpts is **unverified**.

**Question.** (a) The MIT grant comes from the person who rebuilt the code from pump.fun's deployed programs, not from pump.fun. Does it give Bark any rights in this code, or does keeping or using it need pump.fun's own permission? (b) May Bark keep the 7 files as research evidence in a private repository, and later in a public one? (c) Now that the upstream is gone, is the hash-checked copy plus the archive snapshot enough record of the licence?

**Bark proposes.** Keep the files byte for byte, as research data only, and never copy them into Bark code. Record them in the "retained, not shipped" register as "reconstruction; MIT from the reconstructor; upstream unavailable". The licence check treats that as unknown, so it fails until you answer (O7: unknown fails). Keep the archive URL with the record. Whether the files are removed from BLOOM before the import is an open owner point (`res-licence-evidence-gaps` §4 Q1). Nothing changes until Charlie decides. No contact with pump.fun or the author is planned unless you ask for it.

#### Q9. Retained docs and repository files: licence status per group

**A correction first.** The 18 files in `phase-a/launchpad/research/public-docs/` are **not** captures of websites, as an earlier draft said. Each one is a source file fetched from a public GitHub repository at a pinned commit (`PUBLIC-HTTP-RECEIPTS.json:119-410`, the `requested_url` and `final_url` fields). The direct requests to the websites were blocked and kept no bytes (:5-94). So Bark looked up each repository's licence. Whether any website terms also apply is part of the question.

Sources for rows 1–7: `res-licence-evidence-gaps` §1 (row letter in brackets) and findings 2–7, and its re-check in [LICENCE-EVIDENCE.md](LICENCE-EVIDENCE.md) §1 and §3 (same letters). All read 9 Dec 2026. The licence files, the Raydium licence page and the Meteora terms were read again at 14:52 UTC for this revision. All 32 files in rows 1–7 match their upstream file at the pinned commit byte for byte (sha256, re-fetched 9 Dec 2026; [LICENCE-EVIDENCE.md](LICENCE-EVIDENCE.md) §2 rows 1–32). Apart from the demo's `package.json` (row 2), none of them contains a licence, copyright or Creative Commons statement (case-insensitive text search of the kept files, 9 Dec 2026).

Status words: **unknown** means no licence grant was found upstream; it never means "safe". **Declared** means a licence is named only in a package file, with no licence file upstream. **Conflicting** means two upstream statements disagree. **Restricted** means upstream terms limit reuse.

| # | Files | Count | Upstream (pin) | Licence evidence (9 Dec 2026) | Status |
| --- | --- | ---: | --- | --- | --- |
| 1 (A) | `phase-a/launchpad/research/sources/raydium-io__raydium-idl/` (includes a 147 KB launchpad IDL) | 3 | `raydium-io/raydium-idl` at `e7e0c96f` (also today's head) | No licence file at the pin or at the head. The GitHub licence field is empty (`null`). The README is one line: `# raydium-idl`. One file, the cp-swap IDL, is also published byte for byte in `raydium-io/raydium-docs-v1` at `2d040c47` (the row 4 repository). Whether a docs-v1 licence covers it is **unverified**. The launchpad IDL matches neither published docs-v1 version, so where it came from is **unverified** (LICENCE-EVIDENCE rows A′–A‴). | **Unknown** |
| 2 (B) | SDK V2 demo folder in `phase-a/launchpad/research/sources/` (see Q6; register `docs/licences-retained.json:233`) | 8 | `raydium-io`'s SDK V2 demo repository at `003d9045` | `package.json:5` says `"license": "GPL-3.0"`, at the pin and on `master`. No `LICENSE` file at either. Licence field `null`. Raydium's licence page lists the demo as "See repo `LICENSE`" (`docs.raydium.io/resources/license`, source `resources/license.mdx:31`), but that file does not exist. The full GPL-3.0 text is kept next to it, in the SDK folder (Q6). | **Declared** GPL-3.0; no licence text upstream |
| 3 (C) | `phase-a/launchpad/research/sources/pump-fun__pump-public-docs/` | 3 | `pump-fun/pump-public-docs` at `639b87fb` | No licence, notice or terms file at the pin or at the head. Licence field `null`. pump.fun's website terms were **not read**. | **Unknown** |
| 4 (E) | `phase-a/launchpad/research/public-docs/raydium-*.txt`, except the upgrade notice | 14 | `raydium-io/raydium-docs-v1` at `36823847`, the source of docs.raydium.io | Two statements in the same repository, the same at the pin and today. `LICENSE`: MIT, "Copyright (c) 2023 Mintlify". `resources/license.mdx`, also live at `docs.raydium.io/resources/license`: "Unless an individual page states otherwise, the prose, code samples, and examples on this site are made available under **Creative Commons Attribution 4.0** (CC-BY-4.0)" (:49). Under "You should" it asks for visible attribution to "Raydium documentation" with a link back to `docs.raydium.io` (:57-59). None of the 14 kept pages names a licence of its own (text search above). The same page says, about Raydium's programs and SDK, "The canonical text is the `LICENSE` file in each repository" (:7). Bark keeps no attribution notice for these files; the receipts hold URLs only. | **Conflicting**: MIT or CC-BY-4.0 |
| 5 (F) | `phase-a/launchpad/research/public-docs/raydium-upgrade-notice.txt` | 1 | `raydium-io/raydium-docs` at `09d705ff` | No licence file. Licence field `null`. Raydium's CC-BY statement names "This documentation set" (row 4), not this repository. | **Unknown** |
| 6 (G) | `phase-a/launchpad/research/public-docs/meteora-config-source.txt` | 1 | `MeteoraAg/docs` at `c4cf8143`, the source of docs.meteora.ag | No licence file. Meteora's Terms of Service in the same repository (`resources/legal/terms-of-service.mdx`) define the "Site" as meteora.ag "and each of their subdomains" (:10). Section 5.1(b) gives no right to "reproduce, distribute, or otherwise commercialise any elements of the Materials without our prior written consent" (:84). This is separate from the Meteora program licence in Q2–Q4. | **Restricted** by the Meteora Terms of Service |
| 7 (H) | `phase-a/launchpad/research/public-docs/solana-authority-source.txt` and `solana-transactions-index-source.txt` | 2 | `solana-foundation/solana-com` at `82302aeb` | `LICENSE` at the pin is the GNU GPL v3 (674 lines). Licence field `GPL-3.0`. The README states no separate licence for the docs. The GPL text is not kept beside the two files. | **GPL-3.0** (copyleft) |
| 8 | `docs/bark/engineering/2026-10-26-ae-pilot/received-5fe03b2/autonomous-engineering-2026-10-26/sources/codex-release-0.164.0/` (OpenAI Codex TypeScript SDK: `package.json` and 3 source files) | 4 | `openai/codex` (release 0.164.0, per the folder name and `sources/PACKAGE-VERSIONS.json`) | Apache-2.0 declared in `sdk/typescript/package.json:17`. **No licence text in that folder** (see Q10). Not part of the 9 Dec re-check. | Apache-2.0 declared; text not in the folder |
| 9 | same `sources/` folder: `codex-sdk.md`, `models.md`, `speed.md` (OpenAI Codex docs-page captures) | 3 | OpenAI docs site (`learn.chatgpt.com`, per each file's line 3) | None retained. Site terms **unverified**. Not part of the 9 Dec re-check. | **Unknown** |

**Two retained archives.** BLOOM also keeps two zip archives from 25 Oct 2026. Each is listed as one entry in the "retained, not shipped" register, with the licence value "Bark first-party (all rights reserved) with third-party excerpts under their own licences" (`docs/licences-retained.json:5-8` and `:11-14`). They are retained research records: Bark's own plan and decision history, never installed, built or shipped. The licence check passes each archive on that register entry alone (import-06 report, F6). What the register says they contain (inspected offline on 11 Dec 2026 by the import-06 research item; not re-checked for this brief):

| Archive | Members | Third-party material, as the register reason lists it |
| --- | ---: | --- |
| `docs/bark/artifacts/2026-10-25/complete-plan.zip` (Bark's 25 Oct 2026 production plan; `docs/licences-retained.json:8`) | 668 | Under `research/repositories/`, file excerpts of 38 third-party repositories with their licence texts: MIT (22 repositories), Apache-2.0 (7), BSD-3-Clause (1: valkey), GPL-3.0 (1: Raydium SDK V2), AGPL-3.0 (2: dexterm and k6), Ms-PL (1: solana-trading-bot-v3). 4 repositories have **no licence file**: dlmm-sdk, daosfun-source, pumpfun-source, pump-public-docs. No nested archive, no `node_modules`. |
| `docs/bark/artifacts/2026-10-25/decision-history-supplement.zip` (Bark's decision history and earlier Bloom packs to 25 Oct 2026; `docs/licences-retained.json:14`) | 1,095 | Under `raydium/`, source snapshots with licence texts of raydium-amm, raydium-clmm and raydium-cp-swap (Apache-2.0) and of the Raydium SDK V2 (GPL-3.0), plus raydium-cpi (**no licence file**), with their `Cargo.toml` and `package.json` manifests. No nested archive, no `node_modules`. |

The copyleft licences among them are GPL-3.0 (Raydium SDK V2, in both archives) and AGPL-3.0 (dexterm, k6). Ms-PL (solana-trading-bot-v3) appears nowhere else in this brief. The 5 repositories with no licence file are **unknown** in the sense above. Which upstream commit each excerpt was taken from, and whether pumpfun-source or pump-public-docs in the archive are the same material as Q8 or row 3, is **unverified**.

**Question.**
- (a) Rows 1, 3, 5 and 9 (no grant found). May Bark keep these as quoted research evidence with source, commit and hash? Does the lack of any grant mean all rights are reserved? What do you require: attribution, the upstream's permission, or removal?
- (b) Row 2. Is the `package.json` line enough to treat the demo as GPL-3.0? May the GPL-3.0 text kept in the SDK folder serve for it?
- (c) Row 4. Which statement governs, MIT or CC-BY-4.0, and what attribution do you require? Does the CC-BY page also cover IDL JSON files published in that repository (the cp-swap IDL in row 1, and the docs-v1 IDL files in recon that Q7 lists under MIT)?
- (d) Row 6. Do Meteora's Terms of Service reach a copy taken from its public GitHub docs repository? If so, must the file go, or is written consent needed?
- (e) Row 7. Must the GPL-3.0 text and notices be added beside the two Solana files?
- (f) Row 8 is the same question as the last one in Q10.
- (g) The two archives. Does keeping them, unopened, as Bark's own research records in a private repository raise any issue under the AGPL-3.0, GPL-3.0 or Ms-PL texts they contain, or for the 5 repositories with no licence file? Before a public step, may they stay as they are, must the third-party excerpts be taken out of them, or must the archives go?

**Bark proposes.** Keep every file unchanged until you answer; they are hash-pinned evidence. Record each group in the "retained, not shipped" register with the status shown, never as "safe" (6 Dec #11: factual reference with attribution and exact licence verification). Unknown items fail the licence check (O7). Add the attribution or licence texts you require, for example a CC-BY attribution line for row 4 or the GPL text beside row 7, in a later change. Remove what you say must go before any public step (B9). No contact with Raydium, Meteora or pump.fun is planned unless you ask for it; any contact is Charlie's decision (`res-licence-evidence-gaps` §4 Q2).

For the two archives: keep both byte for byte as research records, never extract, install or ship their contents, and keep them listed in the register with the value shown above. Follow your answer to (g) before any public step (B9).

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
| `cffi 2.0.0` | MIT (declared; see below) |
| `pycparser 3.0` | BSD-3-Clause |

All three are hash-pinned in `requirements-bark-control-app.txt` and installed only in CI. They are not stored in the repository.

`cffi 2.0.0` declares MIT in its package metadata (`pyproject.toml:19`), but the licence text it ships is MIT No Attribution (MIT-0), a variant without the attribution condition; Bark's licence data records the declared value, MIT (`requirements-bark-control-app.licences.json:10-13`; import-06 report, F11; the licence text itself was not re-read for this brief).

**Question.** Is there any obligation beyond attribution for this internal use? For `cryptography`, should Bark record which of the two licences it relies on?

**Bark proposes.** Record the licence choice you recommend in the register. No change to the dependencies.

#### Q12. Sign-off and sequencing

**Question.** Who on the legal team signs off, and in what form? The owner decided that your answers gate any public step (private alpha onward) and the Meteora devnet calls, but not the merge of the two private repositories (B9). Is that the right point, or do you want an earlier one? The owner fixed the root `LICENSE` text as the one line in Q1 (10 Dec t189-6), so any scope statement must be in another file. Please confirm that a separate `NOTICE` is an acceptable form.

**Bark proposes.** One written answer per question above, from a named lawyer. Bark records each answer in the register with its date, and Charlie's merge of that change records the owner's acceptance (O7: only Charlie's merge changes the register).

---

## Part B: for Charlie only

### B1. What each part of this brief rests on

| Statement | Basis |
| --- | --- |
| Root files taken from recon; ask legal now | 8 Dec I6 (`DECISIONS.md:244`); its "unchanged" is replaced for the root `LICENSE` by 10 Dec t189-6 |
| Root `LICENSE` is "Copyright (c) 2026 Bark. All rights reserved." | 10 Dec t189-6 (live `/home/bark/bark-context/DECISIONS.md`, "R12 (cont.)" table); bark-recon pull request #78 (`lic-01`) |
| Own manifests say `UNLICENSED` and `"private": true`; recon's README licence line and `docs/licences.md` follow; the licence check accepts `UNLICENSED` only for own manifests | 10 Dec Q26 A (live `DECISIONS.md`, section "Owner decisions 10 Dec 2026 about 13:00-13:10"); `lic-02` |
| The token-facts reader is published as open source only after the legal answers and a clean licence check | 10 Dec Q3 A (`DECISIONS.md:492`) |
| Root-level merge | 8 Dec I1–I3 (`DECISIONS.md:242`) |
| Legal answers gate public steps and the Meteora devnet calls, not the private merge; Charlie sends the questions | 8 Dec evening B9 (`DECISIONS.md:304`) |
| Meteora DBC copy held for legal; Raydium cleared per program and version; licence and hash before copying | 6 Dec #6 (`DECISIONS.md:40`) |
| Use the existing legal team | 6 Dec #10 (`DECISIONS.md:44`) |
| Licence verification and attribution for docs | 6 Dec #11 (`DECISIONS.md:45`) |
| Devnet rehearsal waits for the Meteora invocation answer; Raydium LaunchLab fallback | 8 Dec R1–R5 (`DECISIONS.md:267`) |
| "Retained, not shipped" register; unknown fails; only Charlie's merge changes it | 9 Dec O7 (`DECISIONS.md:325`) |
| Chart UI paused | 7 Dec 17:26 #4 |
| The two zip archives are listed as retained research records, not shipped, with the contents shown in Q9 | 9 Dec O7 register entries (`docs/licences-retained.json:5-14`); import-06 report F6 (legal should see the list before anything is public) |
| cffi declares MIT, ships the MIT-0 text, recorded as declared | import-06 report F11; `requirements-bark-control-app.licences.json:10-13` |
| Root `NOTICE` that limits the all-rights-reserved `LICENSE` to Bark's own work | **new: needs Charlie** (C1) |
| DAMM v2 excerpts and the DBC qualification line ranges held like the DBC copy | **new: needs Charlie** (C2) |

### B2. Questions for Charlie

**C1. How to scope the all-rights-reserved root (needed before sending, because Q1 and Q12 propose a `NOTICE`).** Revised on 10 Dec 2026 for t189-6; the choice itself is still open.
- (a) Keep the decided one-line `LICENSE` and add a separate root `NOTICE` that limits it to Bark's own work and lists the retained third-party material ([NOTICE-DRAFT.md](NOTICE-DRAFT.md)). Fits t189-6. Legal approves the wording.
- (b) Put recon's root files under `recon/` (import layout (a)), so the `LICENSE` applies only there. No `NOTICE` needed for scope, but the import plan advises against this layout because of the history-gate redesign it needs (`IMPORT-PLAN.md:165`).
- (c) Write the scope into the root `LICENSE` text itself. Contradicts t189-6, which fixes that text as one line.
- **Recommendation: (a).** It keeps t189-6 as decided, and (b) stays available if legal rejects an all-rights-reserved root next to this material.

**C2. DAMM v2 excerpts and DBC qualification line ranges before legal answers.**
- (a) Treat all Meteora non-commercial material like the held DBC copy: keep it in the private repository, list it in the register, ship none of it, and remove it before any public step unless legal clears it.
- (b) Remove the DAMM v2 excerpts and the 33 qualification line ranges now, before legal answers. This changes byte-pinned evidence that runtime and evidence checks may pin (**unverified** which ones), so it would need its own reviewed item.
- (c) Keep them without a hold until legal answers.
- **Recommendation: (a).** It applies the 6 Dec #6 hold to the same licence terms, changes no files now, and B9 already keeps everything private until legal answers.

### B3. Unverified items (explicit)

- Q8 and Q9 (sources: `res-licence-evidence-gaps` "Unverified" line; [LICENCE-EVIDENCE.md](LICENCE-EVIDENCE.md) §6; read 9 Dec 2026):
  - Whether "no licence grant upstream" means all rights reserved, for raydium-idl, pump-fun public docs and the Raydium upgrade notice, and whether a `package.json` line is enough for the Raydium SDK demo.
  - Whether Meteora's Terms of Service reach a copy taken from its GitHub docs repository.
  - Which docs-v1 statement governs (MIT or CC-BY-4.0), and whether it covers IDL JSON. Which upstream the kept 147 KB launchpad IDL came from.
  - pump.fun website terms and the OpenAI docs-site terms (not read). The Apache-2.0 text for `codex-release-0.164.0/` (not in that folder).
  - Whether the reconstructor's MIT grant covers code that reproduces pump.fun's deployed programs, and why the upstream repository became unavailable (no contact made). The four other public `pump-fun` repositories were checked by name only.
- Whether any Bark code was derived from the Squads, Raydium SDK or pump.fun excerpts.
- Whether any served page embeds Lightweight Charts or fancy-canvas code.
- The recon commit read here (`97d64975`) is the local remote-tracking ref, not freshly fetched. The root files and licence notices quoted here match the inventory's reading at `765cf3f4`.
- Root licence (10 Dec revision): whether recon's root `LICENSE` and manifests carry the decided text when the import runs. `lic-01` (pull request #78) and `lic-02` had not merged at recon trunk `ad70f52e` (10 Dec 2026, 13:32), and `lic-02` had not started. The count of 72 own manifests is from trunk `ad70f52e`; `lic-02` checks it again. `ad70f52e` and `46b2c3d1` are local remote-tracking refs, not freshly fetched.
- Archives (12 Dec revision): the contents of `complete-plan.zip` and `decision-history-supplement.zip` in Q9 are taken from the register reasons only (`docs/licences-retained.json:8,14`, inspected offline 11 Dec 2026 by import-06). The archives were not opened or listed again for this brief. The per-repository split of the 22 MIT and 7 Apache-2.0 repositories, the upstream commits of the excerpts, and whether the archive's pumpfun-source and pump-public-docs excerpts match the Q8 and Q9 row 3 material were not checked.
- cffi (12 Dec revision): the MIT-0 licence text is from the import-06 report (F11); it was not re-read for this brief.
- Root licence history (10 Dec revision): the MIT labels in recon's history were read in all 1,019 commits at trunk `ad70f52e` (every commit's `LICENSE`; the 293 distinct manifest versions in them). Whether recon was ever public, or a copy was shared outside the team, while it carried them was not checked. The only check is its visibility on 9 Dec 2026 (`PRIVATE`), which A1 cites next to "Nothing has been published or distributed"; Q1 repeats that statement.

### B4. Register rows that are Bark's own work

The "retained, not shipped" register `docs/licences-retained.json` is meant for third-party material (O7), but some of its rows are Bark's own files. They are there because the licence check flags them: a licence phrase quoted in a Bark document or NOTICE in a file name (import-06 report, F4), or an archive file type, which the check flags by name (`scripts/licence-check.mjs:280`). Read on `main` at `93ef3b74`:

| Kind | Path | Register value (line) |
| --- | --- | --- |
| Bark document | `docs/bark/knowledge/licences/base-venues.md` | All rights reserved, Bark first-party (`:60`) |
| Bark document | `docs/bark/legal/QUESTION-PACK-2026-12-09.md` | same (`:66`) |
| Bark document | `docs/bark/recon-import/LEGAL-BRIEF.md` (this brief) | same (`:72`) |
| Bark document | `docs/bark/recon-import/NOTICE-DRAFT.md` | same (`:78`) |
| Bark document | `phase-a/evaluation/coordinator/routing/HISTORICAL-DISPATCH-NOTICE.md` | same (`:162`) |
| Bark archive | `docs/bark/artifacts/2026-10-25/paused-mac-scaffold.zip` | same (`:18`) |
| Bark archive | `docs/bark/workflow-v2/benchmarks/FAIR-RUN-20261101/complete-fixture.tar.gz` | same (`:84`) |
| Bark archive | `docs/bark/workflow-v2/benchmarks/codex-handoff/files.tar.gz` | same (`:90`) |
| Bark archive | `docs/bark/workflow-v2/benchmarks/harness-handoff/files.tar.gz` | same (`:96`) |
| Mixed archive | `docs/bark/artifacts/2026-10-25/complete-plan.zip` | Bark first-party with third-party excerpts under their own licences (`:6`; Q9) |
| Mixed archive | `docs/bark/artifacts/2026-10-25/decision-history-supplement.zip` | same (`:12`; Q9) |
| Mixed packet | `docs/bark/engineering/2026-10-26-ae-pilot/received-5fe03b2/AE-PILOT-01.json` | Apache-2.0 (`:24`); the reason says the openai/codex files inside are Apache-2.0 and the rest is Bark first-party (`:26`) |

So 9 rows are wholly Bark's own (5 documents, 4 archives) and 3 are mixed. The import-06 report counted six first-party rows (the 5 documents plus the AE packet) and did not count the archives. Nothing here changes the register; only your merge does (O7). The report's F4 mitigation, used in this revision, is that Bark legal documents paraphrase licence texts instead of quoting the phrases the check looks for. This brief is listed because an earlier revision quotes the MIT grant sentence in A1; this revision adds no such phrase.

Same-model review only; not an audit; nothing here is cleared for real funds.
