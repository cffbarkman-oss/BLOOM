import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q06-HUMAN-COVERAGE").question);
requireAssumption("ASSUME-Q06-UNASSIGNED");

export function approvePayment(): never { return requireDecision(requireAssumption("DECISION-Q06-HUMAN-COVERAGE").question); }
export function executePayment(): never { return requireDecision(requireAssumption("DECISION-Q06-HUMAN-COVERAGE").question); }

interface Terms { amount: bigint; recipient: string; funding: string }
type Role = "assessment" | "preparation" | "approval";
const order: readonly Role[] = ["assessment", "preparation", "approval"];
type Verify = (attestation: string, role: Role, terms: Readonly<Terms>) => string | null;

function bindTerms(terms: Terms) {
  const { amount, recipient, funding } = terms;
  if (typeof amount !== "bigint" || amount <= 0n || !recipient.trim() || !funding.trim()) {
    throw Error("Invalid payment terms");
  }
  return Object.freeze({ amount, recipient, funding });
}

// One instance represents one synthetic proposal and its compare-and-swap
// boundary. The verifier resolves attestations/aliases to effective principals.
export function paymentReviewStore(initial: Terms, verify: Verify) {
  let terms = bindTerms(initial);
  const generation: symbol = Symbol("synthetic payment review");
  let revision = 0n;
  let reviews: readonly { role: Role; attestation: string; principal: string }[] = [];
  function check(expected: { generation: symbol; revision: bigint }) {
    if (generation !== expected.generation || revision !== expected.revision) throw Error("Stale payment revision");
  }
  return {
    snapshot() {
      return { synthetic: true, profile: "test", generation, revision, terms,
        reviews: reviews.map(({ role, principal }) => ({ role, principal })) } as const;
    },
    revise(expected: { generation: symbol; revision: bigint }, replacement: Terms) {
      const bound = bindTerms(replacement);
      check(expected);
      terms = bound;
      reviews = [];
      revision++;
    },
    witness(expected: { generation: symbol; revision: bigint }, role: Role, attestation: string) {
      const version = { ...expected };
      check(version);
      if (role !== order[reviews.length] || !order.includes(role)) throw Error("Unexpected payment review stage");
      const principal = verify(attestation, role, terms);
      if (typeof principal !== "string" || (!principal || principal.trim() !== principal) || reviews.some(prior =>
        prior.principal === principal || verify(prior.attestation, prior.role, terms) !== prior.principal)) {
        throw Error("Independent current principals required");
      }
      check(version);
      reviews = [...reviews, { role, attestation, principal }];
      revision++;
    },
  };
}
