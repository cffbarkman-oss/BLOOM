import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import test from "node:test";
import {
  bindDevnetSignerTransport, createDevnetSignerSession,
  type DevnetBindingCluster, type DevnetPreview, type DevnetSignerSession, type DevnetTestKey, type DevnetUnsignedBinding,
} from "@bark/frontier-wallet/devnet-signer";
import { encodeBase58 } from "@bark/solana";
import { acceptedPreview } from "../src/devnet-signer-session.js";
import { digest, publicBytes } from "../src/proof.js";
import { devnetGenesis, fixtureBlockhash, type Version } from "../src/transaction.js";
import { transferCandidate } from "./scenario.synthetic.js";

const mainnetGenesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const testnetGenesis = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const refused = (reason: string) => ({ status: "refused", reason });

// Deterministic Ed25519 fixtures. The all-zero fill gives the payer that the test profile pins.
function fixtureKey(fill = 0) {
  const fixture = createPrivateKey({
    format: "der", type: "pkcs8",
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, fill)]),
  });
  const verifier = createPublicKey(fixture);
  const publicKey = encodeBase58(Buffer.from(verifier.export({ format: "jwk" }).x!, "base64url"));
  const prompts: Uint8Array[] = [];
  const key: DevnetTestKey = {
    kind: "devnet-test", publicKey,
    sign(bytes) {
      prompts.push(bytes);
      return sign(null, bytes, fixture);
    },
  };
  return { key, prompts, verifier };
}

// One endpoint plays the session's cluster and the later sender. It logs every call it receives.
class Endpoint {
  readonly calls: string[] = [];
  genesis: unknown = devnetGenesis;
  async getGenesisHash() { this.calls.push("getGenesisHash"); return this.genesis as string; }
  async isBlockhashValid() { this.calls.push("isBlockhashValid"); return true; }
  async observeFee() { this.calls.push("observeFee"); return 5_000n; }
  async sendAndConfirm() { this.calls.push("sendAndConfirm"); return "unknown" as const; }
}

function rehearsal(version: Version = "legacy", amount = 1n) {
  const signer = fixtureKey();
  const { message, unsigned } = transferCandidate(version, publicBytes(signer.key.publicKey), fixtureBlockhash, amount);
  const preview: DevnetPreview = {
    chain: "solana:devnet", message, recentHashHex: fixtureBlockhash, networkFeeLamports: 5_000n,
  };
  const endpoint = new Endpoint();
  return { ...signer, message, unsigned, preview, endpoint, session: createDevnetSignerSession(preview, endpoint) };
}

async function bound(...args: Parameters<typeof bindDevnetSignerTransport>): Promise<DevnetUnsignedBinding> {
  const result = await bindDevnetSignerTransport(...args);
  assert.equal(result.status, "bound");
  return result as DevnetUnsignedBinding;
}

test("the package subpath binds a legacy or v0 preview without signing or sending", async () => {
  for (const version of ["legacy", 0] as const) {
    const { message, unsigned, endpoint, session, key, prompts, verifier } = rehearsal(version);
    const binding = await bound(unsigned, session, endpoint);
    const { unsignedTransaction, ...facts } = binding;
    assert.deepEqual(facts, {
      status: "bound", signed: false, chain: "solana:devnet", payer: key.publicKey,
      recentHashHex: fixtureBlockhash, messageDigest: digest(message),
    });
    assert.ok(Object.isFrozen(binding));
    assert.ok(unsigned.equals(unsignedTransaction()));
    assert.deepEqual(endpoint.calls, ["getGenesisHash"]);
    assert.equal(prompts.length, 0);

    // Each caller gets its own bytes, so no caller can change what was bound.
    unsignedTransaction().fill(0xff);
    assert.ok(unsigned.equals(unsignedTransaction()));

    // Binding spends nothing. The same session still signs these bytes. The binding itself stays unsigned.
    await bound(unsigned, session, endpoint);
    const signature = await session.sign(unsignedTransaction().subarray(65), key);
    assert.ok(verify(null, message, verifier, signature));
    assert.equal(unsignedTransaction().subarray(1, 65).some(Boolean), false);
    assert.equal(endpoint.calls.includes("sendAndConfirm"), false);
  }
});

test("the root stays free of runtime exports and the subpath adds exactly two functions", async () => {
  assert.deepEqual(Object.keys(await import("@bark/frontier-wallet")), []);
  assert.deepEqual(Object.keys(await import("@bark/frontier-wallet/devnet-signer")).sort(),
    ["bindDevnetSignerTransport", "createDevnetSignerSession"]);
});

