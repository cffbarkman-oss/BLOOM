import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  decodeLaunchLabMigration, decodeCpmmPoolInitialization,
  type RaydiumInstructionObservation,
} from "../src/index.js";

type SyntheticIdentityFixture = {
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly dataHex: string;
  readonly accounts: readonly string[];
  readonly expected: { readonly poolId: string; readonly baseMint: string; readonly quoteMint: string; readonly curveId?: string };
};

const fixtures = JSON.parse(readFileSync(new URL("../../test/fixtures/raydium-migration-events.synthetic.json", import.meta.url), "utf8")) as {
  synthetic: true;
  migration: SyntheticIdentityFixture;
  initialization: SyntheticIdentityFixture;
  permissionInitialization: SyntheticIdentityFixture;
  v2Initialization: SyntheticIdentityFixture;
};
assert.equal(fixtures.synthetic, true);

const observed = (fixture: SyntheticIdentityFixture): RaydiumInstructionObservation => ({
  programId: fixture.programId, slot: fixture.slot, signature: fixture.signature,
  accounts: fixture.accounts, data: Buffer.from(fixture.dataHex, "hex"),
});

interface Excerpt {
  address: string;
  release: string;
  instructions: Array<{
    name: string;
    discriminator: number[];
    accounts: Array<{ name: string; address?: string }>;
    args: Array<{ name: string; type: unknown }>;
  }>;
  types?: Array<{ name: string; type: { kind: string; variants: Array<{ name: string }> } }>;
}
const idl = (name: string) =>
  JSON.parse(readFileSync(new URL("../../idl/" + name, import.meta.url), "utf8")) as Excerpt;

const launchLab = idl("raydium-launchlab-migration.json");
const cpmm = idl("raydium-cpmm-initialize.json");

const cases = [
  { name: "migrate_to_cpswap", fixture: fixtures.migration, idl: launchLab, decode: decodeLaunchLabMigration,
    pool: "cpswap_pool", base: "base_mint", quote: "quote_mint", curve: "pool_state" },
  { name: "initialize", fixture: fixtures.initialization, idl: cpmm, decode: decodeCpmmPoolInitialization,
    pool: "pool_state", base: "token_0_mint", quote: "token_1_mint" },
  { name: "initialize_with_permission", fixture: fixtures.permissionInitialization, idl: cpmm, decode: decodeCpmmPoolInitialization,
    pool: "pool_state", base: "token_0_mint", quote: "token_1_mint" },
  { name: "initialize_v2", fixture: fixtures.v2Initialization, idl: cpmm, decode: decodeCpmmPoolInitialization,
    pool: "pool_state", base: "token_0_mint", quote: "token_1_mint" },
] as const;

for (const c of cases) {
  test(`Raydium ${c.name}: layout-derived synthetic identity, metadata, and mint orientation`, () => {
    const ix = c.idl.instructions.find(candidate => candidate.name === c.name);
    assert.ok(ix);
    const input = observed(c.fixture);
    const addressFor = (name: string) => {
      const index = ix.accounts.findIndex(account => account.name === name);
      assert.notEqual(index, -1);
      return input.accounts[index];
    };
    assert.equal(c.idl.address, input.programId);
    assert.deepEqual([...input.data.subarray(0, 8)], ix.discriminator);
    assert.deepEqual([...createHash("sha256").update("global:" + c.name).digest().subarray(0, 8)], ix.discriminator);
    assert.equal(addressFor(c.pool), c.fixture.expected.poolId);
    assert.equal(addressFor(c.base), c.fixture.expected.baseMint);
    assert.equal(addressFor(c.quote), c.fixture.expected.quoteMint);
    for (const [i, account] of ix.accounts.entries()) {
      if (account.address) assert.equal(input.accounts[i], account.address);
    }
    if ("curve" in c) assert.equal(addressFor(c.curve), c.fixture.expected.curveId);
    const result = c.decode(input);
    assert.equal(result.status, "decoded");
    const common = {
      ...c.fixture.expected, programId: input.programId, slot: input.slot, signature: input.signature,
    };
    if ("curve" in c) {
      assert.deepEqual(result.value, {
        ...common, kind: "migration", mintOrder: "base-quote",
        successorProgramId: cpmm.address, layoutVersion: "raydium-launchpad/" + c.idl.release + "/" + c.name,
      });
    } else {
      assert.deepEqual(result.value, {
        ...common, kind: "pool-initialization", mintOrder: "token-0-1",
        layoutVersion: "raydium-cp-swap/" + c.idl.release + "/" + c.name,
      });
    }
  });

  test(`Raydium ${c.name}: wrong discriminators/programs, short data/accounts, unknown data tail`, () => {
    const input = observed(c.fixture);
    const ix = c.idl.instructions.find(candidate => candidate.name === c.name);
    assert.ok(ix);
    const decode = c.decode;
    const wrongDisc = Uint8Array.from(input.data);
    wrongDisc[0] ^= 0xff;
    for (const invalid of [
      { ...input, data: wrongDisc },
      { ...input, programId: input.programId === cpmm.address ? launchLab.address : cpmm.address },
      { ...input, data: input.data.subarray(0, 7) },
      { ...input, data: input.data.subarray(0, input.data.length - 1) },
      { ...input, accounts: input.accounts.slice(0, ix.accounts.length - 1) },
      { ...input, data: Buffer.concat([input.data, Uint8Array.of(255)]) },
    ]) {
      assert.equal(decode(invalid).status, "unsupported");
    }
    // A remaining-account tail is structurally distinct from unknown Borsh
    // argument bytes. Never consume or interpret those additional accounts.
    assert.deepEqual(
      decode({ ...input, accounts: [...input.accounts, c.fixture.expected.poolId] }),
      decode(input),
    );
  });

  test(`Raydium ${c.name}: malformed account identities, fixed addresses, and metadata refused`, () => {
    const input = observed(c.fixture);
    const ix = c.idl.instructions.find(candidate => candidate.name === c.name);
    assert.ok(ix);
    const base = ix.accounts.findIndex(account => account.name === c.base);
    const quote = ix.accounts.findIndex(account => account.name === c.quote);
    const fixed = ix.accounts.findIndex(account => account.address !== undefined);
    const change = (i: number, value: string) => input.accounts.map((key, n) => n === i ? value : key);
    for (const invalid of [
      { ...input, accounts: change(base, "not-base58") },
      { ...input, accounts: change(base, "1") },
      { ...input, accounts: change(base, "11111111111111111111111111111111") },
      { ...input, accounts: change(base, input.accounts[quote]) },
      { ...input, accounts: change(fixed, c.fixture.expected.poolId) },
      { ...input, slot: -1 },
      { ...input, slot: Number.MAX_SAFE_INTEGER + 1 },
      { ...input, slot: 1.5 },
      { ...input, signature: " " },
    ]) assert.equal(c.decode(invalid).status, "unsupported");
  });
}

