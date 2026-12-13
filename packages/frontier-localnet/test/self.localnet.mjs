import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { encodeBase58 } from "@bark/solana";
import { findValidator, signer, start, ToolchainUnavailable } from "@bark/frontier-localnet/test";

// Exit codes: 0 when every check passed; ToolchainUnavailable.exitCode (2) when no session could
// start because the validator toolchain is missing or blocked here, printed as
// "blocked: toolchain <kind>: <reasons>"; any other code is a failed check, including a toolchain
// refusal after a first session ran. `--probe` only starts and stops one session (see exitChecks).
const probeOnly = process.argv[2] === "--probe";
const harness = import.meta.resolve("@bark/frontier-localnet/test");
let session, ran = false;
try {
  if (!probeOnly) exitChecks();
  session = await findValidator();
  ran = true;
  if (!probeOnly) {
    const address = signer().publicKey;
    const first = session.evidence.genesis;
    const receipt = await session.airdrop(address, 1_000_000_000n);
    assert.equal(BigInt(receipt.account.lamports), 1_000_000_000n);
    const old = session;
    session = await session.reset();
    assert.notEqual(session.evidence.genesis, first);
    await assert.rejects(old.rpc("getGenesisHash"));
    assert.equal((await session.rpc("getAccountInfo",[address])).value,null);
    const evidence = session.evidence;
    await session.stop();
    session = undefined;
    await budgetChecks();
    await bindChecks();
    await orphanCheck();
    await buildCheck();
    console.log(JSON.stringify({...evidence, fundedGenesis:first, resetVerified:true,
      hardeningVerified:["typed-exit","budgets","bind-retry","orphan-watchdog","build-timeout","build-stop"]}));
  }
} catch (error) {
  if (ran || !(error instanceof ToolchainUnavailable)) throw error;
  console.error("blocked: toolchain", error.kind + ":", error.message);
  process.exitCode = ToolchainUnavailable.exitCode;
} finally {
  await session?.stop();
}

// Runs without a validator: invalid budgets are refused, and a missing or unusable toolchain
// exits with the toolchain code while an ordinary failure does not.
function exitChecks() {
  for (const options of [{rpcMs:0}, {readyMs:-1}, {confirmMs:1.5}, {buildMs:3_600_001}, {ports:[]}, {ports:[80]}, {ports:[65536]}])
    assert.throws(() => start({}, options), RangeError);
  const home = mkdtempSync(join(tmpdir(), "bark-localnet-exit-"));
  try {
    const probe = extra => spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--probe"], {encoding:"utf8", timeout:60_000,
      env:{HOME:home, PATH:home, BARK_FRONTIER_PROFILE:"test", BARK_LOCALNET:"1", ...extra}});
    const missing = probe({BARK_VALIDATOR_BIN:join(home, "absent")});
    assert.equal(missing.status, ToolchainUnavailable.exitCode, missing.stderr);
    assert.match(missing.stderr, /^blocked: toolchain missing: /m);
    const unusable = ["/usr/bin/false", "/bin/false"].find(file => existsSync(file));
    assert.ok(unusable, "no false(1) binary for the blocked case");
    const blocked = probe({BARK_VALIDATOR_BIN:unusable});
    assert.equal(blocked.status, ToolchainUnavailable.exitCode, blocked.stderr);
    assert.match(blocked.stderr, /^blocked: toolchain blocked: .*version probe failed/m);
    const failed = probe({BARK_LOCALNET:"0"});
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stderr, /Set BARK_LOCALNET=1/);
  } finally {
    rmSync(home, {recursive:true, force:true});
  }
}

// Confirmation polling and a hung RPC stop at the session's budgets, not the defaults (10 s, 3 s); a
// readiness budget that expires is a blocked toolchain that leaves no process behind.
async function budgetChecks() {
  const budgeted = await start({}, {rpcMs:1500, confirmMs:300});
  try {
    let begun = Date.now();
    await assert.rejects(budgeted.confirm(encodeBase58(randomBytes(64)), signer().publicKey), /Local confirmation timeout/);
    assert.ok(Date.now() - begun < 9000, "confirmation budget ignored");
    const [relay] = descendants(process.pid);
    const validator = relay ? descendants(relay) : [];
    assert.ok(validator.length, "relay and validator not found");
    // A stopped validator never answers; the genesis guard in front of every call fails closed
    // once the 1.5 s budget cuts its identity read.
    for (const pid of validator) process.kill(pid, "SIGSTOP");
    try {
      begun = Date.now();
      await assert.rejects(budgeted.rpc("getSlot"), {name:"ClusterNotAllowed"});
      const waited = Date.now() - begun;
      assert.ok(waited >= 1400 && waited < 2900, "RPC budget not applied (" + waited + " ms)");
    } finally {
      for (const pid of validator) process.kill(pid, "SIGCONT");
    }
  } finally {
    await budgeted.stop();
  }
  await assert.rejects(start({}, {readyMs:1}),
    error => error instanceof ToolchainUnavailable && error.kind === "blocked" && /0\.001s readiness timeout/.test(error.message));
  await until(() => !descendants(process.pid).length, "a timed-out validator outlived its session");
}

// A held host port is detected at bind time and the next candidate is used; running out of
// candidates is a blocked toolchain, not a 30 s readiness timeout.
async function bindChecks() {
  const held = await Promise.all([listen(), listen()]);
  try {
    const taken = held.map(server => server.address().port);
    const spare = await listen();
    const free = spare.address().port;
    await new Promise(resolve => spare.close(resolve));
    const retried = await start({}, {ports:[...taken, free]});
    try {
      assert.equal(retried.port, free);
      assert.equal(await retried.rpc("getHealth"), "ok");
    } finally {
      await retried.stop();
    }
    await assert.rejects(start({}, {ports:taken}), error => error instanceof ToolchainUnavailable &&
      error.kind === "blocked" && /loopback RPC port unavailable after 2 attempts/.test(error.message));
  } finally {
    for (const server of held) server.close();
  }
  await until(() => !descendants(process.pid).length, "a validator outlived a failed bind");
}

