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

export function localFeeDestination(receipt: LocalSettlementReceipt, destinationProfile: string = "disabled"): FeeDestinationPort {
  if (destinationProfile !== "localnet" || process.env.BARK_LOCALNET !== "1") return new DenyByDefaultFeeDestination();
  requireAssumption("ASSUME-SETTLEMENT-OPTION-3");
  const r = snapshotReceipt(receipt);
  if (!r || r.synthetic !== true || r.cluster !== "localnet" || r.profile !== "test" ||
      !r.collections.every(isIdentifier) || new Set(r.collections).size !== r.collections.length ||
      ![r.genesis, r.project, r.settlement, r.controller, r.source, r.collector, r.intake, r.vault,
        r.mint, r.tokenProgram, r.journal, r.destination, r.checkpoint, r.occurrence].every(isIdentifier) ||
      !/^[0-9a-f]{64}$/.test(r.journal) ||
      !Number.isInteger(r.decimals) || r.decimals < 0 || r.decimals > 255 ||
      ![r.liabilities,r.vaultUnits,r.recipientCredit,r.paid].every(x => typeof x === "bigint" && x >= 0n) ||
      r.liabilities !== r.vaultUnits + r.paid || r.paid <= 0n || r.paid !== r.recipientCredit)
    return new DenyByDefaultFeeDestination();
  const collectionProof = JSON.stringify(r.collections);
  const expected: RightsContract = {
    synthetic:true, profile:"test", mode:"simulation", genesis:r.genesis, project:r.project,
    predecessor:r.controller, successor:r.controller, predecessorCheckpoint:r.checkpoint,
    successorCheckpoint:r.checkpoint, cutoverCheckpoint:r.checkpoint, migrationOccurrence:r.occurrence,
    programRevision:r.settlement, providerRevision:r.controller,
    streams:[{pool:r.controller, earningInterval:r.checkpoint, mint:r.mint, tokenProgram:r.tokenProgram,
      decimals:r.decimals, rightAccount:r.project, collector:r.collector, source:r.source, intake:r.intake,
      feeOnlyAuthorityProof:collectionProof, backingVaultProof:r.vault, beneficiaryLot:r.journal,
      instructionRevision:r.journal, remainingRight:[r.vaultUnits,1n], authorizedDestination:r.destination,
      occurrenceAllocation:collectionProof}]
  };
  return {
    assess(contract) {
      let snapshot: unknown;
      try {
        snapshot = snapshotRights(contract, expected);
      } catch {
        // A throwing getter or proxy supplies no evidence.
        return "denied";
      }
      return isDeepStrictEqual(expected, snapshot) ? "synthetic-bound" : "denied";
    },
  };
}

// Deep comparison can read array entries twice. Give it only private copies.
// The receipt-derived shape bounds recursion. Its leaves are all defined primitives.
function snapshotRights(input: unknown, shape: unknown, seen = new Set<object>()): unknown {
  if (shape === null || typeof shape !== "object") return typeof input === typeof shape ? input : undefined;
  if (input === null || typeof input !== "object" || seen.has(input)) return;
  // Each container has a distinct role. Never reread one as another.
  seen.add(input);
  const array = Array.isArray(shape);
  if (Array.isArray(input) !== array || Object.getPrototypeOf(input) !== Object.getPrototypeOf(shape)) return;
  if (array && Reflect.get(input, "length") !== shape.length) return;

  // Reject extra enumerable keys, including symbols, without calling their getters.
  const keys = Reflect.ownKeys(input);
  for (const key of keys) {
    if (!Object.hasOwn(shape, key) && Object.prototype.propertyIsEnumerable.call(input, key)) return;
  }
  const copy = array ? [] : {};
  for (const [key, child] of Object.entries(shape)) {
    const own = Object.getOwnPropertyDescriptor(input, key);
    if (!keys.includes(key) || !own || (!array && !own.enumerable)) return;
    const value = snapshotRights(Reflect.get(input, key), child, seen);
    if (value === undefined) return;
    Reflect.set(copy, key, value);
  }
  return copy;
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

// Read only declared fields. Getters may return different values on subsequent reads.
function snapshotReceipt(input: LocalSettlementReceipt): LocalSettlementReceipt | undefined {
  const collections: string[] = [];
  const snapshot: LocalSettlementReceipt = {
    synthetic: input.synthetic, cluster: input.cluster, profile: input.profile,
    genesis: input.genesis, project: input.project, settlement: input.settlement, controller: input.controller,
    source: input.source, collector: input.collector, intake: input.intake, vault: input.vault,
    mint: input.mint, tokenProgram: input.tokenProgram, decimals: input.decimals,
    collections, journal: input.journal, destination: input.destination, checkpoint: input.checkpoint,
    occurrence: input.occurrence, liabilities: input.liabilities, vaultUnits: input.vaultUnits,
    recipientCredit: input.recipientCredit, paid: input.paid,
  };

  // Ignore caller iterators and serialization hooks. Inherited indices are holes.
  const ids = input.collections;
  if (!Array.isArray(ids)) return;
  const length = ids.length;
  if (!Number.isInteger(length) || length < 1 || length > 0xffff_ffff) return;
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(ids, i)) return;
    collections.push(ids[i]);
  }
  return snapshot;
}
