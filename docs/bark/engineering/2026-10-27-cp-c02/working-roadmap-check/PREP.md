# CP-C02 Working browser-check preparation

The new `creator-studio/roadmap-feedback-check.mjs` is prepared and passes `node --check`. Actual execution is **NOT RUN** until WORKING supplies the frozen applied Claude patch commit. The independent patch author owns only app.js/index.html; this test branch changes neither those files nor schema, model, server, styles, draft/import/assistance helpers or validators.

The known baseline is retained separately by root: five nonblank roadmap lines reject in both contexts, preserving the last preview and export gate, but show only an internal error and no associated roadmap field error. This preparation does not repeat that baseline.

The checks use the existing studio harness/browser, validator and controls. They create two normal appearance-only saved fixtures before measuring and hash the journal files after those explicit fixture writes. Neither error feedback, corrections, export reads, accepted Load/Undo/Reset nor local import may alter those saved bytes. No financial model, semantic source restriction or new validation engine is introduced.

Desired behavior is checked at1440/390/320 on both curve and direct paths:

- Trusted native roadmap typing produces the known five-line error, with visible plain-language associated guidance and the original explanatory hint, stable IDs, aria-invalid and actual Chromium AX description. Text remains inert, focus stays on the textarea, last valid preview/last export/material disclosures/digests remain exact and export requests stay blocked.
- A four-line correction clears obsolete current marking and goes through the existing preview. Pending correction, an injected unknown transport failure and a genuine existing-validator non-count text failure are not labelled as count failure or treated as confirmed valid data.
- A deliberately held typed count-error response cannot mark a newer accepted edit or another accepted context. This is explicitly response-race fault injection, not a claim that the real validator rejected four lines.
- Accepted Undo/Reset/saved Load clear prior feedback. A real appearance-only local file is then inspected/reviewed/applied through the valid import boundary without stale count feedback; the test does not bypass the existing invalid-input import gate.

Native ordinary-typing focus is distinguished from deliberate user actions that move focus, such as activating saved-load confirmation. Chromium AX, keyboard and configured reflow/screenshots are scoped checks, not human screen-reader, native-device, participant or whole-WCAG2.2AA acceptance. No pixel-diff baseline or provider test execution is claimed.

Run only on the actual applied frozen candidate:

```sh
node phase-a/launchpad/overnight/creator-studio/roadmap-feedback-check.mjs \
  --output /absolute/new/owned/evidence \
  --runtime-commit EXACT_FROZEN_APPLIED_PATCH_40_HEX
```

The driver verifies candidate app/index and every included runtime dependency against that commit; read-only validator/model/server/style and existing helper sources must also equal the task base `c7fcea1a2210b26b8f56c03d08885982f81b7ae9`. Results retain exact source/driver pins, fixture writes, field/AX outcomes, screenshots, failure details and lifecycle cleanup. A failure is evidence to investigate, not permission for the test owner to edit the leased implementation. No credential, Mac process, provider transport or pilot setup action is performed here.
