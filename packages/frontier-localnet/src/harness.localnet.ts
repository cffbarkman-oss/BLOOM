import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { generateTestSigner } from "@bark/frontier-gates/keys";
import { profile } from "@bark/frontier-gates/profile";
import { candidates, select, ToolchainUnavailable } from "./selection.js";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
// Agave's test validator has no RPC bind option: --bind-address covers gossip and TPU only,
// while JSON-RPC, PubSub and the faucet listen on every interface. The validator therefore
// runs in its own user and network namespace whose only interface is loopback. This relay
// runs inside that namespace, refuses any other interface, and carries JSON-RPC alone out
// over a Unix socket in the private session directory. PubSub and the faucet never leave it.
const isolated = `
const { execFileSync, spawn } = require("node:child_process");
const net = require("node:net"), os = require("node:os");
const [binary, socket, port, ...args] = process.argv.slice(1);
const refuse = code => { console.error("network isolation unavailable"); process.exit(code); };
try {
  execFileSync("ip", ["link", "set", "lo", "up"], { stdio: "ignore" });
  const links = Object.values(os.networkInterfaces()).flat();
  if (!links.length || links.some(link => !link.internal)) throw Error();
} catch { refuse(97); }
const validator = spawn(binary, args, { stdio: ["ignore", "ignore", "inherit"] });
validator.once("error", () => process.exit(96)).once("exit", code => process.exit(code ?? 1));
const orphaned = () => { validator.kill("SIGKILL"); process.exit(94); };
process.stdin.once("end", orphaned).once("error", orphaned).resume();
net.createServer(client => {
  const upstream = net.connect(Number(port), "127.0.0.1");
  const drop = () => { client.destroy(); upstream.destroy(); };
  client.on("error", drop).on("close", drop);
  upstream.on("error", drop).on("close", drop);
  client.pipe(upstream).pipe(client);
}).once("error", () => { validator.kill("SIGKILL"); refuse(95); }).listen(socket);
`;
function optIn() {
  if (process.env.BARK_LOCALNET !== "1") throw Error("Set BARK_LOCALNET=1 for the loopback fixture");
}
export { ToolchainUnavailable };
export function signer() { optIn(); return generateTestSigner(); }
const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const programDir = fileURLToPath(new URL("../../../../programs/bark-liquidity-controller/", import.meta.url));
function address(value: string) {
  if (typeof value !== "string" || value.length > 44 || decodeBase58(value).length !== 32)
    throw Error("Invalid fixture address");
  return value;
}
interface Account { address: string; owner: string; data: Buffer }
export function mint(pubkey: string, supply: bigint): Account {
  const data = Buffer.alloc(82);
  data.writeBigUInt64LE(supply, 36);
  data[45] = 1;
  return {address: pubkey, owner: tokenProgram, data};
}
export function token(pubkey: string, mint: string, owner: string, balance: bigint): Account {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(address(mint)));
  data.set(decodeBase58(address(owner)), 32);
  data.writeBigUInt64LE(balance, 64);
  data[108] = 1;
  return {address: pubkey, owner: tokenProgram, data};
}
interface Fixture { walletReceipt?: true; settlement?: true; accounts?: Account[]; controller?: {program: string; authority: string} }
const digest = (file: string) => createHash("sha256").update(readFileSync(file)).digest();
const receiptDir = fileURLToPath(new URL("../../../../programs/bark-wallet-receipt/", import.meta.url));
const settlementDir = fileURLToPath(new URL("../../../../programs/bark-settlement/", import.meta.url));
export const settlementFixtureId = (name: "controller" | "settlement") =>
  encodeBase58(createHash("sha256").update("bark.synthetic.localnet.v1/"+name).digest());
