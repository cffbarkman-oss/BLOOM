# N38 — private synthetic watchlist

This bounded change adds one private local membership set to the existing creator/trader workspace. It does not create a new app, account system, trading engine, alert, data source or financial permission. Independent acceptance is pending.

## Recovered scope and behavior

The admitted N38 frontier and the approved intelligence catalogue name Watchlist separately from saved filters. The social specification protects watchlists from implicit training/personalization. Exact source Git blobs and SHA-256 hashes are in `phase-a/launchpad/overnight/interface/WATCHLIST-EVIDENCE.json`, pinned at base `ea4802a`; later frontier additions do not rewrite that source.

- Add/remove uses the exact synthetic network and fixture identity. Night Orchard and Orchard Echo share ORCH but remain different members. No arbitrary real token address or resolver is admitted.
- The optional saved-project view is persisted, visibly separate from existing filter presets, and composed with the existing feed filter result. It is never applied by default. “Show all filtered projects” explicitly clears that view. Direct search and observed-wallet entry continue to bypass feed exclusions and retain their evidence labels.
- Missing catalogue identities remain explicit unavailable records and can be removed. The maximum-identity browser illustration is a labeled read-only projection, not fabricated persisted history.
- The field is added lazily. Original `newAppState()` digest remains `1a822dcff5efde41936a3b846a8375bb5bc4717c7aac6860d2d90ed32f955312`. A real journal produced using the frozen base reducer reopens under the new reducer with its pending trade and original bytes intact.
- Membership/view writes return a request-bound acknowledgement including the exact action/payload, original accepted application version, accepted watchlist body and digest. Duplicate retries expose the original acknowledgement and the current state separately. Stale edits reject; uncertain HTTP responses retain the exact request for recheck. No optimistic membership or generic HTTP-200 success is used.
- Watchlist updates patch only the watchlist/feed/header, leaving reviewed trade consent DOM, unsaved input, pending reservations and all other financial state intact. Existing support evidence and appearance context remain independent. A hash checks consistency, not server authentication or protection from a malicious local operator.

This remains one synthetic journal, with no real user authentication, cross-device account privacy, training connection, sharing, notification or autonomous trading. No economic, protection, settlement or production-readiness claim is made.

## Validation

Commands from the repository root:

```sh
node --test phase-a/launchpad/overnight/interface/*.test.mjs
node phase-a/launchpad/overnight/interface/watchlist-check.mjs
node phase-a/launchpad/overnight/interface/watchlist-source-check.mjs
```

87 Node tests pass, including 7 membership/model/journal/HTTP tests and 4 successor-inventory tests. Corruption controls reject altered server, transitive kernel, served SVG and historical receipt. The explicit inventory covers 58 current files and preserves 63 historical artifacts; it is not a general dependency scanner.

The new actual Chromium suite passes 9 groups: native keyboard add/remove; same-ticker identity and filter composition; search/wallet bypass and warnings; unchanged checked consent and unsaved forms; pending/unknown financial state; mismatched request/body/action and same-revision corruption rejection; HTTP-503/lost acknowledgement with exact retry; real page and server/browser restart; 390/320px and maximum unavailable-identity wrapping. All observed requests were loopback. Browser/server processes and temporary journals were closed/removed. Four original PNGs are retained in `watchlist-evidence/`. Independent review found that the original maximum-identity screenshot scrolled its projection disclosure out of view; see the correction below.

The existing appearance-handoff and archived-support Chromium suites each pass their 11 groups without rewriting their prior screenshots/results. Old model, UI, support and source receipts remain unchanged. An initial new browser assertion used unsupported filter value `include`; the existing filter validator correctly rejected it and preserved the feed. The test was corrected to the approved `exclude` value with the explicit missing-price rule, and the final suite passed. No filter policy was changed.

This is desktop/mobile browser emulation and local deterministic evidence. Native device, participant, provider, security and production qualification remain unrun.

## Source succession and integration

`WATCHLIST-EVIDENCE.json` is the current extension inventory; it preserves prior N32/N27/N23 receipts byte-for-byte. Do not run an old current-byte command and claim its historical hash still describes these changed files. After this candidate is committed, N27's existing layered checker can be run as:

```sh
node phase-a/launchpad/overnight/interface/archived-support-source-check.mjs --runtime-commit <N38-candidate> --runtime-receipt phase-a/launchpad/overnight/interface/WATCHLIST-EVIDENCE.json
```

The interface server changed only to serve the two watchlist modules and add watchlist acknowledgement data to the existing authenticated loopback action route. The coordinator must refresh the N29 assembly's exact server pin before running that combined launcher. This task does not edit the launcher manifest or weaken its guard.

All work remains within the existing nine-hour window and $0 additional authorized spend. Actual model/runtime cash usage is not measured here. No new SDK/package, provider call, signing, funds, controller work, financial qualification stage, deployment, publication or merge was performed. No fresh task is implied by this completion.


## Independent P3 correction — visible projection disclosure

The original maximum-identity PNG at `watchlist-evidence/watchlist-unavailable-max-identity-320.png` did not visibly include the projection disclosure: the old runner inserted it before the panel and then scrolled to the panel. The original image, `WATCHLIST-EVIDENCE.json`, and `WATCHLIST-CHECKS.json` remain byte-for-byte historical evidence. No claim that the old PNG displays the disclosure remains.

The corrected runner puts **“Read-only projection / not saved journal evidence”** inside the panel and asserts that the entire note is inside the 320×844 viewport before capture. `watchlist-disclosure-fix/watchlist-unavailable-max-identity-320-labelled.png` is the new image, inspected visually with its disclosure visible. Corrected captures and the rerun's nine passing browser groups are stored only in `watchlist-disclosure-fix/`. The maximum-identity vector still makes no journal write; the actual saved journal remains unchanged.

`WATCHLIST-DISCLOSURE-FIX-EVIDENCE.json` layers the corrected checker, captures and this report over the frozen `85da875d3bcad705da156ed3f4b0aceeb4360bca` candidate. The source checker now validates original N38 source bytes at that candidate before checking the explicit successor inventory. Its four positive/negative tests and the complete 87-test Node suite pass. Existing N27's temporal checker accepts this successor using the same command above with the correction commit and `WATCHLIST-DISCLOSURE-FIX-EVIDENCE.json`.

Only browser-check/evidence/source-verification/report files changed. Application, reducer, server, journal and CSS bytes remain identical to the original N38 candidate; the server hash remains `67359ecad4ed5640e9f5aa66f1c44fff347c5a1c4b30bfdf5c956dae79b7857e`. No new runtime capability, data collection or financial behavior was added.
