/** One synthetic input seed, deterministic in-memory scenarios. No disk, provider or environment input. */

export const SCENARIOS = Object.freeze(["fresh", "stale", "partial", "empty", "error", "compliance-pending"]);
export const STALE_SECONDS = 86_400;
// This list is a contract: absent observations are not zero, false, or observed-empty.
export const PARTIAL_FIELDS = Object.freeze([
  "r1.lifecycle.confirmation",
  "r1.discovery.0.tokenId",
  "r1.community",
  "r2.market.name",
  "r2.market.symbol",
  "r2.market.ranking.holders",
  "r2.market.chart",
  "r2.social.profile",
  "r2.social.announcement",
]);
const EMPTY_COLLECTIONS = Object.freeze([
  "r1.discovery", "r1.receipts", "r1.community", "r1.support", "r2.market.chart.candles", "r2.watchlist",
]);
function location(root, path) {
  const parts = path.split(".");
  const field = parts.pop();
  let parent = root;
  for (const part of parts) {
    if (parent === null || typeof parent !== "object" || !Object.hasOwn(parent, part))
      throw new Error("Missing synthetic seed field: " + path);
    parent = parent[part];
  }
  if (parent === null || typeof parent !== "object" || !Object.hasOwn(parent, field))
    throw new Error("Missing synthetic seed field: " + path);
  return [parent, field];
}
function remove(root, path) {
  const [parent, field] = location(root, path);
  delete parent[field];
}
function replace(root, path, value) {
  const [parent, field] = location(root, path);
  parent[field] = value;
}

/** Transform only fixture input, never mutate the seed or rewrite handler output. */
export function scenarioFromFresh(fresh, scenario) {
  if (!SCENARIOS.includes(scenario) || fresh?.synthetic !== true || fresh.scenario !== "fresh" ||
      fresh.r1?.synthetic !== true || fresh.r2?.synthetic !== true ||
      !Number.isSafeInteger(fresh.now) || fresh.now <= STALE_SECONDS ||
      Date.parse(fresh.observedAt) !== fresh.now * 1000 || fresh.r2.observedAt !== fresh.now) {
    throw new Error("Invalid synthetic scenario seed or name");
  }
  const result = structuredClone(fresh);
  result.scenario = scenario;
  switch (scenario) {
    case "stale":
      // Keep the request clock fixed; shift every input observation, including chart times.
      result.observedAt = new Date(Date.parse(result.observedAt) - STALE_SECONDS * 1000).toISOString();
      result.r2.observedAt -= STALE_SECONDS;
      for (const candle of result.r2.market.chart.candles) candle.time -= STALE_SECONDS;
      break;
    case "partial":
      for (const path of PARTIAL_FIELDS) remove(result, path);
      break;
    case "empty":
      for (const path of EMPTY_COLLECTIONS) replace(result, path, []);
      for (const path of ["r1.draft", "r1.lifecycle"]) remove(result, path);
      for (const path of ["r2.social.announcement", "r2.social.discussion", "r2.social.profile", "r2.social.caseReason", "r2.social.appealReason", "r2.market.trade", "r2.paper"])
        replace(result, path, null);
      replace(result, "r2.market.listed", false);
      break;
    case "error":
      result.r1.error = true;
      result.r2.error = true;
      break;
    case "compliance-pending":
      result.r2.compliancePending = true;
      break;
    // Compliance-pending uses the existing handler error type at the local port boundary.
    // It never changes the ambient compliance profile.
  }
  return result;
}

// Fictional local-only seed. Construct a new copy on each load; no disk fixture paths.
function freshSeed() {
  return {
    "synthetic": true,
    "scenario": "fresh",
    "projectId": "synthetic-project",
    "now": 1700000000,
    "observedAt": "2023-11-14T22:13:20.000Z",
    "r1": {
      "synthetic": true,
      "draft": {
        "synthetic": true,
        "identity": {
          "name": "Synthetic project",
          "symbol": "SYN",
          "description": "Local contract fixture; not a live token."
        },
        "templateVersion": "synthetic-v1",
        "path": "curve",
        "fixedSupply": {
          "units": "9007199254740993123456",
          "decimals": 6
        },
        "team": {
          "kind": "none",
          "allocationBps": 0
        },
        "ecosystemBps": 0
      },
      "lifecycle": {
        "synthetic": true,
        "state": "published",
        "stepId": "synthetic-step",
        "actualStage": "published",
        "confirmation": "confirmed",
        "finality": "finalized",
        "permittedNextActions": [
          "inspect-record"
        ]
      },
      "discovery": [
        {
          "synthetic": true,
          "id": "synthetic-project",
          "stage": "published",
          "tokenId": {
            "chain": "solana-localnet",
            "address": "synthetic-mint"
          },
          "programId": "synthetic-program",
          "curveId": "synthetic-curve",
          "curveProgramId": "synthetic-program",
          "slot": 10,
          "commitments": [
            "confirmed",
            "finalized"
          ]
        }
      ],
      "receipts": [
        {
          "synthetic": true,
          "id": "synthetic-receipt-2",
          "units": "2"
        },
        {
          "synthetic": true,
          "id": "synthetic-receipt-1",
          "units": "1"
        }
      ],
      "community": [
        {
          "synthetic": true,
          "id": "synthetic-announcement",
          "kind": "announcement",
          "authorId": "synthetic-creator",
          "text": "Synthetic project announcement."
        },
        {
          "synthetic": true,
          "id": "synthetic-chat",
          "kind": "chat",
          "authorId": "synthetic-chat-author",
          "text": "Synthetic community chat message."
        }
      ],
      "support": [
        {
          "synthetic": true,
          "id": "synthetic-case",
          "category": "account",
          "summary": "Synthetic request to inspect an account record.",
          "financialImpact": "unknown"
        }
      ]
    },
    "r2": {
      "synthetic": true,
      "observedAt": 1700000000,
      "market": {
        "synthetic": true,
        "mint": "synthetic-mint",
        "name": "Synthetic Token",
        "symbol": "SYN",
        "ranking": {
          "volume": 1200,
          "holders": 3,
          "graduationProgress": 100
        },
        "priceUsd": 0.5,
        "liquidityUsd": 100,
        "chart": {
          "interval": "1m",
          "candles": [
            {
              "time": 1700000000,
              "open": 0.5,
              "high": 0.5,
              "low": 0.5,
              "close": 0.5,
              "trades": 1,
              "volumeBase": "10",
              "volumeQuote": "5",
              "quoteMint": "synthetic-quote",
              "quoteDecimals": 6
            }
          ],
          "markers": []
        },
        "listed": true,
        "trade": {
          "synthetic": true,
          "baseSize": "10",
          "quoteSize": "5",
          "price": 0.5,
          "side": "buy",
          "quoteMint": "synthetic-quote"
        }
      },
      "social": {
        "synthetic": true,
        "announcement": "Synthetic announcement",
        "discussion": "Synthetic discussion",
        "profile": {
          "handle": "syntheticother",
          "displayName": "Synthetic Other",
          "bio": "Synthetic profile"
        },
        "caseReason": "Synthetic recorded moderation case",
        "appealReason": "Synthetic pending review"
      },
      "paper": {
        "synthetic": true,
        "quoteUnits": "100",
        "baseUnits": "3"
      },
      "watchlist": [
        "synthetic-project"
      ]
    }
  };
}

export function loadScenarios() {
  const fresh = freshSeed();
  const scenarios = Object.create(null);
  for (const name of SCENARIOS) scenarios[name] = scenarioFromFresh(fresh, name);
  return scenarios;
}