// Each loader flag accepts only its own freshly built repository ELF.
export function checkProgramArgs(args: string[], built?: string, pairedBuild?: string) {
  for (const [i, arg] of args.entries()) {
    if (arg !== "--bpf-program" && arg !== "--upgradeable-program") continue;
    const file = args[i+2];
    if (pairedBuild && file && realpathSync(file) === file &&
        /^run-[^/]+$/.test(relative(join(settlementDir,"dist"),pairedBuild)) &&
        ((arg === "--bpf-program" && args[i+1] === settlementFixtureId("settlement") &&
          file === join(pairedBuild,"settlement.localnet.so")) ||
         (arg === "--upgradeable-program" && args[i+1] === settlementFixtureId("controller") &&
          file === join(pairedBuild,"controller.localnet.so")))) continue;
    if (!built || file !== built || realpathSync(file) !== file ||
        !(arg === "--upgradeable-program"
          ? /^run-[^/]+\/controller\.localnet\.so$/.test(relative(join(programDir, "dist"), file))
          : /^run-[^/]+\/receipt\.localnet\.so$/.test(relative(join(receiptDir, "dist"), file)))) throw Error("Program outside controller build output");
  }
}
export interface LocalEvidence {
  synthetic: true; cluster: "localnet"; profile: "test"; genesis: string; validatorVersion: string; validatorSha256: string;
}
const commitment = {commitment: "confirmed"} as const;
const methods = ["getGenesisHash", "getHealth", "getSlot", "getBlockHeight", "getFeeForMessage", "isBlockhashValid", "getLatestBlockhash", "simulateTransaction",
  "sendTransaction", "getTransaction", "getSignatureStatuses", "getAccountInfo", "getMultipleAccounts", "requestAirdrop"] as const;
