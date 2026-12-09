// CLAUDE-execution-002 (same code as CLAUDE-gates-docs-001): scripts/validator-send.mjs signed and
// sent to any --url without establishing which cluster it is, and scripts/verify-chain.mjs
// forwarded its --url to it. Both must now refuse anything but a literal loopback endpoint whose
// genesis hash is the operator's localnet pin, before a key is read, created or funded.
//
// Every "cluster" here is a loopback fake. Payers are random throwaway bytes in a temp directory
// or do not exist. No network beyond 127.0.0.1, no real key and no funds are involved.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { encodeBase58 } from "../../packages/solana/dist/src/index.js";

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET_GENESIS = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
// A synthetic genesis hash: what a private test validator would report.
const LOCAL_GENESIS = encodeBase58(randomBytes(32));
const root = fileURLToPath(new URL("../../", import.meta.url));

// The scripts run as an operator would run them: an explicit localnet profile, and not as a
// node:test worker.
const { NODE_TEST_CONTEXT: _worker, ...inherited } = process.env;
const baseEnv = { ...inherited, BARK_FRONTIER_PROFILE: "localnet" };

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), "bark-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A loopback JSON-RPC fake. `genesis` is a hash, or a function of how often it has been asked. */
async function fakeRpc(t, genesis, { redirectSendTo } = {}) {
  const methods = [];
  let asked = 0;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const { method } = JSON.parse(body);
      methods.push(method);
      if (method === "sendTransaction" && redirectSendTo) {
        res.writeHead(307, { location: redirectSendTo });
        res.end();
        return;
      }
      const results = {
        getGenesisHash: method !== "getGenesisHash" ? null : typeof genesis === "function" ? genesis(asked++) : genesis,
        getLatestBlockhash: { value: { blockhash: "11111111111111111111111111111112" } },
        sendTransaction: "SYNTHETIC-signature",
        // Report a failure so the script stops right after the send.
        getSignatureStatuses: { value: [{ confirmationStatus: "confirmed", err: "SYNTHETIC" }] },
      };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: results[method] ?? null }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address();
  return { methods, port, url: "http://127.0.0.1:" + port };
}

