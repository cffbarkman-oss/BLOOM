import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderEntry, OrderEntryError, preview, type EntryStatus, type Quote } from "../src/entry.js";

const U64_MAX = (1n << 64n) - 1n;
const height = 1n << 53n;
const original: Quote = {
  requestId: "synthetic-buy-A-100",
  expectedOut: 10_000n,
  minOut: 9_999n,
  totalLamports: 5_000n,
  lastValidBlockHeight: height,
  quotedAt: 1_700_000_000,
};

function state(entry: OrderEntry) {
  return { status: entry.getStatus(), quote: entry.getQuote() };
}

function refused(entry: OrderEntry, attempt: () => void, label: string) {
  const before = state(entry);
  assert.throws(attempt, OrderEntryError, label);
  assert.deepEqual(state(entry), before, label);
}

function submit(entry: OrderEntry, expected: Quote) {
  entry.beginSigning(height, entry.previewQuote());
  entry.markSigned();
  entry.markSubmitted();
  assert.deepEqual(state(entry), { status: "submitted", quote: expected });
}

type Action = Exclude<keyof OrderEntry, "getStatus" | "getQuote">;

// Each cell starts from a separate entry. Missing edges must throw without changing it.
const allowed: Record<EntryStatus, Partial<Record<Action, EntryStatus>>> = {
  idle: { requestQuote: "quoting", cancel: "cancelled" },
  quoting: { receiveQuote: "quoted", cancel: "cancelled" },
  quoted: { previewQuote: "quoted", beginSigning: "signing", cancel: "cancelled" },
  signing: { markSigned: "signed", markSigningDeclined: "cancelled" },
  signed: { markSubmitted: "submitted" },
  submitted: {},
  cancelled: { requestQuote: "quoting", cancel: "cancelled" },
};

function fixture(start: EntryStatus) {
  const entry = new OrderEntry();
  let generation = Symbol("unrequested");
  let shown = preview(original, original.expectedOut);
  const actions: Record<Action, () => void> = {
    requestQuote: () => { generation = entry.requestQuote(); },
    receiveQuote: () => entry.receiveQuote({ ...original }, generation),
    previewQuote: () => { shown = entry.previewQuote(); },
    beginSigning: () => entry.beginSigning(height, shown),
    markSigned: () => entry.markSigned(),
    markSubmitted: () => entry.markSubmitted(),
    markSigningDeclined: () => entry.markSigningDeclined(),
    cancel: () => entry.cancel(),
  };
  if (start !== "idle") actions.requestQuote();
  if (start === "cancelled") actions.cancel();
  if (["quoted", "signing", "signed", "submitted"].includes(start)) {
    actions.receiveQuote();
    actions.previewQuote();
  }
  if (["signing", "signed", "submitted"].includes(start)) actions.beginSigning();
  if (start === "signed" || start === "submitted") actions.markSigned();
  if (start === "submitted") actions.markSubmitted();
  return { entry, actions };
}

test("refused transitions preserve state across the full status matrix", () => {
  const expected = (status: EntryStatus) => ({
    status, quote: ["idle", "quoting", "cancelled"].includes(status) ? null : original,
  });
  const actionNames = Object.keys(fixture("idle").actions) as Action[];
  for (const start of Object.keys(allowed) as EntryStatus[]) {
    for (const action of actionNames) {
      const { entry, actions } = fixture(start);
      const label = `${start} -> ${action}`;
      assert.deepEqual(state(entry), expected(start), label);
      const next = allowed[start][action];
      if (next === undefined) {
        refused(entry, actions[action], label);
        // A refusal must also preserve the pending generation.
        if (start === "quoting") {
          actions.receiveQuote();
          assert.deepEqual(state(entry), expected("quoted"), label);
        }
      } else {
        actions[action]();
        assert.deepEqual(state(entry), expected(next), label);
      }
    }
  }
});

// The API has no edit methods or side/token fields. A caller cancels and
// requests again. Synthetic request IDs distinguish otherwise identical terms.
const replacements = {
  amount: { ...original, requestId: "synthetic-buy-A-101", expectedOut: 10_001n },
  side: { ...original, requestId: "synthetic-sell-A-100" },
  token: { ...original, requestId: "synthetic-buy-B-100" },
  quote: { ...original, totalLamports: 5_001n },
};

