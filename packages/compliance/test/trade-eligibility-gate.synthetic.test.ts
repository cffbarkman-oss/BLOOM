import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Socket } from "node:net";
import { test } from "node:test";
import {
  gateTradeEligibility, loadEligibilityMatrix, MARKETPLACE_TRADE_SERVICES,
  type DenialReason, type MarketplaceTrade, type TradeEligibilityInput, type TradeEligibilityResult,
} from "../src/index.js";

// All identifiers, approvals, matrix entries, amounts and clock values are fictitious.
// The matrix header comes from the shared synthetic fixture and is valid from 100 up to 200.
type Side = MarketplaceTrade["side"];
interface Scope {
  service: string;
  country: string;
  ageTier: string;
  verificationLevel: string;
  disposition: string;
}

const SIDES = ["buy", "sell"] as const;
const TERRITORY_A = "synthetic-territory-a";
const TERRITORY_B = "synthetic-territory-b";
const QUOTE_MINT = "So11111111111111111111111111111111111111112";
const TOKEN_MINT = "BarkSynthetic1111111111111111111111111111111";

function scope(side: Side, disposition: string, overrides: Partial<Scope> = {}): Scope {
  return {
    service: MARKETPLACE_TRADE_SERVICES[side], country: TERRITORY_A, ageTier: "synthetic-tier-a",
    verificationLevel: "synthetic-verification-a", disposition, ...overrides,
  };
}

function wire(scopes: readonly Scope[], header: Record<string, unknown> = {}): Record<string, unknown> {
  const fixture = JSON.parse(readFileSync(
    new URL("../../test/fixtures/eligibility-matrix.synthetic.json", import.meta.url),
    "utf8",
  )) as Record<string, unknown>;
  return { ...fixture, ...header, rows: scopes };
}

const loaded = (...scopes: Scope[]) => loadEligibilityMatrix(wire(scopes));
const permitBoth = () => loaded(scope("buy", "permit"), scope("sell", "permit"));

function trade(side: Side = "buy", overrides: Partial<MarketplaceTrade> = {}): MarketplaceTrade {
  return { network: "devnet", side, quoteMint: QUOTE_MINT, tokenMint: TOKEN_MINT, amount: 1_000_000_000n, ...overrides };
}

function input(side: Side = "buy", overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const valid: TradeEligibilityInput = {
    synthetic: true, deployment: "synthetic", country: TERRITORY_A, ageTier: "synthetic-tier-a",
    verificationLevel: "synthetic-verification-a", trade: trade(side),
  };
  return { ...valid, ...overrides };
}

const UNKNOWN_MESSAGE = "Bark does not know if this trade is allowed, so it is blocked. Nothing was signed or sent.";

function unknown(reason: string) {
  return { ok: false, kind: "trade-eligibility-preview", state: "unknown", reason, message: UNKNOWN_MESSAGE };
}

const denied = {
  ok: false, kind: "trade-eligibility-preview", state: "denied", reason: "row-refused",
  message: "The test policy does not allow this trade. Nothing was signed or sent.",
};

/** The host's preview step. It reaches the confirmation screen only through an allowed result. */
function previewScreen(result: TradeEligibilityResult): string {
  return result.ok ? "confirm " + result.trade.side + " " + result.trade.amount : "blocked: " + result.state;
}

test("allowed: a permit for this side lets the preview continue with the judged terms", () => {
  for (const side of SIDES) {
    const matrix = loaded(scope(side, "permit"));
    for (const now of [100n, 150n, 199n]) {
      const result = gateTradeEligibility(matrix, input(side), now);
      assert.deepEqual(result, {
        ok: true, kind: "trade-eligibility-preview", state: "allowed", reason: "synthetic-match", synthetic: true,
        message: "The test policy allows this preview to continue. It is not legal clearance, and nothing was signed or sent.",
        trade: trade(side), matrixId: "synthetic-matrix-not-legal-advice", generation: 4n, validUntil: 200n,
      });
      assert.equal(previewScreen(result), "confirm " + side + " 1000000000");
    }
  }
});

