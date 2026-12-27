import assert from "node:assert/strict";
import test from "node:test";
import { DenyByDefaultFeeDestination, type FeeDestinationPort, type RightsContract } from "@bark/frontier-migration/destination";
import { localFeeDestination, type LocalSettlementReceipt } from "../src/destination.localnet.js";

// Synthetic values only. The neighbouring invariant suites give each case a worker with a fixed environment.
// Here the switch changes inside one process. An answer remembered from an earlier call therefore shows.
const receipt: LocalSettlementReceipt = {
  synthetic: true, cluster: "localnet", profile: "test", genesis: "bank-1", project: "project-1",
  settlement: "settler-1", controller: "controller-1", source: "source-1", collector: "collector-1",
  intake: "intake-1", vault: "vault-1", mint: "mint-1", tokenProgram: "token-1", decimals: 6,
  collections: ["fee-1", "fee-2"], journal: "0123456789abcdef".repeat(4), destination: "creator-1",
  checkpoint: "slot-1", occurrence: "claim-1", liabilities: 11n, vaultUnits: 7n, recipientCredit: 4n, paid: 4n,
};

// The rights that receipt stands for, written by hand. Only the units left in the vault vary.
function rights(unitsLeft = 7n): RightsContract {
  return {
    synthetic: true, profile: "test", mode: "simulation", genesis: "bank-1", project: "project-1",
    predecessor: "controller-1", successor: "controller-1", predecessorCheckpoint: "slot-1",
    successorCheckpoint: "slot-1", cutoverCheckpoint: "slot-1", migrationOccurrence: "claim-1",
    programRevision: "settler-1", providerRevision: "controller-1",
    streams: [{
      pool: "controller-1", earningInterval: "slot-1", mint: "mint-1", tokenProgram: "token-1", decimals: 6,
      rightAccount: "project-1", collector: "collector-1", source: "source-1", intake: "intake-1",
      feeOnlyAuthorityProof: '["fee-1","fee-2"]', occurrenceAllocation: '["fee-1","fee-2"]',
      backingVaultProof: "vault-1", beneficiaryLot: "0123456789abcdef".repeat(4),
      instructionRevision: "0123456789abcdef".repeat(4), remainingRight: [unitsLeft, 1n],
      authorizedDestination: "creator-1",
    }],
  };
}

// Synchronous bodies only. The previous value returns even when the body throws.
function withSwitch(value: string | undefined, body: () => void) {
  const previous = process.env.BARK_LOCALNET;
  try {
    if (value === undefined) delete process.env.BARK_LOCALNET;
    else process.env.BARK_LOCALNET = value;
    body();
  } finally {
    if (previous === undefined) delete process.env.BARK_LOCALNET;
    else process.env.BARK_LOCALNET = previous;
  }
}

function assertOpen(port: FeeDestinationPort, reason: string, unitsLeft = 7n) {
  assert.equal(port.assess(rights(unitsLeft)), "synthetic-bound", reason);
}
// A contract mismatch also answers denied, so refusal is asserted on the port itself.
function assertRefused(port: FeeDestinationPort, reason: string) {
  assert.ok(port instanceof DenyByDefaultFeeDestination, reason);
  assert.equal(port.assess(rights()), "denied", reason);
}
const altered = (change: object) => ({ ...receipt, ...change }) as LocalSettlementReceipt;

test("the switch helper restores the previous value after a throw", () => {
  for (const outer of [undefined, "", "0", "1"]) {
    withSwitch(outer, () => {
      for (const inner of [undefined, "1", "0"]) {
        assert.throws(() => withSwitch(inner, () => {
          assert.equal(process.env.BARK_LOCALNET, inner);
          throw new Error("stopped inside");
        }), { message: "stopped inside" });
        assert.equal(process.env.BARK_LOCALNET, outer);
      }
    });
  }
});

test("only the localnet profile with switch 1 opens a destination", () => {
  const omitted = Symbol("omitted");
  const profiles = [omitted, "disabled", "localnet", "devnet", "testnet", "mainnet", "mainnet-beta", "test", "", "0", "1", "true"];
  const switches = [undefined, "", "0", "1", "2", "-1", "11", "on", "yes", "TRUE", "enabled", "localnet", "devnet", "mainnet"];
  const opened: string[] = [];
  for (const value of switches) {
    for (const name of profiles) {
      const pairing = `profile ${String(name)}, switch ${value}`;
      withSwitch(value, () => {
        const port = typeof name === "string" ? localFeeDestination(receipt, name) : localFeeDestination(receipt);
        if (port instanceof DenyByDefaultFeeDestination) {
          assertRefused(port, pairing);
        } else {
          assertOpen(port, pairing);
          opened.push(pairing);
        }
        assert.equal(process.env.BARK_LOCALNET, value, "the call changed the switch");
      });
    }
  }
  assert.deepEqual(opened, ["profile localnet, switch 1"]);
});

test("the switch is read again on every call", () => {
  // The same receipt object each time. An earlier opening or refusal must not carry over.
  for (const closed of [undefined, "", "0", "true"]) {
    for (const value of [closed, "1", closed, closed, "1", "1", closed]) {
      withSwitch(value, () => {
        const port = localFeeDestination(receipt, "localnet");
        if (value === "1") assertOpen(port, "switch open");
        else assertRefused(port, `switch ${value}`);
      });
    }
  }
});