function replaceQuote(replacement: Quote) {
  const entry = new OrderEntry();
  const first = entry.requestQuote();
  entry.receiveQuote({ ...original }, first);
  const shown = entry.previewQuote();
  entry.cancel();
  assert.deepEqual(state(entry), { status: "cancelled", quote: null });
  refused(entry, () => entry.beginSigning(height, shown), "cancelled preview");
  const current = entry.requestQuote();
  assert.notEqual(current, first);
  refused(entry, () => entry.receiveQuote({ ...original }, first), "old generation");
  refused(entry, () => entry.beginSigning(height, shown), "replacement pending");
  refused(entry, () => entry.markSubmitted(), "replacement pending");
  entry.receiveQuote({ ...replacement }, current);
  assert.deepEqual(state(entry), { status: "quoted", quote: replacement });
  refused(entry, () => entry.markSigned(), "unpreviewed replacement");
  refused(entry, () => entry.markSubmitted(), "unpreviewed replacement");
  return { entry, shown };
}

test("a one-unit edit changes the output and slippage together", () => {
  const { entry, shown } = replaceQuote(replacements.amount);
  assert.equal(shown.expectedOut, 10_000n);
  assert.equal(shown.slippageBps, 1);
  assert.deepEqual(entry.previewQuote(), {
    expectedOut: 10_001n, minOut: 9_999n, totalLamports: 5_000n, slippageBps: 2,
    sentence: "receive about 10001, at least 9999 (up to 2 bps of slippage); wallet needs 5000 lamports",
  });
  submit(entry, replacements.amount);
});

test("side and token edits can produce identical preview text", () => {
  for (const replacement of [replacements.side, replacements.token]) {
    const { entry, shown } = replaceQuote(replacement);
    assert.equal(entry.previewQuote().sentence, shown.sentence);
    submit(entry, replacement);
  }
});

test("a reused request ID cannot hide one extra lamport", () => {
  const { entry, shown } = replaceQuote(replacements.quote);
  const updated = entry.previewQuote();
  assert.equal(shown.totalLamports, 5_000n);
  assert.equal(updated.totalLamports, 5_001n);
  assert.match(updated.sentence, /wallet needs 5001 lamports$/);
  submit(entry, replacements.quote);
});

test("mutating external copies cannot rewrite the held quote", () => {
  const entry = new OrderEntry();
  const delivered = { ...original };
  entry.receiveQuote(delivered, entry.requestQuote());
  const copy = entry.getQuote();
  assert.ok(copy);
  const shown = preview(copy, copy.expectedOut);
  Object.assign(delivered, replacements.side, { lastValidBlockHeight: height + 1n });
  Object.assign(copy, replacements.token, { minOut: 1n });
  shown.totalLamports = 0n;
  assert.deepEqual(state(entry), { status: "quoted", quote: original });
  const current = entry.previewQuote();
  assert.deepEqual(current, preview(original, original.expectedOut));
  assert.throws(() => entry.beginSigning(height + 1n, current), OrderEntryError);
  assert.deepEqual(state(entry), { status: "cancelled", quote: null });
});

test("foreign generations cannot cross entries with the same request ID", () => {
  const a = new OrderEntry();
  const b = new OrderEntry();
  const first = a.requestQuote();
  const second = b.requestQuote();
  refused(b, () => b.receiveQuote(original, first), "other entry");
  refused(a, () => a.receiveQuote(replacements.quote, second), "other entry");
  a.receiveQuote(original, first);
  b.receiveQuote(replacements.quote, second);
  assert.equal(a.previewQuote().totalLamports, 5_000n);
  assert.equal(b.previewQuote().totalLamports, 5_001n);
});

test("unknown heights preserve the preview until a verified height arrives", () => {
  const { entry } = fixture("quoted");
  const shown = entry.previewQuote();
  for (const unknown of [NaN, Infinity, null, "0", 0, Object(height)]) {
    refused(entry, () => entry.beginSigning(unknown as bigint, shown), "unknown height");
    assert.strictEqual(entry.previewQuote(), shown);
  }
  entry.beginSigning(height, shown);
  assert.deepEqual(state(entry), { status: "signing", quote: original });
});

