import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto, { type KeyObject } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { matrixFixture } from "@bark/frontier-compliance/test-kit";
import { ClusterNotAllowed } from "@bark/frontier-gates/cluster";
import { encodeBase58 } from "@bark/solana";
import { binding, receiptReview, rehearse, type ConsumedConsent, type FixtureHost, type Wallet } from "../src/gate.js";
import { DenyEmbeddedWallet, linkedFixturePort, selectEmbeddedWallet, transferDisplay } from "../src/port.js";
import { digest, publicBytes, verifies } from "../src/proof.js";
import { FixtureReservation, provisionReservation } from "../src/reservation.js";
import { qualificationOnly, WalletSession, type Chain } from "../src/session.js";
import { devnetGenesis, exactReturn, fixtureBlockhash, inspectReceiptTransfer, inspectUnsigned, localReceiptProgram } from "../src/transaction.js";
import { transferCandidate } from "./scenario.synthetic.js";

// Public Ed25519 base point, used only as a synthetic address.
const payer = Buffer.alloc(32, 0x66);
payer[0] = 0x58;
const address = encodeBase58(payer);
const localGenesis = encodeBase58(Buffer.alloc(32, 7));
const localHash = digest("synthetic local block");
const amount = (1n << 53n) + 1n;
const fee = 5000n; // Synthetic network fee only.
const identity = { account: { mode: "demo" as const, id: "demo" }, principalId: "person",
  beneficiaryId: "beneficiary", scopes: ["launchpad:read" as const] };

// Mock only the native verdict for one exact synthetic proof. Never sign.
// Keep this synchronous so no wallet handoff can inherit the mock.
function withSyntheticProof<T>(t: TestContext, message: Uint8Array, run: (proof: Buffer) => T): T {
  const proof = Buffer.concat([payer, Buffer.alloc(32)]);
  const verifier = t.mock.method(crypto, "verify",
    (algorithm: unknown, data: Uint8Array, key: KeyObject, bytes: Uint8Array) =>
      algorithm === null && Buffer.from(data).equals(message) && proof.equals(bytes)
      && key.export({ format: "jwk" }).x === payer.toString("base64url"));
  try {
    syncBuiltinESMExports();
    return run(proof);
  } finally {
    verifier.mock.restore();
    syncBuiltinESMExports();
  }
}

function connected(t: TestContext, chain: Chain = "solana:devnet") {
  const clock = { now: 100 };
  const events: string[] = [];
  const session = new WalletSession(identity, address, () => clock.now, chain);
  const account = { address, publicKey: payer, chains: [chain], features: ["solana:signTransaction"] };
  const wallet: Wallet = { accounts: [account], chains: [chain], features: {
    "solana:signTransaction": {
      version: "1.0.0", supportedTransactionVersions: ["legacy"],
      async signTransaction({ transaction }) {
        events.push("prompt");
        return [{ signedTransaction: transaction }]; // Deliberately unsigned.
      },
    },
  } };
  session.beginConnection().select(wallet, account);
  const challenge = session.connect(address, 200);
  const { scope } = withSyntheticProof(t, challenge, proof => session.complete(challenge, proof));
  return { session, scope, clock, account, wallet, events };
}

function candidate(receipt: boolean, quantity = amount) {
  const hash = receipt ? localHash : fixtureBlockhash;
  if (!receipt) return transferCandidate("legacy", payer, hash, quantity).unsigned;
  const lamports = Buffer.alloc(8);
  lamports.writeBigUInt64LE(quantity);
  return Buffer.concat([
    Buffer.from([1]), Buffer.alloc(64), Buffer.from([1, 0, 2, 4]),
    payer, Buffer.alloc(32, 3), Buffer.alloc(32), publicBytes(localReceiptProgram), Buffer.from(hash, "hex"),
    Buffer.from([2, 2, 2, 0, 1, 12, 2, 0, 0, 0]), lamports,
    Buffer.from([3, 0, 1, 1]),
  ]);
}

// Independent approval text, including the exact decimal units beyond Number precision.
function reviewed(c: ConsumedConsent, quantity = amount) {
  return { synthetic: true, profile: "test", cluster: "localnet", chain: "solana:localnet",
    genesis: localGenesis, attempt: c.attempt, sessionId: c.sessionId, payer: address,
    recipient: encodeBase58(Buffer.alloc(32, 3)), operation: "transfer-with-localnet-receipt",
    amountLamports: quantity.toString(), feeLamports: "5000", receiptProgram: localReceiptProgram,
    receiptOpcode: 1, recentHashHex: localHash, lastValidHeight: "11", messageDigest: c.messageDigest };
}

