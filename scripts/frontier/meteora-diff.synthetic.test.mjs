import assert from "node:assert/strict";
import test from "node:test";
import { compareIdls, instructionDiscriminator } from "./meteora-diff.mjs";

test("synthetic byte presence requires matching nested argument types and positional privileges", () => {
  const name = "synthetic_probe";
  const bytes = Buffer.from(instructionDiscriminator(name), "hex");
  const sdk = { profile: "test", synthetic: true, address: "fixture", accounts: [],
    types: [{ name: "Amount", type: { kind: "struct", fields: [{ name: "n", type: "u64" }] } }],
    instructions: [{ name, discriminator: [...bytes], accounts: [{ name: "pool", writable: true }, { name: "authority" }],
      args: [{ name: "amount", type: { defined: { name: "Amount" } } }] }] };
  const status = (idl, payload = bytes) => compareIdls(sdk, idl, payload).instructions[0].status;
  assert.equal(status(sdk), "bound");
  assert.equal(status(sdk, Buffer.alloc(0)), "unknown");
  for (const mutate of [
    idl => { idl.types[0].type.fields[0].type = "u32"; },
    idl => { idl.instructions[0].accounts.reverse(); },
    idl => { idl.instructions[0].accounts[0].signer = true; },
    idl => { idl.instructions[0].discriminator[0] ^= 1; },
  ]) {
    const changed = structuredClone(sdk);
    mutate(changed);
    assert.equal(status(changed), "unknown");
  }
  assert.throws(() => status({ ...sdk, types: [] }), /missing IDL type/);
});
