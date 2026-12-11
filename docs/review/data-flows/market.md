# Marketplace, evidence, search and wallet-tracking data flow

Snapshot: wave 3 through prompt 76 (`2727583`). These are observation and
record paths, not a trading engine, live listing authorization or real
provider qualification. Legacy ingest views and the synthetic marketplace
service have different admission and coverage contracts.

```mermaid
flowchart LR
  subgraph obs["Observation sources"]
    P["Ingest projection / history"]
    E["Evidence adapters + injected AstraSol synthetic contract"]
    Q["Injected route quote provider"]
  end
  subgraph host["Trusted host"]
    I["Principal, roles, listing & publication scope"]
    O["Configured sources, clocks, synthetic context"]
  end
  subgraph market["Local services / state"]
    L["Listing workflow / admission"]
    LS["Versioned listing records"]
    S["MarketService + candles / evidence views"]
    SS["Market search snapshots"]
    W["Private watchlist / wallet tracking"]
    N["Notification source adapter"]
    PR["Read-only quote preview"]
    HTTP["Market / listing / search / tracking HTTP"]
  end
  P --> S
  E --> S
  I --> L --> LS --> S
  O --> S
  LS --> SS
  S --> SS
  I --> W
  W --> N
  W --> HTTP
  Q --> PR --> HTTP
  S --> HTTP
  SS --> HTTP
  LS --> HTTP
  HTTP --> U["Scoped readers / record acknowledgements"]
```

| Boundary | Input / checks | Stores / output | Evidence |
| --- | --- | --- | --- |
| Projection → market | Explicit asset, coverage and commitment; missing fields or unqualified origin not inferred. | Discovery/pipeline rows, chart/trade/holder observations, age and evidence views. | [Market service](../../../packages/market/src/service.ts), [discovery](../../../packages/market/src/discovery.ts), [projection adapter tests](../../../packages/projection/test/market-trades.synthetic.test.ts), [market read-model tests](../../../packages/market/test/read-model-hardening.synthetic.test.ts). |
| Provider/evidence → presentation | Evidence-adapter metadata, time, coverage, provenance; AstraSol synthetic contract binds subject/capability and model identity. | Typed evidence facts/interpretations/risks/unavailable states; no provider prediction publication or safety endorsement. | [Evidence core](../../../packages/evidence/src/evidence.ts), [AstraSol contract](../../../packages/evidence/src/astrasol-contract.ts), [AstraSol mapping tests](../../../packages/evidence/test/astrasol-mapping.synthetic.test.ts), [evidence adapter properties](../../../packages/evidence/test/adapter-properties.synthetic.test.ts). |
| Listing applicant/reviewer → listing state | Host roles and publication grants, Bark-only admission default, explicit lifecycle/review records. | Versioned listing/workflow state, staff queue and bounded removal notice. Current workflow narrows marketplace and configured search visibility. | [Admission](../../../packages/market/src/admission.ts), [listing workflow](../../../packages/market/src/listing-workflow.ts), [listing HTTP](../../../packages/server/src/routes/listing/http.ts), [listing HTTP tests](../../../packages/server/test/listing-http.synthetic.test.ts), [listing visibility tests](../../../packages/market/test/listing-visibility.synthetic.test.ts). |
| Trade data → candle read model | Known asset/denomination, bounded time window, exact ratio witnesses, completeness and chain-order observations. | Independent commitment candle tracks, gaps/partial observations, unavailable price or USD where facts absent. | [Candles](../../../packages/market/src/candles.ts), [candle projection](../../../packages/market/src/candle-projection.ts), [candle tests](../../../packages/market/test/candles.synthetic.test.ts), [candle HTTP tests](../../../packages/server/test/candles-http.synthetic.test.ts). |
| Scoped user → watchlist / tracking | Private bound account, explicit address and label preference, current grants; stored address is not wallet-control evidence. | Versioned watchlist state or tracking entries; wallet-activity notification observations from designated source. | [Watchlist](../../../packages/market/src/watchlist.ts), [tracking store](../../../packages/wallet-tracking/src/store.ts), [watchlist tests](../../../packages/market/test/watchlist.synthetic.test.ts), [tracking tests](../../../packages/wallet-tracking/test/core.synthetic.test.ts), [notification wallet-activity tests](../../../packages/notify/test/wallet-activity.synthetic.test.ts). |
| Market/source → search | Search inputs from scoped listing/community sources and current host audience; privacy visibility sidecar where configured. | Search index/snapshots, paginated permitted projections; no broader publication authority. | [Market search](../../../packages/market/src/search.ts), [unified search sources](../../../packages/search/src/sources.ts), [listing visibility tests](../../../packages/market/test/listing-visibility.synthetic.test.ts), [search privacy-replay tests](../../../packages/search/test/privacy-replay.synthetic.test.ts). |
| Quote preview → route response | Explicit request terms and injected read-only route quote provider; observed provider quote, not independent consent or execution evidence. | Preview wire view; excludes placement and approval fields. | [Market routes](../../../packages/market/src/routes.ts), [market HTTP](../../../packages/server/src/routes/market/http.ts), [preview contract tests](../../../packages/market/test/preview-contract.synthetic.test.ts). |

## Review limits

The [evidence/market hardening handoff](../../handoff/wave3-51-harden-evidence-market.md)
qualifies local validators only. Listing policy, publication and fee
authorization remain Q07/F14; no source admission or calibration is
established by fake AstraSol responses (Q09/F15).
[Listing](../../handoff/wave3-69-listing-workflow.md),
[candles](../../handoff/wave3-70-candles-market-data.md),
[wallet tracking](../../handoff/wave3-65-wallet-tracking-read.md) and
[AstraSol](../../handoff/wave3-72-astrasol-contract.md) handoffs delimit those
local capabilities. Denomination/legacy chart and keeper-market findings
in [OPEN.md](../../audit/OPEN.md) remain unresolved where recorded
(F16/F17). This diagram confers no authority to execute an order, no
economic price validity beyond the explicit observation model and no
guarantee of provider coverage.
