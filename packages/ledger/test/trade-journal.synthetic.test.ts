// synthetic: true
import assert from "node:assert/strict";
import fs, { appendFileSync, fstatSync, fsyncSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import fc from "fast-check";
import type { DevnetTradeEvidence } from "../src/devnet-trade-receipt.js";
import { marketplaceReceiptView } from "../src/marketplace-receipt-view.js";
import { RecordConflictError } from "../src/store.js";
import { FileTradeJournal, type OwnTrade, type OwnTradeIntent } from "../src/trade-journal.js";

// Synthetic base58 identifiers, never real wallets, mints or transactions.
const owner = "5".repeat(44);
const stranger = "6".repeat(44);
const tokenMint = "2".repeat(44);
const quoteMint = "4".repeat(44);
const signature = "3".repeat(87);
const otherSignature = "4".repeat(87);
const startedAtMs = 1_798_800_000_000;
const maxUnits = (1n << 64n) - 1n;

const intent: OwnTradeIntent = { cluster: "devnet", owner, requestId: "trade-1", side: "buy", tokenMint, quoteMint };
const fill = {
  status: "confirmed", commitment: "finalized", cluster: "devnet", signature, slot: 421, side: "buy",
  tokenMint, quoteMint, tokenUnits: 9_007_199_254_740_993n, quoteUnits: maxUnits, barkFeeBps: 0, barkFeeUnits: 0n,
} as const;
const unanswered: DevnetTradeEvidence = { cluster: "devnet", signature, commitment: null, confirmation: null, fill: null };
const succeeded: DevnetTradeEvidence = {
  ...unanswered, commitment: "finalized", confirmation: { outcome: "confirmed", slot: 421, retry: false }, fill,
};
const failed: DevnetTradeEvidence = {
  ...unanswered, commitment: "finalized", confirmation: { outcome: "failed", slot: 421, retry: false },
};
const receipt = {
  cluster: "devnet", signature, slot: 421, side: "buy", tokenMint, quoteMint, tokenUnits: 9_007_199_254_740_993n,
  quoteUnits: maxUnits, barkFeeBps: 0, barkFeeUnits: 0n, commitment: "finalized", state: "settled",
} as const;

function newPath(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), "bark-trade-journal-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, "trades.jsonl");
}

/** Each row gets its own time, so a test can tell which row gave a value. */
function open(path: string): FileTradeJournal {
  let time = startedAtMs;
  return new FileTradeJournal(path, () => time++);
}

function started(t: TestContext): { path: string; journal: FileTradeJournal } {
  const path = newPath(t);
  const journal = open(path);
  assert.equal(journal.appendIntent(intent), "appended");
  return { path, journal };
}

/** The trade now and after a restart. Both must be the same. */
function current(path: string, journal: FileTradeJournal, requestId = intent.requestId): OwnTrade {
  const trade = journal.trade(owner, requestId);
  assert.ok(trade);
  assert.deepEqual(open(path).trade(owner, requestId), trade);
  return trade;
}

function units(value: object): string[] {
  return Object.keys(value).filter(key => key === "receipt" || key === "results" || key.endsWith("Units"));
}

/** The call throws, and neither the file nor the memory changes. */
function refuses(path: string, journal: FileTradeJournal, call: () => unknown, error: RegExp | typeof RecordConflictError): void {
  const bytes = readFileSync(path);
  const before = journal.trades(owner);
  assert.throws(call, error);
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual(journal.trades(owner), before);
}

test("an unknown trade becomes recorded with exact amounts after a restart", t => {
  const { path, journal } = started(t);
  assert.deepEqual(current(path, journal), { ...intent, startedAtMs, signature: null, status: "unknown" });

  // Every step runs on a journal that was opened again from the file.
  assert.equal(open(path).appendResult(owner, "trade-1", unanswered), "appended");
  const unresolved = open(path).trades(owner).filter(trade => trade.status === "unknown");
  assert.deepEqual(unresolved, [{ ...intent, startedAtMs, signature, status: "unknown" }]);

  assert.equal(open(path).appendResult(owner, "trade-1", succeeded), "appended");
  const restarted = open(path);
  const expected = { ...intent, startedAtMs, signature, status: "recorded", receipt };
  assert.deepEqual(restarted.trades(owner), [expected]);
  assert.deepEqual(restarted.trade(owner, "trade-1"), expected);
  // The file has the amounts as text. A JSON number would round both.
  assert.match(readFileSync(path, "utf8"), /"tokenUnits":"9007199254740993","quoteUnits":"18446744073709551615"/);
});

