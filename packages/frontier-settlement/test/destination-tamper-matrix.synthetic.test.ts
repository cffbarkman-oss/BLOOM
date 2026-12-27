import assert from "node:assert/strict";
import test from "node:test";
import { DenyByDefaultFeeDestination, type FeeDestinationPort, type RightsContract } from "@bark/frontier-migration/destination";
import { localFeeDestination, type LocalSettlementReceipt } from "../src/destination.localnet.js";

// Synthetic values only. Every identifier differs. A value bound in the wrong place therefore shows.
type Receipt = LocalSettlementReceipt;
type Stream = RightsContract["streams"][number];
type Terms = Omit<RightsContract, "streams">;
const digest = "0123456789abcdef".repeat(4);
const receipt: Receipt = {
  synthetic: true, cluster: "localnet", profile: "test", genesis: "bank-1", project: "project-1",
  settlement: "settler-1", controller: "controller-1", source: "source-1", collector: "collector-1",
  intake: "intake-1", vault: "vault-1", mint: "mint-1", tokenProgram: "token-1", decimals: 6,
  collections: ["fee-1", "fee-2"], journal: digest, destination: "creator-1", checkpoint: "slot-1",
  occurrence: "claim-1", liabilities: 11n, vaultUnits: 7n, recipientCredit: 4n, paid: 4n,
};

// The one contract that receipt stands for, written by hand and never derived from the source.
const terms: Terms = {
  synthetic: true, profile: "test", mode: "simulation", genesis: "bank-1", project: "project-1",
  predecessor: "controller-1", successor: "controller-1", providerRevision: "controller-1", programRevision: "settler-1",
  predecessorCheckpoint: "slot-1", successorCheckpoint: "slot-1", cutoverCheckpoint: "slot-1", migrationOccurrence: "claim-1",
};
const stream: Stream = {
  pool: "controller-1", earningInterval: "slot-1", mint: "mint-1", tokenProgram: "token-1", decimals: 6,
  rightAccount: "project-1", collector: "collector-1", source: "source-1", intake: "intake-1",
  feeOnlyAuthorityProof: '["fee-1","fee-2"]', occurrenceAllocation: '["fee-1","fee-2"]', backingVaultProof: "vault-1",
  beneficiaryLot: digest, instructionRevision: digest, remainingRight: [7n, 1n], authorizedDestination: "creator-1",
};
const rights: RightsContract = { ...terms, streams: [stream] };

// The previous value returns even when the body throws. Synchronous bodies only.
function withSwitch(value: string | undefined, body: () => void) {
  const previous = process.env.BARK_LOCALNET;
  const set = (next: string | undefined) => {
    if (next === undefined) delete process.env.BARK_LOCALNET;
    else process.env.BARK_LOCALNET = next;
  };
  try {
    set(value);
    body();
  } finally {
    set(previous);
  }
}

// A contract mismatch also answers denied, so refusal is asserted on the port itself.
function assertRefused(port: FeeDestinationPort, reason: string) {
  assert.ok(port instanceof DenyByDefaultFeeDestination, reason);
  assert.equal(port.assess(rights), "denied", reason);
}

test("a valid receipt is refused under every other profile or switch", () => {
  const profiles = [undefined, "disabled", "localnet", "devnet", "testnet", "mainnet", "test", "LOCALNET", "localnet ", "", "1"];
  const switches = [undefined, "", "0", "1", "1 ", "01", "2", "true", "localnet"];
  const before = process.env.BARK_LOCALNET;
  const opened: string[] = [];
  for (const value of switches) {
    withSwitch(value, () => {
      for (const profile of profiles) {
        const port = localFeeDestination(receipt, profile);
        if (port.assess(rights) === "synthetic-bound") opened.push(`${profile}/${value}`);
        else assertRefused(port, `profile ${profile}, switch ${value}`);
      }
    });
    assert.equal(process.env.BARK_LOCALNET, before);
  }
  assert.deepEqual(opened, ["localnet/1"]);
  assert.throws(() => withSwitch("1", () => { throw new Error("stopped"); }), { message: "stopped" });
  assert.equal(process.env.BARK_LOCALNET, before);
});

// What makes a receipt valid, stated apart from the source. It names what each tampered row breaks.
const identifiers = ["genesis", "project", "settlement", "controller", "source", "collector", "intake", "vault",
  "mint", "tokenProgram", "destination", "checkpoint", "occurrence"] as const;
