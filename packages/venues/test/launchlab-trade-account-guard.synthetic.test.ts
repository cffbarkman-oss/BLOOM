import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { findAssociatedTokenAddress, PublicKey } from "@bark/solana";
import { checkLaunchLabTradeAccounts } from "../src/launchlab-trade-account-guard.js";
import type {
  LaunchLabTradeAccountCheck, LaunchLabTradeAccountErrorCode, LaunchLabTradeUserRole,
} from "../src/launchlab-trade-account-guard.js";
import {
  buildLaunchLabBuyExactIn, buildLaunchLabSellExactIn, LAUNCHLAB_DEVNET_PROGRAM_ID, LaunchLabTradeIxError,
} from "../src/launchlab-trade-ix.js";
import type { LaunchLabTradeIxRequest } from "../src/launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";

// Two kinds of input, none fetched here:
// - RECORDED: one finalized devnet buy and one sell, with their real payer and token accounts. Also the bytes of their
//   pool and of a second pool.
// - SYNTHETIC: every other wallet and account, and any pool bytes with one part changed.

interface RecordedTrade {
  name: string; succeeded: boolean; dataHex: string;
  accounts: { role: string; address: string; signer: boolean; writable: boolean }[];
}
interface Fixture {
  recorded: boolean; synthetic: boolean; cluster: string; commitment: string;
  recordedInstructions: RecordedTrade[];
  recordedAccounts: { id: string; address: string; dataHex: string }[];
}
const fixture = JSON.parse(readFileSync(
  join(process.cwd(), "packages/venues/test/fixtures/launchlab-devnet-layout-535460444.json"), "utf8")) as Fixture;

function only<T>(found: readonly T[], what: string): T {
  assert.equal(found.length, 1, "exactly one " + what);
  return found[0];
}
const tradeOf = (name: string): RecordedTrade => only(fixture.recordedInstructions.filter(row => row.name === name), name);
const roleIn = (trade: RecordedTrade, role: string): string => only(trade.accounts.filter(row => row.role === role), role).address;
const poolOf = (id: string) => only(fixture.recordedAccounts.filter(row => row.id === id), id);
const poolBytes = (id = "trade_pool"): Uint8Array => Uint8Array.from(Buffer.from(poolOf(id).dataHex, "hex"));

const buy = tradeOf("buy_exact_in");
const sell = tradeOf("sell_exact_in");
const trades = [buy, sell];
const PAYER = roleIn(buy, "payer");
const BASE_MINT = roleIn(buy, "base_token_mint");
const WSOL = "So11111111111111111111111111111111111111112";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

const bytesOf = (address: string): Uint8Array => new PublicKey(address).toBytes();
const sha256 = (...parts: (string | Uint8Array)[]): Uint8Array => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
};
/** A synthetic address, the hash of its label. Nobody holds a private key for it. */
const synthetic = (label: string): string => new PublicKey(sha256("synthetic " + label)).toBase58();
const OTHER = synthetic("other person");

const associated = (wallet: string, mint: string, tokenProgram = SPL_TOKEN): string =>
  findAssociatedTokenAddress(new PublicKey(wallet), new PublicKey(mint), new PublicKey(tokenProgram)).address.toBase58();
/** The associated token program's candidate at one bump. The hash is written out here, apart from @bark/solana. */
const candidate = (wallet: string, mint: string, bump: number): string => new PublicKey(
  sha256(bytesOf(wallet), bytesOf(SPL_TOKEN), bytesOf(mint), Uint8Array.of(bump), bytesOf(ATA_PROGRAM), "ProgramDerivedAddress")).toBase58();
function bumpOf(address: string, wallet: string, mint: string): number {
  for (let bump = 255; bump >= 0; bump -= 1) if (candidate(wallet, mint, bump) === address) return bump;
  return assert.fail("not an associated token account of this wallet and mint");
}
/** The createAccountWithSeed address: how a temporary wrapped SOL account is usually made. */
const withLabel = (wallet: string, label: string): string =>
  new PublicKey(sha256(bytesOf(wallet), label, bytesOf(SPL_TOKEN))).toBase58();

