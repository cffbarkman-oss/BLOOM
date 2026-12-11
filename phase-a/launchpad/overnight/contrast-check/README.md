# N33 neutral text contrast correction

Three scoped style tokens change from `--faint:#85818b` to `--faint:#96919b`: beneficiary, creator-studio and community. All Obsidian backgrounds, Champagne accents, font sizes/layouts and financial-positive green remain unchanged. No application, state, permissions, economic model or old evidence is edited.

The exact original root probes/receipts are retained under `baseline/` and pinned to their Git commits/hashes in `REUSE-RECORD.json`. `probe.mjs` reuses the root probe's computed-text contrast math, retaining full samples for before/after comparison. Checks use actual Chromium styles and composited ancestor background colors, rather than assuming a background from the token declaration.

The baseline reproduces7 beneficiary,11 studio and2 community failing text nodes in every tested layout. The corrected views have0 measured failures at1440×1050,390×844 and320×900. Minimum faint contrast changes from4.3425 to5.3749 for beneficiary/community and from4.1858 to5.1809 for the studio's tinted area. Small text retains the4.5:1 threshold; no element is enlarged or reclassified to pass.

```sh
node phase-a/launchpad/overnight/contrast-check/check.mjs --phase after
```

`--phase before` is the frozen baseline reproduction command and deliberately requires original style bytes; it is not expected to run against corrected styles. The preserved `evidence/before/RESULTS.json` records that actual run. The after command verifies every current style equals its original Git blob with exactly the declared single token replacement, and that the pinned browser/server/app/model files remain byte-identical. It checks model presentation and any journal bytes before/after reading/resizing, GET-only loopback requests, browser errors and horizontal reflow. Fresh before/after captures are in their separate evidence directories; source/history captures remain untouched. The community captures are positioned at the actual REV/message labels.

[Style integration](STYLE-INTEGRATION.json) records old/new style hashes without rewriting historical source receipts. This is implementer evidence pending independent review. The finite probe covers nonhidden laid-out DOM text, including below the viewport, over solid ancestor backgrounds. It excludes backgrounds needing image/opacity/gradient paint analysis, form-control placeholders and canvas/image text. It does not certify all WCAG criteria, native devices, screen-reader users or participant metrics. All tests use fictional read-only contexts, serial temporary browser/profile/harness lifecycles and disposable local directories. No new dependency, provider call, spending, stage, release or publication.
