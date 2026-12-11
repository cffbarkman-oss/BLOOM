import assert from "node:assert/strict";
import { test } from "node:test";
import { readProgramAccountData, type RpcAccountInfo } from "../src/index.js";

const contract = {
  name: "synthetic record",
  program: "synthetic-program",
  size: 9,
  discriminator: "0102030405060708",
};

const fixture: RpcAccountInfo & { synthetic: true } = {
  synthetic: true, owner: contract.program, executable: false, lamports: 1, rentEpoch: 0, space: 9,
  data: [Buffer.from("010203040506070809", "hex").toString("base64"), "base64"],
};

test("AUD-069: account boundary returns bytes of a supported program-owned data record", () => {
  assert.equal(Buffer.from(readProgramAccountData(fixture, contract)).toString("hex"), "010203040506070809");
});

test("AUD-069: absent provenance and unsupported layout are rejected before field decoding", () => {
  const noData: RpcAccountInfo & { synthetic: true } = {
    synthetic: true, owner: "", executable: false, lamports: 1, rentEpoch: 0, data: ["", ""],
  };
  assert.throws(() => readProgramAccountData(noData, contract), /program-owned non-executable/);
  assert.throws(() => readProgramAccountData({ ...noData, owner: contract.program, executable: true }, contract),
    /program-owned non-executable/);
  assert.throws(() => readProgramAccountData({ ...fixture, space: 0 }, contract), /unsupported account size/);
  assert.throws(() => readProgramAccountData({ ...fixture, space: 0, data: ["", "base64"] }, contract),
    /unsupported account size/);
  assert.throws(() => readProgramAccountData(fixture, { ...contract, discriminator: "0202030405060708" }),
    /unexpected account discriminator/);
});