test("CPMM initialization validates only the pinned argument layout, including the option/enum tags", () => {
  const [legacy, v2, permission] = ["initialize", "initialize_v2", "initialize_with_permission"].map(name =>
    cpmm.instructions.find(instruction => instruction.name === name)!);
  assert.deepEqual(legacy.args.map(arg => arg.type), ["u64", "u64", "u64"]);
  assert.deepEqual(v2.args.map(arg => arg.type), ["u64", "u64", "u64", { option: { defined: { name: "CreatorFeeOn" } } }]);
  assert.deepEqual(permission.args.map(arg => arg.type), ["u64", "u64", "u64", { defined: { name: "CreatorFeeOn" } }]);
  assert.deepEqual(cpmm.types?.[0].type.variants.map(v => v.name), ["BothToken", "OnlyToken0", "OnlyToken1"]);
  assert.deepEqual(launchLab.instructions[0].args, []);

  const input = observed(fixtures.v2Initialization);
  const some = Uint8Array.from([...input.data.subarray(0, 32), 1, 1]);
  const futureEnum = Uint8Array.from([...input.data.subarray(0, 32), 1, 3]);
  const truncatedSome = some.subarray(0, 33);
  assert.deepEqual(decodeCpmmPoolInitialization({ ...input, data: some }), decodeCpmmPoolInitialization(input));
  assert.equal(decodeCpmmPoolInitialization({ ...input, data: futureEnum }).status, "unsupported");
  assert.equal(decodeCpmmPoolInitialization({ ...input, data: truncatedSome }).status, "unsupported");
  assert.equal(decodeCpmmPoolInitialization({ ...input, data: Uint8Array.from([...input.data.subarray(0, 32), 2]) }).status, "unsupported");
  const permissionInput = observed(fixtures.permissionInitialization);
  const unknownTag = Uint8Array.from(permissionInput.data);
  unknownTag[32] = 255;
  assert.equal(decodeCpmmPoolInitialization({ ...permissionInput, data: unknownTag }).status, "unsupported");
});

test("migration and CPI observations preserve opposite protocol mint ordering without inferring project orientation", () => {
  const migration = decodeLaunchLabMigration(observed(fixtures.migration));
  const initialized = decodeCpmmPoolInitialization(observed(fixtures.permissionInitialization));
  assert.equal(migration.status, "decoded");
  assert.equal(initialized.status, "decoded");
  if (migration.status !== "decoded" || initialized.status !== "decoded") assert.fail("missing fixture identity");
  assert.equal(migration.value.poolId, initialized.value.poolId);
  assert.equal(migration.value.baseMint, initialized.value.quoteMint);
  assert.equal(migration.value.quoteMint, initialized.value.baseMint);
  assert.equal(migration.value.signature, initialized.value.signature);
  assert.equal(migration.value.slot, initialized.value.slot);
});

test("Raydium: every fixed IDL role is validated", () => {
  for (const c of cases) {
    const ix = c.idl.instructions.find(candidate => candidate.name === c.name);
    assert.ok(ix);
    const input = observed(c.fixture);
    assert.equal(c.decode(input).status, "decoded");
    for (const [position, role] of ix.accounts.entries()) {
      if (role.address === undefined) continue;
      const accounts = [...input.accounts];
      accounts[position] = c.fixture.expected.poolId;
      assert.equal(c.decode({ ...input, accounts }).status, "unsupported", `${c.name}:${role.name}`);
    }
  }
});
