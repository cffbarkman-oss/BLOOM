import { UNKNOWN_PROVENANCE, type Context } from "../../src/evidence.js";

export const renderFixture = {
  synthetic: true,
  subject: { kind: "token", mint: "synthetic-token" } as const,
  asOf: 1_000,
  context: {
    ...UNKNOWN_PROVENANCE, source: "synthetic-feed", observedAt: 100,
    coverage: { examined: 20, total: null },
  } satisfies Context,
  forbidden: ["safe", "verified safe", "clean", "trusted", "scam"],
} as const;
