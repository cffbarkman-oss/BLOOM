// Offline by default. The capture modes replay pinned, finalized devnet locators.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { readFileSync, readdirSync } from "node:fs";
import { decodeBase58, findProgramAddress, PublicKey, SYSTEM_PROGRAM, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM } from "@bark/solana";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { profile } from "@bark/frontier-gates/profile";
import { decodeRaydiumInstruction, launchLab, inspectLaunchSwap } from "../../packages/frontier-solana/dist/src/instruction-data.js";
import { inspectLaunchAccount } from "../../packages/frontier-solana/dist/src/launchlab-layout.js";
import { sha256 } from "../check-recorded-fixtures.mjs";

const directory = new URL("../../packages/frontier-solana/test/fixtures/recorded/devnet/", import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, directory), "utf8"));
const labels = { recorded: true, synthetic: false, cluster: "devnet", profile: "devnet", commitment: "finalized" };
const records = readdirSync(directory).filter(name => /^raydium-.*\.json$/.test(name)).sort()
  .map(read).filter(record => record.programId === launchLab);
assert(records.length > 0);
for (const record of records) {
  for (const [key, value] of Object.entries(labels)) assert.equal(record[key], value);
  assert.equal(record.status, "succeeded");
}
assert.equal(new Set(records.map(record => record.transactionSha256)).size, records.length);

