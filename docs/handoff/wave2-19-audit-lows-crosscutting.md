# Wave 2 — prompt 19: cross-cutting audit lows

Branch `build/wave2-2026-12`, starting at `7498586` (clean worktree).
The runner owns the single commit and push; no git writes were performed.
This handoff records code and test status, not independent review or
production readiness.

## Steps and findings

Checked `docs/audit/FIX-STATUS.md` and read-only
`git log --oneline --grep AUD-<id>` for every requested ID before changes.
The low-severity IDs did not have entries/ID-tagged fixes in that status/log.
The complete money-moving file inventory in the audit JSON was checked,
including protections arising from *other* audit IDs. The frontier design
index and shared boundaries were treated as constraints. The F17 KEEP
decision and `packages/runner/src/market.ts` are unchanged.

| ID | Disposition | Local implementation / regression |
| --- | --- | --- |
| AUD-107 | Fixed | Scheduler treats diagnostic callbacks as non-blocking observers; sync throws and async rejection preserve original failure, backoff and recovery. `runner/test/scheduler.test.ts`. |
| AUD-108 | Fixed | Liquidity state round trips the optional validated cooldown timestamp, supports legacy baselines, preserves custom cooldown and reset semantics. Alert tests and CLI persistence regression exercise the existing unmodified CLI consumer. |
| AUD-109 | Fixed | Each requested unconfigured delivery channel is reported as a failed delivery. A fire still consumes the first-touch marker, including for failed delivery as previously documented. Alerts engine regression. |
| AUD-113 | Partial — STOP F16 | Shared sanitized `ReadTransportError` for unprotected RPC and venue read paths; stable fields are code, status, host. Private provider detail is retained only at explicit debug opt-in, not a default message, cause or JSON field. Shared protected HTTP transport and protected CLI reporting remain open; see STOPs below. |
| AUD-115 | Fixed | Symbol containment requires two supported normalized characters on both sides, so missing or unsupported symbols do not constitute evidence. `market-intel/test/lookalike.test.ts`. |
| AUD-116 | Fixed | JSONL label parsing requires a non-null record and reports invalid lines while retaining valid neighbors. `eval/test/labelling.test.ts`. |
| AUD-117 | Fixed | Exact rational from the configured number's decimal representation; integer ceiling for inclusive whale threshold and exact bigint cross-multiplication. Explicit zero share counts positive balances, nonfinite/out-of-domain shares rejected. Small, exact and u64-scale tests. |
| AUD-118 | Fixed | Whole graphemes/code points and complete escaped Telegram tokens, using conservative channel UTF-16 length budgets. Surrogate pair and combining-mark contracts. |
| AUD-119 | Fixed | Reject blank/duplicate rule IDs before evaluating any event; context IDs use full identities and repeated holders do not use additional wallet capacity. Existing CLI composes the engine. |
| AUD-120 | Fixed | Repeated registry contract identities deduplicated within a canonical chain; distinct contracts remain ambiguous, conflicting metadata stays unknown. |
| AUD-121 | Fixed | Typed RPC errors for transport, JSON/envelope and required result shapes. Unknown/unavailable observation distinctions retained. |
| AUD-122 | Fixed | Explicit empty/null pair list remains distinguishable from absent/malformed response shape. |
| AUD-123 | Fixed | Telemetry and eval split loops were already hardened by earlier medium findings; retained existing telemetry long-history test and added eval history regression. Replaced remaining spread extrema in bundle analytics, CLI chart *data summarization*, and read-only venue-price ranges with bounded-argument iteration. No UI/rendering or fee/price formula changes. |
| AUD-125 | Fixed | DAS HTTP/protocol errors are typed errors, not successful empty results. Explicit measured empty assets remains distinct. |
| AUD-155 | Fixed | Single serialized RPC poll chain; remembered signatures, eviction order and delivery batch are managed by one round at a time. |
| AUD-156 | Fixed | Own deep copies of event envelopes and nested payloads at append; detached `all`, `snapshot` and `lastEvent`. Index, persisted history, input and query snapshot ownership tested. |
| AUD-161 | Fixed | Serialized liquidity poll queue; reject observation times older than the baseline, including direct observations. Fresh accepted readings are published in time order. |
| AUD-162 | Fixed | Documented bounded first-touch horizon (default 100,000 retained markers per rule; oldest fires evicted), independent of event-key dedupe and with separate eviction statistics. Indexed membership avoids per-fire full-state copies in engine; snapshots are owned. Expired mints may fire again. |
| AUD-163 | Fixed | Only current accepted polling readings contribute to the script's observed subtotal/coverage; no observations means unavailable. Moves require consecutive accepted readings. Prior baselines remain for future comparison. Mocked script regression covers partial success, HTTP failure and unavailable pair. |
| AUD-164 | Partial — STOP F16 | Read-start window now uses monotonic elapsed time independently of wall timestamps, rechecking after sleeps; exact end inclusive. In-flight reads complete, but cannot start another beyond the window. Tests cover timer delay, slow read and wall-clock adjustment. Adapter-level deadline/cancellation wiring remains open. |
| AUD-166 | Fixed | Unknown cluster lookups return null without inserting nodes; explicit union/ingestion still creates known identities. |
| AUD-167 | Fixed | Stable funding occurrence identities dedupe retries; conflicting identified evidence rejected before mutation. Generated replay property exercises both explicit identities and legacy tuple dedupe. Legacy identical tuples cannot distinguish separate transfers; distinct producer occurrence IDs are required for that distinction. |

