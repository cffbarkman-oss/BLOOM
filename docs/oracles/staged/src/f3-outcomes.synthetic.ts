// §5a Table C synthetic sheet and independently varied boundary inputs.
import { projectOutcomes } from "./f3-outcomes.js";
import type { OutcomeBranch, OutcomeSheet } from "./f3-outcomes.js";
import type { OracleValue, OracleVector } from "./types.js";

const preDispatch: OutcomeBranch = {
  id: "pre-dispatch", kind: "pre-dispatch-no-effect", partialReviewed: false,
  trades: [], receipts: [], charges: [], reserves: [],
};
const gas = { party: "sponsor-B", asset: "G", id: "message-fee", amount: 10n };
const reserve = {
  party: "sponsor-B", asset: "G", id: "account-funding", amount: 30n,
  approvedRecoveryRecipient: "sponsor-B", recoveryRecipient: "sponsor-B", recoveryVerified: true,
};
const failure: OutcomeBranch = {
  ...preDispatch, id: "failure", kind: "executed-failure", charges: [gas],
};
const fullExisting: OutcomeBranch = {
  ...failure, id: "full-existing", kind: "full",
  trades: [{
    party: "payer-A", asset: "X",
    principal: { id: "input-principal", amount: 992n },
    withheld: [{ id: "input-fee", amount: 8n }],
  }],
  receipts: [{
    recipient: "recipient-R", asset: "Y",
    gross: { id: "output-gross", amount: 2000n },
    withheld: [{ id: "output-fee", amount: 5n }], minimum: 1995n,
  }],
};
const fullNew: OutcomeBranch = {
  ...fullExisting, id: "full-new", reserves: [reserve],
};
const partialNew: OutcomeBranch = {
  ...fullNew, id: "partial-new", kind: "partial", partialReviewed: true,
  trades: [{
    party: "payer-A", asset: "X",
    principal: { id: "input-principal", amount: 496n },
    withheld: [{ id: "input-fee", amount: 4n }],
  }],
  receipts: [{
    recipient: "recipient-R", asset: "Y",
    gross: { id: "output-gross", amount: 1000n },
    withheld: [{ id: "output-fee", amount: 3n }], minimum: 997n,
  }],
};
const table = [preDispatch, failure, fullExisting, fullNew, partialNew] as const;
const vector = (id: string, branches: readonly OutcomeBranch[], mutuallyExclusive = true): OracleVector<OutcomeSheet> => ({
  id: `f3.c.${id}`, synthetic: true, input: { synthetic: true, mutuallyExclusive, branches },
});
export const f3OutcomeVectors: readonly OracleVector<OutcomeSheet>[] = [
  vector("table", table),
  vector("pre-dispatch", [preDispatch]),
  vector("executed-failure", [failure]),
  vector("full-existing", [fullExisting]),
  vector("full-new", [fullNew]),
  vector("partial-new", [partialNew]),
  vector("partial-short", [{
    ...partialNew, receipts: [{
      ...partialNew.receipts[0], gross: { id: "output-gross", amount: 999n },
    }],
  }]),
  vector("partial-unreviewed", [{ ...partialNew, partialReviewed: false }]),
  vector("two-recipient-short", [{
    ...fullExisting, receipts: [
      {
        recipient: "recipient-R1", asset: "Y", gross: { id: "output-1", amount: 1001n },
        withheld: [], minimum: 1000n,
      },
      {
        recipient: "recipient-R2", asset: "Y", gross: { id: "output-2", amount: 999n },
        withheld: [{ id: "output-fee", amount: 5n }], minimum: 995n,
      },
    ],
  }]),
  vector("unknown-gas", [{ ...fullNew, charges: [{ ...gas, amount: null }] }]),
  vector("unknown-minimum", [{
    ...fullNew, receipts: [{ ...fullNew.receipts[0], minimum: null }],
  }]),
  vector("overlap", table, false),
  vector("recovery-change", [{
    ...fullNew, reserves: [{ ...reserve, recoveryRecipient: "other" }],
  }]),
  vector("recovery-unknown", [{
    ...fullNew, reserves: [{ ...reserve, recoveryVerified: null }],
  }]),
  vector("effect-alias", [{
    ...fullNew, charges: [gas, { ...gas, party: "sponsor-alias" }],
  }]),
  vector("negative-fee", [{ ...fullExisting, charges: [{ ...gas, amount: -1n }] }]),
  vector("withholding-over-gross", [{
    ...fullExisting, receipts: [{
      ...fullExisting.receipts[0], gross: { id: "output-gross", amount: 4n },
    }],
  }]),
];

export function evaluateF3OutcomeVector(input: OutcomeSheet): OracleValue {
  return projectOutcomes(input);
}
