// CLAUDE-programs-001 and -002 on a real local validator (SBF execution, not the host model).
//
// The paired settlement fixture is built from the repository sources and loaded at genesis.
// The test then checks, with two sealed claims (6 then 4) on a 10-unit fee lot:
//   001  the paired controller refuses the unsigned opcode 1, so the whole allowance can
//        still be collected and forwarded to the sealed vault;
//   002  after the first beneficiary closes its committed destination, the plain claim is
//        refused, the cursor does not skip, and settlement opcode 3 pays a plain account of
//        the committed owner so the second beneficiary is paid in order.
//
// Opt-in, like every validator test in this repository:
//   BARK_FRONTIER_PROFILE=test BARK_LOCALNET=1 node --test review-tests/programs/CLAUDE-programs-001-002.localnet.review.test.mjs
// Without BARK_LOCALNET=1 or a usable validator the test is skipped. The harness creates and
// removes a build directory under programs/bark-settlement/dist/ (untracked).
process.env.BARK_FRONTIER_PROFILE ??= "test";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

test("paired fixture: opcode 1 is refused and a closed destination cannot hold the chain", async t => {
  if (process.env.BARK_LOCALNET !== "1") return t.skip("set BARK_LOCALNET=1 to start the loopback validator");
  const { mint, signer, start, token, settlementFixtureId, ToolchainUnavailable } =
    await import("../../packages/frontier-localnet/dist/src/harness.localnet.js");
  const { PublicKey, decodeBase58: key, encodeBase58, findProgramAddress } = await import("../../packages/solana/dist/src/index.js");
  const { TOKEN_PROGRAM, compileMessage, u64 } = await import("../../packages/txbuilder/dist/src/index.js");

  const hash = (...parts) => {
    const digest = createHash("sha256");
    for (const part of parts) digest.update(part);
    return digest.digest();
  };
  const controller = settlementFixtureId("controller"), settlement = settlementFixtureId("settlement");
  const payer = signer(), project = signer(), ownerA = signer(), ownerB = signer();
  const [lp, asset, position, principal, fees, intake, vault, destA, destB, altA, feeLot] =
    Array.from({ length: 11 }, () => signer().publicKey);
  const state = encodeBase58(hash(key(project.publicKey), "settlement", key(settlement)));
  const derive = (program, ...parts) => findProgramAddress(parts, new PublicKey(program));
  const custody = derive(controller, key(project.publicKey));
  const intakeOwner = derive(controller, "intake", key(project.publicKey));
  const vaultOwner = derive(settlement, key(state));
  const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
  const programData = derive(loader, key(controller)).address.toString();

  let session;
  try {
    session = await start({ settlement: true, controller: { program: controller, authority: payer.publicKey }, accounts: [
      { address: project.publicKey, owner: controller, data: Buffer.alloc(224) },
      { address: state, owner: settlement, data: Buffer.alloc(200) }, mint(lp, 100n), mint(asset, 10n),
      token(principal, lp, project.publicKey, 100n), token(position, lp, custody.address.toString(), 0n),
      token(feeLot, asset, payer.publicKey, 10n), token(fees, asset, custody.address.toString(), 0n),
      token(intake, asset, intakeOwner.address.toString(), 0n), token(vault, asset, vaultOwner.address.toString(), 0n),
      token(destA, asset, ownerA.publicKey, 0n), token(destB, asset, ownerB.publicKey, 0n),
      token(altA, asset, ownerA.publicKey, 0n),
    ] });
  } catch (error) {
    if (error instanceof ToolchainUnavailable) return t.skip("validator unavailable: " + error.message);
    throw error;
  }
  const { rpc } = session;
  const meta = (address, isWritable = false, isSigner = false) => ({ pubkey: address.toString(), isWritable, isSigner });
  const rw = address => meta(address, true);
  const sig = address => meta(address, true, true);
  const common = [meta(controller), meta(programData), meta(custody.address), meta(TOKEN_PROGRAM)];
  const control = (accounts, data) => ({ programId: controller, keys: [sig(project.publicKey), ...common, ...accounts],
    data: Uint8Array.from(data) });
  const settle = (accounts, data, seal = false) => ({ programId: settlement, keys: [rw(state),
    meta(project.publicKey, false, seal), meta(vaultOwner.address), meta(TOKEN_PROGRAM), rw(vault), ...accounts],
    data: Uint8Array.from(data) });
  let previousHash, lastSlot = 0;
  async function submit(stage, ix, expected = null) {
    let blockhash;
    for (let attempt = 0; attempt < 100; attempt++) {
      blockhash = (await rpc("getLatestBlockhash", [{ commitment: "confirmed" }])).value.blockhash;
      if (blockhash !== previousHash) break;
      await delay(50);
    }
    assert.notEqual(blockhash, previousHash);
    previousHash = blockhash;
    const msg = compileMessage([ix], payer.publicKey, key(blockhash));
    const signatures = msg.keys.slice(0, msg.numRequiredSignatures).map(k =>
      [payer, project, ownerA].find(h => h.publicKey === k).sign(msg.bytes));
    const wire = Buffer.concat([Uint8Array.of(signatures.length), ...signatures, msg.bytes]).toString("base64");
    const signature = await rpc("sendTransaction", [wire, { encoding: "base64", skipPreflight: true }]);
    for (let attempt = 0; attempt < 220; attempt++) {
      const row = (await rpc("getSignatureStatuses", [[signature]])).value[0];
      if (row && ["confirmed", "finalized"].includes(row.confirmationStatus)) {
        assert.deepEqual(row.err, expected ? { InstructionError: [0, { Custom: expected }] } : null, stage);
        lastSlot = row.slot;
        return;
      }
      await delay(100);
    }
    throw Error(stage + ": confirmation timed out");
  }
  async function bank() {
    const addresses = [state, project.publicKey, fees, intake, vault, destA, destB, altA];
    const rows = (await rpc("getMultipleAccounts", [addresses, { encoding: "base64", commitment: "confirmed",
      minContextSlot: lastSlot }])).value.map(row => row && Buffer.from(row.data[0], "base64"));
    const units = row => row ? row.readBigUInt64LE(64) : null;
    return { cursor: rows[0].readBigUInt64LE(8), available: rows[0].readBigUInt64LE(16), paid: rows[0].readBigUInt64LE(24),
      remaining: rows[1].readBigUInt64LE(8), fees: units(rows[2]), intake: units(rows[3]), vault: units(rows[4]),
      destA: units(rows[5]), destB: units(rows[6]), altA: units(rows[7]) };
  }
  async function refused(stage, ix, code) {
    const before = await bank();
    await submit(stage, ix, code);
    assert.deepEqual(await bank(), before, stage + " changed state");
  }

  try {
    await session.airdrop(payer.publicKey, 1000000000n);
    await submit("seal controller", { programId: loader, keys: [rw(programData), sig(payer.publicKey)], data: Uint8Array.of(4, 0, 0, 0) });
    await submit("admit project", control([rw(position), meta(fees), meta(intake), rw(principal),
      meta(lp), meta(asset), meta(intakeOwner.address)], [0, custody.bump, intakeOwner.bump, ...u64(10n)]));
    await submit("fund synthetic fee lot", { programId: TOKEN_PROGRAM, keys: [rw(feeLot), rw(fees), sig(payer.publicKey)],
      data: Uint8Array.of(3, ...u64(10n)) });

    const journal = hash("claude-review/journal");
    const leaf = (destination, owner, proof) =>
      hash("bark-f10-localnet-v1", key(state), journal, key(destination), key(owner), proof);
    const proofB = Buffer.concat([u64(1n), u64(4n), Buffer.alloc(32)]);
    const proofA = Buffer.concat([u64(0n), u64(6n), leaf(destB, ownerB.publicKey, proofB)]);
    await submit("seal two claims", settle([meta(destA), meta(ownerA.publicKey)],
      [0, vaultOwner.bump, ...journal, ...leaf(destA, ownerA.publicKey, proofA)], true));

    // 001: opcode 1 exactly as an outsider sends it (the project account does not sign).
    const unsignedClaim = units => ({ programId: controller, keys: [rw(project.publicKey), ...common, rw(fees), rw(intake)],
      data: Uint8Array.of(1, ...u64(units)) });
    await refused("unsigned opcode 1 (one unit)", unsignedClaim(1n), 10);
    await refused("unsigned opcode 1 (whole allowance)", unsignedClaim(10n), 10);
    // The same opcode with the project signature is refused too: the paired build has no such path.
    await refused("signed opcode 1", control([rw(fees), rw(intake)], [1, ...u64(10n)]), 10);
    await submit("collect and forward ten", control([rw(fees), rw(intake), meta(intakeOwner.address), meta(settlement),
      rw(state), rw(vault), meta(vaultOwner.address)], [3, intakeOwner.bump, ...u64(10n)]));
    assert.deepEqual(await bank(), { cursor: 0n, available: 10n, paid: 0n, remaining: 0n, fees: 0n, intake: 0n,
      vault: 10n, destA: 0n, destB: 0n, altA: 0n });

    // 002: the first beneficiary closes its committed destination (SPL CloseAccount).
    await submit("close committed destination", { programId: TOKEN_PROGRAM,
      keys: [rw(destA), rw(payer.publicKey), meta(ownerA.publicKey, false, true)], data: Uint8Array.of(9) });
    assert.equal((await bank()).destA, null);
    const claimA = settle([rw(destA), meta(ownerA.publicKey)], [2, ...proofA]);
    const claimB = settle([rw(destB), meta(ownerB.publicKey)], [2, ...proofB]);
    const fallback = (target, owner, committed, proof) =>
      settle([rw(target), meta(owner), rw(committed)], [3, ...proof]);
    await refused("claim to the closed destination", claimA, 10);
    await refused("second claim out of order", claimB, 10);
    await refused("fallback to another owner's account", fallback(destB, ownerA.publicKey, destA, proofA), 10);
    await refused("fallback naming a different committed destination", fallback(altA, ownerA.publicKey, feeLot, proofA), 11);
    await submit("fallback pays the committed owner", fallback(altA, ownerA.publicKey, destA, proofA));
    await refused("fallback replay", fallback(altA, ownerA.publicKey, destA, proofA), 10);
    await submit("second beneficiary paid in order", claimB);
    assert.deepEqual(await bank(), { cursor: 2n, available: 0n, paid: 10n, remaining: 0n, fees: 0n, intake: 0n,
      vault: 0n, destA: null, destB: 4n, altA: 6n });
  } finally {
    await session.stop();
  }
});