test("only the devnet genesis binds", async () => {
  const { unsigned, session, endpoint, prompts } = rehearsal();
  for (const genesis of [mainnetGenesis, testnetGenesis, encodeBase58(new Uint8Array(32)), devnetGenesis.slice(1),
    devnetGenesis + " ", "devnet", "", null, undefined, 1, [devnetGenesis]]) {
    const other = new Endpoint();
    other.genesis = genesis;
    assert.deepEqual(await bindDevnetSignerTransport(unsigned, session, other), refused("cluster"));
    assert.deepEqual(other.calls, ["getGenesisHash"]);
  }
  const unusable: unknown[] = [undefined, null, {}, devnetGenesis, { getGenesisHash: devnetGenesis },
    { getGenesisHash() { throw Error("endpoint credential"); } },
    { async getGenesisHash() { throw Error("endpoint credential"); } },
    { get getGenesisHash() { throw Error("endpoint credential"); } }];
  for (const missing of unusable) {
    const result = await bindDevnetSignerTransport(unsigned, session, missing as DevnetBindingCluster);
    assert.deepEqual(result, refused("cluster"));
    assert.ok(Object.isFrozen(result));
  }
  // A refused endpoint does not spend the session.
  await bound(unsigned, session, endpoint);
  assert.equal(prompts.length, 0);
});

test("a silent endpoint is refused at the deadline and late devnet evidence is ignored", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { unsigned, session } = rehearsal();
  let seen: AbortSignal | undefined;
  const late = bindDevnetSignerTransport(unsigned, session, {
    getGenesisHash(signal) {
      seen = signal;
      return new Promise(resolve => signal.addEventListener("abort", () => resolve(devnetGenesis)));
    },
  });
  t.mock.timers.tick(29_999);
  assert.equal(seen?.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(seen?.aborted, true);
  assert.deepEqual(await late, refused("cluster"));

  // A prompt answer clears the timer.
  let prompt: AbortSignal | undefined;
  await bound(unsigned, session, { async getGenesisHash(signal) { prompt = signal; return devnetGenesis; } });
  t.mock.timers.tick(60_000);
  assert.equal(prompt?.aborted, false);
});

test("every changed message byte is refused before any network read", async () => {
  for (const version of ["legacy", 0] as const) {
    const { unsigned, session, endpoint } = rehearsal(version);
    const refuse = async (bytes: Uint8Array, reason = "preview") =>
      assert.deepEqual(await bindDevnetSignerTransport(bytes, session, endpoint), refused(reason));
    for (let i = 65; i < unsigned.length; i++) {
      const changed = new Uint8Array(unsigned);
      changed[i] ^= 1;
      await refuse(changed);
    }
    await refuse(unsigned.subarray(0, -1));
    await refuse(unsigned.subarray(65));
    await refuse(Buffer.concat([unsigned, Uint8Array.of(0)]));
    await refuse(new Uint8Array());
    assert.deepEqual(endpoint.calls, []);
  }
});

test("a valid transfer with a different payer, blockhash, amount or version is refused", async () => {
  const { unsigned, session, endpoint, key } = rehearsal();
  const payer = publicBytes(key.publicKey);
  const others = [
    transferCandidate("legacy", publicBytes(fixtureKey(1).key.publicKey), fixtureBlockhash, 1n),
    transferCandidate("legacy", payer, digest("another synthetic blockhash"), 1n),
    transferCandidate("legacy", payer, fixtureBlockhash, 2n),
    transferCandidate(0, payer, fixtureBlockhash, 1n),
  ];
  for (const other of others) {
    assert.deepEqual(await bindDevnetSignerTransport(other.unsigned, session, endpoint), refused("preview"));
  }
  assert.deepEqual(endpoint.calls, []);
  await bound(unsigned, session, endpoint);
});

test("anything but one empty signature slot is refused as already signed or malformed", async () => {
  const { unsigned, message, session, endpoint, key } = rehearsal();
  const refuse = async (input: unknown, reason: string) =>
    assert.deepEqual(await bindDevnetSignerTransport(input as Uint8Array, session, endpoint), refused(reason));
  for (let i = 1; i < 65; i++) {
    const marked = new Uint8Array(unsigned);
    marked[i] = 1;
    await refuse(marked, "transaction");
  }
  for (const count of [0, 2, 0x81]) {
    const miscounted = new Uint8Array(unsigned);
    miscounted[0] = count;
    await refuse(miscounted, "transaction");
  }
  const signed = new Uint8Array(unsigned);
  signed.set(await key.sign(message), 1);
  await refuse(signed, "transaction");
  await refuse(Buffer.concat([Uint8Array.of(2), new Uint8Array(128), message]), "preview");
  for (const input of [undefined, null, "", [...unsigned], { length: unsigned.length }, new DataView(new ArrayBuffer(8)),
    new Uint8Array(unsigned).buffer, new Uint8ClampedArray(unsigned), new Proxy(unsigned, {})]) {
    await refuse(input, "transaction");
  }
  assert.deepEqual(endpoint.calls, []);
});

