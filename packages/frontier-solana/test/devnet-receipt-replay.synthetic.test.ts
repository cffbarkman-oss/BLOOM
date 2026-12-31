/**
 * SYNTHETIC getTransaction replies around RECORDED devnet trades. The instruction bytes and account positions
 * are those of test/fixtures/recorded/devnet/. Addresses, signatures, slots and blockhashes are made here. Offline.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inspect } from "node:util";
import { checkDevnetReceiptReplay } from "@bark/frontier-solana/devnet-receipt-replay";
import type { AcceptedFills, DevnetFill, DevnetReceipt } from "../src/index.js";
import { cpmm, launchLab } from "../src/instruction-data.js";

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const MAINNET_LAUNCHLAB = "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj";
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const SLOT = 540_000_100;

/** Base58 by long division, written apart from the module's own decoder. */
function base58(bytes: Uint8Array): string {
  let value = BigInt("0x0" + Buffer.from(bytes).toString("hex")), text = "";
  for (; value > 0n; value /= 58n) text = ALPHABET[Number(value % 58n)] + text;
  return "1".repeat(bytes.findIndex(byte => byte !== 0) < 0 ? bytes.length : bytes.findIndex(byte => byte !== 0)) + text;
}
const address = (fill: number) => base58(new Uint8Array(32).fill(fill));
const signatureOf = (fill: number) => base58(new Uint8Array(64).fill(fill));

const recorded = (name: string) => JSON.parse(readFileSync(
  new URL("../../test/fixtures/recorded/devnet/raydium-" + name + ".json", import.meta.url), "utf8"));
const buy = recorded("buy-exact-in"), sell = recorded("sell-exact-in"), swap = recorded("swap-base-input");

/** A finalized reply with a compute-budget instruction, then one recorded trade. */
function replyOf(trade: typeof buy, signature: string, slot = SLOT) {
  const [{ dataBase64, accountIndices }] = trade.instructions as { dataBase64: string; accountIndices: number[] }[];
  const programIdIndex = 18;
  // Position n holds the address of n + 1 repeated, and the recorded program sits last.
  const accountKeys = [...Array.from({ length: programIdIndex }, (_, at) => address(at + 1)), trade.programId as string];
  return {
    blockTime: 1798700000, slot, version: "legacy" as "legacy" | 0,
    transaction: {
      signatures: [signature],
      message: {
        accountKeys, recentBlockhash: address(200),
        header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 9 },
        instructions: [
          { programIdIndex: 17, accounts: [] as number[], data: "3DTZbgwsozUF", stackHeight: 1 },
          { programIdIndex, accounts: [...accountIndices], data: base58(Buffer.from(dataBase64, "base64")), stackHeight: 1 },
        ],
      } as {
        accountKeys: string[]; recentBlockhash: string;
        header: { numRequiredSignatures: number; numReadonlySignedAccounts: number; numReadonlyUnsignedAccounts: number };
        instructions: { programIdIndex: number; accounts: number[]; data: string; stackHeight: number }[];
        addressTableLookups?: { accountKey: string; writableIndexes: number[]; readonlyIndexes: number[] }[];
      },
    },
    meta: {
      err: null as unknown, status: { Ok: null }, fee: 5000, innerInstructions: [], logMessages: [], rewards: [],
      loadedAddresses: { writable: [] as string[], readonly: [] as string[] } as { writable: string[]; readonly: string[] } | undefined,
    } as Record<string, unknown>,
  };
}
type Reply = ReturnType<typeof replyOf>;

/** A finalized receipt of a recorded trade. `edit` changes its reply before the receipt is built. */
function receiptOf(trade = buy, fill = 7, edit: (reply: Reply) => void = () => {}, slot = SLOT): DevnetReceipt & { reply: Reply } {
  const signature = signatureOf(fill), reply = replyOf(trade, signature, slot);
  edit(reply);
  return { genesisHash: DEVNET, signature, confirmation: { outcome: "confirmed", slot }, reply };
}
const NONE: AcceptedFills = { complete: true, fills: [] };
const history = (...fills: DevnetFill[]): AcceptedFills => ({ complete: true, fills });

