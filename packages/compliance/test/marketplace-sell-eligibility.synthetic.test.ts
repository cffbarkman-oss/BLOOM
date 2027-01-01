import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Socket } from "node:net";
import { test } from "node:test";
import {
  gateTradeEligibility, loadEligibilityMatrix, MARKETPLACE_TRADE_SERVICES, type DenialReason,
} from "../src/index.js";
import {
  marketplaceSellEligibility, type MarketplaceSellEligibility, type SellEligibilityInput, type SellEligibilityRecord,
} from "../src/marketplace-sell-eligibility.js";

// All accounts, approvals, matrix entries and clock values are fictitious.
// The matrix header comes from the shared synthetic fixture and is valid from 100 up to 200.
const SELL = MARKETPLACE_TRADE_SERVICES.sell;
const ME = "synthetic-account-a";
const OTHER = "synthetic-account-b";

function row(disposition: string, overrides: Record<string, string> = {}): Record<string, string> {
  return {
    service: SELL, country: "synthetic-territory-a", ageTier: "synthetic-tier-a",
    verificationLevel: "synthetic-verification-a", disposition, ...overrides,
  };
}

function wire(rows: readonly unknown[], header: Record<string, unknown> = {}): Record<string, unknown> {
  const fixture = JSON.parse(readFileSync(
    new URL("../../test/fixtures/eligibility-matrix.synthetic.json", import.meta.url),
    "utf8",
  )) as Record<string, unknown>;
  return { ...fixture, ...header, rows };
}

const policy = (...rows: unknown[]) => loadEligibilityMatrix(wire(rows));
const permit = () => policy(row("permit"));

const BASE: SellEligibilityRecord = Object.freeze({
  synthetic: true, deployment: "synthetic", account: ME, revision: 1n, standing: "active",
  country: "synthetic-territory-a", ageTier: "synthetic-tier-a", verificationLevel: "synthetic-verification-a",
  recordedAt: 110n, validUntil: 190n,
});

/** One record. The overrides are untyped so that a test can also build a malformed one. */
function record(overrides: Record<string, unknown> = {}): SellEligibilityRecord {
  return { ...BASE, ...overrides } as SellEligibilityRecord;
}

/** Asks for ME, at 150 and under a permit unless given. An explicit undefined is passed on, not replaced. */
function ask(records: unknown, ...given: [now?: unknown, matrix?: unknown]): MarketplaceSellEligibility {
  const input: SellEligibilityInput = { account: ME, records: records as SellEligibilityRecord[] };
  const now = given.length > 0 ? given[0] : 150n;
  return marketplaceSellEligibility(given.length > 1 ? given[1] : permit(), input, now);
}

const MESSAGES = {
  blocked: "This account is blocked, so Bark offers it no sell preview. Nothing was signed or sent.",
  denied: "The test policy does not let this account sell here. Nothing was signed or sent.",
  unknown: "Bark does not know if this account may sell here, so it offers no sell preview. Nothing was signed or sent.",
};

function refused(state: keyof typeof MESSAGES, reason: string, account: string | null = ME) {
  return { ok: false, kind: "marketplace-sell-eligibility", state, reason, message: MESSAGES[state], account };
}
const unknown = (reason: string, account?: string | null) => refused("unknown", reason, account);
const blocked = refused("blocked", "account-blocked");

const eligible = {
  ok: true, kind: "marketplace-sell-eligibility", state: "eligible", reason: "synthetic-match", synthetic: true,
  message: "The test policy lets this account preview a sell. It is not legal clearance, and nothing was signed or sent.",
  account: ME, matrixId: "synthetic-matrix-not-legal-advice", generation: 4n, validUntil: 190n,
};

/** The host's sell button. It offers a preview only through an eligible answer. */
function button(answer: MarketplaceSellEligibility): string {
  return answer.ok ? "preview a sell for " + answer.account : "no preview: " + answer.state;
}

/** Every order of a short list. */
function orders<T>(list: readonly T[]): T[][] {
  return list.length < 2 ? [[...list]]
    : list.flatMap((item, at) => orders([...list.slice(0, at), ...list.slice(at + 1)]).map(rest => [item, ...rest]));
}

