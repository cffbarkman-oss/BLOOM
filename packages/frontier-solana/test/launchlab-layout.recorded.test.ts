import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { inspectLaunchSwap, launchLab } from "../src/instruction-data.js";
import { inspectLaunchAccount } from "../src/launchlab-layout.js";

const read = (file: string) => JSON.parse(readFileSync(new URL("../../test/fixtures/recorded/devnet/" + file, import.meta.url), "utf8"));
const sha256 = (bytes: Uint8Array) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// A 32-byte account address from its base58 text. Leading "1"s are the leading zero bytes.
function address32(text: string) {
  let value = 0n;
  for (const character of text) {
    const digit = alphabet.indexOf(character);
    assert(digit >= 0);
    value = value * 58n + BigInt(digit);
  }
  assert(value < 2n ** 256n);
  return Buffer.from(value.toString(16).padStart(64, "0"), "hex");
}
const program = address32(launchLab);

// The bump at which LaunchLab's program-derived address for these seeds equals
// the given address, or undefined. Matching a known address needs no curve check.
function bumpFor(address: Uint8Array, ...seeds: readonly (string | Uint8Array)[]) {
  for (let bump = 255; bump >= 0; bump--) {
    const hash = createHash("sha256");
    for (const seed of seeds) hash.update(seed);
    if (hash.update(Uint8Array.of(bump)).update(program).update("ProgramDerivedAddress").digest().equals(address)) return bump;
  }
  return undefined;
}

// Absolute offsets written out field by field for the three documented account
// structs, not computed from the decoder's grouped table: a field moved or
// swapped inside the decoder reads other bytes than these. Numbers are byte widths.
type Encoding = "u8" | "u16" | "u64" | number;
const width = (encoding: Encoding) => typeof encoding === "number" ? encoding : { u8: 1, u16: 2, u64: 8 }[encoding];
const documented: Readonly<Record<string, readonly (readonly [string, number, Encoding])[]>> = {
  pool_state: [
    ["epoch", 8, "u64"], ["auth_bump", 16, "u8"], ["status", 17, "u8"], ["base_decimals", 18, "u8"],
    ["quote_decimals", 19, "u8"], ["migrate_type", 20, "u8"], ["supply", 21, "u64"], ["total_base_sell", 29, "u64"],
    ["virtual_base", 37, "u64"], ["virtual_quote", 45, "u64"], ["real_base", 53, "u64"], ["real_quote", 61, "u64"],
    ["total_quote_fund_raising", 69, "u64"], ["quote_protocol_fee", 77, "u64"], ["platform_fee", 85, "u64"],
    ["migrate_fee", 93, "u64"], ["vesting_schedule.total_locked_amount", 101, "u64"],
    ["vesting_schedule.cliff_period", 109, "u64"], ["vesting_schedule.unlock_period", 117, "u64"],
    ["vesting_schedule.start_time", 125, "u64"], ["vesting_schedule.allocated_share_amount", 133, "u64"],
    ["global_config", 141, 32], ["platform_config", 173, 32], ["base_mint", 205, 32], ["quote_mint", 237, 32],
    ["base_vault", 269, 32], ["quote_vault", 301, 32], ["creator", 333, 32], ["token_program_flag", 365, "u8"],
    ["amm_creator_fee_on", 366, "u8"], ["platform_vesting_share", 367, "u64"], ["padding", 375, 54],
  ],
  global_config: [
    ["epoch", 8, "u64"], ["curve_type", 16, "u8"], ["index", 17, "u16"], ["migrate_fee", 19, "u64"],
    ["trade_fee_rate", 27, "u64"], ["max_share_fee_rate", 35, "u64"], ["min_base_supply", 43, "u64"],
    ["max_lock_rate", 51, "u64"], ["min_base_sell_rate", 59, "u64"], ["min_base_migrate_rate", 67, "u64"],
    ["min_quote_fund_raising", 75, "u64"], ["quote_mint", 83, 32], ["protocol_fee_owner", 115, 32],
    ["migrate_fee_owner", 147, 32], ["migrate_to_amm_wallet", 179, 32], ["migrate_to_cpswap_wallet", 211, 32],
    ["padding_alignment", 243, 8], ["padding", 251, 120],
  ],
  platform_config: [
    ["epoch", 8, "u64"], ["platform_fee_wallet", 16, 32], ["platform_nft_wallet", 48, 32], ["platform_scale", 80, "u64"],
    ["creator_scale", 88, "u64"], ["burn_scale", 96, "u64"], ["fee_rate", 104, "u64"], ["name", 112, 64],
    ["web", 176, 256], ["img", 432, 256], ["cpswap_config", 688, 32], ["creator_fee_rate", 720, "u64"],
    ["transfer_fee_extension_auth", 728, 32], ["platform_vesting_wallet", 760, 32], ["platform_vesting_scale", 792, "u64"],
    ["platform_cp_creator", 800, 32], ["restrict_global_config", 832, "u8"], ["restrict_curve_param", 833, "u8"],
    ["curve_rule_manager", 834, 32], ["padding", 866, 78],
  ],
};
function valueAt(bytes: Buffer, offset: number, encoding: Encoding) {
  if (encoding === "u8") return bytes.readUInt8(offset);
  if (encoding === "u16") return bytes.readUInt16LE(offset);
  if (encoding === "u64") return bytes.readBigUInt64LE(offset);
  return bytes.subarray(offset, offset + encoding);
}
const splToken = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const token2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

