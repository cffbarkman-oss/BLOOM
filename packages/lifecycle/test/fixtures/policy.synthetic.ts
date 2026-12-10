import type { LifecyclePolicyConfig } from "../../src/policy.js";
import { SYNTHETIC_EVIDENCE } from "./event.synthetic.js";

export const syntheticPolicy = (): LifecyclePolicyConfig => ({
  synthetic: true,
  providerPolicies: {
    status: "observed",
    evidence: SYNTHETIC_EVIDENCE,
    value: [{
      providerId: "synthetic-provider",
      policyVersion: "synthetic-1",
      timeouts: {
        status: "observed", evidence: SYNTHETIC_EVIDENCE,
        value: [
          { step: "funding", durationMs: { status: "observed", value: 1234, evidence: SYNTHETIC_EVIDENCE } },
          { step: "publication", durationMs: { status: "unknown" } },
        ],
      },
      migrationWindowMs: { status: "unavailable", reason: "synthetic missing window" },
    }],
  },
});
