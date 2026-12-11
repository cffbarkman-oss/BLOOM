# Night Orchard colour-only study

Owner-selected direction: Night Orchard. Final palette remains open. This directory owns only derived colour variants; `phase-a/public/` and the original six previews remain unchanged.

Three palette token sets live in `tokens.json`. `generate.mjs` copies the original HTML/JS byte-for-byte, substitutes only CSS colour literals and SVG colour literals, and appends colour tokens plus colour-only chart paint overrides. A narrowly scoped `grayscale(1)` paint filter on `.wordmark span` and `footer b` removes the intrinsic green pigment of Chromium's ✳ colour-emoji glyph without replacing the glyph/font or altering geometry. The footer filter covers its existing whole `<b>` including `bark` text. This is the only explicit computed-style exception; every other non-colour property still compares exactly.

The original mixed rising/falling chart is a single path. It remains neutral; an all-green series would falsely mark falling segments positive. There are no gain numbers or independently marked positive financial segments in this frozen fixture. `financial-positive` is a distinct reserved CSS token, intentionally unused. `Synthetic`, account acceptance, controls, branding, surfaces and illustration do not use green. The adapted Paper Moon palette preserves the original DARK hierarchy (`#141b1c` background, `#1e2929` surface, ivory `#f0f0e6` ink and pastel sage `#b3e7ab` accent in the original CSS). The corrected non-green equivalents use dark `#19191f` / `#262632`, original ivory ink and pastel slate-blue `#d8d8f0`. Original `art/moon.svg` colour-role luminances are preserved within 0.004 absolute relative luminance; the token evidence records each pair. No Paper Moon geometry is imported. The earlier light interpretation of variant three is superseded.

Run from the repository root, using the already reviewed TypeScript 5.9.3 installation (no installation):

```sh
node /workspace/BARK-phase-a-2026-10-25/phase-a/node_modules/typescript/bin/tsc -p phase-a/tsconfig.json --outDir phase-a/colour-study/runtime --declaration false
node phase-a/colour-study/generate.mjs --only=paper-moon-slate-ivory
node phase-a/colour-study/render-check.mjs
```

For this corrective checkpoint, variant 1/2 source trees and all four PNGs must match `b725f78b7864a54f9d5f728276408e7011b8077e` exactly. The generator accepts `--only=<palette>`; the renderer checks all six invariants but compares any fresh first-two PNG captures to frozen hashes without rewriting their files.

The committed runtime is derived only from the existing reviewed TypeScript source; no new implementation or upstream code is imported. The renderer serves ephemeral loopback routes: `/baseline/` resolves unchanged `phase-a/public/`; `/variants/<palette>/` resolves derived files; any `/runtime/` request resolves this shared compilation; `/previews/` resolves the owned artifact directory. HTML/JS asset references need no mutation. These are test harness routes, not new product routing.

The renderer uses installed Chromium/native Node CDP, an isolated temporary profile, a bounded 12-second CDP timeout and bounded readiness loops. It closes the browser, loopback connections/server and profile in `finally`. No providers, live feeds or external page requests are used. Hidden scrollbars and primed full-page capture are matched between the baseline and every colour variant.

Checks include original tracked-source/preview hashes against `12867b9`, source colour-stripped equivalence, original-relative full DOM text/non-colour computed-style/box/pseudoelement/SVG-geometry equality at both viewports, a deliberately detected/restored spacing mutation, computed HSL green audit, and native-browser canvas analysis of all final PNG pixels for green. Canvas is used only to inspect final screenshots, never to edit or compose them. The compact comparison is a fresh Chromium render of HTML containing the six originals.

Open `docs/bark/phase-a/2026-10-25/colour-previews/index.html` for a portable image viewer; its six full-resolution PNG links are relative. The compared pages retain historical source wording, including artwork alt text that mentions green and a closing description of three original directions. Viewer labels clarify the current colour-only comparison outside the unchanged page. The screenshots are fresh default demo/modular synthetic state, not the previously action-exercised state of some historical previews.

Requested coordinator dispatch: `gpt-6.1-sol` / `high` through supported collaboration overrides. Effective runtime model/effort and Fast are unobservable. Fast was not requested. No paid API/provider calls, dependency installs or new spending; inference billing is unobservable. No final palette approval, accessibility certification, physical-device testing, production qualification, merge or deployment is claimed.
