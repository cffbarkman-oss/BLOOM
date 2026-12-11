# Claude review: community-intel

- **Slice:** `community-intel`
- **Scope:** `packages/{market, market-intel, labels, wallet-tracking, eval, evidence, community, support, project, integration}`
- **Model and effort:** `sonnet` / `high`
- **Head:** `74c3c9a5`
- **Date:** 2026-12-07
- **Same-model review (Claude), fresh session; not an independent or human audit.**

## Summary

No money execution, signing, network fetch or mainnet path was found in the scoped source; support payment calls refuse.
The most serious defect: the evidence package's word filter also screens on-chain addresses, so a token creator can pick an address that removes evidence about their own token.
Other issues: an empty risk assessment reads as "low", the link hold is easy to evade, the seed-phrase screen misses numbered lists, and listing moderation has no correction path (owner decision 12).
Most surfaces here are synthetic and test-profile only, so none of this is known to affect real users today. Severity is judged as if the code is carried into the product.
Existing tests in all ten packages pass; the non-passing entries are labelled `todo` placeholders.

| critical | high | medium | low | info |
| --- | --- | --- | --- | --- |
| 0 | 1 | 4 | 4 | 2 |

## Findings

### CLAUDE-community-intel-001: an address that spells "safe" or "scam" removes the evidence about it

**Fix status:** fixed in bark-recon #26.

- **Severity:** high
- **Location:** `packages/evidence/src/evidence.ts:47-55`, `packages/evidence/src/bundle.ts:79-80`, `packages/evidence/src/holders.ts:113`, `packages/server/src/routes/intel/read.ts:10-24`, `packages/market/src/views.ts:89`
- **What is wrong:** `FORBIDDEN = /safe|clean|trusted|scam/i` is meant to stop Bark's own wording from rating a token. `copyNeutral` applies it to every string, including mints, wallet and token-account addresses, pool IDs and project IDs. These are chosen by outside parties.
- **Evidence:**
  - One holder account whose address contains `SaFe` turns the whole `projection.holderDistribution` entry into `unavailable`, including a 99% holder.
  - A mint containing it makes `createEvidenceBundle` throw `Text omitted by evidence policy`, so `MarketService.evidence` fails for that token.
  - The intel HTTP route rejects such a mint with `bad_request` (`validId`), and `checked()` throws if any address in the response matches.
  - By reading: developer history goes `unavailable` the same way when one displayed prior mint matches.
- **Impact:** Anyone who controls an address can suppress concentration, history and risk evidence about their token. Grinding a four-letter base58 substring is cheap. It also happens by accident (my estimate: about 1 random address in 9,000). The result shows as missing rather than safe, but adverse evidence is hidden on demand.
- **Suggested fix:** Apply the lexical filter only to human-readable text that Bark or a source authors (method names, claims, limitations). Validate identifiers by their own format and pass them through unfiltered, including in the server's response backstop.
- **Related seeds:** none
- **Test:** `review-tests/community-intel/CLAUDE-community-intel-001.review.test.mjs`
  - Command: `node --test review-tests/community-intel/CLAUDE-community-intel-001.review.test.mjs`
  - Result: 1 pass (control), 2 fail. Key lines: `not ok 2 - a 99% holder is still reported when its account address spells 'SaFe'` / `concentration evidence was suppressed by the holder's own address`; `not ok 3 ... error: 'Text omitted by evidence policy'`.

### CLAUDE-community-intel-002: no evidence scores as "low" risk

**Fix status:** partly fixed in bark-recon #26 (a missing top-10 share no longer scores 0%); `assessRisk({})` still scores low, and a creator with zero launches still gets a severity-0 creator history factor (`packages/market-intel/src/risk.ts:113-128`), open.

- **Severity:** medium
- **Location:** `packages/market-intel/src/risk.ts:80-81`, `packages/market-intel/src/risk.ts:164-165`, `packages/market-intel/src/dev.ts:102`
- **What is wrong:** With no inputs, `assessRisk` returns a benign verdict. A missing top-10 share is read as 0%. A creator with no known launches gets collapse rate 0, which is scored as a clean history.
- **Evidence:** `assessRisk({})` returns `{"score":0,"level":"low","factors":[]}`. `assessRisk({ dev: buildDevProfile("w", []) })` returns `level: "low"` with `"0 of 0 prior launches collapsed"`, severity 0, weight 0.2. In a partial assessment that zero also pulls the weighted score down.
- **Impact:** Breaks "missing evidence never implies safety". I found no in-repo caller that displays `level` or `score`: the evidence adapter drops both. Any new consumer of this exported function would get it wrong, which is why this is not rated high.
- **Suggested fix:** Return an explicit unknown level and null score when there are no factors. Omit the concentration factor when the share is absent, and omit the creator factor when there are zero launches.
- **Related seeds:** none
- **Test:** not required