test("allowed: a full order preview fits without a mapping, and other fields are dropped", () => {
  const preview = Object.freeze({
    ...trade("buy"), state: "observed", requestId: "synthetic-request", expectedOut: 5n, minOut: 4n,
    totalLamports: 5_000n, barkFeeBps: 0n, slippageBps: 100, quotedAt: 140, expiresAt: 160, sentence: "synthetic",
  });
  const result = gateTradeEligibility(permitBoth(), input("buy", { trade: preview }), 150n);
  assert.ok(result.ok);
  assert.deepEqual(result.trade, trade("buy"));
});

test("denied: an explicit no refuses a buy or a sell and returns no trade", () => {
  const matrix = loaded(scope("buy", "deny"), scope("sell", "deny"));
  for (const side of SIDES) {
    const result = gateTradeEligibility(matrix, input(side), 150n);
    assert.deepEqual(result, denied);
    assert.equal(previewScreen(result), "blocked: denied");
  }
});

test("one side never answers for the other", () => {
  const buyOnly = loaded(scope("buy", "permit"));
  assert.equal(gateTradeEligibility(buyOnly, input("buy"), 150n).state, "allowed");
  assert.deepEqual(gateTradeEligibility(buyOnly, input("sell"), 150n), unknown("unknown-service"));
  const noSell = loaded(scope("buy", "permit"), scope("sell", "deny"));
  assert.equal(gateTradeEligibility(noSell, input("buy"), 150n).state, "allowed");
  assert.deepEqual(gateTradeEligibility(noSell, input("sell"), 150n), denied);
  // A matrix for another service, such as the private alpha, does not cover trades.
  const elsewhere = loaded(scope("buy", "permit", { service: "synthetic-service-private-alpha" }));
  for (const side of SIDES) {
    assert.deepEqual(gateTradeEligibility(elsewhere, input(side), 150n), unknown("unknown-service"));
  }
});

test("every refusal of the evaluator blocks the trade, and only an explicit no is shown as denied", () => {
  // A full record: a new DenialReason does not compile without a case here.
  type Case = readonly [matrix: unknown, overrides: Record<string, unknown>, now: unknown];
  for (const side of SIDES) {
    const permit = loaded(scope(side, "permit"), scope(side, "permit", {
      country: TERRITORY_B, ageTier: "synthetic-tier-b",
    }));
    const cases: Record<DenialReason, Case> = {
      "matrix-unapproved": [null, {}, 150n],
      "context-invalid": [permit, { country: null }, 150n],
      "non-synthetic-context": [permit, { deployment: "devnet" }, 150n],
      "clock-unavailable": [permit, {}, null],
      "matrix-not-effective": [permit, {}, 99n],
      "matrix-expired": [permit, {}, 200n],
      "unknown-service": [loaded(), {}, 150n],
      "unknown-country": [permit, { country: "synthetic-unlisted" }, 150n],
      "unknown-age": [permit, { ageTier: "synthetic-unlisted" }, 150n],
      "unknown-verification": [permit, { verificationLevel: "synthetic-unlisted" }, 150n],
      "scope-unlisted": [permit, { ageTier: "synthetic-tier-b" }, 150n],
      "row-refused": [loaded(scope(side, "deny")), {}, 150n],
      "review-required": [loaded(scope(side, "review-required")), {}, 150n],
    };
    for (const [reason, [matrix, overrides, now]] of Object.entries(cases)) {
      const result = gateTradeEligibility(matrix, input(side, overrides), now);
      assert.deepEqual(result, reason === "row-refused" ? denied : unknown(reason), side + " " + reason);
      assert.equal(previewScreen(result), reason === "row-refused" ? "blocked: denied" : "blocked: unknown");
    }
  }
});

test("unknown: an unread, copied or unapproved matrix never permits", () => {
  const scopes = [scope("buy", "permit"), scope("sell", "permit")];
  const approved = loaded(...scopes);
  const { approval: _unused, ...unapproved } = wire(scopes);
  for (const matrix of [undefined, null, {}, "allow", { state: "allow" }, Promise.resolve(approved), unapproved,
    wire(scopes), structuredClone(approved), { ...approved }, new Proxy(approved, {})]) {
    for (const side of SIDES) {
      assert.deepEqual(gateTradeEligibility(matrix, input(side), 150n), unknown("matrix-unapproved"));
    }
  }
});

test("unknown: an unusable clock is never read as zero", () => {
  for (const now of [undefined, null, 150, "150", -1n, Number.NaN, {}]) {
    assert.deepEqual(gateTradeEligibility(permitBoth(), input(), now), unknown("clock-unavailable"));
  }
});

