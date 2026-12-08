import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { rehearse, type ConsumedConsent, type Reservation } from "../src/gate.js";
import { FixtureReservation } from "../src/reservation.js";
import { exactReturn, type Version } from "../src/transaction.js";
import { scenario } from "./scenario.synthetic.js";

function setup(t: TestContext, version: Version = "legacy", override: Partial<ConsumedConsent> = {}) {
  const s = scenario(version, override);
  t.after(s.clean);
  return s;
}

test("login is single use and bound to selected address, bytes and session window", t => {
  const s = setup(t);
  const auth = "Bearer " + s.token;
  assert.equal(s.session.authenticate(auth, 100)?.principalId, "person");
  assert.equal(s.session.authenticate(auth, 99), null);
  assert.equal(s.session.authenticate(auth, 200), null);
  assert.throws(() => s.session.complete(s.proof, s.signProof(s.proof)));
  const next = s.session.connect(s.account.address, 150);
  assert.equal(s.session.authenticate(auth, 100), null);
  assert.throws(() => s.session.complete(next, s.signProof(s.proof)));
  assert.throws(() => s.session.complete(next, s.signProof(next)));
});

test("recovery, reconnect and expiry fence old consent", async t => {
  for (const change of ["recovery", "disconnect", "expiry"]) {
    const s = setup(t);
    if (change === "expiry") s.state.now = 200;
    else {
      if (change === "recovery") s.session.recover();
      else s.session.disconnect();
      assert.equal(s.session.current(s.scope), false);
      s.session.beginConnection().select(s.wallet, s.account);
      const proof = s.session.connect(s.account.address, 300);
      assert.notEqual(s.session.complete(proof, s.signProof(proof)).scope.sessionId, s.scope.sessionId);
    }
    await assert.rejects(rehearse(s.host, s.store, s.unsigned));
    assert.equal(s.state.signs, 0);
  }
});

test("legacy and v0 hand off once across 100 workers and restart", async t => {
  for (const version of ["legacy", 0] as const) {
    const s = setup(t, version);
    s.host.dispatch = async wire => {
      assert.ok(existsSync(join(s.directory, "reserved", "dispatch")));
      exactReturn(s.unsigned, wire, s.c.address);
      s.state.dispatches++;
    };
    const results = await Promise.allSettled(Array.from({ length: 100 }, () =>
      rehearse(s.host, new FixtureReservation(s.directory, s.c), s.unsigned)));
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.deepEqual([s.state.signs, s.state.simulations, s.state.dispatches], [1,1,1]);
    assert.deepEqual(readdirSync(join(s.directory, "reserved")).sort(), ["binding","dispatch","handoff","simulation","verified"]);
    await assert.rejects(rehearse(s.host, new FixtureReservation(s.directory, s.c), s.unsigned));
  }
});

test("each missing wallet or account capability refuses before prompt", async t => {
  const changes = [
    (s: ReturnType<typeof setup>) => { delete s.wallet.features["solana:signTransaction"]; },
    (s: ReturnType<typeof setup>) => { s.feature.supportedTransactionVersions = [0]; },
    (s: ReturnType<typeof setup>) => { s.account.features = ["solana:signAndSendTransaction"]; },
    (s: ReturnType<typeof setup>) => { s.account.chains = []; },
    (s: ReturnType<typeof setup>) => { s.wallet.chains = []; },
    (s: ReturnType<typeof setup>) => { s.wallet.accounts = []; },
    (s: ReturnType<typeof setup>) => { s.host.selected = () => ({ wallet: { ...s.wallet }, account: s.account }); },
    (s: ReturnType<typeof setup>) => { s.account.publicKey = Buffer.alloc(32); },
  ];
  for (const change of changes) {
    const s = setup(t);
    change(s);
    await assert.rejects(rehearse(s.host, s.store, s.unsigned));
    assert.equal(s.state.signs, 0);
  }
});

test("consent digest, signer scope, time, height, genesis and SOL bounds fail closed", async t => {
  for (const override of [{ messageDigest: "unknown" }, { sessionId: "other" }, { principal: "other" },
    { operation: "" }, { issuedAt: 101 }, { expiresAt: 100 }, { lastValidHeight: 10n }, { genesis: "unknown" },
    { maxDebit: 94n }, { minReceipt: 91n }, { minReceipt: 0n }, { recipient: "other" }, { fee: -1n }]) {
    const s = setup(t, "legacy", override);
    await assert.rejects(rehearse(s.host, s.store, s.unsigned));
    assert.equal(s.state.signs, 0);
  }
  const s = setup(t);
  s.host.genesis = { async getGenesisHash() { return "unknown"; } };
  await assert.rejects(rehearse(s.host, s.store, s.unsigned));
  assert.equal(s.state.signs, 0);
});

test("lost acknowledgment at every stage permits only status lookup", async t => {
  for (const cut of ["handoff", "verified", "simulation", "dispatch"]) {
    const s = setup(t);
    const store: Reservation = { read: () => s.store.read(), advance(attempt, hash, stage) {
      s.store.advance(attempt, hash, stage);
      if (stage === cut) throw Error("Ambiguous commit");
    } };
    await assert.rejects(rehearse(s.host, store, s.unsigned));
    await assert.rejects(rehearse(s.host, s.store, s.unsigned));
    assert.equal(s.state.signs, cut === "handoff" ? 0 : 1);
    assert.equal(s.state.simulations, cut === "dispatch" ? 1 : 0);
    assert.equal(s.state.dispatches, 0);
  }
});