test("an unknown trade becomes failed without any amount", t => {
  const { path, journal } = started(t);
  journal.appendResult(owner, "trade-1", unanswered);
  // The recorder ignores a fill next to a failure. So the journal must not keep its amounts.
  assert.equal(journal.appendResult(owner, "trade-1", { ...failed, fill }), "appended");
  assert.deepEqual(current(path, journal), { ...intent, startedAtMs, signature, status: "failed", slot: 421 });
  assert.doesNotMatch(readFileSync(path, "utf8"), /Units/);
});

test("a recorded result followed by a failed result is disputed", t => {
  const recordedResult = { status: "recorded", receipt };
  const failedResult = { status: "failed", slot: 421 };
  const oneUnitLess = { ...fill, tokenUnits: fill.tokenUnits - 1n };
  for (const [name, first, second, results] of [
    ["recorded, then failed", succeeded, failed, [recordedResult, failedResult]],
    ["failed, then recorded", failed, succeeded, [failedResult, recordedResult]],
    ["two amounts", succeeded, { ...succeeded, fill: oneUnitLess },
      [recordedResult, { status: "recorded", receipt: { ...receipt, tokenUnits: oneUnitLess.tokenUnits } }]],
    ["two slots", failed, { ...failed, confirmation: { outcome: "failed", slot: 422, retry: false } },
      [failedResult, { status: "failed", slot: 422 }]],
  ] as const) {
    const { path, journal } = started(t);
    assert.equal(journal.appendResult(owner, "trade-1", first), "appended", name);
    assert.equal(journal.appendResult(owner, "trade-1", second), "appended", name);
    const trade = current(path, journal);
    assert.deepEqual(trade, { ...intent, startedAtMs, signature, status: "disputed", results }, name);
    // No single amount is offered as the answer, and no repeat or late answer settles the dispute.
    assert.deepEqual(units(trade), ["results"], name);
    const size = statSync(path).size;
    for (const again of [first, second, unanswered]) {
      assert.equal(journal.appendResult(owner, "trade-1", again), "duplicate", name);
    }
    assert.equal(statSync(path).size, size, name);
    assert.deepEqual(current(path, journal), trade, name);
  }
});

test("a final result never goes back to unknown", t => {
  const late: DevnetTradeEvidence[] = [
    unanswered,
    { ...unanswered, confirmation: { outcome: "unknown", retry: false, message: "Outcome unknown. Don't retry." } },
    { ...succeeded, commitment: "confirmed" },
    { ...failed, commitment: "confirmed" },
  ];
  for (const final of [succeeded, failed]) {
    const { path, journal } = started(t);
    journal.appendResult(owner, "trade-1", final);
    const trade = current(path, journal);
    const bytes = readFileSync(path);
    for (const evidence of [...late, final]) {
      assert.equal(journal.appendResult(owner, "trade-1", evidence), "duplicate");
    }
    assert.deepEqual(readFileSync(path), bytes);
    assert.deepEqual(current(path, journal), trade);
  }
});

test("an answer that is not finalized stays unknown without an amount", t => {
  for (const evidence of [
    { ...succeeded, commitment: "confirmed" },
    { ...succeeded, fill: { ...fill, commitment: "confirmed" } },
    { ...failed, commitment: "confirmed" },
  ] as const) {
    const { path, journal } = started(t);
    assert.equal(journal.appendResult(owner, "trade-1", evidence), "appended");
    assert.deepEqual(current(path, journal), { ...intent, startedAtMs, signature, status: "unknown" });
    assert.doesNotMatch(readFileSync(path, "utf8"), /Units|"confirmed"|"failed"/);
    assert.equal(journal.appendResult(owner, "trade-1", succeeded), "appended");
    assert.equal(current(path, journal).status, "recorded");
  }
});

