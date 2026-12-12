# N33 independent contrast review

Accepted in the finite stated scope: `9918b294c8c3e4b7b58d9adcadca6a83c4577503`, with the separate N17 test-only provenance addendum `1d98e1d9c0354c1d9fcbc9c1b613a27fd95afdd7`. No material finding remains in these changes. No runtime/model authority or broad accessibility acceptance is added. Inherited configuration is unchanged; effective settings are not observable.

## Actual checks

In a disposable exact checkout, ran `node phase-a/launchpad/overnight/contrast-check/check.mjs --phase after`. Then restored only the three original CSS blobs from the recorded base, in that disposable tree, and ran `--phase before`. Both completed, including cleanup. All nine actual before/after PNGs were visually inspected. The source-owned worktrees and historical evidence were not changed.

At 1440x1050, 390x844 and 320x900, the independent run reproduced 7 beneficiary, 11 studio and 2 community failing text samples per viewport before the change, and zero afterward. The minimum faint contrast changed from 4.3425 to 5.3749 for beneficiary/community and 4.1858 to 5.1809 for studio's composited background. The threshold remains 4.5 for normal text. Both full generated RESULTS files exactly reproduce the candidate bytes:

- Before: `140af724cc47b52ffa000100a481393e12d9ec55c5b01dc5fbfad23beeb42fa9`.
- After: `34f89fcaf0e953b811be206fbe370ff011b30a5a22e5bc7acfd0e403a2ce652d`.

The source diff across the three components is exactly one `--faint:#85818b` to `--faint:#96919b` replacement per stylesheet. Fourteen source pins and two original evidence copies were checked against Git and declared hashes. No application/server/model/browser bytes change. The actual browser checks retain state and journal hashes, enforce GET-only loopback requests, check horizontal overflow and report no browser/console/CSP errors.

`n33-independent.py` independently compares 688 corresponding rendered text samples across the nine viewports. Text, element, class, background, font size/weight and threshold are unchanged; only the intended foreground changes. It recalculates the ratios from RGB/background values. It also proves the actual source gate rejects unrelated CSS and application-byte edits. Script SHA-256: `17d7084701642f4b67836fa69b72e2f59da9b7615b76bf9402e41dd96ce3341e`; result SHA-256: `ccd93ff44491ae2886af6c9e8eef6badf39de3903660423a8599bd03d6d1f60a`.

## N17 compatibility addendum

Reviewed the one-line source-classification change and the explanation, retaining the original failure log. The N17 server serves its own stylesheet; it does not import the beneficiary stylesheet. The original REUSE record remains unchanged, and the borrowed pattern is now checked at its recorded `9e1f6b156e1dbd4ab67fec4a9a15685d147b99bd` Git blob. The other current checks remain current.

`node --test phase-a/launchpad/overnight/progression-study/model.test.mjs` at exact `1d98e1d9c0354c1d9fcbc9c1b613a27fd95afdd7`: 11 passed. The independent script proves a false historical pattern hash still fails and a current browser-helper corruption still fails. This is a provenance correction, not a new progression formula/runtime acceptance.

## Limits

This tests finite laid-out DOM text over solid/composited ancestor backgrounds. It excludes gradient/image paint, opacity groups, placeholders, canvas/image text, comprehensive WCAG/accessibility criteria, physical devices, assistive-technology users and participant testing. No financial mechanics, permission, payment, provider, public release or production qualification changes.
