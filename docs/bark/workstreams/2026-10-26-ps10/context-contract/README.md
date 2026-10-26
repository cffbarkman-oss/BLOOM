# PS10-P02 — read-only selected-project context

26 October 2026. **Contract and explicitly authored synthetic fixtures; consumers are not integrated.** New files only. No existing chart, interface, order, server, journal, model, balance, permission or saved presentation was changed.

The missing PS09 association is now explicit for `mock-solana` + `mock-orchard` and `mock-lantern`. Exact network and fixture identity select a new versioned dataset/instrument descriptor. `mock-orchard-echo` shares the ORCH ticker but remains a separate identity with missing data. Labels, quote ticker and numeric scales do not establish equivalence. Existing standalone Moss remains unbound to a project; the advanced `mock-base` / `mock-quote` account remains unmatched to every selected project.

## Contract

[Implementation](../../../../../phase-a/launchpad/overnight/context-contract/index.mjs) · [inspectable new facts](../../../../../phase-a/launchpad/overnight/context-contract/fixture-facts.json) · [consumer plan](CONSUMER-PLAN.md) · [evidence](EVIDENCE.json).

| API | Result / boundary |
| --- | --- |
| `resolveProjectContext({network, fixtureIdentity})` | Frozen `BARK_SELECTED_PROJECT_CONTEXT_V1`, exact selection key and explicit `MATCHED`, `MISSING` or `UNKNOWN` disposition. No ticker/case/network fallback. |
| `validateProjectContext(value)` / `contextFingerprint(value)` | Shared canonical JSON guard plus exact authored context binding. Unknown fields, changed identity/dataset/source/units/schema or authority additions reject. Selection is captured before async hashing; mutable caller data is not read afterward. |
| `makeContextRequest` / `encodeContextRequest` / `decodeContextRequest` | Strict canonical `BARK_SELECTED_PROJECT_REQUEST_V1`: schema, network, fixtureIdentity, datasetId, datasetRevision only. Maximum2048characters, canonical JSON only, no duplicate-key ambiguity, stale dataset version, quantity, price, account, consent or permission fields. |
| `datasetForContext` | New completed synthetic OHLCV in explicit quote-price units; null bars for missing/unsupported data. Existing generator output is checked against its exact canonical digest before use. |
| `chartProjection` | Exact lossless projection of new quote-price integers into the existing chart display scale; reused `validateBars`. No rounding, order tick or market quote. |
| `standaloneChartDescriptor` | Existing Moss label/source remains explicitly `UNBOUND_STANDALONE`, with no selected-project or real asset identity. It is not valid as a selected-project contract. |
| `orderStudyDisposition` | Same read-only instrument plus `bookMatch: UNMATCHED`, existing separate book IDs/scale/manual clock, null account/journal/permission bindings, no pre-arm and explicit preservation of existing book/pending recovery. |

## New fixture grounding, units and time

The **new fixture facts** deliberately associate project identity with a dataset; no historical association was recovered or inferred. Interface source `model.mjs` has fixed six-decimal quote prices: Orchard `2000000` (2.000000 MOCK-Q) and Lantern `500000` (0.500000 MOCK-Q). These values have **no timestamped market observation**. They are chosen as the new fixtures' first-open anchors only. They do not become live quotes, source observations at the generated time, or advanced-order references.

The existing `chart-study/data.mjs#fixture` is reused only as an unbound numeric shape. For each OHLC value:

`new quote-price integer = explicit selected-project anchor + (template value − 1200) × 100`.

The source template's canonical SHA-256 is `010a47e6206fc94f148347102d09ee04bf5b420a0107b2b6d4e76207eedade8b`. All120completed minute rows retain the template's fixed UTC timeline, start1793016000, end1793023140. This is an authored synthetic timeline, **not historical project performance or observation freshness**. Generated volume is newly defined whole selected-project fixture tokens, template volume multiplied by1for Orchard /2for Lantern. It is not actual project trading history.

Base quantity scale1,000,000, quote quantity scale1,000,000, quote-price integer scale1,000,000, volume scale1 and chart display-price scale10,000 are separate fields. The display projection divides price integers by100exactly and rejects a remainder. It does not reinterpret balances or convert assets. Mint addresses/programs, actual supply and project launch/trade events are unavailable; no Moss markers or approved maximum supply is borrowed to fill them.

For Orchard, the first raw bar is open2000000/high2000700/low1998300/close1998800. The chart projection is20000/20007/19983/19988 at scale10000. Lantern starts at500000and uses its own explicit instrument/dataset identities. In both cases the generated latest close differs from the fixed catalogue seed. Consumer labels must keep seed, generated latest close, untimestamped source and unrelated manual-order reference distinct.

## Verification and limits

Fifteen focused Node groups cover pinned source facts, strict data-only selectors, duplicate ticker, unknown network/identity, immutable contexts, schema/dataset/revision/source/authority mismatch, hand-calculated bars, full fixed timeline, scale-exact projection, missing data, canonical request encoding, unbound Moss, unmatched book/recovery, held async mutation, seed/latest/reference separation, missing events/supply/mints and an injected changed-template negative control. No accepted financial model/browser campaign was repeated.

A native Chromium ES-module check imports the contract through a temporary literal-loopback static test transport. It verifies actual browser JSON/crypto/module operation, matched/missing/unknown and book boundaries. This is **not** a product UI, chart runtime integration, user journey, visual/accessibility/device qualification or a second application. It opens no journal and closes the browser/server. No external requests, browser exceptions or console errors occurred.

```sh
node --test phase-a/launchpad/overnight/context-contract/index.test.mjs
node phase-a/launchpad/overnight/context-contract/browser-check.mjs
node phase-a/launchpad/overnight/context-contract/source-check.mjs
```

Independent engineering acceptance is required before the existing consumer files are admitted. Source review/security specialist appointment remains separate. No provider/SDK/dependency/model call, source fetch, new engine/service, price/fee/policy change, signing, funds, new resource, publication, deployment or merge occurred. The new PS10 authority removes old work-time ceilings; historical allowances are not reset or reused. Root owns scheduling, consumer admission and launcher/source assembly updates.