const amounts = ["liabilities", "vaultUnits", "recipientCredit", "paid"] as const;
const invariants = {
  "synthetic flag": (r: Receipt) => r.synthetic === true,
  "localnet cluster": (r: Receipt) => r.cluster === "localnet",
  "test profile": (r: Receipt) => r.profile === "test",
  "some collection": (r: Receipt) => r.collections.length > 0,
  "named collections": (r: Receipt) => !r.collections.includes(""),
  "distinct collections": (r: Receipt) => r.collections.every((id, i) => r.collections.indexOf(id) === i),
  "journal digest": (r: Receipt) => r.journal.length === 64 && [...r.journal].every(c => "0123456789abcdef".includes(c)),
  "named identifiers": (r: Receipt) => identifiers.every(field => r[field] !== ""),
  "whole decimals": (r: Receipt) => r.decimals % 1 === 0,
  "decimals in one byte": (r: Receipt) => r.decimals >= 0 && r.decimals <= 255,
  "no negative amount": (r: Receipt) => amounts.every(field => r[field] >= 0n),
  "conserved units": (r: Receipt) => r.liabilities - r.vaultUnits - r.paid === 0n,
  "something paid": (r: Receipt) => r.paid > 0n,
  "paid in full": (r: Receipt) => r.recipientCredit - r.paid === 0n,
};
type Invariant = keyof typeof invariants;
type Change = Partial<Record<keyof Receipt, unknown>>;
const altered = (change: Change) => ({ ...receipt, ...change }) as Receipt;
const broken = (r: Receipt) => (Object.keys(invariants) as Invariant[]).filter(name => !invariants[name](r));

// A row breaks exactly the invariants it lists. With one listed, no other check can explain the refusal.
const tampers: readonly (readonly [readonly Invariant[], readonly Change[]])[] = [
  [["synthetic flag"], [{ synthetic: false }]],
  [["localnet cluster"], ["devnet", "testnet", "mainnet-beta", ""].map(cluster => ({ cluster }))],
  [["test profile"], ["localnet", "devnet", "mainnet", ""].map(profile => ({ profile }))],
  [["some collection"], [{ collections: [] }]],
  [["named collections"], [{ collections: [""] }, { collections: ["", "fee-1"] }, { collections: ["fee-1", ""] }]],
  [["distinct collections"], [["fee-1", "fee-1"], ["fee-1", "fee-2", "fee-1"], ["fee-1", "fee-2", "fee-2"]]
    .map(collections => ({ collections }))],
  [["journal digest"], [digest.toUpperCase(), digest.slice(1), digest + "0", digest.slice(1) + "g", digest.slice(1) + "F",
    " " + digest.slice(1), digest + "\n", "0x" + digest.slice(2), ""].map(journal => ({ journal }))],
  [["named identifiers"], identifiers.map(field => ({ [field]: "" }))],
  [["whole decimals"], [{ decimals: 1.5 }, { decimals: 254.5 }]],
  [["decimals in one byte"], [{ decimals: -1 }, { decimals: 256 }]],
  // The vault can be overdrawn while the sums still agree.
  [["no negative amount"], [{ vaultUnits: -1n, liabilities: 3n }, { vaultUnits: -4n, liabilities: 0n }]],
  [["conserved units"], [{ liabilities: 10n }, { liabilities: 12n }, { liabilities: 0n }, { vaultUnits: 6n }, { vaultUnits: 8n },
    { paid: 3n, recipientCredit: 3n }, { paid: 5n, recipientCredit: 5n }]],
  [["something paid"], [{ paid: 0n, recipientCredit: 0n, liabilities: 7n }]],
  [["paid in full"], [{ recipientCredit: 3n }, { recipientCredit: 5n }, { recipientCredit: 0n },
    { paid: 3n, vaultUnits: 8n }, { paid: 5n, vaultUnits: 6n }]],
  // No other field can make these negative amounts consistent, so a second invariant always breaks too.
  [["no negative amount", "conserved units"], [{ liabilities: -1n }, { liabilities: -11n }]],
  [["no negative amount", "paid in full"], [{ recipientCredit: -1n }, { recipientCredit: -4n }]],
  [["no negative amount", "something paid"], [{ paid: -4n, recipientCredit: -4n, liabilities: 3n }]],
];

test("breaking any one receipt invariant refuses the destination", () => {
  withSwitch("1", () => {
    assert.deepEqual(broken(receipt), []);
    assert.equal(localFeeDestination(receipt, "localnet").assess(rights), "synthetic-bound");
    for (const [names, changes] of tampers) {
      for (const change of changes) {
        const reason = Object.entries(change).map(([field, value]) => `${field} ${String(value)}`).join(", ");
        assert.deepEqual(broken(altered(change)), names, reason);
        assertRefused(localFeeDestination(altered(change), "localnet"), reason);
      }
    }
    assert.equal(localFeeDestination(receipt, "localnet").assess(rights), "synthetic-bound");
  });
  // The table misses no invariant and no receipt field.
  assert.deepEqual(new Set(tampers.flatMap(([names]) => names)), new Set(Object.keys(invariants)));
  assert.deepEqual(new Set(tampers.flatMap(([, changes]) => changes.flatMap(Object.keys))), new Set(Object.keys(receipt)));
});

