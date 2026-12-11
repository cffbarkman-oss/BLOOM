import assert from "node:assert/strict";
import { test } from "node:test";
import { analyseConcentration } from "../src/holders.js";
import { buildHolderSnapshot } from "../src/snapshot.js";
import { aggregateTokenAccounts } from "../src/full-holders.js";

const fixture = {
  synthetic: true,
  positive: [{ owner: "a", amount: 8n }],
  invalidRows: [{ owner: "a", amount: 12n }, { owner: "a", amount: -4n }],
};

test("AUD-131: a known zero supply cannot be replaced with the observed amount", () => {
  assert.throws(() => analyseConcentration(fixture.positive, 0n), /holder balances exceed total supply/);
  assert.throws(() => analyseConcentration(fixture.positive, -1n), /total supply.*nonnegative/);
  assert.throws(() => analyseConcentration(fixture.positive, null), /total supply unavailable/);
  assert.throws(() => analyseConcentration([], 0n), /total supply is zero; concentration unavailable/);
});

test("AUD-131: validate negative rows before merging or exclusions", () => {
  assert.throws(() => analyseConcentration(fixture.invalidRows, 10n), /nonnegative/);
  assert.throws(() => analyseConcentration(fixture.invalidRows, 10n, { exclude: ["a"] }), /nonnegative/);
  assert.throws(() => buildHolderSnapshot([{ address: "a", amount: -1n }]), /nonnegative/);
  assert.throws(() => aggregateTokenAccounts([{ owner: "a", mint: "m", amount: -1n }], "m"), /nonnegative/);
});

test("AUD-132: an unresolved account is not merged into an owner with the same identity string", () => {
  const snapshot = buildHolderSnapshot([
    { address: "account", owner: "owner", amount: 4n },
    { address: "owner", amount: 5n },
  ]);
  assert.equal(snapshot.balances.length, 2);
  assert.deepEqual(snapshot.balances.map(b => b.amount), [5n, 4n]);
  assert.equal(snapshot.identity, "mixed");
  assert.deepEqual(snapshot.balances.map(b => b.identity), ["token-account", "owner"]);
  const report = analyseConcentration(snapshot.balances, 10n);
  assert.equal(report.holderCount, 2);
  assert.equal(report.observedSupply, 9n);
  assert.equal(report.snapshotSupply, 9n);
  assert.equal(report.identity, "mixed");
  assert.deepEqual(report.top.map(b => b.identity), ["token-account", "owner"]);
});

test("AUD-131: snapshots distinguish unknown supply from observed zero and reject exact overages", () => {
  const accounts = [{ address: "a", amount: 9007199254740993n }];
  const unknown = buildHolderSnapshot(accounts);
  assert.equal(unknown.totalSupply, null);
  assert.equal(unknown.observedSupply, 9007199254740993n);
  assert.equal(unknown.identity, "token-account");
  assert.throws(() => buildHolderSnapshot(accounts, { totalSupply: 9007199254740992n }), /exceed total supply/);
  const known = buildHolderSnapshot(accounts, { totalSupply: 9007199254740993n });
  assert.equal(known.observedSupply, known.totalSupply);
  const empty = buildHolderSnapshot([], { totalSupply: 0n });
  assert.equal(empty.totalSupply, 0n);
  assert.equal(empty.observedSupply, 0n);
});

test("AUD-131: duplicate source account rows cannot double count an observation", () => {
  assert.throws(() => buildHolderSnapshot([
    { address: "a", amount: 1n },
    { address: "a", amount: 1n },
  ]), /duplicate token account/);
  assert.throws(() => analyseConcentration([
    { owner: "a", identity: "token-account", amount: 1n },
    { owner: "a", identity: "token-account", amount: 1n },
  ], 10n), /duplicate token account/);
});
