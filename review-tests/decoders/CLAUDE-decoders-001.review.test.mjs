// CLAUDE-decoders-001: PumpLaunchWatcher accepts a CreateEvent emitted by any program.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PumpLaunchWatcher } from "../../packages/pumpfun/dist/src/index.js";
import { LAUNCH_CAPTURE } from "../../packages/pumpfun/dist/test/fixtures.js";

test("a CreateEvent logged by a foreign program is not reported as a pump.fun launch", () => {
  // Any program can print these bytes. A transaction only has to *mention* the
  // pump program id (e.g. as an unused account) to reach the subscription.
  const foreign = "BPFLoaderUpgradeab1e11111111111111111111111";
  const launches = [];
  const watcher = new PumpLaunchWatcher({ url: "ws://127.0.0.1:8900", onLaunch: (launch) => launches.push(launch) });
  watcher.handle("synthetic-forged", [
    "Program " + foreign + " invoke [1]",
    "Program data: " + Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex").toString("base64"),
    "Program " + foreign + " success",
  ]);
  assert.equal(launches.length, 0, "forged launch was delivered to onLaunch");
});
