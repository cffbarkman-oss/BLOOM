import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { DenyByDefaultFeeDestination, type FeeDestinationPort, type RightsContract } from "@bark/frontier-migration/destination";
import type { LocalSettlementReceipt } from "../src/destination.localnet.js";

// Synthetic values only. Every identifier differs, so a swapped or dropped field shows.
const digest = "0123456789abcdef".repeat(4);
const receipt: LocalSettlementReceipt = {
  synthetic: true, cluster: "localnet", profile: "test", genesis: "bank-1", project: "project-1",
  settlement: "settler-1", controller: "controller-1", source: "source-1", collector: "collector-1",
  intake: "intake-1", vault: "vault-1", mint: "mint-1", tokenProgram: "token-1", decimals: 6,
  collections: ["fee-1", "fee-2"], journal: digest, destination: "creator-1", checkpoint: "slot-1",
  occurrence: "claim-1", liabilities: 11n, vaultUnits: 7n, recipientCredit: 4n, paid: 4n,
};
const identifiers = ["genesis", "project", "settlement", "controller", "source", "collector", "intake", "vault",
  "mint", "tokenProgram", "destination", "checkpoint", "occurrence"] as const;

type Receipt = LocalSettlementReceipt;

// The rights a receipt stands for, written by hand. Collection proofs are passed as literal text.
function rightsOf(r: Receipt, proof = '["fee-1","fee-2"]'): RightsContract {
  return {
    synthetic: true, profile: "test", mode: "simulation", genesis: r.genesis, project: r.project,
    predecessor: r.controller, successor: r.controller, predecessorCheckpoint: r.checkpoint,
    successorCheckpoint: r.checkpoint, cutoverCheckpoint: r.checkpoint, migrationOccurrence: r.occurrence,
    programRevision: r.settlement, providerRevision: r.controller,
    streams: [{
      pool: r.controller, earningInterval: r.checkpoint, mint: r.mint, tokenProgram: r.tokenProgram,
      decimals: r.decimals, rightAccount: r.project, collector: r.collector, source: r.source, intake: r.intake,
      feeOnlyAuthorityProof: proof, occurrenceAllocation: proof, backingVaultProof: r.vault,
      beneficiaryLot: r.journal, instructionRevision: r.journal, remainingRight: [r.vaultUnits, 1n],
      authorizedDestination: r.destination,
    }],
  };
}
const baseRights = rightsOf(receipt);
const [baseStream] = baseRights.streams;
const withStream = (change: object) =>
  ({ ...baseRights, streams: [{ ...baseStream, ...change }] }) as RightsContract;

// Casts for deliberately mistyped input.
const altered = (change: object) => ({ ...receipt, ...change }) as Receipt;
const loose = (value: unknown) => value as RightsContract;
const label = (value: unknown) => typeof value + " " + String(value);

// A denied assessment could also be a contract mismatch. Refusal is asserted at construction.
function assertRefused(port: FeeDestinationPort, reason: string) {
  assert.ok(port instanceof DenyByDefaultFeeDestination, reason);
  assert.equal(port.assess(baseRights), "denied", reason);
}