test("eligible: an active account with a permit row may be offered a sell preview", () => {
  // The record holds from 110 up to 190, inside the policy's own interval.
  for (const now of [110n, 150n, 189n]) {
    const answer = ask([record()], now);
    assert.deepEqual(answer, eligible);
    assert.equal(button(answer), "preview a sell for synthetic-account-a");
  }
});

test("eligible: the answer ends with the record or with the policy, whichever is first", () => {
  for (const [validUntil, expected] of [[151n, 151n], [199n, 199n], [200n, 200n], [201n, 200n], [10n ** 30n, 200n]] as const) {
    const answer = ask([record({ validUntil })]);
    assert.ok(answer.ok);
    assert.equal(answer.validUntil, expected);
    // The promised end is exact: one second earlier still holds, and that second itself refuses.
    assert.equal(ask([record({ validUntil })], expected - 1n).state, "eligible");
    assert.equal(ask([record({ validUntil })], expected).state, "unknown");
  }
});

test("blocked: a blocked account gets no sell preview, whatever the policy says", () => {
  const records = [record({ standing: "blocked" })];
  for (const matrix of [permit(), policy(row("deny")), policy(row("review-required")), policy(), null]) {
    const answer = ask(records, 150n, matrix);
    assert.deepEqual(answer, blocked);
    assert.equal(button(answer), "no preview: blocked");
  }
});

test("blocked: a later block wins in any order of arrival, and only a later record lifts it", () => {
  const before = record({ revision: 1n, validUntil: 199n });
  const block = record({ revision: 2n, standing: "blocked", recordedAt: 120n });
  const after = record({ revision: 3n, recordedAt: 130n });
  for (const records of orders([before, block])) assert.deepEqual(ask(records), blocked);
  for (const records of orders([before, block, after])) assert.deepEqual(ask(records), eligible);
  // After a restart the records are read again. A copy changes nothing.
  for (const records of orders([before, block, { ...block }, { ...before }])) assert.deepEqual(ask(records), blocked);
  // The revision decides. A clock that ran ahead does not make the older record the newer one.
  const ahead = record({ revision: 1n, recordedAt: 140n });
  for (const records of orders([ahead, block])) assert.deepEqual(ask(records), blocked);
  // Revisions stay exact beyond the safe integer range.
  const large = [record({ revision: 9_007_199_254_740_992n }), { ...block, revision: 9_007_199_254_740_993n }];
  for (const records of orders(large)) assert.deepEqual(ask(records), blocked);
});

test("unknown: nothing older answers when the newest record does not hold", () => {
  const older = record({ revision: 1n, validUntil: 199n });
  const cases: readonly [Record<string, unknown>, string][] = [
    [{ validUntil: 149n }, "record-expired"],
    [{ validUntil: 150n }, "record-expired"],
    [{ standing: "blocked", validUntil: 150n }, "record-expired"],
    [{ recordedAt: 151n }, "record-from-future"],
    [{ standing: "blocked", recordedAt: 151n }, "record-from-future"],
    [{ standing: "unknown" }, "standing-unknown"],
    [{ country: "unknown" }, "context-invalid"],
  ];
  for (const [overrides, reason] of cases) {
    for (const records of orders([older, record({ revision: 2n, ...overrides })])) {
      const answer = ask(records);
      assert.deepEqual(answer, unknown(reason), reason);
      assert.equal(button(answer), "no preview: unknown");
    }
  }
});

test("unknown: two different records with one revision contradict each other", () => {
  const active = record({ revision: 2n });
  for (const overrides of [{ standing: "blocked" }, { standing: "unknown" }, { country: "synthetic-territory-b" },
    { ageTier: "synthetic-tier-b" }, { verificationLevel: "synthetic-verification-b" }, { recordedAt: 111n },
    { validUntil: 191n }, { synthetic: false }, { deployment: "devnet" }]) {
    const rival = { ...active, ...overrides };
    for (const records of orders([active, rival, { ...active }])) assert.deepEqual(ask(records), unknown("record-conflict"));
    // A newer record settles it. An older one does not.
    for (const records of orders([active, rival, record({ revision: 3n })])) assert.deepEqual(ask(records), eligible);
    for (const records of orders([active, rival, record({ revision: 1n })])) {
      assert.deepEqual(ask(records), unknown("record-conflict"));
    }
  }
});

