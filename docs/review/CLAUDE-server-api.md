# Claude review: server-api

| Field | Value |
| --- | --- |
| Slice | `server-api` |
| Scope | `packages/{server,api,api-client,webhooks,runner,telemetry,notify,messaging,alerts,search,i18n}` |
| Model / effort | `sonnet` / `high` |
| Head | `74c3c9a5` |
| Date | 2026-12-07 |
| Nature | Same-model review (Claude), fresh session; not an independent or human audit |

## Summary

- No path to mainnet execution, signing or key custody was found in the code read.
- Both high findings let ordinary user input break a surface: message reports stall the whole server process, and one token name fails the whole R2 marketplace. Both sit in synthetic, host-configured services.
- The medium findings are mostly read paths that fail, go stale or mix units without saying so.
- Webhook destination pinning and signing, search visibility filtering and telemetry redaction held up under reading.
- The test suites of all 11 packages exit 0. No skipped tests were found; frontier gaps are explicit `todo` entries. Tests were only spot-checked for strength, so a green run is weak evidence here.

| critical | high | medium | low | info |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 2 | 5 | 5 | 2 |

## Findings

### CLAUDE-server-api-001

**Fix status:** partly fixed in bark-recon #39 (one moderation view per list request instead of a journal replay per message and report); every moderation append still replays and validates the whole journal (`packages/messaging/src/moderation.ts:282-288`), and reports are still not de-duplicated or capped per reporter and message revision, open.

**Severity:** high

**Location:** `packages/messaging/src/service.ts:520-525`, `:774`, `:857`, `:447-449`; `packages/messaging/src/moderation.ts:97-113`, `:215`, `:251`, `:280-281`

**What is wrong:** Listing messages calls `moderation(m.id)` for every message in the scope, before paging. `isHidden` rebuilds the moderation snapshot by replaying its journal. Validating each stored report calls `lookupModerationTarget`, which replays the whole messaging journal (`rawState()`). The cost of one listing is therefore messages × reports × full domain replay.

**Evidence:** The test sends 50 messages, files 20 reports and reads one page of 10: it counts 1000 full replays. A separate probe with 100 messages measured one listing at 19 ms with 0 reports, 5.2 s with 20 and 20.3 s with 80. `report()` has no per-target deduplication or per-reporter budget. The only limit is the route window of 20 per minute per principal (`packages/api/src/limit-policy.ts:116`, `:125`; routes at `packages/api/src/routes.ts:346`, `:364`).

**Impact:** The work is synchronous, so it blocks the Node event loop for every client and every route. Any participant who can see a message can file reports, reaching 80 in about four minutes. The journals are append-only, so the slowdown persists. Related, smaller: every messaging operation replays its journal, and `sweep` (`service.ts:464`) does extra work per expired message. The service is off by default and synthetic, which limits exposure today.

**Suggested fix:** Build the moderation snapshot and the domain state once per request and pass them down. Maintain an index of hidden message IDs instead of asking per message. Validate reports against the already-replayed state. Deduplicate reports per reporter and message revision, and cap them.

**Related seeds:** none

**Test:** `review-tests/server-api/CLAUDE-server-api-001.review.test.mjs`
Command: `node --test review-tests/server-api/CLAUDE-server-api-001.review.test.mjs`
Failing line: `error: 'one 10-item page ran 1000 full journal replays through moderation (1425 ms)'` (timing varies by run).

### CLAUDE-server-api-002

**Fix status:** fixed in bark-recon #26.

**Severity:** high

**Location:** `packages/api/src/views/r2/market.ts:48-49`, `:180-189`; `packages/server/src/routes/r2/http.ts:81-92`

**What is wrong:** The view's `text()` validator throws on any string containing `safe`, `clean`, `trusted` or `scam`, case-insensitively and as a substring. It is applied to creator-chosen token text, not only to Bark's own wording. `buildMarketplace` maps every row in one pass, so one matching row throws away the whole response.

**Evidence:** `!/safe|clean|trusted|scam/i.test(s.normalize("NFKC")) ? s : bad();`. The control catalogue renders; the same catalogue with one such token name throws.

