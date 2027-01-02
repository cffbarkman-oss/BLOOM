import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { DenyByDefaultFeeDestination, type RightsContract } from "@bark/frontier-migration/destination";
import { localFeeDestination, type LocalSettlementReceipt } from "../src/destination.localnet.js";

// Synthetic payout of one unit. The residual exceeds Number.MAX_SAFE_INTEGER.
const receipt: LocalSettlementReceipt = {
  synthetic: true, cluster: "localnet", profile: "test", genesis: "bank", project: "project",
  settlement: "settler", controller: "controller", source: "source", collector: "collector",
  intake: "intake", vault: "vault", mint: "mint", tokenProgram: "program", decimals: 6,
  collections: ["first", "second"], journal: "ab".repeat(32), destination: "creator", checkpoint: "slot",
  occurrence: "claim", liabilities: 9_007_199_254_740_994n, vaultUnits: 9_007_199_254_740_993n,
  recipientCredit: 1n, paid: 1n,
};
const rights: RightsContract = {
  synthetic: true, profile: "test", mode: "simulation", genesis: "bank", project: "project",
  predecessor: "controller", successor: "controller", predecessorCheckpoint: "slot",
  successorCheckpoint: "slot", cutoverCheckpoint: "slot", migrationOccurrence: "claim",
  programRevision: "settler", providerRevision: "controller",
  streams: [{
    pool: "controller", earningInterval: "slot", mint: "mint", tokenProgram: "program", decimals: 6,
    rightAccount: "project", collector: "collector", source: "source", intake: "intake",
    feeOnlyAuthorityProof: '["first","second"]', occurrenceAllocation: '["first","second"]',
    backingVaultProof: "vault", beneficiaryLot: "ab".repeat(32), instructionRevision: "ab".repeat(32),
    remainingRight: [9_007_199_254_740_993n, 1n], authorizedDestination: "creator",
  }],
};

function refused(input: LocalSettlementReceipt, reason: string) {
  const port = localFeeDestination(input, "localnet");
  assert.ok(port instanceof DenyByDefaultFeeDestination, reason);
  assert.equal(port.assess(rights), "denied", reason);
}

const checks = {
  reads() {
    const fields: PropertyKey[] = [];
    const indices: PropertyKey[] = [];
    const collections = new Proxy(receipt.collections, {
      get(target, key) {
        indices.push(key);
        return Reflect.get(target, key);
      },
    });
    const input = new Proxy({ ...receipt, collections }, {
      get(target, key) {
        fields.push(key);
        return Reflect.get(target, key);
      },
      ownKeys() { throw new Error("unexpected receipt enumeration"); },
    });
    const port = localFeeDestination(input, "localnet");
    assert.equal(port.assess(rights), "synthetic-bound");
    assert.equal(port.assess(structuredClone(rights)), "synthetic-bound");
    assert.deepEqual(fields.sort(), Object.keys(receipt).sort());
    assert.deepEqual(indices, ["length", "0", "1"]);
  },

  amounts() {
    for (const field of ["liabilities", "vaultUnits", "paid", "recipientCredit"] as const) {
      let reads = 0;
      const input = Object.defineProperty({ ...receipt }, field, {
        get: () => ++reads === 1 ? receipt[field] + 1n : receipt[field],
      });
      refused(input, field);
      assert.equal(reads, 1, field);
      assert.equal(localFeeDestination(input, "localnet").assess(rights), "synthetic-bound", field);
    }
  },

  entries() {
    for (const first of ["second", "first", ""]) {
      let reads = 0;
      const collections = Object.defineProperty(["first", "second"], 1, {
        get: () => ++reads === 1 ? first : "replaced",
      });
      const input = { ...receipt, collections };
      if (first === "second") {
        const port = localFeeDestination(input, "localnet");
        const replaced = '["first","replaced"]';
        assert.equal(port.assess(rights), "synthetic-bound");
        assert.equal(port.assess({ ...rights, streams: [{
          ...rights.streams[0], feeOnlyAuthorityProof: replaced, occurrenceAllocation: replaced,
        }] }), "denied");
      } else {
        refused(input, "invalid initial entry " + first);
      }
      assert.equal(reads, 1);
    }
  },

  lengths() {
    for (const length of ["2", 2n, 1.5, NaN, -1, 0, Symbol("length")]) {
      const collections = new Proxy(receipt.collections, {
        get: (target, key) => key === "length" ? length : Reflect.get(target, key),
      });
      refused({ ...receipt, collections }, String(length));
    }
  },

  hooks() {
    for (const collections of [["first", "second"], ["first", "first"], ["first", ""]]) {
      for (const key of ["every", Symbol.iterator, "toJSON"]) {
        Object.defineProperty(collections, key, {
          get() { throw new Error("caller hook read: " + String(key)); },
        });
      }
      const input = { ...receipt, collections };
      if (collections[1] === "second") {
        assert.equal(localFeeDestination(input, "localnet").assess(rights), "synthetic-bound");
      } else {
        refused(input, "invalid indexed collections");
      }
    }
  },
};

// Give each case its own test profile and localnet switch.
function isolated(name: keyof typeof checks) {
  return async () => {
    const worker = new Worker(import.meta.filename, {
      workerData: name, env: { BARK_FRONTIER_PROFILE: "test", BARK_LOCALNET: "1" },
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
test("each receipt field and collection index is read once", isolated("reads"));
test("later reads cannot repair a one-unit imbalance", isolated("amounts"));
test("both proofs bind only validated collection entries", isolated("entries"));
test("malformed collection lengths are refused without coercion", isolated("lengths"));
test("caller array hooks cannot supply evidence", isolated("hooks"));
}
