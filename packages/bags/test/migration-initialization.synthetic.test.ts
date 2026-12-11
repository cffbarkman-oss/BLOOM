import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  decodeDbcMigration, decodeDammV2PoolInitialization,
  type MeteoraIdentityInput, type MeteoraIdentityResult,
  type DbcMigrationIdentity, type DammV2InitializationIdentity,
} from "../src/index.js";

type Identity = DbcMigrationIdentity | DammV2InitializationIdentity;
interface FixtureCase extends Omit<MeteoraIdentityInput, "data"> {
  readonly kind: Identity["kind"];
  readonly name: string;
  readonly dataHex: string;
  readonly expected: Identity;
}

interface DerivedInstruction {
  readonly programId: string;
  readonly discriminator: string;
  readonly accountCount: number;
  readonly accountIndices: Record<string, number>;
  readonly fixedAddresses: Record<string, string>;
  readonly dataLayouts: readonly {
    readonly dataSize: number;
    readonly offsets: Record<string, number>;
    readonly optionTags: Record<string, 0 | 1>;
  }[];
}

const fixture = JSON.parse(readFileSync(new URL("../../test/fixtures/migration-initialization.synthetic.json", import.meta.url), "utf8")) as {
  synthetic: true;
  cases: readonly FixtureCase[];
};
const script = fileURLToPath(new URL("../../../../scripts/meteora-offsets.mjs", import.meta.url));
const derived = JSON.parse(execFileSync(process.execPath, [script], { encoding: "utf8" })) as {
  dbcInstructions: Record<string, DerivedInstruction>;
  dammV2Instructions: Record<string, DerivedInstruction>;
};
const layouts = { ...derived.dbcInstructions, ...derived.dammV2Instructions };

function decode(fixtureCase: FixtureCase, overrides: Partial<MeteoraIdentityInput> = {}): MeteoraIdentityResult<Identity> {
  const input = { ...fixtureCase, data: Buffer.from(fixtureCase.dataHex, "hex"), ...overrides };
  return fixtureCase.kind === "migration" ? decodeDbcMigration(input) : decodeDammV2PoolInitialization(input);
}

test("DBC migration and all DAMM initialization identity observations match the pinned MIT instruction layouts", () => {
  assert.equal(fixture.synthetic, true);
  assert.deepEqual(fixture.cases.map(c => c.name).sort(), Object.keys(layouts).sort());
  for (const c of fixture.cases) {
    const layout = layouts[c.name];
    assert.equal(c.programId, layout.programId);
    assert.equal(c.dataHex.slice(0, 16), layout.discriminator);
    assert.equal(c.accounts.length, layout.accountCount);
    assert.equal(c.expected.poolId, c.accounts[layout.accountIndices.pool]);
    assert.equal(c.expected.baseMint, c.accounts[layout.accountIndices[c.kind === "migration" ? "base_mint" : "token_a_mint"]]);
    assert.equal(c.expected.quoteMint, c.accounts[layout.accountIndices[c.kind === "migration" ? "quote_mint" : "token_b_mint"]]);
    if (c.expected.kind === "migration") assert.equal(c.expected.curveId, c.accounts[layout.accountIndices.virtual_pool]);
    for (const [role, address] of Object.entries(layout.fixedAddresses)) assert.equal(c.accounts[layout.accountIndices[role]], address, role);
    assert.deepEqual(decode(c), { status: "decoded", value: c.expected }, c.name);
  }
});

test("Meteora identity decoders reject wrong programs and every wrong discriminator byte", () => {
  for (const c of fixture.cases) {
    assert.equal(decode(c, { programId: c.expected.poolId }).status, "unsupported");
    for (let n = 0; n < 8; n += 1) {
      const data = Buffer.from(c.dataHex, "hex");
      data[n] ^= 1;
      assert.equal(decode(c, { data }).status, "unsupported");
    }
  }
});

test("Meteora identity decoders reject truncated payloads and unresolved positional accounts", () => {
  for (const c of fixture.cases) {
    const data = Buffer.from(c.dataHex, "hex");
    for (let n = 0; n < data.length; n += 1) assert.equal(decode(c, { data: data.subarray(0, n) }).status, "unsupported");
    for (let n = 0; n < c.accounts.length; n += 1) {
      assert.equal(decode(c, { accounts: c.accounts.slice(0, n) }).status, "unsupported");
      const invalid = [...c.accounts];
      invalid[n] = "not-an-address";
      assert.equal(decode(c, { accounts: invalid }).status, "unsupported");
    }
  }
});