test("a torn file is refused at every length", t => {
  const { path, journal } = started(t);
  journal.appendResult(owner, "trade-1", unanswered);
  journal.appendResult(owner, "trade-1", succeeded);
  const bytes = readFileSync(path);
  const torn = join(path, "..", "torn.jsonl");
  const readable: string[] = [];
  for (let length = 0; length <= bytes.length; length++) {
    writeFileSync(torn, bytes.subarray(0, length));
    const complete = length === 0 || bytes[length - 1] === 10;
    if (complete) readable.push(open(torn).trade(owner, "trade-1")?.status ?? "none");
    else assert.throws(() => open(torn), /Torn trade journal/, "length " + length);
  }
  // Whole rows give the older state. Nothing in between is ever shown.
  assert.deepEqual(readable, ["none", "unknown", "unknown", "recorded"]);
});

test("a mainnet row is refused", t => {
  for (const cluster of ["mainnet-beta", "mainnet", "testnet", "Devnet", "", undefined]) {
    const { path, journal } = started(t);
    const row = { ...intent, requestId: "trade-2", cluster } as unknown as OwnTradeIntent;
    refuses(path, journal, () => journal.appendIntent(row), /Only devnet trades are kept/);
    const evidence = { ...succeeded, cluster } as unknown as DevnetTradeEvidence;
    refuses(path, journal, () => journal.appendResult(owner, "trade-1", evidence), /refused: not-devnet/);
    const mainnetFill = { ...succeeded, fill: { ...fill, cluster } } as unknown as DevnetTradeEvidence;
    refuses(path, journal, () => journal.appendResult(owner, "trade-1", mainnetFill), /Trade evidence refused/);
  }
  const { path, journal } = started(t);
  journal.appendResult(owner, "trade-1", succeeded);
  const text = readFileSync(path, "utf8");
  // The intent, the evidence and the fill each name the network.
  const places = [...text.matchAll(/"devnet"/g)];
  assert.equal(places.length, 3);
  for (const { index } of places) {
    writeFileSync(path, text.slice(0, index) + '"mainnet-beta"' + text.slice(index + '"devnet"'.length));
    assert.throws(() => open(path), /Invalid trade journal at line [12]$/);
  }
});

test("a read without an owner is refused", t => {
  const { journal } = started(t);
  const notWallets: unknown[] = [
    undefined, null, "", " ", "*", owner.slice(1, 30), owner + "5", " " + owner, owner + "\n", "1".repeat(32), "0" + owner.slice(1),
    [owner], { toString: () => owner },
  ];
  for (const missing of notWallets) {
    assert.throws(() => journal.trades(missing as string), /Expected the wallet of the owner/);
    assert.throws(() => journal.trade(missing as string, "trade-1"), /Expected the wallet of the owner/);
    assert.throws(() => journal.appendResult(missing as string, "trade-1", unanswered), /Expected the wallet of the owner/);
  }
});

test("each wallet reads only its own trades, oldest first", t => {
  const { path, journal } = started(t);
  // Another wallet can use the same request ID. These are two trades.
  journal.appendIntent({ ...intent, owner: stranger, side: "sell" });
  journal.appendIntent({ ...intent, requestId: "trade-0" });
  journal.appendResult(owner, "trade-1", succeeded);
  for (const reader of [journal, open(path)]) {
    assert.deepEqual(reader.trades(owner).map(trade => [trade.requestId, trade.status]), [["trade-1", "recorded"], ["trade-0", "unknown"]]);
    assert.deepEqual(reader.trades(stranger), [
      { ...intent, owner: stranger, side: "sell", startedAtMs: startedAtMs + 1, signature: null, status: "unknown" },
    ]);
    assert.equal(reader.trade(stranger, "trade-0"), undefined);
    assert.deepEqual(reader.trades("7".repeat(44)), []);
  }
});

