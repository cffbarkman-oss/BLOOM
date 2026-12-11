# A26 · R2 fixture provenance and synthetic terms receipts

Date: 2026-12-06

Gate: G9 + G10 (provenance only)

Disposition: pass — F13-ASTRA-009, 010 and 011 are fixed pending independent review.

Assumptions-invoked: ASSUME-Q07-BARK-LAUNCHED-ONLY, ASSUME-Q14-OFF, ASSUME-Q09-NO-CALIBRATION-SOURCE, ASSUME-Q13-NIGHT-ORCHARD-DARK, ASSUME-Q05-DENY-EFFECTFUL

First implementation. All three original Markdown reproductions failed before edits on b82ec6b and passed after the fixes.

| Finding | Change | Regression evidence |
| --- | --- | --- |
| 009 | Each successful R2 read carries the synthetic flag, execution profile, request path and query as fixture ID, and SHA-256 of the UTF-8 JSON payload after bigint decimal conversion. The browser checks the header, envelope identity and digest before validating the existing wire payload and displaying the synthetic badge. | A loopback route walk covers discovery, empty search, project detail, evidence, holders, quote, feeds, profile, moderation, appeals, paper, listing and both scenario routes. It also checks changed payloads, IDs, lane metadata and missing headers. |
| 010 | Both scenario views withhold the ordinary R2 archive. Pure transforms of the public catalog coverage snapshot move its observation back one day or remove its population total. The renderer compares age against a fixed one-hour review window and checks coverage before showing the existing state and observed values. | The browser checks the prior date and unknown denominator, then supplies a validly hashed fresh observation under the stale URL and requires the error state. |
| 011 | Frozen receipts bind the synthetic flag, lane and test profile alongside the existing subject, scope, terms version, hash and bigint acceptance time. The consent prerequisite rechecks provenance and terms under the Q05 gate. | Detached receipt evaluated in separate test, localnet, devnet and production processes. Only test accepts it. Changed lane metadata is rejected. |

The old listing test compared the raw route body with the exact listing record. It now compares the envelope payload with the same record and independently verifies the enclosing provenance. The terms receipt equality assertion retains all old fields and additionally requires the three lane fields. The generated API client still validates every market and social payload. There are no new screens or screenshot baselines.

## Verification

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Chromium accessibility and screen journeys | 7 / 7 / 0 / 0 | 8 / 8 / 0 / 0 |
| Web Node tests | 14 / 14 / 0 / 0 | 16 / 16 / 0 / 0 |
| Compliance Node tests | 7 / 7 / 0 / 0 | 8 / 8 / 0 / 0 |
| Workspace runtime | 3955 / 3821 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Evidence is synthetic. The loopback server and screen checks use the test profile. The paper fixture uses seed 42. The unchanged display properties use 20261203, 42 and 314159. The retention properties use 13, 29, 20261203 and 2147483647. The new route, scenario and receipt cases are deterministic. Devnet transaction evidence is unavailable. These checks do not qualify a provider or satisfy G7 or G8.

Implementation and regression files are in apps/web/src (app, preview, release-two, release-two-fixture, fixture-envelope.synthetic and observation.synthetic), apps/web/style.css, apps/web/test/release-two.{mjs,test.ts}, packages/frontier-compliance/{src/review,test/review.test}.ts and scripts/frontier/r2-devnet-smoke.mjs. The assumption generator, F13 register, privacy inventory, protected-change rows and generated indexes record the change.

Both forced and incremental TypeScript builds reordered two members of the inferred legacy conflict type in the fees history declaration after the receipt change. An explicit return type in packages/frontier-fees/src/store.ts preserves the original declaration byte for byte. The composition test retains its exact SHA-256 assertion, e496b8b94903d545fa0251710e3a41ab1f6675d9bdad1337a8b5d58d9de672f7.

All 19 offline end-to-end steps passed. The A19b/A20b Chromium command ran with the A18 libraries and font configuration. The flagged devnet smoke verified genesis read-only and the consent refusal. Its marketplace data came from the loopback synthetic server.

Sol's independent reproduction rerun, human G9 accessibility review and counsel/Charlie G10 review remain outstanding. Public activation remains gated.