test("unknown: records that could not be read are not the same as no record", () => {
  for (const records of [null, undefined, "synthetic", 0, {}, { length: 1, 0: record() }, Promise.resolve([record()]),
    new Set([record()]), new Proxy([record()], {})]) {
    assert.deepEqual(ask(records), unknown("records-unavailable"));
  }
  assert.deepEqual(ask([]), unknown("record-missing"));
});

test("another account's record is never used, for or against this one", () => {
  const theirs = (overrides: Record<string, unknown> = {}) => record({ account: OTHER, revision: 9n, ...overrides });
  assert.deepEqual(ask([theirs()]), unknown("record-missing"));
  assert.deepEqual(ask([theirs({ standing: "blocked" })]), unknown("record-missing"));
  for (const records of orders([record({ standing: "blocked" }), theirs()])) assert.deepEqual(ask(records), blocked);
  for (const records of orders([record({ validUntil: 120n }), theirs()])) {
    assert.deepEqual(ask(records), unknown("record-expired"));
  }
  // Their block, their revision, and even a broken record of theirs leave this answer as it is.
  const broken = { account: OTHER, standing: 7 };
  for (const overrides of [{ standing: "blocked" }, { revision: 1n, standing: "blocked" }, { country: "unknown" }]) {
    for (const records of orders([record(), theirs(overrides), broken])) assert.deepEqual(ask(records), eligible);
  }
  // The same list answers each account for itself.
  const shared = [record({ standing: "blocked" }), theirs()];
  const answers = [ME, OTHER].map(account => marketplaceSellEligibility(permit(), { account, records: shared }, 150n));
  assert.deepEqual(answers.map(button), ["no preview: blocked", "preview a sell for synthetic-account-b"]);
  // A name that only looks alike is another account.
  for (const account of [ME + "-2", ME + "a", "synthetic-account", "synthetic-a"]) {
    assert.deepEqual(ask([record({ account })]), unknown("record-missing"));
  }
});

test("unknown: a record without a readable owner refuses, as it may be a block", () => {
  const { account: _account, ...anonymous } = record({ standing: "blocked" });
  for (const stray of [anonymous, null, undefined, "synthetic", 7, [], new Proxy(record(), {}), Object.create(record()),
    ...["", "unknown", " " + ME, ME + "\n", ME.toUpperCase(), 7, null].map(account => record({ account }))]) {
    for (const records of orders([record(), stray])) assert.deepEqual(ask(records), unknown("record-unreadable"));
  }
  const sparse = [record()];
  sparse[2] = record();
  assert.deepEqual(ask(sparse), unknown("record-unreadable"));
});

test("unknown: a malformed record of this account is not skipped either", () => {
  const malformed: unknown[] = Object.keys(BASE).map(name => {
    const { [name]: _missing, ...partial } = { ...BASE } as Record<string, unknown>;
    return partial;
  });
  malformed.push(record({ state: "eligible" }), record({ service: SELL }), Object.assign(Object.create({}), BASE),
    ...["ACTIVE", "eligible", "", null, true].map(standing => record({ standing })),
    ...[-1n, 1, "1", null].map(revision => record({ revision })),
    ...[-1n, 110, "110", null, 190n, 191n].map(recordedAt => record({ recordedAt })),
    ...[190, "190", null, 110n, 109n].map(validUntil => record({ validUntil })));
  for (const candidate of malformed) {
    // It fails on its own, and next to a good record that is older or newer.
    for (const records of [[candidate], ...orders([candidate, record({ revision: 2n })]), [record({ revision: 0n }), candidate]]) {
      assert.deepEqual(ask(records), unknown("record-unreadable"));
    }
  }
});