test("one trade and one transaction belong together", t => {
  const { path, journal } = started(t);
  journal.appendIntent({ ...intent, requestId: "trade-2" });
  journal.appendIntent({ ...intent, owner: stranger });
  journal.appendResult(owner, "trade-1", unanswered);
  const second = { ...succeeded, signature: otherSignature, fill: { ...fill, signature: otherSignature } };
  refuses(path, journal, () => journal.appendResult(owner, "trade-1", second), RecordConflictError);
  // Otherwise one fill would count twice.
  refuses(path, journal, () => journal.appendResult(owner, "trade-2", succeeded), RecordConflictError);
  refuses(path, journal, () => journal.appendResult(stranger, "trade-1", unanswered), RecordConflictError);
  refuses(path, open(path), () => open(path).appendResult(owner, "trade-2", succeeded), RecordConflictError);
  assert.equal(journal.appendResult(owner, "trade-2", second), "appended");
  assert.equal(current(path, journal, "trade-2").status, "recorded");
});

test("a repeated intent is a duplicate, but other terms conflict", t => {
  const { path, journal } = started(t);
  const bytes = readFileSync(path);
  assert.equal(journal.appendIntent({ ...intent }), "duplicate");
  assert.equal(open(path).appendIntent({ ...intent }), "duplicate");
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal(journal.trade(owner, "trade-1")?.startedAtMs, startedAtMs);
  for (const change of [{ side: "sell" }, { tokenMint: stranger }, { quoteMint: stranger }] as const) {
    refuses(path, journal, () => journal.appendIntent({ ...intent, ...change }), RecordConflictError);
  }
});

test("refused evidence writes nothing and the trade stays unknown", t => {
  const { path, journal } = started(t);
  const refused = (evidence: unknown, error: RegExp | typeof RecordConflictError) =>
    refuses(path, journal, () => journal.appendResult(owner, "trade-1", evidence as DevnetTradeEvidence), error);
  // The transaction succeeded, but its amounts were not read. A quote or a zero must not fill the gap.
  refused({ ...succeeded, fill: null }, /refused: invalid-fill/);
  refused({ ...succeeded, commitment: null }, /refused: invalid-commitment/);
  refused({ ...succeeded, fill: { ...fill, slot: 422 } }, /refused: fill-mismatch/);
  refused({ ...succeeded, fill: { ...fill, barkFeeBps: 1 } }, /refused: invalid-bark-fee/);
  refused({ ...succeeded, fill: { ...fill, barkFeeUnits: 1n } }, /refused: invalid-bark-fee/);
  for (const tokenUnits of [0n, -1n, maxUnits + 1n, 5, "5", undefined]) {
    refused({ ...succeeded, fill: { ...fill, tokenUnits } }, /refused: invalid-fill/);
  }
  // A true receipt of another trade, even before it is final.
  for (const commitment of ["finalized", "confirmed"]) {
    for (const other of [{ side: "sell" }, { tokenMint: stranger }, { quoteMint: stranger }]) {
      refused({ ...succeeded, commitment, fill: { ...fill, ...other } }, RecordConflictError);
    }
  }
  for (const bad of ["", "1".repeat(64), signature.slice(1, 60), signature + "33", "0" + signature.slice(1), undefined]) {
    refused({ ...unanswered, signature: bad }, /Expected a transaction signature/);
  }
  for (const nothing of [undefined, null, {}, [], "confirmed", new Proxy({ ...succeeded }, {})]) {
    refused(nothing, /refused: invalid-confirmation/);
  }
  for (const requestId of ["trade-2", "", undefined, ["trade-1"]] as string[]) {
    refuses(path, journal, () => journal.appendResult(owner, requestId, succeeded), /needs the intent/);
  }
  refuses(path, journal, () => journal.appendResult(stranger, "trade-1", succeeded), /needs the intent/);
  assert.deepEqual(current(path, journal), { ...intent, startedAtMs, signature: null, status: "unknown" });
});

