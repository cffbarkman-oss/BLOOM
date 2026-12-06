import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import type { Path } from "./model.synthetic.js";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q09-PROVIDER-EVALUATION").question);
requireAssumption("DECISION-Q09-PROVIDER-EVALUATION");

export interface Sample {
  synthetic: true; profile: "test"; lane: "synthetic"; id: string; at: number;
  outputMint: string; outputDecimals: number;
  path: Path; side: "buy" | "sell"; target: bigint | null; receipt: bigint | null;
}

// Each cohort uses a single route, direction and output denomination.
// Nulls stay in the coverage denominator. An observed rejection has zero receipt.
export function calibrate(path: Path, side: Sample["side"], samples: readonly Sample[], cutoff: number) {
  if (!Number.isSafeInteger(cutoff)) throw Error("Invalid time window");
  // F2's simulation asset pair uses integer base units with zero decimal places.
  const outputMint = side === "buy" ? "base" : "quote";
  const outputDecimals = 0;
  const train = { assigned: 0, usable: 0, target: 0n, receipt: 0n };
  const held: { target: bigint; receipt: bigint }[] = [];
  let assigned = 0;
  const ids = new Set<string>();
  for (const row of samples) {
    if (row.synthetic !== true || row.profile !== "test" || row.lane !== "synthetic" ||
        row.outputMint !== outputMint || row.outputDecimals !== outputDecimals ||
        row.path !== path || row.side !== side || !Number.isSafeInteger(row.at) ||
        !row.id || ids.has(row.id) ||
        row.target !== null && (typeof row.target !== "bigint" || row.target <= 0n) ||
        row.receipt !== null && (typeof row.receipt !== "bigint" || row.receipt < 0n)) throw Error("Invalid synthetic sample");
    ids.add(row.id);
    const training = row.at < cutoff;
    if (training) train.assigned++;
    else assigned++;
    if (row.target === null || row.receipt === null) continue;
    if (training) {
      train.usable++;
      train.target += row.target;
      train.receipt += row.receipt;
    } else held.push({ target: row.target, receipt: row.receipt });
  }
  // Fixture-only coverage rule fixed before fitting: at least two usable
  // assignments and at least 90% paired targets/outcomes in each window.
  const covered = (used: number, total: number) => used >= 2 && used * 10 >= total * 9;
  const sufficient = covered(train.usable, train.assigned) && covered(held.length, assigned);
  let maxError: bigint | null = null;
  if (sufficient) {
    maxError = 0n;
    for (const { target, receipt } of held) {
      const prediction = target * train.receipt / train.target; // floor in receipt units
      const error = prediction > receipt ? prediction - receipt : receipt - prediction;
      if (error > maxError) maxError = error;
    }
  }
  return { label: "synthetic-calibration-report", synthetic: true, profile: "test", lane: "synthetic",
    model: "target-weighted-receipt-v1", path, side, outputMint, outputDecimals, cutoff, sufficient,
    training: { assigned: train.assigned, usable: train.usable },
    validation: { assigned, usable: held.length },
    fit: sufficient ? { numerator: train.receipt, denominator: train.target } : null,
    heldOutMaxAbsoluteErrorUnits: maxError } as const;
}
