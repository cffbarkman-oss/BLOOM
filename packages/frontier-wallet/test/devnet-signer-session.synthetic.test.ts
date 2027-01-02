import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ClusterNotAllowed } from "@bark/frontier-gates/cluster";
import { encodeBase58 } from "@bark/solana";
import {
  createDevnetSignerSession, type DevnetTestKey, type DevnetPreview,
} from "../src/devnet-signer-session.js";
import { publicBytes } from "../src/proof.js";
import { devnetGenesis, fixtureBlockhash, type Version } from "../src/transaction.js";
import { transferCandidate } from "./scenario.synthetic.js";

// Public, deterministic Ed25519 test vector with a zero-filled synthetic seed.
// Only this fixture handles the key. Its caller gets a signing capability.
function fixtureKey(fill = 0) {
  const fixture = createPrivateKey({
    format: "der", type: "pkcs8",
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, fill)]),
  });
  const verifier = createPublicKey(fixture);
  const publicKey = encodeBase58(Buffer.from(verifier.export({ format: "jwk" }).x!, "base64url"));
  const calls: Uint8Array[] = [];
  const key: DevnetTestKey = {
    kind: "devnet-test", publicKey,
    sign(bytes) {
      calls.push(bytes);
      return sign(null, bytes, fixture);
    },
  };
  return { key, calls, verifier };
}

function rehearsal(version: Version = "legacy", amount = 1n) {
  const signer = fixtureKey();
  const { message, unsigned } = transferCandidate(version, publicBytes(signer.key.publicKey), fixtureBlockhash, amount);
  const preview: DevnetPreview = {
    chain: "solana:devnet", message, recentHashHex: fixtureBlockhash, networkFeeLamports: 5_000n,
  };
  const quoted = Buffer.from(message);
  const cluster = {
    async getGenesisHash() { return devnetGenesis; },
    async isBlockhashValid(hex: string) { return hex === fixtureBlockhash; },
    async observeFee(bytes: Uint8Array) { return quoted.equals(bytes) ? 5_000n : null; },
  };
  return { ...signer, message, unsigned, preview, cluster };
}

test("devnet signs only the previewed legacy or v0 message", async () => {
  for (const version of ["legacy", 0] as const) {
    const { message, unsigned, preview, cluster, key, verifier, calls } = rehearsal(version);
    let sends = 0;
    const host = { ...cluster, sendTransaction() { sends++; } };
    const session = createDevnetSignerSession(preview, host);
    const candidate = new Uint8Array(message);
    const signature = await session.sign(candidate, key);
    assert.equal(calls.length, 1);
    assert.notEqual(calls[0].buffer, candidate.buffer);
    assert.ok(message.equals(calls[0]));
    assert.equal(signature.length, 64);
    assert.ok(verify(null, message, verifier, signature));
    assert.equal(verify(null, unsigned, verifier, signature), false);
    assert.deepEqual(Object.keys(session), ["sign"]);
    assert.equal(sends, 0);
  }
});

test("mainnet, testnet and unknown genesis never touch the key", async () => {
  const { preview, cluster, message, key } = rehearsal();
  let reads = 0, checks = 0;
  const guarded = new Proxy(key, { get() { reads++; throw Error("unexpected key access"); } });
  const mainnet = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  const testnet = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
  for (const hash of [mainnet, testnet, encodeBase58(new Uint8Array(32)), "", "devnet", null, undefined]) {
    const session = createDevnetSignerSession(preview, {
      ...cluster,
      async getGenesisHash() {
        if (hash === undefined) throw Error("provider details");
        return hash as string;
      },
      async isBlockhashValid() { checks++; return true; },
    });
    await assert.rejects(session.sign(message, guarded), ClusterNotAllowed);
  }
  for (const chain of ["solana:mainnet", "solana:localnet", "devnet", undefined]) {
    assert.throws(() => createDevnetSignerSession({ ...preview, chain } as DevnetPreview, cluster), /preview/i);
  }
  assert.equal(checks, 0);
  assert.equal(reads, 0);
});

