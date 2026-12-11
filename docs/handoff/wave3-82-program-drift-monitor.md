# Wave 3 — 82: Program drift monitor

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`, starting
HEAD `841d82c`; clean at entry. Runner commit reference:
`Prompt: wave3-82`. No Git writes. Read the handoff index, prompts
53, 79–81, current audit/frontier material and the prior A08 and A17
handoffs on the separate frontier ref. No other branch was changed.
Parallel drafts were prepared outside the worktree and integrated here.

## Steps completed

1. [Program inventory](../programs.json): 19 records covering the pinned
   program-specific decoder identities and their devnet candidates.
   Four documented candidate deployments (DBC, DAMM v2, LaunchLab, CPMM),
   two standard SPL program identities, and eleven exact repo-pinned
   addresses without a verified devnet binding are read targets.
   The latter remain unqualified even if a read succeeds. Two distinct
   Raydium mainnet decoder IDs are explicitly unavailable devnet
   bindings; the devnet candidate IDs are not accepted by the existing
   hardcoded mainnet decoder registry. System/ATA/compute-budget labels
   are not independent byte-layout decoders. No mainnet lookup rows
   were added in this runner. All decoder module paths and public
   identifier syntax were checked.

   Source and formatting-independent full IDL digests for both MIT
   Meteora SDKs (2.0.1 DBC / 1.5.1 CP-AMM) and the two published Raydium
   release IDLs were independently recomputed from locally available
   artifacts only after matching the existing raw source pins. The two
   Meteora canonical digests also agree with A08. Retained only metadata
   facts and digests; existing MIT notices remain in place. The Raydium
   source IDLs include their mainnet program address, so the full digest
   deliberately does not erase a devnet-address difference. Other
   expected IDL versions or digests are null where not pinned.

2. [Read-only monitor](../../scripts/program-drift.mjs): exact opt-in,
   explicit official public HTTPS cluster-root endpoint(s), no default
   provider, redirect, credentials, authentication, transactions or
   network method other than finalized `getAccountInfo`. Preflight all
   enabled cluster URLs before reading; the same explicit devnet URL can
   be supplied by the existing BARK_RPC_URL fallback. Mainnet requires
   its own flag and URL plus reviewed inventory rows. Sequential reads,
   finite response/IDL size and deadline bounds, and monotonic minimum
   context slots. Validate upgradeable loader states, canonical
   ProgramData pointer, fixed header, deployment slot, authority option
   and legacy Anchor IDL PDA-derived address, owner, internal account
   discriminator, declared length and zlib/JSON structure. Hash the
   allocated ProgramData payload and full object-key-sorted IDL.
   Duplicate JSON members and unsupported formats are refused.
   All differences appear in bounded reason codes; primary status is
   unchanged, upgraded, authority-changed, idl-mismatch or unavailable.
   Unknown pins and malformed or partial evidence cannot match.
   Output is JSON to stdout, including expected/observed values and
   context slots, with no raw bytes, provider detail, endpoint values or
   automatic baseline update. Authentication refusal stops further
   reads; no key is fetched. The `pinsMatch` field is not admission.

3. [Synthetic account fixture](../../scripts/program-drift.synthetic.json)
   and [offline regressions](../../scripts/program-drift.synthetic.test.mjs):
   deterministic invented RPC account observations, independent address
   and digest witnesses, opt-in and mainnet exclusions, read-only
   methods, all five statuses, multiple simultaneous differences,
   missing baselines, immutable authority, malformed/missing loader
   and IDL data, context/deployment slot checks, unsupported kinds,
   duplicate JSON keys, unverified probe targets, excessive/malformed
   content, sanitized provider rejection, auth-stop across clusters,
   manifest/source consistency and default CLI JSON. One named F6
   TODO retains the independent qualification/runtime admission boundary.
   The offline aggregate runs the script selftests, never the live CLI.

4. [Runbook](../runbooks/program-drift.md): response per status and
   manual fail-closed decoder pause practice, independent requalification,
   preserving gaps/history, no automatic resume or pin promotion.
   Reviewed source-only privacy inventory (transient account reads with
   report-only stdout, no independent retained store) and environment
   contract. This does not implement a runtime registry or touch guarded
   decoder consumers.

## Files changed

- `docs/programs.json`, `scripts/program-drift.mjs`,
  `scripts/program-drift.synthetic.json`,
  `scripts/program-drift.synthetic.test.mjs`.
- `docs/runbooks/program-drift.md`, `docs/env.md`, `.env.example`,
  `scripts/check-all.mjs`, `docs/verification.json`; generated
  `docs/verification.md`, `docs/review/attack-surface.md`,
  `docs/frontier-todos.md`; reviewed `docs/privacy-data-map.md`.
- This handoff and generated `docs/handoff/INDEX.md`.

No existing tests or expectations changed. No application, package,
runtime dependency, protected path/region or approval ledger changed.
No transaction formation, key material, signing, money maths or
program writes. F17 KEEP remains untouched.

## Audit disposition and STOP notes

No audit ID assigned or newly closed. Prior audit dispositions including
AUD-016/F17 remain unchanged at `841d82c`; see
[OPEN](../audit/OPEN.md) and [FIX-STATUS](../audit/FIX-STATUS.md).
No new F16 deferral. A08's historical executable observations were
explicitly unqualified and cannot be used as approved executable pins.
All expected executable digests, deploy slots and upgrade authorities
are therefore null in this checkout; no current deployed ABI or
authority claim was made. Non-upgradeable loaders and non-legacy
IDL publication formats are not decoded by this monitor. On-chain
publication may exist in an unsupported format.

**No STOP condition** encountered: no drift opt-in or RPC configuration
was set in the runner, and no live reads were attempted. The default CLI
produced 19 unavailable rows and no RPC. The monitor is report-only
and a public endpoint returning authentication refusal would stop the
manual read. Missing observations and independent baselines remain
unavailable, not safe.

Open frontier boundary: [F6](../frontier/meteora-raydium-transactions.md)
requires independent cluster, executable, upgrade authority and ABI
qualification before binding any runtime decoder admission. The
[monitor boundary](../../scripts/program-drift.mjs) and
[TODO regression](../../scripts/program-drift.synthetic.test.mjs) are
registered in the [frontier TODO registry](../frontier-todos.md)
(288 markers, two added). [F15](../frontier/README.md#f15-small-boundary-items)
action-level pause remains unknown; do not infer pause masks or locks
from a deployment report. F13 review is pending. Code written and tests
passing are distinct from independent review and production readiness.

## Verification

Baseline from [prompt 81](wave3-81-frontier-status-register.md). System
tests are included in workspace runtime counts; script selftests are
separate.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,686 / 3,551 / 135 / 0 | 3,686 / 3,551 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Program drift script selftests | 0 / 0 / 0 / 0 | 27 / 26 / 1 / 0 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Focused drift selftests passed 26/27 with the one explicit TODO,
zero failures, no skips or cancellations.

**Final full verification: exit 0** (415 s; Node v22.23.5, npm 10.9.9).
Install, build, typecheck, workspace and system tests passed. No failures,
skips or cancellations in either runtime suite. Offline E2E: 19/19.
Aggregate: all 57 gates passed (62 expanded CI entries), including
the new program drift selftests, protected-regions, frontier-boundary,
secret scan, privacy inventory and OpenAPI compatibility. The preliminary
secret scan found ordinary prose resembling seed words; rephrased the
lines without changing scanner rules or test assertions. The complete
verification then passed. The runner independently re-verifies and
owns the commit/push.
