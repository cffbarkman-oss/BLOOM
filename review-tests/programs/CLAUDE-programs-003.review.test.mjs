// CLAUDE-programs-003 (medium): verifyPrefixes demands exact equality for the position
// vault, fee reserve and intake balances. The controller itself tolerates unsolicited SPL
// credits (replace_successor needs balance >= floor; claim_fees is capped by the stored
// allowance), and SPL transfers into those accounts are permissionless. One base unit sent
// to any of the three accounts therefore voids every later prefix of that binding, and no
// instruction can remove the surplus.
//
// Run: node --test review-tests/programs/CLAUDE-programs-003.review.test.mjs
// Expected on 74c3c9a5: the control and the shortfall test pass, the surplus test FAILS.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { PublicKey, decodeBase58, encodeBase58, findProgramAddress } from "../../packages/solana/dist/src/index.js";
import { verifyPrefixes } from "../../packages/frontier-liquidity/dist/src/controller.synthetic.js";
import { scenario } from "./host-model.mjs";

const key = name => encodeBase58(createHash("sha256").update("claude-review/" + name).digest());
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const [program, state, lp, asset, fees, intake, vault] = ["program", "state", "lp", "asset", "fees", "intake", "vault"].map(key);
const pda = (id, ...seeds) => findProgramAddress(seeds, new PublicKey(id));
const custody = pda(program, decodeBase58(state));
const receiver = pda(program, Buffer.from("intake"), decodeBase58(state)).address.toString();
const programData = pda(loader, decodeBase58(program)).address.toString();
const elf = Buffer.from("synthetic review payload");
const label = { synthetic: true, profile: "test", cluster: "localnet" };
const binding = { ...label, genesis: key("genesis"), program, binaryHash: createHash("sha256").update(elf).digest("hex"),
  state, principalMint: lp, feeMint: asset, fees, intake, principal: 100n, accrued: 10n, initialFeeBalance: 15n };

function mint() {
  const data = Buffer.alloc(82);
  data[45] = 1;
  return data;
}
function tokenAccount(mintAddress, owner, units) {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mintAddress));
  data.set(decodeBase58(owner), 32);
  data.writeBigUInt64LE(units, 64);
  data[108] = 1;
  return data;
}
// One coherent bank read of the sealed fixture after `claimed` fee units were paid out.
function bank({ position = 100n, reserve = 15n, received = 0n, claimed = 0n } = {}) {
  const s = Buffer.alloc(224);
  s.writeBigUInt64LE(1n, 0);
  s.writeBigUInt64LE(10n - claimed, 8);
  s.writeBigUInt64LE(100n, 16);
  [vault, lp, fees, asset, intake, receiver].forEach((k, i) => s.set(decodeBase58(k), 24 + 32 * i));
  s[216] = custody.bump;
  s[217] = s[218] = s[219] = 1;
  const pd = Buffer.concat([Buffer.alloc(45), elf]);
  pd.writeUInt32LE(3);
  const owner = custody.address.toString();
  const row = (address, accountOwner, data, executable = false) => ({ address, owner: accountOwner, executable, data });
  return [row(state, program, s),
    row(program, loader, Buffer.concat([Buffer.from([2, 0, 0, 0]), decodeBase58(programData)]), true),
    row(programData, loader, pd), row(lp, token, mint()), row(asset, token, mint()),
    row(vault, token, tokenAccount(lp, owner, position)), row(fees, token, tokenAccount(asset, owner, reserve - claimed)),
    row(intake, token, tokenAccount(asset, receiver, received + claimed))];
}
const prefix = (index, accounts) => ({ ...label, genesis: binding.genesis, index, slot: 5 + index, accounts });
const steps = claimed => [{ position: vault, claimed: 0n }, { position: vault, claimed }];

test("exact fixture history verifies (control)", () => {
  const witness = verifyPrefixes(binding, steps(3n), [prefix(0, bank()), prefix(1, bank({ claimed: 3n }))]);
  assert.equal(witness.coverage, "partial");
});

test("a one-unit principal shortfall is refused", () => {
  assert.throws(() => verifyPrefixes(binding, steps(3n), [prefix(0, bank()), prefix(1, bank({ claimed: 3n, position: 99n }))]));
});

test("the controller keeps operating with unsolicited surplus (host model)", () => {
  // +1 LP unit in the position vault and +1 fee unit in the reserve after admission.
  const run = scenario("surplus");
  assert.deepEqual([run.admit, run.claimThree, run.replace], [0, 0, 0]);
  assert.deepEqual([run.bank.successor, run.bank.position, run.bank.intake, run.bank.remaining], [101, 0, 3, 7]);
});

test("an unsolicited one-unit credit does not void the principal witness", () => {
  const cases = { "fee reserve +1": { reserve: 16n }, "intake +1": { received: 1n }, "position vault +1": { position: 101n } };
  const voided = Object.entries(cases).filter(([, surplus]) => {
    try { verifyPrefixes(binding, steps(3n), [prefix(0, bank()), prefix(1, bank({ claimed: 3n, ...surplus }))]); return false; }
    catch { return true; }
  }).map(([name]) => name);
  assert.deepEqual(voided, [], "principal still >= floor and claims still within the allowance, but the witness was withheld for: " + voided.join(", "));
});
