# Wave 2 — prompt 20: audit durability and replay

Base: `de8cb41`, `build/wave2-2026-12`, after prompt 19. The worktree
was clean at entry. Read [FIX-STATUS](../audit/FIX-STATUS.md), the
per-finding fix commit logs and [r2/r3 review](../audit/2026-12-FIX-REVIEW.md)
before changing the existing fixes. All ten requested IDs already had
named audit fixes; this prompt extends their scoped residual behavior.
The runner owns the single commit and push. No Git state was written.

## Steps

1. **Replay contract:** [docs/replay-contract.md](../replay-contract.md)
   records canonical occurrence identity, compatible enrichment,
   first-accepted conflict policy, finalized-only bundled history,
   cursor and legacy migration, and conservative incomplete coverage.
2. **Backfill merge:** compatible observations preserve known fields
   (including nested record fields and transaction position) independent
   of order. Contradictions reject the entire incoming observation.
   `mergeBackfillWithConflicts` returns first-accepted events plus
   conflict identity, field paths and affected slots; the array-returning
   `mergeBackfill` convenience function throws if a sink cannot record
   conflicts. The demo sink persists conflicts and refuses its checkpoint.
   Fast-check tests use fixed seeds 20 and 21, 200 runs each. The exact
   lost-position residual and legacy slot conflict are separately pinned;
   a backfill-run regression checks no checkpoint on contradiction.
3. **Cursor:** `/trades` pages by the canonical signature/source/kind/
   ordinal key while preserving existing raw display IDs. One-at-a-time
   pagination traverses both venues sharing a raw legacy ID and an older
   occurrence. Stale raw cursors restart, consistent with the existing
   stale-position contract. Cursors cover the current ordered view,
   not an immutable snapshot across enrichment or appends.
4. **Pending batches/quarantine:** default two decoder attempts, configurable
   1–10. After the allowed attempts the item is quarantined with stable
   `decode-error` evidence; sound records proceed. The scheduler writes
   identity-only pending markers before decoding/writing, retains prepared
   writes on failure and clears the marker only after successful event
   and gap writes. A prior pending marker is retained as unknown evidence
   across a successor batch. An orderly stop rejects when delivered work
   remains unpersisted; late batches cannot be written after the deadline.
   Both scheduler and direct `runOnce` record attached fetch gaps.
   `historyStatus()`, `/health` and candle ordering metadata expose the
   missing coverage/ordering uncertainty, including on reopen and after
   a later healthy poll. Health is not a claim that history is complete.
5. **Liquidity watch:** the previously implemented exclusive state-directory
   lock and atomic replacement are retained. Added a two-script writer
   overlap/retry regression. The script bounds provider read and response
   body time, aborts pending reads/sleeps on SIGINT/SIGTERM, discards an
   interrupted partial round, preserves the last saved round, releases
   the lock and exits nonzero. Unreadable existing state is not replaced
   by a fabricated cold baseline. The existing script↔CLI interleaving
   and save-failure tests remain.
6. **Other read residuals:** bounded RPC unresolved queue and attempts
   with explicit unavailable/expired gap evidence independent of the
   recent-window list; successful reads can proceed after repeated
   failures rather than being held behind one item forever. Optional
   block and version metadata share a deadline, even with a provider
   ignoring cancellation. Store replay durably enriches compatible
   observations, records contradictions instead of rewriting historical
   slots, validates full persisted envelopes and exact legacy amount
   encodings before dedupe, and counts malformed rows/torn tails.
   No prior valid legacy occurrence is discarded merely because it
   has a raw legacy display ID.
