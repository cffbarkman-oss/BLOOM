import assert from "node:assert/strict";
import { it } from "node:test";
import { spawnSync } from "node:child_process";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import { DenyEmbeddedWallet, linkedFixturePort, selectEmbeddedWallet, transferDisplay } from "../src/port.js";
import { scenario } from "./scenario.synthetic.js";

for (const kind of ["linked", "embedded", "deny"] as const) {
  it("synthetic devnet wallet contract: " + kind, async t => {
    const f = scenario("legacy", {}, undefined, undefined, true);
    t.after(f.clean);
    const port = kind === "deny" ? selectEmbeddedWallet() : kind === "embedded"
      ? selectEmbeddedWallet(() => f)
      : linkedFixturePort(f.host, f.store);
    assert.equal(port.kind, kind === "linked" ? "linked" : "embedded");
    assert.deepEqual(port.capabilities, {});
    const request = { unsigned: f.unsigned, displayed: transferDisplay(f.c, f.unsigned) };
    await assert.rejects(port.requestSigning({ ...request, displayed: request.displayed + " " }));
    const changed = Buffer.from(request.unsigned);
    changed[changed.length - 8]++;
    await assert.rejects(port.requestSigning({ ...request, unsigned: changed }));
    await assert.rejects(port.requestSigning({ unsigned: changed, displayed: transferDisplay(f.c, changed) }));
    assert.equal(f.state.signs, 0);
    if (kind === "deny") {
      assert.ok(port instanceof DenyEmbeddedWallet);
      await assert.rejects(port.requestSigning(request), OwnerDecisionPending);
    } else {
      await port.requestSigning(request);
      await assert.rejects(port.requestSigning(request));
    }
    assert.equal(f.state.signs, kind === "deny" ? 0 : 1);
    assert.equal(f.state.dispatches, f.state.signs);
  });
}

it("non-test profiles reject embedded requests before accessing fixture or wire", () => {
  const url = new URL("../src/port.js", import.meta.url).href;
  for (const profile of ["localnet", "devnet", "production"]) {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", `
      try {
        const {selectEmbeddedWallet} = await import(${JSON.stringify(url)});
        await selectEmbeddedWallet(() => { throw Error("fixture accessed"); }).requestSigning({});
        process.exitCode = 1;
      } catch (error) { if (error.constructor.name !== "OwnerDecisionPending") throw error; }
    `], { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
  }
});
