import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseDexScreenerPairs } from "../src/dexscreener-pairs.js";
import { isIdentity, validateDexPairIdentity, validateVenuePairIdentity, type VenuePairIdentity } from "../src/pair-identity.js";

// Synthetic: every row here is built in this file. No live account, network or environment is read.

const WSOL = "So11111111111111111111111111111111111111112";
const QUOTE = "SyntheticQuoteMint111111111111111111111111";
const ROW: VenuePairIdentity = {
  chainId: "solana", venue: "synthetic-dex", pairAddress: "SyntheticPair1111111111111111111111111111111", baseMint: WSOL, quoteMint: QUOTE,
};
const FIELDS = Object.keys(ROW) as (keyof VenuePairIdentity)[];

/** A DexScreener wire row carrying ROW's identity, with optional field overrides. */
function wire(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    chainId: ROW.chainId, dexId: ROW.venue, pairAddress: ROW.pairAddress,
    baseToken: { address: ROW.baseMint, symbol: "SYN" }, quoteToken: { address: ROW.quoteMint, symbol: "Q" },
    priceUsd: "2", ...overrides,
  };
}

/** The scope parameter as a JavaScript caller might pass it, outside the TypeScript type. */
const looseScope = (scope: unknown) => scope as Partial<VenuePairIdentity> & { mint?: string };

const C0_AND_DEL = [...Array.from({ length: 0x20 }, (_, code) => code), 0x7f].map((code) => String.fromCharCode(code));
const C1 = Array.from({ length: 0x20 }, (_, i) => String.fromCharCode(0x80 + i));

describe("isIdentity control characters, line breaks and lone surrogates (synthetic)", () => {
  test("plain identifiers, non-ASCII letters and a well-formed surrogate pair are accepted", () => {
    for (const value of ["solana", "pump-amm", WSOL, "0x4200000000000000000000000000000000000006", "café", "dex\uD83D\uDE00", "a b"]) {
      assert.equal(isIdentity(value), true, JSON.stringify(value));
    }
  });

  test("every ASCII control character and DEL is refused inside, at the start and at the end", () => {
    assert.equal(C0_AND_DEL.length, 33);
    for (const control of C0_AND_DEL) {
      for (const value of [`sol${control}ana`, `${control}solana`, `solana${control}`]) {
        assert.equal(isIdentity(value), false, JSON.stringify(value));
      }
    }
    assert.equal(isIdentity("sol\nana"), false);
    assert.equal(isIdentity("sol\r\nana"), false);
    assert.equal(isIdentity("sol\tana"), false);
    assert.equal(isIdentity("sol\0ana"), false);
  });

  test("C1 controls such as NEL and the Unicode line and paragraph separators are refused", () => {
    for (const control of [...C1, "\u2028", "\u2029"]) {
      assert.equal(isIdentity(`sol${control}ana`), false, JSON.stringify(control));
    }
  });

  test("lone high or low surrogates, and reversed pairs, are refused at any position", () => {
    for (const value of ["sol\uD800ana", "sol\uDC00ana", "solana\uD83D", "\uDE00solana", "sol\uDE00\uD83Dana"]) {
      assert.equal(isIdentity(value), false, JSON.stringify(value));
    }
  });

  test("the earlier refusals stand: empty, padded and non-string values", () => {
    for (const value of ["", " solana", "solana ", "\u00a0solana", "solana\uFEFF", 7, null, undefined, {}, ["solana"]]) {
      assert.equal(isIdentity(value), false, JSON.stringify(value));
    }
    assert.equal(isIdentity(Object("solana")), false, "a boxed String object is not an identity");
  });
});

describe("validateVenuePairIdentity identity fields (synthetic)", () => {
  test("a well-formed row is valid and returns exactly its five identity fields, nothing more", () => {
    assert.deepEqual(validateVenuePairIdentity({ ...ROW, name: "ignored" }), { status: "valid", identity: ROW });
  });

  test("a newline, NUL or lone surrogate in any one field makes the row malformed", () => {
    for (const field of FIELDS) {
      for (const bad of ["\n", "\0", "\u001b", "\uD800"]) {
        const row = { ...ROW, [field]: `${ROW[field].slice(0, 3)}${bad}${ROW[field].slice(3)}` };
        assert.deepEqual(validateVenuePairIdentity(row), { status: "malformed" }, `${field} ${JSON.stringify(bad)}`);
      }
    }
  });

  test("a malformed row stays malformed, even under a scope it would otherwise match", () => {
    const row = { ...ROW, venue: "synthetic\ndex" };
    assert.deepEqual(validateVenuePairIdentity(row, { venue: "synthetic\ndex" }), { status: "malformed" });
    assert.deepEqual(validateVenuePairIdentity(null), { status: "malformed" });
    assert.deepEqual(validateVenuePairIdentity([ROW]), { status: "malformed" });
  });
});

