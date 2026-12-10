import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicKey, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import { verifySealedProgram } from "../src/controller.synthetic.js";

test("verifySealedProgram checks loader linkage, seal and ELF digest", () => {
  const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
  const program = encodeBase58(Buffer.alloc(32, 7));
  const programData = findProgramAddress([decodeBase58(program)], new PublicKey(loader)).address.toString();
  const elf = Buffer.from("synthetic verifier payload");
  const binding = {synthetic: true, profile: "test", cluster: "localnet", program,
    binaryHash: createHash("sha256").update(elf).digest("hex")} as const;
  const executable = {address: program, owner: loader, executable: true,
    data: Buffer.concat([Buffer.from([2,0,0,0]), decodeBase58(programData)])};
  const data = {address: programData, owner: loader, executable: false, data: Buffer.concat([Buffer.alloc(45), elf])};
  data.data.writeUInt32LE(3);
  assert.equal(verifySealedProgram(binding, [executable, data]), binding.binaryHash);
  for (const [which, offset] of [[0,0], [0,4], [1,0], [1,12], [1,45]] as const) {
    const accounts = [executable, data].map(row => ({...row, data: Buffer.from(row.data)}));
    accounts[which]!.data[offset] = 255;
    assert.throws(() => verifySealedProgram(binding, accounts));
  }
  for (const accounts of [[data], [executable, data, data], [{...executable, owner: program}, data],
    [executable, {...data, executable: true}], [executable, {...data, data: Buffer.concat([data.data, Buffer.alloc(1)])}]]) {
    assert.throws(() => verifySealedProgram(binding, accounts));
  }
});
