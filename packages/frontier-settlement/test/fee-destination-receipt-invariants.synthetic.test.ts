import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { DenyByDefaultFeeDestination, type RightsContract } from "@bark/frontier-migration/destination";
import type { LocalSettlementReceipt } from "../src/index.js";
import { localFeeDestination } from "../src/destination.localnet.js";

// Independent synthetic evidence and expected rights. The port assesses contracts only.
const receipt: LocalSettlementReceipt = {
  synthetic: true, cluster: "localnet", profile: "test", genesis: "bank", project: "project-a",
  settlement: "settler", controller: "controller", source: "fees", collector: "collector",
  intake: "intake", vault: "vault", mint: "asset", tokenProgram: "token", decimals: 9,
  collections: ["a,b", "c"], journal: "ab".repeat(32), destination: "creator-a",
  checkpoint: "slot", occurrence: "claim", liabilities: 11n, vaultUnits: 7n, paid: 4n, recipientCredit: 4n,
};
type Stream = RightsContract["streams"][number];
const stream: Stream = {
  pool: "controller", earningInterval: "slot", mint: "asset", tokenProgram: "token", decimals: 9,
  rightAccount: "project-a", collector: "collector", source: "fees", intake: "intake",
  feeOnlyAuthorityProof: '["a,b","c"]', occurrenceAllocation: '["a,b","c"]', backingVaultProof: "vault",
  beneficiaryLot: "ab".repeat(32), instructionRevision: "ab".repeat(32),
  remainingRight: [7n, 1n], authorizedDestination: "creator-a",
};
function contract(change: Partial<Stream> = {}): RightsContract {
  return {
    synthetic: true, profile: "test", mode: "simulation", genesis: "bank", project: "project-a",
    predecessor: "controller", successor: "controller", predecessorCheckpoint: "slot",
    successorCheckpoint: "slot", cutoverCheckpoint: "slot", migrationOccurrence: "claim",
    programRevision: "settler", providerRevision: "controller", streams: [{ ...stream, ...change }],
  };
}

function bound(input = receipt, rights = contract()) {
  const port = localFeeDestination(input, "localnet");
  assert.equal(port.assess(rights), "synthetic-bound");
  return port;
}

function refused(input: LocalSettlementReceipt, reason: string) {
  const port = localFeeDestination(input, "localnet");
  // A mismatched contract can also return denied. Require refusal at construction.
  assert.ok(port instanceof DenyByDefaultFeeDestination, reason);
  assert.equal(port.assess(contract()), "denied", reason);
}