test("unknown: incomplete facts about the person refuse the trade", () => {
  const matrix = permitBoth();
  for (const name of Object.keys(input())) {
    const { [name]: _missing, ...partial } = input();
    assert.deepEqual(gateTradeEligibility(matrix, partial, 150n), unknown("context-invalid"), "without " + name);
  }
  for (const name of ["country", "ageTier", "verificationLevel"]) {
    for (const value of [undefined, null, "", "unknown", "SE", 18, true]) {
      assert.deepEqual(gateTradeEligibility(matrix, input("buy", { [name]: value }), 150n), unknown("context-invalid"));
    }
  }
  for (const value of [undefined, null, [], "synthetic", 0, new Proxy(input(), {}), Object.create(input())]) {
    assert.deepEqual(gateTradeEligibility(matrix, value, 150n), unknown("context-invalid"));
  }
  for (const overrides of [{ synthetic: false }, { deployment: "localnet" }, { deployment: "mainnet" }]) {
    assert.deepEqual(gateTradeEligibility(matrix, input("buy", overrides), 150n), unknown("non-synthetic-context"));
  }
});

test("the caller cannot pick the service or pass in a decision", () => {
  const matrix = loaded(scope("buy", "permit"), scope("sell", "deny"));
  for (const extra of [{ service: MARKETPLACE_TRADE_SERVICES.buy }, { state: "allow" }, { ok: true }]) {
    assert.deepEqual(gateTradeEligibility(matrix, input("sell", extra), 150n), unknown("context-invalid"));
  }
  assert.ok(Object.isFrozen(MARKETPLACE_TRADE_SERVICES));
});

test("unknown: a trade that cannot be identified is refused before the policy is asked", () => {
  const { amount: _amount, ...noAmount } = trade();
  const cases: unknown[] = [undefined, null, "buy", [], {}, noAmount, Object.create(trade()), new Proxy(trade(), {}),
    ...["mainnet", "mainnet-beta", "testnet", "", undefined].map(network => ({ ...trade(), network })),
    ...["BUY", "swap", "constructor", "__proto__", "", null].map(side => ({ ...trade(), side })),
    ...[1_000_000_000, "1000000000", 0n, -1n, 1n << 64n, null].map(amount => ({ ...trade(), amount })),
    ...["", "unknown", "0".repeat(43), "1".repeat(31), "1".repeat(45), QUOTE_MINT + "\n", QUOTE_MINT, null]
      .map(tokenMint => ({ ...trade(), tokenMint })),
    { ...trade(), quoteMint: "unknown" },
  ];
  for (const candidate of cases) {
    assert.deepEqual(gateTradeEligibility(permitBoth(), input("buy", { trade: candidate }), 150n), unknown("trade-invalid"));
  }
});

test("both test networks are accepted, and amounts stay exact at both ends of the token amount range", () => {
  for (const network of ["devnet", "localnet"] as const) {
    for (const amount of [1n, 9_007_199_254_740_993n, (1n << 64n) - 1n]) {
      const previewed = trade("sell", { network, amount });
      const result = gateTradeEligibility(permitBoth(), input("sell", { trade: previewed }), 150n);
      assert.ok(result.ok);
      assert.deepEqual(result.trade, previewed);
    }
  }
});

test("an accessor is refused unread, and a planted prototype value fills no gap", () => {
  let reads = 0;
  for (const name of Object.keys(trade())) {
    const trapped = Object.defineProperty({ ...trade() }, name, { enumerable: true, get() { reads++; return "buy"; } });
    assert.deepEqual(gateTradeEligibility(permitBoth(), input("buy", { trade: trapped }), 150n), unknown("trade-invalid"));
  }
  const { side: _side, ...noSide } = trade();
  const outer = Object.defineProperty(input(), "trade", { enumerable: true, get() { reads++; return trade(); } });
  const accessor = Object.defineProperty({ ...noSide }, "side", { enumerable: true, get() { reads++; return "buy"; } });
  const planted = Object.prototype as unknown as Record<string, unknown>;
  try {
    planted.side = "buy";
    planted.value = "buy";
    for (const candidate of [noSide, accessor]) {
      assert.deepEqual(gateTradeEligibility(permitBoth(), input("buy", { trade: candidate }), 150n), unknown("trade-invalid"));
    }
    assert.deepEqual(gateTradeEligibility(permitBoth(), outer, 150n), unknown("context-invalid"));
  } finally {
    delete planted.side;
    delete planted.value;
  }
  assert.equal(reads, 0);
});

