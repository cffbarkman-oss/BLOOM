import type { Amount, EvidenceReference, IdentityDisclosure } from "../../src/types.js";

/** Artificial inputs; no chain identifiers, balances or evidence were collected externally. */
export const fixture = {
  synthetic: true,
  identity: {
    name: "Synthetic Project",
    symbol: "TEST",
    description: "A synthetic project for structural tests.",
  } satisfies IdentityDisclosure,
  fixedSupply: {
    asset: { kind: "projectToken", projectId: "synthetic-project", chain: "synthetic-localnet", decimals: 6 },
    units: 900719925474099312345n,
  } satisfies Amount,
  evidence: {
    id: "synthetic-evidence",
    source: "synthetic-fixture",
    observedAt: "2026-01-01T00:00:00.000Z",
  } satisfies EvidenceReference,
};