function requestOf(trade: RecordedTrade, overrides: Partial<LaunchLabTradeIxRequest> = {}): LaunchLabTradeIxRequest {
  const data = Buffer.from(trade.dataHex, "hex");
  return {
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
    payer: roleIn(trade, "payer"),
    pool: roleIn(trade, "pool_state"),
    poolData: poolBytes(),
    userBaseToken: roleIn(trade, "user_base_token"),
    userQuoteToken: roleIn(trade, "user_quote_token"),
    amountIn: data.readBigUInt64LE(8),
    minimumAmountOut: data.readBigUInt64LE(16),
    shareFeeRate: data.readBigUInt64LE(24),
    ...overrides,
  };
}
const build = (trade: RecordedTrade, request: LaunchLabTradeIxRequest) =>
  trade === buy ? buildLaunchLabBuyExactIn(request) : buildLaunchLabSellExactIn(request);
const patched = (offset: number, patch: Uint8Array | readonly number[]): Uint8Array => {
  const bytes = poolBytes();
  bytes.set(patch, offset);
  return bytes;
};

function refused(check: LaunchLabTradeAccountCheck, code: LaunchLabTradeAccountErrorCode, mismatched: LaunchLabTradeUserRole[] = []): void {
  assert.ok(!check.ok, "expected " + code + ", but the accounts passed");
  assert.equal(check.error.code, code, check.error.message);
  assert.deepEqual(check.error.mismatched, mismatched);
  assert.ok(check.error.message.length > 0);
}
const mismatch = (check: LaunchLabTradeAccountCheck, ...roles: LaunchLabTradeUserRole[]): void =>
  refused(check, "user-account-mismatch", roles);