test("a result is a frozen copy, so a changed preview needs a new answer", () => {
  const live = { ...trade("buy") } as { -readonly [K in keyof MarketplaceTrade]: MarketplaceTrade[K] };
  const matrix = loaded(scope("buy", "permit"), scope("sell", "deny"));
  const result = gateTradeEligibility(matrix, input("buy", { trade: live }), 150n);
  live.side = "sell";
  live.amount = 2n;
  assert.ok(result.ok);
  assert.deepEqual(result.trade, trade("buy"));
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.trade));
  const changed = gateTradeEligibility(matrix, input("buy", { trade: live }), 150n);
  assert.deepEqual(changed, denied);
  assert.ok(Object.isFrozen(changed));
});

test("a permit is not remembered through a failed read, an expiry, a newer policy or a clock step back", () => {
  const first = permitBoth();
  const newer = loadEligibilityMatrix(wire([scope("buy", "deny")], { generation: "5", expiresAt: "300" }));
  const states = ([[first, 150n], [null, 151n], [first, 152n], [first, 99n], [first, 200n], [newer, 201n], [null, 202n]] as const)
    .map(([matrix, now]) => {
      const { state, reason } = gateTradeEligibility(matrix, input(), now);
      return state + " " + reason;
    });
  assert.deepEqual(states, [
    "allowed synthetic-match", "unknown matrix-unapproved", "allowed synthetic-match", "unknown matrix-not-effective",
    "unknown matrix-expired", "denied row-refused", "unknown matrix-unapproved",
  ]);
});

test("a refusal never repeats facts about the person or the trade", () => {
  const secret = "synthetic-private-marker";
  const refusals = [
    gateTradeEligibility(permitBoth(), input("buy", { country: secret }), 150n),
    gateTradeEligibility(permitBoth(), input("buy", { ageTier: secret + "!" }), 150n),
    gateTradeEligibility(permitBoth(), input("buy", { trade: { ...trade(), tokenMint: secret } }), 150n),
  ];
  for (const result of refusals) {
    assert.equal(result.ok, false);
    assert.deepEqual(Object.keys(result), ["ok", "kind", "state", "reason", "message"]);
    assert.equal(JSON.stringify(result).includes(secret), false);
  }
});

test("the gate does not sign, send or spend, whatever it answers", t => {
  const calls: string[] = [];
  const spy = (name: string) => () => { calls.push(name); throw new Error("unexpected " + name); };
  t.mock.method(Socket.prototype, "connect", spy("connect"));
  t.mock.method(globalThis, "fetch", spy("fetch"));
  t.mock.method(globalThis.crypto.subtle, "sign", spy("subtle.sign"));
  // This preview offers a wallet. Any attempt to act on the trade is recorded.
  const armed = (side: Side) => Object.freeze({
    ...trade(side), sign: spy("sign"), signTransaction: spy("signTransaction"), send: spy("send"),
    sendTransaction: spy("sendTransaction"), toJSON: spy("toJSON"), valueOf: spy("valueOf"),
  });
  const matrix = loaded(scope("buy", "permit"), scope("sell", "deny"));
  const results = [
    gateTradeEligibility(matrix, input("buy", { trade: armed("buy") }), 150n),
    gateTradeEligibility(matrix, input("sell", { trade: armed("sell") }), 150n),
    gateTradeEligibility(null, input("buy", { trade: armed("buy") }), 150n),
  ];
  assert.deepEqual(results.map(result => result.state), ["allowed", "denied", "unknown"]);
  assert.deepEqual(calls, []);
  for (const result of results) {
    // Synchronous and inert: no promise, callback, signature or transaction comes back.
    assert.equal(result.kind, "trade-eligibility-preview");
    assert.match(result.message, /nothing was signed or sent\.$/i);
    const parts = [...Object.values(result), ...(result.ok ? Object.values(result.trade) : [])];
    assert.equal(parts.some(part => typeof part === "function"), false);
  }
  assert.ok(results[0]!.ok);
  assert.deepEqual(Object.keys(results[0]!.trade), ["network", "side", "quoteMint", "tokenMint", "amount"]);
  assert.equal(results[0]!.trade.amount, 1_000_000_000n);
});
