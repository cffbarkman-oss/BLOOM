import { amount, check, evidence } from "./guard.js";
import type { Debit } from "./quote.js";

export interface Branch {
  // Identities refer to distinct payer/source/asset tuples (or recipient/destination/asset for receipts).
  readonly principal: readonly Debit[];
  readonly charges: readonly Debit[];
  readonly reserves: readonly (Debit & { recovery: string })[];
  readonly receipts: readonly { destination: string; gross: bigint; withholding: bigint; minimum: bigint }[];
}
export function outcome(branch: Branch) {
  // Read once, so the list that is checked is the list that is counted.
  const principal = branch.principal;
  // An empty string or Set spreads to nothing, which would read as no principal.
  // The cast keeps the debits typed: Array.isArray narrows a readonly list to any[].
  if (!Array.isArray(principal as unknown)) throw new TypeError("principal must be an array");
  const gross: Debit[] = [];
  for (const line of [...principal, ...branch.charges, ...branch.reserves]) {
    check(line.resource.trim(), "missing source");
    const i = gross.findIndex(d => d.resource === line.resource);
    const units = amount(amount(line.units) + (gross[i]?.units ?? 0n));
    if (i < 0) gross.push({ resource: line.resource, units });
    else gross[i] = { resource: line.resource, units };
  }
  check(branch.reserves.every(d => d.recovery.trim()), "missing recovery authority");
  check(new Set(branch.receipts.map(r => r.destination)).size === branch.receipts.length, "duplicate destination");
  const receipts = branch.receipts.map(r => {
    const net = amount(r.gross) - amount(r.withholding);
    check(r.destination.trim() && net >= amount(r.minimum), "recipient shortfall");
    return { ...r, net };
  });
  const expense = [
    ...branch.charges.filter(line => line.units > 0n).map(line => ({ ...line, basis: "debit" as const })),
    ...receipts.filter(r => r.withholding > 0n)
      .map(r => ({ resource: r.destination, units: r.withholding, basis: "proceeds" as const }))
  ];
  return { ...evidence, gross, receipts, expense, reserve: branch.reserves, incurred: [] };
}