test("a shadowed length neither hides extra bytes nor is ever read", async () => {
  const { unsigned, session, endpoint } = rehearsal();
  let reads = 0;
  const shadow = (bytes: Uint8Array, claim: number) =>
    Object.defineProperty(bytes, "length", { get() { reads++; return claim; } });
  const extended = shadow(new Uint8Array([...unsigned, 0]), unsigned.length);
  assert.deepEqual(await bindDevnetSignerTransport(extended, session, endpoint), refused("preview"));
  const binding = await bound(shadow(new Uint8Array(unsigned), 0), session, endpoint);
  assert.ok(unsigned.equals(binding.unsignedTransaction()));
  assert.equal(reads, 0);
});

test("an oversized input is refused before it is copied", async t => {
  const { session, endpoint } = rehearsal();
  const copy = t.mock.method(Buffer, "concat");
  const oversized = new Uint8Array(16 * 1024 * 1024);
  assert.deepEqual(await bindDevnetSignerTransport(oversized, session, endpoint), refused("preview"));
  assert.equal(copy.mock.callCount(), 0);
  assert.deepEqual(endpoint.calls, []);
});

test("only the session object itself can vouch for its preview", async () => {
  const { unsigned, message, session, endpoint, key, prompts } = rehearsal();
  // @ts-expect-error A signing function alone is not a devnet signer session.
  const typed: DevnetSignerSession = { sign: session.sign };
  const [marker] = Object.getOwnPropertySymbols(session);
  assert.ok(marker);
  const answer = Reflect.get(session, marker);
  const forged = { payer: key.publicKey, message, recentHashHex: fixtureBlockhash };
  const impostors: unknown[] = [undefined, null, 1, "session", {}, typed, { ...session }, { ...session, sign: key.sign },
    Object.create(session), new Proxy(session, {}), new Proxy({}, { get() { throw Error("impostor"); } }),
    { sign: session.sign, [marker]: answer }, { [marker]: () => forged }, { [marker]() { answer(); return forged; } }];
  for (const impostor of impostors) {
    assert.deepEqual(await bindDevnetSignerTransport(unsigned, impostor as DevnetSignerSession, endpoint),
      refused("session"));
  }
  assert.deepEqual(endpoint.calls, []);
  assert.equal(prompts.length, 0);
  // An answer left over from a direct call cannot vouch for another object.
  answer();
  assert.deepEqual(await bindDevnetSignerTransport(unsigned, {} as DevnetSignerSession, endpoint), refused("session"));
  await bound(unsigned, session, endpoint);
});

test("one session never vouches for the preview of another", async () => {
  const first = rehearsal("legacy", 1n), second = rehearsal("legacy", 2n);
  assert.deepEqual(await bindDevnetSignerTransport(first.unsigned, second.session, second.endpoint), refused("preview"));
  assert.deepEqual(await bindDevnetSignerTransport(second.unsigned, first.session, first.endpoint), refused("preview"));
  await bound(first.unsigned, first.session, first.endpoint);
  await bound(second.unsigned, second.session, second.endpoint);
});

test("a production key cannot open, bind or sign", async () => {
  const { unsigned, message, preview, session, endpoint, key, prompts } = rehearsal();
  const production = fixtureKey(1);
  const foreign = transferCandidate("legacy", publicBytes(production.key.publicKey), fixtureBlockhash, 1n);
  assert.throws(() => createDevnetSignerSession({ ...preview, message: foreign.message }, endpoint),
    { message: "Devnet preview refused" });
  assert.deepEqual(await bindDevnetSignerTransport(foreign.unsigned, session, endpoint), refused("preview"));
  for (const candidate of [production.key, { ...production.key, kind: "production" }, { ...key, kind: "production" }]) {
    const fresh = createDevnetSignerSession(preview, endpoint);
    await bound(unsigned, fresh, endpoint);
    await assert.rejects(fresh.sign(message, candidate as DevnetTestKey), { message: "Devnet signer refused" });
  }
  assert.equal(prompts.length, 0);
  assert.equal(production.prompts.length, 0);
});

