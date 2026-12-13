# Existing-surface consumer plan and exact ownership

26 October 2026. **Plan only; no existing consumer file was edited.** Freeze/independently review PS10-P02 first. Root admits file leases; the chart author currently owns the chart runtime. No second app, chart engine, market-data engine, account, journal, order engine or permission model is proposed.

## Request and source routes

Use the existing strict literal-loopback destination machinery and one query parameter `context` containing `encodeContextRequest({network,fixtureIdentity})`. The value is already canonical bounded JSON; the link owner applies ordinary URL encoding. It contains only V1schema/network/fixture identity/dataset identity+revision. It is a read-only selector, never a capability, price, consent, account or order request.

A consumer rejects more than one `context` query parameter, bad URI/JSON/schema/extra fields or dataset revision/mismatch. If the parameter is **absent**, retain standalone Moss/current manual book. If it is present but invalid/missing/unknown, show that exact unavailable context; do not silently fall back to Moss, Night Orchard, another tradable identity or zero price. Exact search and observed-wallet links retain their existing filter bypass/identity and evidence rules. Navigation does not change a trading quote or its checked consent.

Minimum static aliases, served from the existing self-only/loopback harnesses with their existing restrictions:

- `/context-contract/index.mjs` → the reviewed new contract;
- `/context-contract/facts.mjs` → the reviewed explicit facts;
- `/chart-study/data.mjs` → the admitted existing pure fixture/validation module;
- `/interface/action-response.mjs` → the admitted pure canonical JSON/fingerprint helper.

These are static source mappings, not a proxy or provider/API integration. No shared-server extraction or new service is required. New JSONfacts are inspectable evidence and not a required runtime network fetch.

## Leases for separate admission

| Owner / existing surface | Proposed files after release/admission | Exact behavior and limit |
| --- | --- | --- |
| Root | Existing launcher and `workspace-index` injection/source manifest | Supply literal-loopback destination origins using current admitted role/navigation rules. Refresh exact tested-source inventory after reviewed consumers. No implicit shared journal or account. |
| Interface consumer owner | `interface/app.js`, `interface/server.mjs`, optionally its existing `study-navigation.mjs` and a small context-link module under interface | Add selected-project chart/order links on the current exact project page. Route only canonical read-only request; preserve ticker-duplicate identity/network, evidence labels, unknown data and original quote/pending/support/appearance state. No model/reducer change. |
| Existing chart writer, after PS10-P01 freezes/releases its files | `chart-study/app.js`, `index.html`, `server.mjs`, current device-workspace controller/HTML if a selected context is propagated there, plus narrowly needed context module | Decode exact selection; await `chartProjection` and bind title, units, source/timeline and data together. Check latest selection/device/pane generation after every await. Display new explicit dataset only; do not relabel Moss bars, volume or markers. Missing bars show unavailable; never zero-fill. |
| Order consumer owner | `order-study/app.js`, `index.html` only if markup needed, `server.mjs` plus small read-only card module | Resolve the same exact contract into a read-only context card. Existing book remains `mock-base` / `mock-quote` at scale100and manual logical clock. It is **unmatched** to Orchard/Lantern/Echo. Do not populate reference/tick/quantity/supply/permission fields, arm orders, change consent or reinterpret balances. Keep all current orders, partial/unknown/cancel states and recovery controls visible and usable. No book/model/journal change. |

The existing interface immediate trader already uses its own Orchard/Lantern fixed-price study. That does not authorize adapting its balances into the advanced manual book. Equal MOCK-Q labels and integer conversion do not establish an account, token, observation-time or execution equivalence.

## Chart presentation preservation boundary

Old single-save, named-layout and device-profile payloads are unbound to project identity. Preserve their raw keys, content, hidden panes, review/load destination semantics and accepted recovery. A project-bound view must not automatically relabel or load Moss drawings/markers under a selected project or overwrite those saved keys.

Use an explicit context-specific presentation namespace/binding keyed by exact instrument/dataset revision (with existing reviewed presentation codecs), while retaining a clear route back to standalone saved work. Untagged legacy/Moss presentations are unmatched to the selected asset until a separately reviewed explicit import/assignment action defines their meaning; do not invent silent coordinate conversion. The consumer should preserve existing approved layout families and device scope, not introduce a customer pane limit or a new renderer. The chart owner must freeze this binding in its actual consumer candidate; contract acceptance alone does not solve presentation storage.

The new datasets define no selected-project launch/trade events. Existing Moss Demo launch/Simulated buy/sell markers must remain standalone. Supply is unknown; do not derive circulating market cap from the1bnapprovedmaximum. The catalogue seed, generated latest close, generated timeline and unrelated manual-book reference must be separately labelled. No chart price is forwarded into an order review.

## Focused acceptance for the next consumer

- Actual discovery exact project → existing chart and advanced-order pages on desktop/mobile; Orchard/Lantern/Echo duplicate ticker and unsupported network/ID, no filter/ticker fallback.
- Matching chart OHLC shows explicit units/source/recipe/time and synthetic warning; bad context preserves data/history and never displays unrelated bars under the new identity. No Moss events or history inferred.
- Rapid selection/device/pane navigation and held responses cannot mix old data with a new title or scope. Canonical request revision, source and complete context binding are checked at acceptance, after async work.
- Legacy saved presentation/raw keys/named destinations/device profiles remain retrievable; project-context saves cannot silently overwrite or reinterpret them. Test stale/corrupt/unavailable storage and interrupted writes only at the changed boundary.
- Advanced read-only card remains visibly unmatched; capture exact current book/journal/review/permission/reservations/pending recovery before/after selected context and assert unchanged. A selected read-only project does not hide cancellation/reconciliation or rename an existing pending asset. Check that no financial action endpoint is called by the link/card.
- Existing typed quote/consent/unknown and recovery behavior stays correct. Keyboard/touch/reflow and warning/unknown/source visibility accompany the actual consumer, not this module-only test.

No consumer implementation is dispatched by this document. The next concrete successor is PS10-P03 after contract engineering acceptance and chart file release; unrelated product work can continue under current PS10 authority and existing owners. Qualified Solana/security reviewer absence does not block this offline read-only engineering work and is not cured by it.