**Impact:** One token named, for example, "SafeDog" turns the whole marketplace view into an internal error (HTTP 500). The same validator also makes that project's other R2 market views unavailable, so its evidence and warnings cannot be read. Bark-origin launches are admitted by default, so a creator can plausibly trigger this. The surface is synthetic and test-profile gated today.

**Suggested fix:** Apply the forbidden-claim rule only to Bark-authored labels. Pass user-supplied names through as clearly attributed user text. If a user string must be withheld, withhold that one field or row and say so; never fail the collection.

**Related seeds:** none

**Test:** `review-tests/server-api/CLAUDE-server-api-002.review.test.mjs`
Command: `node --test review-tests/server-api/CLAUDE-server-api-002.review.test.mjs`
Failing line: `not ok 2 - a creator-chosen token name cannot take down the whole marketplace` with `error: 'Invalid captured market observation'` (control passes).

### CLAUDE-server-api-003

**Fix status:** fixed in bark-recon #39.

**Severity:** medium

**Location:** `packages/messaging/src/moderation.ts:264-275`, `:297-311`, `:315-333`

**What is wrong:** A report is bound to the message revision it was filed against. Once the author edits the message, `reviewReport` returns `message: null` and `moderate` refuses, because `report.revision !== target.revision`.

**Evidence:** Probe: after the author edited a reported message, review returned `null` content and `moderate` threw `MessageModerationDenied`. By reading, delete then restore also advances the revision (not probed).

**Impact:** The reported author can defeat a pending report with a trivial edit, and repeat it after each new report. Reviewers cannot see what was reported. A room owner has another way to hide content; a direct message has none. This weakens enforcement of the published conduct list (decision 18).

**Suggested fix:** Keep the reported revision readable to authorised reviewers, and let a decision on it hide the current message (or all later revisions) with an audit record of the mismatch.

**Related seeds:** none

**Test:** not required at this severity.

### CLAUDE-server-api-004

**Fix status:** fixed in bark-recon #31 (runner part) and #35 (HTTP part).

**Severity:** medium

**Location:** `packages/runner/src/history-read.ts:40-42`, `:146-151`, `:218-224`; `packages/server/src/server.ts:841-858`, `:1034-1057`, `:1060`

**What is wrong:** One stored trade with an unknown price (`price: null`), or trades in two quote denominations, makes `candlePage` throw `chart history unavailable` for the whole mint. The HTTP layer does not map this to an "unavailable" answer.

**Evidence:** Probe: with ordinary trades, `/tokens/:mint/candles`, `/chart.svg`, `/tokens/:mint` and `/page` all return 200. After adding one unpriced trade, or one second-quote trade, all four return 500. `/metrics` and `/markers` still return 200. No test of this HTTP behaviour was found.

**Impact:** The token page, including its risk and evidence panels, is lost permanently for that mint, and the client cannot tell "unavailable" from a server fault. Whether an outsider can force a second-quote trade into a given mint's history depends on the ingest path, which I did not establish.

**Suggested fix:** Return a typed partial or unavailable result for the chart only, keep the rest of the page, and chart each known denomination separately or exclude unpriced rows with a visible count.

**Related seeds:** AUD-021, AUD-064

**Test:** not required at this severity.

### CLAUDE-server-api-005

**Fix status:** partly fixed in bark-recon #35 (HTTP stale marker); the store tail bound is open.

**Severity:** medium

**Location:** `packages/runner/src/store.ts:113`, `:220-222`; `packages/server/src/server.ts:896`, `:937-955`, `:985-992`, `:1002-1005`

**What is wrong:** A separate reader refuses to refresh when the journal's total size exceeds 16 MiB, not when the new tail does. From then on it serves its old view. History routes mark this stale; `/wallets/:address`, `/launches`, `/tokens/search` and `/tokens/:mint/metrics` do not.

**Evidence:** Probe: journal of 17,215,298 bytes, writer holding 56,001 trades, reader holding 1. Metrics, launches and search returned 200 with no stale header or field; `/trades` returned `stale: true` and `X-Bark-History-Stale: true`. The bound is documented (`docs/health.md`, `docs/read-routes.md`), and `health.md` says not to treat data routes as current; the unmarked routes are the gap.