test("a spent session is refused, also when signing starts during the genesis read", async () => {
  const { unsigned, message, preview, endpoint, session, key } = rehearsal();
  let signing: Promise<Uint8Array> | undefined;
  const racing = await bindDevnetSignerTransport(unsigned, session, {
    async getGenesisHash() {
      signing = session.sign(message, key);
      return devnetGenesis;
    },
  });
  assert.deepEqual(racing, refused("session"));
  assert.equal((await signing!).length, 64);

  // An answer taken before signing must not outlive the preview.
  const direct = createDevnetSignerSession(preview, endpoint);
  const [marker] = Object.getOwnPropertySymbols(direct);
  Reflect.get(direct, marker)();
  await direct.sign(message, key);
  const reads = endpoint.calls.length;
  for (const spent of [direct, session]) {
    assert.deepEqual(await bindDevnetSignerTransport(unsigned, spent, endpoint), refused("session"));
  }

  // A failed attempt spends the preview too.
  const failed = createDevnetSignerSession(preview, endpoint);
  await assert.rejects(failed.sign(message.subarray(1), key), { message: "Preview message changed" });
  assert.deepEqual(await bindDevnetSignerTransport(unsigned, failed, endpoint), refused("session"));
  assert.equal(endpoint.calls.length, reads);
});

test("caller changes during the genesis read never reach the binding or the session", async () => {
  const { unsigned, message, preview, session, endpoint, key, verifier } = rehearsal();
  const candidate = new Uint8Array(unsigned);
  const original = new Uint8Array(message);
  const outcome = bindDevnetSignerTransport(candidate, session, endpoint);
  candidate.fill(0xff);
  preview.message.fill(0xff);
  acceptedPreview(session)!.message.fill(0xff);
  const result = await outcome;
  assert.equal(result.status, "bound");
  const bytes = (result as DevnetUnsignedBinding).unsignedTransaction();
  assert.deepEqual(bytes, new Uint8Array(Buffer.concat([Uint8Array.of(1), new Uint8Array(64), original])));
  assert.ok(verify(null, original, verifier, await session.sign(bytes.subarray(65), key)));
});

test("the devnet profile binds the pinned wallet and the localnet profile opens no session", () => {
  const url = new URL("../src/devnet-signer-transport-bind.js", import.meta.url).href;
  const script = `
    import assert from "node:assert/strict";
    const [url, fixture, mainnet] = process.argv.slice(1);
    const { bindDevnetSignerTransport, createDevnetSignerSession } = await import(url);
    const { publicBytes } = await import(new URL("./proof.js", url));
    const { devnetGenesis } = await import(new URL("./transaction.js", url));
    const { transferCandidate } = await import(new URL("../test/scenario.synthetic.js", url));
    const pinned = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv";
    const recentHashHex = "ab".repeat(32);
    const endpoint = genesis => ({ async getGenesisHash() { return genesis; } });
    const open = payer => {
      const { message, unsigned } = transferCandidate(0, publicBytes(payer), recentHashHex, 1n);
      return { unsigned, session: createDevnetSignerSession(
        { chain: "solana:devnet", message, recentHashHex, networkFeeLamports: 5_000n }, endpoint(devnetGenesis)) };
    };
    if (process.argv[4] === "localnet") {
      assert.throws(() => open(pinned), { name: "OwnerDecisionPending" });
    } else {
      assert.throws(() => open(fixture), { message: "Devnet preview refused" });
      const { unsigned, session } = open(pinned);
      const binding = await bindDevnetSignerTransport(unsigned, session, endpoint(devnetGenesis));
      assert.equal(binding.status, "bound");
      assert.equal(binding.payer, pinned);
      assert.equal(binding.recentHashHex, recentHashHex);
      assert.ok(unsigned.equals(binding.unsignedTransaction()));
      assert.deepEqual(await bindDevnetSignerTransport(unsigned, session, endpoint(mainnet)),
        { status: "refused", reason: "cluster" });
    }
    console.log("checked " + process.argv[4]);
  `;
  const run = (name: string) => spawnSync(process.execPath,
    ["--input-type=module", "-e", script, url, fixtureKey().key.publicKey, mainnetGenesis, name],
    { encoding: "utf8", timeout: 60_000, env: { BARK_FRONTIER_PROFILE: name } });
  for (const name of ["devnet", "localnet"]) {
    const child = run(name);
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout, "checked " + name + "\n");
  }
});