test("an intent needs exact plain fields and runs no caller code", t => {
  const { path, journal } = started(t);
  const next = { ...intent, requestId: "trade-2" };
  const refused = (value: unknown, error = /trade intent/) =>
    refuses(path, journal, () => journal.appendIntent(value as OwnTradeIntent), error);
  let reads = 0;
  const get = () => { reads++; return owner; };
  refused(Object.defineProperty({ ...next }, "owner", { enumerable: true, get }));
  refused(new Proxy(next, { ownKeys: target => { reads++; return Reflect.ownKeys(target); } }));
  assert.equal(reads, 0);
  refused(Object.defineProperty({ ...next }, "owner", { enumerable: false }));
  refused(Object.create(next));
  refused({ ...next, quoteUnits: 1n });
  refused({ ...next, [Symbol("note")]: 1 });
  for (const nothing of [undefined, null, "devnet", [], {}]) refused(nothing);
  for (const field of Object.keys(next)) {
    refused(Object.fromEntries(Object.entries(next).filter(([name]) => name !== field)), new RegExp("field: " + field + "$"));
  }
  refused({ ...next, side: "swap" }, /buy or a sell/);
  refused({ ...next, quoteMint: tokenMint }, /two different mints/);
  for (const requestId of ["", " trade", "-trade", "trade 2", "trade\n2", "t".repeat(129), 2, ["trade-2"]]) {
    refused({ ...next, requestId }, /request ID/);
  }
  assert.equal(journal.appendIntent({ ...next, requestId: "t".repeat(128) }), "appended");
});

test("the journal and the receipt view accept the same mints", t => {
  const { journal } = started(t);
  const mints = [
    stranger, "1".repeat(31) + "2", "1".repeat(30) + "5R", "1".repeat(32), "1".repeat(31) + "5R", "1".repeat(32) + "2",
    "z".repeat(43), "z".repeat(44), "J" + "z".repeat(43), "2".repeat(42), "2".repeat(45), "l".repeat(44), "", tokenMint + " ",
  ];
  const accepted = mints.map((mint, index) => {
    const request = { cluster: "devnet", requestId: "mint-" + index, side: "buy", tokenMint: mint, quoteMint } as const;
    try {
      journal.appendIntent({ ...request, owner });
    } catch {
      assert.equal(marketplaceReceiptView({ ...request, signature }, null).status, "refused", "mint " + index);
      return false;
    }
    assert.equal(marketplaceReceiptView({ ...request, signature }, null).status, "unknown", "mint " + index);
    return true;
  });
  assert.deepEqual(accepted.slice(0, 6), [true, true, true, false, false, false]);
});

test("a changed or misplaced row is refused on opening", t => {
  const { path, journal } = started(t);
  journal.appendResult(owner, "trade-1", succeeded);
  const text = readFileSync(path, "utf8");
  const [first = "", second = ""] = text.split("\n");
  const swap = (from: string, to: string) => {
    assert.ok(text.includes(from), from);
    return text.replace(from, to);
  };
  const files: Record<string, string> = {
    "amount as a number": swap('"tokenUnits":"9007199254740993"', '"tokenUnits":9007199254740993'),
    "amount with a leading zero": swap('"tokenUnits":"9', '"tokenUnits":"09'),
    "amount with a sign": swap('"tokenUnits":"9', '"tokenUnits":"+9'),
    "amount over the limit": swap("18446744073709551615", "18446744073709551616"),
    "another slot for the fill": swap('"signature":"' + signature + '","slot":421', '"signature":"' + signature + '","slot":422'),
    "slot with a fraction": swap('"slot":421', '"slot":421.0'),
    "fee": swap('"barkFeeUnits":"0"', '"barkFeeUnits":"1"'),
    "extra field": swap('"kind":"result"', '"kind":"result","note":1'),
    "extra field in the intent": swap('"side":"buy"', '"side":"buy","note":1'),
    "repeated field": swap('"kind":"result"', '"kind":"result","kind":"result"'),
    "unknown kind": swap('"kind":"result"', '"kind":"cancel"'),
    "time as text": swap('"recordedAtMs":' + startedAtMs, '"recordedAtMs":"' + startedAtMs + '"'),
    "space": swap('{"kind"', '{ "kind"'),
    "carriage return": text.replaceAll("\n", "\r\n"),
    "byte order mark": "\ufeff" + text,
    "blank line": first + "\n\n" + second + "\n",
    "no object": "null\n",
    "result first": second + "\n" + first + "\n",
    "result alone": second + "\n",
    "intent twice": first + "\n" + text,
    "result twice": text + second + "\n",
  };
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path, content);
    assert.throws(() => open(path), /Invalid trade journal at line [123]$/, name);
  }
  writeFileSync(path, Buffer.concat([Buffer.from(text), Buffer.from([0xff, 10])]));
  assert.throws(() => open(path), TypeError);
  writeFileSync(path, text);
  assert.equal(open(path).trade(owner, "trade-1")?.status, "recorded");
  // Only a missing file is an empty journal. One that cannot be read is an error.
  assert.throws(() => open(join(path, "..")), { code: "EISDIR" });
});

