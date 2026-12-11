import { PAPER_QUOTE_ASSET } from "../../src/index.js";

export const rankFixture = {
  synthetic: true,
  paperVolume: 999999999999999999999999n,
  config: {
    status: "PREFERRED planning values, not final",
    quoteAsset: PAPER_QUOTE_ASSET,
    foundingAllocationUnits: "1000000",
    rankQualificationMethod: { status: "unknown" },
    rankThresholds: [
      { name: "rookie", threshold: { status: "unknown" } },
      { name: "diamond", threshold: { status: "unknown" } },
    ],
  },
} as const;