function accept(receipt: DevnetReceipt, accepted = NONE): DevnetFill {
  const check = checkDevnetReceiptReplay(receipt, accepted);
  assert.equal(check.status, "accepted", inspect(check));
  return (check as Extract<typeof check, { status: "accepted" }>).fill;
}

test("a first confirmed devnet receipt is accepted once, then replays", () => {
  const expected = [
    { trade: buy, market: "launch", action: "buy_exact_in", inputMint: address(12), outputMint: address(17),
      pool: address(3), instructed: { amountIn: 5000000n, minimumAmountOut: 63448605407n } },
    { trade: sell, market: "launch", action: "sell_exact_in", instructed: { amountIn: 133699975505n, minimumAmountOut: 9169407n } },
    { trade: swap, market: "marketplace", action: "swap_base_input", inputMint: address(9), outputMint: address(10),
      pool: address(2), instructed: { amountIn: 8376088483n, minimumAmountOut: 597628676n } },
  ];
  let accepted = NONE;
  for (const [index, { trade, ...facts }] of expected.entries()) {
    const receipt = receiptOf(trade, 10 + index);
    const fill = accept(receipt, accepted);
    // Every label comes from this receipt's own instruction and accounts.
    const indices = trade.instructions[0].accountIndices as number[];
    const [input, output] = trade === swap ? [10, 11] : trade === buy ? [10, 9] : [9, 10];
    assert.deepEqual(fill, {
      cluster: "devnet", signature: receipt.signature, messageSha256: fill.messageSha256, slot: SLOT, trader: address(1),
      pool: address(indices[trade === swap ? 3 : 4] + 1), inputMint: address(indices[input] + 1),
      outputMint: address(indices[output] + 1), ...facts,
    });
    assert.match(fill.messageSha256, /^[0-9a-f]{64}$/);
    assert.ok(Object.isFrozen(fill) && Object.isFrozen(fill.instructed));
    accepted = history(...accepted.fills as DevnetFill[], fill);
    for (let again = 0; again < 3; again += 1) {
      assert.deepEqual(checkDevnetReceiptReplay(structuredClone(receipt), accepted),
        { status: "replay", by: "signature", signature: receipt.signature });
    }
  }
  assert.equal(accepted.fills.length, 3);
});

test("a recorded signature stays a replay after a restart, whatever the copy claims", () => {
  const first = receiptOf(), fill = accept(first);
  // A saved history needs only the two identities.
  const restored = JSON.parse(JSON.stringify({ complete: true, fills: [{ signature: fill.signature, messageSha256: fill.messageSha256 }] }));
  const replay = { status: "replay", by: "signature", signature: fill.signature };
  const later = receiptOf(buy, 7, () => {}, SLOT + 5000);
  const otherTrade = receiptOf(swap, 7);
  for (const copy of [
    first, later, otherTrade,
    { ...first, confirmation: null }, { ...first, confirmation: { outcome: "unknown" as const } },
    { ...first, confirmation: { outcome: "failed" as const, slot: SLOT } }, { ...first, reply: null }, { ...first, reply: "cut" },
  ]) {
    assert.deepEqual(checkDevnetReceiptReplay(copy, restored), replay);
    // One missing fill elsewhere does not weaken a match.
    assert.deepEqual(checkDevnetReceiptReplay(copy, { ...restored, complete: false }), replay);
  }
});

test("a recorded message under a new signature is a replay", () => {
  const fill = accept(receiptOf());
  const renamed = receiptOf(buy, 8, reply => {
    // Only unsigned facts differ from the first receipt.
    reply.meta.fee = 9000;
    reply.blockTime += 60;
    delete reply.meta.loadedAddresses;
  }, SLOT + 1);
  for (const complete of [true, false]) {
    assert.deepEqual(checkDevnetReceiptReplay(renamed, { complete, fills: [fill] }),
      { status: "replay", by: "message", signature: fill.signature });
  }
  assert.equal(accept(renamed).messageSha256, fill.messageSha256);
});