test("late wallet return, simulator mutation and unknown dispatch retain fence", async t => {
  for (const fault of ["logout", "expiry", "simulation", "dispatch"]) {
    const s = setup(t);
    const sign = s.feature.signTransaction;
    s.feature.signTransaction = async input => {
      const result = await sign(input);
      if (fault === "logout") s.session.disconnect();
      if (fault === "expiry") s.state.now = 130;
      return result;
    };
    s.host.simulate = async wire => { wire.fill(0); return fault !== "simulation"; };
    s.host.dispatch = async wire => {
      exactReturn(s.unsigned, wire, s.c.address);
      s.state.dispatches++;
      throw Error("Lost response");
    };
    await assert.rejects(rehearse(s.host, s.store, s.unsigned));
    await assert.rejects(rehearse(s.host, s.store, s.unsigned));
    assert.equal(s.state.signs, 1);
    assert.equal(s.state.dispatches, fault === "dispatch" ? 1 : 0);
  }
});

test("exact-return mutation property rejects every changed signed wire", async t => {
  const s = setup(t);
  const [reply] = await s.feature.signTransaction({ transaction: s.unsigned, account: s.account, chain: "solana:devnet" });
  const original = reply.signedTransaction;
  exactReturn(s.unsigned, original, s.c.address);
  for (const seed of [11,29,101,202,303,707,1337,20261203,8675309,2147483647]) {
    let n = seed;
    for (let i = 0; i < 1000; i++) {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
      const changed = Buffer.from(original);
      changed[n % changed.length] ^= 1 << (n >>> 29);
      assert.throws(() => exactReturn(s.unsigned, changed, s.c.address));
    }
  }
  for (const wrong of [original.slice(1), Buffer.concat([original, Buffer.alloc(1)]), s.unsigned])
    assert.throws(() => exactReturn(s.unsigned, wrong, s.c.address));
  assert.throws(() => exactReturn(s.unsigned, original, setup(t).c.address));
});

test("selected Wallet Standard host invalidates session on change and releases listener", async t => {
  const { connectExternal, embeddedWallet } = await import("../src/connection.js");
  const s = setup(t);
  let listener: (() => void) | undefined, disconnects = 0;
  const lifecycle = {
    "standard:connect": { async connect() { return { accounts: [s.account] }; } },
    "standard:events": { on(_event: "change", callback: () => void) { listener = callback; return () => { listener = undefined; }; } },
    "standard:disconnect": { async disconnect() { disconnects++; } },
  };
  const wallet = { ...s.wallet, features: { ...s.wallet.features, ...lifecycle } };
  for (const name of ["standard:connect","standard:events","standard:disconnect"] as const) {
    await assert.rejects(connectExternal({ ...wallet, features: { ...wallet.features, [name]: undefined } }, s.c.address, s.session));
  }
  const link = await connectExternal(wallet, s.c.address, s.session);
  assert.equal(link.selected().account, s.account);
  const proof = s.session.connect(s.c.address, 150);
  const login = s.session.complete(proof, s.signProof(proof));
  listener!();
  assert.throws(() => link.selected());
  assert.equal(s.session.current(login.scope), false);
  await link.close();
  assert.equal(disconnects, 1);
  assert.equal(listener, undefined);
  assert.throws(embeddedWallet);
});

test("unsigned input rejects a different message, version, account order or instruction", async t => {
  const s = setup(t);
  for (let i = 0; i < s.unsigned.length; i++) {
    const changed = Buffer.from(s.unsigned);
    changed[i] ^= 1;
    await assert.rejects(rehearse(s.host, s.store, changed));
  }
  assert.equal(s.state.signs, 0);
});

test("every corrupt wallet reply retains handoff and keeps signed data out of later stages", async t => {
  for (const fault of ["none", "many", "signature", "payer", "amount", "append", "refusal"]) {
    const s = setup(t);
    const sign = s.feature.signTransaction;
    s.feature.signTransaction = async input => {
      const [reply] = await sign(input);
      if (fault === "none") return [];
      if (fault === "many") return [reply, reply];
      if (fault === "refusal") throw Error("User declined");
      if (fault === "append") return [{ signedTransaction: Buffer.concat([reply.signedTransaction, Buffer.alloc(1)]) }];
      const wire = reply.signedTransaction;
      wire[fault === "signature" ? 1 : fault === "payer" ? 69 : wire.length - 1] ^= 1;
      return [reply];
    };
    await assert.rejects(rehearse(s.host, s.store, s.unsigned));
    assert.deepEqual(readdirSync(join(s.directory, "reserved")).sort(), ["binding", "handoff"]);
    assert.equal(s.state.simulations + s.state.dispatches, 0);
  }
});

test("observed clock rollback or replaced selection cannot revive a previous login", t => {
  const s = setup(t);
  s.state.now = 200;
  assert.equal(s.session.current(s.scope), false);
  s.state.now = 100;
  assert.equal(s.session.current(s.scope), false);
  assert.equal(s.session.authenticate("Bearer " + s.token, 100), null);
  const old = s.session.beginConnection();
  const next = s.session.beginConnection();
  assert.throws(() => old.select(s.wallet, s.account));
  next.select(s.wallet, s.account);
  old.invalidate();
  assert.ok(s.session.selected(s.wallet, s.account));
});

test("reservation binds every reviewed field on reopen, with no wire or signature in storage", t => {
  const s = setup(t);
  for (const difference of [{ consentId: "grant2" }, { attempt: "2" }, { quoteHash: s.c.reviewHash },
    { reviewHash: s.c.quoteHash }, { operation: "sweep" }, { fee: 0n }, { expiresAt: 131 }]) {
    const replacement = new FixtureReservation(s.directory, { ...s.c, ...difference });
    assert.throws(() => replacement.read());
  }
  assert.equal(readFileSync(join(s.directory, "reserved", "binding"), "utf8"), s.fingerprint);
});
