// Test-only file adapter. Each numbered link is an immutable transaction commit.
// Competing writers that lose publication must reopen both contracts and retry.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { link, open, readFile, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import * as fees from "../../packages/frontier-fees/dist/test/fixtures.synthetic.js";
import * as ledger from "../../packages/frontier-ledger/dist/test/fixtures.synthetic.js";
import { openHistory, restoreHistory } from "../../packages/frontier-ledger/dist/src/replay.js";

const encode = value => JSON.stringify(value, (_, v) => typeof v === "bigint" ? { integer: String(v) } : v);
const decode = value => JSON.parse(value, (_, v) => v && typeof v === "object" && "integer" in v ? BigInt(v.integer) : v);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
export const framePath = (dir, seq) => join(dir, seq + ".synthetic.frame");
const grants = ["a", "b"].map(id => fees.grant(id, "op-" + id, 60n));
const oversized = fees.grant("oversized", "unfunded", 66n);
const funds = grants[0].review.gross.map(d => ({ ...d, units: 65n }));
const policy = ledger.policy();
const now = () => 1n;

async function readFrames(dir, expectedHashes) {
  const count = (await readdir(dir)).filter(name => /^\d+\.synthetic\.frame$/.test(name)).length;
  const frames = [], hashes = [];
  for (let seq = 0; seq < count; seq++) {
    const bytes = await readFile(framePath(dir, seq));
    assert.equal(bytes.at(-1), 10, "torn frame");
    const { checksum, body } = JSON.parse(bytes);
    assert.equal(hash(body), checksum, "frame integrity");
    const frame = decode(body);
    assert.equal(frame.parent, hashes.at(-1) ?? null);
    assert.equal(frame.seq, seq);
    assert.equal(frame.synthetic, true);
    assert.equal(frame.profile, "test");
    hashes.push(checksum);
    frames.push(frame);
  }
  assert.deepEqual(hashes.slice(0, expectedHashes.length), expectedHashes, "acknowledged prefix missing or changed");
  return { frames, hashes };
}

export async function recover(dir, expectedHashes = []) {
  const { frames, hashes } = await readFrames(dir, expectedHashes);
  const ids = frames.map(frame => frame.id);
  assert.equal(new Set(ids).size, ids.length);
  const outcomes = frames.map(frame => frame.outcomes);
  const chunks = frames.map(frame => frame.delta);
  const tail = frames.at(-1);
  const store = new fees.InMemorySerializableStore([...grants, oversized], funds, fees.clock);
  if (tail) store.restore(tail.consent.snapshot, tail.consent.anchor);
  const bytes = Buffer.from(chunks.join(""));
  const history = tail ? restoreHistory(policy, bytes, tail.head, now, ledger.matrix) : openHistory(policy, now, ledger.matrix);
  return { ids, outcomes, hashes, store, history, byteLength: bytes.length };
}

async function workload(state, id, size) {
  const { history, store } = state;
  const outcomes = { ledgerAccepted: 0, committed: 0, replayed: 0, unfunded: 0, fenced: 0, used: 0 };
  const append = (kind, ...args) => {
    assert.equal(history.append({ kind, args }), "accepted");
    outcomes.ledgerAccepted++;
  };
  const claim = { ...ledger.claim(2n), id: "request-" + id, idempotencyKey: "claim-" + id };
  append("accrue", { ...ledger.earning(5n), ...ledger.occurrence("earn-" + id) });
  append("collect", { ...ledger.collection(5n), ...ledger.occurrence("fund-" + id) });
  append("reserve", claim, ledger.price, ledger.grant(claim));
  if (id % 2 === 0) append("settle", { ...ledger.delivery(2n), ...ledger.occurrence("pay-" + id), claimKey: claim.idempotencyKey });

  const previous = store.history()[0];
  const winner = previous ? grants.find(g => g.id === previous.grant) : grants[id % 2];
  const first = fees.request(winner);
  const other = fees.request(grants.find(g => g !== winner));
  other.resources = other.resources.map(row => ({ ...row, version: 1n }));
  let hasWinner = Boolean(previous);
  if (!previous) {
    await assert.rejects(store.commitReservation(fees.request(oversized)), /insufficient shared funds/);
    outcomes.unfunded++;
  }
  for (let i = outcomes.ledgerAccepted + outcomes.unfunded; i < size; i++) {
    if (i % 3 === 1 || !hasWinner) {
      const expected = hasWinner ? "replayed" : "committed";
      const { kind } = await store.commitReservation(first);
      assert.equal(kind, expected);
      outcomes[kind]++;
      hasWinner = true;
    } else if (i % 3 === 2) {
      await assert.rejects(store.commitReservation(other), /unresolved shared funds/);
      outcomes.fenced++;
    } else {
      await assert.rejects(store.commitReservation({ ...first, idempotencyKey: "reuse-" + id + "-" + i }), /grant unavailable/);
      outcomes.used++;
    }
  }
  return outcomes;
}

async function publish(dir, seq, body, hook) {
  const data = Buffer.from(JSON.stringify({ ...fees.fixture, checksum: hash(body), body }) + "\n");
  const tmp = join(dir, randomUUID() + ".synthetic.stage");
  const fd = await open(tmp, "wx");
  try {
    const split = Math.floor(data.length / 2);
    await fd.writeFile(data.subarray(0, split));
    await hook("partial");
    await fd.writeFile(data.subarray(split));
    await fd.sync();
  } finally { await fd.close(); }
  try {
    await link(tmp, framePath(dir, seq));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    await unlink(tmp);
    return false;
  }
  await hook("published");
  await unlink(tmp);
  return true;
}

