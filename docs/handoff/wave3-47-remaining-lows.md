# Wave 3 — 47: Remaining non-money lows and info

Date: 2026-12-04

Branch `build/wave3-2026-12`, starting commit `b059ae6`, clean at entry.
The runner owns the single commit and push (`Prompt: wave3-47`). No Git
writes attempted. Local code and test status are not independent review
or a production-readiness decision.

## Steps completed

1. Regenerated the [open inventory](../audit/OPEN.md), read the source
   entries and FIX-STATUS/WAVE2-STATUS rows and checked Git history.
   The initial catalog counted 122 fixed, 27 open, 17 partial,
   20 document-only and 1 frontier findings. The remaining low/info
   assignments for this prompt were AUD-177, AUD-178, AUD-182 and AUD-187.
   The remaining non-money medium residuals owned by prompt 47 were
   AUD-010, AUD-021, AUD-030, AUD-033, AUD-053, AUD-054, AUD-064, AUD-066,
   AUD-130, AUD-132, AUD-133, AUD-134 and AUD-153. These were included
   only to the extent that read-only code could be corrected under the
   post-40 protection manifest. Earlier wave-3 owners remain responsible
   for AUD-069 (45), AUD-068, AUD-071 and AUD-113 (46). The F16 and F17
   owners in the generated inventory remain responsible for all protected
   findings, including the explicitly excluded reward unit AUD-112.
   Cooperating workers edited disjoint implementation and test files.

2. AUD-177: maintain replay-ordered event indexes and preaggregated
   whole candle buckets at accepted writes. Trade pages copy at most 200
   rows (default 50); marker/candle/registered page windows at most 500
   (default 500), SVG defaults to 90. Normal reads use indexed position
   lookup and bounded copy/composition rather than whole history sorting
   or materialization. JSON partial/cursor and HTTP continuation headers
   identify more history, not a pinned or complete snapshot. Separate-writer
   refresh retains the existing 16 MiB limit, verifies retained prefix
   evidence, parses complete suffix rows, and refreshes only affected
   buckets. If the retained view cannot be refreshed, disclose stale
   last-known history in JSON and headers (no-store). An individual
   affected bucket can still be expensive to rebuild: this is a bounded
   read reference, not a throughput claim. OpenAPI/client and read-route
   docs updated; prior closed response schemas require regeneration for
   additive fields. No new UI.

3. AUD-178: render an explicit degenerate scale for flat candles: one
   accurately labelled price at the midpoint, no invented range. Preserve
   exact endpoint ticks for varying series. Use the existing static SVG
   contract parser and 300 property cases each rendering both flat and
   varying positive finite price series, plus normal/extreme controls.

4. AUD-182: decoded request and policy records now have a shared runtime
   contract for theme, mint, partner, enabled flag, exact serialized web
   origins, numeric clock and exclusive expiry. Invalid data returns a
   stable verification result; the pure presentation-state helper maps
   every failure to a fixed unavailable state without exposing query
   data or detailed reasons. No embed endpoint or UI was implemented.

5. AUD-187: future integration guidance confines the symmetric verifier
   and signing material to the server; browser receives only a short-lived
   scoped read-only URL. Document independently enforced framing policy,
   restrictive errors, no-store, and loaded-document expiry/revocation
   limitations. This is documentation, not an implemented HTTP control.