test("accessors and proxies are refused unread, and a planted prototype value fills no gap", () => {
  let reads = 0;
  // Every trap of a proxy is looked up on its handler, so this one notices any contact.
  const watched = new Proxy({}, { get() { reads++; return undefined; } });
  const trap = (target: object, name: PropertyKey, value: unknown) =>
    Object.defineProperty(target, name, { enumerable: true, configurable: true, get() { reads++; return value; } });
  const planted = Object.prototype as unknown as Record<string, unknown>;
  const { account: _account, ...anonymous } = BASE;
  const { standing: _standing, ...unclear } = BASE;
  const matrix = permit();
  // Each one stands next to a good record. Skipping it would offer a preview.
  const good = record({ revision: 0n });
  const lists = [...Object.entries(BASE).map(([name, value]) => [good, trap({ ...BASE }, name, value)]),
    trap([good, record()], 1, record()), [good, anonymous], [good, unclear],
    ...[ME, OTHER].map(account => [good, new Proxy(record({ account, standing: "blocked" }), watched)])];
  const inputs = [trap({ account: ME, records: [record()] }, "account", ME),
    trap({ account: ME, records: [record()] }, "records", [record()])];
  const check = () => {
    for (const records of lists) assert.deepEqual(ask(records, 150n, matrix), unknown("record-unreadable"));
    for (const input of inputs) {
      assert.deepEqual(marketplaceSellEligibility(matrix, input, 150n), unknown("account-unknown", null));
    }
  };
  check();
  try {
    planted.account = ME;
    planted.standing = "active";
    for (const value of [ME, OTHER, record({ revision: 2n })]) {
      planted.value = value;
      check();
    }
  } finally {
    delete planted.value;
    delete planted.account;
    delete planted.standing;
  }
  assert.equal(reads, 0);
});

test("unknown: without an identified account nobody is offered a preview", () => {
  const records = [record()];
  for (const account of [undefined, null, "", "unknown", ME + " ", 7, [ME], { account: ME }]) {
    assert.deepEqual(marketplaceSellEligibility(permit(), { account, records }, 150n), unknown("account-unknown", null));
  }
  for (const input of [undefined, null, ME, [], {}, { records }, { account: ME }, { account: ME, records, state: "eligible" },
    Object.create({ account: ME, records }), new Proxy({ account: ME, records }, {})]) {
    assert.deepEqual(marketplaceSellEligibility(permit(), input, 150n), unknown("account-unknown", null));
  }
});

test("unknown: an unusable clock is never read as zero, and stepping back revives nothing", () => {
  const always = [record({ recordedAt: 0n, validUntil: 10n ** 30n })];
  for (const now of [undefined, null, 150, "150", -1n, Number.NaN, {}]) {
    assert.deepEqual(ask(always, now), unknown("clock-unavailable"));
  }
  const states = [150n, 190n, 109n, 110n].map(now => ask([record()], now).reason);
  assert.deepEqual(states, ["synthetic-match", "record-expired", "record-from-future", "synthetic-match"]);
});