test("decimals bind at both ends of the byte range", () => {
  withSwitch("1", () => {
    for (const decimals of [0, 1, 254, 255]) {
      const port = localFeeDestination(altered({ decimals }), "localnet");
      assert.equal(port.assess({ ...terms, streams: [{ ...stream, decimals }] }), "synthetic-bound", String(decimals));
      assert.equal(port.assess(rights), "denied", String(decimals));
    }
  });
});

// The receipt field behind each contract field. A new contract field does not compile until it is listed.
const boundBy: Record<keyof Terms | keyof Stream, keyof Receipt | "fixed"> = {
  synthetic: "fixed", profile: "fixed", mode: "fixed",
  genesis: "genesis", migrationOccurrence: "occurrence", programRevision: "settlement",
  predecessor: "controller", successor: "controller", providerRevision: "controller", pool: "controller",
  predecessorCheckpoint: "checkpoint", successorCheckpoint: "checkpoint", cutoverCheckpoint: "checkpoint", earningInterval: "checkpoint",
  project: "project", rightAccount: "project",
  feeOnlyAuthorityProof: "collections", occurrenceAllocation: "collections",
  beneficiaryLot: "journal", instructionRevision: "journal",
  mint: "mint", tokenProgram: "tokenProgram", decimals: "decimals", collector: "collector", source: "source", intake: "intake",
  backingVaultProof: "vault", remainingRight: "vaultUnits", authorizedDestination: "destination",
};

// The contract with one value written into the chosen fields, top level or stream.
function rightsWith(fields: readonly string[], value: unknown): RightsContract {
  const write = (record: object) =>
    Object.fromEntries(Object.entries(record).map(([key, held]) => [key, fields.includes(key) ? value : held]));
  return { ...write(terms), streams: [write(stream)] } as unknown as RightsContract;
}

test("a receipt value binds only when all contract fields that repeat it agree", () => {
  // The hard case is fields that agree with each other and not with the receipt itself.
  // Predecessor and successor must be equal, and both must be the receipt's controller.
  const special: Partial<Record<keyof Receipt, readonly [Change, unknown]>> = {
    collections: [{ collections: ["fee-2", "fee-1"] }, '["fee-2","fee-1"]'],
    journal: [{ journal: "f".repeat(64) }, "f".repeat(64)],
    decimals: [{ decimals: 7 }, 7],
    vaultUnits: [{ vaultUnits: 8n, liabilities: 12n }, [8n, 1n]],
  };
  const sources = [...new Set(Object.values(boundBy))].filter(name => name !== "fixed");
  assert.equal(sources.length, 17);
  let compared = 0;
  withSwitch("1", () => {
    const port = localFeeDestination(receipt, "localnet");
    for (const source of sources) {
      const fields = Object.entries(boundBy).filter(([, from]) => from === source).map(([field]) => field);
      const [change, value] = special[source] ?? [{ [source]: "other-1" }, "other-1"];
      const moved = localFeeDestination(altered(change), "localnet");
      for (let mask = 0; mask < 1 << fields.length; mask++) {
        const chosen = fields.filter((_, i) => mask & 1 << i);
        const contract = rightsWith(chosen, value);
        const reason = `${source} moved in ${chosen.join(", ") || "no field"}`;
        assert.equal(port.assess(contract), mask === 0 ? "synthetic-bound" : "denied", reason);
        assert.equal(moved.assess(contract), chosen.length === fields.length ? "synthetic-bound" : "denied", `${reason}, moved receipt`);
        compared++;
      }
    }
  });
  // Twelve values sit in one field each, three in two fields, two in four.
  assert.equal(compared, 12 * 2 + 3 * 4 + 2 * 16);
});

test("fixed terms and the single stream cannot be varied", () => {
  withSwitch("1", () => {
    const port = localFeeDestination(receipt, "localnet");
    assert.equal(port.assess(rightsWith([], undefined)), "synthetic-bound");
    const varied: [string, unknown[]][] = [
      ["synthetic", [false]], ["profile", ["localnet", "devnet", "mainnet"]], ["mode", ["live", "localnet"]],
      ["remainingRight", [[7n, 2n], [14n, 2n], [7n, 0n], [-7n, -1n], [0n, 1n]]],
    ];
    for (const [field, values] of varied) {
      for (const value of values) assert.equal(port.assess(rightsWith([field], value)), "denied", `${field} ${String(value)}`);
    }
    for (const streams of [[], [stream, stream]]) assert.equal(port.assess({ ...terms, streams }), "denied", `${streams.length} streams`);
    // A real handoff names two controllers. This fixture port refuses it in either direction.
    for (const [predecessor, successor] of [["controller-1", "pool-1"], ["curve-1", "controller-1"], ["curve-1", "pool-1"]]) {
      assert.equal(port.assess({ ...rights, predecessor, successor }), "denied", `${predecessor} to ${successor}`);
    }
  });
});
