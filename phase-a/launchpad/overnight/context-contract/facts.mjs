/** Explicit new fixture facts; JSON companion preserves inspectable source data. */
const FACTS={
  "schema": "BARK_PROJECT_CONTEXT_FIXTURE_FACTS_V1",
  "authoredUnder": "PS10-P02",
  "origin": "EXPLICIT_NEW_SYNTHETIC_FIXTURE_FACTS_NOT_HISTORICAL_ASSOCIATION",
  "sourcePins": [
    {
      "path": "phase-a/launchpad/overnight/interface/model.mjs",
      "revision": "a6ad8d830ba6952f00afb32538a4c3a0e3f5a273",
      "sha256": "33038801329f91bfa11b43af0d9775aba761fe26bfca96a1a2d44a4ee566b0c3"
    },
    {
      "path": "phase-a/launchpad/overnight/interface/discovery.mjs",
      "revision": "a6ad8d830ba6952f00afb32538a4c3a0e3f5a273",
      "sha256": "a5480ec7ab4b14e4e30e5610e4a05ef49adcb306903902ce4d443232591aa16c"
    },
    {
      "path": "phase-a/launchpad/overnight/interface/positions.mjs",
      "revision": "a6ad8d830ba6952f00afb32538a4c3a0e3f5a273",
      "sha256": "ca0ad755a15746b8e45b17572948c2e4b1b4cbb095e40b9fbf7e95e2065c2ece"
    },
    {
      "path": "phase-a/launchpad/overnight/chart-study/data.mjs",
      "revision": "a6ad8d830ba6952f00afb32538a4c3a0e3f5a273",
      "sha256": "4a7cbb1aaf34053d986cdc7504f92e12016a04c3f1e82dd50b6da59922dafad8"
    },
    {
      "path": "phase-a/launchpad/overnight/order-study/model.mjs",
      "revision": "a6ad8d830ba6952f00afb32538a4c3a0e3f5a273",
      "sha256": "a8b62863dec2cdfc2718ebf01d2995b722edd4461e63ae23104532404d961e5e"
    }
  ],
  "units": {
    "baseQuantityDecimals": 6,
    "baseQuantityAtomicScale": "1000000",
    "quoteQuantityDecimals": 6,
    "quoteQuantityAtomicScale": "1000000",
    "priceIntegerScale": "1000000",
    "priceMeaning": "Synthetic quote atomic units per one whole selected-project base token",
    "quoteIdentity": {
      "namespace": "interface-study-fixture",
      "network": "none",
      "fixtureIdentity": "quote",
      "displaySymbol": "MOCK-Q"
    },
    "chartDisplayPriceScale": 10000,
    "chartProjection": "Exact integer division by100; reject any remainder, never silently round",
    "volumeIntegerScale": "1",
    "volumeMeaning": "Invented whole selected-project base tokens per completed minute; not actual traded volume"
  },
  "time": {
    "kind": "FIXED_SYNTHETIC_TIMELINE",
    "unit": "UNIX_SECONDS_UTC",
    "intervalSeconds": 60,
    "start": 1793016000,
    "count": 120,
    "formingBars": false,
    "observationTime": null,
    "freshness": "NOT_LIVE_NOT_A_HISTORICAL_MARKET_OBSERVATION"
  },
  "generation": {
    "schema": "EXPLICIT_TEMPLATE_SHAPE_REBASE_V1",
    "templateSource": "phase-a/launchpad/overnight/chart-study/data.mjs#fixture",
    "templateRole": "UNBOUND_NUMERIC_SHAPE_ONLY_NO_MOSS_ASSET_EQUIVALENCE",
    "priceRule": "quotePriceUnits = explicitProjectAnchor + (templatePrice - templateFirstOpen) *100",
    "templateFirstOpen": 1200,
    "stepQuoteAtomicUnitsPerTemplateUnit": 100,
    "volumeRule": "templateVolume * explicitProjectVolumeMultiplier",
    "sourcePriceSemantics": "Fixed interface study price at untimestamped study snapshot; first generated open is an authored anchor, not evidence of project performance at that time",
    "templateCanonicalSha256": "010a47e6206fc94f148347102d09ee04bf5b420a0107b2b6d4e76207eedade8b"
  },
  "projects": [
    {
      "network": "mock-solana",
      "fixtureIdentity": "mock-orchard",
      "displayName": "Night Orchard",
      "displaySymbol": "ORCH",
      "marketType": "curve",
      "status": "AVAILABLE_SYNTHETIC",
      "sourcePriceQuoteAtomicUnits": "2000000",
      "sourcePriceObservedAt": null,
      "sourcePriceKind": "SCRIPTED_FIXED_PRICE_NOT_MARKET_DATA",
      "instrumentId": "bark.synthetic.mock-solana.mock-orchard.interface-quote.v1",
      "datasetId": "bark.synthetic.mock-orchard.minute.v1",
      "volumeMultiplier": 1,
      "evidenceTypes": [
        "missing",
        "speculative"
      ]
    },
    {
      "network": "mock-solana",
      "fixtureIdentity": "mock-lantern",
      "displayName": "Lantern Studio",
      "displaySymbol": "LANT",
      "marketType": "direct",
      "status": "AVAILABLE_SYNTHETIC",
      "sourcePriceQuoteAtomicUnits": "500000",
      "sourcePriceObservedAt": null,
      "sourcePriceKind": "SCRIPTED_FIXED_PRICE_NOT_MARKET_DATA",
      "instrumentId": "bark.synthetic.mock-solana.mock-lantern.interface-quote.v1",
      "datasetId": "bark.synthetic.mock-lantern.minute.v1",
      "volumeMultiplier": 2,
      "evidenceTypes": [
        "warning",
        "speculative"
      ]
    },
    {
      "network": "mock-solana",
      "fixtureIdentity": "mock-orchard-echo",
      "displayName": "Orchard Echo",
      "displaySymbol": "ORCH",
      "marketType": "direct",
      "status": "MISSING_DATA",
      "sourcePriceQuoteAtomicUnits": null,
      "sourcePriceObservedAt": null,
      "sourcePriceKind": "UNAVAILABLE_NOT_ZERO",
      "instrumentId": "bark.synthetic.mock-solana.mock-orchard-echo.interface-quote.v1",
      "datasetId": null,
      "volumeMultiplier": null,
      "evidenceTypes": [
        "missing"
      ]
    }
  ],
  "authority": {
    "kind": "READ_ONLY_INSTRUMENT_AND_DATASET",
    "accountBinding": null,
    "journalBinding": null,
    "bookBinding": null,
    "permissionBinding": null,
    "signing": "NONE",
    "orderPrearm": false,
    "execution": "UNAVAILABLE",
    "existingAdvancedBook": "mock-base / mock-quote remains separate and unmatched"
  }
};
export const fixtureFacts=()=>structuredClone(FACTS);