7. **Audit status:** updated [WAVE2-STATUS](../audit/WAVE2-STATUS.md#prompt-20--durability-replay-and-incomplete-read-history).
   Source counts regenerated with `node scripts/index.mjs` and
   `node scripts/counts.mjs --write`; the frontier registry remains at
   143 markers (checked, no new frontier markers).

## Finding disposition

“Addressed” means the named read-path residual is implemented and tested
locally, **not** independent review or production-ready. The original
audit evidence, findings inventory and generated historical FIX-STATUS
are retained.

| ID | Disposition | Regression evidence / remaining limitation |
| --- | --- | --- |
| AUD-001 | Addressed (explicit coverage gaps) | RPC prefix on repeated failure and after window change; runner failed-append stop and advanced-window restart; actual mocked RPC rejection to scheduler gap journal, including unattempted items. Pending identity marker is diagnostic, not a durable raw transaction queue or global chain cursor. |
| AUD-005 | Addressed | Null transaction retries after leaving current signature window; bounded expiry/eviction and unknown intervals. Process-local unresolved cache and tombstones are bounded; missing intervals must be replayed. |
| AUD-015 | Addressed | Combined scheduler failed append + graceful HTTP close regression reports indexer failure, not stopped; pending state stays visible; late-delivery no-append assertion retained. No hard preemption of synchronous I/O/uncooperative provider. |
| AUD-016 | Read-path residual addressed; F17 review still open | Lost-position merge, compatible reopen enrichment, metadata timeouts/cancellation and uncertainty report tests. Ordering fallback is deterministic, not proof of chain chronology. F17 KEEP adapter untouched. |
| AUD-017 | Addressed | Legacy and qualified replay, two sources sharing raw ID and exact cursor traversal. Omitted venues, insufficient lightweight identity and changed decoder ordinal semantics require operational replay/rebuild. |
| AUD-018 | Addressed by conservative finality contract | Existing finalized request integration retained; replay at conflicting slot records an unknown interval without overwriting accepted history. Envelopes do not attest finality; old/custom stores need provider qualification and rebuild. |
| AUD-063 | Addressed | Persisted invalid/missing IDs do not collapse or poison valid neighbors; malformed counts/slot evidence, duplicate and enrichment tests. Direct typed caller owns envelope validity (bundled indexer validates). |
| AUD-129 | Addressed | Persisted noninteger ordinal, missing/invalid signature/id and other malformed records rejected with coverage diagnostics; legacy full valid rows retained. |
| AUD-150 | Addressed | Configured quarantine limit, all-failed batch followed by good batch, persisted diagnostics after reopen; health degraded on known gaps. Successful subsequent work does not automatically close historical gaps. |
| AUD-154 | Named fix retained; script residual addressed | Two simultaneous writer processes, rejected contender/retry, stalled body, signal stop/restart and unreadable-state tests. SIGKILL/abrupt exit requires documented manual lock recovery; unrelated writers are unsupported. CLI implementation remains untouched (out of scope/protected). |

The RPC null-window and throwing-prefix reproductions were run red by the
RPC task before its source change. The store task also checked the
pre-fix compiled behavior (malformed rows indexed and position not
enriched). The audit's already-observed last-wins merge repro is covered
by an exact regression and properties; no historical branch checkout or
attempt to claim pre-fix execution of every test was made.

## Tests preserved / changed expectations

No existing test was deleted, skipped, or weakened. Deliberate expectation
changes preserve or strengthen the semantic assertion:

- `stream/test/backfill.test.ts`: two conflicting-payload tests now assert
  the first value plus explicit conflict evidence, instead of the prior
  unsafe last-wins value.
- `rpc/test/sampling.test.ts`: optional read receives a derived deadline
  signal; test asserts request count, parent cancellation/reason propagation,
  and no seen-state commit, instead of exact signal-object identity.
- `runner/test/store-index.test.ts`: old typed casts lacked valid
  signatures/IDs; synthetic helper and nontrade fixture now use valid
  identities and the last-event assertion expects the qualified ID.
  Replay/index/count assertions are unchanged.
- `runner/test/scheduler.test.ts`: a late delivered batch past shutdown
  deadline now rejects stop rather than reporting success; the no-write
  assertion remains and outstanding work is asserted.
- `server/test/health-contract.test.ts`: exact response shape includes
  additive history status and pending count, with unknown custom count
  explicitly null; all original fields remain asserted.

New tests exercise only synthetic mock reads, filesystem paths and
controlled child processes (no external provider requests). No new
runtime dependencies, keys, signing, transaction construction or
on-chain actions. Targeted results before the full gate: stream 50/50,
alerts 96/96, RPC 32/32, combined runner/server 165 registered / 160 pass
/ 5 existing TODO, scheduler/runner/shutdown/new integration focused
68 registered / 67 pass / 1 existing TODO. These overlap the full
workspace suite; they are not additive totals.

## Files changed

Implementation and tests:

- `packages/stream/src/{backfill,backfill-run,index,replay-merge}.ts`
- `packages/stream/test/{backfill,backfill-run,replay-merge.synthetic}.test.ts`
- `scripts/backfill-demo.mjs`
- `packages/rpc/src/fetcher.ts`
- `packages/rpc/test/{sampling,replay-durability.synthetic}.test.ts`
- `packages/runner/src/{history,runner,scheduler,store}.ts`
- `packages/runner/test/{scheduler,store-index,durability.synthetic,replay-store.synthetic}.test.ts`
- `packages/server/src/server.ts`
- `packages/server/test/{health-contract,shutdown,surface-contract.synthetic}.test.ts`
- `packages/integration/test/fetch-history.synthetic.test.ts`
- `scripts/liquidity-watch.mjs`
- `packages/alerts/test/liquidity-watch-recovery.synthetic.test.ts`

Documentation and generated counts:

- `docs/replay-contract.md`, `docs/audit/WAVE2-STATUS.md`, this handoff
- `docs/recon/{stream-benchmark,liquidity-drop-alert}.md`
- `docs/{rpc-client,runner,server,serve}.md`
- Generated: `README.md`, `docs/{architecture,claims,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`

## Boundaries, STOP notes and follow-up

No STOP condition encountered. The complete money-moving path inventory
in `findings.json` and the runner exclusions were checked against all
modified/untracked paths: zero protected paths changed. In particular
`packages/runner/src/market.ts` and the existing keeper-facing market
tests were not edited. The [F17 KEEP disposition](wave2-14-integrate-wave1-and-audit.md#f17-kept-for-frontier-review)
remains in force and [FIX-STATUS](../audit/FIX-STATUS.md) retains the
review flag. No newly required frontier code was implemented. Existing
[frontier TODO registry](../frontier-todos.md) (including F16)
is unchanged.

Ordinary single-writer file I/O recovery tests do not attest fsync or
power-loss durability. A crash before pending identity persistence, fully
unwritable storage, or a provider/window gap not observed by this process
cannot establish precise missing extent. History remains unknown globally,
and an orderly unresolved delivered batch cannot claim success. Gap/marker
journals retain conservative evidence; they are not automatic reconciliation
or evidence that an old provisional event became finalized. Read-only
operators should preserve the original store, replay verified finalized
history in a fresh store, validate coverage/decoder version, and review
before adopting it. Sidecar scans and reference file storage are not
production-scale qualification. Existing unsupported protected CLI
state-recovery behavior and F17 review are not silently changed.

## Final verification

The exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0** on Node v22.23.5 / npm 10.9.9. Ran a clean of generated compiler outputs first to exclude stale incremental artefacts, then the exact command above. All 26 offline aggregate gates passed, including package/count and frontier TODO freshness, claim ledger, unit/system tests, E2E dry run, source/evidence references and CLI checks.

| Suite | Before (prompt 19 handoff) | After (executed) |
| --- | --- | --- |
| Workspace tests | 2,098 registered / 2,036 pass / 62 TODO / 0 fail | 2,130 registered / 2,068 pass / 62 TODO / 0 fail |
| System tests (included in workspace) | 27 registered / 27 pass / 0 TODO / 0 fail | 29 registered / 29 pass / 0 TODO / 0 fail |
| Offline E2E | 18/18 | 18/18 |
| Aggregate gates | 26/26 | 26/26 |

The increment is 32 registered passing tests; no cancelled or skipped tests. No new TODOs; all 62 existing TODOs remain.

**Result: DONE.** Code written and local tests passing are distinct from independent
review and production readiness. No live provider qualification or
financial correctness certification is claimed.
