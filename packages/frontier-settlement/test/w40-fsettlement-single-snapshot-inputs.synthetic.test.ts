import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { DenyByDefaultFeeDestination, type RightsContract } from "@bark/frontier-migration/destination";
import type { LocalSettlementReceipt } from "../src/index.js";
import { localFeeDestination } from "../src/destination.localnet.js";

const receipt: LocalSettlementReceipt = {
  synthetic: true, cluster: "localnet", profile: "test", genesis: "bank", project: "project",
  settlement: "settler", controller: "controller", source: "source", collector: "collector",
  intake: "intake", vault: "vault", mint: "asset", tokenProgram: "token", decimals: 9,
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
    pool: "controller", earningInterval: "slot", mint: "asset", tokenProgram: "token", decimals: 9,
    rightAccount: "project", collector: "collector", source: "source", intake: "intake",
    feeOnlyAuthorityProof: '["first","second"]', occurrenceAllocation: '["first","second"]',
    backingVaultProof: "vault", beneficiaryLot: "ab".repeat(32), instructionRevision: "ab".repeat(32),
    remainingRight: [9_007_199_254_740_993n, 1n], authorizedDestination: "creator",
  }],
};
const [stream] = rights.streams;

const checks = {
  reads() {
    const reads: string[] = [];
    function watch<T extends object>(value: T, prefix: string): T {
      return new Proxy(value, {
        get(target, key) {
          reads.push(prefix + String(key));
          return Reflect.get(target, key);
        },
      });
    }
    const remainingRight = watch(stream.remainingRight, "right.");
    const item = watch({ ...stream, remainingRight }, "stream.");
    const streams = watch([item], "streams.");
    const contract = watch({ ...rights, streams }, "contract.");
    const port = localFeeDestination(receipt, "localnet");
    const expected = [
      ...Object.keys(rights).map(key => "contract." + key),
      ...Object.keys(stream).map(key => "stream." + key),
      "streams.length", "streams.0", "right.length", "right.0", "right.1",
    ].sort();
    for (let call = 0; call < 2; call++) {
      reads.length = 0;
      assert.equal(port.assess(contract), "synthetic-bound");
      assert.deepEqual(reads.sort(), expected);
    }
    assert.deepEqual(contract, rights);
  },

  shifting() {
    const port = localFeeDestination(receipt, "localnet");
    for (const firstValid of [false, true]) {
      const contract = structuredClone(rights);
      const item = contract.streams[0];
      const changes: [object, PropertyKey, unknown][] = [
        [item.remainingRight, 0, receipt.vaultUnits - 1n], [item.remainingRight, 1, 2n],
        [contract.streams, 0, { ...stream, authorizedDestination: "other" }],
        [item, "remainingRight", [receipt.vaultUnits + 1n, 1n]],
        [item, "mint", "other"], [item, "authorizedDestination", "other"],
        [contract, "genesis", "other"], [contract, "streams", []],
      ];
      for (const [target, key, wrong] of changes) {
        const saved = Object.getOwnPropertyDescriptor(target, key)!;
        const values = firstValid ? [saved.value, wrong] : [wrong, saved.value];
        let reads = 0;
        Object.defineProperty(target, key, { get: () => values[reads++] });
        assert.equal(port.assess(contract), firstValid ? "synthetic-bound" : "denied", String(key));
        assert.equal(reads, 1, String(key));
        assert.equal(port.assess(contract), firstValid ? "denied" : "synthetic-bound", String(key));
        assert.equal(reads, 2, String(key));
        Object.defineProperty(target, key, saved);
      }
    }
  },

  shape() {
    const port = localFeeDestination(receipt, "localnet");
    const tuple = (remainingRight: unknown) => ({ ...rights, streams: [{ ...stream, remainingRight }] });
    const list = (streams: unknown) => ({ ...rights, streams });
    for (const [array, wrap] of [[rights.streams, list], [stream.remainingRight, tuple]] as const) {
      for (let i = 0; i < array.length; i++) {
        const sparse = [...array];
        delete sparse[i];
        const disguised = new Proxy(sparse, {
          get: (target, key) => key === String(i) ? array[i] : Reflect.get(target, key),
        });
        assert.equal(port.assess(wrap(disguised) as RightsContract), "denied", "missing index " + i);
      }
      for (const length of [0, "1", 1.5, array.length + 1, 2n, NaN]) {
        const malformed = new Proxy(array, {
          get: (target, key) => key === "length" ? length : Reflect.get(target, key),
        });
        assert.equal(port.assess(wrap(malformed) as RightsContract), "denied", String(length));
      }
      const extra = Object.assign([...array], { [Symbol("extra")]: 1 });
      assert.equal(port.assess(wrap(extra) as RightsContract), "denied");
    }
    const hidden = Object.defineProperty({ ...stream }, "mint", { enumerable: false });
    const inherited = Object.setPrototypeOf({ ...stream }, { note: "synthetic" });
    for (const item of [hidden, inherited]) {
      assert.equal(port.assess({ ...rights, streams: [item] }), "denied");
    }
    assert.equal(port.assess(rights), "synthetic-bound");
  },

  alias() {
    const port = localFeeDestination(receipt, "localnet");
    const streams = [stream];
    let reads = 0;
    Object.defineProperty(streams, 0, {
      get() {
        if (++reads > 1) return receipt.vaultUnits;
        // The stream list now impersonates its own residual tuple.
        Object.defineProperty(streams, 1, { value: 1n, enumerable: true });
        return { ...stream, remainingRight: streams };
      },
    });
    assert.equal(port.assess({ ...rights, streams }), "denied");
    assert.equal(reads, 1);
    assert.equal(port.assess(rights), "synthetic-bound");
  },

  traps() {
    const port = localFeeDestination(receipt, "localnet");
    const fail = () => { throw new Error("unreadable synthetic evidence"); };
    const input = structuredClone(rights);
    for (const part of [input, input.streams, input.streams[0], input.streams[0].remainingRight]) {
      for (const key of ["constructor", "toJSON", Symbol.iterator, Symbol.toStringTag]) {
        Object.defineProperty(part, key, { get: fail });
      }
      Object.freeze(part);
    }
    assert.equal(port.assess(input), "synthetic-bound");
    let extraReads = 0;
    const extra = { ...stream, get note() { return ++extraReads; } };
    assert.equal(port.assess({ ...rights, streams: [extra] }), "denied");
    assert.equal(extraReads, 0);
    const broken = structuredClone(rights);
    Object.defineProperty(broken.streams[0].remainingRight, 1, { get: fail });
    assert.equal(port.assess(broken), "denied");
    assert.equal(port.assess(new Proxy(rights, { ownKeys: fail })), "denied");
    assert.equal(port.assess(rights), "synthetic-bound");
  },

  receipt() {
    for (const invalid of [{ destination: new String("creator") }, { collections: ["first", ,] },
      { collections: ["first", 2] }, { collections: ["first", "first"] }]) {
      const port = localFeeDestination({ ...receipt, ...invalid } as LocalSettlementReceipt, "localnet");
      assert.ok(port instanceof DenyByDefaultFeeDestination);
      assert.equal(port.assess(rights), "denied");
    }
    let reads = 0;
    const input = { ...receipt, get collections() { return ++reads === 1 ? receipt.collections : []; } };
    const port = localFeeDestination(input, "localnet");
    assert.equal(port.assess(rights), "synthetic-bound");
    assert.equal(port.assess(rights), "synthetic-bound");
    assert.equal(reads, 1);
  },
};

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
test("each assessment reads only declared rights fields and indices once", isolated("reads"));
test("the first stream and exact residual govern each assessment", isolated("shifting"));
test("streams and residuals require dense arrays of the exact shape", isolated("shape"));
test("one array cannot supply both streams and residual units", isolated("alias"));
test("unreadable rights deny while unrelated hooks stay untouched", isolated("traps"));
test("receipts bind one dense collection of distinct string identifiers", isolated("receipt"));
}