test("a file that changed on disk answers nothing until it is opened again", t => {
  const { path, journal } = started(t);
  const second = open(path);
  second.appendResult(owner, "trade-1", succeeded);
  const calls = [
    () => journal.trades(owner), () => journal.trade(owner, "trade-1"),
    () => journal.appendIntent({ ...intent, requestId: "trade-2" }), () => journal.appendResult(owner, "trade-1", failed),
  ];
  for (const call of calls) assert.throws(call, /changed on disk/);
  assert.equal(second.trade(owner, "trade-1")?.status, "recorded");
  // A lost file is not an empty history.
  rmSync(path);
  assert.throws(() => second.trades(owner), /changed on disk/);
  assert.throws(() => second.appendIntent({ ...intent, requestId: "trade-2" }), /changed on disk/);
});

test("a write that fails halfway is never shown as written", t => {
  const { path, journal } = started(t);
  const write = t.mock.method(fs, "appendFileSync", (file: string, line: string) => {
    write.mock.restore();
    syncBuiltinESMExports();
    appendFileSync(file, line.slice(0, 40));
    throw new Error("synthetic disk error");
  });
  t.after(syncBuiltinESMExports);
  syncBuiltinESMExports();
  assert.throws(() => journal.appendResult(owner, "trade-1", succeeded), /synthetic disk error/);
  assert.equal(write.mock.callCount(), 1);
  // The half row is on disk. So this journal stops, and a new one refuses the file.
  assert.throws(() => journal.trades(owner), /changed on disk/);
  assert.throws(() => journal.appendResult(owner, "trade-1", succeeded), /changed on disk/);
  assert.throws(() => open(path), /Torn trade journal/);
});

test("a write that never reached the file can be made again", t => {
  const journal = open(join(newPath(t), "missing-directory", "trades.jsonl"));
  assert.throws(() => journal.appendIntent(intent), { code: "ENOENT" });
  assert.deepEqual(journal.trades(owner), []);

  const { path, journal: later } = started(t);
  const write = t.mock.method(fs, "appendFileSync", () => { throw new Error("synthetic full disk"); });
  t.after(syncBuiltinESMExports);
  syncBuiltinESMExports();
  refuses(path, later, () => later.appendResult(owner, "trade-1", succeeded), /synthetic full disk/);
  write.mock.restore();
  syncBuiltinESMExports();
  assert.equal(later.appendResult(owner, "trade-1", succeeded), "appended");
  assert.equal(current(path, later).status, "recorded");
});

test("each row is flushed to a file that only its owner can read", t => {
  const path = newPath(t);
  const journal = open(path);
  const write = t.mock.method(fs, "appendFileSync");
  const original = fsyncSync;
  let directories = 0;
  const sync = t.mock.method(fs, "fsyncSync", (fd: number) => {
    // Node can flush a row through this function too. Only the directory is counted here.
    if (fstatSync(fd).isDirectory()) directories++;
    original(fd);
  });
  t.after(syncBuiltinESMExports);
  syncBuiltinESMExports();
  journal.appendIntent(intent);
  journal.appendResult(owner, "trade-1", succeeded);
  write.mock.restore();
  sync.mock.restore();
  syncBuiltinESMExports();
  assert.deepEqual(write.mock.calls.map(call => (call.arguments[2] as { flush?: boolean }).flush), [true, true]);
  // The directory entry of a new file is synchronized once.
  assert.equal(directories, 1);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(readFileSync(path, "utf8").split("\n").length, 3);
});