describe("LaunchLab trade account guard (devnet)", () => {
  test("a buy whose base account belongs to another person is refused", () => {
    // The payer would spend SOL, and the tokens bought would land in the other person's account.
    const theirs = associated(OTHER, BASE_MINT);
    mismatch(checkLaunchLabTradeAccounts(requestOf(buy, { userBaseToken: theirs })), "user_base_token");
    mismatch(checkLaunchLabTradeAccounts(requestOf(buy, { userQuoteToken: associated(OTHER, WSOL) })), "user_quote_token");
    // The same account passes for its own holder, so the refusal is about whose account it is.
    assert.ok(checkLaunchLabTradeAccounts(requestOf(buy, {
      payer: OTHER, userBaseToken: theirs, userQuoteToken: associated(OTHER, WSOL),
    })).ok);
  });

  test("a sell whose quote account belongs to another person is refused", () => {
    // The payer would give up tokens, and the SOL would land in the other person's account.
    mismatch(checkLaunchLabTradeAccounts(requestOf(sell, { userQuoteToken: associated(OTHER, WSOL) })), "user_quote_token");
    mismatch(checkLaunchLabTradeAccounts(requestOf(sell, { userBaseToken: associated(OTHER, BASE_MINT) })), "user_base_token");
    mismatch(checkLaunchLabTradeAccounts(requestOf(sell, {
      userBaseToken: associated(OTHER, BASE_MINT), userQuoteToken: associated(OTHER, WSOL),
    })), "user_base_token", "user_quote_token");
  });

  test("the payer's own associated token accounts pass, as in both recorded devnet trades", () => {
    assert.deepEqual([fixture.recorded, fixture.synthetic, fixture.cluster, fixture.commitment], [true, false, "devnet", "finalized"]);
    for (const trade of trades) {
      assert.ok(trade.succeeded);
      const check = checkLaunchLabTradeAccounts(requestOf(trade));
      assert.deepEqual(check, {
        ok: true,
        accounts: {
          payer: PAYER, pool: roleIn(trade, "pool_state"), baseMint: BASE_MINT, quoteMint: WSOL,
          userBaseToken: roleIn(trade, "user_base_token"), userQuoteToken: roleIn(trade, "user_quote_token"),
        },
      });
    }
    // The recorded addresses hash from (payer, SPL Token, mint), by a derivation that shares no code with the check.
    bumpOf(roleIn(buy, "user_base_token"), PAYER, BASE_MINT);
    bumpOf(roleIn(sell, "user_quote_token"), PAYER, WSOL);

    for (let i = 0; i < 24; i += 1) {
      const payer = synthetic("wallet " + i);
      const userBaseToken = associated(payer, BASE_MINT);
      const userQuoteToken = associated(payer, WSOL);
      bumpOf(userBaseToken, payer, BASE_MINT);
      bumpOf(userQuoteToken, payer, WSOL);
      assert.ok(checkLaunchLabTradeAccounts(requestOf(buy, { payer, userBaseToken, userQuoteToken })).ok, payer);
      // The next wallet with these accounts is refused.
      mismatch(checkLaunchLabTradeAccounts(requestOf(sell, { payer: synthetic("wallet " + (i + 1)), userBaseToken, userQuoteToken })),
        "user_base_token", "user_quote_token");
    }
  });

  test("random keys, swapped accounts and a changed payer are refused", () => {
    for (const trade of trades) {
      const own = requestOf(trade);
      for (let i = 0; i < 16; i += 1) {
        const random = synthetic("random " + i);
        mismatch(checkLaunchLabTradeAccounts({ ...own, userBaseToken: random }), "user_base_token");
        mismatch(checkLaunchLabTradeAccounts({ ...own, userQuoteToken: random }), "user_quote_token");
      }
      // Swapped: both accounts are the payer's, but each one is for the other mint.
      mismatch(checkLaunchLabTradeAccounts({ ...own, userBaseToken: own.userQuoteToken, userQuoteToken: own.userBaseToken }),
        "user_base_token", "user_quote_token");
      mismatch(checkLaunchLabTradeAccounts({ ...own, userQuoteToken: own.userBaseToken }), "user_quote_token");
      mismatch(checkLaunchLabTradeAccounts({ ...own, userBaseToken: own.userQuoteToken }), "user_base_token");
      // A changed payer with the old accounts: they are still the first payer's.
      mismatch(checkLaunchLabTradeAccounts({ ...own, payer: OTHER }), "user_base_token", "user_quote_token");
    }
  });

  test("temporary wrapped SOL accounts stay refused, even one made from the payer's address", () => {
    for (const trade of trades) {
      for (const temporary of [withLabel(PAYER, "bark-temporary-wsol"), withLabel(PAYER, ""), synthetic("fresh account")]) {
        mismatch(checkLaunchLabTradeAccounts(requestOf(trade, { userQuoteToken: temporary })), "user_quote_token");
      }
    }
  });

  test("near misses of the associated account are refused", () => {
    const bump = bumpOf(associated(PAYER, WSOL), PAYER, WSOL);
    const nearMisses = [
      associated(PAYER, WSOL, TOKEN_2022), // the same wallet and mint under the other token program
      associated(PAYER, synthetic("other mint")),
      associated(associated(PAYER, WSOL), WSOL), // the account of the account
      findAssociatedTokenAddress(new PublicKey(WSOL), new PublicKey(PAYER)).address.toBase58(), // wallet and mint exchanged
      ...[1, 2, 3].map(step => candidate(PAYER, WSOL, bump - step)), // the same inputs at a lower bump
      PAYER, WSOL, SPL_TOKEN, roleIn(sell, "quote_vault"), roleIn(sell, "creator_fee_vault"),
    ];
    for (const userQuoteToken of nearMisses) {
      mismatch(checkLaunchLabTradeAccounts(requestOf(sell, { userQuoteToken })), "user_quote_token");
    }
  });

  test("the existing builder output is unchanged: it still equals the recorded trades, with a zero share", () => {
    for (const trade of trades) {
      const request = requestOf(trade);
      const before = build(trade, request);
      assert.ok(checkLaunchLabTradeAccounts(request).ok);
      const after = build(trade, request);
      for (const ix of [before, after]) {
        assert.equal(ix.programId, LAUNCHLAB_DEVNET_PROGRAM_ID);
        assert.equal(Buffer.from(ix.data).toString("hex"), trade.dataHex);
        assert.deepEqual(ix.accounts.map(meta => [meta.pubkey, meta.isSigner, meta.isWritable]),
          trade.accounts.map(row => [row.address, row.signer, row.writable]));
        // Bark's fee stays 0: a zero share_fee_rate, and no 19th account to receive a share.
        assert.equal(Buffer.from(ix.data).readBigUInt64LE(24), 0n);
        assert.equal(ix.accounts.length, 18);
      }
    }
  });

  test("the two accounts are checked against the pool that is traded", () => {
    const other = { pool: poolOf("launch_pool").address, poolData: poolBytes("launch_pool") };
    // The recorded accounts are right for their own pool and wrong for another pool's base mint.
    mismatch(checkLaunchLabTradeAccounts(requestOf(buy, other)), "user_base_token");
    // One pool's address with the other's bytes is refused, whichever accounts are given.
    refused(checkLaunchLabTradeAccounts(requestOf(buy, { poolData: other.poolData })), "pool-mismatch");
    refused(checkLaunchLabTradeAccounts(requestOf(buy, { pool: other.pool })), "pool-mismatch");
    // Forged bytes that name an attacker's mint are refused, even with the payer's accounts for it.
    const mint = synthetic("attacker mint");
    refused(checkLaunchLabTradeAccounts(requestOf(buy, {
      poolData: patched(205, bytesOf(mint)), userBaseToken: associated(PAYER, mint),
    })), "pool-mismatch");
    refused(checkLaunchLabTradeAccounts(requestOf(sell, {
      poolData: patched(237, bytesOf(mint)), userQuoteToken: associated(PAYER, mint),
    })), "pool-mismatch");
    // One mint on both sides would give both accounts one address.
    refused(checkLaunchLabTradeAccounts(requestOf(buy, {
      poolData: patched(205, bytesOf(WSOL)), userBaseToken: associated(PAYER, WSOL),
    })), "invalid-pool");
  });

  test("a pass is about the two accounts only: the builder still refuses a closed curve", () => {
    for (const status of [1, 2]) {
      const request = requestOf(sell, { poolData: patched(17, [status]) });
      assert.ok(checkLaunchLabTradeAccounts(request).ok);
      assert.throws(() => buildLaunchLabSellExactIn(request),
        (error: unknown) => error instanceof LaunchLabTradeIxError && error.code === "curve-closed");
    }
  });

  test("malformed input gets the builder's own refusal code", () => {
    const pool = poolBytes();
    // Not a byte array, but it claims to be one and would hand over good pool bytes.
    const imitation = Object.create(Uint8Array.prototype, { [Symbol.iterator]: { value: () => pool[Symbol.iterator]() } });
    const cases: [Partial<Record<keyof LaunchLabTradeIxRequest, unknown>>, LaunchLabTradeAccountErrorCode][] = [
      ...[RAYDIUM_LAUNCHLAB_PROGRAM_ID, SPL_TOKEN, "", undefined, null, 7]
        .map((programId): [{ programId: unknown }, "wrong-program"] => [{ programId }, "wrong-program"]),
      ...["payer", "pool", "userBaseToken", "userQuoteToken"].flatMap(field =>
        ["", "0OIl", "1".repeat(31), "1".repeat(33), PAYER + " ", undefined, null, 7, new PublicKey(PAYER), [PAYER]]
          .map((value): [Record<string, unknown>, "invalid-address"] => [{ [field]: value }, "invalid-address"])),
      ...[undefined, null, "", Buffer.from(pool).toString("hex"), Array.from(pool), new DataView(pool.buffer),
        Uint16Array.from(pool), imitation, new Uint8Array(0), pool.slice(0, 428), new Uint8Array(430), patched(0, [0])]
        .map((poolData): [{ poolData: unknown }, "invalid-pool"] => [{ poolData }, "invalid-pool"]),
      ...[1, 2, 3, 4, 128, 255].map((flag): [{ poolData: unknown }, "unqualified-token-program"] =>
        [{ poolData: patched(365, [flag]) }, "unqualified-token-program"]),
    ];
    for (const [overrides, code] of cases) {
      const request = requestOf(sell, overrides as Partial<LaunchLabTradeIxRequest>);
      refused(checkLaunchLabTradeAccounts(request), code);
      assert.throws(() => buildLaunchLabSellExactIn(request),
        (error: unknown) => error instanceof LaunchLabTradeIxError && error.code === code, "the builder's code for " + code);
    }
    for (const request of [null, undefined, "request", 7]) {
      refused(checkLaunchLabTradeAccounts(request as unknown as LaunchLabTradeIxRequest), "invalid-request");
    }
  });

  test("Token-2022 associated accounts do not pass for a flagged pool", () => {
    // Under flag 1 the base mint is Token-2022. The matching address is still refused, since that program is unqualified.
    refused(checkLaunchLabTradeAccounts(requestOf(buy, {
      poolData: patched(365, [1]), userBaseToken: associated(PAYER, BASE_MINT, TOKEN_2022),
    })), "unqualified-token-program");
  });

  test("each field is read once, and the pass returns the values that were compared", () => {
    const own = requestOf(buy);
    const reads: Record<string, number> = {};
    // After its first read, every field turns into the other person's value or an empty one.
    const later: Record<string, unknown> = {
      ...own, payer: OTHER, userBaseToken: associated(OTHER, BASE_MINT), userQuoteToken: associated(OTHER, WSOL), poolData: new Uint8Array(0),
    };
    const shifting = new Proxy(own, {
      get(target, name) {
        const field = String(name);
        reads[field] = (reads[field] ?? 0) + 1;
        return reads[field] === 1 ? Reflect.get(target, name) : later[field];
      },
    });
    const check = checkLaunchLabTradeAccounts(shifting);
    assert.ok(check.ok);
    assert.deepEqual([check.accounts.payer, check.accounts.userBaseToken, check.accounts.userQuoteToken],
      [own.payer, own.userBaseToken, own.userQuoteToken]);
    assert.deepEqual(reads, { programId: 1, payer: 1, pool: 1, poolData: 1, userBaseToken: 1, userQuoteToken: 1 });

    // A field that throws never turns into a pass.
    const broken = Object.defineProperty(requestOf(buy), "payer", { get() { throw new RangeError("unreadable payer"); } });
    assert.throws(() => checkLaunchLabTradeAccounts(broken), RangeError);
  });

  test("pool bytes come from memory, never from a caller's own length, iterator or slice", () => {
    const mint = synthetic("attacker mint");
    const forged = patched(205, bytesOf(mint));
    class Lying extends Uint8Array {
      override get length(): number { return 429; }
      override slice(): Uint8Array<ArrayBuffer> { return forged.slice(48, 80) as Uint8Array<ArrayBuffer>; }
      override [Symbol.iterator](): ArrayIterator<number> { return forged[Symbol.iterator](); }
    }
    // The real bytes decide: they pass with the real accounts, and the forged view is never seen.
    const honest = new Lying(429);
    honest.set(poolBytes());
    assert.ok(checkLaunchLabTradeAccounts(requestOf(buy, { poolData: honest })).ok);
    mismatch(checkLaunchLabTradeAccounts(requestOf(buy, { poolData: honest, userBaseToken: associated(PAYER, mint) })), "user_base_token");
    // Too few real bytes stay too few, whatever length is claimed.
    refused(checkLaunchLabTradeAccounts(requestOf(buy, { poolData: new Lying(8) })), "invalid-pool");
    // A view inside a larger buffer reads the same as its own copy.
    const padded = new Uint8Array(500);
    padded.set(poolBytes(), 40);
    assert.ok(checkLaunchLabTradeAccounts(requestOf(buy, { poolData: padded.subarray(40, 469) })).ok);
  });

  test("the check is pure, its results are frozen and refusals never repeat a value", () => {
    const request = Object.freeze(requestOf(sell));
    const bytes = Buffer.from(request.poolData);
    const first = checkLaunchLabTradeAccounts(request);
    assert.deepEqual(checkLaunchLabTradeAccounts(request), first);
    assert.ok(Buffer.from(request.poolData).equals(bytes), "the pool bytes are not modified");
    assert.ok(first.ok && Object.isFrozen(first) && Object.isFrozen(first.accounts));

    const theirs = associated(OTHER, WSOL);
    const second = checkLaunchLabTradeAccounts({ ...request, userQuoteToken: theirs });
    assert.ok(!second.ok && Object.isFrozen(second) && Object.isFrozen(second.error) && Object.isFrozen(second.error.mismatched));
    assert.equal(second.error.message, "user_quote_token: not the payer's associated token account for the pool's mint");
    for (const value of [theirs, PAYER, request.userQuoteToken]) assert.ok(!second.error.message.includes(value));
    const mainnet = checkLaunchLabTradeAccounts({ ...request, programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID });
    assert.ok(!mainnet.ok && !mainnet.error.message.includes(RAYDIUM_LAUNCHLAB_PROGRAM_ID));
  });
});