test("a change to any signed part makes another message", () => {
  const original = accept(receiptOf());
  const edits: Record<string, (reply: Reply) => void> = {
    blockhash: ({ transaction }) => { transaction.message.recentBlockhash = address(201); },
    priority: ({ transaction }) => { transaction.message.instructions[0].data = "3DTZbgwsozUG"; },
    order: ({ transaction }) => { transaction.message.instructions.reverse(); },
    account: ({ transaction }) => { transaction.message.accountKeys[0] = address(77); },
    index: ({ transaction }) => { transaction.message.instructions[0].accounts = [1, 2]; },
    joinedIndex: ({ transaction }) => { transaction.message.instructions[0].accounts = [12]; },
    program: ({ transaction }) => { transaction.message.instructions[0].programIdIndex = 16; },
    signers: ({ transaction }) => { transaction.message.header.numRequiredSignatures = 2; },
    readonlySigners: ({ transaction }) => { transaction.message.header.numReadonlySignedAccounts = 1; },
    readonlyAccounts: ({ transaction }) => { transaction.message.header.numReadonlyUnsignedAccounts = 8; },
    version: reply => { reply.version = 0; },
  };
  const digests = [original.messageSha256];
  for (const [name, edit] of Object.entries(edits)) {
    // A second, different transaction is a second fill.
    const second = accept(receiptOf(buy, 9, edit), history(original));
    assert.ok(!digests.includes(second.messageSha256), name);
    digests.push(second.messageSha256);
  }
});

test("receipts that arrive out of order are each accepted once", () => {
  const newer = receiptOf(buy, 20, () => {}, SLOT + 50), older = receiptOf(sell, 21, () => {}, SLOT);
  const first = accept(newer), second = accept(older, history(first));
  assert.deepEqual([first.slot, second.slot], [SLOT + 50, SLOT]);
  for (const receipt of [newer, older]) {
    assert.equal(checkDevnetReceiptReplay(receipt, history(first, second)).status, "replay");
  }
});

test("an unknown confirmation stays unknown until a confirmed one arrives", () => {
  const receipt = receiptOf();
  for (const confirmation of [
    null, undefined, {}, [], "confirmed", { outcome: "unknown" }, { outcome: "unknown", slot: SLOT }, { outcome: "processed", slot: SLOT },
    { outcome: "finalized", slot: SLOT }, { outcome: "Confirmed", slot: SLOT }, { outcome: "confirmed" }, { outcome: "confirmed", slot: null },
    { outcome: "confirmed", slot: -1 }, { outcome: "confirmed", slot: 1.5 }, { outcome: "confirmed", slot: NaN },
    { outcome: "confirmed", slot: String(SLOT) }, { outcome: "confirmed", slot: 2 ** 53 }, Object.create({ outcome: "confirmed", slot: SLOT }),
  ]) {
    assert.deepEqual(checkDevnetReceiptReplay({ ...receipt, confirmation } as DevnetReceipt, NONE),
      { status: "unknown", reason: "unconfirmed" });
  }
  accept(receipt);
});

const fail = (reply: Reply) => { reply.meta.err = { InstructionError: [1, { Custom: 6002 }] }; };

test("a failed transaction is no fill", () => {
  const receipt = receiptOf(buy, 7, fail), confirmation = { outcome: "failed" as const, slot: SLOT };
  assert.deepEqual(checkDevnetReceiptReplay({ ...receipt, confirmation }, NONE), { status: "failed" });
  // A confirmation that the reply contradicts proves neither outcome.
  assert.deepEqual(checkDevnetReceiptReplay(receipt, NONE), { status: "unknown", reason: "receipt-mismatch" });
});