test("missing blockhash evidence or a cluster switch blocks key access", async () => {
  const { preview, cluster, message, key } = rehearsal();
  let reads = 0;
  const guarded = new Proxy(key, { get() { reads++; throw Error("unexpected key access"); } });
  for (const answer of [false, null, 1, "true", undefined]) {
    const session = createDevnetSignerSession(preview, {
      ...cluster,
      async isBlockhashValid() {
        if (answer === undefined) throw Error("provider details");
        return answer as boolean;
      },
    });
    await assert.rejects(session.sign(message, guarded), { message: "Devnet blockhash unavailable" });
  }
  let genesis = devnetGenesis;
  const switched = createDevnetSignerSession(preview, {
    ...cluster,
    async getGenesisHash() { return genesis; },
    async isBlockhashValid() { genesis = "unknown"; return true; },
  });
  await assert.rejects(switched.sign(message, guarded), ClusterNotAllowed);
  assert.equal(reads, 0);
});

test("every changed byte, truncation or extension fails before signing", async () => {
  for (const version of ["legacy", 0] as const) {
    const { preview, cluster, message, key, calls } = rehearsal(version);
    const refuse = (bytes: Uint8Array) =>
      assert.rejects(createDevnetSignerSession(preview, cluster).sign(bytes, key), /message/i);
    for (let i = 0; i < message.length; i++) {
      const changed = new Uint8Array(message);
      changed[i] ^= 1;
      await refuse(changed);
    }
    await refuse(message.subarray(1));
    await refuse(Buffer.concat([message, Uint8Array.of(0)]));
    const extended = new Uint8Array([...message, 0]);
    Object.defineProperty(extended, "length", { value: message.length });
    await refuse(extended);
    await refuse([...message] as unknown as Uint8Array);
    const session = createDevnetSignerSession(preview, cluster);
    message[36] ^= 1;
    await assert.rejects(session.sign(message, key), /message/i);
    assert.equal(calls.length, 0);
  }
});

test("the preview requires a qualified transfer from the pinned payer", () => {
  const { preview, cluster, message } = rehearsal();
  const foreign = transferCandidate("legacy", publicBytes(fixtureKey(1).key.publicKey), fixtureBlockhash, 1n);
  const oversized = new Uint8Array(1233);
  let lengthReads = 0;
  Object.defineProperty(oversized, "length", { get() { lengthReads++; return message.length; } });
  for (const invalid of [foreign.message, new Uint8Array(), oversized,
    rehearsal("legacy", 0n).message, rehearsal(0, 499_995_001n).message,
    rehearsal("legacy", (1n << 64n) - 1n).message, [...message], null]) {
    assert.throws(() => createDevnetSignerSession({ ...preview, message: invalid as Uint8Array }, cluster), /preview/i);
  }
  assert.equal(lengthReads, 0);
  const malformed = new Uint8Array(message);
  malformed[132] = 2;
  assert.throws(() => createDevnetSignerSession({ ...preview, message: malformed }, cluster), /preview/i);
  assert.throws(() => createDevnetSignerSession({ ...preview, recentHashHex: "ab".repeat(32) }, cluster), /preview/i);
});

test("a test label alone cannot authorize a different key", async () => {
  const { preview, cluster, message, key, calls } = rehearsal();
  const other = fixtureKey(1);
  for (const invalid of [other.key, { ...key, kind: "mainnet" }, { ...key, kind: undefined },
    { ...key, publicKey: undefined }, { ...key, sign: undefined }, new Uint8Array(64), null]) {
    const session = createDevnetSignerSession(preview, cluster);
    await assert.rejects(session.sign(message, invalid as DevnetTestKey), /signer/i);
  }
  assert.equal(calls.length, 0);
  assert.equal(other.calls.length, 0);
});

