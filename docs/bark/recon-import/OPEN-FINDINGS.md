# Open findings register: every Claude review finding on bark-recon round3b and where it is handled

| | |
| --- | --- |
| Date | 8 Dec 2026 (Europe/Stockholm) |
| Status | **Register only.** No GitHub Issues created, no code changed, no finding re-scored except low/info triage below. |
| Queue item | `import-03-open-findings-register` |
| BLOOM `main` read | `73d019fcd4e6a9e04b5591a59d6c2b3f307de415` |
| Review reports read | `origin/review/claude-r3b-2026-12` at `ac91d4116b1c9cc968f202b777112163eafceeaf`, `docs/review/CLAUDE-<area>.md` (review of round3b head `74c3c9a5`; owner decision 7 Dec 2026 16:44 #3) |
| Audit registers read | `docs/audit/OPEN.md` and `docs/audit/R3-OPEN.md` on `origin/frontier/round3b-2026-12` at `f4209ac08667b644118b28e6a66bfbc9eb9bb023` |
| Fix plan | `/home/bark/code/claude-review/FIX-PLAN.md` (readable; batch lists used as written) |
| Queue state | Live `/home/bark/code/bark-queue/queue.tsv`, `queue-held.tsv`, `prompts/*.md` and `STATUS.md` (updated 8 Dec 13:40), plus the 7 Dec proposal (`proposals/2026-12-07/`). Merge state checked read-only with `git merge-base --is-ancestor` against the round3b trunk above. Nothing was fetched or changed in bark-recon. |
| Review kind | Same-model (Claude) review. Not an independent audit; nothing here is cleared for real funds. |

## 1. Counts

Per-report finding headers, `grep -c "^### CLAUDE-"` on each report at `ac91d411`. Each header appears exactly once in section 3.

| Report | Headers | high | medium | low | info |
| --- | ---: | ---: | ---: | ---: | ---: |
| `CLAUDE-community-intel.md` | 11 | 1 | 4 | 4 | 2 |
| `CLAUDE-decoders.md` | 24 | 5 | 9 | 7 | 3 |
| `CLAUDE-execution.md` | 18 | 3 | 6 | 7 | 2 |
| `CLAUDE-gates-docs.md` | 9 | 3 | 2 | 3 | 1 |
| `CLAUDE-money-curve.md` | 15 | 0 | 4 | 9 | 2 |
| `CLAUDE-money-ledger.md` | 15 | 1 | 3 | 7 | 4 |
| `CLAUDE-programs.md` | 12 | 1 | 4 | 6 | 1 |
| `CLAUDE-server-api.md` | 14 | 2 | 5 | 5 | 2 |
| `CLAUDE-wallet-authority.md` | 15 | 0 | 3 | 11 | 1 |
| `CLAUDE-web-embed-cli.md` | 15 | 0 | 6 | 6 | 3 |
| **Total** | **148** | **16** | **46** | **65** | **21** |

These match the review totals in FIX-PLAN.md (0 critical, 16 high, 46 medium, 65 low, 21 info). One high is a duplicate: execution-002 and gates-docs-001 are the same `scripts/validator-send.mjs` defect, so there are 15 distinct high issues.

### By disposition

A finding is counted once, by its main disposition. Split findings are listed in section 4.

| Disposition | Meaning | Count |
| --- | --- | ---: |
| rf batch | Named in a FIX-PLAN batch list (six rf batches plus Batch 0) | 43 |
| rf batch (implicit) | Not named anywhere, but fixed by an rf batch that rewrote the same code (verified on trunk) | 1 |
| queue READY | Named in a queue prompt whose item is in the live `queue.tsv` | 32 |
| queue READY + HOLD (split) | Parts named in two queue prompts, one READY and one held | 3 |
| queue HOLD | Named only in held items (`queue-held.tsv`) | 36 |
| filed only | Low or info, triage frequency × severity < 5; recorded here instead of a GitHub Issue | 25 |
| no action | Evidence, notes or a question; no defect to fix | 6 |
| gap | In no batch or item and not below the triage threshold (section 5) | 2 |
| **Total** | | **148** |

### Per area, by disposition

| Area | rf | rf impl. | READY | READY+HOLD | HOLD | filed | no action | gap | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| community-intel | 5 | 0 | 4 | 0 | 0 | 2 | 0 | 0 | 11 |
| decoders | 9 | 0 | 6 | 2 | 3 | 3 | 1 | 0 | 24 |
| execution | 9 | 0 | 6 | 0 | 0 | 2 | 1 | 0 | 18 |
| gates-docs | 3 | 0 | 0 | 0 | 3 | 2 | 1 | 0 | 9 |
| money-curve | 3 | 0 | 3 | 0 | 8 | 0 | 1 | 0 | 15 |
| money-ledger | 4 | 0 | 0 | 0 | 6 | 4 | 1 | 0 | 15 |
| programs | 4 | 0 | 0 | 0 | 6 | 1 | 1 | 0 | 12 |
| server-api | 3 | 1 | 8 | 0 | 0 | 2 | 0 | 0 | 14 |
| wallet-authority | 3 | 0 | 0 | 0 | 8 | 3 | 0 | 1 | 15 |
| web-embed-cli | 0 | 0 | 5 | 1 | 2 | 6 | 0 | 1 | 15 |
| **Total** | **43** | **1** | **32** | **3** | **36** | **25** | **6** | **2** | **148** |

### Per severity, by disposition

| Severity | rf | rf impl. | READY | READY+HOLD | HOLD | filed | no action | gap | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| high | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 16 |
| medium | 27 | 0 | 10 | 2 | 6 | 0 | 0 | 1 | 46 |
| low | 0 | 1 | 18 | 1 | 29 | 15 | 0 | 1 | 65 |
| info | 0 | 0 | 4 | 0 | 1 | 10 | 6 | 0 | 21 |

Every high and every medium is in an rf batch or a queue item, except web-embed-cli-006 (gap G1). Only lows and infos are filed only or no action.

Compared with the 7 Dec queue proposal (43 rf / 71 queued / 34 not queued): the rf and queued sets are the same. Of the 34 not queued, this register records 25 as filed only, 6 as no action, 1 as implicitly fixed by an rf batch (server-api-010) and 2 as gaps (web-embed-cli-006, and wallet-authority-010, which scores 6 here).

## 2. How dispositions were assigned

- **rf batch:** the batch lists in FIX-PLAN.md section 4, which the six `rf-*` prompts in the queue repeat. Batch 0 (`fix(review-commit-scope)`, gates-docs-003) merged as bark-recon #17 before the queue started.
- **queue:** a finding belongs to a prompt that names it, in a "Findings covered" section or in the task text (many prompts have no section heading). READY means the item is in the live `queue.tsv`; HOLD means it is in `queue-held.tsv`. Since the 7 Dec proposal, prot-01 and prot-02 were released (owner decision 7 Dec 23:15, Q4) and the five volume items ran on OpenCode; this register uses the live files.
- **filed only:** the 29 Oct 2026 triage rule: "Rate each bug from 1 to 10 on how often it would happen and how bad it would be. If the two scores multiplied are below 5, just file it as an issue and leave the code alone." Agents must not invent GitHub Issues, so this table is the filing. Scores are this register's, for lows and infos only. Money and security invariants override the rule; the filed-only lows that touch them are named in G6.
- **Status** is a snapshot on 8 Dec 2026 and is not part of the disposition.
- **Open seeds** lists the Claude finding's "Related seeds" that are still unresolved in `docs/audit/OPEN.md` or `R3-OPEN.md` (section 6).

## 3. Register

### community-intel (11)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| community-intel-001 | high | an address that spells "safe" or "scam" removes the evidence about it | rf batch `rf-lexical-filter` | bark-recon #26, merged | — |
| community-intel-002 | medium | no evidence scores as "low" risk | rf batch `rf-lexical-filter` | bark-recon #26, merged | — |
| community-intel-003 | medium | the link hold is bypassed by markup, invisible characters or a bare domain | rf batch `rf-lexical-filter` | bark-recon #26, merged | — |
| community-intel-004 | medium | owner decision 12's material-error correction is not implemented | rf batch `rf-lexical-filter` | bark-recon #26, merged | — |
| community-intel-005 | medium | the support secret screen accepts numbered or comma-separated seed phrases | rf batch `rf-lexical-filter` | bark-recon #26, merged | — |
| community-intel-006 | low | listing-derived market reads do not consult the compliance gate | filed only (triage 2×2=4 < 5) — May be intended (report says so); needs a publication-scope decision; no non-test deployment exists. Open seed R3-G10-002. | filed here; no issue | R3-G10-002 |
| community-intel-007 | low | the word "constructor" turns sentiment into NaN | queue `intel-01-sentiment-lookalike` (READY) | `intel-01`: bark-recon #30, merged | — |
| community-intel-008 | low | lookalike-domain check compares the wrong label for subdomain references | queue `intel-01-sentiment-lookalike` (READY) | `intel-01`: bark-recon #30, merged | — |
| community-intel-009 | low | token name and symbol accept zero-width and bidirectional controls | queue `project-01-identity-text-controls` (READY) | `project-01`: bark-recon #22, merged | — |
| community-intel-010 | info | the integration graduation marker is a constant the test then asserts | filed only (triage 1×2=2 < 5) — Test-quality only: an assertion on a literal; no product behaviour. | filed here; no issue | — |
| community-intel-011 | info | smaller observations | queue `honesty-01-empty-metrics-cost` (READY — eval part only); rest filed only (triage 1×2=2 < 5; see G3) | `honesty-01`: bark-recon #25, merged | — |

### decoders (24)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| decoders-001 | high | Launch watcher reports a CreateEvent emitted by any program | rf batch `rf-venue-quotes` | bark-recon #18, open draft; review still blocking after 2 fix rounds | AUD-068 |
| decoders-002 | high | pump.fun buy quote fills past curve completion | rf batch `rf-venue-quotes` | bark-recon #18, open draft; review still blocking after 2 fix rounds | — |
| decoders-003 | high | PumpSwap `quoteBuyForBase` omits the LP fee | rf batch `rf-venue-quotes` | bark-recon #18, open draft; review still blocking after 2 fix rounds | — |
| decoders-004 | high | SOL-base PumpSwap pools are indexed inverted | rf batch `rf-venue-quotes` | bark-recon #18, open draft; review still blocking after 2 fix rounds | AUD-021 |
| decoders-005 | high | PumpSwap trades carry no quote mint, so curve-to-AMM history breaks | rf batch `rf-venue-quotes` | bark-recon #18, open draft; review still blocking after 2 fix rounds | AUD-021, AUD-064 |
| decoders-006 | medium | `splitFromGross` does not sum to the input and goes negative on tiny inputs | rf batch `rf-venue-quotes` | bark-recon #18, open draft; review still blocking after 2 fix rounds | — |
| decoders-007 | medium | Quote outputs round up by one unit, and tests allow it | rf batch `rf-venue-quotes` | bark-recon #18, open draft; review still blocking after 2 fix rounds | — |
| decoders-008 | medium | PumpSwap sell quote can pay out more quote than the pool holds | rf batch `rf-venue-quotes` | bark-recon #18, open draft; review still blocking after 2 fix rounds | — |
| decoders-009 | medium | Raydium CLMM `status` is read from the wrong offset | queue `venues-01-quote-risk-decode` (READY) | `venues-01`: bark-recon #29, merged | — |
| decoders-010 | medium | Any PumpSwap pool creation is labelled "graduated" | rf batch `rf-venue-quotes` | bark-recon #18, open draft; review still blocking after 2 fix rounds | — |
| decoders-011 | medium | Missing GoPlus transfer-fee or hook data reads as "none" | queue `venues-01-quote-risk-decode` (READY) | `venues-01`: bark-recon #29, merged | — |
| decoders-012 | medium | Jupiter orders and quotes are not bound to the request | queue `venues-01-quote-risk-decode` (READY — v1); queue `prot-07-jupiter-v2-binding` (HOLD: protected path; released one at a time (Q4) — v2) | `venues-01`: bark-recon #29, merged; `prot-07`: held | R3-G11-004 |
| decoders-013 | medium | Mainnet reads are the default and are not gated | queue `mainnet-01-read-gating` (HOLD: waits for #11/#12 fold (Q2, Q4); `BARK_MAINNET_READ` default confirmed (Q8)) | `mainnet-01`: held | — |
| decoders-014 | medium | `SolanaRpc` will send and retry write methods | queue `rpc-01-solana-rpc-read-only` (READY) | `rpc-01`: run stopped with no changes; needs a split/widen decision (Gap G4) | AUD-049 |
| decoders-015 | low | WebSocket client robustness gaps | queue `prot-08-ws-robustness` (HOLD: protected path; released one at a time (Q4)) | `prot-08`: held | AUD-071 |
| decoders-016 | low | Credential-bearing URLs can leak through objects and errors | queue `rpc-01-solana-rpc-read-only` (READY — SolanaRpc/Helius part); queue `prot-08-ws-robustness` (HOLD: protected path; released one at a time (Q4) — WebSocket part) | `rpc-01`: run stopped with no changes; needs a split/widen decision (Gap G4); `prot-08`: held | AUD-113 |
| decoders-017 | low | Malformed RPC results become empty observations | queue `rpc-01-solana-rpc-read-only` (READY) | `rpc-01`: run stopped with no changes; needs a split/widen decision (Gap G4) | — |
| decoders-018 | low | Jupiter execute test seam can reach the mainnet host | queue `prot-07-jupiter-v2-binding` (HOLD: protected path; released one at a time (Q4)) | `prot-07`: held | AUD-049 |
| decoders-019 | low | Curve parameter validation is incomplete | filed only (triage 2×2=4 < 5) — Preview-only parameter bounds; no signing or send path. | filed here; no issue | — |
| decoders-020 | low | Provider adapters invent decimals and splice raw ids into paths | queue `venues-02-provider-ids-decimals` (READY) | `venues-02`: bark-recon #34, open, ready-to-merge | — |
| decoders-021 | low | One unpriced trade fails the whole chart batch | queue `runner-01-history-unpriced-reader` (READY) | `runner-01`: bark-recon #31, merged | AUD-021 |
| decoders-022 | info | A router program is trusted as a pump.fun event emitter | filed only (triage 1×4=4 < 5) — Uncertain: router ownership unknown; indexer trust only. Open seed AUD-068. | filed here; no issue | AUD-068 |
| decoders-023 | info | Attribution fee check rounds Bark's share up and mishandles prototype names | filed only (triage 1×1=1 < 5) — Display only; under 1 bps. | filed here; no issue | — |
| decoders-024 | info | Confirm that decision 6 does not cover the DBC IDL excerpts | no action: evidence/info only — Info (uncertain): a legal confirmation question, not a code defect. See G5. | — | R3-G7a-001 |

### execution (18)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| execution-001 | high | `expireStale` moves `signed` orders to terminal `expired` on block height alone | rf batch `rf-execution` | bark-recon #21, open; review paused on usage limit | AUD-006, R3-G11-001 |
| execution-002 | high | `validator-send.mjs` signs and sends to any `--url` with no cluster check (same as gates-docs-001) | rf batch `rf-execution` | bark-recon #21, open; review paused on usage limit | R3-RECON-003, R3-RECON-005 |
| execution-003 | high | Keeper `tick`/`evaluate` never compare the order mint with the market | rf batch `rf-execution` | bark-recon #21, open; review paused on usage limit | AUD-047, R3-G11-002 |
| execution-004 | medium | Execution gate bigint fields unchecked; a missing value compares as approved | rf batch `rf-messaging-gates` | not started; queued behind rf-execution (shared areas) | — |
| execution-005 | medium | `register`/transitions accept rows the file-store loader rejects | rf batch `rf-execution` | bark-recon #21, open; review paused on usage limit | R3-G11-001 |
| execution-006 | medium | `cancel()` has no state guard; a `submitted` entry becomes `cancelled` | rf batch `rf-messaging-gates` | not started; queued behind rf-execution (shared areas) | AUD-006 |
| execution-007 | medium | "An expired quote cannot be signed" fails open on missing values | rf batch `rf-messaging-gates` | not started; queued behind rf-execution (shared areas) | R3-G11-004 |
| execution-008 | medium | Wallet binding read at proposal, not at confirmation; proposals keyed by `chatId` only | rf batch `rf-messaging-gates` | not started; queued behind rf-execution (shared areas) | — |
| execution-009 | medium | Trailing `distanceBps` comes from persisted state, not the live order | rf batch `rf-execution` | bark-recon #21, open; review paused on usage limit | — |
| execution-010 | low | `applyChainStatus` does not require that the order was signed or submitted | queue `prot-01-execution-state-lows` (READY) | `prot-01`: queued (released 7 Dec 23:15, Q4); waits for its depends and the PR brake | AUD-006 |
| execution-011 | low | `tick`/`evaluate` do not validate clock, event time or order; missing values fire | filed only (triage 1×4=4 < 5) — Typed in-repo callers always supply the values. Money-path invariant (missing evidence causes action): see G6. | filed here; no issue | R3-G11-002 |
| execution-012 | low | Wrong-direction balance deltas are clamped to zero and read as "empty" | queue `prot-01-execution-state-lows` (READY) | `prot-01`: queued (released 7 Dec 23:15, Q4); waits for its depends and the PR brake | — |
| execution-013 | low | Priority fee, bribe and slippage have no consistent upper bounds | queue `prot-01-execution-state-lows` (READY) | `prot-01`: queued (released 7 Dec 23:15, Q4); waits for its depends and the PR brake | — |
| execution-014 | low | Txbuilder signer/authority/plan guards are weaker than described | queue `prot-02-txbuilder-simulate-guards` (READY) | `prot-02`: queued (released 7 Dec 23:15, Q4); waits for prot-01 | — |
| execution-015 | low | Honeypot simulation uses a non-existent `sigReplace` option | queue `prot-02-txbuilder-simulate-guards` (READY) | `prot-02`: queued (released 7 Dec 23:15, Q4); waits for prot-01 | AUD-043, AUD-044 |
| execution-016 | low | Paper simulator accepts far-future quotes and then refuses every later order | filed only (triage 2×2=4 < 5) — Paper simulator only; no funds; account can be recreated. | filed here; no issue | R3-G11-009 |
| execution-017 | info | Harness `expired-quote` assertion tests the harness clock, not product logic | queue `harness-01-vacuous-assertions` (READY) | `harness-01`: bark-recon #23, merged | — |
| execution-018 | info | Notes before composing execution into a host (rate-limit keys, paper cap, fsync, Q14 fees) | no action: evidence/info only — Notes for later host composition. The Q14-fenced fee-affordability note is a precondition for lifting that fence. | — | AUD-041, AUD-042, R3-G11-001 |

### gates-docs (9)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| gates-docs-001 | high | `validator-send.mjs` signs and sends with no loopback or cluster check (same as execution-002) | rf batch `rf-execution` | bark-recon #21, open; review paused on usage limit | — |
| gates-docs-002 | high | Secret scan misses Solana CLI keypair JSON arrays and hex private keys | rf batch `rf-messaging-gates` | not started; queued behind rf-execution (shared areas) | — |
| gates-docs-003 | high | Commit-scope gate fails every merge, review and fix commit on round3b | rf batch `review-commit-scope` (Batch 0) | bark-recon #17, merged | R3-RECON-001 |
| gates-docs-004 | medium | Sample/score scripts hard-code mainnet-beta and ignore `BARK_MAINNET_READ` | queue `mainnet-01-read-gating` (HOLD: waits for #11/#12 fold (Q2, Q4); `BARK_MAINNET_READ` default confirmed (Q8)) | `mainnet-01`: held | R3-RECON-003, R3-RECON-005 |
| gates-docs-005 | medium | Unanswered-questions gate still requires Q01–Q17 and N1–N9 to be unanswered | queue `gates-01-decisions-register` (HOLD: owner register wording after decisions-01 (Q9); waits for #12 fold — fix; prepared by BLOOM decisions-01 (#59, merged)) | `gates-01`: held | — |
| gates-docs-006 | low | `verify-chain.mjs` `field()` splits with no separator, so no labelled line is found | queue `prot-11-verify-chain-evidence` (HOLD: protected path; needs the pinned local validator) | `prot-11`: held | AUD-114 |
| gates-docs-007 | low | Secret-scan history range is empty on a push to main | filed only (triage 2×2=4 < 5) — Pull-request runs still scan the range; push-only gap. Security hygiene: see G6. | filed here; no issue | — |
| gates-docs-008 | low | README example does not compile; "Layout" lists 4 of about 70 packages | filed only (triage 3×1=3 < 5) — README text only; README is also changed by open PRs #11/#12. | filed here; no issue | — |
| gates-docs-009 | info | Some "gate passed" assurances are weaker than they read | no action: evidence/info only — Assurance caveats; owner merge stays the real control. Related R3-RECON-001. | — | R3-RECON-001 |

### money-curve (15)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| money-curve-001 | medium | Fee rounding erodes earned creator and beneficiary claims; no carry exists (owner decision 5) | rf batch `rf-ledger-curve` | bark-recon #19, merged | AUD-050, R3-G3-004 |
| money-curve-002 | medium | F1 engine has no completion latch; sells from the sold-out state withdraw the graduation backing and reopen the sale | rf batch `rf-ledger-curve` | bark-recon #19, merged | R3-G2-002 |
| money-curve-003 | medium | `ClaimLedger` lets a bucket's owner be replaced after funds accrue, and accrues into buckets with no owner | rf batch `rf-ledger-curve` | bark-recon #19, merged | — |
| money-curve-004 | medium | PnL nets fills quoted in different assets as one unit; the server wallet route and leaderboard publish the result unflagged | queue `pnl-01-quote-denomination` (READY) | `pnl-01`: bark-recon #28, merged | AUD-021, AUD-053, AUD-054 |
| money-curve-005 | low | Legacy launch validators accept NaN, fractional, wrong-typed and unknown-enum values | queue `prot-03-launch-validators` (HOLD: protected path; fee code needs money-path sign-off; waits for fees-01 (Q5) and #12 fold) | `prot-03`: held | AUD-105, R3-G11-007 |
| money-curve-006 | low | Fee routes do not validate `bucket`; `toClaimPolicies` silently overwrites and can merge two recipients into one policy | queue `prot-03-launch-validators` (HOLD: protected path; fee code needs money-path sign-off; waits for fees-01 (Q5) and #12 fold) | `prot-03`: held | — |
| money-curve-007 | low | `cashbackLamportsPrecise` does not validate the rate at use; a negative rate yields a negative rebate | queue `prot-04-rewards-cashback-basis` (HOLD: protected path; money-path sign-off; waits for fees-01 (Q5)) | `prot-04`: held | — |
| money-curve-008 | low | `ReferralSplit.dust` is the platform's entire remainder, not rounding dust | queue `prot-04-rewards-cashback-basis` (HOLD: protected path; money-path sign-off; waits for fees-01 (Q5)) | `prot-04`: held | AUD-050 |
| money-curve-009 | low | Axiom cashback fixtures feed volume-basis rates into a fee-basis API | queue `prot-04-rewards-cashback-basis` (HOLD: protected path; money-path sign-off; waits for fees-01 (Q5)) | `prot-04`: held | R3-G11-008 |
| money-curve-010 | low | Migration planning accepts negative thresholds and reserves, and the split-fee-key check covers one side only | queue `prot-03-launch-validators` (HOLD: protected path; fee code needs money-path sign-off; waits for fees-01 (Q5) and #12 fold) | `prot-03`: held | R3-G11-005 |
| money-curve-011 | low | Cost model enters an unknown sender price as $0 in the monthly total | queue `honesty-01-empty-metrics-cost` (READY) | `honesty-01`: bark-recon #25, merged | — |
| money-curve-012 | low | The frontier profile fence fails open when the variable is unset, and most legacy money calculators have no fence | queue `gates-01-decisions-register` (HOLD: owner register wording after decisions-01 (Q9); waits for #12 fold — fix; prepared by BLOOM decisions-01 (#59, merged)) | `gates-01`: held | AUD-050, R3-G10-004 |
| money-curve-013 | low | Quote disclosure validator accepts negative base units and zero denominators | queue `quote-01-disclosure-bounds` (READY) | `quote-01`: bark-recon #27, merged | R3-G11-004 |
| money-curve-014 | info | Fee-schedule preview uses floating point and an unknown mode falls through to the exponential curve | queue `prot-03-launch-validators` (HOLD: protected path; fee code needs money-path sign-off; waits for fees-01 (Q5) and #12 fold) | `prot-03`: held | AUD-105, R3-G11-007 |
| money-curve-015 | info | Test and gate quality observations | no action: evidence/info only — Test and gate quality observations; overlaps the research-01 test-gap report. | — | R3-G2-002, R3-G3-004, R3-G7a-003 |

### money-ledger (15)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| money-ledger-001 | high | Unexplained vault debit with no bound reservation is neither recorded nor held | rf batch `rf-ledger-curve` | bark-recon #19, merged | R3-G5-002 |
| money-ledger-002 | medium | History wrapper drops evidence that carries a negative integer | rf batch `rf-ledger-curve` | bark-recon #19, merged | R3-G5-004 |
| money-ledger-003 | medium | Reservation checks aggregate backing only; first claimant can take others' backing | rf batch `rf-ledger-curve` | bark-recon #19, merged | R3-G5-002 |
| money-ledger-004 | medium | Projection RPC adapter allows mainnet reads without `BARK_MAINNET_READ=1` | rf batch `rf-ledger-curve` | bark-recon #19, merged | R3-RECON-005 |
| money-ledger-005 | low | F10 localnet destination port can never bind in an F8 journal, and its offline test cannot detect that | queue `prot-09-frontier-journal-lows` (HOLD: protected path; Q10 answered (held lot); waits for #12 fold) | `prot-09`: held | R3-G8-003 |
| money-ledger-006 | low | Standalone session `sourceJournalHead` does not commit to rights | queue `prot-09-frontier-journal-lows` (HOLD: protected path; Q10 answered (held lot); waits for #12 fold) | `prot-09`: held | R3-G5-004 |
| money-ledger-007 | low | First external receipt pins an unvalidated plan and fill, leaving the launch in permanent `plan-conflict` | queue `prot-09-frontier-journal-lows` (HOLD: protected path; Q10 answered (held lot); waits for #12 fold) | `prot-09`: held | R3-G7b-004 |
| money-ledger-008 | low | F4 journal allows at most one retry per step; a second retry is permanently fenced | queue `prot-09-frontier-journal-lows` (HOLD: protected path; Q10 answered (held lot); waits for #12 fold) | `prot-09`: held | R3-G4-002 |
| money-ledger-009 | low | F3 reservation can be committed while the F4 phase stays `intent`, with no way to release it | queue `prot-09-frontier-journal-lows` (HOLD: protected path; Q10 answered (held lot); waits for #12 fold) | `prot-09`: held | R3-G4-002 |
| money-ledger-010 | low | One holder without a registered instruction blocks the holder-pool close for everyone | queue `prot-09-frontier-journal-lows` (HOLD: protected path; Q10 answered (held lot); waits for #12 fold) | `prot-09`: held | R3-G5-002 |
| money-ledger-011 | low | Money-critical invariants exist only as TODO placeholders that cannot fail | filed only (triage 1×3=3 < 5) — No money moves: the policy functions throw `FrontierPendingError`. Money invariant coverage: see G6. | filed here; no issue | R3-G4-001, R3-G5-001 |
| money-ledger-012 | info | Record codecs and stores accept negative amounts | filed only (triage 1×2=2 < 5) — Structural stores, never a payment authority; nothing sums them today. | filed here; no issue | — |
| money-ledger-013 | info | Ledger record identity is unique per kind across all projects | filed only (triage 1×2=2 < 5) — Fails closed (conflict error), shared store only. | filed here; no issue | — |
| money-ledger-014 | info | Lifecycle event log file is created without a restrictive mode | filed only (triage 1×1=1 < 5) — Log holds no secrets; consistency fix only. | filed here; no issue | — |
| money-ledger-015 | info | The frontier profile gate defaults to `test` in any unprofiled process | no action: evidence/info only — Root cause is wallet-authority-001 (rf-programs-wallet); the register note is gates-01. See G7. | — | R3-G10-005 |

### programs (12)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| programs-001 | high | Any account can strand the fee lot in the paired settlement fixture | rf batch `rf-programs-wallet` | bark-recon #20, open draft; review still blocking after 2 fix rounds | R3-G7b-001, R3-G8-003 |
| programs-002 | medium | One beneficiary can block every later claim in the settlement chain | rf batch `rf-programs-wallet` | bark-recon #20, open draft; review still blocking after 2 fix rounds | R3-G8-003 |
| programs-003 | medium | A one-unit token transfer permanently voids the principal witness | rf batch `rf-programs-wallet` | bark-recon #20, open draft; review still blocking after 2 fix rounds | R3-G7b-002, R3-G7b-005 |
| programs-004 | medium | The "loopback" validator serves RPC, PubSub and the faucet on all interfaces | rf batch `rf-programs-wallet` | bark-recon #20, open draft; review still blocking after 2 fix rounds | R3-G7b-003, R3-G7b-006 |
| programs-005 | medium | No default or CI gate runs the programs, their property harness or the prefix verifier | queue `prot-10-localnet-harness-lows` (HOLD: protected path; released one at a time (Q4) — offline `verifyPrefixes` part); queue `gates-02-root-test-wiring` (HOLD: root `package.json` and `ci.yml`; runs after #11 is folded (Q12) — CI part) | `prot-10`: held; `gates-02`: held | R3-G7b-001, R3-G7b-002, R3-G8-003 |
| programs-006 | low | A hang-up leaves the validator running, exposed, with its key files on disk | queue `prot-10-localnet-harness-lows` (HOLD: protected path; released one at a time (Q4)) | `prot-10`: held | R3-G7b-006 |
| programs-007 | low | Admission accepts a pre-funded intake account | queue `prot-10-localnet-harness-lows` (HOLD: protected path; released one at a time (Q4)) | `prot-10`: held | R3-G7b-002 |
| programs-008 | low | The fee-mint checks exclude both assumed quote assets | queue `prot-10-localnet-harness-lows` (HOLD: protected path; released one at a time (Q4) — document the limit only (Q11)) | `prot-10`: held | R3-G7b-002 |
| programs-009 | low | An explicit validator choice silently falls back to other binaries | queue `prot-10-localnet-harness-lows` (HOLD: protected path; released one at a time (Q4)) | `prot-10`: held | R3-G7b-003 |
| programs-010 | low | The controller test shells out to an unpinned `solana` CLI | queue `prot-10-localnet-harness-lows` (HOLD: protected path; released one at a time (Q4)) | `prot-10`: held | R3-G7b-003 |
| programs-011 | low | The end-to-end balance history is self-derived after the fill, and uses toy numbers | filed only (triage 1×2=2 < 5) — Test claims more than it checks; the numbers themselves are correct. | filed here; no issue | R3-G4-004 |
| programs-012 | info | The newest programs had no review, and the registers are out of date | no action: evidence/info only — Evidence: unreviewed programs (now under rf-programs-wallet) and stale registers (gates-01). | — | R3-G8-003 |

### server-api (14)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| server-api-001 | high | Message listing replays moderation and messaging journals per message before paging | rf batch `rf-messaging-gates` | not started; queued behind rf-execution (shared areas) | — |
| server-api-002 | high | Lexical `safe\|clean\|trusted\|scam` filter on token text drops the whole marketplace | rf batch `rf-lexical-filter` | bark-recon #26, merged | — |
| server-api-003 | medium | Report bound to a pre-edit revision dead-ends review and moderation | rf batch `rf-messaging-gates` | not started; queued behind rf-execution (shared areas) | — |
| server-api-004 | medium | One unpriced or mixed-quote trade makes `candlePage` fail for the whole mint | queue `runner-01-history-unpriced-reader` (READY — runner part); queue `server-01-ratelimit-history-routes` (READY — HTTP part) | `runner-01`: bark-recon #31, merged; `server-01`: bark-recon #35, open, ready-to-merge | AUD-021, AUD-064 |
| server-api-005 | medium | Reader stops refreshing once the total journal exceeds 16 MiB, serving a stale view | queue `runner-01-history-unpriced-reader` (READY — store part); queue `server-01-ratelimit-history-routes` (READY — HTTP part) | `runner-01`: bark-recon #31, merged; `server-01`: bark-recon #35, open, ready-to-merge | — |
| server-api-006 | medium | `/wallets/:address` sums `realizedPnl` across quote currencies | queue `pnl-01-quote-denomination` (READY) | `pnl-01`: bark-recon #28, merged | AUD-021, AUD-054 |
| server-api-007 | medium | Global rate bucket consumed before routing/auth; anonymous callers share one bucket | queue `server-01-ratelimit-history-routes` (READY) | `server-01`: bark-recon #35, open, ready-to-merge | — |
| server-api-008 | low | Any valid key reads any order by request ID; no `cache-control: no-store` | queue `server-01-ratelimit-history-routes` (READY — `no-store` part); queue `prot-01-execution-state-lows` (READY — owner-bound read part) | `server-01`: bark-recon #35, open, ready-to-merge; `prot-01`: queued (released 7 Dec 23:15, Q4); waits for its depends and the PR brake | — |
| server-api-009 | low | Development key issued in milliseconds, verified in seconds; never works | filed only (triage 2×1=2 < 5) — Fails closed; development server only. Related open AUD-126. | filed here; no issue | AUD-126 |
| server-api-010 | low | Lexical filter applied to intel subject IDs and outputs (same class as 002) | rf batch `rf-lexical-filter` (implicit) — Not named in any batch list, but rf-lexical-filter (merged) rewrote `packages/server/src/routes/intel/read.ts` so identifiers are checked by format. Checked on trunk `f4209ac0`. See G7. | bark-recon #26, merged | — |
| server-api-011 | low | Finished webhook deliveries stay in the map and count toward capacity | queue `webhooks-01-delivery-retention` (READY) | `webhooks-01`: bark-recon #37, open, fix round 1 | — |
| server-api-012 | low | Every webhook attempt in a batch is signed with the tick start time | queue `webhooks-01-delivery-retention` (READY) | `webhooks-01`: bark-recon #37, open, fix round 1 | — |
| server-api-013 | info | `rawName in ARITY` matches inherited properties (`/constructor`) | filed only (triage 1×1=1 < 5) — Odd error text only. | filed here; no issue | — |
| server-api-014 | info | API key re-verification after the body arrives reuses the request-start time | queue `routes-01-body-reverify-time` (READY) | `routes-01`: bark-recon #38, open, ready-to-merge | — |

### wallet-authority (15)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| wallet-authority-001 | medium | an unset `BARK_FRONTIER_PROFILE` is treated as the `test` profile | rf batch `rf-programs-wallet` | bark-recon #20, open draft; review still blocking after 2 fix rounds | R3-G10-001, R3-G10-005 |
| wallet-authority-002 | medium | the F9 gate never observes the network fee, so the consent cap is checked against a self-declared number | rf batch `rf-programs-wallet` | bark-recon #20, open draft; review still blocking after 2 fix rounds | R3-G8-001 |
| wallet-authority-003 | low | `@bark/embedded` accepts a provider whose custody, recovery or export status is unknown | queue `prot-06-wallet-embedded-defaults` (HOLD: protected path; released one at a time (Q4)) | `prot-06`: held | — |
| wallet-authority-004 | medium | `verifyClaim` reports a self-asserted claim over any mint as valid when the creator is not pinned | rf batch `rf-programs-wallet` | bark-recon #20, open draft; review still blocking after 2 fix rounds | — |
| wallet-authority-005 | low | `verifyClaim` does not validate types, so claims can be made never to expire | filed only (triage 2×2=4 < 5) — Authenticity claim display; malformed input. Authority-adjacent: see G6. | filed here; no issue | — |
| wallet-authority-006 | low | `@bark/auth` and `@bark/authenticity` accept small-order public keys, so a control proof can be forged without a private key | queue `prot-05-auth-key-hardening` (HOLD: protected path; released one at a time after the rf merges (Q4)) | `prot-05`: held | — |
| wallet-authority-007 | low | `isWalletAddress` runs a quadratic base58 decode on unbounded chat input | queue `prot-05-auth-key-hardening` (HOLD: protected path; released one at a time after the rf merges (Q4)) | `prot-05`: held | — |
| wallet-authority-008 | low | the binding file is world-readable, written through a predictable temp path, and silently emptied when corrupt | queue `prot-05-auth-key-hardening` (HOLD: protected path; released one at a time after the rf merges (Q4)) | `prot-05`: held | AUD-029, AUD-184, R3-G11-006 |
| wallet-authority-009 | low | `KeyStore` cannot revoke a key, and `issueKey` does not validate what it issues | queue `prot-05-auth-key-hardening` (HOLD: protected path; released one at a time after the rf merges (Q4)) | `prot-05`: held | — |
| wallet-authority-010 | low | `loadDevnetSigner` hands the key descriptor to whatever `solana` binary is first on `PATH`, and never pins the approved address | **gap** — Triage 2×3=6 ≥ 5, not in any batch or item. See G2. | none | R3-G7b-006 |
| wallet-authority-011 | low | `requireCluster` admits the public Solana testnet in the `test` profile | filed only (triage 1×3=3 < 5) — No caller passes `testnet`. Authority gate (cluster allow-list): see G6. | filed here; no issue | — |
| wallet-authority-012 | low | wallet and provider helpers default to `solana:mainnet` | queue `prot-06-wallet-embedded-defaults` (HOLD: protected path; released one at a time (Q4)) | `prot-06`: held | — |
| wallet-authority-013 | low | the decision register is stale, and tests pin it that way | queue `gates-01-decisions-register` (HOLD: owner register wording after decisions-01 (Q9); waits for #12 fold — fix; prepared by BLOOM decisions-01 (#59, merged)) | `gates-01`: held | — |
| wallet-authority-014 | low | `selectWallet` trusts self-declared names and feature counts | queue `prot-06-wallet-embedded-defaults` (HOLD: protected path; released one at a time (Q4)) | `prot-06`: held | — |
| wallet-authority-015 | info | cost model notes | filed only (triage 1×2=2 < 5) — Planning cost estimate; no funds. | filed here; no issue | — |

### web-embed-cli (15)

| ID | Sev | Finding | Disposition | Status (8 Dec) | Open seeds |
| --- | --- | --- | --- | --- | --- |
| web-embed-cli-001 | medium | CLI human-readable output hard-codes 6 decimals | queue `cli-01-display-units-sanitize` (READY — all but route hops); queue `prot-07-jupiter-v2-binding` (HOLD: protected path; released one at a time (Q4) — route hops) | `cli-01`: bark-recon #33, open, ready-to-merge; `prot-07`: held | AUD-021, AUD-033 |
| web-embed-cli-002 | medium | Token symbol/name/URI written to the terminal unsanitised | queue `cli-01-display-units-sanitize` (READY) | `cli-01`: bark-recon #33, open, ready-to-merge | — |
| web-embed-cli-003 | medium | CLI defaults to mainnet RPC without `BARK_MAINNET_READ`; `watch` ignores `--rpc` | queue `mainnet-01-read-gating` (HOLD: waits for #11/#12 fold (Q2, Q4); `BARK_MAINNET_READ` default confirmed (Q8)) | `mainnet-01`: held | — |
| web-embed-cli-004 | medium | Missing monetary fields default to zero and render as observed | queue `prot-07-jupiter-v2-binding` (HOLD: protected path; released one at a time (Q4)) | `prot-07`: held | R3-G11-004 |
| web-embed-cli-005 | medium | PnL card treats `oversold` as final; Unrealized shows 0 with no prices | queue `pnl-01-quote-denomination` (READY) | `pnl-01`: bark-recon #28, merged | AUD-021, AUD-053 |
| web-embed-cli-006 | medium | `test:browser` is not in `npm test` or CI | **gap** — Medium, not in any batch or item. gates-02 excludes it as UI work. See G1. | none | R3-G9-002 |
| web-embed-cli-007 | low | `lateBuyerNetLamports` sign convention reversed against its documentation | filed only (triage 1×3=3 < 5) — Latent: no producer of the field exists in the repo. | filed here; no issue | — |
| web-embed-cli-008 | low | Token-page marker window drops events inside the last candle bucket | filed only (triage 2×2=4 < 5) — Token-page display; UI work comes later (7 Dec). | filed here; no issue | — |
| web-embed-cli-009 | low | Operator `status` handoff check rejects files that exist in the real tree | queue `cli-03-operator-status-handoffs` (READY) | `cli-03`: bark-recon #24, merged | — |
| web-embed-cli-010 | low | CLI HTML report drops quote identity, capture time and mint binding | filed only (triage 2×2=4 < 5) — Saved CLI report context; operator tool. Related open AUD-064. | filed here; no issue | AUD-064 |
| web-embed-cli-011 | low | CLI `parseArgs` mis-assigns flags; amounts accept hex/negatives; missing files ignored | filed only (triage 2×2=4 < 5) — Operator CLI argument handling; confusing failures, no money path. | filed here; no issue | — |
| web-embed-cli-012 | low | CLI assurance redaction `/safe\|verified/` also hides "unsafe"/"unverified" | queue `cli-01-display-units-sanitize` (READY) | `cli-01`: bark-recon #33, open, ready-to-merge | — |
| web-embed-cli-013 | info | Preview proxy self-computes digest and hard-codes profile `test` | filed only (triage 1×1=1 < 5) — Synthetic preview only; acceptable per the report. | filed here; no issue | — |
| web-embed-cli-014 | info | `reserveMarkers` stores basis points in a base-units field | filed only (triage 1×2=2 < 5) — No consumer formats the field. | filed here; no issue | — |
| web-embed-cli-015 | info | Embed tokens: unsigned framing origin, no lifetime cap, weak HMAC secret accepted | queue `embed-01-signed-framing` (READY) | `embed-01`: bark-recon #36, open, ready-to-merge | R3-G10-006 |

## 4. Findings handled in two places

Each is a deliberate split or a prepare-then-fix pair, not double work. Both parts must land before the finding is closed.

| Finding | First place | Second place |
| --- | --- | --- |
| decoders-012 | venues-01 (READY, merged #29): Jupiter v1 | prot-07 (HOLD): Jupiter v2 |
| decoders-016 | rpc-01 (READY, no changes yet): SolanaRpc/Helius | prot-08 (HOLD): WebSocket |
| server-api-004 | runner-01 (READY, merged #31): runner | server-01 (READY, #35 open): HTTP |
| server-api-005 | runner-01 (READY, merged #31): store | server-01 (READY, #35 open): HTTP |
| server-api-008 | server-01 (READY, #35 open): `no-store` | prot-01 (READY, queued): owner-bound reads |
| web-embed-cli-001 | cli-01 (READY, #33 open): all but route hops | prot-07 (HOLD): route hops |
| programs-005 | prot-10 (HOLD): offline `verifyPrefixes` | gates-02 (HOLD): CI wiring |
| community-intel-011 | honesty-01 (READY, merged #25): eval part | nowhere: the other five notes (G3) |
| gates-docs-005, wallet-authority-013, money-curve-012 | BLOOM decisions-01 (merged #59): answer map, no fence release | gates-01 (HOLD): register and fence change |

Same defect under two IDs: **execution-002 = gates-docs-001** (`scripts/validator-send.mjs`). FIX-PLAN puts both in rf-execution as one fix. Related root causes under different IDs: wallet-authority-001 (rf-programs-wallet), money-curve-012 (gates-01) and money-ledger-015 (no action) all describe the unset `BARK_FRONTIER_PROFILE` defaulting to `test`; community-intel-001, server-api-002 and server-api-010 all describe the lexical filter.

## 5. Gaps for Charlie

Named only. No work was invented for them.

| # | Findings | Gap | Decision needed |
| --- | --- | --- | --- |
| G1 | web-embed-cli-006 (medium) | In no batch or item. FIX-PLAN deferred it (root `package.json`); gates-02 excludes it as UI work. It is a medium, so it is not filed under the triage rule. | Keep it deferred to the UI phase (UI comes later, 7 Dec 16:44), or queue a CI item after #11 is folded. |
| G2 | wallet-authority-010 (low) | Triage 2×3=6 ≥ 5 and in no item. `loadDevnetSigner` resolves `solana` from `PATH` with the key open, and never pins the approved address `FFJ3…pv` that owner decision 3 requires. The capped-wallet devnet rehearsal (devnet-01/02, Q13) makes this path likely to run. rf-programs-wallet (#20) owns `keys.ts` but does not list this finding. | Whether to queue it (Fable, protected path) before devnet-02 runs. |
| G3 | community-intel-011 (info), non-eval notes | honesty-01 fixed the eval part only. Global retry/occurrence capacity, heuristic holds with no release path, re-imposition after an overturned appeal, and one-sided follow are in no item. | None now; recorded here as filed only (1×2=2). The moderation notes touch Q07 appeal rights if they are reopened. |
| G4 | decoders-014 (medium), decoders-016 SolanaRpc/Helius part (low), decoders-017 (low) | Queued in rpc-01, but the run stopped with no commits: hiding the endpoint changes the generated `docs/privacy-data-map.md` and `docs/review/attack-surface.md` (open PRs #11/#12) and `packages/venues/test/providers.test.ts`, which are outside its areas. The implementer recommends a split. | Split (release the write-method allow-list and strict replies now, hold the private endpoint until #11/#12 fold) or widen the item's areas. |
| G5 | decoders-024 (info) | Asks whether owner decision 6's Meteora DBC hold covers the MIT IDL excerpts in `packages/bags/idl/`. Not a code defect. | Ask the legal team (6 Dec #10) to confirm the excerpts are outside the hold. |
| G6 | execution-011, money-ledger-011, wallet-authority-005, wallet-authority-011, gates-docs-007 (all low) | Filed only by score (each < 5), but each sits on a money, authority or security invariant, which the triage rule says overrides the score. wallet-authority-011: rf-programs-wallet (#20) edits `cluster.ts` but keeps the `testnet` branch. | Whether any of these should be queued despite the score. |
| G7 | server-api-010 (low), money-ledger-015 (info) | Named in no batch or item. server-api-010 is already fixed on trunk by rf-lexical-filter (verified at `f4209ac0`). money-ledger-015 shares its root cause with wallet-authority-001 (rf-programs-wallet, #20 still blocked in review). | None; confirm they close with those batches. |

Also open at the batch level (status, not a disposition gap): rf-programs-wallet (#20) and rf-venue-quotes (#18) are still blocking after two fix rounds and need Charlie's call; rf-messaging-gates has not started (it waits for rf-execution, #21, which shares `packages/execution/`).

## 6. bark-recon open audit registers

Summarised by count and status at `f4209ac0`; not copied. Both registers are generated (`scripts/audit-status.mjs`, `scripts/r3-audit-status.mjs`).

### `docs/audit/OPEN.md` (wave-2 AUD findings still unresolved)

| Severity | partial | frontier | open | Total |
| --- | ---: | ---: | ---: | ---: |
| medium | 12 | 3 | 0 | 15 |
| low | 5 | 1 | 1 | 7 |
| info | 0 | 0 | 1 | 1 |
| **Total** | **17** | **4** | **2** | **23** |

21 of 23 are named as a related seed by a Claude finding. Not referenced: AUD-016, AUD-183 (AUD-016 is the F17 keeper-input item Charlie kept on 4 Dec).

### `docs/audit/R3-OPEN.md` (round-3 and F13 findings)

The register lists 73 findings: 23 closed by model review, 1 reopened, 49 other unresolved. The 50 unresolved rows:

| Severity | open | reopened | fixed, pending independent review | Total |
| --- | ---: | ---: | ---: | ---: |
| high | 3 | 0 | 1 | 4 |
| medium | 37 | 1 | 4 | 42 |
| low | 3 | 0 | 1 | 4 |
| **Total** | **43** | **1** | **6** | **50** |

35 of 50 are named as a related seed by a Claude finding. Not referenced: R3-G3-001, R3-G3-002, R3-G3-003, R3-G4-003, R3-G5-003, R3-G5-005, R3-G7a-002, R3-G7a-004, R3-G8-002, R3-G8-004, R3-G10-003, R3-G11-003, R3-RECON-002, R3-RECON-004, R3-RECON-006.

### Related seeds

Unresolved register items that a Claude finding names. Closing the Claude finding does not close the seed: the registers need their own status change and, where stated, independent review.

| Seed | Register status | Claude findings |
| --- | --- | --- |
| AUD-021 | OPEN.md, medium, partial | decoders-004, decoders-005, decoders-021, money-curve-004, server-api-004, server-api-006, web-embed-cli-001, web-embed-cli-005 |
| AUD-033 | OPEN.md, medium, partial | web-embed-cli-001 |
| AUD-053 | OPEN.md, medium, partial | money-curve-004, web-embed-cli-005 |
| AUD-054 | OPEN.md, medium, partial | money-curve-004, server-api-006 |
| AUD-064 | OPEN.md, medium, partial | decoders-005, server-api-004, web-embed-cli-010 |
| AUD-006 | OPEN.md, medium, partial | execution-001, execution-006, execution-010 |
| AUD-029 | OPEN.md, medium, frontier | wallet-authority-008 |
| AUD-041 | OPEN.md, medium, partial | execution-018 |
| AUD-042 | OPEN.md, medium, partial | execution-018 |
| AUD-043 | OPEN.md, medium, frontier | execution-015 |
| AUD-044 | OPEN.md, medium, partial | execution-015 |
| AUD-047 | OPEN.md, medium, partial | execution-003 |
| AUD-049 | OPEN.md, medium, partial | decoders-014, decoders-018 |
| AUD-050 | OPEN.md, medium, partial | money-curve-001, money-curve-008, money-curve-012 |
| AUD-068 | OPEN.md, low, partial | decoders-001, decoders-022 |
| AUD-071 | OPEN.md, low, partial | decoders-015 |
| AUD-113 | OPEN.md, low, partial | decoders-016 |
| AUD-105 | OPEN.md, low, partial | money-curve-005, money-curve-014 |
| AUD-114 | OPEN.md, low, open | gates-docs-006 |
| AUD-184 | OPEN.md, low, frontier | wallet-authority-008 |
| AUD-126 | OPEN.md, info, open | server-api-009 |
| R3-G2-002 | R3-OPEN.md, medium, open | money-curve-002, money-curve-015 |
| R3-G3-004 | R3-OPEN.md, medium, open | money-curve-001, money-curve-015 |
| R3-G4-001 | R3-OPEN.md, medium, open | money-ledger-011 |
| R3-G4-002 | R3-OPEN.md, medium, open | money-ledger-008, money-ledger-009 |
| R3-G4-004 | R3-OPEN.md, medium, open | programs-011 |
| R3-G5-001 | R3-OPEN.md, medium, open | money-ledger-011 |
| R3-G5-002 | R3-OPEN.md, medium, open | money-ledger-001, money-ledger-003, money-ledger-010 |
| R3-G5-004 | R3-OPEN.md, medium, open | money-ledger-002, money-ledger-006 |
| R3-G7a-001 | R3-OPEN.md, medium, open | decoders-024 |
| R3-G7a-003 | R3-OPEN.md, medium, open | money-curve-015 |
| R3-G7b-001 | R3-OPEN.md, medium, open | programs-001, programs-005 |
| R3-G7b-002 | R3-OPEN.md, medium, open | programs-003, programs-005, programs-007, programs-008 |
| R3-G7b-003 | R3-OPEN.md, medium, open | programs-004, programs-009, programs-010 |
| R3-G7b-004 | R3-OPEN.md, medium, open | money-ledger-007 |
| R3-G7b-005 | R3-OPEN.md, medium, open | programs-003 |
| R3-G7b-006 | R3-OPEN.md, medium, open | programs-004, programs-006, wallet-authority-010 |
| R3-G8-001 | R3-OPEN.md, medium, open | wallet-authority-002 |
| R3-G8-003 | R3-OPEN.md, medium, open | money-ledger-005, programs-001, programs-002, programs-005, programs-012 |
| R3-G9-002 | R3-OPEN.md, medium, reopened | web-embed-cli-006 |
| R3-G10-001 | R3-OPEN.md, medium, open | wallet-authority-001 |
| R3-G10-002 | R3-OPEN.md, high, open | community-intel-006 |
| R3-G10-004 | R3-OPEN.md, high, open | money-curve-012 |
| R3-G10-005 | R3-OPEN.md, medium, open | money-ledger-015, wallet-authority-001 |
| R3-G10-006 | R3-OPEN.md, medium, open | web-embed-cli-015 |
| R3-G11-001 | R3-OPEN.md, medium, open | execution-001, execution-005, execution-018 |
| R3-G11-002 | R3-OPEN.md, medium, open | execution-003, execution-011 |
| R3-G11-004 | R3-OPEN.md, medium, open | decoders-012, execution-007, money-curve-013, web-embed-cli-004 |
| R3-G11-005 | R3-OPEN.md, medium, open | money-curve-010 |
| R3-G11-006 | R3-OPEN.md, low, open | wallet-authority-008 |
| R3-G11-007 | R3-OPEN.md, low, open | money-curve-005, money-curve-014 |
| R3-G11-008 | R3-OPEN.md, low, open | money-curve-009 |
| R3-G11-009 | R3-OPEN.md, medium, open | execution-016 |
| R3-RECON-001 | R3-OPEN.md, high, fixed, pending independent review | gates-docs-003, gates-docs-009 |
| R3-RECON-003 | R3-OPEN.md, medium, fixed, pending independent review | execution-002, gates-docs-004 |
| R3-RECON-005 | R3-OPEN.md, medium, fixed, pending independent review | execution-002, gates-docs-004, money-ledger-004 |

Claude findings also name seeds that are in neither unresolved list (closed there, or never listed): R3-G2-001, AUD-009, AUD-040, AUD-046, AUD-052, AUD-060, AUD-086, AUD-099, AUD-101, AUD-104, AUD-110, AUD-111, AUD-112, AUD-149, AUD-158, AUD-159, AUD-160, R3-G9-003 to R3-G9-006.

## 7. Evidence

- Findings extracted from the 10 reports at `ac91d411`; per-report counts in section 1 equal `grep -c "^### CLAUDE-"`.
- Total 148: rf batch 43, rf batch (implicit) 1, queue READY 32, queue READY + HOLD (split) 3, queue HOLD 36, filed only 25, no action 6, gap 2. Gaps: 7 entries (G1–G7).
- Register only; no GitHub Issues created; no code changed. Nothing in bark-recon, the queue files or the context pack was edited.