test("a failed answer never hides a reply that contradicts it", () => {
  const receipt = { ...receiptOf(buy, 7, fail), confirmation: { outcome: "failed" as const, slot: SLOT } };
  for (const [name, reply] of Object.entries({
    landed: receiptOf(buy, 7).reply,
    otherSlot: receiptOf(buy, 7, fail, SLOT + 45).reply,
    otherSignature: receiptOf(buy, 8, fail).reply,
  })) {
    assert.deepEqual(checkDevnetReceiptReplay({ ...receipt, reply }, NONE), { status: "unknown", reason: "receipt-mismatch" }, name);
  }
  // A reply without an outcome confirms no failure.
  const silent = receiptOf(buy, 7, ({ meta }) => { delete meta.err; }).reply;
  assert.deepEqual(checkDevnetReceiptReplay({ ...receipt, reply: silent }, NONE), { status: "unknown", reason: "receipt-unreadable" });
  // Without a reply nothing contradicts the answer, so it stands.
  for (const reply of [null, undefined]) {
    assert.deepEqual(checkDevnetReceiptReplay({ ...receipt, reply }, NONE), { status: "failed" });
  }
});

test("a mainnet receipt is refused, like every network but devnet", () => {
  const receipt = receiptOf(), fill = accept(receipt);
  for (const genesisHash of [MAINNET, TESTNET, address(3), "devnet", DEVNET + " ", "", null, undefined]) {
    for (const accepted of [NONE, history(fill)]) {
      assert.deepEqual(checkDevnetReceiptReplay({ ...receipt, genesisHash } as DevnetReceipt, accepted),
        { status: "refused", reason: "devnet-not-proven" });
    }
  }
  // A mainnet trade behind a devnet genesis hash still names a mainnet program.
  const mislabelled = receiptOf(buy, 7, ({ transaction }) => { transaction.message.accountKeys[18] = MAINNET_LAUNCHLAB; });
  assert.deepEqual(checkDevnetReceiptReplay(mislabelled, NONE), { status: "refused", reason: "no-supported-trade" });
});

test("a history with gaps or damage never makes a receipt new", () => {
  const receipt = receiptOf(), fill = accept(receiptOf(sell, 30));
  for (const fills of [[], [fill]]) {
    assert.deepEqual(checkDevnetReceiptReplay(receipt, { complete: false, fills }), { status: "unknown", reason: "history-incomplete" });
  }
  const { signature, messageSha256 } = fill;
  const holed: unknown[] = [fill];
  holed.length = 3;
  for (const accepted of [
    null, undefined, [], {}, { fills: [] }, { complete: true }, { complete: "true", fills: [] }, { complete: 1, fills: [] },
    { complete: true, fills: null }, { complete: true, fills: { length: 0 } }, { complete: true, fills: [fill, null] }, { complete: true, fills: holed },
    { complete: true, fills: [{ signature }] }, { complete: true, fills: [{ messageSha256 }] },
    { complete: true, fills: [{ signature: signature.slice(0, 20), messageSha256 }] },
    { complete: true, fills: [{ signature, messageSha256: messageSha256.toUpperCase() }] },
    { complete: true, fills: new Proxy([], {}) },
    { complete: true, get fills(): never { throw new Error("read failed"); } },
  ]) {
    assert.deepEqual(checkDevnetReceiptReplay(receipt, accepted as AcceptedFills), { status: "unknown", reason: "history-unreadable" });
  }
});