interface ByteObservation {
  accounts: { kind: string; position: number; size: number; dataSha256: string; dataHex: string }[];
  accountReadSlot: string;
  instructionAccounts: { position: number; address: string }[];
  vaults: { position: number; decimals: number; tokenProgram: string }[];
  tradeEventHex: string;
  creationTailHex: string | null;
  [comparison: string]: unknown;
}

it("signature digests bind observed zero-share layouts to their devnet transactions", async t => {
  const bundle = read("launchlab-layout.recorded.json");
  assert.deepEqual([bundle.recorded, bundle.synthetic, bundle.profile, bundle.cluster, bundle.commitment,
    bundle.qualification, bundle.programId], [true, false, "devnet", "devnet", "finalized", "unqualified", launchLab]);
  const bySignature = new Map([
    ["sha256:1965ae469a0d067afd68bd5702a0f1ca2633fe497ffcf62603596abebb9ea9dd", "buy"],
    ["sha256:93b2fcfbc2b82f699882d8160dd35d869cbf19caa8eb953a5a28e76bb3053efe", "sell"],
    ["sha256:47abe2e967392ea0ed29fbcc677466b85f2abca3a3b8df9697bb5f1996aa3598", "creation"],
  ]);
  assert.equal(bundle.transactions.length, bySignature.size);
  for (const observation of bundle.transactions) {
    const direction = bySignature.get(observation.signatureSha256);
    assert.ok(direction);
    bySignature.delete(observation.signatureSha256);
    const ix = observation.instruction;
    if (direction === "creation") {
      assert.deepEqual([observation.transactionSha256, observation.transactionSlot, observation.transactionIndex, ix.outerIndex],
        ["sha256:40cad4d4fe6d3e07b77ed251c127678196526694254c12a5e4c33047dd20af04", "530307172", 26, 7]);
      assert(observation.matchedFields.pool_state.includes("vesting_schedule.cliff_period"));
      assert.deepEqual(observation.matchedFields.platform_config, []);
    } else {
      const original = read("raydium-" + direction + "-exact-in.json");
      assert.deepEqual([observation.transactionSha256, observation.transactionSlot, observation.transactionIndex],
        [original.transactionSha256, original.slot, original.transactionIndex]);
      const [previous] = original.instructions;
      assert.deepEqual(ix, { outerIndex: previous.outerIndex, dataBase64: previous.dataBase64, accountIndices: previous.accountIndices });
    }
    const trade = inspectLaunchSwap(launchLab, Buffer.from(ix.dataBase64, "base64"), ix.accountIndices);
    assert.equal(trade.status, "documented");
    assert.equal(trade.action, observation.action);
    assert.equal(trade.amounts.amountIn, BigInt(observation.amountIn));
    assert.equal(trade.amounts.minimumAmountOut, BigInt(observation.minimumAmountOut));
    assert.equal(trade.shareFeeRate, BigInt(observation.shareFeeRate));
    assert(BigInt(observation.eventAmountOut) >= BigInt(observation.minimumAmountOut));
    assert.deepEqual(trade.accounts.slice(15).map(row => row.role), observation.suffix);
    assert.deepEqual(observation.feeVaultDerivation, direction === "creation" ? ["legacy", "legacy"] : ["prefixed", "prefixed"]);
    assert(BigInt(observation.accountReadSlot) > BigInt(observation.transactionSlot));
  }

  // rev12-w-006: the same three signatures, read again with the raw account
  // bytes. Each account hashes to the digest the bundle above recorded, so its
  // matchedFields claims can be recomputed offline from the transaction witnesses.
  await t.test("recorded account bytes pin every field offset and recompute the bundle's matched fields", () => {
    const capture = read("launchlab-account-bytes.recorded.json");
    assert.deepEqual([capture.recorded, capture.synthetic, capture.profile, capture.cluster, capture.commitment,
      capture.qualification, capture.programId, capture.sourceHost, capture.evidence],
    [true, false, "devnet", "devnet", "finalized", "unqualified", launchLab, "api.devnet.solana.com", "account-bytes"]);
    assert.equal(new Date(capture.observedAt).toISOString(), capture.observedAt);
    assert(capture.observedAt > bundle.observedAt);
    const observations: ByteObservation[] = capture.transactions;
    assert.equal(observations.length, bundle.transactions.length);
    let distinctPlatformWallets = false;
    for (const [i, observation] of observations.entries()) {
      const { accounts, accountReadSlot, instructionAccounts, vaults, tradeEventHex, creationTailHex, ...comparisons } = observation;
      const { accounts: earlierAccounts, accountReadSlot: earlierRead, ...earlier } = bundle.transactions[i];
      assert.deepEqual(comparisons, earlier);
      assert(BigInt(accountReadSlot) > BigInt(earlierRead));
      assert.deepEqual(instructionAccounts.map(row => row.position), [1, 2, 3, 4, 7, 8, 9, 10, 16, 17]);
      const address = (position: number) => address32(instructionAccounts.find(row => row.position === position)!.address);

      const [global, platform, pool] = accounts.map((account, j) => {
        const bytes = Buffer.from(account.dataHex, "hex");
        assert.equal(bytes.toString("hex"), account.dataHex);
        assert.equal(sha256(bytes), account.dataSha256);
        assert.deepEqual([account.kind, account.position, account.size, account.dataSha256],
          [earlierAccounts[j].kind, 2 + j, earlierAccounts[j].size, earlierAccounts[j].dataSha256]);
        const decoded = inspectLaunchAccount(launchLab, bytes);
        assert.equal(decoded.status, "documented");
        assert.equal(decoded.kind, account.kind);
        const slots = documented[account.kind];
        assert.deepEqual(Object.keys(decoded.fields).sort(), slots.map(([name]) => name).sort());
        let next = 8;
        for (const [name, offset, encoding] of slots) {
          assert.equal(offset, next, name);
          next += width(encoding);
          const expected = valueAt(bytes, offset, encoding);
          const actual: number | bigint | Uint8Array = decoded.fields[name];
          assert.deepEqual(actual instanceof Uint8Array ? Buffer.from(actual) : actual, expected, name);
        }
        assert.equal(next, bytes.length);
        return decoded.fields;
      });
      const raw = (value: unknown) => Buffer.from(value as Uint8Array);
      const claims = earlier.matchedFields as Record<"pool_state" | "global_config" | "platform_config", string[]>;
      distinctPlatformWallets ||= !raw(platform.platform_fee_wallet).equals(raw(platform.platform_nft_wallet));
      assert.notEqual(pool.virtual_base, pool.virtual_quote);

      // Witnesses outside the account bytes, as the capture compared them.
      const matched: string[] = [];
      for (const [field, position] of [["global_config", 2], ["platform_config", 3], ["base_mint", 9],
        ["quote_mint", 10], ["base_vault", 7], ["quote_vault", 8]] as const) {
        assert.deepEqual(raw(pool[field]), address(position), field);
        matched.push(field);
      }
      assert.deepEqual(raw(global.quote_mint), address(10));
      const index = Buffer.alloc(2);
      index.writeUInt16LE(global.index as number);
      assert.notEqual(bumpFor(address(2), "global_config", raw(global.quote_mint), Uint8Array.of(global.curve_type as number), index), undefined);
      assert.deepEqual(claims.global_config, ["quote_mint", "curve_type", "index"]);
      const walletMatches = bumpFor(address(3), "platform_config", raw(platform.platform_fee_wallet)) !== undefined;
      assert.deepEqual(walletMatches ? ["platform_fee_wallet"] : [], claims.platform_config);
      assert.equal(bumpFor(address(1), "vault_auth_seed"), pool.auth_bump);
      const derivations = earlier.feeVaultDerivation as string[];
      for (const [j, [owner, prefix]] of ([[pool.platform_config, "platform_fee_vault_seed"], [pool.creator, "creator_fee_vault_seed"]] as const).entries()) {
        const vault = address(16 + j);
        assert.equal(bumpFor(vault, prefix, raw(owner), raw(pool.quote_mint)) !== undefined, derivations[j] === "prefixed");
        assert.equal(bumpFor(vault, raw(owner), raw(pool.quote_mint)) !== undefined, derivations[j] === "legacy");
      }
      assert.deepEqual(vaults.map(row => row.position), [7, 8]);
      let flags = 0;
      for (const [j, row] of vaults.entries()) {
        assert.equal(row.decimals, pool[j ? "quote_decimals" : "base_decimals"]);
        assert(row.tokenProgram === splToken || row.tokenProgram === token2022);
        if (row.tokenProgram === token2022) flags |= j ? 2 : 1;
      }
      assert.equal(pool.token_program_flag, flags);
      matched.push("auth_bump", "creator", "base_decimals", "quote_decimals", "token_program_flag");

      const creation = comparisons.transactionSlot === "530307172";
      assert.equal(creationTailHex !== null, creation);
      if (creationTailHex !== null) {
        // The creation event's 51 bytes after its name, symbol and URI.
        const tail = Buffer.from(creationTailHex, "hex");
        assert.equal(tail.length, 51);
        assert.equal(tail[0], 0); // constant-product curve
        assert.deepEqual([tail.readBigUInt64LE(1), tail.readBigUInt64LE(9), tail.readBigUInt64LE(17), tail[25],
          tail.readBigUInt64LE(26), tail.readBigUInt64LE(34), tail.readBigUInt64LE(42), tail[50]],
        [pool.supply, pool.total_base_sell, pool.total_quote_fund_raising, pool.migrate_type,
          pool["vesting_schedule.total_locked_amount"], pool["vesting_schedule.cliff_period"],
          pool["vesting_schedule.unlock_period"], pool.amm_creator_fee_on]);
        matched.push("vesting_schedule.total_locked_amount", "vesting_schedule.cliff_period", "vesting_schedule.unlock_period",
          "supply", "total_quote_fund_raising", "migrate_type", "amm_creator_fee_on");
      }
      const event = Buffer.from(tradeEventHex, "hex");
      assert.equal(event.length, 147);
      assert.equal(event.subarray(0, 8).toString("hex"), "bddb7fd34ee661ee");
      assert.deepEqual(event.subarray(8, 40), address(4));
      for (const [j, field] of ["total_base_sell", "virtual_base", "virtual_quote"].entries()) {
        assert.equal(event.readBigUInt64LE(40 + 8 * j), pool[field], field);
        matched.push(field);
      }
      // Equality witnesses only: the account read came after the trade.
      for (const [field, value] of [["real_base", event.readBigUInt64LE(80)], ["real_quote", event.readBigUInt64LE(88)],
        ["status", event[145]]] as const) {
        if (pool[field] === value) matched.push(field);
      }
      assert.equal(event.readBigUInt64LE(96), BigInt(comparisons.amountIn as string));
      assert.equal(event.readBigUInt64LE(104), BigInt(comparisons.eventAmountOut as string));
      assert.deepEqual(matched, claims.pool_state);
    }
    // At least one recorded platform config tells the two wallet fields apart.
    assert(distinctPlatformWallets);
  });
});
