import assert from "node:assert/strict";
import { test } from "node:test";
import { PumpLaunchWatcher } from "../src/watch.js";
import { LAUNCH_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

const CREATE_DATA = "Program data: " + Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex").toString("base64");
// Captured event bytes in a synthetic pump invocation: only pump-attributed data is a launch.
const LOGS = syntheticPumpTrace.frame("Program log: Instruction: CreateV2", CREATE_DATA);

test("decodes a live launch from a log batch", () => {
  const launches: string[] = [];
  const watcher = new PumpLaunchWatcher({
    onLaunch: (launch) => launches.push(launch.symbol + ":" + launch.mint.toBase58()),
  });

  const launch = watcher.handle(LAUNCH_CAPTURE.signature, LOGS, null, LAUNCH_CAPTURE.slot);

  assert.ok(launch !== null);
  assert.equal(launch.symbol, "79");
  assert.equal(launch.slot, LAUNCH_CAPTURE.slot);
  assert.equal(launches.length, 1);
});

test("never reports the same signature twice", () => {
  let count = 0;
  const watcher = new PumpLaunchWatcher({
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
  const watcher = new PumpLaunchWatcher({ onLaunch, onError: (error) => errors.push(error) });
  return { watcher, launches, errors };
}

test.todo("TODO(frontier: F16) AUD-068: verified event provenance in the protected launch watcher");

test("AUD-149 reports an incomplete event and continues within the same notification", () => {
  const errors: Error[] = [];
  const watcher = new PumpLaunchWatcher({ onLaunch: () => {}, onError: error => errors.push(error) });
  const incomplete = Buffer.from(LAUNCH_CAPTURE.createEventHex.slice(0, 16), "hex").toString("base64");
  assert.ok(watcher.handle("synthetic", syntheticPumpTrace.frame("Program data: " + incomplete, CREATE_DATA)));
  assert.equal(errors.length, 1);
});

test("ignores failed transactions and unrelated logs", async (t) => {
  let count = 0;
  const watcher = new PumpLaunchWatcher({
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
