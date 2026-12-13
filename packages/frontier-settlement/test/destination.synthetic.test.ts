import assert from "node:assert/strict";
import test from "node:test";
import { localFeeDestination, type LocalSettlementReceipt } from "../src/destination.localnet.js";

test("F10 refuses an incomplete or unbalanced synthetic localnet receipt", () => {
  const receipt: LocalSettlementReceipt = {synthetic:true,cluster:"localnet",profile:"test",genesis:"g",
    collections:["c1","c2"],project:"p",settlement:"s",controller:"c",source:"f",collector:"a",intake:"i",vault:"v",mint:"m",
    tokenProgram:"token",decimals:0,journal:"1".repeat(64),destination:"d",checkpoint:"slot",
    occurrence:"tx",liabilities:10n,vaultUnits:5n,recipientCredit:5n,paid:5n};
  const previous = process.env.BARK_LOCALNET;
  process.env.BARK_LOCALNET = "1";
  try {
    // money-ledger-005: the base receipt above is valid and binds its exact single-controller contract
    // (positive control); every negative case changes exactly one receipt or contract field. The helper
    // is defined below this test so that the BARK_LOCALNET lines keep their places.
    bindsOnlyTheExactReceipt(receipt);
  } finally {
    if (previous === undefined) delete process.env.BARK_LOCALNET;
    else process.env.BARK_LOCALNET = previous;
  }
});

type Contract = Parameters<ReturnType<typeof localFeeDestination>["assess"]>[0];
function bindsOnlyTheExactReceipt(receipt: LocalSettlementReceipt) {
  // Test-only expectation for the base receipt above, written out field by field rather than derived from the source.
  const expected: Contract = {synthetic:true,profile:"test",mode:"simulation",genesis:"g",project:"p",
    predecessor:"c",successor:"c",predecessorCheckpoint:"slot",successorCheckpoint:"slot",cutoverCheckpoint:"slot",
    migrationOccurrence:"tx",programRevision:"s",providerRevision:"c",
    streams:[{pool:"c",earningInterval:"slot",mint:"m",tokenProgram:"token",decimals:0,rightAccount:"p",collector:"a",
      source:"f",intake:"i",feeOnlyAuthorityProof:'["c1","c2"]',backingVaultProof:"v",beneficiaryLot:"1".repeat(64),
      instructionRevision:"1".repeat(64),remainingRight:[5n,1n],authorizedDestination:"d",occurrenceAllocation:'["c1","c2"]'}]};
  const port = localFeeDestination(receipt,"localnet");
  assert.equal(port.assess(expected),"synthetic-bound");
  // The fixture is deliberately not an F8 composition: predecessor and successor are the same controller, and
  // MigrationJournal refuses any binding whose predecessor equals its successor (pinned in the migration suite, M17).
  assert.equal(expected.predecessor,expected.successor);
  for (const profile of [undefined,"disabled","devnet"])
    assert.equal(localFeeDestination(receipt,profile).constructor.name,"DenyByDefaultFeeDestination",String(profile));
  const receiptCases: Partial<Record<keyof LocalSettlementReceipt, unknown>>[] = [
    {synthetic:false},{cluster:"devnet"},{profile:"devnet"},{genesis:""},{project:""},{checkpoint:""},{occurrence:""},
    {collections:[]},{collections:["c1","c1"]},{collections:["c1",""]},{journal:""},{journal:"g".repeat(64)},
    {settlement:""},{controller:""},{source:""},{collector:""},{intake:""},{vault:""},{mint:""},{tokenProgram:""},
    {destination:""},{decimals:-1},{decimals:256},{decimals:1.5},{liabilities:11n},{vaultUnits:4n},{paid:4n},
    {recipientCredit:4n},{liabilities:-1n},{paid:0n}];
  for (const patch of receiptCases) {
    const denied = localFeeDestination({...receipt,...patch} as LocalSettlementReceipt,"localnet");
    assert.equal(denied.constructor.name,"DenyByDefaultFeeDestination",Object.keys(patch).join());
  }
  const [stream] = expected.streams;
  const contractCases: Contract[] = [
    {...expected,successor:"pool"},{...expected,predecessor:"curve"},{...expected,project:"other"},
    {...expected,genesis:"other"},{...expected,migrationOccurrence:"other"},{...expected,streams:[]},
    {...expected,streams:[{...stream,remainingRight:[4n,1n]}]},{...expected,streams:[{...stream,authorizedDestination:"other"}]},
    {...expected,streams:[{...stream,intake:"other"}]},{...expected,streams:[{...stream,beneficiaryLot:"2".repeat(64)}]}];
  for (const contract of contractCases) assert.equal(port.assess(contract),"denied");
}