type Method = typeof methods[number];
interface Session {
  evidence: LocalEvidence;
  port: number;
  elf?: string;
  rpc(method: Method, params?: unknown[]): Promise<unknown>;
  confirm(signature: string, pubkey: string): Promise<LocalEvidence & {account: unknown}>;
  airdrop(pubkey: string, lamports: bigint): Promise<LocalEvidence & {account: unknown}>;
  stop(): Promise<void>;
  reset(): Promise<Session>;
}
async function launch(binary: string, fixture: Fixture, budget: Budget): Promise<Session> {
  let validatorVersion: string;
  try { validatorVersion = execFileSync(binary, ["--version"], {encoding:"utf8", timeout:3000, stdio:["ignore","pipe","ignore"]}).trim(); }
  catch (error) { throw new ToolchainUnavailable(["version probe failed"], absent(error) ? "missing" : "blocked"); }
  const validatorSha256 = digest(binary).toString("hex");
  const repo = fileURLToPath(new URL("../../../../", import.meta.url));
  const temp = realpathSync(tmpdir());
  if ((temp + "/").startsWith(repo)) throw Error("Validator ledger must be outside the repository");
  const dir = mkdtempSync(join(temp, "bark-localnet-"));
  const ledger = join(dir, "ledger");
  const inner = 8899; // Validator ports live in the private namespace and never collide with the host.
  let build: string | undefined;
  let terminate: (() => Promise<void>) | undefined, group: number | undefined; // The running build's or validator's.
  let unbind: (() => void) | undefined;
  let stopped = false;
  // SIGHUP stops the session like SIGINT and SIGTERM. An exit that skips stop() still kills the group (programs-006).
  const signals = Object.entries({SIGINT:130, SIGHUP:129, SIGTERM:143})
    .map(([event, code]) => [event, () => { void stop().then(() => process.exit(code)); }] as const);
  const listeners = [...signals, ["exit", () => { try { killGroup(group); } catch { /* The process exits anyway. */ } }] as const];
  for (const [event, listener] of listeners) process.once(event, listener);
  async function stop() {
    stopped = true;
    try { try { await terminate?.(); } finally { unbind?.(); } }
    finally {
      for (const [event, listener] of listeners) process.removeListener(event, listener);
      rmSync(dir, {recursive:true, force:true});
      if (build) rmSync(build, {recursive:true, force:true});
    }
  }
  try {
    const args = ["--quiet", "--ledger", ledger, "--bind-address", "127.0.0.1", "--rpc-port", String(inner),
      "--gossip-port", String(inner+3), "--faucet-port", String(inner+4), "--dynamic-port-range",
      (inner+10)+"-"+(inner+80), "--mint", encodeBase58(randomBytes(32))];
    let elf: string | undefined;
    if (fixture.settlement && fixture.controller?.program !== settlementFixtureId("controller"))
      throw Error("Settlement requires the pinned fixture controller");
    if (fixture.controller && fixture.walletReceipt) throw Error("Select one fixture program");
    if (fixture.controller || fixture.walletReceipt) {
      const source = fixture.settlement ? settlementDir : fixture.controller ? programDir : receiptDir;
      const out = join(source, "dist");
      mkdirSync(out, {recursive:true});
      if (realpathSync(out) !== out) throw Error("Controller build directory redirected");
      build = mkdtempSync(join(out, "run-"));
      await buildFixture(join(source, "build.localnet.sh"), build, budget.buildMs, (abort, pid) => { terminate = abort; group = pid; });
      if (fixture.controller) {
        elf = join(build, "controller.localnet.so");
        args.push("--upgradeable-program", address(fixture.controller.program), elf, address(fixture.controller.authority));
        if (fixture.settlement) args.push("--bpf-program",settlementFixtureId("settlement"),join(build,"settlement.localnet.so"));
      } else {
        elf = join(build, "receipt.localnet.so");
        args.push("--bpf-program", encodeBase58(digest(elf)), elf);
      }
    }
    for (const a of fixture.accounts ?? []) {
      const allowed = a.owner === tokenProgram && [82,165].includes(a.data.length) ||
        a.owner === "11111111111111111111111111111111" && a.data.length === 0 ||
        fixture.settlement && a.owner === settlementFixtureId("settlement") && a.data.length === 200 && a.data.every(byte => byte === 0) ||
        a.owner === fixture.controller?.program && a.data.length === 288 && a.data.every(byte => byte === 0);
      if (!allowed) throw Error("Unsupported genesis fixture");
      const file = join(dir, address(a.address)+".localnet.json");
      writeFileSync(file, JSON.stringify({synthetic:true, profile, cluster:"localnet", pubkey:a.address,
        account:{owner:address(a.owner), lamports:1_000_000_000, data:[a.data.toString("base64"),"base64"], executable:false,rentEpoch:0}}), {flag:"wx"});
      args.push("--account", a.address, file);
    }
    checkProgramArgs(args, elf, fixture.settlement ? build : undefined);
    const relay = join(dir, "rpc.sock");
    const child = spawn("unshare", ["--user", "--map-root-user", "--net", "--", process.execPath, "-e", isolated,
      "--", binary, relay, String(inner), ...args], {cwd:dir, detached:true, stdio:["pipe","ignore","pipe"],
      env:{HOME:dir, PATH:process.env.PATH}});
    // Watchdog: the relay kills the validator once its stdin ends, which happens whenever this
    // process exits, SIGKILL included. stop() still kills the whole group first.
    let diagnostics = "";
    child.stderr.on("data", chunk => { diagnostics = (diagnostics + chunk).slice(-4096); });
    let closed = false;
    const done = new Promise<void>(resolve => {
      child.once("error", () => { closed = true; diagnostics += "network isolation unavailable"; });
      child.once("close", () => { closed = true; resolve(); });
    });
    group = child.pid;
    terminate = async () => {
      // The group outlives its leader while the validator runs, so signal it even after the
      // relay has exited. A spawn failure has no group and never closes.
      if (child.pid) {
        killGroup(child.pid);
        await done;
      }
    };
    // The only host listener: JSON-RPC on 127.0.0.1, bound here and forwarded to the relay.
    // Each client is tied to its relay connection, so ending the namespace drops them all.
    const forward = createServer(client => {
      const upstream = connect(relay);
      const drop = () => { client.destroy(); upstream.destroy(); };
      client.on("error", drop).on("close", drop);
      upstream.on("error", drop).on("close", drop);
      client.pipe(upstream).pipe(client);
    });
    unbind = () => { if (forward.listening) forward.close(); };
    const port = await bindLoopback(forward, budget.ports);
    async function request(method: Method, params: unknown[] = [], timeout = budget.rpcMs) {
      if (stopped || closed) throw Error("Validator session closed");
      if (!methods.includes(method)) throw Error("Unsupported local RPC method");
      const response = await fetch("http://127.0.0.1:"+port, {method:"POST", redirect:"error",
        signal:AbortSignal.timeout(timeout), headers:{"content-type":"application/json"},
        body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
      const reply = await response.json();
      if (!response.ok || reply.error) throw Error(method+" failed ("+reply.error?.code+")");
      return reply.result;
    }
    const deadline = Date.now()+budget.readyMs;
    let ready = false;
    while (!closed && Date.now()<deadline) {
      try { ready = await request("getHealth", [], Math.min(1000, Math.max(1,deadline-Date.now()))) === "ok" && existsSync(join(ledger,"genesis.bin")); }
      catch { /* RPC may open after genesis is written. */ }
      if (ready) break;
      await delay(100);
    }
    if (!ready) {
      const log = join(ledger,"validator.log");
      if (existsSync(log)) diagnostics += readFileSync(log,"utf8").slice(-8192);
      const reason = diagnostics.match(/network isolation unavailable|io[_ -]?uring|seccomp|operation not permitted/i)?.[0];
      throw new ToolchainUnavailable([reason ?? (closed ? "validator exited ("+child.exitCode+")" : budget.readyMs/1000+"s readiness timeout")]);
    }
    const genesis = encodeBase58(digest(join(ledger, "genesis.bin")));
    const guard = () => requireCluster({getGenesisHash:() => request("getGenesisHash")}, "localnet", genesis);
    await guard();
    const evidence: LocalEvidence = {synthetic:true, cluster:"localnet", profile:"test", genesis, validatorVersion, validatorSha256};
    async function rpc(method: Method, params: unknown[] = []) { await guard(); return request(method, params); }
    async function confirm(signature: string, pubkey: string) {
      for (let i=0; i<Math.ceil(budget.confirmMs/100); i++) {
        const status = (await rpc("getSignatureStatuses", [[signature]])).value[0];
        if (status?.err) throw Error("Local transaction failed");
        if (["confirmed","finalized"].includes(status?.confirmationStatus)) {
          const account = (await rpc("getAccountInfo",[address(pubkey), {...commitment,encoding:"base64",minContextSlot:status.slot}])).value;
          if (!account) throw Error("Confirmed account absent");
          return { ...evidence, account };
        }
        await delay(100);
      }
      throw Error("Local confirmation timeout");
    }
    async function airdrop(pubkey: string, lamports: bigint) {
      if (lamports <= 0n || lamports > BigInt(Number.MAX_SAFE_INTEGER)) throw RangeError("Invalid local airdrop");
      return confirm(await rpc("requestAirdrop",[address(pubkey),Number(lamports),commitment]),pubkey);
    }
    return {evidence, port, elf, rpc, confirm, airdrop, stop, async reset(): Promise<Session> {
      if (stopped) throw Error("Validator session closed");
      await stop();
      return start(fixture, budget);
    }};
  } catch (error) { await stop(); throw error; }
}
export function start(fixture: Fixture = {}, options: Options = {}) {
  optIn();
  const budget = budgets(options);
  return reportLeftovers().then(() => select(candidates(), binary => launch(binary, fixture, budget)));
}
// CLAUDE-programs-006: launch() stops a session on SIGINT, SIGHUP (a closed terminal or a dropped
// SSH session) and SIGTERM. Any other exit of this process (process.exit, an uncaught error) skips
// stop(), so an exit hook kills the running build's or validator's process group synchronously;
// on SIGKILL the relay's stdin watchdog still ends the validator. Either way the session's folder
// stays behind, with the ledger and the Agave identity key files in it. A live session's relay
// answers on its rpc.sock; a refused connection means no process serves that folder any more.
// Each such folder is reported on stderr, to be removed once its process group has exited. A
// folder still in its fixture build, or of another user, has no socket this user can reach and
// is not reported. The check never fails start().
async function reportLeftovers() {
  let names: string[];
  const temp = realpathSync(tmpdir());
  try { names = readdirSync(temp).filter(name => name.startsWith("bark-localnet-")).sort(); }
  catch { return; }
  const leftover: string[] = [];
  for (const name of names) if (await refused(join(temp, name, "rpc.sock"))) leftover.push(join(temp, name));
  if (leftover.length) console.warn("localnet: " + leftover.length + " session folder(s) that no validator serves " +
    "any more; they may hold Agave identity key files. Remove each once its process group has exited:\n" + leftover.join("\n"));
}
function refused(socket: string) {
  return new Promise<boolean>(resolve => {
    const probe = connect(socket);
    const settle = (answer: boolean) => { probe.destroy(); resolve(answer); };
    probe.once("connect", () => settle(false)).once("error", error => settle((error as NodeJS.ErrnoException).code === "ECONNREFUSED"));
    probe.setTimeout(1000, () => settle(false));
  });
}
// A successful probe owns its live session. Call stop() in a finally block.
export const findValidator = start;

// Per-session budgets, in milliseconds. The RPC, readiness and confirmation defaults are the
// fixed values the harness always used (confirmation polls every 100 ms, so 10 s is 100 polls);
// a loaded or shared host may raise them. The fixture build had no limit and now stops after
// five minutes. `ports` lists host RPC ports to try in order instead of eight random ones.
interface Options { rpcMs?: number; readyMs?: number; confirmMs?: number; buildMs?: number; ports?: readonly number[] }
type Budget = ReturnType<typeof budgets>;
function budgets({rpcMs = 3000, readyMs = 30_000, confirmMs = 10_000, buildMs = 300_000, ports}: Options) {
  for (const [name, ms] of Object.entries({rpcMs, readyMs, confirmMs, buildMs}))
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > 3_600_000) throw RangeError("Invalid localnet budget: " + name);
  if (ports !== undefined && (!Array.isArray(ports) || !ports.length || ports.length > 64 ||
      ports.some(port => !Number.isSafeInteger(port) || port < 1024 || port > 65535))) throw RangeError("Invalid localnet ports");
  return {rpcMs, readyMs, confirmMs, buildMs, ports};
}
// A port another process holds (EADDRINUSE) moves on to the next candidate, a bounded number of
// times. Any other bind error, or running out of candidates, is a blocked toolchain.
async function bindLoopback(server: Server, choices = Array.from({length: 8}, () => randomInt(160, 500) * 100)) {
  for (const port of choices) {
    const code = await new Promise<string | undefined>(resolve => {
      const settle = (error?: NodeJS.ErrnoException) => {
        server.removeListener("error", settle).removeListener("listening", settle);
        resolve(error && (error.code ?? "unknown"));
      };
      server.once("error", settle).once("listening", settle).listen(port, "127.0.0.1");
    });
    if (code === undefined) return port;
    if (code !== "EADDRINUSE") throw new ToolchainUnavailable(["loopback RPC bind failed (" + code + ")"]);
  }
  throw new ToolchainUnavailable(["loopback RPC port unavailable after " + choices.length + " attempts"]);
}
// The build runs in its own process group, so a timeout also stops the compiler and linker. Its
// own group keeps a terminal's Ctrl-C from reaching it, so `setAbort` gets the group kill and the
// group's pid at spawn, and undefined once the build ends: launch() keeps them as `terminate` and
// `group`, so stop(), run by the SIGINT, SIGHUP and SIGTERM handlers too, ends a running build
// before it removes the build folder, and a hard exit kills it.
function buildFixture(script: string, out: string, ms: number, setAbort: (abort?: () => Promise<void>, pid?: number) => void) {
  const child = spawn("bash", [script, out], {detached:true, stdio:["ignore","ignore","inherit"]});
  let expired = false;
  const timer = setTimeout(() => { expired = true; killGroup(child.pid); }, ms);
  const done = new Promise<void>((resolve, reject) => {
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", code => {
      clearTimeout(timer);
      if (expired) reject(Error("Fixture program build exceeded " + ms + " ms"));
      else if (code === 0) resolve();
      else reject(Error("Fixture program build failed (" + (code ?? "signal") + ")"));
    });
  });
  setAbort(async () => { killGroup(child.pid); await done.catch(() => undefined); }, child.pid);
  return done.finally(() => setAbort(undefined));
}
function killGroup(pid: number | undefined) {
  if (!pid) return;
  try { process.kill(-pid, "SIGKILL"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
}
// A validator path that does not exist or cannot be executed is missing, not blocked.
function absent(error: unknown) {
  return ["ENOENT", "EACCES"].includes((error as NodeJS.ErrnoException)?.code ?? "");
}