describe("validateVenuePairIdentity self-pairs (synthetic)", () => {
  test("a row whose base and quote mint are equal is malformed, not valid", () => {
    assert.deepEqual(validateVenuePairIdentity({ ...ROW, quoteMint: WSOL }), { status: "malformed" });
  });

  test("a self-pair stays malformed under any scope that names its mint", () => {
    const self = { ...ROW, quoteMint: WSOL };
    assert.deepEqual(validateVenuePairIdentity(self, { mint: WSOL }), { status: "malformed" });
    assert.deepEqual(validateVenuePairIdentity(self, { baseMint: WSOL, quoteMint: WSOL }), { status: "malformed" });
    assert.deepEqual(validateVenuePairIdentity(self, { chainId: "solana", mint: WSOL }), { status: "malformed" });
  });

  test("an EVM self-pair is malformed when only the checksum case differs", () => {
    const checksummed = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
    const row = { ...ROW, chainId: "base", baseMint: checksummed, quoteMint: checksummed.toLowerCase() };
    assert.deepEqual(validateVenuePairIdentity(row), { status: "malformed" });
    assert.deepEqual(validateVenuePairIdentity({ ...row, quoteMint: checksummed.toUpperCase().replace("0X", "0x") }), { status: "malformed" });
  });

  test("two distinct EVM addresses, and base58 mints that differ only in case, stay valid", () => {
    const evm = { ...ROW, chainId: "base", baseMint: "0x4200000000000000000000000000000000000006", quoteMint: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" };
    assert.equal(validateVenuePairIdentity(evm).status, "valid");
    const caseOnly = { ...ROW, baseMint: "SyntheticMintAlpha", quoteMint: "syntheticmintalpha" };
    assert.deepEqual(validateVenuePairIdentity(caseOnly), { status: "valid", identity: caseOnly });
  });
});

describe("validateVenuePairIdentity scope that is null or not an object (synthetic)", () => {
  test("a null scope reads as no scope: no TypeError, and the row is checked on its own", () => {
    assert.doesNotThrow(() => validateVenuePairIdentity(ROW, looseScope(null)));
    assert.deepEqual(validateVenuePairIdentity(ROW, looseScope(null)), { status: "valid", identity: ROW });
    assert.deepEqual(validateVenuePairIdentity({ ...ROW, quoteMint: WSOL }, looseScope(null)), { status: "malformed" });
    assert.deepEqual(validateVenuePairIdentity(ROW, undefined), { status: "valid", identity: ROW });
  });

  test("a scope that is not a plain object is a mismatch, never a match for every pair", () => {
    for (const scope of [WSOL, "", 0, 1, true, false, [WSOL], [], () => WSOL, Symbol("scope"), 1n]) {
      assert.deepEqual(validateVenuePairIdentity(ROW, looseScope(scope)), { status: "mismatch" }, typeof scope);
    }
  });

  test("scope fields still compare exactly, and a null or non-string field fails closed", () => {
    assert.equal(validateVenuePairIdentity(ROW, { chainId: "solana", mint: QUOTE }).status, "valid");
    assert.equal(validateVenuePairIdentity(ROW, { baseMint: WSOL, quoteMint: QUOTE }).status, "valid");
    assert.equal(validateVenuePairIdentity(ROW, { baseMint: QUOTE, quoteMint: WSOL }).status, "mismatch");
    assert.equal(validateVenuePairIdentity(ROW, { chainId: "base" }).status, "mismatch");
    assert.equal(validateVenuePairIdentity(ROW, { mint: "SyntheticOtherMint" }).status, "mismatch");
    assert.equal(validateVenuePairIdentity(ROW, looseScope({ chainId: null })).status, "mismatch");
    assert.equal(validateVenuePairIdentity(ROW, looseScope({ mint: 7 })).status, "mismatch");
  });
});

describe("validateDexPairIdentity on DexScreener wire rows (synthetic)", () => {
  test("a well-formed wire row maps dexId to venue and token addresses to mints", () => {
    assert.deepEqual(validateDexPairIdentity(wire()), { status: "valid", identity: ROW });
  });

  test("a control character in dexId, pairAddress or a token address makes the row malformed", () => {
    for (const overrides of [
      { dexId: "synthetic\ndex" },
      { chainId: "sol\rana" },
      { pairAddress: `${ROW.pairAddress}\u0000` },
      { baseToken: { address: `${WSOL.slice(0, 4)}\t${WSOL.slice(4)}` } },
      { quoteToken: { address: `${QUOTE}\uDBFF` } },
    ]) {
      assert.deepEqual(validateDexPairIdentity(wire(overrides)), { status: "malformed" }, JSON.stringify(overrides));
    }
  });

  test("a wire row quoting a token against itself is malformed", () => {
    assert.deepEqual(validateDexPairIdentity(wire({ quoteToken: { address: WSOL } })), { status: "malformed" });
    assert.deepEqual(validateDexPairIdentity(wire({ quoteToken: { address: WSOL } }), { chainId: "solana", mint: WSOL }), { status: "malformed" });
  });

  test("a null scope does not throw and a bare mint string as the scope is a mismatch", () => {
    assert.deepEqual(validateDexPairIdentity(wire(), looseScope(null)), { status: "valid", identity: ROW });
    assert.deepEqual(validateDexPairIdentity(wire(), looseScope(WSOL)), { status: "mismatch" });
  });

  test("parseDexScreenerPairs counts a self-pair and a newline venue as skipped and prices neither", () => {
    const rows = [wire(), wire({ quoteToken: { address: WSOL } }), wire({ dexId: "synthetic\ndex" })];
    const scoped = parseDexScreenerPairs(rows, WSOL);
    assert.equal(scoped.skipped, 2);
    assert.deepEqual(scoped.pairs.map((pair) => [pair.venue, pair.baseMint, pair.quoteMint, pair.priceUsd]), [["synthetic-dex", WSOL, QUOTE, 2]]);
    assert.equal(parseDexScreenerPairs(rows).skipped, 2);
  });
});
