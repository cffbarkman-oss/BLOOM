# N41 — optional prewritten assistance inside creator studio

The studio now offers the existing N18 prewritten fixture proposals alongside manual editing. It is optional and free in this local study. There is no inference, external prompt transmission, model/provider selection or production allowance. Applying a suggestion changes only the validated editor/preview; Save, export and creator attachment remain separate explicit flows.

The unchanged `creation-assistance-study/model.mjs` is the sole server review/apply implementation. Two narrow `/api/assistance/review` and `/api/assistance/apply` POST routes reuse its exact functions under the existing token/origin/method/JSON/size checks. `assistance-catalogue.mjs` is a data projection of the existing fixtures, with availability derived by that model for the known fixtures. Blocked examples remain selectable for explanation but cannot be reviewed/applied; this is not a general safety classifier.

`assistance-contract.mjs` is a response-binding check, not a second authoring model: it uses the unchanged appearance validator, the exact known fixture data and the existing sorted-JSON/SHA-256 protocol to verify returned before/proposed content, full context, path, proposal and review digest. Tests compare its expected messages byte-for-byte by value with N18 outputs on both paths. It rejects substituted/missing responses before adoption. No suggestion is accepted solely because a request returned 200.

The studio remains the single editor and shared epoch owner. Assistance also carries a component cancellation token for selection/consent/decline and asynchronous hashing. Manual changes, reset, path, saved load, import intent, selection and withdrawn consent invalidate earlier work. A successful apply adds one ordinary appearance undo entry, keeps other appearance fields, and never writes the saved journal. A late explicit save acknowledgment still updates saved metadata without overwriting newer assisted text.

## Evidence

35 Node tests pass, including existing studio/import/draft-admission tests and new contract/source checks. Eight actual Chromium groups cover both paths, exact diff/decline/apply, preserved links/sections/art/context, blocked and substituted responses, delayed review/hash/apply, eight invalidation causes, transport uncertainty, saved-state nonmutation, late save acknowledgment and restart independence. Desktop/390/320px captures and native keyboard apply/decline checks are retained.

Existing browser regressions also pass with their output directories relocated only: 13 studio, 15 draft and 11 import groups. Their original scripts and captures remain unchanged; `REGRESSION-RUNNERS.json` records source and executed hashes. No old financial source/model test was rerun as new qualification.

```sh
node --test phase-a/launchpad/overnight/creator-studio/*.test.mjs phase-a/launchpad/overnight/creator-studio/{draft-admission,assistance-integration}-2026-10-26/*.test.mjs
node phase-a/launchpad/overnight/creator-studio/assistance-integration-2026-10-26/browser-check.mjs
```

`SOURCE-RECORD.json` preserves the source checkpoint. `INTEGRATION.json` binds changed studio runtime and explicit old-test compatibility. Existing N18/N11/N24/N28 receipts remain historical. The server checks immutable N18 model/appearance/model source hashes before opening its local harness. The current server hash must be admitted explicitly by any later launcher assembly.

Independent review, real AI quality, physical devices and production integration are not established. No library/package installation, provider call, signing, financial operation, publication or release occurred.
