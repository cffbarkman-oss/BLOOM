// References address F10 evidence records, never accounts to which this package can send.
export interface RightsContract {
  readonly synthetic: true;
  readonly profile: "test";
  readonly mode: "simulation";
  readonly predecessorCheckpoint: string;
  readonly successorCheckpoint: string;
  readonly genesis: string;
  readonly project: string;
  readonly predecessor: string;
  readonly successor: string;
  readonly programRevision: string;
  readonly providerRevision: string;
  readonly cutoverCheckpoint: string;
  readonly migrationOccurrence: string;
  readonly streams: readonly {
    pool: string; earningInterval: string; mint: string; tokenProgram: string; decimals: number;
    rightAccount: string; collector: string; source: string; intake: string; feeOnlyAuthorityProof: string;
    backingVaultProof: string; beneficiaryLot: string; instructionRevision: string;
    remainingRight: readonly [bigint, bigint]; authorizedDestination: string; occurrenceAllocation: string;
  }[];
}
export interface FeeDestinationPort {
  assess(contract: RightsContract): "denied" | "synthetic-bound";
}
export class DenyByDefaultFeeDestination implements FeeDestinationPort {
  assess(_contract: RightsContract): "denied" { return "denied"; }
}