export async function transact(dir, id, size, hook) {
  for (;;) {
    const state = await recover(dir);
    if (state.ids.includes(id)) return "recovered";
    await hook("read");
    const outcomes = await workload(state, id, size);
    const cp = state.history.checkpoint();
    const seq = state.ids.length;
    const body = encode({ ...fees.fixture, seq, parent: state.hashes.at(-1) ?? null, id, outcomes,
      consent: state.store.checkpoint(), head: cp.head, delta: cp.bytes.subarray(state.byteLength).toString() });
    if (!await publish(dir, seq, body, hook)) continue;
    return "committed";
  }
}

export function verify(state, expectedIds, expectedSizes) {
  assert.deepEqual([...state.ids].sort((a,b) => a-b), expectedIds);
  for (const [i, counts] of state.outcomes.entries()) {
    const id = state.ids[i];
    assert.equal(Object.values(counts).reduce((sum, n) => sum + n, 0), expectedSizes[id]);
    assert.equal(counts.ledgerAccepted, id % 2 === 0 ? 4 : 3);
    assert.equal(counts.committed, i === 0 ? 1 : 0);
    assert.equal(counts.unfunded, i === 0 ? 1 : 0);
    assert.ok(counts.fenced > 0 && counts.used > 0 && counts.replayed > 0);
  }
  const events = state.store.history();
  assert.equal(events.length, 1);
  assert.equal(new Set(events.map(e => e.grant)).size, events.length);
  const winner = grants[state.ids[0] % 2];
  assert.equal(events[0].grant, winner.id);
  assert.deepEqual(events[0].gross, winner.review.gross);
  for (const balance of funds) {
    const held = grants.flatMap(g => state.store.projection(g.review.scope.operation).holds)
      .filter(row => row.resource === balance.resource).reduce((sum, row) => sum + row.units, 0n);
    assert.equal(held, winner.review.gross.find(row => row.resource === balance.resource).units);
    assert.ok(held > 0n && held <= balance.units);
  }
  const snap = state.history.snapshot();
  assert.equal(snap.held, false);
  assert.deepEqual(snap.faults, []);
  const paidIds = expectedIds.filter(id => id % 2 === 0);
  assert.deepEqual(snap.receipts.map(r => r.claimKey).sort(), paidIds.map(id => "claim-" + id).sort());
  for (const receipt of snap.receipts) {
    assert.equal(receipt.sourceDebit, 2n);
    assert.equal(receipt.spendableCredit, 2n);
  }
  for (const lot of snap.lots) {
    assert.ok(lot.locked.numerator >= 0n && lot.locked.numerator <= lot.remaining.numerator);
    assert.ok(lot.remaining.numerator <= lot.earned.numerator);
  }
  const earned = 5n * BigInt(expectedIds.length);
  const paid = 2n * BigInt(paidIds.length);
  const reserved = 2n * BigInt(expectedIds.length - paidIds.length);
  const buckets = { available: 0n, reserved: 0n, external: 0n };
  for (const row of snap.journal) {
    assert.equal(row.fundClass, "beneficiary-liabilities");
    assert.ok(row.units > 0n);
    buckets[row.from] -= row.units;
    buckets[row.to] += row.units;
    assert.ok(buckets.available >= 0n && buckets.reserved >= 0n);
  }
  assert.equal(buckets.available, earned - paid - reserved);
  assert.equal(buckets.reserved, reserved);
  for (const [field, expected] of [["earned", earned], ["locked", reserved], ["remaining", earned - paid]]) {
    let total = 0n;
    for (const lot of snap.lots) {
      assert.equal(lot[field].denominator, 1n);
      total += lot[field].numerator;
    }
    assert.equal(total, expected);
  }
  return hash(encode([state.store.checkpoint(), snap, state.hashes]));
}

// A refused valid-time sample can advance the watermark. Publish that state
// before reporting the refusal, just as a successful reservation is published.
async function applyFee(store, command, time) {
  time.now = command.now;
  try {
    if (command.receipt) {
      store.reconcile(command.receipt);
      return { result: "reconciled" };
    }
    return { result: await store.commitReservation(command.request) };
  } catch (error) {
    return { refusal: error.message };
  }
}

export async function recoverFees(dir, args, expectedHashes = [], prefixLength = 0) {
  const { frames, hashes } = await readFrames(dir, expectedHashes);
  const time = fees.clock();
  const store = new fees.InMemorySerializableStore(args.grants, args.balances, () => time);
  assert.ok(Number.isSafeInteger(prefixLength) && prefixLength >= 0 && prefixLength <= frames.length);
  if (prefixLength) {
    const { snapshot, anchor } = frames[prefixLength - 1].consent;
    store.restore(snapshot, anchor);
  }
  for (const frame of frames.slice(prefixLength)) {
    assert.deepEqual(await applyFee(store, frame.command, time), frame.outcome);
    assert.equal(store.checkpoint().anchor, frame.consent.anchor);
  }
  return { store, hashes, time };
}

export async function feeTransaction(dir, args, command, hook = async () => {}) {
  for (;;) {
    const { store, hashes, time } = await recoverFees(dir, args);
    await hook("read");
    const prior = store.checkpoint().anchor;
    const outcome = await applyFee(store, command, time);
    const consent = store.checkpoint();
    if (consent.anchor !== prior) {
      const seq = hashes.length;
      const body = encode({ ...fees.fixture, seq, parent: hashes.at(-1) ?? null, command, outcome, consent });
      if (!await publish(dir, seq, body, hook)) continue;
    }
    if (outcome.refusal) throw Error(outcome.refusal);
    return outcome.result;
  }
}