test("wrong signatures, changed signer inputs and wallet errors stay private", async () => {
  const { preview, cluster, message, key } = rehearsal();
  const other = fixtureKey(1);
  const refused = { message: "Devnet signer refused" };
  for (const sign of [
    () => new Uint8Array(63), () => new Uint8Array(65), () => new Uint8Array(64),
    () => new Array(64).fill(0), () => undefined,
    (bytes: Uint8Array) => other.key.sign(bytes),
    (bytes: Uint8Array) => { bytes[36] ^= 1; return key.sign(bytes); },
    () => { throw Error("wallet details"); },
    async () => { throw Error("wallet details"); },
  ]) {
    const session = createDevnetSignerSession(preview, cluster);
    await assert.rejects(session.sign(message, { ...key, sign } as DevnetTestKey), refused);
    await assert.rejects(session.sign(message, key), /consumed/);
  }
  const unavailable = new Proxy(key, { get() { throw Error("wallet details"); } });
  await assert.rejects(createDevnetSignerSession(preview, cluster).sign(message, unavailable), refused);
});

test("unknown or changed network fees block signing", async () => {
  const { preview, cluster, message, key, calls } = rehearsal();
  for (const invalid of [-1n, 5000, "5000", undefined, null]) {
    assert.throws(() => createDevnetSignerSession({ ...preview, networkFeeLamports: invalid as bigint }, cluster), /preview/i);
  }
  for (const observed of [4_999n, 5_001n, 5000, null, undefined]) {
    const session = createDevnetSignerSession(preview, { ...cluster, async observeFee() {
      if (observed === undefined) throw Error("provider details");
      return observed as bigint | null;
    } });
    await assert.rejects(session.sign(message, key), { message: "Devnet network fee unconfirmed" });
  }
  assert.equal(calls.length, 0);
});

test("the debit cap includes network fees and approval is single-use", async () => {
  const { preview, cluster, message, calls, key, verifier } = rehearsal(0, 499_995_000n);
  const session = createDevnetSignerSession(preview, cluster);
  let reply: Uint8Array;
  const first = session.sign(message, { ...key, async sign(bytes) {
    reply = await key.sign(bytes);
    return reply;
  } });
  await assert.rejects(session.sign(message, key), /consumed/);
  const signature = await first;
  reply!.fill(0);
  assert.ok(verify(null, message, verifier, signature));
  assert.equal(signature.buffer.byteLength, 64);
  await assert.rejects(session.sign(message, key), /consumed/);
  assert.equal(calls.length, 1);
});

test("a mutation during the cluster read cancels signing", async () => {
  const { preview, cluster, message, key, calls } = rehearsal();
  const session = createDevnetSignerSession(preview, cluster);
  const outcome = session.sign(message, key);
  message[142] ^= 1;
  await assert.rejects(outcome, /message/i);
  assert.equal(calls.length, 0);
});

test("a change during wallet approval withholds the signature", async () => {
  const { preview, cluster, message, key, calls } = rehearsal();
  const session = createDevnetSignerSession(preview, cluster);
  const outcome = session.sign(message, { ...key, async sign(bytes) {
    const reply = await key.sign(bytes);
    message[36] ^= 1;
    return reply;
  } });
  await assert.rejects(outcome, /message/i);
  assert.equal(calls.length, 1);
});

test("the devnet profile opens no session without a wallet that the approved plan names", () => {
  const url = new URL("../src/devnet-signer-session.js", import.meta.url).href;
  const script = `
    import assert from "node:assert/strict";
    const [url, ...payers] = process.argv.slice(1);
    const { createDevnetSignerSession } = await import(url);
    const { publicBytes } = await import(new URL("./proof.js", url));
    const { transferCandidate } = await import(new URL("../test/scenario.synthetic.js", url));
    const recentHashHex = "ab".repeat(32);
    const unused = new Proxy({}, { get() { throw Error("the cluster was read"); } });
    for (const payer of payers) {
      const preview = { chain: "solana:devnet", recentHashHex, networkFeeLamports: 5_000n,
        message: transferCandidate(0, publicBytes(payer), recentHashHex, 1n).message };
      const like = { address: payer, opened: {}, requireUnchanged() {}, budget() {}, async reserve() {}, requireReserved() {}, signed() {}, async settle() {} };
      for (const wallet of [undefined, null, like, Object.freeze({ ...like }), payer])
        assert.throws(() => createDevnetSignerSession(preview, unused, wallet), { message: "Devnet wallet binding required" });
    }
    console.log("checked " + payers.length);
  `;
  // The old pinned wallet has no way in any more, and neither has the offline fixture.
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, url, "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv",
    fixtureKey().key.publicKey], { encoding: "utf8", timeout: 60_000, env: { BARK_FRONTIER_PROFILE: "devnet" } });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, "checked 2\n");
});