### CLAUDE-community-intel-003: the link hold is bypassed by markup, invisible characters or a bare domain

**Fix status:** fixed in bark-recon #26.

- **Severity:** medium
- **Location:** `packages/community/src/policy.ts:96-100`, `packages/community/src/sanitize.ts:8`
- **What is wrong:** The default content policy tests each markup node separately for `http(s)://` or `www.`. A URL split by emphasis markers never appears whole in one node. Zero-width space and soft hyphen are not in `unsafeText`.
- **Evidence:** `conservativeContentDecision(sanitize(x))` holds `https://evil.example/claim` but allows all of: `ht*tp*s://evil.example/claim`, `ww**w**.evil.example/claim`, `h\u200bttps://evil.example/claim`, `h\u00adttps://evil.example`, `go to evil.example/claim now`.
- **Impact:** Phishing and wallet-draining links (decision 18's first item) pass the default hold. A renderer that joins nodes shows the URL intact.
- **Suggested fix:** Test the joined visible text after removing default-ignorable characters, and treat domain-with-path patterns as URL-like. Add the split and invisible-character cases to the tests.
- **Related seeds:** none
- **Test:** not required

### CLAUDE-community-intel-004: owner decision 12's material-error correction is not implemented

**Fix status:** partly fixed in bark-recon #26 (library-only `ListingWorkflow.correct`); it denies unless a host supplies `materialErrorCorrector`, nothing outside `packages/market` wires one in, there is no HTTP route, and the legacy `ListingService` still refuses to reopen a delisting, open.

- **Severity:** medium
- **Location:** `packages/market/src/listing-workflow.ts:9-18`, `packages/market/src/listing-workflow.ts:339`, `packages/market/src/listing-workflow.ts:372`, `packages/market/src/listing.ts:114`
- **What is wrong:** Decision 12 (6 Dec) gives listing moderation one free independent appeal **plus** material-error correction. Here an appeal can only return to `rejected` or `removed`. `reconsideration-requested` has no follow-on transition. `submit` conflicts on any existing id, project or asset, and the legacy service refuses to reopen a delisting.
- **Evidence:** The source comment says "An appeal cannot restore a listing", and the transition table has `appealed: ["rejected", "removed"]`.
- **Impact:** A listing removed in error can never be restored, even after a successful reconsideration. The code still marks this policy as `policy-pending (Q07)`, so it does not reflect the decision.
- **Suggested fix:** Add a separately authorised, evidenced correction transition that can restore a listing without consuming the appeal. Keep history append-only.
- **Related seeds:** none
- **Test:** not required

### CLAUDE-community-intel-005: the support secret screen accepts numbered or comma-separated seed phrases

**Fix status:** partly fixed in bark-recon #26 (list-form seed phrases detected); a pasted transaction signature or address, and any twelve plain words, are still rejected (`packages/support/src/secrets.ts:9`, `:42`), open.

- **Severity:** medium
- **Location:** `packages/support/src/secrets.ts:9`, `packages/support/src/secrets.ts:18-35`, `packages/support/src/case.ts:184`
- **What is wrong:** `WORD_RUN` needs twelve words separated only by whitespace.
- **Evidence:** For twelve wordlist words, `detectSecret` is `true` when space-separated but `false` when comma-separated or written as `1. abandon\n2. ability\n...`. `assertNoSecrets` accepts the numbered form.
- **Impact:** Wallets commonly show recovery phrases as numbered lists. A user pasting one into a support case gets it stored in the append-only journal, which has no deletion path. The function documents that it can miss secrets, but this miss is a common format. The opposite error also matters: any 12 words without punctuation, and any transaction signature or address, is rejected, so a user cannot quote a signature in an "outcome unknown" case.
- **Suggested fix:** Strip list numbering and punctuation separators before the word-run check, ideally matching against the public wordlist to cut prose false positives. Give signatures and addresses a typed reference field.
- **Related seeds:** none
- **Test:** not required

### CLAUDE-community-intel-006: listing-derived market reads do not consult the compliance gate

- **Severity:** low (partly uncertain: may be intended)
- **Location:** `packages/market/src/service.ts:208-214`, `packages/market/src/service.ts:362-367`, `packages/market/src/service.ts:414-451`, `packages/server/src/routes/market/http.ts:326-332`, `packages/server/src/routes/market/http.ts:354-358`
- **What is wrong:** Search and discovery deny outside the test profile. `candles` relies on `isListed`, whose legacy branch never calls `reconCompliance`, and `project`, `holders` and `evidence` return listing status with no hook.
- **Evidence:** Code reading. `packages/server/test/market-policy.synthetic.test.ts` expects project reads to pass through to the service in non-test profiles, and the comment at `service.ts:218` treats raw research reads as outside publication. Candles gated on "listed" and the listing notice are harder to call raw research.
- **Impact:** A stored legacy "listed" record still serves listed-only data in a non-test deployment.
- **Suggested fix:** Decide and document which reads are publication. Gate candles and listing status on the same check as search.
- **Related seeds:** R3-G10-002
- **Test:** not required

### CLAUDE-community-intel-007: the word "constructor" turns sentiment into NaN

**Fix status:** fixed in bark-recon #30.

- **Severity:** low
- **Location:** `packages/market-intel/src/sentiment.ts:45-54`
- **What is wrong:** `word in POSITIVE` also matches inherited object properties.
- **Evidence:** `scorePost("constructor").score` is `NaN`. One such post makes `aggregateSentiment(...).score` `NaN`.
- **Impact:** A single author can destroy the aggregate for a token. The CLI sentiment command is a direct consumer; the evidence adapter would mark it unavailable.
- **Suggested fix:** Use `Object.hasOwn` or a `Map`.
- **Related seeds:** none
- **Test:** not required

### CLAUDE-community-intel-008: lookalike-domain check compares the wrong label for subdomain references

**Fix status:** fixed in bark-recon #30.

- **Severity:** low
- **Location:** `packages/community/src/abuse.ts:230-243`
- **What is wrong:** The brand label is taken as `reference[0]`, which for `app.bark.fi` is `app`.
- **Evidence:** With `protectedHosts: ["app.bark.fi"]` (test profile), `barkk.fi` and `bark-claim.fi` give no reasons, while `app.unrelated.org` is flagged `lookalike-domain`. With `["bark.fi"]`, `barkk.fi` is flagged.
- **Impact:** Brand lookalikes are missed and unrelated hosts are held.
- **Suggested fix:** Require the registrable label to be supplied explicitly, or compare the label before the suffix.
- **Related seeds:** none
- **Test:** not required

### CLAUDE-community-intel-009: token name and symbol accept zero-width and bidirectional controls

**Fix status:** partly fixed in bark-recon #22 (zero-width, bidi and variation-selector controls are rejected in name and symbol); the soft hyphen U+00AD and other default-ignorable characters still pass, and there is no length limit (`packages/project/src/validate.ts:15`, `:94`), open.

- **Severity:** low
- **Location:** `packages/project/src/validate.ts:89-95`, `packages/project/src/validate.ts:264-266`
- **What is wrong:** `plainText` blocks markup and some control characters only. Community text rejects bidi overrides; project identity does not.
- **Evidence:** `validateProjectConfig` returns no issues for name `Bon\u200bk\u202e` and symbol `BO\u200bNK`.
- **Impact:** Visual impersonation in identity disclosures (decision 18). The only in-repo callers found are harness fixtures.
- **Suggested fix:** Reject default-ignorable and bidi control characters in name and symbol, and set length limits.
- **Related seeds:** none
- **Test:** not required

### CLAUDE-community-intel-010: the integration graduation marker is a constant the test then asserts

- **Severity:** info
- **Location:** `packages/integration/src/scenario.ts:329-331`, `packages/integration/test/migration.test.ts`
- **What is wrong:** `runMigrationScenario` hard-codes `markers`, and the test asserts that literal. The comment says the scenario "proves the marker travels with the series", but nothing derives or carries it.
- **Evidence:** The array is a local literal that touches neither the store nor the candles.
- **Impact:** Those three assertions cannot fail through any seam regression. `transaction()` also ignores its `side` and `price` arguments.
- **Suggested fix:** Derive the marker from a decoded create-pool event, or remove the claim.
- **Related seeds:** none
- **Test:** not required

### CLAUDE-community-intel-011: smaller observations

**Fix status:** partly fixed in bark-recon #25 (eval part only); the other notes are open.

- **Severity:** info
- **Location and notes** (code reading, not separately reproduced):
  - `packages/wallet-tracking/src/store.ts:15`, `:184`, `:353`: retry-key and occurrence capacity is global, so one principal can exhaust it for everyone.
  - `packages/eval/src/metrics.ts:85`: `brierScore([])` returns 0, a perfect score for no data.
  - `packages/eval/src/scoring.ts:40`: any unexpected verdict value is counted as a true negative.
  - `packages/community/src/moderation.ts:262-270`: heuristic abuse holds have no release path; appeals stay pending (documented, Q07).
  - `packages/community/src/moderation-rules.ts:71-77`: after an appeal overturns an action, a new action with a new id can re-impose it at once.
  - Social follow is one-sided, so `followers` visibility is open to anyone who chooses to follow.
- **Impact:** Minor, mostly relevant before any real deployment.
- **Suggested fix:** Per-principal quotas; null for empty metrics; reject unknown verdicts; define re-imposition and follower approval rules.
- **Related seeds:** none
- **Test:** not required

## Seed status

| Id | Status | Evidence |
| --- | --- | --- |
| R3-G10-002 | still open (partly addressed) | `requireReconCompliance` hooks now exist in market listing, workflow, search and service and across community posting, queries and social. Gaps remain (finding 006). No evidence of cache withdrawal or independent approval. |
| R3-G10-003 | undetermined | Mainly server and worker paths outside scope. The synthetic retention workspace in support is gated. |
| R3-G10-006 | still open | `packages/support/src/workspace.ts` and `export.ts` have no compliance hook. Other channels it names are outside scope. |
| R3-G10-001, -004, -005 | undetermined | Outside this slice; not assessed. |
| R3-G11-002 | still open | `packages/integration/src/scenario.ts` still calls `tick` with no price-age, denomination or ordering evidence. |
| R3-G11-003 | undetermined | `scripts/e2e.mjs` is outside this slice. |
| AUD-064 | still open (recorded partial) | Library metrics order by block time and flag `orderUnknown`; the remaining multi-quote and coverage contract is F16. |
| AUD-021 | undetermined | Indexer side is outside scope; recorded partial. |
| AUD-003, 004 | appears fixed | Label store marks uncertain writes and recovers the newline boundary. |
| AUD-013 | appears fixed | `eval/split.ts` returns a null threshold. |
| AUD-024 | appears fixed | `eval/dataset.ts` counts trades only. |
| AUD-025 | appears fixed | Early-buyer derivation filters `side === "buy"`. |
| AUD-034, 038 | appears fixed | Unique units and one-to-one audit matching. |
| AUD-055 | appears fixed | Bundles count unique wallets. |
| AUD-056 | appears fixed | `requireTimestamp` throws on invalid times. |
| AUD-059 | appears fixed | `requireMetric` rejects invalid risk inputs. |
| AUD-061 | appears fixed | Decay is `unclear` on invalid timestamps. |
| AUD-065 | appears fixed | `usablePayload` screens event payloads. |
| AUD-080, 081, 082 | appears fixed | Wallet-tracking refresh and snapshot handling, and `decisionTime`. |
| AUD-115, 116, 117 | appears fixed | Guards present in the scoped source. |
| AUD-131 | appears fixed | Holder conservation is checked before exclusions. |
| AUD-148 | appears fixed | `labelledMints` handling present. |
| AUD-166 | appears fixed | `find` returns null. |
| AUD-167 | appears fixed | Occurrence-based dedupe. |
| AUD-010, 069, 089, 123, 134, 141, 147 | undetermined | Not listed in `OPEN.md`, so recorded as resolved; I did not re-verify each fix. `state-of-the-project.md` still names some as open or partial. |

"Appears fixed" rests on source reading plus the passing package tests, not on a fresh reproduction of each original defect.

## Coverage

**Read:** the TypeScript source of all ten scoped packages (`src/`), the market SQL and migrations, `compliance/src/recon.ts`, and the market and intel server routes where they call into this slice.

**Tests:** ran the built tests for all ten packages (all pass apart from `todo` placeholders). Test sources were only spot-checked, so I make no claim that every test asserts what its name says.

**Not covered:**
- Community SQL and migrations were not read.
- Postgres behaviour was not exercised.
- Most of `packages/server`, the CLI and `apps/web` were not reviewed.
- Evaluation datasets and published holdout numbers were not re-derived.

**Checked with no finding:** portfolio candle price and unit arithmetic (floored); holder supply conservation and exact whale threshold; support case financial resolution fails closed; support payment approval and execution refuse.