`docs/audit/WAVE2-STATUS.md` records all 22 IDs (step 7). Steps 2–6
are covered by the transport, bigint, Unicode, serialized-poll and cluster
regressions above, except protected boundaries. AUD-112 remains excluded
(reward/fee-unit naming). The generated audit medium+ fix status is unchanged.

## STOP notes / frontier TODOs

- **AUD-113 / F16:** `packages/venues/src/http.ts` is protected by the
  money-moving findings AUD-049/AUD-168. Do not edit that file or change
  retries. `packages/cli/src/main.ts` is independently protected. Read-only
  boundaries can translate errors, but shared transport and final CLI
  reporting cannot be claimed fully sanitized. Follow the registered
  [F16 TODOs](../frontier-todos.md), the marker in
  [DexScreener read adapter](../../packages/venues/src/dexscreener.ts),
  the [pending shared HTTP regression](../../packages/venues/test/read-contract.synthetic.test.ts),
  and [audit fix status](../audit/FIX-STATUS.md).
- **AUD-164 / F16:** the generic sampler's budget controls **read start**,
  not the completion deadline of a provider call. The read adapter owns
  timeout and cancellation. A new deadline/cancellation policy across actual
  CLI providers requires changes in protected `packages/cli/src/main.ts`;
  left a TODO regression in [series sampler tests](../../packages/series/test/sampler.test.ts). No
  race-with-abandoned-read shim or false success was introduced.
- No existing money-moving boundary stubs were relaxed. No new transaction,
  signing, wallet, fee, curve, claim, migration or UI behavior was added.
  Because the affected HTTP/CLI files cannot be changed, the overall result
  is STOP for those exclusions even if full verification is green.

## Compatibility and existing tests

- Runner store `snapshot()` now detaches the entire history rather than
  handing out the backing array. This trades O(n) deep-copy work on read for
  clear ownership and preservation of index/persistence consistency;
  `lastEvent()` still avoids copying the whole array. The two old test
  titles referring to copying were clarified, with assertions retained.
- Liquidity alert saved-record expectations include the new `lastAlertAt`
  field; three exact poll-result object expectations include `readings`.
  These assertions are strengthened to pin added output fields, not weakened.
- First-touch retention is now explicitly a bounded history rather than a
  lifetime promise; existing delivery state-transition behavior is unchanged.
- RPC/transport message expectations must use the sanitized shared format,
  rather than provider text or endpoint path; typed error identity and
  permitted diagnostic fields remain asserted (RPC `fetcher.test.ts` and
  Solana `rpc.test.ts`).

## Verification

Baseline from prompt 18 handoff at this starting commit: **2,052 registered /
1,992 pass / 60 TODO / 0 fail** (27 system tests), 18 offline E2E steps,
26 aggregate gates.

Targeted evidence so far:

- Runner diagnostic and snapshot-ownership contract checks, pre-fix:
  2 registered / 0 pass / 2 fail (ordinary local observer/input contract
  checks). After fixes, runner + series: 67 registered / 65 pass /
  2 TODO / 0 fail.
- Market-intel, eval, telemetry, chain prices and CLI chart data:
  237 registered / 237 pass / 0 TODO / 0 fail.
- Alerts: 92 registered / 92 pass / 0 TODO / 0 fail; CLI liquidity alert:
  5 registered / 5 pass / 0 TODO / 0 fail.
- No exploit or live diagnostic-disclosure reproduction, no real credentials,
  no live provider tests. Existing audited source descriptions were used;
  tests assert local defensive contracts with synthetic/mock data.

