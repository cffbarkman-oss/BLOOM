import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { concatBytes } from "../src/bytes.js";
import { PublicKey } from "../src/public-key.js";
import {
  readToken2022Mint,
  token2022TransferFeeAt,
  Token2022ExtensionError,
  type Token2022TransferFeeConfig,
} from "../src/token2022-extensions.js";

/*
 * Byte vectors are built here from the documented Token-2022 layouts
 * (solana-program/token-2022 at bb1cb315, interface/src/state.rs and
 * interface/src/extension/). Synthetic and offline: no recorded account.
 */

const U64_MAX = (1n << 64n) - 1n;

function key(fill: number): Uint8Array {
  return new Uint8Array(32).fill(fill);
}

function le(value: bigint, width: number): Uint8Array {
  const out = new Uint8Array(width);
  let rest = value;
  for (let i = 0; i < width; i += 1) {
    out[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}

function option(value: Uint8Array | null, tag = value === null ? 0 : 1): Uint8Array {
  return concatBytes(le(BigInt(tag), 4), value ?? new Uint8Array(32));
}

interface BaseFields {
  mintAuthority?: Uint8Array | null;
  mintAuthorityTag?: number;
  supply?: bigint;
  decimals?: number;
  initialized?: number;
  freezeAuthority?: Uint8Array | null;
}

function base(fields: BaseFields = {}): Uint8Array {
  const mintAuthority = fields.mintAuthority === undefined ? key(1) : fields.mintAuthority;
  return concatBytes(
    option(mintAuthority, fields.mintAuthorityTag),
    le(fields.supply ?? 1_000_000_000_000_000n, 8),
    Uint8Array.of(fields.decimals ?? 6, fields.initialized ?? 1),
    option(fields.freezeAuthority === undefined ? null : fields.freezeAuthority),
  );
}

function entry(type: number, value: Uint8Array, length = value.length): Uint8Array {
  return concatBytes(le(BigInt(type), 2), le(BigInt(length), 2), value);
}

/** Base mint, zero padding to 165 bytes, account type byte, then the TLV entries. */
function mint(entries: Uint8Array[], fields: BaseFields = {}, accountType = 1): Uint8Array {
  return concatBytes(base(fields), new Uint8Array(165 - 82), Uint8Array.of(accountType), ...entries);
}

interface Fee {
  epoch: bigint;
  maximumFee: bigint;
  basisPoints: number;
}

function fee(value: Fee): Uint8Array {
  return concatBytes(le(value.epoch, 8), le(value.maximumFee, 8), le(BigInt(value.basisPoints), 2));
}

function transferFeeValue(older: Fee, newer: Fee, withheld = 0n, authority = key(7), withdraw = key(8)): Uint8Array {
  return concatBytes(authority, withdraw, le(withheld, 8), fee(older), fee(newer));
}

const OLDER: Fee = { epoch: 600n, maximumFee: 5_000_000n, basisPoints: 100 };
const NEWER: Fee = { epoch: 612n, maximumFee: U64_MAX, basisPoints: 10_000 };

const RISK_TLV = [
  entry(1, transferFeeValue(OLDER, NEWER, 42n)),
  entry(3, key(3)),
  entry(6, Uint8Array.of(2)),
  entry(9, new Uint8Array(0)),
  entry(12, key(12)),
  entry(14, concatBytes(key(14), key(15))),
];

function refused(data: Uint8Array, pattern: RegExp): void {
  assert.throws(() => readToken2022Mint(data), (error: unknown) => {
    assert.ok(error instanceof Token2022ExtensionError, "expected Token2022ExtensionError, got " + String(error));
    assert.equal(error.name, "Token2022ExtensionError");
    assert.match(error.message, pattern);
    return true;
  });
}

describe("Token-2022 mint extensions", () => {
  test("an 82-byte mint has base fields and no extensions", () => {
    const read = readToken2022Mint(base({ freezeAuthority: key(2), supply: U64_MAX, decimals: 9 }));
    assert.ok(read.mintAuthority?.equals(key(1)));
    assert.ok(read.freezeAuthority?.equals(key(2)));
    assert.equal(read.supply, U64_MAX);
    assert.equal(read.decimals, 9);
    assert.deepEqual(read.extensions, []);
    assert.deepEqual(read.undecoded, []);
    assert.equal(read.transferFeeConfig, null);
    assert.equal(read.mintCloseAuthority, null);
    assert.equal(read.permanentDelegate, null);
    assert.equal(read.transferHook, null);
    assert.equal(read.defaultAccountState, null);
    assert.equal(read.nonTransferable, false);
  });

  test("absent authorities read as null, and an extended mint may hold no entries", () => {
    const read = readToken2022Mint(mint([], { mintAuthority: null, freezeAuthority: null }));
    assert.equal(read.mintAuthority, null);
    assert.equal(read.freezeAuthority, null);
    assert.deepEqual(read.extensions, []);
  });

  test("decodes all six risk extensions in account order", () => {
    const read = readToken2022Mint(mint(RISK_TLV));
    assert.deepEqual(read.extensions, [
      { type: 1, name: "TransferFeeConfig", length: 108 },
      { type: 3, name: "MintCloseAuthority", length: 32 },
      { type: 6, name: "DefaultAccountState", length: 1 },
      { type: 9, name: "NonTransferable", length: 0 },
      { type: 12, name: "PermanentDelegate", length: 32 },
      { type: 14, name: "TransferHook", length: 64 },
    ]);
    const config = read.transferFeeConfig;
    assert.ok(config !== null);
    assert.ok(config.transferFeeConfigAuthority?.equals(key(7)));
    assert.ok(config.withdrawWithheldAuthority?.equals(key(8)));
    assert.equal(config.withheldAmount, 42n);
    assert.deepEqual(config.olderTransferFee, OLDER);
    assert.deepEqual(config.newerTransferFee, NEWER);
    assert.ok(read.mintCloseAuthority?.closeAuthority?.equals(key(3)));
    assert.equal(read.defaultAccountState, "frozen");
    assert.equal(read.nonTransferable, true);
    assert.ok(read.permanentDelegate?.delegate?.equals(key(12)));
    assert.ok(read.transferHook?.authority?.equals(key(14)));
    assert.ok(read.transferHook?.programId?.equals(key(15)));
    assert.deepEqual(read.undecoded, []);
  });

  test("an extension whose authority was cleared is present with a null key", () => {
    const zero = new Uint8Array(32);
    const read = readToken2022Mint(mint([
      entry(1, transferFeeValue(OLDER, OLDER, 0n, zero, zero)),
      entry(3, zero),
      entry(12, zero),
      entry(14, concatBytes(zero, zero)),
      entry(6, Uint8Array.of(1)),
    ]));
    assert.equal(read.transferFeeConfig?.transferFeeConfigAuthority, null);
    assert.equal(read.transferFeeConfig?.withdrawWithheldAuthority, null);
    assert.deepEqual(read.mintCloseAuthority, { closeAuthority: null });
    assert.deepEqual(read.permanentDelegate, { delegate: null });
    assert.deepEqual(read.transferHook, { authority: null, programId: null });
    assert.equal(read.defaultAccountState, "initialized");
  });

  test("known but undecoded and unknown extension types are listed with their raw value", () => {
    const pointer = concatBytes(key(18), key(19));
    const read = readToken2022Mint(mint([
      entry(18, pointer),
      entry(26, concatBytes(key(26), Uint8Array.of(1))),
      entry(29, Uint8Array.of(9, 8, 7)),
      entry(0xfffd, new Uint8Array(0)),
      entry(12, key(12)),
    ]));
    assert.deepEqual(read.extensions.map(item => [item.type, item.name]), [
      [18, "MetadataPointer"],
      [26, "Pausable"],
      [29, null],
      [0xfffd, null],
      [12, "PermanentDelegate"],
    ]);
    assert.deepEqual(read.undecoded.map(item => [item.type, item.name, [...item.value]]), [
      [18, "MetadataPointer", [...pointer]],
      [26, "Pausable", [...key(26), 1]],
      [29, null, [9, 8, 7]],
      [0xfffd, null, []],
    ]);
    assert.ok(read.permanentDelegate?.delegate?.equals(key(12)));
  });

  test("returned values are copies of the input bytes", () => {
    const data = mint([entry(29, Uint8Array.of(5))]);
    const read = readToken2022Mint(data);
    data[data.length - 1] = 6;
    assert.deepEqual([...(read.undecoded[0]?.value ?? [])], [5]);
  });

  test("a zero type or a single trailing byte ends the extension area", () => {
    const afterZero = readToken2022Mint(mint([entry(9, new Uint8Array(0)), new Uint8Array(4), entry(12, key(12))]));
    assert.deepEqual(afterZero.extensions.map(item => item.type), [9]);
    assert.equal(afterZero.permanentDelegate, null);
    const oneByte = readToken2022Mint(mint([entry(9, new Uint8Array(0)), Uint8Array.of(12)]));
    assert.deepEqual(oneByte.extensions.map(item => item.type), [9]);
  });

  test("the fee in force follows the newer fee epoch", () => {
    const config = readToken2022Mint(mint([entry(1, transferFeeValue(OLDER, NEWER))])).transferFeeConfig;
    assert.ok(config !== null);
    assert.deepEqual(token2022TransferFeeAt(config, 0n), { current: OLDER, scheduled: NEWER });
    assert.deepEqual(token2022TransferFeeAt(config, 611n), { current: OLDER, scheduled: NEWER });
    assert.deepEqual(token2022TransferFeeAt(config, 612n), { current: NEWER, scheduled: null });
    assert.deepEqual(token2022TransferFeeAt(config, U64_MAX), { current: NEWER, scheduled: null });
  });

  test("the fee lookup refuses an epoch outside u64", () => {
    const config: Token2022TransferFeeConfig = {
      transferFeeConfigAuthority: new PublicKey(key(7)),
      withdrawWithheldAuthority: null,
      withheldAmount: 0n,
      olderTransferFee: OLDER,
      newerTransferFee: NEWER,
    };
    assert.throws(() => token2022TransferFeeAt(config, -1n), RangeError);
    assert.throws(() => token2022TransferFeeAt(config, U64_MAX + 1n), RangeError);
    assert.throws(() => token2022TransferFeeAt(config, 612 as unknown as bigint), RangeError);
  });

  test("short, truncated and multisig-sized accounts are refused", () => {
    refused(new Uint8Array(0), /too short: 0 bytes/);
    refused(base().subarray(0, 81), /too short: 81 bytes/);
    refused(concatBytes(base(), new Uint8Array(1)), /truncated at 83 bytes/);
    refused(concatBytes(base(), new Uint8Array(165 - 82)), /truncated at 165 bytes/);
    refused(concatBytes(mint([]), new Uint8Array(355 - 166)), /multisig/);
  });

  test("invalid base fields are refused", () => {
    refused(base({ initialized: 0 }), /not initialized/);
    refused(base({ initialized: 2 }), /invalid initialized flag 2/);
    refused(base({ mintAuthorityTag: 2 }), /mint authority has an invalid option tag 2/);
    const badFreezeTag = base();
    badFreezeTag[46] = 1;
    badFreezeTag[47] = 1;
    refused(badFreezeTag, /freeze authority has an invalid option tag 257/);
  });

  test("non-zero padding and a non-mint account type are refused", () => {
    const padded = mint([]);
    padded[164] = 1;
    refused(padded, /padding byte 164 is not zero/);
    refused(mint([], {}, 2), /account type 2 is not a mint/);
    refused(mint([], {}, 0), /account type 0 is not a mint/);
  });

  test("TLV entries that run past the end are refused", () => {
    refused(mint([le(12n, 2)]), /extension 12 has no length/);
    refused(mint([le(12n, 2), Uint8Array.of(32)]), /extension 12 has no length/);
    refused(mint([entry(12, key(12), 33)]), /extension 12 needs 33 bytes, 32 left/);
    refused(mint([entry(29, new Uint8Array(0), 0xffff)]), /extension 29 needs 65535 bytes, 0 left/);
  });

  test("repeated and token-account extensions are refused", () => {
    refused(mint([entry(9, new Uint8Array(0)), entry(9, new Uint8Array(0))]), /extension 9 appears twice/);
    refused(mint([entry(29, new Uint8Array(0)), entry(29, Uint8Array.of(1))]), /extension 29 appears twice/);
    for (const type of [2, 5, 7, 8, 11, 13, 15, 17, 27]) {
      refused(mint([entry(type, new Uint8Array(1))]), /is a token-account extension/);
    }
  });

  test("risk extensions of the wrong size are refused", () => {
    refused(mint([entry(1, new Uint8Array(107))]), /TransferFeeConfig value is 107 bytes, expected 108/);
    refused(mint([entry(3, new Uint8Array(33))]), /MintCloseAuthority value is 33 bytes, expected 32/);
    refused(mint([entry(6, new Uint8Array(0))]), /DefaultAccountState value is 0 bytes, expected 1/);
    refused(mint([entry(9, new Uint8Array(1))]), /NonTransferable value is 1 bytes, expected 0/);
    refused(mint([entry(12, new Uint8Array(31))]), /PermanentDelegate value is 31 bytes, expected 32/);
    refused(mint([entry(14, new Uint8Array(32))]), /TransferHook value is 32 bytes, expected 64/);
  });

  test("out-of-range fee and default account state values are refused", () => {
    const over = { ...NEWER, basisPoints: 10_001 };
    refused(mint([entry(1, transferFeeValue(OLDER, over))]), /10001 bps exceeds 10000/);
    refused(mint([entry(1, transferFeeValue(over, NEWER))]), /10001 bps exceeds 10000/);
    refused(mint([entry(6, Uint8Array.of(0))]), /default account state 0 is not initialized or frozen/);
    refused(mint([entry(6, Uint8Array.of(3))]), /default account state 3 is not initialized or frozen/);
  });

  test("every cut of a full mint is refused or reads a leading run of its entries", () => {
    const full = mint(RISK_TLV);
    const types = readToken2022Mint(full).extensions.map(item => item.type);
    let accepted = 0;
    for (let length = 0; length < full.length; length += 1) {
      let read: ReturnType<typeof readToken2022Mint>;
      try {
        read = readToken2022Mint(full.subarray(0, length));
      } catch (error) {
        assert.ok(error instanceof Token2022ExtensionError, "cut at " + length + " threw " + String(error));
        continue;
      }
      accepted += 1;
      const seen = read.extensions.map(item => item.type);
      assert.ok(seen.length < types.length, "cut at " + length + " read every entry");
      assert.deepEqual(seen, types.slice(0, seen.length), "cut at " + length);
    }
    // Complete: 82 bytes, then the TLV start and each entry end but the last, each also with one trailing byte.
    assert.equal(accepted, 1 + 2 * RISK_TLV.length);
  });
});
