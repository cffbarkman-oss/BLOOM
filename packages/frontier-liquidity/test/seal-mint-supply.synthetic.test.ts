import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicKey, SPL_TOKEN_PROGRAM, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import { verifyPrefixes, type Account, type Binding, type Prefix } from "../src/controller.synthetic.js";
import { summarizeLiquidityTimerBucketAudit } from "../src/timer-bucket-audit.js";

const labels = { synthetic: true, profile: "test", cluster: "localnet" } as const;
const refusal = { name: "Error", message: "Incomplete synthetic principal evidence" };
const key = (tag: number) => encodeBase58(Buffer.alloc(32, tag));
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const token = SPL_TOKEN_PROGRAM.toString();
const payload = Buffer.from("synthetic supply evidence");
const binding: Binding = {
  ...labels, genesis: key(1), program: key(2), binaryHash: createHash("sha256").update(payload).digest("hex"),
  state: key(3), principalMint: key(4), feeMint: key(5), fees: key(6), intake: key(7), source: key(8),
  // Every supply byte can decrease independently at the final checkpoint.
  principal: 0x8102_0304_0506_0700n, accrued: 10n, initialFeeBalance: 0x4102_0304_0506_0700n,
};
const programData = findProgramAddress([decodeBase58(binding.program)], new PublicKey(loader)).address.toString();
const program = new PublicKey(binding.program);
const stateKey = decodeBase58(binding.state);
const custody = findProgramAddress([stateKey], program);
const receiver = findProgramAddress([Buffer.from("intake"), stateKey], program).address.toString();
const expected = [0n, 4n, 10n].map((claimed, index) => ({ position: key(9 + index), claimed }));

function mint(address: string, supply: bigint): Account {
  const data = Buffer.alloc(82);
  data.writeBigUInt64LE(supply, 36);
  data[45] = 1;
  return { address, owner: token, executable: false, data };
}

function vault(address: string, asset: string, authority: string, amount: bigint): Account {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(asset));
  data.set(decodeBase58(authority), 32);
  data.writeBigUInt64LE(amount, 64);
  data[108] = 1;
  return { address, owner: token, executable: false, data };
}

// Each replacement leaves a new vault open to later credits.
const retired = [0n, 11n, 24n];
const principalSupply = binding.principal + 27n;
const feeSupply = binding.initialFeeBalance + 12n;
function bank(index: number, principalIssued = principalSupply, feesIssued = feeSupply): Prefix {
  const b = binding;
  const { position, claimed } = expected[index];
  const deployed = Buffer.concat([Buffer.alloc(45), payload]);
  deployed.writeUInt32LE(3);
  const state = Buffer.alloc(288);
  state.writeBigUInt64LE(1n);
  state.writeBigUInt64LE(b.accrued - claimed, 8);
  state.writeBigUInt64LE(b.principal, 16);
  [position, b.principalMint, b.fees, b.feeMint, b.intake, receiver]
    .forEach((value, i) => state.set(decodeBase58(value), 24 + 32 * i));
  state.set([custody.bump, 1, 1, 1], 216);
  state.set(decodeBase58(b.source), 220);
  state.writeBigUInt64LE(b.principal * 11n / 100n, 256);
  state.writeBigUInt64LE(90_000n, 264);
  state.writeBigInt64LE(1n, 272);
  state.writeBigUInt64LE(b.accrued, 280);
  const owner = custody.address.toString();
  return { ...labels, index, slot: 20 + index, genesis: b.genesis, accounts: [
    { address: b.program, owner: loader, executable: true, data: Buffer.concat([Buffer.of(2, 0, 0, 0), decodeBase58(programData)]) },
    { address: programData, owner: loader, executable: false, data: deployed },
    { address: b.state, owner: b.program, executable: false, data: state },
    mint(b.principalMint, principalIssued), mint(b.feeMint, feesIssued),
    vault(position, b.principalMint, owner, b.principal + 3n),
    ...expected.slice(0, index).map((old, i) => vault(old.position, b.principalMint, owner, [11n, 13n][i])),
    vault(b.fees, b.feeMint, owner, b.initialFeeBalance - claimed + 5n),
    vault(b.intake, b.feeMint, receiver, claimed + 7n),
  ] };
}

test("exact and excess supply preserve every quarantined balance", () => {
  const proof = verifyPrefixes(binding, expected, [bank(0), bank(1), bank(2)]);
  assert.deepEqual(proof.quarantinedSurplus, retired.map(units => ({ position: 3n, feeReserve: 5n, intake: 7n, retired: units })));
  const extra = verifyPrefixes(binding, expected, [bank(0), bank(1), bank(2, principalSupply + 1n, feeSupply + 1n)]);
  assert.deepEqual(extra.quarantinedSurplus, proof.quarantinedSurplus);
  assert.notEqual(extra.controlSnapshotRef, proof.controlSnapshotRef);
});

test("each mint must cover custody at every checkpoint", () => {
  for (const [index, stranded] of retired.entries()) {
    const positionTotal = binding.principal + 3n + stranded;
    for (const changed of [bank(index, positionTotal - 1n, feeSupply + 1n), bank(index, principalSupply + 1n, feeSupply - 1n)]) {
      const prefixes = [bank(0), bank(1), bank(2)];
      prefixes[index] = changed;
      assert.throws(() => verifyPrefixes(binding, expected, prefixes), refusal);
      const report = summarizeLiquidityTimerBucketAudit({ binding, expected, prefixes, secondsFromMigration: [0n] });
      assert.equal(report.sealed.verdict, "pass");
      assert.equal(report.timer.verdict, "pass");
      assert.deepEqual(report.custody.refusals, [{ code: "custody-refused", index }]);
      assert.equal(report.custody.verifiedCheckpoints, index);
      assert.equal(report.custody.controlSurplus, null);
      assert.equal(report.custody.evidenceSetRef, null);
    }
  }
});

test("zero supply cannot back nonempty custody", () => {
  for (const opening of [bank(0, 0n), bank(0, principalSupply, 0n)]) {
    assert.throws(() => verifyPrefixes(binding, expected, [opening, bank(1), bank(2)]), refusal);
  }
});

test("both supply comparisons use all eight little-endian bytes", () => {
  const verify = (last: Prefix) => verifyPrefixes(binding, expected, [bank(0), bank(1), last]);
  for (let byte = 0; byte < 8; byte++) {
    const unit = 1n << BigInt(8 * byte);
    assert.throws(() => verify(bank(2, principalSupply - unit)), refusal, `principal supply byte ${byte}`);
    assert.throws(() => verify(bank(2, principalSupply, feeSupply - unit)), refusal, `fee supply byte ${byte}`);
  }
});
