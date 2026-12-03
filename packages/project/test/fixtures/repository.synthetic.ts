import type { Project } from "../../src/types.js";
import { quickPreset } from "../../src/validate.js";
import { fixture } from "./project.synthetic.js";

/** Entirely fabricated stored facts, with a decimal string and a tuple resembling bigint tags. */
export const repositoryFixture = {
  synthetic: true,
  project(): Project {
    return structuredClone({
      ...quickPreset({ identity: fixture.identity, fixedSupply: fixture.fixedSupply }),
      id: fixture.fixedSupply.asset.projectId,
      creatorId: "synthetic-creator",
      chain: fixture.fixedSupply.asset.chain,
      templateVersion: "synthetic-v1",
      identity: { ...fixture.identity, description: fixture.fixedSupply.units.toString() },
      content: ["bigint", fixture.fixedSupply.units.toString()],
      tokenId: { status: "unknown" },
      fundingBalances: { status: "unknown" },
      beneficiaryInstruction: { status: "unavailable", reason: "synthetic not recorded" },
      claimReceiptReference: { status: "unknown" },
      evidence: [],
    } satisfies Project);
  },
};
