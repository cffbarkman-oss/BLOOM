import assert from "node:assert/strict";
import { Socket } from "node:net";
import { test } from "node:test";
import { buildJupiterZeroFeePreview } from "@bark/api";
import fc from "fast-check";
import {
  TRADE_PREVIEW_OUTCOMES, TRADE_PREVIEW_SIDES, tradePreviewEvent, type TradePreviewEvent,
} from "../src/trade-preview-events.js";

const wallet = "1".repeat(31) + "2";
const account = "1".repeat(31) + "3";
const amount = 987_654_321n;
const note = "synthetic private note";

/** Private data in every place where a preview could carry it. */
const secrets = {
  wallet, walletAddress: wallet, owner: { address: wallet }, recipientId: note, message: note, reason: note, [wallet]: wallet,
  amount, inAmount: String(amount), expectedOutput: { mint: account, units: amount }, balances: [{ account, amount }],
  account, tokenAccount: account, tokenMint: account, quoteMint: account, accounts: [account, wallet], signature: note,
  trade: { side: "buy", outcome: "ready", wallet, amount }, network: "devnet", at: 1_767_225_600,
};

/** The event of an input that the type does not allow. */
const eventOf = (input: unknown): TradePreviewEvent | null => tradePreviewEvent(input as TradePreviewEvent);

test("a sell preview event keeps its side and drops wallet, amount and account", () => {
  for (const side of ["sell", "buy"] as const) {
    const event = eventOf({ ...secrets, side, outcome: "ready" });
    assert.deepEqual(event, { kind: "trade_preview", side, outcome: "ready" });
    assert.deepEqual(Reflect.ownKeys(event as object), ["kind", "side", "outcome"]);
    // A bigint amount that was kept would make this throw.
    assert.equal(JSON.stringify(event), `{"kind":"trade_preview","side":"${side}","outcome":"ready"}`);
  }
});

test("an unknown outcome is recorded as unknown", () => {
  const unknown = { kind: "trade_preview", side: "sell", outcome: "unknown" };
  assert.deepEqual(eventOf({ side: "sell", outcome: "unknown" }), unknown);
  assert.deepEqual(eventOf({ side: "sell" }), unknown);
  const unlisted: readonly unknown[] = [
    // A preview cannot prove any of these words.
    "live", "confirmed", "graduated", "complete", "completed", "filled", "signed", "sent", "success", "allowed", "fresh",
    "READY", "Ready", "ready ", " ready", "ready\u0000", "", "toString", "length", "0", note, wallet,
    undefined, null, true, 0, 1, NaN, amount, ["ready"], { outcome: "ready" }, new String("ready"), () => "ready", Symbol("ready"),
  ];
  for (const outcome of unlisted) assert.deepEqual(eventOf({ ...secrets, side: "sell", outcome }), unknown);
});

test("each side and each state of a preview passes unchanged", () => {
  assert.deepEqual(TRADE_PREVIEW_SIDES, ["buy", "sell"]);
  assert.deepEqual(TRADE_PREVIEW_OUTCOMES,
    ["ready", "preview", "blocked", "refused", "stale", "partial", "failed", "unavailable", "unknown"]);
  assert.ok(Object.isFrozen(TRADE_PREVIEW_SIDES) && Object.isFrozen(TRADE_PREVIEW_OUTCOMES));
  for (const side of TRADE_PREVIEW_SIDES) {
    for (const outcome of TRADE_PREVIEW_OUTCOMES) {
      const event = tradePreviewEvent({ side, outcome });
      assert.deepEqual(event, { kind: "trade_preview", side, outcome });
      // An event is already clean, so a second pass changes nothing.
      assert.deepEqual(eventOf(event), event);
    }
  }
});

test("the states of a real preview view keep their own names", () => {
  const request = { network: "devnet", inputMint: wallet, outputMint: account, amount: String(amount) } as const;
  const fields = { network: "devnet", inputMint: wallet, outputMint: account, inAmount: request.amount, outAmount: "42",
    otherAmountThreshold: "41", routeLabel: "Synthetic route", barkFeeBps: 0 };
  const views = [fields, { ...fields, barkFeeBps: 1 }, null].map(preview => buildJupiterZeroFeePreview(request, preview));
  assert.deepEqual(views.map(view => tradePreviewEvent({ ...view, side: "sell", outcome: view.status })), [
    { kind: "trade_preview", side: "sell", outcome: "preview" },
    { kind: "trade_preview", side: "sell", outcome: "refused" },
    { kind: "trade_preview", side: "sell", outcome: "unavailable" },
  ]);
});