test("a bound wallet is the only payer, and its budget is stored before its key is used", t => {
  // In a process of its own, because the key path comes from its environment. The "key file" is a text.
  const base = [realpathSync(tmpdir()), "/tmp"].find(at => (statSync(at).mode & 0o022) === 0 || (statSync(at).mode & 0o1000) !== 0);
  assert.ok(base, "no temporary directory here is safe from other users");
  const root = realpathSync(mkdtempSync(join(base, "bark-bound-session-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ["bin", "keys", "home", "states"]) mkdirSync(join(root, name), { mode: 0o700 });
  const path = join(root, "keys", "wallet.json");
  writeFileSync(path, "synthetic text, not a key", { mode: 0o600 });
  writeFileSync(join(root, "bin", "solana-keygen"), "#!/bin/sh\necho '" + fixtureKey(5).key.publicKey + "'\n", { mode: 0o700 });
  const script = `
    import assert from "node:assert/strict";
    import { createHash, createPrivateKey, sign } from "node:crypto";
    import fs, { readdirSync, rmSync } from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    import { join } from "node:path";
    const [url, gates, root, path, address, fixture] = process.argv.slice(1);
    const { openDevnetWalletForTest } = await import(new URL("./keys.js", gates));
    const { WALLET_PLAN_SCHEMA, WALLET_TERMS } = await import(new URL("./devnet-wallet-binding.js", gates));
    const { bindDevnetSignerTransport, createDevnetSignerSession } = await import(url);
    const { publicBytes, verifies } = await import(new URL("./proof.js", url));
    const { devnetGenesis, fixtureBlockhash } = await import(new URL("./transaction.js", url));
    const { transferCandidate } = await import(new URL("../test/scenario.synthetic.js", url));
    const { encodeBase58 } = await import("@bark/solana");
    const secret = createPrivateKey({ format: "der", type: "pkcs8",
      key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, 5)]) });
    // Every slot has one block, apart from the first 300.
    const history = [], now = { slot: 950 }, quoted = [];
    const land = (signature, change, paid) => {
      const before = history.at(-1)?.after ?? 0n;
      history.push({ signature, slot: ++now.slot, err: null, paid, before, after: before + change });
    };
    const cluster = {
      async getGenesisHash() { return devnetGenesis; },
      async isBlockhashValid() { return true; },
      async observeFee() { return 5_000n; },
      async readWallet() { return { slot: now.slot, balance: history.at(-1)?.after ?? 0n, history: [...history] }; },
      async readBlockhash() { return { valid: true, blockHeight: now.slot - 300, slot: now.slot }; },
      async readFee(message) { quoted.push(Buffer.from(message)); return 5_000n; },
      async readOutcome(query) {
        const row = history.find(one => one.signature === query.signature);
        return { ...query, blockHeight: now.slot - 300, slot: now.slot, statusSlot: now.slot, chain: await cluster.readWallet(),
          status: query.signature === null ? undefined : row ? { slot: row.slot, confirmations: null, confirmationStatus: "finalized", err: null } : null };
      },
    };
    const settle = () => wallet.settle(wallet.budget().reservation);
    const plan = Buffer.from(JSON.stringify({ schema: WALLET_PLAN_SCHEMA, wallet: { ...WALLET_TERMS, address } }, null, 2) + "\\n");
    const open = () => openDevnetWalletForTest(plan, path, cluster, join(root, "bin"),
      createHash("sha256").update(plan).digest("hex"), join(root, "home", "budgets"), join(root, "states"));
    await open();
    land(encodeBase58(new Uint8Array(64).fill(1)), 4_000_000_000n, false);
    const wallet = await open();
    const transfer = (amount, payer = address) => {
      const { message, unsigned } = transferCandidate(0, publicBytes(payer), fixtureBlockhash, amount);
      return { message, unsigned, preview: { chain: "solana:devnet", message, recentHashHex: fixtureBlockhash, networkFeeLamports: 5_000n } };
    };
    const start = ({ preview }) => createDevnetSignerSession(preview, cluster, wallet);
    let prompts = 0, seen;
    const key = { kind: "devnet-test", publicKey: address, sign(bytes) { prompts++; seen = wallet.budget(); return sign(null, bytes, secret); } };

    for (const fake of [{ ...wallet }, new Proxy(wallet, {}), Object.create(wallet), null])
      assert.throws(() => createDevnetSignerSession(transfer(1n).preview, cluster, fake), { message: "Devnet wallet binding required" });
    assert.throws(() => start(transfer(1n, fixture)), { message: "Devnet preview refused" }, "another payer");
    const half = transfer(499_995_000n);
    await assert.rejects(start(half).sign(half.message, { ...key, publicKey: fixture }), { message: "Devnet signer refused" });
    assert.deepEqual([prompts, wallet.budget().transactions], [0, 0], "another key reserves nothing");

    // The case of the review: the caller's own endpoint confirms a fee that is too low, so the debit seems to fit in 0.5 SOL. The wallet asks for itself.
    for (const [amount, networkFeeLamports] of [[499_999_999n, 1n], [499_995_001n, 4_999n]]) {
      const cheap = transfer(amount), session = createDevnetSignerSession({ ...cheap.preview, networkFeeLamports }, { ...cluster, observeFee: async () => networkFeeLamports }, wallet);
      await assert.rejects(session.sign(cheap.message, key), { name: "DevnetWalletRefused", message: "The network and priority fee are not what devnet quotes for this message" });
      assert.ok(quoted.at(-1).equals(cheap.message), "the quote is for the message that would be signed");
    }
    assert.throws(() => start(transfer(499_995_001n)), { message: "Devnet preview refused" }, "with the real fee it is one lamport too much");
    assert.deepEqual([prompts, wallet.budget().transactions], [0, 0], "nothing is reserved for a wrong fee");

    // The reservation of exactly 0.5 SOL is stored when the key is asked. No outcome is known yet.
    const first = start(half);
    assert.equal((await bindDevnetSignerTransport(half.unsigned, first, cluster)).payer, address);
    const signature = await first.sign(half.message, key);
    assert.ok(verifies(address, half.message, signature));
    const { reservation } = wallet.budget();
    assert.deepEqual(seen, { funded: true, spent: 500_000_000n, transactions: 1, pending: true, reservation });
    const stopped = () => assert.rejects(start(half).sign(half.message, key), /^DevnetWalletRefused: Outcome unknown\\. Don't retry\\./);
    await stopped();
    // A verdict without proof settles nothing, so the key is not asked again.
    for (const word of ["not-executed", "executed", "landed-failed", undefined]) await assert.rejects(wallet.settle(word), { name: "DevnetWalletRefused" });
    await assert.rejects(settle(), /The transaction can still land/);
    await stopped();
    assert.equal(prompts, 1);

    // A wallet error after the reservation keeps it, and the next session stays blocked.
    land(encodeBase58(signature), -500_000_000n, true);
    assert.equal(await settle(), "executed");
    await assert.rejects(start(half).sign(half.message, { ...key, sign() { throw Error("wallet details"); } }), { message: "Devnet signer refused" });
    const second = wallet.budget();
    assert.deepEqual(second, { funded: true, spent: 1_000_000_000n, transactions: 2, pending: true, reservation: second.reservation });
    assert.notEqual(second.reservation, reservation, "the same message again is another reservation");
    await stopped();
    // The failed signer may have kept a signature. Only the end of the message's life settles this.
    await assert.rejects(settle(), /The transaction can still land/);
    now.slot += 151; // One block more than the message can wait.
    assert.equal(await settle(), "not-executed");

    // 0.2 SOL is left of 1.2 SOL. One lamport more never reaches the key; exactly the rest does.
    const over = transfer(199_995_001n), rest = transfer(199_995_000n);
    await assert.rejects(start(over).sign(over.message, key), /cumulative spending limit/);
    assert.equal(prompts, 1);
    await start(rest).sign(rest.message, key);
    assert.deepEqual([prompts, seen.spent], [2, 1_200_000_000n]);

    // Without its last record the budget looks unused. The key is not asked, and no signature leaves.
    now.slot += 151;
    assert.equal(await settle(), "not-executed");
    const records = join(root, "home", "budgets", address), latest = join(root, "states", address + ".json");
    const last = join(records, readdirSync(records).sort().at(-1)), text = fs.readFileSync(last);
    rmSync(last);
    await assert.rejects(start(rest).sign(rest.message, key), { name: "DevnetWalletRefused", message: /latest state disagree/ });
    assert.equal(prompts, 2);
    fs.writeFileSync(last, text, { mode: 0o600 });
    console.log("checked");
    if (last !== undefined) await lostBeforeKey();

    /** The reservation is on disk in both places. Then, before the session goes on, one of them loses it. The key must not be asked. */
    async function lostBeforeKey() {
      const { closeSync, openSync } = fs, tiny = transfer(1n);
      for (const lose of ["the record", "the latest state", "all records"]) {
        const room = join(root, lose.replaceAll(" ", "-")), home = join(room, "home"), states = join(room, "states");
        for (const one of [room, home, states]) fs.mkdirSync(one, { mode: 0o700 });
        history.length = 0;
        const again = () => openDevnetWalletForTest(plan, path, cluster, join(root, "bin"), createHash("sha256").update(plan).digest("hex"), join(home, "budgets"), states);
        await again();
        land(encodeBase58(new Uint8Array(64).fill(1)), 4_000_000_000n, false);
        const other = await again(), store = join(home, "budgets", address), file = join(store, "002.json");
        let stored, asked = 0, final;
        // The sync of the directory with the latest state is the last write of a reservation.
        fs.openSync = (at, ...rest) => { const fd = openSync(at, ...rest); if (at === states) final = fd; return fd; };
        fs.closeSync = fd => {
          closeSync(fd);
          if (fd !== final) return;
          final = undefined;
          stored = other.budget();
          queueMicrotask(() => rmSync({ "the record": file, "the latest state": join(states, address + ".json"), "all records": store }[lose], { recursive: true }));
        };
        syncBuiltinESMExports();
        const session = createDevnetSignerSession(tiny.preview, cluster, other);
        await assert.rejects(session.sign(tiny.message, { ...key, sign(bytes) { asked++; return key.sign(bytes); } }), { name: "DevnetWalletRefused", message: /^The wallet budget / }, lose);
        Object.assign(fs, { closeSync, openSync });
        syncBuiltinESMExports();
        assert.deepEqual([stored.pending, stored.transactions, stored.spent, asked], [true, 1, 5_001n, 0], lose + ": it was stored, and no signer was called");
        await assert.rejects(again(), { name: "DevnetWalletRefused" }, lose);
      }
      console.log("checked");
    }
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script,
    new URL("../src/devnet-signer-transport-bind.js", import.meta.url).href, import.meta.resolve("@bark/frontier-gates/keys"),
    root, path, fixtureKey(5).key.publicKey, fixtureKey().key.publicKey],
  { encoding: "utf8", timeout: 60_000, env: { BARK_FRONTIER_PROFILE: "test", BARK_DEVNET_KEYPAIR: path } });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, "checked\nchecked\n");
});
