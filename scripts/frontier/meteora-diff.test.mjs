import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classify, instructionDiscriminator } from "./meteora-diff.mjs";

const fixture = new URL("../../packages/frontier-solana/test/fixtures/recorded/devnet/meteora-probe.2026-12-05.json", import.meta.url);
const report = JSON.parse(readFileSync(fixture, "utf8"));

test("replay every recorded devnet instruction and deployment identity offline", () => {
  assert.equal(report.recorded, true);
  assert.equal(report.synthetic, false);
  assert.equal(report.cluster, "devnet");
  assert.equal(report.profile, "devnet");
  assert.equal(report.genesisHash, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
  assert.equal(report.qualification, "UnqualifiedDeployment");
  assert.equal(report.programs.length, 2);
  const expected = {
    cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: [41, "0.2.1", "update_delegate_permission", "82bb9375921bb8007551cb65f9ca43b191597496cc9922926468b36671081ec2"],
    dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: [37, "0.2.0", "create_config2", "5edf76d972abaf355048db5d9003bc4dfa843cd98a5f93785430dac371678ad3"],
  };
  assert.deepEqual(report.programs.map(p => p.program).sort(), Object.keys(expected).sort());
  for (const p of report.programs) {
    const [count, version, only, executable] = expected[p.program];
    assert.equal(p.published.version, version);
    assert.equal(Buffer.from(p.executableSha256, "base64").toString("hex"), executable);
    assert.equal(p.instructions.length, count);
    assert.equal(new Set(p.instructions.map(ix => ix.name)).size, count);
    assert.equal(p.instructions.find(ix => ix.name === only).status, "sdk-only");
    assert.equal(p.instructions.find(ix => ix.name === "zap_protocol_fee").status, "idl-only");
    for (const ix of p.instructions) {
      assert.equal(ix.discriminator, instructionDiscriminator(ix.name));
      assert.equal(ix.present, ix.sdk ? false : null);
      assert.equal(classify(ix), ix.status);
    }
    for (const layout of p.layouts) {
      if (layout.same) assert.deepEqual(layout.sdk, layout.published);
      else assert.notDeepEqual(layout.sdk, layout.published);
    }
    assert.equal(p.vaults.status, "external-layout-unverified");
    assert(p.vaults.references.length > 0);
  }
});
