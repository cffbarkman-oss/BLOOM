import { matrixFixture } from "@bark/frontier-compliance/test-kit";
import { openSimulation as open } from "../src/session.js";

export const matrix = matrixFixture("claim-reserve", "claim-handoff", "expense-reserve");
export const openSimulation = (policy: Policy, now: () => bigint) => open(policy, now, matrix);
import type { ClaimRequest } from "@bark/ledger";
import type { Collection, Delivery, Effect, Direction, Earning, Grant, Policy, Price } from "../src/session.js";

export const asset = { kind: "chainAsset", assetId: "A", chain: "synthetic-localnet", decimals: 3 } as const;
export function direction(id: string, rate: bigint, purpose: Direction["purpose"] = "creator"): Direction {
  return {
    source: "creator-share", beneficiaryInstructionId: id, shareMillionths: rate, purpose,
    evidence: { status: "observed", reference: { id: "synthetic-sheet", source: "synthetic", observedAt: "1970-01-01T00:00:00Z" } }
  };
}
export function policy(directions = [direction("Alice", 1000000n)]): Policy {
  return {
    synthetic: true, openingCustody: "verified-empty", project: "P", asset, vault: "vault", holderMint: "M", exclusions: ["pool"],
    thresholdCents: 500n, noticeSeconds: 604800n,
    instructions: ["Alice", "Bob", "Carol"].map(id => ({ id, beneficiary: id, destination: "dest-" + id })),
    versions: [{ id: "v1", effective: 0n, notice: 0n, directions }]
  };
}
export function earning(n: bigint, d = 1n): Earning {
  return {
    synthetic: true, ...occurrence("earn"), verdict: "matched", finalized: true, project: "P", asset, occurrence: 0n,
    creator: { numerator: n, denominator: d }
  };
}
export function collection(n: bigint): Collection {
  return {
    synthetic: true, ...occurrence("collect"), verdict: "matched", finalized: true, project: "P", asset, vault: "vault",
    grossDebit: n, creator: n, operating: 0n, restricted: 0n, referral: 0n
  };
}
export function claim(amount: bigint, id = "Alice"): ClaimRequest {
  return {
    synthetic: true, id, projectId: "P", beneficiaryId: id, beneficiaryInstructionId: id, assetOwed: asset, amount,
    idempotencyKey: "claim-" + id, conversionConsent: { status: "unknown" }
  };
}
export function delivery(amount: bigint, id = "Alice"): Delivery {
  return {
    synthetic: true, claimKey: "claim-" + id, ...occurrence("pay-" + id), verdict: "matched", finalized: true, project: "P", asset,
    source: "vault", destination: "dest-" + id, sourceDebit: amount, spendableCredit: amount, otherDeltas: []
  };
}
export const price: Price = { synthetic: true, asset, issued: 0n, expires: 10000000n, centsPerUnit: { numerator: 500n, denominator: 1n } };

export function occurrence(label: string, invocation = "0") {
  return {
    effectId: JSON.stringify([label, invocation]), manifest: {
      genesis: "synthetic-localnet", signature: label,
      invocation, checkpoint: "synthetic-root", verifier: "synthetic-fixture", succeeded: true, complete: true
    }
  } satisfies Pick<Effect, "effectId" | "manifest">;
}

export function grant(r: ClaimRequest): Grant {
  return {
    synthetic: true, id: "grant-" + r.idempotencyKey, approved: true, request: r, destination: "dest-" + r.beneficiaryId,
    issued: 0n, expires: 10000000n
  };
}