test("expiry survives a one-block rollback", () => {
  const { entry } = fixture("quoted");
  const shown = entry.previewQuote();
  assert.throws(() => entry.beginSigning(height + 1n, shown), OrderEntryError);
  assert.deepEqual(state(entry), { status: "cancelled", quote: null });
  refused(entry, () => entry.beginSigning(height, shown), "height rollback");
  refused(entry, () => entry.markSigned(), "expired");
  refused(entry, () => entry.markSubmitted(), "expired");
  const fresh = { ...original, lastValidBlockHeight: height + 1n };
  entry.receiveQuote(fresh, entry.requestQuote());
  const current = entry.previewQuote();
  assert.equal(current.minOut, 9_999n);
  entry.beginSigning(height + 1n, current);
  assert.deepEqual(state(entry), { status: "signing", quote: fresh });
});

test("after decline a late completion cannot bypass the next signing step", () => {
  const { entry } = fixture("signing");
  entry.markSigningDeclined();
  entry.receiveQuote(replacements.token, entry.requestQuote());
  refused(entry, () => entry.markSigned(), "late completion");
  refused(entry, () => entry.markSubmitted(), "late submission");
  assert.equal(entry.previewQuote().expectedOut, 10_000n);
  entry.beginSigning(height, entry.previewQuote());
  entry.markSigned();
  assert.deepEqual(state(entry), { status: "signed", quote: replacements.token });
});

test("replaying a decline and retry yields identical snapshots and previews", () => {
  function replay() {
    const entry = new OrderEntry();
    const trace = [state(entry)];
    const previews = [];
    for (const quote of [original, replacements.quote]) {
      const generation = entry.requestQuote();
      trace.push(state(entry));
      entry.receiveQuote({ ...quote }, generation);
      trace.push(state(entry));
      const shown = entry.previewQuote();
      previews.push(shown);
      entry.beginSigning(height, shown);
      trace.push(state(entry));
      if (quote === original) entry.markSigningDeclined();
      else entry.markSigned();
      trace.push(state(entry));
    }
    entry.markSubmitted();
    trace.push(state(entry));
    return { trace, previews };
  }
  const run = replay();
  assert.deepEqual(run.trace.map(step => step.status), [
    "idle", "quoting", "quoted", "signing", "cancelled", "quoting", "quoted", "signing", "signed", "submitted",
  ]);
  assert.deepEqual(run.previews.map(p => p.totalLamports), [5_000n, 5_001n]);
  assert.deepEqual(replay(), run);
});

test("one base unit survives a zero-cost quote", () => {
  const entry = new OrderEntry();
  entry.receiveQuote({ ...original, expectedOut: 1n, minOut: 1n, totalLamports: 0n }, entry.requestQuote());
  assert.deepEqual(entry.previewQuote(), {
    expectedOut: 1n, minOut: 1n, totalLamports: 0n, slippageBps: 0,
    sentence: "receive about 1, at least 1 (up to 0 bps of slippage); wallet needs 0 lamports",
  });
});

test("u64 maximum and its neighbour remain distinct throughout signing", () => {
  const entry = new OrderEntry();
  const quote = { ...original, expectedOut: U64_MAX, minOut: U64_MAX - 1n, totalLamports: U64_MAX };
  entry.receiveQuote(quote, entry.requestQuote());
  assert.deepEqual(entry.previewQuote(), {
    expectedOut: U64_MAX, minOut: U64_MAX - 1n, totalLamports: U64_MAX, slippageBps: 1,
    sentence: "receive about 18446744073709551615, at least 18446744073709551614 " +
      "(up to 1 bps of slippage); wallet needs 18446744073709551615 lamports",
  });
  entry.beginSigning(height, entry.previewQuote());
  entry.markSigned();
  assert.deepEqual(state(entry), { status: "signed", quote });
});

test("slippage covers the loss with no excess whole basis point", () => {
  for (const expected of [1n, 3n, 10_000n, (1n << 53n) + 1n, U64_MAX]) {
    for (const minimum of new Set([1n, expected / 2n + 1n, expected])) {
      const quote = { ...original, expectedOut: expected, minOut: minimum };
      const { slippageBps } = preview(quote, expected);
      assert.ok(Number.isInteger(slippageBps));
      const bps = BigInt(slippageBps);
      const loss = (expected - minimum) * 10_000n;
      assert.ok((bps - 1n) * expected < loss && loss <= bps * expected);
    }
  }
});