6. Additional read-only residuals: label export refuses source file
   aliases by path or filesystem identity and preserves its atomic output
   staging. Full label import diagnostics now reach dataset join, rejection
   count and refusal. CLI liquidity preview reuses complete scoped pair
   evidence, differentiates explicit empty from unavailable and failed
   HTTP reads, preserves baseline on either outcome, and preserves existing
   zero-liquidity observation semantics. Capture JSON annotates the decoded
   trade's token and quote denomination without inferring an absent mint
   or missing precision; base-unit decimal strings and existing settlement
   fields are unchanged. Exploratory venue reports disclose rejected
   pair counts; unknown-only coverage does not become observed absence.
   CLI single-unit fill reports and chart summaries require a compatible
   named quote denomination. The extraction bridge and chart/market
   read copies carry supplied precision metadata without changing
   arithmetic. The page's last price follows observation time.
   Alerts replay validates/canonicalizes identities before event-time
   ordering, reports conflicts and incomplete or uncertain evidence,
   and requires known compatible denomination before comparing a
   minimum quote. Holder fixtures/RPC reports share exact supply and
   account-row validation; owner proposal output discloses source,
   precision, coverage, observed/listed supply and unknown context.

## Audit disposition

All recorded changes resolve under the exact runner trailer
`Prompt: wave3-47`; no self-hash is claimed.

| ID | Status | Reason | Commit |
| --- | --- | --- | --- |
| AUD-010 | Fixed | Liquidity preview uses complete scoped evidence; empty and unavailable remain distinct; failed observation preserves baseline. | `Prompt: wave3-47` |
| AUD-021 | Partial — STOP F16 | Explicit compatible denomination at CLI import, report and alert boundaries. Legacy provenance, wallet grouping and scoped multi-quote charts remain. | `Prompt: wave3-47` |
| AUD-030 | Fixed | Reject output aliases before staging; preserve source bytes and existing atomic output behavior. | `Prompt: wave3-47` |
| AUD-033 | Partial — STOP F16 | Exact JSON decimal strings and disclosed denomination in capture/page/leaderboard; protected quote adapter remains. | `Prompt: wave3-47` |
| AUD-053 | Partial — STOP F16 | Existing chronology tests retained; incompatible inputs refused before legacy CLI reporting. Denomination-aware FIFO and valuation remain. | `Prompt: wave3-47` |
| AUD-054 | Partial — STOP F16 | Supplied denomination carried across fill extraction; missing/mixed quote imports refused; wallet grouping remains. | `Prompt: wave3-47` |
| AUD-064 | Partial — STOP F16 | Named CLI chart series and chronological summaries; server legacy mixed-quote selection and coverage require a reviewed contract. | `Prompt: wave3-47` |
| AUD-066 | Fixed | Canonicalized and validated dry-run replay; comparisons require compatible quote denomination. | `Prompt: wave3-47` |
| AUD-112 | Open — STOP F16 | Protected reward units; no silent change to denominator, names or rate interpretation. | — |
| AUD-130 | Fixed | Shared scoped liquidity validation and explicit rejected-row diagnostics in exploratory basis/page reports. | `Prompt: wave3-47` |
| AUD-132 | Fixed | Owner/account identity and actual coverage/unknown context reach proposal/report path. | `Prompt: wave3-47` |
| AUD-133 | Fixed | Shared exact supply and largest-row runtime validation plus raw-unit/precision disclosure. | `Prompt: wave3-47` |
| AUD-134 | Fixed | Full label import diagnostics reach join and refusal of incomplete export. | `Prompt: wave3-47` |
| AUD-153 | Fixed | Canonical occurrence merge/conflict before event-time sort; incomplete identity and ordering uncertainty disclosed. | `Prompt: wave3-47` |
| AUD-177 | Fixed | Indexed bounded history windows, whole buckets, partial/cursor and stale retained-view disclosure. | `Prompt: wave3-47` |
| AUD-178 | Fixed | Accurate flat scale, finite geometry, static parser and property regressions. | `Prompt: wave3-47` |
| AUD-182 | Fixed | Runtime input/policy/time schema; exclusive expiry and fixed unavailable state. | `Prompt: wave3-47` |
| AUD-187 | Fixed (guidance only) | Server-only verifier and browser-enforced framing guidance, no endpoint. | `Prompt: wave3-47` |

## STOP notes

