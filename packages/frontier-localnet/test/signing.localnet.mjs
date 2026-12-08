import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { start, signer } from "@bark/frontier-localnet/test";
import { matrixFixture } from "@bark/frontier-compliance/test-kit";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import { compileMessage, SYSTEM_PROGRAM, u64 } from "@bark/txbuilder";
import { connectExternal, embeddedWallet } from "../../frontier-wallet/dist/src/connection.js";
import { WalletSession } from "../../frontier-wallet/dist/src/session.js";
import { binding, receiptReview, rehearse } from "../../frontier-wallet/dist/src/gate.js";
import { FixtureReservation, provisionReservation } from "../../frontier-wallet/dist/src/reservation.js";
import { devnetGenesis, localReceiptProgram } from "../../frontier-wallet/dist/src/transaction.js";
import { digest } from "../../frontier-wallet/dist/src/proof.js";
import { scriptedWallet } from "./wallet.localnet.mjs";

const confirmed = { commitment: "confirmed" };
const encoded = { ...confirmed, encoding: "base64" };
function integer(value) {
  assert.ok(Number.isSafeInteger(value) && value >= 0);
  return BigInt(value);
}

test("F9 interactive authorization on the pinned local validator", async t => {
  const ui = scriptedWallet();
  const payer = ui.account.address, recipient = signer().publicKey;
  const amount = 2_000_000n;
  const validator = await start({ walletReceipt: true,
    accounts: [{ address: payer, owner: SYSTEM_PROGRAM, data: Buffer.alloc(0) }] });
  t.after(() => validator.stop());
  const { rpc, evidence } = validator;
  const identity = { account: { mode: "demo", id: "localnet" }, principalId: "test-user",
    beneficiaryId: "test-user", scopes: ["launchpad:read"] };
  const chain = "solana:localnet";
  const session = new WalletSession(identity, payer, Date.now, chain);
  const connection = await connectExternal(ui.wallet, payer, session);
  t.after(() => connection.close());
  const deadline = Date.now() + 300_000;
  const scope = ui.login(session, deadline);
  const messageFor = blockhash => compileMessage([
    { programId: SYSTEM_PROGRAM, keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: recipient, isSigner: false, isWritable: true },
    ], data: Uint8Array.of(2, 0, 0, 0, ...u64(amount)) },
    { programId: localReceiptProgram, keys: [], data: Uint8Array.of(1) },
  ], payer, decodeBase58(blockhash)).bytes;
  while (await rpc("getBlockHeight", [confirmed]) < 3) {
    assert.ok(Date.now() < deadline, "confirmed bank unavailable");
    await delay(200);
  }
  const latest = (await rpc("getLatestBlockhash", [confirmed])).value;
  const message = Buffer.from(messageFor(latest.blockhash));
  const unsigned = Buffer.concat([Buffer.from([1]), Buffer.alloc(64), message]);
  const fee = integer((await rpc("getFeeForMessage", [message.toString("base64"), confirmed])).value);
  assert.ok(fee > 0n);
  let simulations = 0, sends = 0, feeReads = 0, height, signature;
  const hooks = matrixFixture("wallet-handoff", "wallet-verified", "wallet-simulation", "wallet-dispatch");
  const isValid = async hash => (await rpc("isBlockhashValid", [hash, confirmed])).value;
  function request(overrides = {}) {
    const consent = { ...scope, synthetic: true, attempt: randomUUID(), consentId: randomUUID(),
      operation: "transfer-with-localnet-receipt", quoteHash: digest("localnet quote " + fee),
      messageDigest: digest(message), genesis: evidence.genesis,
      recentHashHex: Buffer.from(decodeBase58(latest.blockhash)).toString("hex"),
      issuedAt: Date.now(), expiresAt: deadline, lastValidHeight: integer(latest.lastValidBlockHeight),
      asset: "SOL", decimals: 9, fee, maxDebit: amount + fee, minReceipt: amount, recipient, ...overrides };
    const summary = receiptReview(consent, amount);
    consent.reviewHash = digest(JSON.stringify(summary));
    const directory = mkdtempSync(join(tmpdir(), "bark-f9-localnet-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    provisionReservation(directory, consent);
    const store = new FixtureReservation(directory, consent);
    const grant = binding(consent);
    const host = { selected: connection.selected, session, matrix: hooks,
      eligibility: { evaluate: c => binding(c) === grant ? "permit" : "deny" },
      now: Date.now, height: () => height, genesis: { getGenesisHash: () => rpc("getGenesisHash") },
      local: { genesisPin: evidence.genesis, async validBlockhash(hex) {
        height = integer(await rpc("getBlockHeight", [confirmed]));
        return isValid(encodeBase58(Buffer.from(hex, "hex")));
      } },
      // The gate's fee observation: the pinned validator's own quote for the exact message bytes.
      async observeFee(bytes) {
        feeReads++;
        const quote = (await rpc("getFeeForMessage", [Buffer.from(bytes).toString("base64"), confirmed])).value;
        return quote === null ? null : integer(quote);
      },
      async simulate(wire) {
        simulations++;
        const result = await rpc("simulateTransaction", [Buffer.from(wire).toString("base64"),
          { ...encoded, sigVerify: true, replaceRecentBlockhash: false }]);
        return result.value.err === null && result.value.logs.includes("Program " + localReceiptProgram + " success");
      },
      async dispatch(wire) {
        sends++;
        signature = await rpc("sendTransaction", [Buffer.from(wire).toString("base64"),
          { encoding: "base64", preflightCommitment: "confirmed" }]);
        assert.ok(signature === encodeBase58(wire.subarray(1, 65)));
      } };
    return { summary, host, display: (choice, shown = summary) => ui.display(store, shown, choice), run: (candidate = unsigned) => rehearse(host, store, candidate) };
  }
  const counts = () => ({ ...ui.counts(), simulations, sends });
  async function refused(action, reason, prompts = 0) {
    const before = counts();
    await assert.rejects(action, reason);
    assert.deepEqual(counts(), { ...before, prompts: before.prompts + prompts });
  }

  await t.test("denial consumes the attempt before a second prompt", async () => {
    const r = request();
    r.display("deny");
    await refused(r.run, /Wallet outcome unknown/, 1);
    r.display("approve");
    await refused(r.run, /Reconciliation required/);
  });
  await t.test("devnet genesis refused before wallet handoff", async () => {
    const r = request();
    r.host.genesis = { async getGenesisHash() { return devnetGenesis; } };
    r.display("approve");
    await refused(r.run, { name: "ClusterNotAllowed" });
  });
  await t.test("a grant outside the connected session is refused", async () => {
    const r = request({ sessionId: randomUUID() });
    r.display("approve");
    await refused(r.run, /Signing scope unavailable/);
  });
  await t.test("edited candidate and swapped display both fail before signing", async () => {
    const r = request();
    r.display("approve");
    const edited = Buffer.from(unsigned);
    edited[65 + 174] ^= 1; // transfer quantity
    await refused(() => r.run(edited), /Consent does not cover candidate/);
    r.display("approve", { ...r.summary, amountLamports: "1" });
    await refused(r.run, /Wallet outcome unknown/, 1);
  });
  await t.test("bytes substituted at the wallet boundary cannot use the displayed approval", async () => {
    const r = request();
    r.display("approve");
    const feature = ui.wallet.features["solana:signTransaction"];
    const original = feature.signTransaction;
    feature.signTransaction = input => {
      const altered = Uint8Array.from(input.transaction);
      altered[altered.length - 1] ^= 1;
      return original({ ...input, transaction: altered });
    };
    try { await refused(r.run, /Wallet outcome unknown/, 1); }
    finally { feature.signTransaction = original; }
  });
  // CLAUDE-wallet-authority-002: the consent's fee is a claim. The cap is held against the
  // validator's quote, so a consent that misstates it never reaches the wallet.
  await t.test("a consent that misstates the validator's fee is refused before the wallet prompt", async () => {
    for (const stated of [0n, fee - 1n, fee + 1n]) {
      const r = request({ fee: stated, maxDebit: amount + stated });
      const reads = feeReads;
      r.display("approve");
      await refused(r.run, /Network fee unobserved or outside consent/);
      assert.equal(feeReads, reads + 1);
    }
    const unknown = request();
    unknown.host.observeFee = async () => null;
    unknown.display("approve");
    await refused(unknown.run, /Network fee unobserved or outside consent/);
    const absent = request();
    delete absent.host.observeFee;
    absent.display("approve");
    await refused(absent.run, /Network fee unobserved or outside consent/);
  });
  await t.test("approved exact message lands once and both balances reconcile", async () => {
    const r = request();
    const before = (await rpc("getMultipleAccounts", [[payer, recipient], encoded])).value;
    assert.equal(before[1], null);
    r.display("approve");
    const reads = feeReads;
    await r.run();
    // One observation per stage: handoff, verified, simulation and dispatch.
    assert.equal(feeReads, reads + 4);
    await validator.confirm(signature, recipient);
    const landed = await rpc("getTransaction", [signature, encoded]);
    assert.equal(landed.meta.err, null);
    assert.ok(landed.meta.logMessages.includes("Program " + localReceiptProgram + " success"));
    const bytes = Buffer.from(landed.transaction[0], "base64").subarray(65);
    assert.ok(bytes.equals(message));
    assert.equal(digest(bytes), r.summary.messageDigest);
    assert.equal(integer(landed.meta.fee), fee);
    const after = (await rpc("getMultipleAccounts", [[payer, recipient], { ...encoded, minContextSlot: landed.slot }])).value;
    assert.equal(integer(before[0].lamports) - integer(after[0].lamports), amount + fee);
    assert.equal(integer(after[1].lamports), amount);
    r.display("approve");
    await refused(r.run, /Reconciliation required/);
  });
  await t.test("validator expires the originally valid blockhash", async () => {
    const timeout = Date.now() + 150_000;
    while (await isValid(latest.blockhash)) {
      assert.ok(Date.now() < timeout, "local blockhash did not expire");
      await delay(500);
    }
    const r = request();
    r.display("approve");
    await refused(r.run, /Blockhash no longer valid/);
  });
  assert.throws(embeddedWallet, { name: "OwnerDecisionPending" });
  assert.deepEqual(counts(), { prompts: 4, signs: 1, simulations: 1, sends: 1 });
  t.diagnostic(JSON.stringify({ ...evidence, ...counts(), amountLamports: amount.toString(),
    feeLamports: fee.toString(), receiptProgram: localReceiptProgram }));
});
