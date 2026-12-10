# A19b · Release-one fixture acceptance

Date: 2026-12-05

Disposition: pass-with-limitations — all ten screens exercise disconnected fixture states. The devnet buy and independent G9 review remain open.

| Round-one STOP | Round-two treatment |
| --- | --- |
| A19 stopped at R1-04 because F3 devnet consent was unavailable. | Create, buy, sell and claim intents lead to incomplete review, correction, receipt inspection and support. A separate synthetic transfer uses the actual A03b quote, correction and single-use reservation port in the isolated test host. |

## Fixture acceptance matrix

| UI-SPEC §6 target | Implemented and checked in R1 |
| --- | --- |
| All ten screens | Each route has named loading, empty, partial, unknown, unavailable, conflicting, stale, invalid, missing, offline, limited, expired, wrong-scope, denied and pending read conditions. Bound synthetic demo, paper, event and live-labelled readers have separate read-only states. Signed-out and insufficient-grant snapshots clear the previous selection. Historical state examples are selected explicitly. The source and scope remain visible. Backgrounding, restored pages, network changes and scope denial clear private selections. |
| Studio and project, R1-01–03 | Discovery filters and explicit commitment. Quick curve, advanced direct pool, exact draft supply, preview, local save and correction. Buy and sell keep their own requested side, units and return target. Density selection stays disabled throughout the order form. |
| Review and receipts, R1-04–05 | Review shows the nine charge categories, unavailable terms and correction for launch intents. The separate F3 transfer displays the full quote hash and review digest, exact fee fractions and integer charges, asset decimals, physical sources, retry bounds, recoverable reserve, assumed sheet, recipient and expiry. The test clock is frozen. A correction invalidates the first selection and requires fresh acknowledgement. The host checks the displayed review digest before F3 consumes the grant. Possible exposure, confirmed, finalized, disputed and reconciled examples remain distinct. |
| Lifecycle, claims and support, R1-06–07 and R1-10 | The historical lifecycle selector preserves the project and actual stage, including all thirteen record labels across the four projects. Pause, parity and protection gaps remain visible. Claims distinguish accrual, backing, reservation, partial delivery, full delivery and discharge. Claim review has an unknown amount. Correction and escalation append to the local case history. Reopened cases and payment records confer no payout authority. |
| Account and community, R1-08–09 | Signed-out recovery and exit inspection, stale/revoked access, explicit recovery outcomes, creator and participant views, held/denied/removed content, duplicate acknowledgements and appeal dispositions. The appeal link preselects moderation case intake. Suppressed bodies are withheld. |
| Accessibility and visuals | The Chromium suite walks the seven applicable §5 journeys, tests correction, accessible names, disclosure visibility, 24 CSS pixel targets and reflow at 320, 768 and 1440 pixels. It repeats the common fault matrix at 320 pixels with 200% root text, reduced motion and forced colors. A18 covers keyboard navigation, focus return, contrast and the unchanged pixel baselines. Automated coverage is fixture evidence only. |
| Privacy and transport | Loopback GET-only preview. Browser test bindings live solely in a separately bundled test entry and run against a host-side in-memory store. No wallet host, signing adapter, mutation endpoint, external fetch or client-controlled profile. Non-test F3 composition throws. The Q13 public entry remains closed. |
| Marketplace and paper | Release-two rows remain under A20/A20b. The existing browser suite also runs the R2 regressions. |

## Evidence still required

blocked: devnet evidence — a devnet buy needs a buy-specific F3 review and durable single-use guard, qualified A08b program binding, A11 wallet admission, approved eligibility, faucet SOL, and a matched finalized receipt. See [R1-DEVNET-FLOW.md](../frontier/R1-DEVNET-FLOW.md).

blocked: independent G9 accessibility and disclosure review — a different reviewer must inspect the full process with assistive technology, approved visual references, locales and target devices. G10 precedes any public use.

## Files and assumptions

The UI changes are in `apps/web/src/app.tsx`, `screens.tsx`, `case-trail.tsx`, the shared read-status presenter, the two new synthetic presentation modules, the transfer JSON fixture and web styles/config. Browser and rendered-screen tests live in `apps/web/test`. The F3 test fixture permits a caller-supplied aggregate input cap while preserving its prior default. The release evidence prerequisites, protected-change rows, privacy map, assumption generator and generated count, handoff and status registers accompany the UI changes.

assumptions-invoked: ASSUME-Q13-NIGHT-ORCHARD-DARK, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q08-ACID-STORE, ASSUME-Q07-BARK-LAUNCHED-ONLY, ASSUME-Q14-OFF, ASSUME-Q09-NO-CALIBRATION-SOURCE

Synthetic, test-profile UI and F3 evidence only. The existing shared R2 preview also initializes its A20 fixture assumptions. F3 supplies its own simulated backing and proves reservation mechanics only. No provider qualification, G7/G8 evidence, devnet transaction, explorer link or real settlement. Q01–Q17 remain unanswered. The fixed transfer examples use inputs 300 and 9007199254740993 in integer base units. No random seed is needed for either. The inherited exact-display test uses 20261203, 42 and 314159 with 1,000 cases each.

## Verification

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace runtime | 3850 / 3715 / 135 / 0 | 3851 / 3716 / 135 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Web Chromium | 5 / 5 / 0 / 0 | 7 / 7 / 0 / 0 |

Item command: `npm run test:browser -w @bark/web` with the A18 Chromium shell, DejaVu font configuration and browser libraries. The test host recompiles its fixture-only browser entry and compares every served transfer row to the F3-derived fixture.

The flagged read-only A19 smoke also exited 0. It verified devnet genesis and the generated client’s consent refusal with dispatch disabled. The runner reported zero faucet SOL.

The clean runner verification exited 0 from npm ci through npm run check, including all 19 offline end-to-end steps. The seven Chromium tests also exited 0. No existing screenshot baseline, guard or test expectation was relaxed.