**Disposition: STOP F16 — AUD-021, AUD-033, AUD-053, AUD-054, AUD-064, AUD-112.**
All permitted local work is included. Full denomination migration needs
reviewed provenance, grouping and valuation semantics, not a change to
authoritative amount arithmetic; the protected quote and keeper adapters
remain untouched. The rewards unit contract is excluded and the
rewards package remains untouched. The exact legacy unit
name/representation and any migration need frontier review, not a silent
denominator change. Decision-needed for the frontier: how should a
multi-quote wallet/report and a named chart series select compatible evidence
and expose omitted or unknown denomination without an unqualified aggregate?

Existing F16 TODOs are narrowed to those unresolved boundaries, and
an explicit AUD-112 TODO test is registered outside the protected rewards
package. [Frontier TODO registry](../frontier-todos.md),
[denomination tests](../../packages/cli/test/denomination.synthetic.test.ts),
[reward boundary TODO](../../packages/frontier/test/frontier.test.ts).
Previously assigned unresolved IDs retain the owners in
[OPEN.md](../audit/OPEN.md); all other F16/F17 work is unchanged.


## Changed files

- `README.md`
- `docs/alerts-from-context.md`
- `docs/api-changelog.md`
- `docs/architecture.md`
- `docs/audit/OPEN.md`
- `docs/audit/WAVE2-STATUS.md`
- `docs/audit/findings.json`
- `docs/claims.md`
- `docs/commands.json`
- `docs/commands.md`
- `docs/denomination.md`
- `docs/embed-widget.md`
- `docs/frontier-todos.md`
- `docs/handoff/INDEX.md`
- `docs/handoff/wave3-47-remaining-lows.md`
- `docs/openapi.json`
- `docs/package-index.md`
- `docs/page-golden.txt`
- `docs/read-routes.md`
- `docs/research/bark-map.md`
- `docs/state-of-the-project.md`
- `packages/alerts/src/alerts.ts`
- `packages/alerts/src/delivery.ts`
- `packages/alerts/test/alerts.test.ts`
- `packages/alerts/test/delivery.test.ts`
- `packages/alerts/test/dry-run.test.ts`
- `packages/api-client/src/generated.ts`
- `packages/api/src/wire-legacy.ts`
- `packages/api/src/wire-market.ts`
- `packages/chart/src/candles.ts`
- `packages/chart/src/svg.ts`
- `packages/chart/test/chart.test.ts`
- `packages/chart/test/svg.test.ts`
- `packages/cli/src/alert-replay.ts`
- `packages/cli/src/chart-page.ts`
- `packages/cli/src/commands/alerts.ts`
- `packages/cli/src/commands/basis.ts`
- `packages/cli/src/commands/capture.ts`
- `packages/cli/src/commands/fill-input.ts`
- `packages/cli/src/commands/holders.ts`
- `packages/cli/src/commands/label.ts`
- `packages/cli/src/commands/leaderboard.ts`
- `packages/cli/src/commands/liqalert.ts`
- `packages/cli/src/commands/page.ts`
- `packages/cli/src/commands/pnlcard.ts`
- `packages/cli/src/holders-data.ts`
- `packages/cli/src/holders.ts`
- `packages/cli/test/alerts.test.ts`
- `packages/cli/test/chart-page-facts.test.ts`
- `packages/cli/test/chart-page.test.ts`
- `packages/cli/test/chronology.synthetic.test.ts`
- `packages/cli/test/denomination.synthetic.test.ts`
- `packages/cli/test/fill-input.synthetic.test.ts`
- `packages/cli/test/holder-conservation.synthetic.test.ts`
- `packages/cli/test/json-output.test.ts`
- `packages/cli/test/label-export.test.ts`
- `packages/cli/test/liquidity-alert.test.ts`
- `packages/cli/test/output-contract.synthetic.test.ts`
- `packages/cli/test/page-contract.test.ts`
- `packages/cli/test/page-html-golden.test.ts`
- `packages/cli/test/page-html.test.ts`
- `packages/cli/test/pnl-order.test.ts`
- `packages/cli/test/venues-cmd.test.ts`
- `packages/embed/src/embed.ts`
- `packages/embed/test/embed.test.ts`
- `packages/embed/test/schema.synthetic.test.ts`
- `packages/frontier/test/frontier.test.ts`
- `packages/market/src/service.ts`
- `packages/market/test/fixtures/service.synthetic.ts`
- `packages/market/test/service.test.ts`
- `packages/pnl/src/fills.ts`
- `packages/pnl/src/pnl.ts`
- `packages/pnl/test/fills.test.ts`
- `packages/runner/src/history-read.ts`
- `packages/runner/src/runner.ts`
- `packages/runner/src/store.ts`
- `packages/server/src/server.ts`
- `packages/server/test/history-window.synthetic.test.ts`
- `packages/server/test/server.test.ts`
- `packages/server/test/surface-contract.synthetic.test.ts`
- `packages/stream/src/trades.ts`
- `scripts/cli-check.mjs`
- `scripts/openapi.mjs`