function runScript(script, args, { env = {}, cwd = root } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(root, script), ...args], {
      cwd, env: { ...baseEnv, ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

function throwawayPayer(dir) {
  const payer = join(dir, "throwaway.synthetic.json");
  writeFileSync(payer, JSON.stringify([...randomBytes(32)]));
  return payer;
}

test("CLAUDE-execution-002: the write path refuses to send to a mainnet-identified RPC", async (t) => {
  const rpc = await fakeRpc(t, MAINNET_GENESIS);
  const payer = throwawayPayer(temp(t));

  // Even an operator who pinned the mainnet hash gets no further than the identity check.
  const child = await runScript("scripts/validator-send.mjs", ["--url", rpc.url, "--payer", payer, "--genesis", MAINNET_GENESIS]);

  assert.ok(rpc.methods.length > 0, "the script never contacted the fake RPC");
  assert.equal(rpc.methods.filter((m) => m === "sendTransaction").length, 0,
    "a signed transaction was sent to a mainnet-identified RPC; calls: " + rpc.methods.join(","));
  assert.equal(child.code, 2);
  assert.match(child.err, /^refused: /);
});

test("CLAUDE-execution-002: a public or unpinned cluster is refused before the payer key is read", async (t) => {
  const missing = join(temp(t), "no-such-payer.json");
  for (const [reported, pinned] of [
    [MAINNET_GENESIS, MAINNET_GENESIS], [MAINNET_GENESIS, LOCAL_GENESIS],
    [DEVNET_GENESIS, DEVNET_GENESIS], [TESTNET_GENESIS, TESTNET_GENESIS],
    // A private cluster, but not the one the operator pinned.
    [encodeBase58(randomBytes(32)), LOCAL_GENESIS],
    // Not a genesis hash at all.
    ["", LOCAL_GENESIS], [null, LOCAL_GENESIS], ["not-base58-0OIl", "not-base58-0OIl"],
  ]) {
    const rpc = await fakeRpc(t, reported);
    const child = await runScript("scripts/validator-send.mjs", ["--url", rpc.url, "--payer", missing, "--genesis", pinned]);
    // A key read before the check would have failed on the missing file without asking the RPC.
    assert.deepEqual(rpc.methods, ["getGenesisHash"], String(reported));
    assert.equal(child.code, 2, child.err);
    assert.match(child.err, /^refused: /);
  }
});

test("CLAUDE-execution-002: no pin, or anything but a literal loopback address, is refused without a request", async (t) => {
  const rpc = await fakeRpc(t, LOCAL_GENESIS);
  const payer = throwawayPayer(temp(t));
  const port = rpc.port;
  for (const args of [
    ["--url", rpc.url],
    ["--url", rpc.url, "--genesis"],
    ["--genesis", LOCAL_GENESIS, "--url"],
    ...[
      "http://localhost:" + port,
      "https://127.0.0.1:" + port,
      "http://127.0.0.1:" + port + "/forward",
      "http://127.0.0.1:" + port + "?upstream=rpc.example.invalid",
      "http://operator:secret@127.0.0.1:" + port,
      "http://127.0.0.1:" + port + "@rpc.example.invalid",
      "http://127.0.0.1.example.invalid:" + port,
      "http://2130706433:" + port,
      "http://127.1:" + port,
      "http://0.0.0.0:" + port,
      "http://192.168.0.10:8899",
      "https://rpc.example.invalid",
      " http://127.0.0.1:" + port,
      "http://127.0.0.1:" + port + "\nhttp://rpc.example.invalid",
    ].map((url) => ["--url", url, "--genesis", LOCAL_GENESIS]),
  ]) {
    // --payer goes first so that a flag left without a value stays without one.
    const child = await runScript("scripts/validator-send.mjs", ["--payer", payer, ...args]);
    assert.equal(child.code, 2, args.join(" "));
    assert.match(child.err, /^refused: /, args.join(" "));
  }
  assert.deepEqual(rpc.methods, []);
});

test("CLAUDE-execution-002: the pinned local cluster is admitted, and asked again just before the send", async (t) => {
  const dir = temp(t);
  for (const url of [(rpc) => rpc.url, (rpc) => rpc.url + "/"]) {
    const rpc = await fakeRpc(t, LOCAL_GENESIS);
    const child = await runScript("scripts/validator-send.mjs", ["--url", url(rpc), "--payer", throwawayPayer(dir), "--genesis", LOCAL_GENESIS]);
    assert.deepEqual(rpc.methods,
      ["getGenesisHash", "getLatestBlockhash", "getGenesisHash", "sendTransaction", "getSignatureStatuses"]);
    // The fake reports a failed transaction, so this is the script's own failure, not a refusal.
    assert.equal(child.code, 1, child.err);
  }

  // With the pin satisfied, the only thing left to fail is the key file: it is read after the check.
  const rpc = await fakeRpc(t, LOCAL_GENESIS);
  const child = await runScript("scripts/validator-send.mjs", ["--url", rpc.url, "--payer", join(dir, "absent.json"), "--genesis", LOCAL_GENESIS]);
  assert.deepEqual(rpc.methods, ["getGenesisHash"]);
  assert.equal(child.code, 1);
  assert.match(child.err, /ENOENT/);
});

test("CLAUDE-execution-002: a cluster that changes identity after the first check receives nothing", async (t) => {
  const rpc = await fakeRpc(t, (asked) => asked === 0 ? LOCAL_GENESIS : MAINNET_GENESIS);
  const child = await runScript("scripts/validator-send.mjs", ["--url", rpc.url, "--payer", throwawayPayer(temp(t)), "--genesis", LOCAL_GENESIS]);
  assert.deepEqual(rpc.methods, ["getGenesisHash", "getLatestBlockhash", "getGenesisHash"]);
  assert.equal(child.code, 2);
});

test("CLAUDE-execution-002: a redirect cannot carry the signed transaction to another host", async (t) => {
  const elsewhere = [];
  const other = createServer((req, res) => {
    elsewhere.push(req.method + " " + req.url);
    req.resume();
    req.on("end", () => res.end("{}"));
  });
  other.listen(0, "127.0.0.1");
  await once(other, "listening");
  t.after(() => { other.closeAllConnections(); other.close(); });

  const rpc = await fakeRpc(t, LOCAL_GENESIS, { redirectSendTo: "http://127.0.0.1:" + other.address().port + "/" });
  const child = await runScript("scripts/validator-send.mjs", ["--url", rpc.url, "--payer", throwawayPayer(temp(t)), "--genesis", LOCAL_GENESIS]);
  assert.equal(rpc.methods.at(-1), "sendTransaction");
  assert.deepEqual(elsewhere, []);
  assert.notEqual(child.code, 0);
});

test("CLAUDE-execution-002: a devnet profile is not admitted to the local write path", async (t) => {
  const rpc = await fakeRpc(t, LOCAL_GENESIS);
  const child = await runScript("scripts/validator-send.mjs",
    ["--url", rpc.url, "--payer", throwawayPayer(temp(t)), "--genesis", LOCAL_GENESIS], { env: { BARK_FRONTIER_PROFILE: "devnet" } });
  assert.equal(rpc.methods.includes("sendTransaction"), false);
  assert.equal(child.code, 2);
});

// verify-chain.mjs drives the Solana CLI and writes its evidence under the directory it is run
// from. Each run gets a scratch root, so a wrapper that wrongly carried on could not overwrite the
// repository's evidence file, and stand-in tools that record how they were called and answer
// `genesis-hash` with FAKE_GENESIS, so the wrapper's order of operations can be observed.
function scratchRoot(t) {
  const dir = temp(t);
  mkdirSync(join(dir, "docs/evidence"), { recursive: true });
  symlinkSync(join(root, "scripts"), join(dir, "scripts"));
  return { dir, evidence: join(dir, "docs/evidence/write-path-latest.json"), ...fakeToolchain(dir) };
}

function fakeToolchain(dir) {
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "calls.log");
  const tool = (name) => {
    const file = join(bin, name);
    writeFileSync(file, "#!/bin/sh\necho \"" + name + " $*\" >> \"$FAKE_LOG\"\n" +
      "case \"$*\" in *genesis-hash*) echo \"$FAKE_GENESIS\";; esac\nexit 0\n");
    chmodSync(file, 0o755);
  };
  tool("solana");
  tool("solana-keygen");
  const calls = () => existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];
  // HOME points at the temp directory so an installed toolchain cannot be picked up instead.
  return { calls, env: { HOME: dir, FAKE_LOG: log, PATH: bin + ":" + process.env.PATH } };
}