// A harness killed with SIGKILL runs no cleanup; the relay's stdin watchdog must still end the
// validator. The killed harness never removes its session folder (ledger, relay socket), so the
// check removes it, found from the relay's working directory, never by listing the shared tmp.
async function orphanCheck() {
  const holder = spawn(process.execPath, ["--input-type=module", "-e", "const session = await (await import(" +
    JSON.stringify(harness) + ")).start(); console.log(session.port); setInterval(() => {}, 1 << 30);"],
    {stdio:["ignore","pipe","inherit"]});
  let folder;
  try {
    assert.ok(Number(await firstLine(holder.stdout, 120_000)) > 0, "the holder reported no session");
    const tree = descendants(holder.pid);
    assert.ok(tree.length >= 2, "relay and validator not found");
    const cwd = readlinkSync("/proc/" + tree[0] + "/cwd"), prefix = join(realpathSync(tmpdir()), "bark-localnet-");
    assert.ok(cwd.startsWith(prefix) && !cwd.slice(prefix.length).includes("/"), "relay outside a session folder: " + cwd);
    folder = cwd;
    holder.kill("SIGKILL");
    await until(() => tree.every(pid => !alive(pid)), "the validator outlived its SIGKILLed harness", 20_000);
  } finally {
    holder.kill("SIGKILL");
    if (folder) rmSync(folder, {recursive:true, force:true});
  }
}

// A build over its budget is stopped and its output directory removed; no validator starts. A
// harness stopped by SIGTERM mid-build ends the build's whole process group too: the build has
// its own group, so nothing else would reach it. That holder's LLVM directory (SBF_LLVM_BIN, set
// in the holder itself) has a FIFO named clang, so the build waits in its pin check until killed.
async function buildCheck() {
  const out = fileURLToPath(new URL("../../../programs/bark-wallet-receipt/dist/", import.meta.url));
  const runs = () => existsSync(out) ? readdirSync(out).filter(name => name.startsWith("run-")) : [];
  const before = runs();
  await assert.rejects(start({walletReceipt:true}, {buildMs:1}), /Fixture program build exceeded 1 ms/);
  assert.deepEqual(runs(), before);
  assert.deepEqual(descendants(process.pid), []);
  const llvm = mkdtempSync(join(tmpdir(), "bark-localnet-llvm-"));
  let holder, tree = [];
  try {
    assert.equal(spawnSync("mkfifo", [join(llvm, "clang")]).status, 0, "mkfifo failed");
    holder = spawn(process.execPath, ["--input-type=module", "-e", "process.env.SBF_LLVM_BIN = process.argv[1]; (await import(" +
      JSON.stringify(harness) + ")).start({walletReceipt:true}).catch(error => { process.exitCode = 3; console.error(String(error)); });",
      llvm], {stdio:["ignore","ignore","inherit"]});
    const ended = () => holder.exitCode !== null || holder.signalCode !== null;
    await until(() => ended() || (tree = descendants(holder.pid)).some(pid => comm(pid) === "sha256sum"),
      "the build never reached its pin check", 60_000);
    assert.ok(!ended(), "the holder exited (" + (holder.exitCode ?? holder.signalCode) + ") before its build waited");
    holder.kill("SIGTERM");
    await until(ended, "the SIGTERMed holder did not exit", 20_000);
    assert.equal(holder.exitCode, 143);
    await until(() => tree.every(pid => !alive(pid)), "the build outlived its SIGTERMed harness");
    tree = [];
    assert.deepEqual(runs(), before);
  } finally {
    holder?.kill("SIGKILL");
    for (const pid of tree) try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
    rmSync(llvm, {recursive:true, force:true});
  }
}

function listen() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject).listen(0, "127.0.0.1", () => resolve(server));
  });
}
// Live (not zombie) processes below `root`, parents first, read from /proc.
function descendants(root) {
  const parents = [];
  for (const name of readdirSync("/proc").filter(entry => /^\d+$/.test(entry))) {
    const fields = stat(name);
    if (fields && fields[0] !== "Z") parents.push([Number(name), Number(fields[1])]);
  }
  const found = [];
  for (let level = [root]; level.length;) {
    level = parents.filter(([, parent]) => level.includes(parent)).map(([pid]) => pid);
    found.push(...level);
  }
  return found;
}
function comm(pid) {
  try {
    return readFileSync("/proc/" + pid + "/comm", "utf8").trim();
  } catch {
    return undefined;
  }
}
function alive(pid) {
  const fields = stat(String(pid));
  return Boolean(fields && fields[0] !== "Z");
}
// State and parent pid from /proc/<pid>/stat, or undefined once the process is gone.
function stat(pid) {
  try {
    const text = readFileSync("/proc/" + pid + "/stat", "utf8");
    return text.slice(text.lastIndexOf(")") + 2).split(" ");
  } catch {
    return undefined;
  }
}
async function until(check, message, ms = 10_000) {
  for (const end = Date.now() + ms; !check(); await delay(100)) if (Date.now() > end) assert.fail(message);
}
function firstLine(stream, ms) {
  return new Promise((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => reject(Error("no line within " + ms + " ms")), ms);
    stream.on("data", chunk => {
      text += chunk;
      if (text.includes("\n")) { clearTimeout(timer); resolve(text.slice(0, text.indexOf("\n"))); }
    });
    stream.once("end", () => { clearTimeout(timer); reject(Error("output ended without a line")); });
  });
}