test("an active account always gets the same verdict as the sell preview gate", () => {
  // A full record: a new DenialReason does not compile without a case here.
  type Case = readonly [matrix: unknown, overrides: Record<string, unknown>, now: bigint];
  const wide = policy(row("permit"), row("permit", { country: "synthetic-territory-b", ageTier: "synthetic-tier-b" }));
  const cases: Record<Exclude<DenialReason, "clock-unavailable"> | "synthetic-match", Case> = {
    "synthetic-match": [wide, {}, 150n],
    "matrix-unapproved": [null, {}, 150n],
    "context-invalid": [wide, { country: "unknown" }, 150n],
    "non-synthetic-context": [wide, { deployment: "devnet" }, 150n],
    "matrix-not-effective": [wide, {}, 99n],
    "matrix-expired": [wide, {}, 200n],
    "unknown-service": [policy(row("permit", { service: MARKETPLACE_TRADE_SERVICES.buy })), {}, 150n],
    "unknown-country": [wide, { country: "synthetic-unlisted" }, 150n],
    "unknown-age": [wide, { ageTier: "synthetic-unlisted" }, 150n],
    "unknown-verification": [wide, { verificationLevel: "synthetic-unlisted" }, 150n],
    "scope-unlisted": [wide, { ageTier: "synthetic-tier-b" }, 150n],
    "row-refused": [policy(row("deny")), {}, 150n],
    "review-required": [policy(row("review-required")), {}, 150n],
  };
  for (const [reason, [matrix, overrides, now]] of Object.entries(cases)) {
    const facts = record({ recordedAt: 0n, validUntil: 200n + 1n, ...overrides });
    const answer = ask([facts], now, matrix);
    assert.equal(answer.reason, reason);
    assert.equal(answer.state, reason === "synthetic-match" ? "eligible" : reason === "row-refused" ? "denied" : "unknown");
    if (!answer.ok) assert.deepEqual(answer, refused(answer.state, reason));
    const { synthetic, deployment, country, ageTier, verificationLevel } = facts;
    const gate = gateTradeEligibility(matrix, {
      synthetic, deployment, country, ageTier, verificationLevel,
      trade: {
        network: "devnet", side: "sell", amount: 1n, quoteMint: "So11111111111111111111111111111111111111112",
        tokenMint: "BarkSynthetic1111111111111111111111111111111",
      },
    }, now);
    assert.deepEqual([answer.ok, answer.reason], [gate.ok, gate.reason]);
  }
});

test("unknown: a copied or unapproved policy permits nothing, and an earlier answer is not remembered", () => {
  const approved = permit();
  for (const matrix of [undefined, {}, "allow", { state: "allow" }, wire([row("permit")]), structuredClone(approved),
    { ...approved }, new Proxy(approved, {})]) {
    assert.deepEqual(ask([record()], 150n, matrix), unknown("matrix-unapproved"));
  }
  const newer = loadEligibilityMatrix(wire([row("deny")], { generation: "5" }));
  const states = [approved, null, approved, newer].map(matrix => ask([record()], 150n, matrix).state);
  assert.deepEqual(states, ["eligible", "unknown", "eligible", "denied"]);
});

test("an answer is frozen, and a refusal repeats no recorded fact", () => {
  const marker = "synthetic-private-marker";
  const records = [record({ country: marker }), record({ account: OTHER, ageTier: marker })];
  const answers = [ask([record()]), ask(records), ask([record({ standing: "blocked", country: marker })]),
    ask([record({ ageTier: marker + "!" })]), ask([record({ standing: marker })]), ask([record({ account: marker })])];
  assert.deepEqual(answers.map(answer => answer.state), ["eligible", "unknown", "blocked", "unknown", "unknown", "unknown"]);
  for (const answer of answers) {
    assert.ok(Object.isFrozen(answer));
    assert.equal(Object.values(answer).some(value => typeof value === "string" && value.includes(marker)), false);
    if (!answer.ok) assert.deepEqual(Object.keys(answer), ["ok", "kind", "state", "reason", "message", "account"]);
  }
});

test("nothing is signed, sent or changed, whatever the answer is", t => {
  const calls: string[] = [];
  const spy = (name: string) => () => { calls.push(name); throw new Error("unexpected " + name); };
  t.mock.method(Socket.prototype, "connect", spy("connect"));
  t.mock.method(globalThis, "fetch", spy("fetch"));
  t.mock.method(globalThis.crypto.subtle, "sign", spy("subtle.sign"));
  const records = [record({ revision: 2n }), record({ account: OTHER })];
  const before = structuredClone(records);
  const answers = [ask(records), ask([record({ standing: "blocked" })]), ask(null)];
  assert.deepEqual(answers.map(answer => answer.state), ["eligible", "blocked", "unknown"]);
  assert.deepEqual(records, before);
  assert.deepEqual(calls, []);
  for (const answer of answers) {
    assert.match(answer.message, /nothing was signed or sent\.$/i);
    assert.equal(Object.values(answer).some(value => typeof value === "function"), false);
  }
});