const checks = {
  deterministic() {
    const rights = contract();
    const snapshot = (input: LocalSettlementReceipt) => JSON.stringify([input, rights],
      (_, value) => typeof value === "bigint" ? { bigint: value.toString() } : value);
    const before = snapshot(receipt);
    const first = localFeeDestination(receipt, "localnet").assess(rights);
    assert.equal(first, "synthetic-bound");
    for (const input of [receipt, structuredClone(receipt)]) {
      const next = localFeeDestination(input, "localnet");
      assert.equal(next.assess(contract({ authorizedDestination: "creator-b" })), "denied");
      assert.equal(next.assess(rights), first);
      assert.equal(snapshot(input), before);
    }
  },

  snapshot() {
    const collections = ["a,b", "c"];
    const input = { ...receipt, collections };
    const port = bound(input);
    input.destination = "creator-b";
    collections.reverse();
    const changed = contract({
      authorizedDestination: "creator-b", feeOnlyAuthorityProof: '["c","a,b"]', occurrenceAllocation: '["c","a,b"]',
    });
    assert.equal(port.assess(contract()), "synthetic-bound");
    assert.equal(port.assess(changed), "denied");
    assert.equal(bound(input, changed).assess(contract()), "denied");
  },

  singleStream() {
    const port = bound();
    const extra = { ...stream, authorizedDestination: "creator-b" };
    for (const streams of [[stream, { ...stream }], [stream, extra], [extra, stream]]) {
      assert.equal(port.assess({ ...contract(), streams }), "denied");
    }
  },

  owners() {
    // No owner lookup. The project, collector and supplied destination bind together.
    const other = { ...receipt, project: "project-b", collector: "collector-b", destination: "creator-b" };
    const rights = { ...contract({
      rightAccount: "project-b", collector: "collector-b", authorizedDestination: "creator-b",
    }), project: "project-b" };
    const a = bound();
    const b = bound(other, rights);
    assert.equal(a.assess(rights), "denied");
    assert.equal(b.assess(contract()), "denied");
    assert.equal(b.assess({ ...rights, streams: [{ ...rights.streams[0], authorizedDestination: "creator-a" }] }), "denied");
    assert.equal(a.assess(contract({ rightAccount: "project-b" })), "denied");
    // Two collectors may explicitly name the same recipient. Their rights still differ.
    const shared = contract({ collector: "collector-b" });
    assert.equal(a.assess(shared), "denied");
    assert.equal(bound({ ...receipt, collector: "collector-b" }, shared).assess(contract()), "denied");
  },

  suppliedDestination() {
    // Payer is extra caller metadata. The receipt has no payer field or distinctness check.
    const labelled = { ...receipt, payer: "synthetic-payer" };
    const port = bound(labelled);
    for (const address of [labelled.source, labelled.collector, labelled.intake, labelled.vault, labelled.payer]) {
      const redirected = contract({ authorizedDestination: address });
      assert.equal(port.assess(redirected), "denied", address);
      assert.equal(bound({ ...labelled, destination: address }, redirected).assess(contract()), "denied", address);
    }
  },

  collections() {
    const port = bound();
    for (const proof of ['["a","b,c"]', '["c","a,b"]', '["a,b"]']) {
      assert.equal(port.assess(contract({ feeOnlyAuthorityProof: proof })), "denied");
      assert.equal(port.assess(contract({ occurrenceAllocation: proof })), "denied");
    }
    const other = bound({ ...receipt, collections: ["a", "b,c"] }, contract({
      feeOnlyAuthorityProof: '["a","b,c"]', occurrenceAllocation: '["a","b,c"]',
    }));
    assert.equal(other.assess(contract()), "denied");
  },

  assetAndEvidence() {
    const port = bound();
    for (const change of [
      { mint: "other-asset" }, { tokenProgram: "other-program" }, { decimals: 8 },
      { source: "other-source" }, { backingVaultProof: "other-vault" },
      { instructionRevision: "cd".repeat(32) }, { earningInterval: "other-slot" },
    ]) assert.equal(port.assess(contract(change)), "denied", Object.keys(change)[0]);
  },

  splits() {
    // Include a single paid unit and every full payout (empty vault).
    for (let liabilities = 1n; liabilities <= 16n; liabilities++) {
      for (let paid = 1n; paid <= liabilities; paid++) {
        const left = liabilities - paid;
        const input = { ...receipt, liabilities, paid, recipientCredit: paid, vaultUnits: left };
        const port = bound(input, contract({ remainingRight: [left, 1n] }));
        assert.equal(port.assess(contract({ remainingRight: [left + 1n, 1n] })), "denied");
        assert.equal(port.assess(contract({ remainingRight: [left * 2n, 2n] })), "denied");
        for (const delta of [-1n, 1n]) {
          refused({ ...input, liabilities: liabilities + delta }, "liability drift " + delta);
          refused({ ...input, recipientCredit: paid + delta }, "credit drift " + delta);
        }
      }
    }
  },

  largeAmounts() {
    // This receipt has no u64 ceiling. Adjacent bigints must stay distinct.
    for (const paid of [(1n << 53n) + 1n, (1n << 64n) - 1n, 1n << 64n, (1n << 128n) + 1n]) {
      const left = paid + 2n;
      const input = { ...receipt, paid, recipientCredit: paid, vaultUnits: left, liabilities: paid + left };
      const port = bound(input, contract({ remainingRight: [left, 1n] }));
      assert.equal(port.assess(contract({ remainingRight: [left - 1n, 1n] })), "denied");
      refused({ ...input, recipientCredit: paid - 1n }, "one missing unit of credit");
      refused({ ...input, vaultUnits: left + 1n }, "one extra vault unit");
    }
  },

  noPayment() {
    bound();
    refused({ ...receipt, liabilities: 7n, paid: 0n, recipientCredit: 0n }, "all units retained");
  },

  negatives() {
    bound();
    refused({ ...receipt, liabilities: 3n, vaultUnits: -1n }, "overdrawn vault");
    refused({ ...receipt, liabilities: 6n, paid: -1n, recipientCredit: -1n }, "negative payout");
    refused({ ...receipt, liabilities: -1n, vaultUnits: -5n }, "negative liability");
  },

  amountTypes() {
    bound();
    for (const field of ["liabilities", "vaultUnits", "paid", "recipientCredit"] as const) {
      for (const amount of [NaN, Infinity, -Infinity, 0.5, 2 ** 64, Number(receipt[field]), String(receipt[field]), null, undefined]) {
        refused({ ...receipt, [field]: amount }, field + " = " + String(amount));
      }
    }
    const numbers = { ...receipt, liabilities: 11, vaultUnits: 7, paid: 4, recipientCredit: 4 };
    refused(numbers as unknown as LocalSettlementReceipt, "balanced numbers");
  },

  decimals() {
    const port = bound({ ...receipt, decimals: 255 }, contract({ decimals: 255 }));
    assert.equal(port.assess(contract()), "denied");
    for (const decimals of [NaN, Infinity, 255.5, 257]) refused({ ...receipt, decimals }, String(decimals));
  },

  disabled() {
    refused(receipt, "localnet opt-in missing");
  },
};

// Give each case an isolated test profile. The parent never needs localnet enabled.
function isolated(name: keyof typeof checks) {
  return async () => {
    const worker = new Worker(import.meta.filename, {
      workerData: name,
      env: name === "disabled" ? { BARK_FRONTIER_PROFILE: "test" } : { BARK_FRONTIER_PROFILE: "test", BARK_LOCALNET: "1" },
    });
    const completed: unknown[] = [];
    worker.on("message", value => completed.push(value));
    assert.deepEqual(await once(worker, "exit"), [0]);
    assert.deepEqual(completed, [name]);
  };
}

if (!isMainThread) {
  const name: keyof typeof checks = workerData;
  checks[name]();
  parentPort!.postMessage(name);
} else {
test("repeated assessments preserve receipt and destination bytes", isolated("deterministic"));
test("an existing port retains its original receipt snapshot", isolated("snapshot"));
test("duplicate and competing streams cannot split the destination", isolated("singleStream"));
test("project and collector rights cannot cross between recipients", isolated("owners"));
test("only explicit destinations bind even when addresses coincide", isolated("suppliedDestination"));
test("both collection proofs preserve order and identifier boundaries", isolated("collections"));
test("a destination cannot substitute different asset or settlement evidence", isolated("assetAndEvidence"));
test("every small payout conserves liabilities and exact residual rights", isolated("splits"));
test("bigint residuals and credit stay exact beyond machine limits", isolated("largeAmounts"));
test("positive liabilities without a payout cannot bind", isolated("noPayment"));
test("balanced negative vaults and payouts fail closed", isolated("negatives"));
test("malformed amounts never coerce into paid units", isolated("amountTypes"));
test("maximum asset precision binds without rescaling", isolated("decimals"));
test("an explicit localnet profile alone grants no destination", isolated("disabled"));
}