test("a missing, cut or malformed receipt is unknown", () => {
  const edits: ((reply: Reply & Record<string, any>) => void)[] = [
    reply => { delete reply.meta.err; },
    reply => { (reply as Record<string, unknown>).meta = null; },
    reply => { (reply as Record<string, unknown>).slot = String(SLOT); },
    reply => { (reply as Record<string, unknown>).version = 1; },
    reply => { delete (reply as Record<string, unknown>).version; },
    reply => { delete (reply as Record<string, unknown>).transaction; },
    ({ transaction }) => { delete (transaction as Record<string, unknown>).message; },
    ({ transaction }) => { delete (transaction as Record<string, unknown>).signatures; },
    ...["accountKeys", "recentBlockhash", "header", "instructions"].map(name => ({ transaction }: Reply) => {
      delete (transaction.message as unknown as Record<string, unknown>)[name];
    }),
    ({ transaction }) => { transaction.message.accountKeys[2] = address(3).slice(1); },
    ({ transaction }) => { transaction.message.accountKeys[2] = "0" + address(3).slice(1); },
    ({ transaction }) => { delete transaction.message.accountKeys[2]; },
    ({ transaction }) => { transaction.message.header.numRequiredSignatures = -1; },
    ({ transaction }) => { transaction.message.instructions[1].programIdIndex = 19; },
    ({ transaction }) => { transaction.message.instructions[1].accounts[4] = 19; },
    ({ transaction }) => { delete transaction.message.instructions[1].accounts[4]; },
    ({ transaction }) => { transaction.message.instructions[0].data = "0OIl"; },
    ({ transaction }) => { transaction.message.addressTableLookups = [{ accountKey: address(90), writableIndexes: [], readonlyIndexes: [] }]; },
    ({ meta }) => { meta.loadedAddresses = { writable: [address(91)], readonly: [] }; },
  ];
  for (const [index, edit] of edits.entries()) {
    assert.deepEqual(checkDevnetReceiptReplay(receiptOf(buy, 7, edit), NONE), { status: "unknown", reason: "receipt-unreadable" }, "edit " + index);
  }
  for (const reply of [null, undefined, [], "text", new Proxy({}, {})]) {
    assert.notEqual(checkDevnetReceiptReplay({ ...receiptOf(), reply }, NONE).status, "accepted");
  }
  for (const signature of ["", signatureOf(0), signatureOf(7).slice(2), signatureOf(7) + "1", " " + signatureOf(7), null]) {
    assert.deepEqual(checkDevnetReceiptReplay({ ...receiptOf(), signature } as DevnetReceipt, NONE),
      { status: "unknown", reason: "receipt-unreadable" });
  }
  // Evidence of another transaction, or of another slot, is not evidence for this one.
  const receipt = receiptOf();
  for (const reply of [replyOf(buy, signatureOf(8)), replyOf(buy, receipt.signature, SLOT - 1)]) {
    assert.deepEqual(checkDevnetReceiptReplay({ ...receipt, reply }, NONE), { status: "unknown", reason: "receipt-mismatch" });
  }
});

test("lookup table accounts resolve only from a complete reply", () => {
  const loads = (reply: Reply) => {
    const { message } = reply.transaction;
    reply.version = 0;
    // The pool (position 2) now comes from a lookup table.
    message.addressTableLookups = [{ accountKey: address(90), writableIndexes: [5], readonlyIndexes: [6] }];
    message.instructions[1].accounts = message.instructions[1].accounts.map(at => at === 2 ? 19 : at);
    reply.meta.loadedAddresses = { writable: [address(91)], readonly: [address(92)] };
  };
  const fill = accept(receiptOf(buy, 7, loads));
  assert.equal(fill.pool, address(91));
  for (const loadedAddresses of [undefined, null, { writable: [address(91)], readonly: [] }, { writable: [], readonly: [address(91), address(92)] }]) {
    assert.deepEqual(checkDevnetReceiptReplay(receiptOf(buy, 7, reply => { loads(reply); reply.meta.loadedAddresses = loadedAddresses; }), NONE),
      { status: "unknown", reason: "receipt-unreadable" });
  }
  // Loaded addresses are not signed, so changing them leaves the message the same.
  const reclaimed = receiptOf(buy, 8, reply => { loads(reply); reply.meta.loadedAddresses = { writable: [address(93)], readonly: [address(92)] }; });
  assert.deepEqual(checkDevnetReceiptReplay(reclaimed, history(fill)), { status: "replay", by: "message", signature: fill.signature });
  // Another table entry is signed content.
  const other = receiptOf(buy, 8, reply => { loads(reply); reply.transaction.message.addressTableLookups![0].writableIndexes = [7]; });
  assert.notEqual(accept(other, history(fill)).messageSha256, fill.messageSha256);
});