async function rpc(method, params, attempt = 0) {
  await delay(350);
  const response = await fetch("https://api.devnet.solana.com/", {
    method: "POST", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (response.status === 429 && attempt < 2) {
    await response.body?.cancel();
    const seconds = Number(response.headers.get("retry-after"));
    if (seconds > 60) throw Error("RPC requests paused by provider");
    await delay(Math.max(2000 * 2 ** attempt, seconds * 1000 || 0));
    return rpc(method, params, attempt + 1);
  }
  assert(response.ok, "Public RPC HTTP failure");
  const reply = await response.json();
  assert(reply.jsonrpc === "2.0" && reply.id === 1 && !reply.error && reply.result, "Finalized RPC read failed");
  return reply.result;
}

// Keep only comparisons and digests. Account-state reads have their own slot.
// With withBytes (--capture-account-bytes, rev12-w-006) it also keeps the raw
// account bytes and the non-wallet witnesses an offline test needs to recompute
// the field matches: instruction account addresses (never position 0, the
// payer), vault decimals and token programs, the TradeEvent and the creation
// event's fixed tail (never its name, symbol or URI).
async function layoutEvidence(record, parsed, signature, withBytes = false) {
  assert.equal(record.instructions.length, 1);
  const [ix] = record.instructions;
  const trade = inspectLaunchSwap(launchLab, Buffer.from(ix.dataBase64, "base64"), ix.accountIndices);
  assert.equal(trade.status, "documented");
  assert.equal(trade.shareFeeRate, 0n);
  const keys = parsed.transaction.message.accountKeys;
  const at = position => keys[ix.accountIndices[position]].pubkey;
  const result = await rpc("getMultipleAccounts", [[at(2), at(3), at(4)],
    { commitment: "finalized", encoding: "base64", minContextSlot: parsed.slot }]);
  assert(Number.isSafeInteger(result.context.slot) && result.context.slot >= parsed.slot);
  const states = result.value.map((account, i) => {
    assert.equal(account.data[1], "base64");
    assert.equal(account.executable, false);
    const bytes = Buffer.from(account.data[0], "base64");
    const decoded = inspectLaunchAccount(account.owner, bytes);
    assert.equal(decoded.status, "documented");
    assert.equal(decoded.kind, ["global_config", "platform_config", "pool_state"][i]);
    return { decoded, digest: sha256(bytes), size: bytes.length, dataHex: bytes.toString("hex") };
  });
  const global = states[0].decoded.fields, pool = states[2].decoded.fields;
  const address = value => new PublicKey(value).toBase58();
  const derive = (...seeds) => findProgramAddress(seeds, new PublicKey(launchLab));
  const checkedPool = [];
  for (const [field, position] of [["global_config", 2], ["platform_config", 3], ["base_mint", 9],
    ["quote_mint", 10], ["base_vault", 7], ["quote_vault", 8]]) {
    assert.equal(address(pool[field]), at(position));
    checkedPool.push(field);
  }
  assert.equal(address(global.quote_mint), at(10));
  const index = Buffer.alloc(2);
  index.writeUInt16LE(global.index);
  assert.equal(derive("global_config", global.quote_mint, Uint8Array.of(global.curve_type), index).address.toBase58(), at(2));
  const platformWalletMatches = derive("platform_config", states[1].decoded.fields.platform_fee_wallet).address.toBase58() === at(3);
  const auth = derive("vault_auth_seed");
  assert.equal(auth.address.toBase58(), at(1));
  assert.equal(auth.bump, pool.auth_bump);
  assert.equal(derive("__event_authority").address.toBase58(), at(13));
  assert.equal(at(14), launchLab);
  assert.equal(at(15), SYSTEM_PROGRAM.toBase58());
  const feeVaultDerivation = [];
  for (const [owner, position] of [[pool.platform_config, 16], [pool.creator, 17]]) {
    const prefix = position === 16 ? "platform_fee_vault_seed" : "creator_fee_vault_seed";
    const prefixed = derive(prefix, owner, pool.quote_mint).address.toBase58() === at(position);
    const legacy = derive(owner, pool.quote_mint).address.toBase58() === at(position);
    assert.notEqual(prefixed, legacy, "Fee vault requires one matching documented derivation");
    feeVaultDerivation.push(prefixed ? "prefixed" : "legacy");
  }
  let tokenFlags = 0;
  const vaults = [];
  for (const [position, mint, program, decimals] of [[7, 9, 11, "base_decimals"], [8, 10, 12, "quote_decimals"]]) {
    const balance = parsed.meta.postTokenBalances.find(b => b.accountIndex === ix.accountIndices[position]);
    assert.equal(balance.mint, at(mint));
    assert.equal(balance.owner, at(1));
    assert.equal(balance.programId, at(program));
    assert.equal(balance.uiTokenAmount.decimals, pool[decimals]);
    assert(SPL_TOKEN_PROGRAM.equals(balance.programId) || TOKEN_2022_PROGRAM.equals(balance.programId));
    if (TOKEN_2022_PROGRAM.equals(balance.programId)) tokenFlags |= position === 7 ? 1 : 2;
    vaults.push({ position, decimals: balance.uiTokenAmount.decimals, tokenProgram: balance.programId });
  }
  assert.equal(pool.token_program_flag, tokenFlags);
  checkedPool.push("auth_bump", "creator", "base_decimals", "quote_decimals", "token_program_flag");
  // Each selected transaction contains exactly one TradeEvent, logged by
  // LaunchLab itself (the invocation stack can include nested token programs).
  const stack = [], events = [], creations = [];
  for (const line of parsed.meta.logMessages) {
    const invoke = /^Program (\w+) invoke \[\d+\]$/.exec(line);
    if (invoke) stack.push(invoke[1]);
    else if (/^Program \w+ success$/.test(line)) stack.pop();
    else if (line.startsWith("Program data: ") && stack.at(-1) === launchLab) {
      const data = Buffer.from(line.slice("Program data: ".length), "base64");
      const discriminator = data.subarray(0, 8).toString("hex");
      if (discriminator === "bddb7fd34ee661ee") events.push(data);
      if (discriminator === "97d7e20976a173ae") creations.push(data);
    }
  }
  let creationTailHex = null;
  if (record.creation) {
    assert.equal(creations.length, 1);
    const [create] = creations;
    assert.equal(address(create.subarray(8, 40)), at(4));
    assert.equal(address(create.subarray(40, 72)), address(pool.creator));
    assert.equal(address(create.subarray(72, 104)), at(2));
    assert.equal(create[104], pool.base_decimals);
    let offset = 105;
    // Skip the length-delimited mint name, symbol and URI without retaining them.
    for (let i = 0; i < 3; i++) offset += 4 + create.readUInt32LE(offset);
    assert.equal(create.length - offset, 51);
    creationTailHex = create.subarray(offset).toString("hex");
    assert.equal(create[offset++], 0); // constant curve
    for (const field of ["supply", "total_base_sell", "total_quote_fund_raising"]) {
      assert.equal(create.readBigUInt64LE(offset), pool[field]);
      offset += 8;
    }
    assert.equal(create[offset++], pool.migrate_type);
    for (const field of ["total_locked_amount", "cliff_period", "unlock_period"]) {
      assert.equal(create.readBigUInt64LE(offset), pool["vesting_schedule." + field]);
      checkedPool.push("vesting_schedule." + field);
      offset += 8;
    }
    assert.equal(create[offset], pool.amm_creator_fee_on);
    checkedPool.push("supply", "total_quote_fund_raising", "migrate_type", "amm_creator_fee_on");
  }
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.length, 147);
  assert.equal(address(event.subarray(8, 40)), at(4));
  for (const [i, field] of ["total_base_sell", "virtual_base", "virtual_quote"].entries()) {
    assert.equal(event.readBigUInt64LE(40 + 8 * i), pool[field]);
    checkedPool.push(field);
  }
  // These are equality witnesses only. The bank read was later than the trade.
  for (const [field, value] of [["real_base", event.readBigUInt64LE(80)],
    ["real_quote", event.readBigUInt64LE(88)], ["status", event[145]]]) {
    if (pool[field] === value) checkedPool.push(field);
  }
  assert.equal(event.readBigUInt64LE(96), trade.amounts.amountIn);
  assert(event.readBigUInt64LE(104) >= trade.amounts.minimumAmountOut);
  assert.equal(event.readBigUInt64LE(136), 0n);
  assert.equal(event[144], trade.action === "buy_exact_in" ? 0 : 1);
  assert.equal(event[146], 1);
  const evidence = { signatureSha256: sha256(decodeBase58(signature)), transactionSha256: record.transactionSha256,
    transactionSlot: record.slot, transactionIndex: record.transactionIndex, action: trade.action,
    instruction: { outerIndex: ix.outerIndex, dataBase64: ix.dataBase64, accountIndices: ix.accountIndices },
    accountReadSlot: String(result.context.slot), accounts: states.map(({ decoded, digest, size }) =>
      ({ kind: decoded.kind, size, dataSha256: digest })),
    matchedFields: { pool_state: checkedPool, global_config: ["quote_mint", "curve_type", "index"], platform_config: platformWalletMatches ? ["platform_fee_wallet"] : [] },
    feeVaultDerivation, suffix: trade.accounts.slice(15).map(account => account.role),
    amountIn: String(trade.amounts.amountIn), minimumAmountOut: String(trade.amounts.minimumAmountOut),
    eventAmountOut: String(event.readBigUInt64LE(104)), shareFeeRate: String(trade.shareFeeRate) };
  if (!withBytes) return evidence;
  return { ...evidence, accounts: states.map(({ decoded, digest, size, dataHex }, i) =>
    ({ kind: decoded.kind, position: 2 + i, size, dataSha256: digest, dataHex })),
    instructionAccounts: [1, 2, 3, 4, 7, 8, 9, 10, 16, 17].map(position => ({ position, address: at(position) })),
    vaults, tradeEventHex: event.toString("hex"), creationTailHex };
}

async function capture(layout = false, withBytes = false) {
  await requireCluster({ getGenesisHash: () => rpc("getGenesisHash", []) }, "devnet");
  const options = { commitment: "finalized", maxSupportedTransactionVersion: 0 };
  const ids = new Map(); // Only ordinal equality labels leave this process.
  const transactions = [];
  const locators = layout ? [...records, { slot: "530307172", transactionIndex: 26, creation: true,
    transactionSha256: "sha256:40cad4d4fe6d3e07b77ed251c127678196526694254c12a5e4c33047dd20af04" }] : records;
  for (const record of locators) {
    const block = await rpc("getBlock", [Number(record.slot), { ...options, transactionDetails: "signatures", rewards: false }]);
    const signature = block.signatures[record.transactionIndex];
    assert.equal(typeof signature, "string");
    const get = encoding => rpc("getTransaction", [signature, { ...options, encoding }]);
    const parsed = await get("jsonParsed");
    const raw = await get("base64");
    assert.equal(String(parsed.slot), record.slot);
    assert.equal(raw.slot, parsed.slot);
    assert.equal(raw.transaction[1], "base64");
    assert.equal(sha256(Buffer.from(raw.transaction[0], "base64")), record.transactionSha256);
    assert(parsed.transaction.signatures[0] === signature, "Parsed signature mismatch");
    assert.equal(parsed.meta.err, null);
    assert.equal(raw.meta.err, null);
    const message = parsed.transaction.message;
    if (record.creation) {
      const actual = message.instructions[7];
      assert.equal(actual.programId, launchLab);
      record.instructions = [{ outerIndex: 7, innerIndex: null, dataBase64: Buffer.from(decodeBase58(actual.data)).toString("base64"),
        accountIndices: actual.accounts.map(address => message.accountKeys.findIndex(key => key.pubkey === address)) }];
    }
    const owners = new Map();
    for (const field of ["preTokenBalances", "postTokenBalances"]) {
      assert.deepEqual(parsed.meta[field], raw.meta[field]);
      for (const balance of parsed.meta[field] ?? []) {
        assert(Number.isInteger(balance.accountIndex) && message.accountKeys[balance.accountIndex]);
        assert.equal(typeof balance.programId, "string");
        if (owners.has(balance.accountIndex)) assert.equal(owners.get(balance.accountIndex), balance.programId);
        owners.set(balance.accountIndex, balance.programId);
      }
    }
    for (const ix of record.instructions) {
      const actual = ix.innerIndex === null ? message.instructions[ix.outerIndex] :
        parsed.meta.innerInstructions.find(group => group.index === ix.outerIndex)?.instructions[ix.innerIndex];
      assert(actual?.programId === launchLab);
      assert(Buffer.from(decodeBase58(actual.data)).toString("base64") === ix.dataBase64);
      assert.deepEqual(actual.accounts, ix.accountIndices.map(index => message.accountKeys[index].pubkey));
    }
    if (layout) {
      transactions.push(await layoutEvidence(record, parsed, signature, withBytes));
      continue;
    }
    const accounts = message.accountKeys.map(({ pubkey, signer, writable }, index) => {
      assert.equal(typeof signer, "boolean");
      assert.equal(typeof writable, "boolean");
      if (!ids.has(pubkey)) ids.set(pubkey, ids.size);
      return { identity: ids.get(pubkey), signer, writable, ownerProgram: owners.get(index) ?? null };
    });
    transactions.push({ transactionSha256: record.transactionSha256, accounts });
  }
  if (layout) return { ...labels, programId: launchLab, observedAt: new Date().toISOString(),
    sourceHost: "api.devnet.solana.com", qualification: "unqualified", ...(withBytes ? { evidence: "account-bytes" } : {}), transactions };
  return { ...labels, sourceHost: "api.devnet.solana.com", transactions };
}

function tabulate(evidence) {
  for (const [key, value] of Object.entries(labels)) assert.equal(evidence[key], value);
  assert.equal(evidence.sourceHost, "api.devnet.solana.com");
  assert.equal(evidence.transactions.length, records.length);
  const rows = [];
  const identities = new Map();
  const samples = new Map();
  for (const record of records) {
    const snapshot = evidence.transactions.find(tx => tx.transactionSha256 === record.transactionSha256);
    assert(snapshot, "Missing transaction privilege evidence");
    for (const ix of record.instructions) {
      const trade = decodeRaydiumInstruction(launchLab, Buffer.from(ix.dataBase64, "base64"), ix.accountIndices);
      assert.equal(trade.status, "decoded");
      assert.equal(trade.action, ix.action);
      if (!samples.has(ix.action)) samples.set(ix.action, new Set());
      samples.get(ix.action).add(record.transactionSha256);
      for (const [position, index] of ix.accountIndices.entries()) {
        const { identity, signer, writable, ownerProgram } = snapshot.accounts[index];
        assert(Number.isSafeInteger(identity) && identity >= 0);
        assert.equal(typeof signer, "boolean");
        assert.equal(typeof writable, "boolean");
        assert(ownerProgram === null || typeof ownerProgram === "string");
        if (!identities.has(position)) identities.set(position, new Set());
        identities.get(position).add(identity);
        rows.push({ slot: record.slot, transactionIndex: record.transactionIndex, outerIndex: ix.outerIndex,
          innerIndex: ix.innerIndex, action: ix.action, position, index, identity, signer, writable, ownerProgram });
      }
    }
  }
  return { ...labels, qualification: "unqualified", samples: Object.fromEntries([...samples].map(([k, v]) => [k, v.size])),
    rows: rows.map(row => ({ ...row, sampleStability: identities.get(row.position).size === 1 ? "same-in-sample" : "varies-in-sample" })) };
}

const args = process.argv.slice(2);
if (args.length === 1 && ["--capture", "--capture-layout", "--capture-account-bytes"].includes(args[0])) {
  assert.equal(profile, "devnet");
  console.log(JSON.stringify(await capture(args[0] !== "--capture", args[0] === "--capture-account-bytes"), null, 2));
} else {
  assert.equal(args.length, 0);
  assert.equal(profile, "test");
  console.log(JSON.stringify(tabulate(read("launchlab-accounts.recorded.json")), null, 2));
}