test("a clock without a usable time writes nothing", t => {
  const path = newPath(t);
  for (const time of [NaN, Infinity, 0, -1, 1.5, 2 ** 53, "1", null, undefined]) {
    const journal = new FileTradeJournal(path, () => time as number);
    assert.throws(() => journal.appendIntent(intent), /Expected a row time/);
  }
  assert.throws(() => statSync(path), { code: "ENOENT" });
});

test("a later change to the input or the answer does not reach the journal", t => {
  const path = newPath(t);
  const journal = open(path);
  const mutableIntent = { ...intent };
  const mutableFill = { ...fill };
  journal.appendIntent(mutableIntent);
  journal.appendResult(owner, "trade-1", { ...succeeded, fill: mutableFill });
  assert.ok(Reflect.set(mutableIntent, "side", "sell") && Reflect.set(mutableFill, "tokenUnits", 1n));
  const trade = current(path, journal);
  assert.ok(trade.status === "recorded");
  assert.equal(trade.receipt.tokenUnits, 9_007_199_254_740_993n);
  assert.equal(trade.side, "buy");
  assert.ok(Object.isFrozen(trade) && Object.isFrozen(trade.receipt) && Object.isFrozen(journal.trades(owner)));
  journal.appendResult(owner, "trade-1", failed);
  const disputed = journal.trade(owner, "trade-1");
  assert.ok(disputed?.status === "disputed" && Object.isFrozen(disputed.results) && disputed.results.every(Object.isFrozen));
  assert.equal(trade.status, "recorded");
});

test("any order of answers gives the same state before and after a restart", t => {
  const answer = fc.oneof(
    fc.constant({ final: null, evidence: unanswered }),
    fc.constantFrom(421, 422).map(slot => ({
      final: "failed " + slot, evidence: { ...failed, confirmation: { outcome: "failed", slot, retry: false } } as const,
    })),
    fc.record({ tokenUnits: fc.constantFrom(1n, 2n, maxUnits), final: fc.boolean() }).map(({ tokenUnits, final }) => ({
      final: final ? "recorded " + tokenUnits : null,
      evidence: { ...succeeded, commitment: final ? "finalized" : "confirmed", fill: { ...fill, tokenUnits } } as const,
    })),
  );
  const directory = join(newPath(t), "..");
  let run = 0;
  const states = new Set<string>();
  fc.assert(fc.property(fc.array(fc.record({ answer, restart: fc.boolean() }), { maxLength: 8 }), steps => {
    const path = join(directory, "run-" + run++);
    let journal = open(path);
    journal.appendIntent(intent);
    // The model is the set of different final results and whether any answer named the transaction.
    const finals = new Set<string>();
    let named = false;
    for (const { answer: { final, evidence }, restart } of steps) {
      if (restart) journal = open(path);
      const news: boolean = final === null ? !named : !finals.has(final);
      assert.equal(journal.appendResult(owner, "trade-1", evidence), news ? "appended" : "duplicate");
      named = true;
      if (final !== null) finals.add(final);
      const trade = current(path, journal);
      const [only = "unknown", ...more] = finals;
      const shown = trade.status === "recorded" ? "recorded " + trade.receipt.tokenUnits :
        trade.status === "failed" ? "failed " + trade.slot : trade.status;
      assert.equal(shown, more.length > 0 ? "disputed" : only);
      if (trade.status === "disputed") assert.equal(trade.results.length, finals.size);
      states.add(trade.status);
    }
  }), { seed: 6813, numRuns: 150 });
  assert.deepEqual([...states].sort(), ["disputed", "failed", "recorded", "unknown"]);
});