test("only one supported top-level trade makes a fill", () => {
  const tagged = (hex: string) => (reply: Reply) => {
    const trade = Buffer.from(buy.instructions[0].dataBase64, "base64");
    reply.transaction.message.instructions[1].data = base58(Buffer.concat([Buffer.from(hex, "hex"), trade.subarray(8)]));
  };
  for (const edit of [
    ({ transaction }: Reply) => { transaction.message.instructions.pop(); },
    ({ transaction }: Reply) => { transaction.message.instructions = []; },
    ({ transaction }: Reply) => { transaction.message.accountKeys[18] = cpmm; },
    ({ transaction }: Reply) => { transaction.message.instructions[1].data += "1".repeat(90); },
    tagged("18d3742869039938"), tagged("4399af27da102620"),
  ]) {
    assert.deepEqual(checkDevnetReceiptReplay(receiptOf(buy, 7, edit), NONE), { status: "refused", reason: "no-supported-trade" });
  }
  const twice = receiptOf(buy, 7, ({ transaction }) => { transaction.message.instructions.push(transaction.message.instructions[1]); });
  assert.deepEqual(checkDevnetReceiptReplay(twice, NONE), { status: "refused", reason: "several-trades" });
});

test("instructed amounts stay exact at the u64 bounds", () => {
  const data = Buffer.from(buy.instructions[0].dataBase64, "base64");
  data.writeBigUInt64LE(2n ** 64n - 1n, 8);
  data.writeBigUInt64LE(2n ** 53n + 1n, 16);
  const fill = accept(receiptOf(buy, 7, ({ transaction }) => { transaction.message.instructions[1].data = base58(data); }));
  assert.deepEqual(fill.instructed, { amountIn: 18446744073709551615n, minimumAmountOut: 9007199254740993n });
});

test("each caller field is read once and a prototype supplies nothing", t => {
  const receipt = receiptOf(), first = accept(receipt), seen: string[] = [];
  const shifting = Object.defineProperties({}, Object.fromEntries(Object.entries(receipt).map(([name, value]) => [name, {
    // A second read would swap in a signature that the history does not know.
    enumerable: true, get: () => { seen.push(name); return seen.filter(read => read === name).length > 1 ? signatureOf(66) : value; },
  }])));
  assert.equal(checkDevnetReceiptReplay(shifting as DevnetReceipt, history(first)).status, "replay");
  assert.deepEqual(seen, ["genesisHash", "signature", "confirmation", "reply"]);

  const fills = [first];
  Object.defineProperty(fills, Symbol.iterator, { value: () => [][Symbol.iterator]() });
  Object.assign(fills, { some: () => false, every: () => true });
  assert.equal(checkDevnetReceiptReplay(receipt, { complete: true, fills }).status, "unknown", "a list that carries functions is damaged");

  const unproven = receiptOf(buy, 7, ({ meta }) => { delete meta.err; });
  t.after(() => { delete (Object.prototype as Record<string, unknown>).err; });
  Object.defineProperty(Object.prototype, "err", { value: null, configurable: true, writable: true, enumerable: false });
  assert.deepEqual(checkDevnetReceiptReplay(unproven, NONE), { status: "unknown", reason: "receipt-unreadable" });
});

test("only the test and devnet profiles take devnet evidence", () => {
  const script = `const { checkDevnetReceiptReplay } = await import(process.argv[1]);
    console.log(checkDevnetReceiptReplay(JSON.parse(process.argv[2]), { complete: true, fills: [] }).status);`;
  for (const [name, status] of [["devnet", "accepted"], ["localnet", "refused"]]) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script,
      import.meta.resolve("@bark/frontier-solana/devnet-receipt-replay"), JSON.stringify(receiptOf())],
      { encoding: "utf8", env: { BARK_FRONTIER_PROFILE: name }, timeout: 30_000 });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout.trim(), status);
  }
  assert.equal(launchLab, buy.programId);
});
