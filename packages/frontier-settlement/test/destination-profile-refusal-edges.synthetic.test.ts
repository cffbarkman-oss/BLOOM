import assert from "node:assert/strict";
import test from "node:test";
import { DenyByDefaultFeeDestination, type FeeDestinationPort, type RightsContract } from "@bark/frontier-migration/destination";
import { localFeeDestination, type LocalSettlementReceipt } from "../src/destination.localnet.js";

// Synthetic receipt and independently specified rights. Every account has a distinct name.
const digest = "a1b2".repeat(16);
const receipt: LocalSettlementReceipt = {
  synthetic: true, cluster: "localnet", profile: "test", genesis: "bank", project: "project",
  settlement: "settler", controller: "controller", source: "source", collector: "collector",
  intake: "intake", vault: "vault", mint: "mint", tokenProgram: "program", decimals: 6,
  collections: ["first", "second"], journal: digest, destination: "creator", checkpoint: "slot",
  occurrence: "claim", liabilities: 9_007_199_254_740_997n, vaultUnits: 9_007_199_254_740_993n,
  paid: 4n, recipientCredit: 4n,
};
type Stream = RightsContract["streams"][number];
const stream: Stream = {
  pool: "controller", earningInterval: "slot", mint: "mint", tokenProgram: "program", decimals: 6,
  rightAccount: "project", collector: "collector", source: "source", intake: "intake",
  feeOnlyAuthorityProof: '["first","second"]', occurrenceAllocation: '["first","second"]',
  backingVaultProof: "vault", beneficiaryLot: digest, instructionRevision: digest,
  remainingRight: [9_007_199_254_740_993n, 1n], authorizedDestination: "creator",
};
const rights: RightsContract = {
  synthetic: true, profile: "test", mode: "simulation", genesis: "bank", project: "project",
  predecessor: "controller", successor: "controller", providerRevision: "controller", programRevision: "settler",
  predecessorCheckpoint: "slot", successorCheckpoint: "slot", cutoverCheckpoint: "slot",
  migrationOccurrence: "claim", streams: [stream],
};
function withStream(change: Partial<Stream>): RightsContract {
  return { ...rights, streams: [{ ...stream, ...change }] };
}

const initialSwitch = process.env.BARK_LOCALNET;
test.beforeEach(() => {
  process.env.BARK_LOCALNET = "1";
});
test.afterEach(() => {
  if (initialSwitch === undefined) delete process.env.BARK_LOCALNET;
  else process.env.BARK_LOCALNET = initialSwitch;
});

function refused(port: FeeDestinationPort, reason: string) {
  // A mismatch alone would also deny assessment on an active port.
  assert.ok(port instanceof DenyByDefaultFeeDestination, reason);
  assert.equal(port.assess(rights), "denied", reason);
}

test("only exact localnet opens among all casing variants and padded profiles", () => {
  refused(localFeeDestination(receipt), "omitted profile");
  refused(localFeeDestination(receipt, undefined), "explicit undefined");
  const names = ["disabled", "DISABLED", "", " ", "test", "devnet", "testnet", "mainnet", "mainnet-beta",
    "unknown", "localnet-beta", "localnet\0", "local\u200bnet", "localnet.localnet"];
  for (const pad of [" ", "\t", "\r\n", "\u00a0", "\ufeff"]) {
    names.push(pad + "localnet", "localnet" + pad, pad + "localnet" + pad);
  }
  for (const name of names) refused(localFeeDestination(receipt, name), JSON.stringify(name));

  let variants = [""];
  for (const letter of "localnet") {
    variants = variants.flatMap(prefix => [prefix + letter, prefix + letter.toUpperCase()]);
  }
  for (const name of variants) {
    const port = localFeeDestination(receipt, name);
    if (name === "localnet") assert.equal(port.assess(rights), "synthetic-bound");
    else refused(port, name);
  }
  for (const value of ["0", " 1", "1\t", "01", "true"]) {
    process.env.BARK_LOCALNET = value;
    refused(localFeeDestination(receipt, "localnet"), "switch " + JSON.stringify(value));
  }
  delete process.env.BARK_LOCALNET;
  refused(localFeeDestination(receipt, "localnet"), "missing switch");
});

type ReceiptInput = Partial<Record<keyof LocalSettlementReceipt, unknown>>;
function checkRepair(input: ReceiptInput, reason: string) {
  const candidate = input as LocalSettlementReceipt;
  const held = localFeeDestination(candidate, "localnet");
  refused(held, reason);
  Object.assign(candidate, receipt);
  const reopened = localFeeDestination(candidate, "localnet");
  assert.equal(reopened.assess(rights), "synthetic-bound", reason);
  refused(held, "after repair of " + reason);
}

test("restoring any missing or empty field leaves the original port closed", () => {
  for (const field of Object.keys(receipt) as (keyof LocalSettlementReceipt)[]) {
    const incomplete: ReceiptInput = { ...receipt };
    delete incomplete[field];
    checkRepair(incomplete, "missing " + field);
    for (const value of [undefined, null, ""]) {
      checkRepair({ ...receipt, [field]: value }, field + " as " + JSON.stringify(value));
    }
  }
});

