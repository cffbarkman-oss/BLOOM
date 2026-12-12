# N31 independent finite touch-evidence review

Accepted for this bounded local evidence task: `80b028f20170648eebec3af380f901973bb8a601`, incorporating guard fix `d5141785997cec9cc8c1446a04eb569aa6f7b536`. The original runner is `39f3fd8f7ecb192aa686b94b339411624f8c85d8`; the earlier current-run supplement is `a67415982578ea9d7212962748472a937a371939`. No remaining material finding in the reviewed scope. Configuration was inherited unchanged; effective model/effort/speed is not observable.

## Finding closure

The P3 recorded in `N31-INITIAL-FINDING.md` is closed. The unchanged `n31-kernel-binding-repro.mjs` now proves the verifier reads the actual imported kernel and rejects its corruption. The additional independent script also rejects corruption of the served original SVG. The actual kernel remains `4830b32d834780b4861470d1ff2ca9670b43521829ddd15c4ee27a4eca2b309a`; the SVG is `c241d22d70efea029fce540c1398f1914a016364135ca26439042b6eb08803e5`. This was an evidence-coverage defect, not an observed financial/runtime change.

The strengthened inventory has 55 explicit current paths, including both dependencies. The historical 48-path original and 53-path current receipts are preserved as historical, not silently relabelled complete. This is an enumerated source guard, not an automatic transitive dependency analyser. The old current supplement's 7 files/14 preservation records, guard fix's 5/20, and final supplement's 8/26 were checked against their respective Git objects. Current bytes were checked where the receipt claims current applicability; historical verifier bytes were checked at the historical commit.

## Actual independent checks

Disposable checkouts were used; implementation, original evidence and previews were not changed.

- Original command: `node phase-a/launchpad/overnight/mobile-check/check.mjs --evidence-subdir independent-baseline` at `39f3fd8`, using runtime `ff8d1e87328d19c33966bf71e37720de9fbcdbba`: five flows passed.
- Corrected command: `node phase-a/launchpad/overnight/mobile-check/check.mjs --runtime-commit b0fb813b904dc7d92ee78bdbd093caf75f9c7e5d --evidence-subdir independent-current` at `80b028f`: five flows passed. `node --test phase-a/launchpad/overnight/mobile-check/source.test.mjs`: four passed.
- Both runs recorded 25 trusted, expected-target touch taps, 19 touch scroll gestures without click events, 13 explicitly non-touch setup steps and six 390x844 PNGs. Source hashes were checked against both actual disposable bytes and the selected Git runtime. All 12 PNGs were visually inspected (the order screenshot is byte-identical between runs). Creator/trader unknown states retained their pending/reserved meaning; the appearance and unsent-support confirmations remained explicit. Native Chromium touch/focus highlighting is visible and is not an authored financial status claim.
- `n31-independent.mjs BASELINE_ROOT CORRECTED_ROOT` checks those raw events, exact image hashes/dimensions, source bytes and kernel/SVG negative controls. A separate tiny loopback Chromium page proves the helper refuses covered and disabled controls without recording successful taps, then scrolls to an offscreen target and activates it once with a trusted event. The test page's viewport meta was corrected during fixture preparation; no product or driver change was used.
- The independent helper and all temporary local servers/browser processes clean up in `finally`. No external provider or installation was used.

The raw runs are preserved in `N31-baseline-run/` and `N31-current-run/`. Their RESULTS hashes are respectively `24508699a08234e43d45bf75f353811b4a6862264253ed90d7c8dd30fec929a8` and `bac06be8656bb4d220f3afe951941092faf0ae8008425601a432cbc5e61a717d`.

Independent script SHA-256: `97c90b263fc78165e9533007fecfa6287757aa8ab9947e033f531318c01f66f4`. Independent result SHA-256: `25e63addb59dfdc34e79f378e54dc8607d98679f161d2f90f8ba8437e6372a37`. Unchanged finding script: `fc2f055136f9d26e3133c12aa50f66e48b2af511f13742c31bb2ca2607cf2fe7`; corrected result: `2ef96c0184dd861059b209b1e76b53bf5633a8a7a6625d2f56da3f156183f323`.

## Limits

This accepts finite emulated-touch evidence and the corrected source binding only. There were no physical devices, participants, native accessibility qualification, new financial-model qualification or production acceptance. Direct setup operations remain setup, not touch evidence. The selected current runtime includes N32 code; these five interactions do not independently accept that component, which remains a separate review. No signing, broadcast, actual funds, provider, deployment or external execution authority is implied.