**Impact:** After about 56,000 trades, a split writer/reader deployment goes stale for good (reopening helps only until the next append). Consumers of the four routes receive old figures presented as current. A single process sharing one store instance is not affected.

**Suggested fix:** Read only the appended tail, with the bound applied to the tail, and verify the prefix incrementally. Until then, give every route that reads the view the same stale marker and `no-store`.

**Related seeds:** none

**Test:** not required at this severity.

### CLAUDE-server-api-006

**Fix status:** partly fixed in bark-recon #28 (mixed quote denominations are named in `missing`); `/wallets/:address` still returns one `realizedPnl` summed across quote assets (`packages/server/src/server.ts:980`), and totals per denomination need a schema change, open.

**Severity:** medium (known residual of a partial audit item; still live on this route)

**Location:** `packages/server/src/server.ts:896-926` (sum at `:903`); callee `packages/pnl/src/pnl.ts` (`computePosition`)

**What is wrong:** `/wallets/:address` adds `realizedPnl` across mints regardless of quote currency. `computePosition` also accepts different quote mints within one token's history and subtracts one unit from another. Nothing in `missing` says so.

**Evidence:** Probe: buying with 1,000,000,000 SOL-quoted units and selling for 3,000,000 USDC-quoted units gave `realizedPnl = -997000000n`. Two single-currency positions in SOL and USDC are likewise summed by the route's `reduce`.

**Impact:** The reported profit or loss can be meaningless by orders of magnitude, with no warning. It is display only; no funds move.

**Suggested fix:** Group positions and totals by quote mint and precision. Refuse or mark unavailable any position that mixes them, and name this in `missing`. The CLI already rejects incompatible denominations.

**Related seeds:** AUD-021, AUD-054

**Test:** not required at this severity.

### CLAUDE-server-api-007

**Fix status:** partly fixed in bark-recon #35 (buckets are spent narrowest first, and verified and anonymous callers draw on separate process-wide shares); the default per-IP table is still empty, so anonymous callers still share one bucket per route, open.

**Severity:** medium

**Location:** `packages/server/src/server.ts:490-494`; `packages/server/src/rate-limit.ts:117-132`; `packages/api/src/limit-policy.ts:240`

**What is wrong:** The global 6,000-per-minute bucket is consumed before routing or authentication, and anonymous callers share one bucket per route. An optional per-IP limit is consumed after the shared one, so it cannot protect the shared budget. The default per-IP table is empty.

**Evidence:** `const globalState = limiter.consumeGlobal(at);` runs first; `consumeRoute` consumes the `{ route, anonymous }` bucket and only then the IP bucket.

**Impact:** One unauthenticated client at about 100 requests per second gets every other client, authenticated ones included, answered with 429. Whether a fronting proxy limits this is a deployment matter not covered by the code.

**Suggested fix:** Apply a per-peer limit before the shared buckets, so a refused peer does not drain them, and reserve capacity for authenticated principals. Set an explicit per-IP policy before any public exposure.

**Related seeds:** none

**Test:** not required at this severity.

### CLAUDE-server-api-008

**Fix status:** partly fixed in bark-recon #35 (no-store part) and #52 (closed order view with a bounded error code); binding orders to the creating key is open (prot-01b-order-principal-binding).

**Severity:** low

**Location:** `packages/server/src/server.ts:877-893`; `packages/api/src/routes.ts:629`; `packages/execution/src/order-state.ts:39-51`

**What is wrong:** Any valid key can read any order by request ID. The stored record is returned as is, including `signature`, `error: unknown` and history, without `cache-control: no-store`.

**Evidence:** `const record = ctx.orders.get(params.requestId ?? "");` then `json(res, 200, record, headers);`.

**Impact:** With more than one key holder, orders are not isolated, and whatever an upstream error object carries is exposed. The order store is host-injected, so a single-operator deployment is unaffected. Whether request IDs are guessable was not established.

**Suggested fix:** Bind orders to a principal, return a closed DTO with a bounded error code, and set `no-store`.

**Related seeds:** none

