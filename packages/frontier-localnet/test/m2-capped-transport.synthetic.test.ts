import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import {
  runM2CappedTransport, type M2Approval, type M2Plan, type M2Step, type M2Transaction,
  type M2TransportPorts, type M2TransportRecording,
} from "@bark/frontier-localnet/m2-capped-transport";

const devnet = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const mainnet = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const testnet = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const sequence: M2Step[] = ["create", "curve-trade", "graduate", "post-graduation-trade", "claim"];
const payer = decodeBase58("4zvwRjXUKGfvwnParsHAS3HuSVzV5cA4McphgmoCtajS");
const blockhash = createHash("sha256").update("bark/f9/non-landable-synthetic-blockhash/v1").digest();
const plan: M2Plan = {
  runId: "devnet-e2e-20261230T1030Z", target: "devnet", planSha256: "a".repeat(64),
  runTotalLamports: 500_000_000n, floorLamports: 2_000_000_000n, barkFeeBps: 0,
};

// Synthetic legacy and v0 packets. No real blockhash, keys or cryptographic signing.
function transaction(step: M2Step): M2Transaction {
  const count = step === "create" ? 2 : 1;
  const tag = sequence.indexOf(step) + 1;
  const v0 = tag % 2 === 0;
  const mint = count === 2 ? new Uint8Array(32).fill(17) : [];
  const program = new Uint8Array(32).fill(18);
  const bytes = Uint8Array.of(count, ...new Uint8Array(64 * count), ...(v0 ? [128] : []),
    count, 0, 1, count + 1, ...payer, ...mint, ...program, ...blockhash,
    1, count, 1, 0, 1, tag, ...(v0 ? [0] : []));
  return { step, unsignedTransaction: bytes, amountLamports: step === "create" ? 97_995_000n : 98_000_000n,
    networkFeeLamports: 5_000n * BigInt(count),
    priorityFeeLamports: 995_000n, rentLamports: 1_000_000n, budgetLamports: 100_000_000n, barkFeeBps: 0 };
}

function fixture(overrides: Partial<M2TransportPorts> = {}) {
  const prepared: M2Step[] = [];
  const approvals: M2Approval[] = [];
  const signed: Uint8Array[] = [];
  const sent: Uint8Array[] = [];
  const saved: M2TransportRecording[] = [];
  let reads = 0;
  let slot = 1n;
  const ports: M2TransportPorts = {
    async record(snapshot, first) {
      if (first !== (saved.length === 0)) return false;
      saved.push(snapshot);
      return true;
    },
    async prepare(step) {
      prepared.push(step);
      return transaction(step);
    },
    async approve(request) { approvals.push(request); return true; },
    async readBalance() { return { slot, lamports: 5_000_000_000n }; },
    async readClaim() { return { source: "bark", slot, lamports: 0n }; },
    async getGenesisHash() { reads++; return devnet; },
    async sign(bytes) {
      signed.push(bytes.slice());
      bytes.fill(signed.length, 1, 65);
      if (bytes[0] === 2) bytes.fill(33, 65, 129);
      return bytes;
    },
    async sendAndConfirm(bytes, { maxRetries, skipPreflight }) {
      if (maxRetries !== 0 || skipPreflight !== false) throw Error();
      const last = saved.at(-1)!;
      const step = last.steps[sent.length];
      const signature = encodeBase58(bytes.subarray(1, 65));
      if (step.status !== "reserved" || step.signature !== signature ||
          last.reservedLamports !== approvals.at(-1)!.reservedLamports + step.maximumDebitLamports!) throw Error();
      sent.push(bytes.slice());
      bytes.fill(0);
      slot += 10n;
      return { signature, confirmationStatus: "finalized", execution: "succeeded", slot };
    },
    ...overrides,
  };
  return { ports, prepared, approvals, signed, sent, saved, reads: () => reads,
    run: (changes: Partial<M2Plan> = {}) => runM2CappedTransport({ mode: "send", plan: { ...plan, ...changes }, ports }) };
}

