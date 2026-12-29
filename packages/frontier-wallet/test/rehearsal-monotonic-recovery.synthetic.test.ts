import assert from "node:assert/strict";
import crypto, { type KeyObject } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { matrixFixture } from "@bark/frontier-compliance/test-kit";
import { encodeBase58 } from "@bark/solana";
import { binding, rehearse, type ConsumedConsent, type FixtureHost, type Reservation, type Wallet } from "../src/gate.js";
import { digest } from "../src/proof.js";
import { FixtureReservation, provisionReservation } from "../src/reservation.js";
import { WalletSession } from "../src/session.js";
import { devnetGenesis, fixtureBlockhash } from "../src/transaction.js";
import { transferCandidate } from "./scenario.synthetic.js";

const stages = ["handoff", "verified", "simulation", "dispatch"] as const;
const actions = ["prompt", "simulate", "dispatch"];
const initialHeight = 1n << 60n;

function fixture(t: TestContext) {
  // Public base point and mock proof. No signing.
  const payer = Buffer.alloc(32, 0x66);
  payer[0] = 0x58;
  const address = encodeBase58(payer);
  const { unsigned, message, recipient } = transferCandidate("legacy", payer, fixtureBlockhash, 90n);
  const proof = Buffer.concat([payer, Buffer.alloc(32)]);
  const effects: string[] = [];
  const chains = ["solana:devnet"];
  const account = { address, publicKey: payer, chains, features: ["solana:signTransaction"] };
  const wallet: Wallet = { accounts: [account], chains, features: {
    "solana:signTransaction": {
      version: "1.0.0", supportedTransactionVersions: ["legacy"],
      async signTransaction({ transaction }) {
        effects.push("prompt");
        transaction.set(proof, 1);
        return [{ signedTransaction: transaction }];
      },
    },
  } };
  // Keep the session clock independent of the host readings under test.
  const session = new WalletSession({ account: { mode: "demo", id: "demo" }, principalId: "person",
    beneficiaryId: "beneficiary", scopes: ["launchpad:read"] }, address, () => 100);
  session.beginConnection().select(wallet, account);
  const challenge = session.connect(address, 200);
  const verify = t.mock.method(crypto, "verify",
    (algorithm: unknown, data: Uint8Array, key: KeyObject, bytes: Uint8Array) =>
      algorithm === null && proof.equals(bytes) && key.export({ format: "jwk" }).x === payer.toString("base64url")
      && (message.equals(data) || Buffer.from(challenge).equals(data)));
  t.after(() => { verify.mock.restore(); syncBuiltinESMExports(); });
  syncBuiltinESMExports();
  const { scope } = session.complete(challenge, proof);
  const consent: ConsumedConsent = { ...scope, synthetic: true, attempt: "attempt", consentId: "approval",
    quoteHash: digest("synthetic quote"), reviewHash: digest("synthetic review"), messageDigest: digest(message),
    operation: "transfer", genesis: devnetGenesis, recentHashHex: fixtureBlockhash,
    issuedAt: 100, expiresAt: 130, lastValidHeight: initialHeight + 14n, recipient: encodeBase58(recipient),
    asset: "SOL", decimals: 9, fee: 5000n, maxDebit: 5090n, minReceipt: 90n };
  const host: FixtureHost = {
    session, selected: () => ({ wallet, account }), now: () => 100, height: () => initialHeight,
    matrix: matrixFixture("wallet-handoff", "wallet-verified", "wallet-simulation", "wallet-dispatch"),
    eligibility: { evaluate: () => "permit" },
    genesis: { async getGenesisHash() { return devnetGenesis; } },
    async observeFee(bytes) { return message.equals(bytes) ? 5000n : null; },
    async simulate() { effects.push("simulate"); return true; },
    async dispatch() { effects.push("dispatch"); },
  };
  function reserve() {
    const directory = mkdtempSync(join(tmpdir(), "bark-rehearsal-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    provisionReservation(directory, consent);
    const slot = join(directory, "reserved");
    const reopen = (c = consent) => new FixtureReservation(directory, c);
    return { store: reopen(), reopen, slot, markers: () => readdirSync(slot).sort() };
  }
  return { host, consent, unsigned, effects, reserve };
}

test("each host check refuses a one-unit rollback within consent", async t => {
  // Check 1 precedes handoff. Each later check guards a marker or a host action.
  const checks = [
    { at: 2, before: "prompt", markers: 1, actions: 0 },
    { at: 3, before: "verified", markers: 1, actions: 1 },
    { at: 4, before: "simulation marker", markers: 2, actions: 1 },
    { at: 5, before: "simulate", markers: 3, actions: 1 },
    { at: 6, before: "dispatch marker", markers: 3, actions: 2 },
    { at: 7, before: "dispatch", markers: 4, actions: 2 },
  ];
  for (const axis of ["clock", "height"]) {
    for (const check of checks) {
      await t.test(axis + " before " + check.before, async t => {
        const { host, unsigned, effects, reserve } = fixture(t);
        const { store, markers } = reserve();
        let clocks = 0, heights = 0;
        // Normally add two. Roll back one unit at the selected check.
        host.now = () => {
          clocks++;
          return 100 + 2 * clocks - (axis === "clock" && clocks === check.at ? 3 : 0);
        };
        host.height = () => {
          heights++;
          return initialHeight + 2n * BigInt(heights) - (axis === "height" && heights === check.at ? 3n : 0n);
        };
        await assert.rejects(rehearse(host, store, unsigned), { message: "Signing scope unavailable" });
        assert.deepEqual([clocks, heights], [check.at, check.at]);
        assert.deepEqual(markers(), ["binding", ...stages.slice(0, check.markers)].sort());
        assert.deepEqual(effects, actions.slice(0, check.actions));
      });
    }
  }
});

test("equal readings pass and each rehearsal starts fresh", async t => {
  const { host, consent, unsigned, effects, reserve } = fixture(t);
  const first = reserve();
  await rehearse({ ...host, now: () => consent.expiresAt - 1, height: () => consent.lastValidHeight }, first.store, unsigned);
  assert.equal(first.reopen().reached(), "dispatch");
  await rehearse(host, reserve().store, unsigned);
  assert.deepEqual(effects, [...actions, ...actions]);
});

test("both consent identifiers require nonblank strings before binding", async t => {
  const { host, consent, unsigned, effects } = fixture(t);
  for (const field of ["consentId", "attempt"]) {
    for (const value of ["", " \t\n\u00a0", 1, true, {}, ["approved"], null, undefined, 1n]) {
      const store: Reservation = {
        read: () => ({ ...consent, [field]: value }),
        advance: () => assert.fail("Invalid consent advanced"),
      };
      await assert.rejects(rehearse(host, store, unsigned), { message: "Consent does not cover candidate" }, field);
    }
  }
  assert.deepEqual(effects, []);
});

test("reached reports each interrupted commit without authorizing replay", async t => {
  const priorActions = { handoff: [], verified: ["prompt"], simulation: ["prompt"], dispatch: ["prompt", "simulate"] };
  for (const [index, cut] of stages.entries()) {
    await t.test(cut, async t => {
      const { host, unsigned, effects, reserve } = fixture(t);
      const { store, reopen, markers } = reserve();
      assert.equal(store.reached(), null);
      const interrupted: Reservation = {
        read: () => store.read(),
        advance(attempt, fingerprint, stage) {
          store.advance(attempt, fingerprint, stage);
          if (stage === cut) throw Error("Lost acknowledgment");
        },
      };
      await assert.rejects(rehearse(host, interrupted, unsigned), { message: "Lost acknowledgment" });
      const expected = ["binding", ...stages.slice(0, index + 1)].sort();
      assert.deepEqual(markers(), expected);
      const recovered = reopen();
      assert.equal(store.reached(), cut);
      assert.equal(recovered.reached(), cut);
      assert.deepEqual(markers(), expected);
      await assert.rejects(rehearse(host, recovered, unsigned), { message: "Reconciliation required" });
      assert.deepEqual(effects, priorActions[cut]);
      assert.deepEqual(markers(), expected);
    });
  }
});

test("reached checks binding first and rejects every marker gap", t => {
  const { consent, reserve } = fixture(t);
  for (let mask = 0; mask < (1 << stages.length); mask++) {
    const present = stages.filter((_, i) => mask & (1 << i));
    if (present.every((stage, i) => stage === stages[i])) continue;
    const { slot, reopen, markers } = reserve();
    for (const stage of present) mkdirSync(join(slot, stage));
    const changed = reopen({ ...consent, attempt: "different" });
    assert.throws(() => changed.reached(), { message: "Reservation continuity unknown" });
    assert.throws(() => reopen().reached(), { message: "Reconciliation required" }, present.join(","));
    assert.deepEqual(markers(), ["binding", ...present].sort());
  }
});

test("a plain file cannot stand in for a stage directory", t => {
  const { consent, reserve } = fixture(t);
  const { slot, store, markers } = reserve();
  writeFileSync(join(slot, "handoff"), "");
  assert.throws(() => store.reached(), { message: "Reconciliation required" });
  assert.throws(() => store.advance(consent.attempt, binding(consent), "verified"), { message: "Reconciliation required" });
  assert.deepEqual(markers(), ["binding", "handoff"]);
});
