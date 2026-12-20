import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PumpLaunchWatcher, type LaunchWatcherOptions } from "../src/watch.js";
import { PUMP_PROGRAM_ID } from "../src/programs.js";
import { LAUNCH_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

const CREATE_DATA = "Program data: " + Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex").toString("base64");
// Captured event bytes in a synthetic pump invocation: only pump-attributed data is a launch.
const LOGS = syntheticPumpTrace.frame("Program log: Instruction: CreateV2", CREATE_DATA);
// A local validator's websocket. These tests call handle() directly, so no socket is ever opened.
const ENDPOINT = "ws://127.0.0.1:8900";

// Mainnet-read gating checks run the built CLI and the research scripts as child processes with an
// empty environment. The preload records every fetch and websocket target on stderr and never touches
// the network: a fetch gets a JSON-RPC error, which neither the CLI client nor the scripts retry.
const CLI = fileURLToPath(new URL("../../../cli/dist/src/main.js", import.meta.url));
const scriptPath = (name: string): string => fileURLToPath(new URL("../../../../scripts/" + name + ".mjs", import.meta.url));
const RESEARCH_SCRIPTS = ["sample-pump-launches", "sample-launchlab", "sample-launchpads", "score-signals",
  "score-holders", "score-combined", "score-authorities", "score-owner-count"];
const ADDRESS = PUMP_PROGRAM_ID.toBase58();
const MAINNET_RPC = "https://api.mainnet-beta.solana.com";
const PROBE = "data:text/javascript;base64," + Buffer.from([
  "const note = (line) => process.stderr.write('probe ' + line + String.fromCharCode(10));",
  "globalThis.fetch = async (input, init) => {",
  "  note('fetch ' + String(input) + ' ' + String(init?.body ?? ''));",
  "  const id = JSON.parse(String(init?.body ?? '{}')).id ?? null;",
  "  return Response.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'offline probe' } });",
  "};",
  "globalThis.WebSocket = class {",
  "  constructor(url) { note('socket ' + String(url)); this.onopen = this.onmessage = this.onerror = this.onclose = null; }",
  "  send() {}",
  "  close() {}",
  "};",
].join(String.fromCharCode(10))).toString("base64");

function probeRun(args: string[], env: Record<string, string>): { status: number | null; stderr: string; probes: string[] } {
  const result = spawnSync(process.execPath, ["--import", PROBE, ...args], { cwd: tmpdir(), encoding: "utf8", timeout: 30_000, env });
  assert.ifError(result.error);
  return { status: result.status, stderr: result.stderr, probes: result.stderr.split(String.fromCharCode(10)).filter((line) => line.startsWith("probe ")) };
}

test("decodes a live launch from a log batch", async (t) => {
  const launches: string[] = [];
  const watcher = new PumpLaunchWatcher({
    url: ENDPOINT,
    onLaunch: (launch) => launches.push(launch.symbol + ":" + launch.mint.toBase58()),
  });

  const launch = watcher.handle(LAUNCH_CAPTURE.signature, LOGS, null, LAUNCH_CAPTURE.slot);

  assert.ok(launch !== null);
  assert.equal(launch.symbol, "79");
  assert.equal(launch.slot, LAUNCH_CAPTURE.slot);
  assert.equal(launches.length, 1);

  // Mainnet reads need the explicit BARK_MAINNET_READ=1 opt-in (CLAUDE-decoders-013, CLAUDE-web-embed-cli-003,
  // CLAUDE-gates-docs-004; owner Q8, 7 Dec 2026 and Q21, 10 Dec 2026). Subtests here keep the test count.
  await t.test("a watcher without an endpoint is refused before any socket exists", () => {
    let sockets = 0;
    for (const url of [undefined, ""]) {
      const options = { url, onLaunch: () => {}, socketFactory: () => { sockets += 1; throw new Error("no socket expected"); } };
      assert.throws(() => new PumpLaunchWatcher(options as unknown as LaunchWatcherOptions), /explicit websocket endpoint/);
    }
    assert.equal(sockets, 0);
  });

  await t.test("the CLI reads devnet by default and refuses any other host without the opt-in", () => {
    const fallback = probeRun([CLI, "curve", ADDRESS], {});
    assert.equal(fallback.status, 1, fallback.stderr);
    assert.ok(fallback.probes.length > 0, fallback.stderr);
    assert.ok(fallback.probes.every((line) => line.startsWith("probe fetch https://api.devnet.solana.com ")), fallback.stderr);

    const refusals: Array<[string[], Record<string, string>]> = [
      [[CLI, "curve", ADDRESS, "--rpc", MAINNET_RPC], {}],
      [[CLI, "curve", ADDRESS], { SOLANA_RPC_URL: "https://rpc.provider.example" }],
      [[CLI, "watch", "--seconds", "0.05", "--rpc", MAINNET_RPC], {}],
      [[CLI, "alerts", "from", ADDRESS, "--rpc", MAINNET_RPC], {}],
      ...["", "0", "true", " 1"].map((flag): [string[], Record<string, string>] =>
        [[CLI, "curve", ADDRESS, "--rpc", MAINNET_RPC], { BARK_MAINNET_READ: flag }]),
    ];
    for (const [args, env] of refusals) {
      const refused = probeRun(args, env);
      assert.equal(refused.status, 2, args.slice(1).join(" ") + ": " + refused.stderr);
      assert.match(refused.stderr, /BARK_MAINNET_READ=1/);
      assert.deepEqual(refused.probes, []);
    }

    // The opt-in keeps public mainnet reads possible; the probe stops the first one.
    const optedIn = probeRun([CLI, "curve", ADDRESS, "--rpc", MAINNET_RPC], { BARK_MAINNET_READ: "1" });
    assert.ok(optedIn.probes.length > 0, optedIn.stderr);
    assert.ok(optedIn.probes.every((line) => line.startsWith("probe fetch " + MAINNET_RPC + " ")), optedIn.stderr);
  });

  await t.test("the CLI watch feed subscribes on the endpoint the CLI chose", () => {
    const feeds: Array<[string[], string]> = [
      [[], "wss://api.devnet.solana.com/"],
      [["--rpc", "http://127.0.0.1:8899"], "ws://127.0.0.1:8900/"],
    ];
    for (const [rpc, socket] of feeds) {
      const watched = probeRun([CLI, "watch", "--seconds", "0.05", ...rpc], {});
      assert.equal(watched.status, 0, watched.stderr);
      assert.deepEqual(watched.probes, ["probe socket " + socket]);
    }
  });

  await t.test("every mainnet research script exits before any network call without the opt-in", () => {
    for (const name of RESEARCH_SCRIPTS) {
      const refused = probeRun([scriptPath(name)], {});
      assert.equal(refused.status, 2, name + ": " + refused.stderr);
      assert.match(refused.stderr, /BARK_MAINNET_READ=1/);
      assert.deepEqual(refused.probes, [], name);
    }
    for (const flag of ["", "0", "true", " 1"]) {
      assert.equal(probeRun([scriptPath("score-holders")], { BARK_MAINNET_READ: flag }).status, 2, JSON.stringify(flag));
    }
    // With the opt-in the first read goes to mainnet-beta at finalized commitment; the probe stops it.
    const optedIn = probeRun([scriptPath("sample-pump-launches")], { BARK_MAINNET_READ: "1" });
    assert.notEqual(optedIn.status, 0);
    assert.equal(optedIn.probes.length, 1, optedIn.stderr);
    assert.ok(optedIn.probes[0]!.startsWith("probe fetch " + MAINNET_RPC + " "), optedIn.stderr);
    assert.match(optedIn.probes[0]!, /"commitment":"finalized"/);
  });
});

test("never reports the same signature twice", () => {
  let count = 0;
  const watcher = new PumpLaunchWatcher({
    url: ENDPOINT,
    onLaunch: () => {
      count += 1;
    },
  });

  assert.ok(watcher.handle("sig", LOGS) !== null);
  assert.equal(watcher.handle("sig", LOGS), null);
  assert.equal(count, 1);
});

// CLAUDE-decoders-001: any program in a delivered transaction can print CreateEvent bytes. Frames here are synthetic.
const PUMP = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const ROUTER = "m9obQHAPyZeZ88w7XUY8Te6a8rBmhXsfKco7u8G8tnB";
const FOREIGN = "BPFLoaderUpgradeab1e11111111111111111111111";

function watching(): { watcher: PumpLaunchWatcher; launches: string[]; errors: Error[] } {
  const launches: string[] = [];
  const errors: Error[] = [];
  const onLaunch = (launch: { mint: { toBase58(): string } }): void => { launches.push(launch.mint.toBase58()); };
  const watcher = new PumpLaunchWatcher({ url: ENDPOINT, onLaunch, onError: (error) => errors.push(error) });
  return { watcher, launches, errors };
}

test.todo("TODO(frontier: F16) AUD-068: verified event provenance in the protected launch watcher");

test("AUD-149 reports an incomplete event and continues within the same notification", () => {
  const errors: Error[] = [];
  const watcher = new PumpLaunchWatcher({ url: ENDPOINT, onLaunch: () => {}, onError: error => errors.push(error) });
  const incomplete = Buffer.from(LAUNCH_CAPTURE.createEventHex.slice(0, 16), "hex").toString("base64");
  assert.ok(watcher.handle("synthetic", syntheticPumpTrace.frame("Program data: " + incomplete, CREATE_DATA)));
  assert.equal(errors.length, 1);
});

test("ignores failed transactions and unrelated logs", async (t) => {
  let count = 0;
  const watcher = new PumpLaunchWatcher({
    url: ENDPOINT,
    onLaunch: () => {
      count += 1;
    },
  });

  assert.equal(watcher.handle("sig-1", LOGS, { InstructionError: [0, "x"] }), null);
  assert.equal(watcher.handle("sig-2", ["Program log: Instruction: Sell"]), null);
  assert.equal(count, 0);

  await t.test("a CreateEvent printed by a foreign program is not a launch", () => {
    const { watcher, launches, errors } = watching();
    const forged = [
      "Program " + FOREIGN + " invoke [1]",
      CREATE_DATA,
      "Program " + FOREIGN + " success",
    ];
    assert.equal(watcher.handle("forged", forged), null);
    assert.equal(launches.length, 0);
    // foreign bytes are not a pump decode failure either
    assert.equal(errors.length, 0);
    // the signature was not consumed: the real launch is still reported afterwards
    assert.ok(watcher.handle("forged", LOGS) !== null);
    assert.equal(launches.length, 1);
  });

  await t.test("a CreateEvent with no invocation context is not a launch", () => {
    const { watcher, launches } = watching();
    assert.equal(watcher.handle("unframed", ["Program log: Instruction: CreateV2", CREATE_DATA]), null);
    // a frame that closed, or a trace that was cut, no longer attributes what follows
    assert.equal(watcher.handle("after-exit", [...syntheticPumpTrace.frame(), CREATE_DATA]), null);
    assert.equal(watcher.handle("truncated", ["Program " + PUMP + " invoke [1]", "Log truncated", CREATE_DATA]), null);
    assert.equal(launches.length, 0);
  });

  await t.test("a foreign program invoked by the pump program does not speak for it", () => {
    const { watcher, launches } = watching();
    const nested = [
      "Program " + PUMP + " invoke [1]",
      "Program " + FOREIGN + " invoke [2]",
      CREATE_DATA,
      "Program " + FOREIGN + " success",
      "Program " + PUMP + " success",
    ];
    assert.equal(watcher.handle("nested-foreign", nested), null);
    assert.equal(launches.length, 0);
  });

  await t.test("the pump program is believed when a router or another caller invokes it", () => {
    const { watcher, launches } = watching();
    const routed = [
      "Program " + ROUTER + " invoke [1]",
      "Program " + PUMP + " invoke [2]",
      CREATE_DATA,
      "Program " + PUMP + " success",
      "Program " + ROUTER + " success",
    ];
    assert.ok(watcher.handle("routed", routed) !== null);
    assert.equal(launches.length, 1);
  });

  await t.test("the router itself is a caller, not an event source, even when it is watched", () => {
    const launches: string[] = [];
    const watcher = new PumpLaunchWatcher({
      url: ENDPOINT,
      includeRouter: true,
      onLaunch: (launch) => launches.push(launch.mint.toBase58()),
    });
    const routerPrinted = ["Program " + ROUTER + " invoke [1]", CREATE_DATA, "Program " + ROUTER + " success"];
    assert.equal(watcher.handle("router-printed", routerPrinted), null);
    assert.equal(launches.length, 0);
  });

  await t.test("a forged event ahead of a real one does not replace it", () => {
    const genuine = watching().watcher.handle(LAUNCH_CAPTURE.signature, LOGS);
    assert.ok(genuine !== null);

    // the same event with one mint byte changed, printed first by a foreign program
    const forgedEvent = Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex");
    const mintAt = forgedEvent.indexOf(Buffer.from(genuine.mint.toBytes()));
    assert.ok(mintAt > 8);
    forgedEvent[mintAt] = (forgedEvent[mintAt] as number) ^ 0xff;
    const mixed = [
      "Program " + FOREIGN + " invoke [1]",
      "Program data: " + forgedEvent.toString("base64"),
      "Program " + FOREIGN + " success",
      ...LOGS,
    ];

    const { watcher, launches } = watching();
    const launch = watcher.handle(LAUNCH_CAPTURE.signature, mixed);
    assert.ok(launch !== null);
    assert.equal(launch.mint.toBase58(), genuine.mint.toBase58());
    assert.deepEqual(launches, [genuine.mint.toBase58()]);
  });
});