### CLAUDE-server-api-009

**Severity:** low

**Location:** `scripts/serve.mjs:45`

**What is wrong:** The development key is issued with `now: Date.now()` (milliseconds), while the server verifies in seconds. The key's creation time is far in the future.

**Evidence:** Verification rejects `createdAt > now` (`packages/auth/src/keys.ts:127`). Verified: the printed key is refused as expired.

**Impact:** The development server's key never works. It fails closed.

**Suggested fix:** Issue in Unix seconds and add a smoke test that uses the printed key.

**Related seeds:** AUD-126 (the key is also printed, `scripts/serve.mjs:95`)

### CLAUDE-server-api-010

**Fix status:** fixed in bark-recon #26.

**Severity:** low

**Location:** `packages/server/src/routes/intel/read.ts:10-11`

**What is wrong:** The same substring ban as in 002 is applied to intel subject IDs and output strings. Base58 addresses can contain `safe` or `scam`, by chance or by grinding.

**Evidence:** `const forbidden = /safe|clean|trusted|scam/i;`. By reading; not reproduced.

**Impact:** Evidence about such an address is suppressed. It fails closed (no false assurance), but a deployer could use it to hide their record.

**Suggested fix:** Never run wording rules over identifiers or addresses.

**Related seeds:** none

### CLAUDE-server-api-011

**Fix status:** partly fixed in bark-recon #37 (finished deliveries evicted, pending-only capacity); per-owner caps are open.

**Severity:** low

**Location:** `packages/webhooks/src/service.ts:135`, `:247`

**What is wrong:** Delivered, dead-lettered and cancelled deliveries stay in the map. Only deleting a subscription, or pruning stale market alerts, removes them. The capacity check counts them all. The delivery (default 1,000) and subscription (default 100) caps are global, not per owner.

**Evidence:** `need(pending.length + this.#deliveries.size <= this.#maxDeliveries);`

**Impact:** After 1,000 ordinary deliveries, `enqueue` refuses for every owner until restart or manual deletion. By reading; not reproduced.

**Suggested fix:** Evict finished deliveries by age or count, count only pending ones against capacity, and add per-owner caps.

**Related seeds:** none

### CLAUDE-server-api-012

**Fix status:** partly fixed in bark-recon #37 (a per-owner send budget per tick, and an optional per-attempt `clock`); without `clock` every attempt is still signed with the tick's start time, and no caller or doc passes one (`docs/webhooks.md:133` says `runDue(now)`), open.

**Severity:** low

**Location:** `packages/webhooks/src/service.ts:278-321`

**What is wrong:** Every attempt in a batch is signed with the tick's start time, and retry times are computed from it. Attempts run one after another.

**Evidence:** `"x-bark-timestamp": String(now)` and `delivery.due = now + this.#delay(delivery.attempts);`

**Impact:** A batch behind slow endpoints can exceed the receiver's 300-second replay window, so valid deliveries are rejected; one owner's slow endpoint delays others. By reading; not reproduced.

**Suggested fix:** Take the clock per attempt and bound concurrency per owner.

**Related seeds:** none

### CLAUDE-server-api-013

**Severity:** info

**Location:** `packages/alerts/src/telegram-commands.ts:55-58`

**What is wrong:** `rawName in ARITY` also matches inherited properties, so `/constructor` or `/__proto__` pass the unknown-command check and produce an arity error containing engine text.

**Evidence:** `if (!(rawName in ARITY)) return ...`

**Impact:** Odd error text only.

**Suggested fix:** Use `Object.hasOwn`.

**Related seeds:** none

### CLAUDE-server-api-014

**Fix status:** partly fixed in bark-recon #38 (the social handler re-verifies on the host clock after the body arrives); the market admin re-check is inactive because `server.ts` passes no clock to `createMarketHandler`, open.

**Severity:** info

**Location:** `packages/server/src/routes/social/http.ts:510`; `packages/server/src/routes/market/http.ts:237`, `:267`

**What is wrong:** The social handler's re-verification after awaiting the body reuses the request-start time, so a key that expired during the upload still passes. The market admin POST verifies once, before reading the body.

