import { TrustedClock } from "./clock.js";
import type { ClaimRequest } from "@bark/ledger";
import type { Exact } from "./exact.js";
import type { Delivery, Grant, Lot, Movement, Price } from "./session.js";

export function createSessionState() {
  return {
    effects: new Map<string, string>(), faults: [] as { effect: Delivery; reason: string }[],
    lots: [] as Lot[], journal: [] as Movement[], receipts: new Map<string, Delivery>(),
    released: new Set<string>(), closes: new Map<bigint, string>(), usedGrants: new Set<string>(),
    handedOff: new Set<string>(),
    claims: new Map<string, { grant: Grant; price: Price; request: ClaimRequest; parts: { lot: Lot; amount: Exact }[] }>(),
    held: false, expenseApproved: false
  };
}

// The snapshot includes claim parts and their lot objects in the same graph.
export class RecoveryClock extends TrustedClock {
  state = createSessionState();
}
