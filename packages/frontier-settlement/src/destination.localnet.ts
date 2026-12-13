import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";
import { isDeepStrictEqual } from "node:util";
import { DenyByDefaultFeeDestination, type FeeDestinationPort, type RightsContract } from "@bark/frontier-migration/destination";

if (profile !== "test" || flagEnabled("F10")) requireDecision(requireAssumption("ASSUME-SETTLEMENT-OPTION-3").question);

// Single-bank fixture port, not composed with F8 (money-ledger-005): it binds only predecessor = successor = controller,
// which MigrationJournal refuses ("scope"). It cannot authorize a send, provider migration, or a different successor.
export interface LocalSettlementReceipt {
  synthetic: true; cluster: "localnet"; profile: "test";
  genesis: string; project: string; settlement: string; controller: string;
  source: string; collector: string; intake: string; vault: string;
  mint: string; tokenProgram: string; decimals: number;
  collections: readonly string[]; journal: string; destination: string; checkpoint: string; occurrence: string;
  liabilities: bigint; vaultUnits: bigint; recipientCredit: bigint; paid: bigint;
}

export function localFeeDestination(r: LocalSettlementReceipt, destinationProfile: string = "disabled"): FeeDestinationPort {
  if (destinationProfile !== "localnet" || process.env.BARK_LOCALNET !== "1") return new DenyByDefaultFeeDestination();
  requireAssumption("ASSUME-SETTLEMENT-OPTION-3");
  if (r.synthetic !== true || r.cluster !== "localnet" || r.profile !== "test" ||
      !Array.isArray(r.collections) || r.collections.length === 0 || !r.collections.every(id => typeof id === "string" && id.length > 0) ||
      new Set(r.collections).size !== r.collections.length || !r.genesis || !r.project || !r.checkpoint || !r.occurrence || !/^[0-9a-f]{64}$/.test(r.journal) ||
      ![r.settlement,r.controller,r.source,r.collector,r.intake,r.vault,r.mint,r.tokenProgram,r.destination].every(Boolean) ||
      !Number.isInteger(r.decimals) || r.decimals < 0 || r.decimals > 255 ||
      ![r.liabilities,r.vaultUnits,r.recipientCredit,r.paid].every(x => typeof x === "bigint" && x >= 0n) ||
      r.liabilities !== r.vaultUnits + r.paid || r.paid <= 0n || r.paid !== r.recipientCredit)
    return new DenyByDefaultFeeDestination();
  const expected: RightsContract = {
    synthetic:true, profile:"test", mode:"simulation", genesis:r.genesis, project:r.project,
    predecessor:r.controller, successor:r.controller, predecessorCheckpoint:r.checkpoint,
    successorCheckpoint:r.checkpoint, cutoverCheckpoint:r.checkpoint, migrationOccurrence:r.occurrence,
    programRevision:r.settlement, providerRevision:r.controller,
    streams:[{pool:r.controller, earningInterval:r.checkpoint, mint:r.mint, tokenProgram:r.tokenProgram,
      decimals:r.decimals, rightAccount:r.project, collector:r.collector, source:r.source, intake:r.intake,
      feeOnlyAuthorityProof:JSON.stringify(r.collections), backingVaultProof:r.vault, beneficiaryLot:r.journal,
      instructionRevision:r.journal, remainingRight:[r.vaultUnits,1n], authorizedDestination:r.destination,
      occurrenceAllocation:JSON.stringify(r.collections)}]
  };
  return {assess: contract => isDeepStrictEqual(expected,contract) ? "synthetic-bound" : "denied"};
}