test("invalid amount deliveries cannot consume the live request", () => {
  const entry = new OrderEntry();
  const generation = entry.requestQuote();
  for (const field of ["expectedOut", "minOut", "totalLamports"] as const) {
    for (const value of [NaN, 0.5, Infinity, "1", Object(1n), -1n, ...(field === "totalLamports" ? [] : [0n])]) {
      const invalid = { ...original, [field]: value };
      refused(entry, () => entry.receiveQuote(invalid, generation), field);
    }
  }
  entry.receiveQuote(original, generation);
  assert.deepEqual(state(entry), { status: "quoted", quote: original });
});

test("invalid slippage inputs leave the held quote available for correction", () => {
  const { entry } = fixture("quoted");
  const held = entry.getQuote();
  assert.ok(held);
  for (const baseline of [0n, -1n]) {
    refused(entry, () => preview(held, baseline), "nonpositive baseline");
  }
  refused(entry, () => preview({ ...held, minOut: -1n }, held.expectedOut), "negative minimum");
  assert.deepEqual(held, original);
  assert.equal(entry.previewQuote().slippageBps, 1);
});

// Exercise every counterexample even when the first one fails.
function expectOrderErrors(attempts: Record<string, () => void>) {
  const failures: string[] = [];
  for (const [label, attempt] of Object.entries(attempts)) {
    try {
      attempt();
      failures.push(label + " accepted");
    } catch (error) {
      if (!(error instanceof OrderEntryError)) failures.push(label + " threw " + String(error));
    }
  }
  assert.deepEqual(failures, []);
}

test("signing requires a successful preview of the current quote", () => {
  function unpreviewed() {
    const entry = new OrderEntry();
    entry.receiveQuote({ ...original }, entry.requestQuote());
    const held = entry.getQuote();
    assert.ok(held);
    return { entry, held };
  }
  const missing = unpreviewed();
  const failed = unpreviewed();
  const mismatch = unpreviewed();
  assert.throws(() => preview(failed.held, 0n), OrderEntryError);
  const altered = { ...mismatch.held, totalLamports: mismatch.held.totalLamports + 1n };
  const different = preview(altered, mismatch.held.expectedOut);
  assert.equal(different.totalLamports, 5_001n);
  expectOrderErrors({
    // @ts-expect-error A caller omitted the required preview.
    missing: () => missing.entry.beginSigning(height),
    // @ts-expect-error A failed preview returned nothing.
    failed: () => failed.entry.beginSigning(height),
    mismatch: () => mismatch.entry.beginSigning(height, different),
  });
});

test("a previous preview cannot authorize any replacement", () => {
  const attempts: Record<string, () => void> = {};
  for (const [edit, replacement] of Object.entries({ ...replacements, identical: original })) {
    const { entry, shown } = replaceQuote(replacement);
    attempts[edit] = () => entry.beginSigning(height, shown);
  }
  expectOrderErrors(attempts);
});

test("preview rejects invalid displayed units with OrderEntryError", () => {
  const attempts: Record<string, () => void> = {};
  for (const value of [0n, -1n, NaN, 1.5, U64_MAX + 1n]) {
    for (const field of ["expectedOut", "minOut", "totalLamports"] as const) {
      if (field === "totalLamports" && value === 0n) continue;
      attempts[`${field}=${value}`] = () => preview({ ...original, [field]: value }, original.expectedOut);
    }
    attempts[`baseline=${value}`] = () => preview(original, value as bigint);
  }
  expectOrderErrors(attempts);
});

test("one unit above u64 cannot enter a signable quote", () => {
  const overflow = U64_MAX + 1n;
  const attempts: Record<string, () => void> = {};
  for (const field of ["expectedOut", "totalLamports"] as const) {
    const entry = new OrderEntry();
    const generation = entry.requestQuote();
    attempts[field] = () => entry.receiveQuote({ ...original, [field]: overflow }, generation);
  }
  expectOrderErrors(attempts);
});