test("current behaviour: a held port survives a switch change", () => {
  // A port only assesses and never sends. Closing the switch does not revoke a port already held.
  const ports: FeeDestinationPort[] = [];
  for (const value of ["1", undefined]) withSwitch(value, () => { ports.push(localFeeDestination(receipt, "localnet")); });
  for (const value of [undefined, "0", "1"]) {
    withSwitch(value, () => {
      assertOpen(ports[0], `made while open, switch ${value}`);
      assertRefused(ports[1], `made while closed, switch ${value}`);
    });
  }
});

test("a receipt and profile agreeing on another cluster are refused", () => {
  for (const cluster of ["devnet", "testnet", "mainnet", "mainnet-beta", "disabled", ""]) {
    for (const change of [{ cluster }, { cluster, profile: cluster }]) {
      for (const value of ["1", cluster]) {
        withSwitch(value, () => assertRefused(localFeeDestination(altered(change), cluster), `cluster ${cluster}, switch ${value}`));
      }
    }
  }
  withSwitch("1", () => assertOpen(localFeeDestination(receipt, "localnet"), "control"));
});

test("every receipt field has a well-typed wrong value that is refused", () => {
  // The key type makes this table complete. A field added to the receipt does not compile until it is listed.
  const wrong: Record<keyof LocalSettlementReceipt, readonly unknown[]> = {
    synthetic: [false],
    cluster: ["devnet", "testnet", "mainnet", ""],
    profile: ["localnet", "devnet", "mainnet", ""],
    genesis: [""], project: [""], settlement: [""], controller: [""], source: [""], collector: [""],
    intake: [""], vault: [""], mint: [""], tokenProgram: [""], destination: [""], checkpoint: [""], occurrence: [""],
    decimals: [-1, 256, 0.5],
    collections: [[], [""], ["fee-1", ""], ["fee-1", "fee-1"]],
    journal: ["", "a".repeat(63), "a".repeat(65), "A".repeat(64), "g".repeat(64)],
    liabilities: [-11n, 0n, 4n, 7n, 10n, 12n],
    vaultUnits: [-7n, 0n, 6n, 8n, 11n],
    recipientCredit: [-4n, 0n, 3n, 5n, 7n],
    paid: [-4n, 0n, 3n, 5n, 7n],
  };
  withSwitch("1", () => {
    assert.deepEqual(Object.keys(wrong).sort(), Object.keys(receipt).sort());
    for (const [field, values] of Object.entries(wrong)) {
      for (const value of values) {
        assertRefused(localFeeDestination(altered({ [field]: value }), "localnet"), `${field} as ${String(value)}`);
        assertOpen(localFeeDestination(receipt, "localnet"), `control after ${field}`);
      }
    }
  });
});

test("small amounts open only when conserved, paid and fully credited", () => {
  // Every combination is tried, including two errors that cancel out. The expected list is written by hand.
  const amounts = [-1n, 0n, 1n, 2n, 3n, 4n];
  const opened: string[] = [];
  let refused = 0;
  withSwitch("1", () => {
    for (const liabilities of amounts) for (const vaultUnits of amounts) for (const paid of amounts) for (const recipientCredit of amounts) {
      const sum = `${liabilities} = ${vaultUnits} + ${paid}, credit ${recipientCredit}`;
      const port = localFeeDestination(altered({ liabilities, vaultUnits, paid, recipientCredit }), "localnet");
      if (port instanceof DenyByDefaultFeeDestination) {
        assertRefused(port, sum);
        refused++;
      } else {
        assertOpen(port, sum, vaultUnits);
        opened.push(sum);
      }
    }
  });
  assert.deepEqual(opened, [
    "1 = 0 + 1, credit 1",
    "2 = 0 + 2, credit 2", "2 = 1 + 1, credit 1",
    "3 = 0 + 3, credit 3", "3 = 1 + 2, credit 2", "3 = 2 + 1, credit 1",
    "4 = 0 + 4, credit 4", "4 = 1 + 3, credit 3", "4 = 2 + 2, credit 2", "4 = 3 + 1, credit 1",
  ]);
  assert.equal(refused, 1286);
});

test("amounts that agree only after integer wraparound are refused", () => {
  withSwitch("1", () => {
    for (const bits of [8n, 16n, 32n, 53n, 63n, 64n, 128n, 256n]) {
      const wrap = 1n << bits;
      const { liabilities, vaultUnits, paid, recipientCredit } = receipt;
      const off: Record<string, Partial<LocalSettlementReceipt>> = {
        liabilities: { liabilities: liabilities + wrap },
        vault: { vaultUnits: vaultUnits + wrap },
        paid: { paid: paid + wrap },
        credit: { recipientCredit: recipientCredit + wrap },
        payout: { paid: paid + wrap, recipientCredit: recipientCredit + wrap },
        "paid with liabilities": { liabilities: liabilities + wrap, paid: paid + wrap },
      };
      for (const [name, change] of Object.entries(off)) {
        assertRefused(localFeeDestination(altered(change), "localnet"), `${name} off by 2^${bits}`);
      }
      // The same large unit on both sides is conserved, so it opens with the exact units left.
      const held = altered({ liabilities: liabilities + wrap, vaultUnits: vaultUnits + wrap });
      assertOpen(localFeeDestination(held, "localnet"), `2^${bits} more held`, vaultUnits + wrap);
      const settled = altered({ liabilities: liabilities + wrap, paid: paid + wrap, recipientCredit: recipientCredit + wrap });
      assertOpen(localFeeDestination(settled, "localnet"), `2^${bits} more paid`);
    }
  });
});
