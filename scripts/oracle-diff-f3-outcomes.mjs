// Synthetic report-only adapter for the independently specified §5a Table C.
// Import only the built test-profile implementation. This converts shapes, not
// policy: absent scheme-level computations stay explicit unsupported facets.
import { outcome } from "../packages/frontier-fees/dist/src/outcome.js";

const unsupported = "unsupported: no implementation projection";
// Evidence must be explicit data. Never consult prototypes or invoke getters.
const ownValue = (row, key) => row == null ? undefined : Object.getOwnPropertyDescriptor(row, key)?.value;
const compare = (x, y) => x < y ? -1 : x > y ? 1 : 0;
const cellKey = row => JSON.stringify([row.party, row.asset, row.bearer ?? null]);
const compareCell = (a, b) => compare(cellKey(a), cellKey(b));
const resource = (party, asset) => JSON.stringify([party, asset]);
function cell(line) {
  const [party, asset] = JSON.parse(line.resource);
  return { party, asset, amount: line.units };
}
function debit(party, asset, line) {
  return { resource: resource(party, asset), units: line.amount };
}

function branchProjection(branch) {
  // A principal-first branch is representable with input-withheld fees as
  // distinct charges. Do not add those fees again to the trade principal.
  const result = outcome({
    principal: branch.trades.map(t => debit(t.party, t.asset, t.principal)),
    charges: [
      ...branch.trades.flatMap(t => t.withheld.map(f => debit(t.party, t.asset, f))),
      ...branch.charges.map(f => debit(f.party, f.asset, f)),
    ],
    reserves: branch.reserves.map(r => ({
      ...debit(r.party, r.asset, r),
      // The implementation accepts only one recovery reference; it cannot
      // compare the approved recipient to observed terms or prove authority.
      recovery: r.recoveryRecipient,
    })),
    receipts: branch.receipts.map(r => ({
      destination: resource(r.recipient, r.asset),
      gross: r.gross.amount,
      // The synthetic cohort has at most one withholding per receipt.
      // Reject an unsupported translation rather than collapse lineage.
      withholding: r.withheld.length === 0 ? 0n : r.withheld[0].amount,
      minimum: r.minimum,
    })),
  });
  if (ownValue(result, "synthetic") !== true || ownValue(result, "profile") !== "test" ||
      ownValue(result, "feeSheetStatus") !== "provisional") {
    throw new Error("unexpected non-synthetic outcome result");
  }
  return {
    // Labels identify the associated vector branch; they are not a claim
    // that the implementation has verified branch kind or partial policy.
    id: branch.id, kind: branch.kind,
    debit: result.gross.map(cell).sort(compareCell),
    principal: unsupported,
    // Each destination already encodes the unique [recipient, asset] pair.
    receipts: result.receipts.toSorted((a, b) => compare(a.destination, b.destination)).map(r => {
      const [recipient, asset] = JSON.parse(r.destination);
      return { recipient, asset, gross: r.gross, withheld: r.withholding, net: r.net };
    }),
    expense: result.expense.map(r => ({
      ...cell(r), bearer: r.basis === "debit" ? "payer" : r.basis,
    })).sort(compareCell),
    reserve: result.reserve.map(cell).sort(compareCell),
    // Preserve the actual implementation representation, including an
    // empty historical cost list rather than the witness's explicit null.
    incurredExpense: result.incurred,
  };
}

export function evaluateImplementationOutcome(input) {
  const profile = process.env.BARK_FRONTIER_PROFILE;
  if ((profile !== undefined && profile !== "test") || ownValue(input, "synthetic") !== true) {
    throw new Error("F3 outcome differential accepts synthetic test profile only");
  }
  if (input.branches.some(b => b.receipts.some(r => r.withheld.length > 1))) {
    return { status: "unsupported", reason: "multiple receipt withholding effects" };
  }
  try {
    // The existing function projects one branch at a time. It does not take
    // exclusivity evidence, partial review status or canonical effect IDs.
    // Pass each actual branch without inventing those validation results.
    const projected = input.branches.map(branchProjection);
    const branches = projected.map(({ incurredExpense, ...branch }) => branch);
    const single = projected.length === 1 ? projected[0] : null;
    return {
      status: "projected", branches,
      // A single branch has no alternative outcomes to combine. With
      // multiple branches, do not implement maxima in the adapter itself.
      debit: single?.debit ?? unsupported,
      expense: single?.expense ?? unsupported,
      reserve: single?.reserve ?? unsupported,
      incurredExpense: single?.incurredExpense ??
        { status: "unsupported", branchValues: projected.map(r => r.incurredExpense) },
    };
  } catch (error) {
    // Only known implementation refusals are canonicalized. A generic
    // range refusal does not distinguish missing evidence from invalid
    // amounts, and remains distinct from an oracle unknown-input refusal.
    if (error instanceof RangeError) {
      switch (error.message) {
        case "recipient shortfall":
          return { status: "refused", reason: "recipient-minimum" };
        case "outside unsigned base-unit range":
          return { status: "refused", reason: "invalid-amount" };
        case "duplicate destination":
          return { status: "refused", reason: "duplicate-effect" };
        case "missing recovery authority":
          return { status: "refused", reason: "recovery-binding" };
      }
    }
    throw error;
  }
}