test("package entry defaults to dry run and preserves the frontier fences", async () => {
  const f = fixture();
  for (const result of [await runM2CappedTransport(), await runM2CappedTransport({ plan, ports: f.ports })]) {
    assert.equal(result.status, "dry-run");
    assert.ok(result.steps.every(step => step.status === "not-run"));
    assert.equal(result.saved, false);
  }
  assert.equal(f.saved.length + f.reads() + f.signed.length, 0);
  for (const profile of ["localnet", "devnet"]) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import assert from "node:assert/strict";
      import { runM2CappedTransport } from "@bark/frontier-localnet/m2-capped-transport";
      await assert.rejects(import("@bark/frontier-localnet"), { name: "OwnerDecisionPending" });
      assert.equal((await runM2CappedTransport({ mode: "send" })).reason, "approval");
    `], { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
  }
});

test("five finalized transactions reserve the entire plan before each dispatch", async () => {
  const f = fixture({ readClaim: async () => ({ source: "venue", slot: 41n, lamports: 7n }) });
  const result = await f.run({ venueClaimLamports: 7n });
  assert.equal(result.status, "transport-confirmed");
  assert.ok(result.synthetic && result.saved && Object.isFrozen(result));
  assert.equal(result.reservedLamports, 500_000_000n);
  assert.deepEqual(f.prepared, sequence);
  assert.equal(f.reads(), 15);
  assert.equal(f.sent.length, 5);
  assert.deepEqual(f.approvals.map(a => a.reservedLamports), [0n, 100_000_000n, 200_000_000n, 300_000_000n, 400_000_000n]);
  assert.equal(f.approvals[4].claim?.lamports, 7n);
  assert.equal(f.saved.length, 11);
  for (const [i, step] of result.steps.entries()) {
    assert.deepEqual(f.signed[i], transaction(sequence[i]).unsignedTransaction);
    assert.deepEqual(f.sent[i].slice(1 + 64 * f.sent[i][0]), f.signed[i].slice(1 + 64 * f.signed[i][0]));
    assert.equal(step.status, "confirmed");
    assert.equal(step.maximumDebitLamports, 100_000_000n);
    assert.ok(step.signature === encodeBase58(new Uint8Array(64).fill(i + 1)));
    assert.equal(f.saved[i * 2 + 1].steps[i].status, "reserved");
    assert.equal(f.saved[i * 2 + 2].steps[i].status, "confirmed");
    assert.ok(Object.isFrozen(step) && Object.isFrozen(f.saved[i * 2].steps));
    assert.equal(step.priorityFeeWarning, false);
    assert.deepEqual(Object.keys(step).sort(),
      ["claim", "maximumDebitLamports", "priorityFeeWarning", "signature", "status", "step"]);
  }
});

test("zero and unlisted venue claims remain read-only", async () => {
  for (const amount of [0n, 1n]) {
    const f = fixture({ readClaim: async () => ({ source: amount ? "venue" : "bark", slot: 41n, lamports: amount }) });
    const result = await f.run();
    assert.equal(result.status, "transport-confirmed");
    assert.equal(result.steps[4].status, amount ? "accrued" : "nothing-to-claim");
    assert.equal(result.steps[4].claim?.lamports, amount);
    assert.equal(result.steps[4].signature, null);
    assert.equal(result.reservedLamports, 400_000_000n);
    assert.equal(f.sent.length, 4);
  }
});

test("unreadable, stale, unexpected or mismatched claims never pass", async () => {
  for (const [value, reason] of [
    [null, "claim-unavailable"], [{ source: "venue", slot: 0n, lamports: 0n }, "claim-unavailable"],
    [{ source: "venue", slot: 41n, lamports: -1n }, "claim-unavailable"],
    [{ source: "bark", slot: 41n, lamports: 1n }, "claim-mismatch"],
    [{ source: "venue", slot: 41n, lamports: 1n }, "claim-mismatch"],
  ] as const) {
    const f = fixture({ readClaim: async () => value! });
    const result = await f.run({ venueClaimLamports: 2n });
    assert.equal(result.reason, reason);
    assert.equal(result.status, "stopped");
    assert.equal(f.signed.length, 4);
    assert.equal(f.sent.length, 4);
  }
});

test("one lamport of rent or fees can exhaust the cumulative budget", async () => {
  for (const extra of [{ networkFeeLamports: 5_001n }, { rentLamports: 1_000_001n }, { priorityFeeLamports: 995_001n }]) {
    const f = fixture({ prepare: async step => step === "post-graduation-trade"
      ? { ...transaction(step), budgetLamports: 100_000_001n, ...extra } : transaction(step) });
    const result = await f.run({ runTotalLamports: 400_000_000n });
    assert.equal(result.reason, "budget");
    assert.equal(result.reservedLamports, 300_000_000n);
    assert.equal(f.signed.length, 3);
    assert.equal(f.sent.length, 3);
    assert.deepEqual(result.steps.slice(3).map(s => s.status), ["refused", "not-run"]);
  }
});

test("each signature requires its full network fee before approval", async () => {
  for (const [step, networkFeeLamports, completed] of [["create", 9_999n, 0], ["curve-trade", 4_999n, 1]] as const) {
    const f = fixture({ prepare: async current => current === step
      ? { ...transaction(current), networkFeeLamports } : transaction(current) });
    const result = await f.run();
    assert.equal(result.reason, "budget");
    assert.equal(result.steps[completed].status, "refused");
    assert.equal(result.reservedLamports, BigInt(completed) * 100_000_000n);
    assert.equal(f.approvals.length, completed);
    assert.equal(f.signed.length, completed);
    assert.equal(f.sent.length, completed);
  }
});

test("the transaction cap applies independently of larger budgets", async () => {
  const f = fixture({ prepare: async step => step === "create"
    ? { ...transaction(step), amountLamports: 497_995_001n, budgetLamports: 600_000_000n } : transaction(step) });
  const result = await f.run({ runTotalLamports: 1_500_000_000n });
  assert.equal(result.reason, "budget");
  assert.equal(result.reservedLamports, 0n);
  assert.equal(f.approvals.length + f.signed.length + f.sent.length, 0);
});

test("wallet cap, floor, transaction and priority limits are inclusive", async () => {
  for (const balance of [10_000_000_000n, 2_800_000_000n]) {
    const f = fixture({
      prepare: async step => step === "create" ? { ...transaction(step), amountLamports: 488_990_000n,
        priorityFeeLamports: 10_000_000n, budgetLamports: 500_000_000n } : transaction(step),
    });
    const { readBalance } = f.ports;
    f.ports.readBalance = async signal => ({ ...await readBalance(signal), lamports: balance });
    const result = await f.run({ runTotalLamports: 800_000_000n });
    assert.equal(result.status, "transport-confirmed");
    assert.equal(result.reservedLamports, 800_000_000n);
    assert.equal(result.steps[0].priorityFeeWarning, true);
  }
  for (const [lamports, reason] of [[10_000_000_001n, "wallet-cap"], [2_499_999_999n, "floor"],
    [5_000_000_000, "balance-unavailable"], [-1n, "balance-unavailable"]] as const) {
    const f = fixture({ readBalance: async () => ({ slot: 1n, lamports: lamports as bigint }) });
    assert.equal((await f.run()).reason, reason);
    assert.equal(f.signed.length + f.sent.length, 0);
  }
});

test("the full run ceiling admits exactly 1.5 SOL", async () => {
  const f = fixture({
    prepare: async step => ({ ...transaction(step), amountLamports: step === "create" ? 372_990_000n : 372_995_000n,
      priorityFeeLamports: 1_000_000n, budgetLamports: 375_000_000n }),
  });
  const result = await f.run({ runTotalLamports: 1_500_000_000n });
  assert.equal(result.status, "transport-confirmed");
  assert.equal(result.reservedLamports, 1_500_000_000n);
  assert.equal(result.steps[0].priorityFeeWarning, false);
});

test("invalid plans, targets and fees fail before signing", async () => {
  for (const change of [{ runTotalLamports: 1_500_000_001n }, { runTotalLamports: 0n }, { floorLamports: 1_999_999_999n },
    { barkFeeBps: 1 }, { target: "mainnet" }, { planSha256: "" }, { runId: "../run" }, { unknown: true }]) {
    const f = fixture();
    assert.equal((await f.run(change as Partial<M2Plan>)).status, "stopped");
    assert.equal(f.signed.length + f.sent.length + f.saved.length, 0);
  }
  for (const change of [{ amountLamports: 10_000_000_001n },
    { budgetLamports: 99_999_999n }, { amountLamports: -1n }, { rentLamports: undefined }, { networkFeeLamports: 5000 },
    { priorityFeeLamports: 10_000_001n }, { barkFeeBps: 1 }, { step: "claim" }, { tipLamports: 1n }]) {
    const f = fixture({ prepare: async step => ({ ...transaction(step), budgetLamports: 500_000_000n, ...change } as M2Transaction) });
    const result = await f.run();
    assert.equal(result.status, "stopped");
    assert.equal(f.signed.length + f.sent.length + f.approvals.length, 0);
  }
});

test("genesis gates each step, signing and submission", async () => {
  for (const [genesis, reason] of [[mainnet, "cluster"], [testnet, "cluster"], ["1".repeat(32), "cluster"],
    ["", "genesis-unavailable"], [null, "genesis-unavailable"], [undefined, "genesis-unavailable"]] as const) {
    for (const [failAt, prepared, signed, sent] of [[1, 0, 0, 0], [2, 1, 0, 0], [3, 1, 1, 0],
      [4, 1, 1, 1], [13, 4, 4, 4]]) {
      let reads = 0;
      let balances = 0;
      let claims = 0;
      const f = fixture({ getGenesisHash: async () => {
        if (++reads < failAt) return devnet;
        if (genesis === undefined) throw Error("synthetic read error");
        return genesis!;
      } });
      const { readBalance, readClaim } = f.ports;
      f.ports.readBalance = signal => { balances++; return readBalance(signal); };
      f.ports.readClaim = signal => { claims++; return readClaim(signal); };
      const result = await f.run();
      assert.equal(result.reason, reason);
      assert.equal(result.steps[sent].status, "refused");
      assert.equal(result.reservedLamports, BigInt(sent) * 100_000_000n);
      assert.equal(f.prepared.length, prepared);
      assert.equal(f.approvals.length, prepared);
      assert.equal(balances, prepared);
      assert.equal(claims, 0);
      assert.equal(f.signed.length, signed);
      assert.equal(f.sent.length, sent);
    }
  }
});

test("balances must cover the last finalized execution", async () => {
  for (const slot of [1n, 10n]) {
    let reads = 0;
    const f = fixture({ readBalance: async () => ({ slot: reads++ ? slot : 1n, lamports: 5_000_000_000n }) });
    const result = await f.run();
    assert.equal(result.reason, "balance-unavailable");
    assert.equal(result.reservedLamports, 100_000_000n);
    assert.equal(f.signed.length, 1);
    assert.equal(f.sent.length, 1);
  }
});

test("a stale zero claim cannot complete the run", async () => {
  const f = fixture({ readClaim: async () => ({ source: "bark", slot: 40n, lamports: 0n }) });
  const result = await f.run();
  assert.equal(result.reason, "claim-unavailable");
  assert.equal(result.steps[4].status, "refused");
  assert.equal(result.steps[4].claim, null);
  assert.equal(result.reservedLamports, 400_000_000n);
  assert.equal(f.sent.length, 4);
});

test("balance reads repeat and stale evidence cannot advance the sequence", async () => {
  for (const [next, reason] of [[{ slot: 11n, lamports: 2_099_999_999n }, "floor"],
    [{ slot: 9n, lamports: 5_000_000_000n }, "balance-unavailable"]] as const) {
    let calls = 0;
    const f = fixture({ readBalance: async () => calls++ ? next : { slot: 10n, lamports: 5_000_000_000n } });
    const result = await f.run();
    assert.equal(result.reason, reason);
    assert.equal(f.signed.length, 1);
    assert.equal(result.reservedLamports, 100_000_000n);
  }
});

test("missing or stale execution slots retain the reservation", async () => {
  let reads = 0;
  for (const fields of [{}, { slot: 0n }, { slot: 1n }, { slot: 11 }, { slot: 1n << 64n },
    { get slot() { reads++; return 11n; } }]) {
    const f = fixture({ sendAndConfirm: async bytes => Object.defineProperties({
      signature: encodeBase58(bytes.subarray(1, 65)), confirmationStatus: "finalized", execution: "succeeded",
    }, Object.getOwnPropertyDescriptors(fields)) as never });
    const result = await f.run();
    assert.equal(result.reason, "outcome-unknown");
    assert.equal(result.steps[0].status, "outcome-unknown");
    assert.equal(result.reservedLamports, 100_000_000n);
    assert.deepEqual(f.prepared, ["create"]);
  }
  assert.equal(reads, 0);
});

test("ambiguous or failed graduation stops with the debit reserved", async () => {
  for (const kind of ["failed", "confirmed-only", "wrong-id", "missing", "unknown", "timeout", "throw"]) {
    let dispatches = 0;
    const f = fixture();
    const send = f.ports.sendAndConfirm;
    f.ports.sendAndConfirm = async (bytes, options) => {
      dispatches++;
      if (dispatches !== 3) return send(bytes, options);
      const signature = encodeBase58(bytes.subarray(1, 65));
      switch (kind) {
        case "failed": return { signature, execution: "failed", confirmationStatus: "finalized", slot: 31n };
        case "confirmed-only": return { signature, execution: "succeeded", confirmationStatus: "confirmed", slot: 31n };
        case "wrong-id": return { signature: "different", execution: "succeeded", confirmationStatus: "finalized", slot: 31n };
        case "missing": return undefined as never;
        case "throw": throw Error("synthetic transport detail");
        default: return kind as "timeout" | "unknown";
      }
    };
    const result = await f.run();
    const expected = kind === "failed" ? "failed" : "outcome-unknown";
    assert.equal(result.reason, expected);
    assert.equal(result.status, "stopped");
    assert.equal(result.reservedLamports, 300_000_000n);
    assert.deepEqual(result.steps.map(row => row.status), ["confirmed", "confirmed", expected, "not-run", "not-run"]);
    assert.ok(result.saved && result.steps[2].signature === encodeBase58(new Uint8Array(64).fill(3)));
    assert.equal(f.saved.at(-1)?.reason, expected);
    assert.equal(f.signed.length, 3);
    assert.equal(dispatches, 3);
    const restart = await f.run();
    assert.equal(restart.reason, "recorder-unavailable");
    assert.equal(f.saved.at(-1)?.reason, expected);
    assert.equal(dispatches, 3);
  }
});

test("recording must succeed before dispatch and before moving on", async () => {
  for (const failAt of [1, 2, 3, 10]) {
    const f = fixture();
    const record = f.ports.record;
    let count = 0;
    f.ports.record = async (...args) => {
      if (++count === failAt) throw Error("synthetic recording error");
      return record(...args);
    };
    const result = await f.run();
    assert.equal(result.reason, "recorder-unavailable");
    assert.equal(result.saved, false);
    assert.equal(count, failAt);
    assert.equal(f.sent.length, failAt === 10 ? 4 : failAt === 3 ? 1 : 0);
    if (failAt === 2) {
      assert.equal(result.reservedLamports, 0n);
      assert.equal(result.steps[0].status, "refused");
    }
    if (failAt === 3) {
      assert.equal(f.saved.at(-1)!.steps[0].status, "reserved");
      assert.equal(result.steps[0].status, "confirmed");
      assert.equal(result.reservedLamports, 100_000_000n);
    }
  }
});

test("late genesis, signature and dispatch results cannot restart execution", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const stage of ["genesis", "sign", "send"]) {
    let enter!: (signal: AbortSignal) => void;
    const started = new Promise<AbortSignal>(resolve => { enter = resolve; });
    let finish!: () => void;
    const release = new Promise<void>(resolve => { finish = resolve; });
    const f = fixture();
    const { sign, sendAndConfirm } = f.ports;
    if (stage === "genesis") f.ports.getGenesisHash = async signal => {
      enter(signal);
      await release;
      return devnet;
    };
    if (stage === "sign") f.ports.sign = async (bytes, signal) => {
      enter(signal);
      await release;
      return sign(bytes, signal);
    };
    if (stage === "send") f.ports.sendAndConfirm = async (bytes, options) => {
      const result = await sendAndConfirm(bytes, options);
      enter(options.signal);
      await release;
      return result;
    };
    const running = f.run();
    const signal = await started;
    t.mock.timers.tick(30_000);
    const result = await running;
    assert.equal(result.reason, stage === "send" ? "outcome-unknown" : stage === "sign" ? "signer" : "genesis-unavailable");
    assert.equal(result.reservedLamports, stage === "send" ? 100_000_000n : 0n);
    assert.ok(signal.aborted);
    finish();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(f.prepared, stage === "genesis" ? [] : ["create"]);
    assert.equal(f.sent.length, stage === "send" ? 1 : 0);
    assert.equal(f.saved.at(-1)?.status, "stopped");
  }
});

test("a concurrent start cannot spend the same run twice", async () => {
  const f = fixture();
  const results = await Promise.all([f.run(), f.run()]);
  assert.deepEqual(results.map(r => r.status).sort(), ["stopped", "transport-confirmed"]);
  assert.equal(results.find(r => !r.saved)?.reason, "recorder-unavailable");
  assert.deepEqual(f.prepared, sequence.slice(0, 4));
  assert.equal(f.sent.length, 4);
});

test("plan approval and packet binding are both mandatory", async () => {
  for (const approve of [async () => false, async () => "yes" as never, async () => { throw Error(); },
    async (request: M2Approval) => { request.unsignedTransaction.fill(0); return true; }]) {
    const f = fixture({ approve });
    assert.equal((await f.run()).reason, "approval");
    assert.equal(f.signed.length + f.sent.length, 0);
  }
  for (const sign of [async () => { throw Error(); }, async (bytes: Uint8Array) => bytes.fill(4, 1, 65),
    async (bytes: Uint8Array) => { bytes.fill(4, 1, 129); bytes[bytes.length - 1]++; return bytes; }]) {
    const f = fixture({ sign });
    assert.equal((await f.run()).reason, "signer");
    assert.equal(f.sent.length, 0);
  }
  const f = fixture();
  const sign = f.ports.sign;
  f.ports.sign = async (...args) => (await sign(...args)).fill(1, 1, 65);
  assert.equal((await f.run()).reason, "duplicate");
  assert.equal(f.sent.length, 1);
});

test("packet checks reject signer changes and shared or oversized views", async () => {
  const original = transaction("create").unsignedTransaction;
  const shared = new Uint8Array(new SharedArrayBuffer(original.length));
  shared.set(original);
  Object.defineProperty(shared, "buffer", { value: original.buffer });
  const oversized = new Uint8Array(1233);
  oversized.set(original);
  Object.defineProperty(oversized, "byteLength", { value: original.length });
  const wrongHash = original.slice();
  wrongHash[wrongHash.length - 7]++;
  const aliased = original.slice();
  aliased.set(payer, 165);
  for (const bytes of [shared, oversized, wrongHash, aliased, original.slice().fill(0, 165, 197), original.slice().fill(42, 133, 165),
    original.slice().fill(1, 1, 65), transaction("claim").unsignedTransaction, original.subarray(0, 66)]) {
    const f = fixture({ prepare: async step => ({ ...transaction(step), unsignedTransaction: bytes }) });
    assert.equal((await f.run()).reason, "transaction");
    assert.equal(f.signed.length + f.approvals.length, 0);
  }
});

test("untrusted objects cannot supply inherited or changing authority", async () => {
  let reads = 0;
  const input = transaction("create");
  // Promise resolution probes "then" before the adapter receives anything.
  const proxy = new Proxy(input, {
    get(_target, key) {
      if (key === "then") return undefined;
      reads++;
      throw Error();
    },
    getOwnPropertyDescriptor() { reads++; throw Error(); },
  });
  for (const invalid of [Object.create(input), proxy,
    { ...input, get rentLamports() { reads++; return 0n; } }]) {
    const f = fixture({ prepare: async () => invalid });
    assert.equal((await f.run()).reason, "transaction");
    assert.equal(f.signed.length, 0);
  }
  const f = fixture();
  Object.defineProperty(f.ports, "sign", { get() { reads++; throw Error(); } });
  assert.equal((await f.run()).reason, "invalid-input");
  assert.equal(f.saved.length, 0);
  assert.equal(reads, 0);
});

test("caller mutations cannot swap ports or alter approved packet bytes", async () => {
  const input = transaction("create");
  const bytes = input.unsignedTransaction;
  Object.defineProperties(bytes, {
    length: { get() { throw Error(); } },
    [Symbol.iterator]: { value() { throw Error(); } },
  });
  const f = fixture({ prepare: async step => step === "create" ? input : transaction(step) });
  const approve = f.ports.approve;
  f.ports.approve = async (...args) => {
    bytes.fill(0);
    f.ports.sign = async () => { throw Error(); };
    f.ports.sendAndConfirm = async () => "timeout";
    return approve(...args);
  };
  assert.equal((await f.run()).status, "transport-confirmed");
  assert.deepEqual(f.signed[0], transaction("create").unsignedTransaction);
  assert.equal(f.sent.length, 4);
});