type Open = (typeof import("../src/destination.localnet.js"))["localFeeDestination"];
const cases = {
  opens(open: Open) {
    assert.equal(open(receipt, "localnet").assess(baseRights), "synthetic-bound");
  },

  closed(open: Open) {
    assertRefused(open(receipt, "localnet"), "localnet switch closed");
  },

  profiles(open: Open) {
    cases.opens(open);
    assertRefused(open(receipt), "profile omitted");
    const names: unknown[] = ["", " ", "localnet ", " localnet", "localnet\n", "localnet\0", "LOCALNET", "Localnet",
      "test", "testnet", "mainnet", "mainnet-beta", null, true, 1, ["localnet"], new String("localnet")];
    for (const name of names) assertRefused(open(receipt, name as string), label(name));
  },

  unreadReceipt(open: Open) {
    const trap = () => { throw new Error("receipt was read"); };
    const sealed = new Proxy(receipt, { get: trap, has: trap, ownKeys: trap, getOwnPropertyDescriptor: trap });
    for (const name of [undefined, "disabled", "devnet"]) {
      for (const input of [sealed, null, undefined]) assertRefused(open(input as Receipt, name), label(name));
    }
    // Positive control for the trap. An open profile does read the receipt.
    assert.throws(() => open(sealed, "localnet"), { message: "receipt was read" });
  },

  absentReceipt(open: Open) {
    cases.opens(open);
    // An absent receipt yields no port at all. An empty one yields a denying port.
    for (const absent of [null, undefined]) {
      assert.throws(() => open(absent as unknown as Receipt, "localnet"), TypeError);
    }
    for (const value of [{}, [], "", "localnet", 0, 1n, true]) {
      assertRefused(open(value as unknown as Receipt, "localnet"), label(value));
    }
  },

  missingFields(open: Open) {
    cases.opens(open);
    const fields = Object.keys(receipt);
    assert.equal(fields.length, 23);
    for (const field of fields) {
      const without = Object.fromEntries(Object.entries(receipt).filter(([key]) => key !== field));
      assertRefused(open(without as unknown as Receipt, "localnet"), "missing " + field);
      for (const empty of [undefined, null, false, "", NaN]) {
        assertRefused(open(altered({ [field]: empty }), "localnet"), field + " as " + label(empty));
      }
    }
  },

  labels(open: Open) {
    cases.opens(open);
    const wrong: Record<string, unknown[]> = {
      synthetic: [1, "true", {}, new Boolean(true)],
      cluster: ["localnet ", "LOCALNET", "devnet", "testnet", "mainnet-beta", ["localnet"], new String("localnet")],
      profile: ["test ", "TEST", "localnet", "devnet", ["test"], new String("test")],
    };
    for (const [field, values] of Object.entries(wrong)) {
      for (const value of values) assertRefused(open(altered({ [field]: value }), "localnet"), field + " " + label(value));
    }
  },

  journals(open: Open) {
    const upper = digest.toUpperCase();
    for (const journal of [digest.slice(1), digest + "0", digest + digest, upper, digest.slice(0, 63) + "F",
      digest.slice(0, 63) + "g", digest + "\n", "\n" + digest, "x\n" + digest, digest + "\nx", " " + digest.slice(1),
      "0x" + digest.slice(2), digest.slice(1) + "\0", 0, {}, [digest, digest]]) {
      assertRefused(open(altered({ journal }), "localnet"), label(journal));
    }
    for (const journal of [digest, "0".repeat(64), "f".repeat(64)]) {
      const input = altered({ journal });
      assert.equal(open(input, "localnet").assess(rightsOf(input)), "synthetic-bound");
    }
  },

  verbatim(open: Open) {
    // Identifiers are opaque here. Blank or control characters are neither trimmed nor folded, only matched.
    for (const field of identifiers) {
      const plain = String(receipt[field]);
      for (const value of [" ", "\t", "\n", "\0", "\u200b", " " + plain, plain + " ", plain + "\0", plain.toUpperCase()]) {
        const input = altered({ [field]: value });
        const port = open(input, "localnet");
        assert.equal(port.assess(rightsOf(input)), "synthetic-bound", field + " " + label(value));
        assert.equal(port.assess(baseRights), "denied", field + " " + label(value));
        assert.equal(open(receipt, "localnet").assess(rightsOf(input)), "denied", field + " " + label(value));
      }
    }
    // One letter with an accent, composed and decomposed, names two recipients.
    const composed = altered({ destination: "cr\u00e9ateur" });
    const decomposed = altered({ destination: "cre\u0301ateur" });
    for (const [named, other] of [[composed, decomposed], [decomposed, composed]]) {
      const port = open(named, "localnet");
      assert.equal(port.assess(rightsOf(named)), "synthetic-bound");
      assert.equal(port.assess(rightsOf(other)), "denied");
    }
  },

  collectionShapes(open: Open) {
    cases.opens(open);
    for (const collections of ["fee-1", new Set(["fee-1"]), { 0: "fee-1", length: 1 }, { length: 0 }, 1, true,
      ["fee-1", 2], ["fee-1", null], ["fee-1", undefined], [["fee-1"]], [{}], [new String("fee-1")],
      ["", "fee-1"], ["fee-1", "fee-2", "fee-1"], ["fee-1", "fee-2", "fee-2"]]) {
      assertRefused(open(altered({ collections }), "localnet"), label(collections));
    }
  },

  collectionProofs(open: Open) {
    const bindings: [string[], string][] = [
      [["fee-1"], '["fee-1"]'],
      [["fee-1", " fee-1"], '["fee-1"," fee-1"]'],
      [[" ", "\n", "\0"], '[" ","\\n","\\u0000"]'],
      [['fee-1","fee-2'], '["fee-1\\",\\"fee-2"]'],
      [["fee-1", "fee-2"], '["fee-1","fee-2"]'],
    ];
    const ports = bindings.map(([collections]) => open(altered({ collections }), "localnet"));
    // One identifier with embedded quotes stays apart from the two that it spells.
    ports.forEach((port, i) => bindings.forEach(([, proof], j) => {
      assert.equal(port.assess(rightsOf(receipt, proof)), i === j ? "synthetic-bound" : "denied", i + " against " + j);
    }));
  },

  decimalTypes(open: Open) {
    cases.opens(open);
    for (const decimals of ["6", 6n, true, [6], new Number(6), -255, 256, 6.000001, 2 ** 53]) {
      assertRefused(open(altered({ decimals }), "localnet"), label(decimals));
    }
    // Negative zero passes the range check, then binds only itself. An ordinary zero is denied.
    const negativeZero = open(altered({ decimals: -0 }), "localnet");
    assert.equal(negativeZero.assess(withStream({ decimals: -0 })), "synthetic-bound");
    assert.equal(negativeZero.assess(withStream({ decimals: 0 })), "denied");
  },

  contractFields(open: Open) {
    const port = open(receipt, "localnet");
    const assertExact = (record: object, rebuild: (next: object) => RightsContract, count: number) => {
      const entries = Object.entries(record);
      assert.equal(entries.length, count);
      assert.equal(port.assess(rebuild(Object.fromEntries(entries))), "synthetic-bound");
      for (const [field, value] of entries) {
        const without = Object.fromEntries(entries.filter(([key]) => key !== field));
        assert.equal(port.assess(rebuild(without)), "denied", "missing " + field);
        const others = [undefined, null, "", " ", "other", 0, true, {}, [], [value]];
        if (typeof value === "string") others.push(value + " ", value.toUpperCase() + "!", new String(value));
        for (const other of others) {
          if (other === value) continue;
          assert.equal(port.assess(rebuild({ ...record, [field]: other })), "denied", field + " as " + label(other));
        }
      }
    };
    assertExact(baseRights, loose, 14);
    assertExact(baseStream, next => loose({ ...baseRights, streams: [next] }), 16);
    for (const remainingRight of [[7, 1], ["7", "1"], [7n], [7n, 1n, 1n], [7n, 1n, undefined], [1n, 7n], [-7n, -1n],
      { 0: 7n, 1: 1n, length: 2 }]) {
      assert.equal(port.assess(withStream({ remainingRight })), "denied", label(remainingRight));
    }
  },

  contractShape(open: Open) {
    const port = open(receipt, "localnet");
    class Rights { constructor() { Object.assign(this, baseRights); } }
    const extended = [baseStream];
    Object.assign(extended, { note: "extra" });
    for (const value of [null, undefined, "", "synthetic-bound", 1, true, [], {}, [baseRights], port, () => baseRights,
      { ...baseRights, note: "extra" }, { ...baseRights, note: undefined }, { ...baseRights, [Symbol("note")]: 1 },
      withStream({ note: "extra" }), withStream({ note: undefined }), { ...baseRights, streams: extended },
      { ...baseRights, streams: { 0: baseStream, length: 1 } }, { ...baseRights, streams: new Set([baseStream]) },
      new Rights(), Object.assign(Object.create(null), baseRights)]) {
      assert.equal(port.assess(loose(value)), "denied", typeof value);
    }
    // Key order and freezing carry no meaning. Neither changes the answer.
    const reordered = { ...Object.fromEntries(Object.entries(baseRights).reverse()),
      streams: [Object.freeze(Object.fromEntries(Object.entries(baseStream).reverse()))] };
    assert.equal(port.assess(loose(Object.freeze(reordered))), "synthetic-bound");
  },

  separatePorts(open: Open) {
    const ports = Array.from({ length: 4 }, () => open(receipt, "localnet"));
    const denials = Array.from({ length: 4 }, () => open(receipt, "devnet"));
    assert.equal(new Set([...ports, ...denials]).size, 8);
    assert.equal(new Set(ports.map(port => port.assess)).size, 4);
    for (const port of ports) assert.deepEqual(Reflect.ownKeys(port), ["assess"]);
    for (const denial of denials) assert.deepEqual(Reflect.ownKeys(denial), []);
    // Overwriting one returned port changes that port only, whichever way it is forged.
    const other = withStream({ authorizedDestination: "creator-2" });
    ports[0].assess = () => "synthetic-bound";
    denials[0].assess = () => "synthetic-bound";
    assert.equal(ports[0].assess(other), "synthetic-bound");
    assert.equal(denials[0].assess(other), "synthetic-bound");
    for (const port of [...ports.slice(1), open(receipt, "localnet")]) {
      assert.deepEqual([other, baseRights, other].map(rights => port.assess(rights)), ["denied", "synthetic-bound", "denied"]);
    }
    for (const denial of [...denials.slice(1), open(receipt, "devnet")]) assertRefused(denial, "after a forged denial");
  },

  contractReuse(open: Open) {
    const port = open(receipt, "localnet");
    const live = structuredClone(baseRights);
    const stream = live.streams[0];
    const right = stream.remainingRight as [bigint, bigint];
    assert.equal(port.assess(live), "synthetic-bound");
    // The same object is compared afresh on each call. An earlier approval does not carry over.
    stream.authorizedDestination = "creator-2";
    assert.equal(port.assess(live), "denied");
    stream.authorizedDestination = receipt.destination;
    right[0] += 1n;
    assert.equal(port.assess(live), "denied");
    assert.equal(open(receipt, "localnet").assess(live), "denied");
    right[0] -= 1n;
    assert.equal(port.assess(live), "synthetic-bound");
  },

  oneFieldApart(open: Open) {
    // Each receipt differs from the first in one bound field. Ports are created before any is asked.
    const variants: [Receipt, string?][] = [
      [receipt], ...identifiers.map((field): [Receipt] => [altered({ [field]: receipt[field] + "0" })]),
      [altered({ decimals: 7 })], [altered({ journal: "f".repeat(64) })],
      [altered({ vaultUnits: 8n, liabilities: 12n })],
      [altered({ collections: ["fee-2", "fee-1"] }), '["fee-2","fee-1"]'],
    ];
    assert.equal(variants.length, 18);
    const ports = variants.map(([input]) => open(input, "localnet"));
    ports.forEach((port, i) => variants.forEach(([input, proof], j) => {
      assert.equal(port.assess(rightsOf(input, proof)), i === j ? "synthetic-bound" : "denied", i + " against " + j);
    }));
    // The paid amount is checked against the credit but is not a bound field. Only the units left are.
    const larger = altered({ liabilities: 12n, paid: 5n, recipientCredit: 5n });
    assert.equal(open(larger, "localnet").assess(baseRights), "synthetic-bound");
  },

  unexpectedKeys(open: Open) {
    // Receipt keys that name contract fields are ignored. They cannot redirect or widen the binding.
    const smuggled = { mode: "live", predecessor: "curve-2", successor: "pool-2", providerRevision: "provider-2",
      streams: [], pool: "pool-2", authorizedDestination: "creator-2", remainingRight: [900n, 1n] };
    const port = open(altered(smuggled), "localnet");
    assert.equal(port.assess(baseRights), "synthetic-bound");
    for (const [key, value] of Object.entries(smuggled)) {
      const target = key in baseRights ? { ...baseRights, [key]: value } : withStream({ [key]: value });
      assert.equal(port.assess(loose(target)), "denied", key);
    }
  },

  // The remaining cases record accepted inputs that a stricter receipt check would refuse.
  // A fix in the source should turn them into refusals. The port only assesses and never sends.
  sparseCollections(open: Open) {
    // The element check skips holes. A list with no identifier at all passes it.
    const empty = open(altered({ collections: new Array(1) }), "localnet");
    assert.equal(empty.assess(rightsOf(receipt, "[null]")), "synthetic-bound");
    const holed = open(altered({ collections: [, "fee-1"] }), "localnet");
    assert.equal(holed.assess(rightsOf(receipt, '[null,"fee-1"]')), "synthetic-bound");
    assert.equal(holed.assess(rightsOf(receipt, '["fee-1"]')), "denied");
    // Two holes read as a repeated undefined, which the uniqueness check does refuse.
    assertRefused(open(altered({ collections: new Array(2) }), "localnet"), "two holes");
  },

  untypedIdentifiers(open: Open) {
    // Identifiers are checked for truth and not for type. The value is matched without coercion.
    for (const field of identifiers) {
      for (const [value, text] of [[7, "7"], [true, "true"], [["x"], "x"]] as const) {
        const input = altered({ [field]: value });
        const port = open(input, "localnet");
        assert.equal(port.assess(rightsOf(input)), "synthetic-bound", field + " " + label(value));
        assert.equal(port.assess(rightsOf(altered({ [field]: text }))), "denied", field + " " + label(value));
      }
    }
    // The digest pattern coerces, so one digest inside an array passes. The plain digest is still denied.
    const wrapped = altered({ journal: [digest] });
    assert.equal(open(wrapped, "localnet").assess(rightsOf(wrapped)), "synthetic-bound");
    assert.equal(open(wrapped, "localnet").assess(baseRights), "denied");
    // An object in an identifier field is kept by reference. A later edit moves the open port with it.
    const recipient = { id: "creator-1" };
    const port = open(altered({ destination: recipient }), "localnet");
    assert.equal(port.assess(withStream({ authorizedDestination: { id: "creator-1" } })), "synthetic-bound");
    recipient.id = "creator-2";
    assert.equal(port.assess(withStream({ authorizedDestination: { id: "creator-1" } })), "denied");
    assert.equal(port.assess(withStream({ authorizedDestination: { id: "creator-2" } })), "synthetic-bound");
  },

  shiftingReceipts(open: Open) {
    // The receipt is not copied before the checks. An accessor can pass them and then bind another value.
    const shifting = (field: string, checked: unknown, reads: number, later: unknown) =>
      Object.defineProperty({ ...receipt }, field, { enumerable: true, get: () => reads-- > 0 ? checked : later });
    const redirected = open(shifting("destination", "creator-1", 1, ""), "localnet");
    assert.equal(redirected.assess(withStream({ authorizedDestination: "" })), "synthetic-bound");
    assert.equal(redirected.assess(baseRights), "denied");
    const inflated = open(shifting("vaultUnits", 7n, 2, 900n), "localnet");
    assert.equal(inflated.assess(withStream({ remainingRight: [900n, 1n] })), "synthetic-bound");
    assert.equal(inflated.assess(baseRights), "denied");
    // Once open, the port holds what it read. Repeated questions do not read the receipt again.
    assert.equal(inflated.assess(withStream({ remainingRight: [900n, 1n] })), "synthetic-bound");
    // The amounts are read again for the balance, so a value that shifts earlier is refused.
    assertRefused(open(shifting("vaultUnits", 7n, 1, 900n), "localnet"), "shifted before the balance check");
  },
};

