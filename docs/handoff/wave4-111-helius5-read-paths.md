# Wave 4 — 111: Helius 5.0-era read paths

Date: 2026-12-06 (Stockholm). Starting HEAD `315ab31`, clean at entry.
Parallel file ownership was coordinated within this prompt. The runner owns
the single commit and push; no Git writes.

Disposition: pass-with-limitations — current RPC/DAS read roots, strict configuration, refusal boundary, synthetic replay and documentation implemented; direct comparison with the unavailable private research report remains outstanding.

## Steps and regression evidence

All eight new tests are in
`packages/venues/test/helius-read.synthetic.test.ts`.
Positive replay responses are in
`packages/venues/test/fixtures/helius-read.synthetic.json`, with
`"synthetic": true` at the fixture and response-envelope levels and explicit
synthetic object results. No provider recording was available.

| Step | Implementation and test evidence |
| --- | --- |
| 1. Inventory | [Helius endpoint inventory](../venues/helius.md#endpoint-inventory) classifies the existing hard-coded mainnet RPC root, the unrestricted historical override, current read roots and the deprecated/closed Sender-related endpoints using the prompt synopsis and official public documentation. All ten typed RPC methods and both DAS methods share the HTTP root; no closed read host was hard-coded. Repository search found no production instantiation. This is documentation/source inspection, so it has no failing-first executable behavior. The specific private report comparison is blocked below. |
| 2. Read configuration | `packages/venues/src/helius.ts`: default devnet; exact documented HTTPS standard RPC roots (optional trailing slash), no arbitrary override; separate environment-injected credential encoded by URLSearchParams, blank credential denied, static credential-free configuration error. No automatic fallback or redirect. Tests: “S111 synthetic shared RPC getSlot uses the default or selected read host”; “S111 whitespace-only credentials are refused before fetch”; “S111 rejected endpoint configuration and provider errors redact credentials”. The old default/URL construction failed the initial replay; the old constructor accepted the invalid credential-bearing URL and whitespace-only credential. |
| 3. Refusal | Same implementation: reject non-read origins/paths (including the old regional Sender origins and current Sender-only path) before transport. Helius-local SolanaRpc subclass keeps typed helpers but denies generic calls outside the ten listed read methods; shared client and other venues unchanged. Tests: “S111 rejects Sender and other non-read URLs before fetch”; “S111 does not allow generic RPC submission or unknown methods”. Both failed first (missing expected exception/rejection); now observe zero fetches. Both RPC and DAS replay tests require `redirect: "error"`. |
| 4. Response replay | “S111 synthetic DAS getAssetBatch replays at the configured read origin”; “S111 synthetic DAS getAssetsByOwner replays at the configured read origin”; “S111 synthetic shared RPC getSlot uses the default or selected read host”; “S111 synthetic shared RPC replays every other typed read method”. Assert exact HTTP root, one correctly encoded auth query, POST JSON, redirect refusal, JSON-RPC method/ID/params and returned observations. Both DAS tests and slot read failed on the original request construction/host. Additional fixture replay covers every remaining typed RPC method without altering its decoding. Existing DAS explicit empty/nonempty/error/malformed tests remain green, and the new credential diagnostic test exercises both DAS HTTP and ordinary RPC protocol errors. |
| 5. Documentation | `docs/venues/helius.md` contains the endpoint change, read paths, configuration, evidence limits, public official links and a [BR-2026-12-04-018](../venues/helius.md#br-2026-12-04-018) provenance link (report unavailable, not an invented report URL or private text). `docs/env.md` links the new config guide. Prose has no failing-first executable behavior; URL inventory passes. |

### Failing-first and focused evidence

Against the original adapter, the initial six regressions compiled but failed:
6 registered / 0 pass / 0 TODO / 6 fail. The two DAS and slot
replays failed request assertions surfaced as transport failures; Sender
configuration and invalid credential-bearing endpoint had no expected
exception; generic non-read RPC had no expected rejection. The mock never
forwarded requests. Subsequent tests add all remaining typed reads and
whitespace-only credential refusal. The focused post-change four-file venue
run passed: 42 registered / 41 pass / 1 existing TODO / 0 fail.

The one existing fixture configuration change is
`packages/venues/test/read-contract.synthetic.test.ts`: the Helius mock
host changed from `das.example.invalid` to `devnet.helius-rpc.com` so
the exact-root allowlist admits it. Existing assertions (same typed error,
exact code/status/host public JSON and message, absence of debug detail,
successful explicit asset results and rejected malformed observations) are
unchanged except for the expected host following that fixture. This is
necessary to test the new stricter contract, not a weaker assertion.
No test deleted, skipped or weakened.

## Limitations and audit disposition

blocked: step 1 exact comparison against BR-2026-12-04-018 — supply the owner-authorized private report or verifiable endpoint-inventory excerpt; the prompt synopsis and primary public provider sources corroborate the migration and the documentation distinguishes public evidence from the missing report.

Synthetic fixtures are not live or qualification evidence; no credentials,
mainnet or devnet requests, transaction construction, signature, submission
or SOL were used. Real authenticated devnet availability, quota, freshness
and response parity remain unverified; independently reviewed, authorized
read-only devnet observations with an environment-injected provider
credential would be required for that separate qualification. Explicit
mainnet root was exercised only through an injected offline synthetic
transport; its documentation is not permission to contact it.

AUD-113 remains partial: the existing sanitized public diagnostic contract
and explicitly private debug opt-in are preserved; no protected raw
transport or transaction-adjacent change. AUD-125's existing DAS envelope
regression remains intact. No audit or frontier ID newly closed or
promoted, no owner decision assumed, no new dependency or money path, no
changes to apps, programs or frontier packages. This is code/test evidence,
not independent review or production readiness.

## Files and registers

`packages/venues/src/helius.ts`, the three test/fixture paths above,
`docs/venues/helius.md`, `docs/env.md`, this handoff and regenerated
package, count, claim ledger, review-surface, handoff and frontier registers. The
existing nonstore privacy evidence fingerprint is unchanged.

## Verification

Baseline from the final S108 runtime verification at HEAD `315ab31`.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4085 / 3949 / 136 / 0 | 4093 / 3957 / 136 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |

Exact runner verification command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

No item-specific opt-in network or slow script is introduced.

The first full run stopped at the runtime suite: 4,100 registrations /
3,958 pass / 137 TODO / 5 fail. A diagnostic rerun localized all five
ordinary failures and the seven surplus registrations to the ignored
`packages/pumpswap/dist/test/block0-drift.synthetic.test.js` artifact from
the earlier S110 attempt, with no corresponding source file at HEAD.
Removed only the orphaned, untracked build outputs for that test, its
fixture and the absent layout modules; no committed test or source was
deleted, changed or skipped to address this issue.

The second full run passed the workspace and system suites and all 19
offline E2E steps. The secret scan stopped on an ordinary prose sentence
in this handoff (false positive). Reworded that sentence; no scan rule,
allowlist, source test or credential changed.

**Final full verification: exit 0.** After a successful 56-gate tail
preflight, the third complete runner command passed: locked install,
build, typecheck, 4,093 workspace registrations (3,957 pass, 136 TODO,
0 failed/skipped/cancelled), 80/80 system tests, 19/19 offline E2E steps
and all 71 aggregate gates, including secret scan, commit scope,
protected regions, audit regressions, privacy and generated registers.
The runner independently re-verifies and owns the commit and push.
