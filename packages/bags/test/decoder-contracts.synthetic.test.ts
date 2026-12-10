import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  decodeDammV2Pool, decodeDbcVirtualPool, identifyMeteoraInstruction, MeteoraDecodeError,
  decodeDbcMigration, decodeDammV2PoolInitialization,
  type MeteoraIdentityInput, type DbcMigrationIdentity, type DammV2InitializationIdentity,
} from "../src/index.js";

// Fixed local contracts over observations already in the repo. No byte mutation,
// search, transaction construction, network access or generated corpus.
const fixtureDir = new URL("../../test/fixtures/", import.meta.url);
function fixtureAccount(name: string): Uint8Array {
  const fixture = JSON.parse(readFileSync(new URL(name, fixtureDir), "utf8")) as {
    dataBase64: string;
  };
  return Uint8Array.from(Buffer.from(fixture.dataBase64, "base64"));
}

type Identity = DbcMigrationIdentity | DammV2InitializationIdentity;
type IdentityFixture = Omit<MeteoraIdentityInput, "data"> & {
  readonly dataHex: string;
  readonly expected: Identity;
};
const identityFixture = JSON.parse(readFileSync(
  new URL("migration-initialization.synthetic.json", fixtureDir), "utf8",
)) as { readonly synthetic: true; readonly cases: readonly IdentityFixture[] };

function offsetView(data: Uint8Array): Uint8Array {
  const backing = new Uint8Array(data.length + 8);
  backing.set(data, 4);
  return backing.subarray(4, 4 + data.length);
}

function accountContract<T extends object>(
  data: Uint8Array,
  knownPrefixLength: number,
  decode: (bytes: Uint8Array) => T,
): void {
  const original = data.slice();
  // Existing independent golden tests pin the field values. These checks add
  // representation/immutability parity for the recorded accounts themselves.
  const expected = decode(data);
  for (const input of [Buffer.from(data), offsetView(data), data.subarray(0, knownPrefixLength)]) {
    const before = Uint8Array.from(input);
    assert.deepEqual(decode(input), expected);
    assert.deepEqual(Uint8Array.from(input), before);
  }
  for (const length of [0, knownPrefixLength - 1]) {
    assert.throws(() => decode(data.subarray(0, length)), MeteoraDecodeError);
  }
  // A byte-only account decoder describes a layout, not its verified owner.
  assert.ok(!("programId" in expected));
  assert.deepEqual(data, original);
}

function identityContract(kind: Identity["kind"]): void {
  assert.equal(identityFixture.synthetic, true);
  const rows = identityFixture.cases.filter(row => row.expected.kind === kind);
  assert.ok(rows.length > 0);
  const decode = kind === "migration" ? decodeDbcMigration : decodeDammV2PoolInitialization;
  for (const row of rows) {
    const input: MeteoraIdentityInput = {
      programId: row.programId,
      signature: row.signature,
      slot: row.slot,
      accounts: row.accounts,
      data: Uint8Array.from(Buffer.from(row.dataHex, "hex")),
    };
    const before = input.data.slice();
    const accountKeys = [...input.accounts];
    for (const data of [input.data, offsetView(input.data)]) {
      const actual = decode({ ...input, data });
      assert.deepEqual(actual, { status: "decoded", value: row.expected });
      assert.deepEqual(data, before);
    }
    for (const incomplete of [
      { ...input, data: new Uint8Array() },
      { ...input, data: input.data.subarray(0, input.data.length - 1) },
      { ...input, accounts: [] },
      { ...input, programId: "" },
    ]) {
      const outcome = decode(incomplete);
      assert.equal(outcome.status, "unsupported");
      assert.ok(!("value" in outcome));
      if (outcome.status === "unsupported") assert.ok(outcome.reason.length > 0);
    }
    assert.deepEqual(input.data, before);
    assert.deepEqual(input.accounts, accountKeys);
  }
}

describe("Bags/Meteora fixed offline decoder contracts (not fuzzing)", () => {
  it("preserves DAMM recorded account bytes and fields across full, prefix and offset views", () => {
    accountContract(fixtureAccount("meteora-damm-v2-pool.json"), 697, decodeDammV2Pool);
  });

  it("preserves DBC recorded account bytes and fields across full, prefix and offset views", () => {
    accountContract(fixtureAccount("meteora-dbc-virtual-pool.json"), 368, decodeDbcVirtualPool);
  });

  it("recognizes the shared swap tag without asserting a program identity", () => {
    const swap = Uint8Array.from(Buffer.from("f8c69e91e17587c8", "hex"));
    const swap2 = Uint8Array.from(Buffer.from("414b3f4ceb5b5b88", "hex"));
    const before = swap.slice();
    assert.equal(identifyMeteoraInstruction(swap), "swap");
    assert.equal(identifyMeteoraInstruction(offsetView(swap)), "swap");
    assert.equal(identifyMeteoraInstruction(swap2), "swap2");
    assert.equal(identifyMeteoraInstruction(swap.subarray(0, 7)), null);
    assert.equal(identifyMeteoraInstruction(new Uint8Array()), null);
    assert.equal(identifyMeteoraInstruction(fixtureAccount("meteora-damm-v2-pool.json")), null);
    assert.deepEqual(swap, before);
  });

  it("returns fixture-bound DBC migration identities or explicit unsupported observations", () => {
    identityContract("migration");
  });

  it("returns fixture-bound DAMM initialization identities or explicit unsupported observations", () => {
    identityContract("pool-initialization");
  });
});