test("repaired markers, digests and amounts cannot reopen a refused port", () => {
  const blank = " \t\u00a0";
  const wrong: Partial<Record<keyof LocalSettlementReceipt, readonly unknown[]>> = {
    synthetic: [false, "true", blank],
    cluster: [blank, "devnet", "LOCALNET", " localnet", "localnet\u00a0"],
    profile: [blank, "localnet", "TEST", "\ttest", "test\ufeff"],
    journal: [blank, " ".repeat(64), digest.slice(1), digest + "a", digest.toUpperCase(),
      digest.slice(0, 32) + "\u200b" + digest.slice(33), digest + "\r\n"],
    collections: [blank, [], ["first", ""], ["first", "first"]],
    liabilities: [receipt.liabilities - 1n], vaultUnits: [receipt.vaultUnits - 1n],
    paid: [5n], recipientCredit: [3n],
  };
  for (const [field, values] of Object.entries(wrong)) {
    for (const value of values) {
      const label = typeof value === "bigint" ? String(value) : JSON.stringify(value);
      checkRepair({ ...receipt, [field]: value }, field + " as " + label);
    }
  }
});

function bindsOnly(port: FeeDestinationPort, own: RightsContract, other: RightsContract, reason: string) {
  assert.equal(port.assess(own), "synthetic-bound", reason);
  assert.equal(port.assess(other), "denied", reason);
  assert.equal(port.assess(own), "synthetic-bound", reason);
}

test("opaque identifiers bind whitespace literally and stay fixed across edits", () => {
  // The guard checks truthiness. Whitespace survives unchanged.
  const id = " \t\u00a0";
  const changes: [keyof LocalSettlementReceipt, RightsContract][] = [
    ["genesis", { ...rights, genesis: id }],
    ["project", { ...withStream({ rightAccount: id }), project: id }],
    ["settlement", { ...rights, programRevision: id }],
    ["controller", { ...withStream({ pool: id }), predecessor: id, successor: id, providerRevision: id }],
    ["checkpoint", { ...withStream({ earningInterval: id }), predecessorCheckpoint: id, successorCheckpoint: id, cutoverCheckpoint: id }],
    ["occurrence", { ...rights, migrationOccurrence: id }],
    ["source", withStream({ source: id })], ["collector", withStream({ collector: id })],
    ["intake", withStream({ intake: id })], ["vault", withStream({ backingVaultProof: id })],
    ["mint", withStream({ mint: id })], ["tokenProgram", withStream({ tokenProgram: id })],
    ["destination", withStream({ authorizedDestination: id })],
  ];
  for (const [field, changed] of changes) {
    const input = { ...receipt };
    const first = localFeeDestination(input, "localnet");
    Object.assign(input, { [field]: id });
    const second = localFeeDestination(input, "localnet");
    Object.assign(input, { [field]: "" });
    refused(localFeeDestination(input, "localnet"), field);
    bindsOnly(first, rights, changed, field);
    bindsOnly(second, changed, rights, field);
  }
});

test("in-place collection edits cannot retarget or revive earlier ports", () => {
  const ids = [...receipt.collections];
  const input = { ...receipt, collections: ids };
  const first = localFeeDestination(input, "localnet");
  ids[1] = ids[0];
  const duplicate = localFeeDestination(input, "localnet");
  ids[1] = "\t";
  const second = localFeeDestination(input, "localnet");
  const proof = '["first","\\t"]';
  const changed = withStream({ feeOnlyAuthorityProof: proof, occurrenceAllocation: proof });
  refused(duplicate, "duplicate ids after repair");
  assert.equal(duplicate.assess(changed), "denied");
  ids.length = 0;
  refused(localFeeDestination(input, "localnet"), "cleared array");
  bindsOnly(first, rights, changed, "original ids");
  bindsOnly(second, changed, rights, "whitespace id");
});

test("a new journal and one-unit payout cannot rewrite earlier rights", () => {
  const input = { ...receipt };
  const first = localFeeDestination(input, "localnet");
  assert.equal(first.assess(rights), "synthetic-bound");

  const nextDigest = digest.slice(0, -1) + "3";
  input.journal = nextDigest;
  const journal = { beneficiaryLot: nextDigest, instructionRevision: nextDigest };
  const updated = withStream(journal);
  const second = localFeeDestination(input, "localnet");
  bindsOnly(first, rights, updated, "old journal");
  bindsOnly(second, updated, rights, "new journal");

  input.vaultUnits -= 1n;
  const unbalanced = localFeeDestination(input, "localnet");
  input.paid += 1n;
  input.recipientCredit += 1n;
  const paid = withStream({ ...journal, remainingRight: [9_007_199_254_740_992n, 1n] });
  const third = localFeeDestination(input, "localnet");
  bindsOnly(third, paid, updated, "new balance");
  bindsOnly(second, updated, paid, "prior balance");
  bindsOnly(first, rights, paid, "original receipt");
  refused(unbalanced, "one unit missing before payout");
  assert.equal(unbalanced.assess(paid), "denied");
});
