# S101 — Public devnet corpus capture run

Date: 2026-12-06 (UTC capture times). Starting HEAD `46c2e8e`,
`frontier/round3b-2026-12`, clean at entry. The runner owns the commit,
push and post-commit verification.

Disposition: pass-with-limitations — 423 real devnet observations validated offline; four histories stopped on repeated failures, Git admission remains blocked by the unchanged secret scan and third-party permission, and the size gate passes.

## Steps and evidence

1. **Opt-in (done):** verified `BARK_CAPTURE_ENABLED=1` and
   `BARK_RPC_URL` naming `https://api.devnet.solana.com/` (configured
   without the optional trailing slash) at entry; `BARK_MAINNET_READ`
   absent. Only the pinned public devnet root, finalized read methods
   `getSignaturesForAddress` and `getTransaction` (jsonParsed/base64),
   no keys, credentials, wallets, SOL, signing, sending, simulation
   or mainnet calls. Live environment availability cannot have a
   deterministic failing-first test. Existing offline controls:
   `discovery refuses disabled or missing opt-in, unsuitable endpoint, and invalid flags before RPC`
   and `capture refuses without exact opt-in and a public HTTPS endpoint`
   in `scripts/discover-tx.synthetic.test.mjs` and
   `scripts/capture-tx.synthetic.test.mjs`.
2. **Discovery (partial, blocked per program):** issued
   `node scripts/discover-tx.mjs --cluster devnet --program <documented-id> --limit 1000`
   sequentially for every candidate in the corpus guide. Each initial run
   ended exit 1. Between initial attempts waited 15 seconds; resumed
   sequentially with each last completed cursor and the remaining
   allowance to 1,000 (or retried the head if none was completed).
   A temporary outside-repository runner imported the unchanged
   `runDiscovery` with its ordinary wait and sanitized HTTP/result-type
   diagnostics; a final retry used 1,300 ms instead of the tool's minimum
   500 ms between RPC calls and 30-second backoff between programs.
   No retry skipped a failed row, used another host, or changed the
   capture/validation contract. The final attempt also replayed the last
   in-memory responses through capture validation for diagnostics without
   additional RPCs. Only sanitized diagnostic summaries were retained in
   this handoff. All three attempts ended exit 1 for all four programs;
   each program remained well below the two-hour bound. Initial attempts
   07:20:43–07:21:47 UTC, first retries 07:22:08–07:23:52,
   slower retries 07:24:12–07:43:29. Final record capture interval
   07:20:44.708–07:43:27.802 UTC.

   | Candidate | Initial records | First resume | Slower resume | Total | Terminal observation |
   | --- | ---: | ---: | ---: | ---: | --- |
   | DBC | 3 | 0 | 0 | 3 | Listing HTTP 200 and both views HTTP 200 objects; repeated strict observation rejection, including in-memory capture replay |
   | DAMM v2 | 6 | 5 | 304 | 315 | First resume HTTP 429; slower resume ended HTTP 200 JSON-RPC error on getTransaction |
   | LaunchLab | 0 | 0 | 0 | 0 retained | Repeated HTTP 200 JSON-RPC error on first getTransaction; empty manifest is not historical coverage |
   | CPMM | 6 | 5 | 94 | 105 | First resume HTTP 429; slower resume ended HTTP 200 JSON-RPC error on getTransaction |

   All four IDs were documented and probed. Live payload availability and
   the changing public head cannot be reproducibly failed first; the
   existing deterministic controls are `discovery paginates finalized list using before, limits rows, and throttles all RPCs`,
   `partial discovery failure preserves records for no-clobber resume`,
   `discovery refuses malformed or repeated pagination entries without spinning`
   in `scripts/discover-tx.synthetic.test.mjs`, and
   `catalog covers only the four pinned documented devnet candidates`
   in `scripts/devnet-programs.synthetic.test.mjs`.