**Evidence:** `keys?.verify(parsed.key, { now, requiredScope: "read" })` with `now` captured at request start.

**Impact:** The window is bounded by the request timeout.

**Suggested fix:** Re-verify with a fresh clock after the last await and before the effect.

**Related seeds:** none

## Seed status

| Id | Status | Evidence |
| --- | --- | --- |
| R3-G10-002 (high) | still open (partly addressed) | Listing mutations (`routes/market/http.ts:280-315`), search and discovery (`:337-340`) and several other adapters call `requireReconCompliance`. Market project, holders and evidence reads (`:355-357`) and the legacy token, trade and launch routes in `server.ts` have no hook. |
| R3-G10-003 (high) | still open (partly addressed) | `routes/privacy/http.ts:137`, `:144`, `:160` gate create, bundle and run. Status reads (`:140`, `:156`) are not gated, and `PrivacyRequests.get`/`getAdmin` (`packages/compliance/src/privacy.ts:245-253`) have no check. |
| R3-G10-006 (medium) | still open | `routes/launchpad/http.ts`, `alerts/src/delivery.ts` and `alerts/src/network-channels.ts` have no hook. The notify engine passes some categories as `unrestricted` (`packages/notify/src/engine.ts:47`). |
| R3-G11-002 (medium) | still open | `packages/runner/src/market.ts` reports observation time and slot but enforces no maximum age and carries no quote denomination. Only the runner part was assessed. |
| AUD-016 | still open (frontier) | `runner/src/market.ts` orders by `compareEvents` and passes no ordering-uncertainty flag. History reads do carry one. |
| AUD-021 | still open (partial) | See 004 and 006. |
| AUD-047 | still open (partial) | Age is now exposed (`priceObservedAt`) but nothing in the adapter requires freshness. |
| AUD-053 | still open (partial) | Chain-order handling and `orderUnknown` appear fixed; quote grouping is open (006). |
| AUD-054 | still open (partial) | Unknown amounts are excluded and counted; quote grouping is open (006). |
| AUD-064 | still open (partial) | Chronology handling is present in metrics; the legacy chart's mixed-quote behaviour is open (004). |
| AUD-126 | still open | `scripts/serve.mjs:95` prints the key. |
| AUD-003, 004, 015, 017, 018, 026, 027, 028, 031, 035, 036, 037, 051, 062, 063, 065, 066, 083, 084, 092, 097, 106, 107, 108, 109, 118, 119, 123, 124, 132, 150, 153, 156, 159, 161, 162, 163, 169, 170, 171, 174, 175, 176, 177, 179, 185, 186, 187 | undetermined | Marked fixed upstream and listing files in this slice. I did not re-verify them one by one. |

## Coverage

**Source read fully**

- `packages/server/src` (all, including every route handler)
- `packages/runner/src`, `alerts/src`, `webhooks/src`, `telemetry/src` and `i18n/src` (all TypeScript)
- `packages/api/src`: all TypeScript, including route table, wire contracts and R1/R2 views
- `packages/api-client/src`: `index.ts`, `schema.ts`, `amount.ts`, `read-model.ts`
- `packages/messaging/src`: `service`, `gates`, `backend`, `types`, `moderation`
- `packages/notify/src`: `types`, `sources`, `engine`, `preferences`, `delivery`
- `packages/search/src`: `types`, `search`, `sources`, `help-content`, `tokenizer`
- The `index.ts` files of `messaging`, `notify` and `search`
- Outside scope, as needed: `scripts/serve.mjs`, `scripts/fetcher-rpc.mjs`, `packages/pnl/src/pnl.ts`, `packages/compliance/src/recon.ts`, and parts of `auth`, `compliance/privacy`, `indexer`, `pumpfun`, `community`, `execution`, `market-intel` and the CLI

**Not covered**

- `packages/api-client/src/generated.ts` (about 1.4 MB, generated): only its use by the client was reviewed, not its fidelity to the route table.
- SQL directories in `messaging` and `alerts`.
- In-scope tests were run per package but only spot-checked for what they assert.
- No fuzzing, load testing beyond the probes quoted above, or network use.
