# PS04-P05 / PS08 — pure V2 workspace codec prerequisite

26 October 2026. Pure codec and tests only. **No4/8-pane UI, storage migration, rendering, server route, action engine or runtime integration is delivered or activated.** The historical P04 feasibility report remains unchanged.

## Exact schema and API

`device-workspace-v2.mjs` imports the unchanged original `validateWorkspace`/`seedWorkspace` and `validatePresentation`/`PRESENTATION_BYTES`. It does not duplicate presentation validation or add a storage engine.

```js
{
  schema: 'LOCAL_CHART_DEVICE_WORKSPACE_V2',
  revision: 0, // caller-owned nonnegative safe integer; never advanced by this codec
  desktop: {
    count: 2, // exactly 1, 2, 4 or 8
    active: 'a', // must be within the visible prefix for count
    panes: {a: presentation, b: presentation, c: presentation, d: presentation,
            e: presentation, f: presentation, g: presentation, h: presentation}
  },
  mobile: {active: 'a', panes: {a: presentation, b: presentation}}
}
```

All eight desktop presentations are required at every count;1/2/4 hide presentation slots rather than removing them. Visible IDs are the fixed ordered prefix a…h. Mobile preserves its existing independent A/B slots and a single active focus; no desktop-to-mobile inheritance, new comparison policy or mobile eight-pane promise is inferred. IDs and pane counts are engineering identities for the approved desktop family, not account/symbol/financial authority or a paid/customer cap.

Exports:

- `validateWorkspaceV2(value,bounds)` validates exact records and returns detached presentations normalized by the existing validator.
- `parseWorkspaceV2(text,bounds)` is V2-only with a UTF-8 bound before JSON parsing; it does not silently admit V1.
- `serializeWorkspaceV2(value,bounds)` validates then emits compact JSON. It is not a signature/authentication or cross-order canonical-hash protocol.
- `convertWorkspaceV1(value,additionalPaneSeed,bounds)` explicitly validates the in-memory V1 through the original validator, preserves its revision, desktop A/B/active and mobile content, and adds C–H using the **required caller-supplied validated seed**. Initial desktop count is2, matching the original two-pane workspace. No source string/key/slot is mutated or guessed.
- `seedWorkspaceV2(presentation,bounds)` composes the old `seedWorkspace` and explicit conversion, using one caller-supplied presentation with independently detached slots.
- Constants expose the schema, frozen IDs/counts and bound: eight desktop plus two mobile presentations, each with the existing maximum `PRESENTATION_BYTES`, plus the same conservative4,096-byte envelope convention. Every per-presentation constraint remains unchanged.

Changing count is an explicit caller-owned copy followed by validation, not an action/reducer. Hidden desktop focus is rejected rather than silently reassigned. Down/up selection does not increment revisions or erase hidden settings.

## Future consumer boundary — not activated

A future admitted consumer should continue reading V1 with the unchanged parser/key. It can explicitly preview:

```js
const old = parseWorkspace(oldRawText, bounds); // existing V1 API
const preview = convertWorkspaceV1(old, explicitlyChosenAdditionalSeed, bounds);
const four = validateWorkspaceV2({
  ...preview,
  desktop: {...preview.desktop, count: 4, active: 'd'}
}, bounds);
```

Then show exact preserved A/B/mobile data and C–H seed choice for review. Neither `four` nor serialization writes anything. A separate storage/UI admission must select a versioned save boundary and migration/review behavior, preserve the original V1 bytes/key and existing uncertainty/corrupt/quota protections, and bind current source/version/context. Existing V1 runtime intentionally rejects V2. No import, auto-migration, new key or broadened V1 parser was inserted into the app.

The later rendering boundary still needs actual1/2/4/8 plots, compact tools/resource qualification, fixed-route/source/CSP changes if admitted, focused mobile and named-layout integration, concurrency/latest-intent handling and independent acceptance. This codec provides strict data preparation only; it does not establish those behaviors or production/native/security readiness.

## Focused evidence

`node --test phase-a/launchpad/overnight/chart-study/device-workspace-v2.test.mjs` — **13 passing tests**, zero failures. Coverage: every count/visible active identity; down/up retained presentations; independent mobile; V1 raw bytes/revision/content; explicit seed; separate V1/V2 formats; detached aliases; bad counts/IDs/focus/revisions/unknown account/symbol/history fields; accessors, nonenumerable/symbol/prototype surprises without invoking getters; delegated presentation/bounds validation; malformed/oversize text; ten near-maximum accepted presentations and rejection of one additional invalid row; known-field accessors; all supported legacy presentation versions inside an original V1 workspace.

`NODE-RESULTS.txt` retains the actual output. `SOURCE-REUSE.json` binds the two new files and verifies unchanged V1 parser/key/module, presentation validator, rendering/server/library, data/studies, journal, financial models and shared verifier against base `a3e7174`. No browser/480-test campaign or old financial-model rerun occurred. `EVIDENCE.json` records the docs/source/test hashes; independent review remains pending.

## Authority and phase

Initial conservative author allowance ends14:01:34.186541 UTC, maximum20 minutes including checks/evidence/freeze; first observed tool work13:42:05 UTC. Exact final stop/candidate is separately reported to root. Total author correction reserve5 minutes is not automatically started. All PS08 contributors remain within the separate50-minute aggregate limit; root exclusively updates ledgers/registers. Same existing model/resources, no new agent/package/external call, financial execution or spend. No automatic follow-on implementation.