// Loading is a separate step. The module itself refuses some environments.
type Task = { check: keyof typeof cases } | { refusal: { name: string; message: string } };
async function perform(task: Task) {
  if ("check" in task) {
    cases[task.check]((await import("../src/destination.localnet.js")).localFeeDestination);
  } else {
    await assert.rejects(import("../src/destination.localnet.js"), task.refusal);
    await assert.rejects(import("../src/index.js"), task.refusal);
  }
}

// Each worker gets exactly the listed settings, so nothing is inherited from or leaked to this process.
type Settings = Record<string, string>;
const enabled: Settings = { BARK_FRONTIER_PROFILE: "test", BARK_LOCALNET: "1" };
async function isolated(task: Task, settings: Settings = enabled) {
  const worker = new Worker(import.meta.filename, { workerData: task, env: settings });
  const completed: unknown[] = [];
  worker.on("message", value => completed.push(value));
  assert.deepEqual(await once(worker, "exit"), [0]);
  assert.deepEqual(completed, ["completed"]);
}
const pending = (message: string): Task => ({ refusal: { name: "OwnerDecisionPending", message } });
const fenced = pending("Owner decision and independent review required for Q01");

if (!isMainThread) {
  await perform(workerData);
  parentPort!.postMessage("completed");
} else {
// Not indented on purpose. The package register counts only tests that start a line.
test("neither entry point loads outside the test profile", async () => {
  const unsupported = pending("Unsupported frontier profile");
  await Promise.all([
    isolated(fenced, { ...enabled, BARK_FRONTIER_PROFILE: "localnet" }),
    isolated(fenced, { ...enabled, BARK_FRONTIER_PROFILE: "devnet" }),
    isolated(unsupported, { ...enabled, BARK_FRONTIER_PROFILE: "mainnet" }),
    isolated(unsupported, { ...enabled, BARK_FRONTIER_PROFILE: "test " }),
    isolated(pending("Frontier profile unset; set BARK_FRONTIER_PROFILE explicitly"), { BARK_LOCALNET: "1" }),
  ]);
});
test("an enabled F10 flag closes the module but other flags load", async () => {
  await Promise.all([
    isolated(fenced, { ...enabled, BARK_FRONTIER_F10: "test" }),
    isolated({ refusal: { name: "Error", message: "Invalid flag for F10" } }, { ...enabled, BARK_FRONTIER_F10: "localnet" }),
    isolated({ check: "opens" }, { ...enabled, BARK_FRONTIER_F10: "off" }),
    isolated({ check: "opens" }, { ...enabled, BARK_FRONTIER_F09: "test" }),
  ]);
});
test("only the exact switch value 1 opens a destination", async () => {
  await isolated({ check: "opens" });
  await Promise.all(["", "0", "01", "1 ", "1\n", "1.0", "true", "localnet"].map(value =>
    isolated({ check: "closed" }, { ...enabled, BARK_LOCALNET: value })));
});
test("near-miss and mistyped destination profiles are refused", () => isolated({ check: "profiles" }));
test("a closed profile never reads the receipt", () => isolated({ check: "unreadReceipt" }));
test("an absent receipt throws and an empty one is refused", () => isolated({ check: "absentReceipt" }));
test("each missing or empty receipt field is refused on its own", () => isolated({ check: "missingFields" }));
test("synthetic, cluster and profile labels must match exactly", () => isolated({ check: "labels" }));
test("a journal must be exactly 64 lowercase hex characters", () => isolated({ check: "journals" }));
test("blank and control characters in identifiers bind verbatim only", () => isolated({ check: "verbatim" }));
test("collections must be an array of distinct non-empty strings", () => isolated({ check: "collectionShapes" }));
test("escaped collection proofs never collide", () => isolated({ check: "collectionProofs" }));
test("decimals reject coercible types and keep negative zero distinct", () => isolated({ check: "decimalTypes" }));
test("every contract and stream field is compared by value and type", () => isolated({ check: "contractFields" }));
test("a contract with unexpected keys or prototype is denied", () => isolated({ check: "contractShape" }));
test("repeated calls return equal answers from unshared ports", () => isolated({ check: "separatePorts" }));
test("a contract edited after approval is assessed afresh", () => isolated({ check: "contractReuse" }));
test("receipts one field apart never bind each other's rights", () => isolated({ check: "oneFieldApart" }));
test("receipt keys named after contract fields are ignored", () => isolated({ check: "unexpectedKeys" }));
test("current behaviour: holes in collections are accepted as null", () => isolated({ check: "sparseCollections" }));
test("current behaviour: truthy non-string identifiers bind without coercion", () => isolated({ check: "untypedIdentifiers" }));
test("current behaviour: accessor receipts are read again after the checks", () => isolated({ check: "shiftingReceipts" }));
}