function fixture(t: TestContext, receipt = false, overrides: Partial<ConsumedConsent> = {}, shown = amount) {
  const { session, scope, clock, account, wallet, events } = connected(t, receipt ? "solana:localnet" : "solana:devnet");
  const unsigned = candidate(receipt);
  const draft: ConsumedConsent = { ...scope, synthetic: true, attempt: "attempt", consentId: "approval",
    quoteHash: digest("fixture quote"), reviewHash: "", messageDigest: digest(unsigned.subarray(65)),
    operation: receipt ? "transfer-with-localnet-receipt" : "transfer",
    genesis: receipt ? localGenesis : devnetGenesis, recentHashHex: receipt ? localHash : fixtureBlockhash,
    issuedAt: 100, expiresAt: 130, lastValidHeight: 11n, recipient: encodeBase58(Buffer.alloc(32, 3)),
    asset: "SOL", decimals: 9, fee, maxDebit: amount + fee, minReceipt: amount };
  const displayed = receipt ? JSON.stringify(reviewed(draft, shown)) : transferDisplay(draft, unsigned);
  const consent = { ...draft, reviewHash: digest(displayed), ...overrides };
  const directory = mkdtempSync(join(tmpdir(), "bark-session-gate-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  provisionReservation(directory, consent);
  const store = new FixtureReservation(directory, consent);
  const host: FixtureHost = {
    session, selected: () => ({ wallet, account }), now: () => clock.now, height: () => 11n,
    matrix: matrixFixture("wallet-handoff"), eligibility: { evaluate: () => "permit" },
    genesis: { async getGenesisHash() { return receipt ? localGenesis : devnetGenesis; } },
    local: receipt ? { genesisPin: localGenesis, async validBlockhash(hex) { return hex === localHash; } } : undefined,
    async observeFee(message) { events.push("fee"); return unsigned.subarray(65).equals(message) ? fee : null; },
    async simulate() { events.push("simulation"); return true; },
    async dispatch() { events.push("dispatch"); },
  };
  const markers = () => readdirSync(join(directory, "reserved")).sort();
  return { host, store, directory, consent, unsigned, displayed, events, markers, clock };
}

test("embedded denial requires Q02 even for a complete request", async t => {
  const f = fixture(t);
  for (const port of [new DenyEmbeddedWallet(), selectEmbeddedWallet()]) {
    assert.ok(port instanceof DenyEmbeddedWallet);
    assert.deepEqual(port.capabilities, {});
    await assert.rejects(port.requestSigning(f), { name: "OwnerDecisionPending", message: /Q02$/ });
  }
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.markers(), ["binding"]);
});

test("explicit test fixture still requires byte-exact display consent", async t => {
  const f = fixture(t);
  const embedded = selectEmbeddedWallet(() => f);
  for (const port of [embedded, linkedFixturePort(f.host, f.store)]) {
    await assert.rejects(port.requestSigning({ unsigned: f.unsigned, displayed: f.displayed + " " }),
      { message: "Wallet display mismatch" });
  }
  assert.deepEqual(f.events, []);
  await assert.rejects(embedded.requestSigning(f), { message: "Wallet outcome unknown" });
  assert.deepEqual(f.events, ["fee", "prompt"]);
});

test("qualification and embedded access respect the profile boundary", () => {
  qualificationOnly();
  const url = new URL("../src/session.js", import.meta.url).href;
  for (const profile of [undefined, "devnet", "localnet", "production"]) {
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import assert from "node:assert/strict";
      const url = ${JSON.stringify(url)};
      const denied = { name: "OwnerDecisionPending" };
      if (${profile === undefined || profile === "production"}) {
        await assert.rejects(import(url), denied);
      } else {
        const { qualificationOnly } = await import(url);
        if (${profile === "localnet"}) assert.throws(qualificationOnly, denied);
        else qualificationOnly();
        const { selectEmbeddedWallet } = await import(new URL("./port.js", url));
        const port = selectEmbeddedWallet(() => { throw Error("fixture accessed"); });
        await assert.rejects(port.requestSigning({}), denied);
      }
    `], { env: { BARK_FRONTIER_PROFILE: profile }, stdio: ["ignore", "ignore", "inherit"] });
    assert.ifError(result.error);
    assert.equal(result.status, 0, profile ?? "unset");
  }
});

test("a live scope cannot move between devnet and localnet", t => {
  const { scope, session } = connected(t);
  assert.equal(session.current(scope), true);
  assert.equal(session.current({ ...scope, chain: "solana:localnet" }), false);
  assert.equal(session.current({ ...scope, principal: "another" }), false);
  assert.equal(session.current({ ...scope, sessionId: "another" }), false);
  assert.equal(session.current({ ...scope, address: encodeBase58(Buffer.alloc(32, 3)) }), false);
  assert.equal(session.current(scope), true);
});

test("session expiry excludes the exact end tick", t => {
  const { scope, session, clock } = connected(t);
  clock.now = 199;
  assert.equal(session.current(scope), true);
  clock.now = 200;
  assert.equal(session.current(scope), false);
});

test("unexpired consent cannot extend an expired wallet session", async t => {
  const f = fixture(t, true, { expiresAt: 201 });
  f.clock.now = 200;
  await assert.rejects(rehearse(f.host, f.store, f.unsigned), { message: "Signing scope unavailable" });
  assert.deepEqual(f.events, ["fee"]);
  assert.deepEqual(f.markers(), ["binding"]);
});

test("a changed challenge consumes the outstanding proof", t => {
  const { session, scope } = connected(t);
  const challenge = session.connect(address, 150);
  const changed = challenge.slice();
  changed[0] ^= 1;
  withSyntheticProof(t, changed, proof => {
    assert.throws(() => session.complete(changed, proof), /Control proof denied/);
  });
  withSyntheticProof(t, challenge, proof => {
    assert.throws(() => session.complete(challenge, proof), /Control proof denied/);
  });
  assert.equal(session.current(scope), false);
});

test("verification binds the public bytes and message digest", t => {
  const message = Buffer.from(digest("review A"), "hex");
  const other = publicBytes(address);
  other[31] ^= 0x80;
  const proof = withSyntheticProof(t, message, bytes => {
    assert.equal(verifies(address, message, bytes), true);
    assert.equal(verifies(encodeBase58(other), message, bytes), false);
    assert.equal(verifies(address, Buffer.from(digest("review B"), "hex"), bytes), false);
    return bytes;
  });
  assert.equal(verifies(address, message, proof), false);
  assert.equal(verifies(encodeBase58(other), message, proof), false);
  assert.equal(verifies(address, Buffer.from(digest("review B"), "hex"), proof), false);
  assert.throws(() => publicBytes(encodeBase58(other.subarray(1))), /Invalid wallet address/);
});

test("reopening a reservation rejects substituted consent before observation", async t => {
  const f = fixture(t, true);
  const substitutions: Partial<ConsumedConsent>[] = [
    { consentId: "substitute" }, { attempt: "retry" }, { sessionId: "other" }, { principal: "other" },
    { address: f.consent.recipient }, { recipient: address }, { chain: "solana:devnet" },
    { genesis: devnetGenesis }, { recentHashHex: fixtureBlockhash }, { operation: "transfer" },
    { issuedAt: 99 }, { expiresAt: 131 }, { lastValidHeight: 12n },
    { fee: fee + 1n }, { minReceipt: amount - 1n }, { maxDebit: amount + fee + 1n },
    { reviewHash: digest("another review") }, { messageDigest: digest("other bytes") }, { quoteHash: digest("other quote") },
  ];
  for (const change of substitutions) {
    const changed = { ...f.consent, ...change };
    assert.notEqual(binding(changed), binding(f.consent), Object.keys(change)[0]);
    await assert.rejects(rehearse(f.host, new FixtureReservation(f.directory, changed), f.unsigned),
      { message: "Reservation continuity unknown" });
  }
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.markers(), ["binding"]);
});

test("handoff compares the original fingerprint after the read", async t => {
  const f = fixture(t);
  const substituted = { ...f.consent, quoteHash: digest("different quote") };
  await assert.rejects(rehearse(f.host, { read: () => substituted, advance: f.store.advance.bind(f.store) }, f.unsigned),
    { message: "Reservation mismatch" });
  assert.deepEqual(f.events, ["fee"]);
  assert.deepEqual(f.markers(), ["binding"]);
});

test("local receipt review pins the whole display in base units", t => {
  const f = fixture(t, true);
  assert.deepEqual(receiptReview(f.consent, amount), reviewed(f.consent));
  assert.equal(receiptReview(f.consent, amount).amountLamports, "9007199254740993");
});

test("a one-lamport display discrepancy blocks an otherwise bound receipt", async t => {
  const f = fixture(t, true, {}, amount - 1n);
  await assert.rejects(rehearse(f.host, f.store, f.unsigned), { message: "Consent does not cover candidate" });
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.markers(), ["binding"]);
});

test("receipt bounds cannot leave one lamport of headroom", async t => {
  for (const change of [{ minReceipt: amount - 1n }, { maxDebit: amount + fee + 1n }]) {
    const f = fixture(t, true, change);
    await assert.rejects(rehearse(f.host, f.store, f.unsigned), { message: "Consent does not cover candidate" });
    assert.deepEqual(f.events, []);
    assert.deepEqual(f.markers(), ["binding"]);
  }
});

test("the receipt display cannot substitute for a network fee observation", async t => {
  const f = fixture(t, true);
  for (const observed of [null, fee - 1n, fee + 1n]) {
    f.host.observeFee = async () => observed;
    await assert.rejects(rehearse(f.host, f.store, f.unsigned),
      { message: "Network fee unobserved or outside consent" });
    assert.deepEqual(f.events, []);
    assert.deepEqual(f.markers(), ["binding"]);
  }
});

test("an unsigned receipt reply consumes handoff and fences restart", async t => {
  const f = fixture(t, true);
  assert.throws(() => exactReturn(f.unsigned, f.unsigned, address), /Wallet return rejected/);
  await assert.rejects(rehearse(f.host, f.store, f.unsigned), { message: "Wallet outcome unknown" });
  assert.deepEqual(f.events, ["fee", "prompt"]);
  assert.deepEqual(f.markers(), ["binding", "handoff"]);
  const reopened = new FixtureReservation(f.directory, f.consent);
  await assert.rejects(rehearse(f.host, reopened, f.unsigned), { message: "Reconciliation required" });
  assert.deepEqual(f.events, ["fee", "prompt", "fee"]);
  assert.deepEqual(f.markers(), ["binding", "handoff"]);
});

test("a mock-verified reply cannot replace the original message", t => {
  const original = candidate(true);
  const changed = candidate(true, amount + 1n);
  const reply = Buffer.from(changed);
  withSyntheticProof(t, changed.subarray(65), proof => {
    proof.copy(reply, 1);
    assert.ok(exactReturn(changed, reply, address).equals(reply));
    assert.throws(() => exactReturn(original, reply, address), /Wallet return rejected/);
  });
});

test("both inspectors require the pinned recent blockhash", () => {
  assert.throws(() => inspectUnsigned(candidate(false), address, localHash), /Unqualified synthetic candidate/);
  assert.throws(() => inspectReceiptTransfer(candidate(true), address, fixtureBlockhash), /Unqualified synthetic candidate/);
});

test("neither inspector admits signature bytes or a substituted payer", () => {
  for (const receipt of [false, true]) {
    const inspect = receipt ? inspectReceiptTransfer : inspectUnsigned;
    const hash = receipt ? localHash : fixtureBlockhash;
    const wire = candidate(receipt);
    assert.equal(inspect(wire, address, hash).amount, amount);
    const other = encodeBase58(Buffer.alloc(32, 4));
    assert.throws(() => inspect(wire, other, hash), /Unqualified synthetic candidate/);
    wire[64] = 1;
    assert.throws(() => inspect(wire, address, hash), /Unqualified synthetic candidate/);
  }
});

test("receipt program and instruction bytes are independently pinned", () => {
  const original = candidate(true);
  assert.equal(inspectReceiptTransfer(original, address, localHash).amount, amount);
  // Receipt key, instruction count, program index, accounts, data length and opcode.
  for (const index of [65 + 100, 65 + 164, original.length - 4, original.length - 3, original.length - 2, original.length - 1]) {
    const changed = Buffer.from(original);
    changed[index] ^= 1;
    assert.throws(() => inspectReceiptTransfer(changed, address, localHash), /Unqualified local receipt/);
  }
});

// Inspectors parse amounts and check blockhashes. Rehearsal binds genesis and consent.
test("neither consent can claim the other cluster's genesis", async t => {
  for (const receipt of [false, true]) {
    const f = fixture(t, receipt, { genesis: receipt ? devnetGenesis : localGenesis });
    await assert.rejects(rehearse(f.host, f.store, f.unsigned), { message: "Candidate network unavailable" });
    assert.deepEqual(f.events, []);
    assert.deepEqual(f.markers(), ["binding"]);
  }
});

test("cluster observation must match each independently pinned genesis", async t => {
  for (const receipt of [false, true]) {
    const f = fixture(t, receipt);
    f.host.genesis = { async getGenesisHash() { return receipt ? devnetGenesis : localGenesis; } };
    await assert.rejects(rehearse(f.host, f.store, f.unsigned), ClusterNotAllowed);
    assert.deepEqual(f.events, []);
    assert.deepEqual(f.markers(), ["binding"]);
  }
});

test("inspectors preserve a one-lamport edit and rehearsal rejects it", async t => {
  for (const receipt of [false, true]) {
    // Both altered amounts fit the plain transfer limits. Only the digest distinguishes them.
    const f = fixture(t, receipt, receipt ? {} : { minReceipt: amount - 1n, maxDebit: amount + fee + 1n });
    const inspect = receipt ? inspectReceiptTransfer : inspectUnsigned;
    for (const quantity of [amount - 1n, amount + 1n]) {
      const changed = candidate(receipt, quantity);
      const plan = inspect(changed, address, f.consent.recentHashHex);
      assert.equal(plan.amount, quantity);
      assert.ok(plan.message.equals(changed.subarray(65)));
      assert.notEqual(digest(plan.message), f.consent.messageDigest);
      await assert.rejects(rehearse(f.host, f.store, changed), { message: "Consent does not cover candidate" });
    }
    assert.deepEqual(f.events, []);
    assert.deepEqual(f.markers(), ["binding"]);
  }
});
