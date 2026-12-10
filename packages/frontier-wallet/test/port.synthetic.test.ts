import assert from "node:assert/strict";
import { it } from "node:test";
import { spawnSync } from "node:child_process";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import { DenyEmbeddedWallet, linkedFixturePort, selectEmbeddedWallet, transferDisplay } from "../src/port.js";
import { scenario } from "./scenario.synthetic.js";
import { digest } from "../src/proof.js";
import { fixtureBlockhash } from "../src/transaction.js";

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

// rev12-w-002: the consumed consent must carry the hash of the exact text shown. Here the display
// and the bytes are right and every other check would pass; only the consent's review hash is for
// other text, so nothing but the hash binding can refuse.
for (const kind of ["linked", "embedded"] as const) {
  it("consent reviewed for other text refuses before signing: " + kind, async t => {
    const f = scenario("legacy");
    t.after(f.clean);
    assert.equal(f.c.reviewHash, digest("synthetic reviewed transfer"));
    const displayed = transferDisplay(f.c, f.unsigned);
    assert.notEqual(digest(displayed), f.c.reviewHash);
    const port = kind === "embedded" ? selectEmbeddedWallet(() => f) : linkedFixturePort(f.host, f.store);
    await assert.rejects(port.requestSigning({ unsigned: f.unsigned, displayed }), { message: "Wallet display mismatch" });
    assert.deepEqual([f.state.signs, f.state.simulations, f.state.dispatches], [0, 0, 0]);
    // The same request is accepted once the consent is the one reviewed for this text.
    const bound = scenario("legacy", {}, undefined, undefined, true);
    t.after(bound.clean);
    const accepted = kind === "embedded" ? selectEmbeddedWallet(() => bound) : linkedFixturePort(bound.host, bound.store);
    await accepted.requestSigning({ unsigned: bound.unsigned, displayed: transferDisplay(bound.c, bound.unsigned) });
    assert.equal(bound.state.signs, 1);
  });
}

it("a changed display or changed bytes are refused as a display mismatch", async t => {
  const f = scenario("legacy", {}, undefined, undefined, true);
  t.after(f.clean);
  const port = linkedFixturePort(f.host, f.store);
  const request = { unsigned: f.unsigned, displayed: transferDisplay(f.c, f.unsigned) };
  const changed = Buffer.from(request.unsigned);
  changed[changed.length - 8]++;
  for (const refused of [{ ...request, displayed: request.displayed + " " }, { ...request, unsigned: changed },
    { unsigned: changed, displayed: transferDisplay(f.c, changed) }]) {
    await assert.rejects(port.requestSigning(refused), { message: "Wallet display mismatch" });
  }
  assert.equal(f.state.signs, 0);
});

// rev12-w-003: the expected text is written out here, field by field, and not taken from
// transferDisplay. Amounts are the fixture's: 90 sent, 5000 fee, 5090 maximum debit, 90 minimum receipt.
it("transfer display matches the written-out text for the fixture transfer", t => {
  const f = scenario("legacy");
  t.after(f.clean);
  const expected = [
    "{",
    '  "synthetic": true,',
    '  "profile": "test",',
    '  "chain": "solana:devnet",',
    '  "genesis": "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",',
    '  "version": "legacy",',
    '  "operation": "transfer",',
    '  "asset": "SOL",',
    '  "decimals": 9,',
    '  "payer": ' + JSON.stringify(f.account.address) + ",",
    '  "recipient": "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8",',
    '  "amountLamports": "90",',
    '  "feeLamports": "5000",',
    '  "maxDebitLamports": "5090",',
    '  "minReceiptLamports": "90",',
    '  "messageDigest": ' + JSON.stringify(digest(f.unsigned.subarray(65))) + ",",
    '  "blockhash": ' + JSON.stringify(fixtureBlockhash) + ",",
    '  "quoteHash": ' + JSON.stringify(digest("synthetic fee quote")) + ",",
    '  "principal": ' + JSON.stringify(f.c.principal) + ",",
    '  "sessionId": ' + JSON.stringify(f.c.sessionId) + ",",
    '  "attempt": "attempt",',
    '  "consentId": "grant",',
    '  "issuedAt": 100,',
    '  "expiresAt": 130,',
    '  "lastValidHeight": "11"',
    "}",
  ].join("\n");
  assert.equal(transferDisplay(f.c, f.unsigned), expected);
});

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