test("a preview without a readable side gives no event", () => {
  for (const side of ["BUY", "buy ", "long", "short", "both", "unknown", "", undefined, null, true, 0, ["buy"], { side: "buy" }, new String("sell")]) {
    assert.equal(eventOf({ ...secrets, side, outcome: "ready" }), null);
  }
  assert.equal(eventOf({ outcome: "ready" }), null);
  for (const input of [undefined, null, "sell", 1, amount, true, [], ["sell", "ready"], {}, () => "sell"]) assert.equal(eventOf(input), null);
});

test("code in a preview never runs, and hidden or inherited data is ignored", () => {
  const fail = (): never => assert.fail("caller code ran");
  const shown = { side: "sell", outcome: "ready" };
  const getter = (name: string) => Object.defineProperty({ ...shown }, name, { enumerable: true, get: fail });
  const traps = { get: fail, getOwnPropertyDescriptor: fail, getPrototypeOf: fail, has: fail, ownKeys: fail };
  const revoked = Proxy.revocable({ ...shown }, {});
  revoked.revoke();
  const unknown = { kind: "trade_preview", side: "sell", outcome: "unknown" };
  const cases: readonly (readonly [unknown, object | null])[] = [
    [getter("wallet"), { ...unknown, outcome: "ready" }],
    [{ ...shown, toJSON: fail, valueOf: fail, [Symbol.toPrimitive]: fail }, { ...unknown, outcome: "ready" }],
    [getter("outcome"), unknown],
    [{ side: "sell", outcome: new Proxy({}, traps) }, unknown],
    [Object.defineProperty({ side: "sell" }, "outcome", { value: "ready" }), unknown],
    [Object.assign(Object.create({ outcome: "ready" }) as object, { side: "sell" }), unknown],
    [getter("side"), null],
    [{ side: new Proxy({}, traps), outcome: "ready" }, null],
    [Object.create(shown), null],
    [new Proxy({ ...shown }, traps), null],
    [revoked.proxy, null],
  ];
  for (const [input, expected] of cases) assert.deepEqual(eventOf(input), expected);
});

test("an event is a frozen copy that later changes cannot reach", () => {
  const shown: { side: "buy" | "sell"; outcome: "stale" | "ready" } = { side: "sell", outcome: "stale" };
  const event = tradePreviewEvent(shown);
  shown.side = "buy";
  shown.outcome = "ready";
  assert.deepEqual(event, { kind: "trade_preview", side: "sell", outcome: "stale" });
  assert.ok(Object.isFrozen(event));
  assert.deepEqual(tradePreviewEvent(shown), { kind: "trade_preview", side: "buy", outcome: "ready" });
});

test("no sink is needed and no connection is opened", t => {
  const closed = (): never => { throw new Error("no network in this test"); };
  const calls = [t.mock.method(globalThis, "fetch", closed), t.mock.method(Socket.prototype, "connect", closed)];
  assert.equal(tradePreviewEvent.length, 1);
  assert.deepEqual(eventOf({ ...secrets, side: "buy", outcome: "blocked" }), { kind: "trade_preview", side: "buy", outcome: "blocked" });
  assert.deepEqual(calls.map(call => call.mock.callCount()), [0, 0]);
});

test("generated previews give only listed words, whatever else they carry", () => {
  const words = ["ready", "preview", "blocked", "refused", "stale", "partial", "failed", "unavailable", "unknown"];
  const leaf = fc.oneof(fc.constantFrom<unknown>("buy", "sell", ...words, "confirmed", wallet, note, amount, null, undefined, 7), fc.string());
  const names = fc.oneof(fc.constantFrom("kind", "side", "outcome", "wallet", "amount", "account", "toJSON", "__proto__"), fc.string());
  const extra = fc.dictionary(names, fc.oneof(leaf, fc.dictionary(names, leaf, { maxKeys: 4 }), fc.array(leaf, { maxLength: 4 })), { maxKeys: 8 });
  const allowed = fc.record({ side: fc.constantFrom("buy", "sell"), outcome: fc.constantFrom(...words, "confirmed") }, { requiredKeys: [] });
  const seen = new Set<string>();
  fc.assert(fc.property(extra, allowed, (fields, shown) => {
    const input: Record<string, unknown> = { ...fields, ...shown };
    const event = eventOf(input);
    const sided = Object.hasOwn(input, "side") && (input.side === "buy" || input.side === "sell");
    const known = Object.hasOwn(input, "outcome") && words.some(word => word === input.outcome);
    assert.deepEqual(event, sided ? { kind: "trade_preview", side: input.side, outcome: known ? input.outcome : "unknown" } : null);
    seen.add(event === null ? "none" : event.side + " " + event.outcome);
  }), { seed: 717_003, numRuns: 2_000 });
  assert.equal(seen.size, 2 * 9 + 1);
});