blocked: Meteora DBC — three distinct records retained; the same resume boundary rejected both HTTP-successful views, even on offline capture replay. Requires consistent, admissible dual-view/metadata observations at the failed cursor, not a relaxed validator.
blocked: Meteora DAMM v2 — 315 retained records; rate-limit retry progressed with slower pacing but the next transaction ultimately returned a JSON-RPC error. Requires a permitted public devnet endpoint serving valid dual views for the unresolved cursor.
blocked: Raydium LaunchLab — no transaction observations retained after repeated JSON-RPC getTransaction errors; needs a reachable, documented public devnet observation with both admissible views.
blocked: Raydium CPMM — 105 retained records; rate-limit retry progressed with slower pacing but the next transaction returned a JSON-RPC error. Requires admissible dual views at that cursor.

3. **Validate (completed checks; admission blocked):**
   `node scripts/check-recorded-fixtures.mjs` exited 0 with 423 recorded
   fixtures while the corpus was present. Independently read all four
   manifests via `readProgramCorpus`, traversed every wrapper, recomputed
   class tallies and slot bounds, counted unique signature references
   (423 total/423 distinct, zero duplicates within and across programs),
   verified every wrapper, nested fixture and manifest has
   `recorded: true, synthetic: false`, with the devnet read-only profile.
   One create, 422 unknown, no positive buy/sell/migrate or failed
   labels in the retained samples. No provider integers or historical
   raw account hashes in any of the 423. Global observed slots
   530009823–530026433; per-program slots in
   [recorded-corpus.md](../recorded-corpus.md#capture-count-versus-f2-thresholds).
   Exact file byte count, including four manifests: 4,384,998.
   The **actual** unchanged `node scripts/secret-scan.mjs --check`
   exited 1 with 893 base58-shaped findings, all in the new corpus.
   Scoped line-type review found 846 typed public signature references,
   44 typed digest-field occurrences and 3 omitted-payload digest
   marker occurrences, no other line type or finding kind; not a
   proof of secret absence or permission. No scanner exception,
   reformatting, weakening or bypass introduced. The private repo
   policy requires reviewed exact-line admission and third-party
   association/redistribution permission before commitment; the
   runner independently rejects key-shaped material. Moved the
   intact, manifest-bound capture into a restricted local temporary
   hold at `/tmp/bark-s101/held/fixtures/recorded/devnet/`
   with manifest checksums in `/tmp/bark-s101/held/manifest-sha256.txt`.
   Not a committed corpus, published release or durable retention
   promise; temporary workspace may be cleaned up. Explicit checker
   rerun over the held manifest paths also exited 0 (423 records).
   Default in-tree gate now reports 0 files, which is absence of admitted
   evidence, not zero historical executions. No raw signatures, RPC
   bodies or unapproved evidence included in the commit.

   Existing controls in `scripts/recorded-corpus.synthetic.test.mjs`:
   `manifest is deterministic, lists signatures once and derives exact counts, slot range and capture time`,
   `record validates class, closed field schema, devnet provenance and wrapper hash independently`,
   `manifest gate diagnoses stale totals, slot range, times, record hashes, or missing and orphan files`,
   and `gate rejects duplicate raw JSON keys, unknown or suspicious fields, and invalid manifest ordering`.
   The actual corpus is a live observation, not a reproducible
   failing-first fixture; the actual secret scan rejection is retained
   rather than changing the scanner to pass it.

blocked: Git admission of the real corpus — require independent scoped line-by-line observation/secret review and runner acceptance of public references/digests, plus documented data permission; no automatic exceptions or format changes.
decision-needed: Q05 What third-party association, retention and redistribution scope may the owner/counsel authorize for these actual public devnet observations, including private repository/admissible artifact retention?

4. **Counts and limitations (done):** revised
   [recorded-corpus.md](../recorded-corpus.md) with measured per-class
   counts, slot ranges, explicit partial capture and no committed
   corpus, comparisons to F2 §5a floors (100 final fills, 20 migrations,
   30 negatives per selected path), and third-party limitation.
   The LaunchLab empty manifest means no retained observations, not
   zero chain activity; DBC/DAMM/CPMM swaps remain direction unknown.
   No threshold established. As a cross-check with the unchanged
   F15 intake, ran
   `BARK_FRONTIER_PROFILE=test node scripts/frontier/f15-calibration.synthetic.mjs`
   while the real files were present: recorded/non-synthetic devnet
   intake 318 DBC–DAMM and 105 LaunchLab–CPMM candidates, both
   unqualified, zero admitted in both; four separate synthetic/test
   cohorts only. Existing `F2 inventory distinguishes missing, partial and manifest-verified empty directories`
   in `scripts/frontier/recorded-inventory.synthetic.test.mjs`
   and `only LaunchLab has directional action witnesses` in
   `scripts/devnet-programs.synthetic.test.mjs` cover unknown/status
   distinctions. Documentary reporting of live measured counts has
   no standalone deterministic failing-first test; checked against
   parsed manifests and independent aggregate recomputation above.

blocked: F2/F6/F15 native qualification — require matched permitted executions and prestate/intent, pinned deployments and selected configurations, independent provider integer and runtime evidence (including final-fill/migration/negative floor coverage and independently checked F15 held-out calibration); public third-party records cannot establish these.

5. **Size budget (done):** `scripts/check-recorded-fixtures.mjs`'s
   no-argument aggregate gate now counts every logical file byte under
   `fixtures/recorded/devnet/`, including direct fixtures, all
   program wrappers and manifests, before record parsing; rejects
   totals at or above 50,000,000 bytes, including whitespace.
   No per-file/schema/entry check removed. Added regression
   `aggregate validator enforces the strict 50 MB devnet budget across records and program manifests`
   in `scripts/recorded-corpus.synthetic.test.mjs`: individually valid
   bounded files across two program directories at 49,999,999 bytes
   pass, at 50,000,000 and 50,000,001 bytes reject.
   **Failing first:** new regression failed on the original checker
   (exact-limit status 0 instead of required 1). After implementation
   passes; all recorded-fixture script selftests pass. Tests are offline,
   disposable, synthetic inputs; existing aggregate gate and selftest
   entries already wire these commands into `npm run check`.
   The guide specifies manifest-bound, checksum-documented,
   permission-reviewed external release artifacts for oversized
   captures; no publication made and no limit exception added.

## Files and disposition

- `scripts/check-recorded-fixtures.mjs`,
  `scripts/recorded-corpus.synthetic.test.mjs` (size gate and regression).
- `docs/recorded-corpus.md`, `docs/verification.json` and generated
  `docs/verification.md`; this handoff and generated handoff index.
- Regenerated/check-verified package tables, counts, frontier TODOs,
  frontier status and audit registers; unchanged where inputs are
  unchanged. Privacy data map and review surface checks are unchanged.

No existing test expectation changed; no new workspace runtime
dependency, protected region, package or program change, sign/send,
funding or money-path enablement. No new audit ID assigned; zero new
closures. F2/F6/F15, R3-G11-009 and existing TODOs remain open.
No owner question inferred or closed. No qualified deployment, native
parity, F15 pause-layout or independent release approval asserted.

## Verification

Baseline from S100. Counts shown as registered / pass / TODO / fail;
system suite included in workspace totals; recorded fixture script
selftests separate.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 3979 / 3845 / 134 / 0 | 3979 / 3845 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Recorded fixture script selftests | 55 / 51 / 4 / 0 | 56 / 52 / 4 / 0 |

Full check: `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check`.
Fetch omitted per read-only Git runner override. No Git writes attempted.

First full check passed install, build, typecheck, workspace/system
tests, E2E, and aggregate gates through privacy; the aggregate selftest
then failed the URL inventory because the documented endpoint's
backtick was parsed as part of a hostname when no trailing slash was
present. Corrected the documentation to show the equivalent public root
with the optional slash, explicitly retaining the actual configured
value's distinction. The unchanged URL inventory now passes. No gate
or test was weakened.

**Final full verification: exit 0** (499 seconds, Node v22.23.5).
Install, build, typecheck, workspace 3979/3845/134/0, system 76/76/0/0,
offline E2E 19/19 and all 65 aggregate gates passed, including secret
scan on the final admitted tree, recorded fixture selftests, and the
repeated system/workspace suites. No test skips or cancellations.
The temporary held corpus remains outside the admitted tree; its
earlier scan rejection is not superseded by the final green tree scan.