## Verification

Baseline from the final executed [prompt 46](wave3-46-decoder-ws-transport-lows.md)
suite, not inferred from source declarations. AUD-177's initial three
new history regressions failed before the fix, then all five bounded-history
tests passed. Final runner/server slice: 259/254/5/0. The chart suite was
27/27/0/0 before, 30/28/0/2 at the new test stage and 30/30/0/0 after
the SVG correction. The embed suite was 11/11/0/0 before, 19/13/0/6 at
the new test stage, then 19/19/0/0 after validation (one additional fixed
presentation-state regression was subsequently added). The label/export
and liquidity-alert slices were 21/18/3/0 before, 21/18/0/3 with
the three TODOs converted to tests, then 34/34/0/0 with related output
and state regression suites included. The capture/basis/risk JSON suite
passed 3/3 with additional capture metadata assertions. Medium read-only
denomination/chart/fill/report slices finished 198/195/3/0; alert and
holder slices finished 145/142/3/0 (converted-regression red subset
10/2/3/5). Overlapping targeted slices are not added together as a workspace
count.

Existing affirmative liquidity fixtures now include synthetic pair chain,
venue and subject identity, so their existing measured/zero/invalid and
baseline assertions still exercise complete observations under the new
contract. Existing positive fill, page and alert threshold fixtures now
specify synthetic quote metadata to continue testing the same accepted
amounts and chronology. The existing malformed-ordinal fallback test
now expects the malformed row to be rejected (the valid absent-metadata
tie remains deterministic); this reflects validation rather than silent
normalization. The holder report object expectation adds precision. The server
failure-envelope regression injects its failure through the new bounded
read method instead of snapshot; the legacy marker test fixture uses a
valid canonical synthetic occurrence under the indexed path. All its
marker assertions remain.
The text chart snapshot adds only explicit quote-unit disclosure. No
existing non-TODO regression was deleted, skipped or weakened.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,679 / 2,603 / 76 / 0 | 2,711 / 2,642 / 69 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate | 45/45 | 45/45 |

Exact runner verification command (runner-owned fetch omitted):
```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build, typecheck, both runtime suites, 19/19 offline
E2E steps and all 45 aggregate gates passed. All 89 protected-region
hashes and 12 whole-path protections passed; F17 KEEP unchanged.
Generated catalog: 134 fixed, 23 open, 9 partial, 20 document-only,
1 frontier (187 total), and 162 frontier TODO markers. Generated
contract changes are documented against the committed schema digest
and the OpenAPI compatibility gate passed. No new runtime dependencies,
UI, signing, transaction creation, authoritative financial computations
or external network tests. All code remains local reference work.

The separate workspace count confirmation also exited 0: 2,711
registered, 2,642 passed, 69 explicit TODOs, zero failures, skips or
cancellations. Final handoff index regeneration and diff/registry checks
followed this count confirmation. The runner independently verifies and
records the commit.