test("Meteora identity decoders reject unknown data tails without mislabelling the known IDL version", () => {
  for (const c of fixture.cases) {
    const data = Buffer.from(c.dataHex, "hex");
    for (const tail of [1, 8, 64]) {
      assert.equal(decode(c, { data: Buffer.concat([data, Buffer.alloc(tail, 0xa5)]) }).status, "unsupported");
    }
    const padded = Buffer.concat([Buffer.alloc(7, 0xfe), data, Buffer.alloc(7, 0xfe)]);
    assert.deepEqual(decode(c, { data: padded.subarray(7, 7 + data.length), accounts: [...c.accounts, c.expected.baseMint] }),
      { status: "decoded", value: c.expected });
  }
});

test("Meteora identity decoders validate all pinned address roles and identity uniqueness", () => {
  for (const c of fixture.cases) {
    const layout = layouts[c.name];
    for (const role of Object.keys(layout.fixedAddresses)) {
      const accounts = [...c.accounts];
      accounts[layout.accountIndices[role]] = c.expected.poolId;
      assert.equal(decode(c, { accounts }).status, "unsupported", role);
    }
    const accounts = [...c.accounts];
    accounts[layout.accountIndices[c.kind === "migration" ? "base_mint" : "token_a_mint"]] = c.expected.quoteMint;
    assert.equal(decode(c, { accounts }).status, "unsupported");
    const identityRoles = c.kind === "migration" ? ["virtual_pool", "pool", "base_mint", "quote_mint"]
      : ["pool", "token_a_mint", "token_b_mint"];
    for (const role of identityRoles) {
      const missing = [...c.accounts];
      missing[layout.accountIndices[role]] = "11111111111111111111111111111111";
      assert.equal(decode(c, { accounts: missing }).status, "unsupported", role);
    }
    assert.equal(decode(c, { accounts: [...c.accounts, "unresolved-key"] }).status, "unsupported");
    if (c.kind === "migration") {
      // Compact optional accounts are ambiguous, even if unrelated key tails
      // make up the expected count.
      const compact = [...c.accounts.slice(0, 8), ...c.accounts.slice(11), ...c.accounts.slice(0, 3)];
      assert.equal(decode(c, { accounts: compact }).status, "unsupported");
    }
  }
});

test("DAMM init structural validation matches every IDL option branch without interpreting economic arguments", () => {
  for (const c of fixture.cases.filter(c => c.kind === "pool-initialization")) {
    const layout = layouts[c.name];
    for (const branch of layout.dataLayouts) {
      // Synthetic raw observation bytes with arbitrary opaque fields; no
      // instruction construction or transaction API is involved.
      const data = Buffer.alloc(branch.dataSize, 0xa5);
      data.set(Buffer.from(layout.discriminator, "hex"));
      for (const [path, tag] of Object.entries(branch.optionTags)) data[branch.offsets[path]] = tag;
      const alphaVaultOffset = branch.offsets["params.has_alpha_vault"];
      if (alphaVaultOffset !== undefined) data[alphaVaultOffset] = 1;
      assert.deepEqual(decode(c, { data }), { status: "decoded", value: c.expected }, `${c.name}:${branch.dataSize}`);
      assert.equal(decode(c, { data: data.subarray(0, data.length - 1) }).status, "unsupported");
      for (const path of Object.keys(branch.optionTags)) {
        const invalid = Buffer.from(data);
        invalid[branch.offsets[path]] = 2;
        assert.equal(decode(c, { data: invalid }).status, "unsupported", path);
      }
      if (alphaVaultOffset !== undefined) {
        const invalid = Buffer.from(data);
        invalid[alphaVaultOffset] = 2;
        assert.equal(decode(c, { data: invalid }).status, "unsupported");
      }
    }
  }
});

test("Meteora identity evidence rejects absent or invalid observation metadata", () => {
  for (const c of fixture.cases) {
    for (const slot of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(decode(c, { slot }).status, "unsupported");
    }
    assert.equal(decode(c, { signature: "" }).status, "unsupported");
    assert.equal(decode(c, { signature: "  " }).status, "unsupported");
  }
});