- Solana/RPC/venues targeted: 223 registered / 220 pass / 3 TODO /
  0 fail. The shared error subclasses preserve the transport retry
  classifications and retry-after value; no retry decisions changed.

## Files changed

- `README.md`
- `docs/alerts-delivery.md`
- `docs/alerts.md`
- `docs/architecture.md`
- `docs/audit/WAVE2-STATUS.md`
- `docs/claims.md`
- `docs/frontier-todos.md`
- `docs/handoff/wave2-19-audit-lows-crosscutting.md`
- `docs/package-index.md`
- `docs/recon/liquidity-drop-alert.md`
- `docs/research/bark-map.md`
- `docs/state-of-the-project.md`
- `packages/alerts/src/alerts.ts`
- `packages/alerts/src/delivery.ts`
- `packages/alerts/src/engine.ts`
- `packages/alerts/src/from-context.ts`
- `packages/alerts/src/liquidity-watch.ts`
- `packages/alerts/src/network-channels.ts`
- `packages/alerts/src/seen-set.ts`
- `packages/alerts/test/alerts.test.ts`
- `packages/alerts/test/engine.test.ts`
- `packages/alerts/test/from-context.test.ts`
- `packages/alerts/test/liquidity-watch-script.test.ts`
- `packages/alerts/test/liquidity-watch.test.ts`
- `packages/alerts/test/network-channels.test.ts`
- `packages/cli/src/chart-page.ts`
- `packages/cli/test/chart-page.test.ts`
- `packages/cli/test/liquidity-alert.test.ts`
- `packages/eval/src/labelling.ts`
- `packages/eval/test/eval.test.ts`
- `packages/eval/test/labelling.test.ts`
- `packages/market-intel/src/bundles.ts`
- `packages/market-intel/src/clusters.ts`
- `packages/market-intel/src/holders.ts`
- `packages/market-intel/src/lookalike.ts`
- `packages/market-intel/test/bundles.test.ts`
- `packages/market-intel/test/clusters.test.ts`
- `packages/market-intel/test/holders.test.ts`
- `packages/market-intel/test/lookalike.test.ts`
- `packages/rpc/src/fetcher.ts`
- `packages/rpc/test/fetcher.test.ts`
- `packages/rpc/test/read-contract.synthetic.test.ts`
- `packages/runner/src/scheduler.ts`
- `packages/runner/src/store.ts`
- `packages/runner/test/scheduler.test.ts`
- `packages/runner/test/store-index.test.ts`
- `packages/series/src/index.ts`
- `packages/series/test/sampler.test.ts`
- `packages/solana/src/index.ts`
- `packages/solana/src/read-transport-error.ts`
- `packages/solana/src/rpc.ts`
- `packages/solana/test/rpc.test.ts`
- `packages/venues/src/backpack.ts`
- `packages/venues/src/chain-prices.ts`
- `packages/venues/src/dexscreener-pairs.ts`
- `packages/venues/src/dexscreener.ts`
- `packages/venues/src/helius.ts`
- `packages/venues/test/chain-prices.test.ts`
- `packages/venues/test/read-contract.synthetic.test.ts`
- `scripts/liquidity-watch.mjs`

## Final verification

Executed the runner's exact command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0** on Node v22.23.5 / npm 10.9.9. All 26 offline aggregate
gates passed, including package-index/count freshness, the generated
143-marker frontier TODO registry, source and evidence references, and
system/unit checks. No hosted CI or external provider qualification is claimed.

| Suite | Before (recorded prompt 18) | After (executed) |
| --- | --- | --- |
| Workspace tests | 2,052 registered / 1,992 pass / 60 TODO / 0 fail | 2,098 registered / 2,036 pass / 62 TODO / 0 fail |
| System tests (included in workspace) | 27 registered / 27 pass / 0 TODO / 0 fail | 27 registered / 27 pass / 0 TODO / 0 fail |
| Offline E2E | 18/18 | 18/18 |
| Aggregate gates | 26/26 | 26/26 |

No cancelled or skipped tests. The increment is 46 test declarations,
44 passing and two additive F16 TODO tests. No existing test was deleted
or skipped. The protected-path comparison against the full audit JSON and
runner exclusion list found zero changed protected paths. Generated counts
were refreshed using `node scripts/index.mjs`, the claims generator in the
aggregate gate, and frontier links using
`node scripts/frontier-todos.mjs --write`, not hand-edited.

**Result: STOP (F16 protected HTTP/CLI boundaries for AUD-113 and
AUD-164), with green full verification.** The remaining paths are
documented in the status table and TODO registry; no frontier boundary was crossed.