test("CLAUDE-execution-002: verify-chain creates no key and asks for no airdrop until the cluster is the pinned one", async (t) => {
  // Refused on the arguments alone: no command runs at all.
  for (const args of [
    ["--url", "http://127.0.0.1:8899"],
    ["--url", "http://localhost:8899", "--genesis", LOCAL_GENESIS],
    ["--url", "https://rpc.example.invalid", "--genesis", LOCAL_GENESIS],
  ]) {
    const scratch = scratchRoot(t);
    const payer = join(scratch.dir, "payer.synthetic.json");
    const child = await runScript("scripts/verify-chain.mjs", ["--payer", payer, ...args], { cwd: scratch.dir, env: scratch.env });
    assert.equal(child.code, 2, args.join(" "));
    assert.match(child.err, /^refused: /);
    assert.deepEqual(scratch.calls(), []);
    assert.equal(existsSync(payer), false);
    assert.equal(existsSync(scratch.evidence), false);
  }

  // Refused on identity: the validator is asked what it is, and nothing else happens.
  for (const [reported, pinned] of [
    [MAINNET_GENESIS, MAINNET_GENESIS], [DEVNET_GENESIS, DEVNET_GENESIS], [TESTNET_GENESIS, TESTNET_GENESIS],
    [MAINNET_GENESIS, LOCAL_GENESIS], [encodeBase58(randomBytes(32)), LOCAL_GENESIS], ["", LOCAL_GENESIS],
  ]) {
    const scratch = scratchRoot(t);
    const payer = join(scratch.dir, "payer.synthetic.json");
    const child = await runScript("scripts/verify-chain.mjs", ["--url", "http://127.0.0.1:8899", "--payer", payer, "--genesis", pinned],
      { cwd: scratch.dir, env: { ...scratch.env, FAKE_GENESIS: reported } });
    assert.equal(child.code, 2, child.err);
    assert.match(child.err, /^refused: /);
    assert.deepEqual(scratch.calls(), ["solana -u http://127.0.0.1:8899 cluster-version", "solana -u http://127.0.0.1:8899 genesis-hash"]);
    assert.equal(existsSync(payer), false);
    assert.equal(existsSync(scratch.evidence), false);
  }
});

test("CLAUDE-execution-002: verify-chain passes the pin on, so the send script makes its own check", async (t) => {
  const scratch = scratchRoot(t);
  const rpc = await fakeRpc(t, LOCAL_GENESIS);
  const payer = throwawayPayer(scratch.dir);

  const child = await runScript("scripts/verify-chain.mjs", ["--url", rpc.url, "--payer", payer, "--genesis", LOCAL_GENESIS],
    { cwd: scratch.dir, env: { ...scratch.env, FAKE_GENESIS: LOCAL_GENESIS } });

  assert.deepEqual(scratch.calls().map((call) => call.split(" ").slice(3).join(" ")),
    ["cluster-version", "genesis-hash", "airdrop 5 " + payer]);
  assert.deepEqual(rpc.methods,
    ["getGenesisHash", "getLatestBlockhash", "getGenesisHash", "sendTransaction", "getSignatureStatuses"]);
  // The fake transaction fails, and the wrapper records that rather than a pass.
  assert.equal(child.code, 1, child.err);
  assert.equal(JSON.parse(readFileSync(scratch.evidence, "utf8")).ok, false);
});
