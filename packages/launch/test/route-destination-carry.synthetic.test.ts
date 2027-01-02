// Synthetic recipients and routing weights only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { routePayout, toClaimPolicies, validateRoutes, type FeeRoute, type RouteId } from "../src/routes.js";

const protocol: FeeRoute = {
  id: "protocol", bucket: "protocol", bps: 0, permissionless: false, destination: { kind: "wallet", address: "vault" },
};
const creator: FeeRoute = {
  id: "creator", bucket: "creator", bps: 5_000, permissionless: false, destination: { kind: "wallet", address: "artist" },
};
const holders: FeeRoute = {
  id: "holders", bucket: "holders", bps: 5_000, permissionless: true, destination: { kind: "pda", seeds: ["pool", "A"] },
};
const halves = [protocol, creator, holders];

test("PDA seeds require an own value at every index", () => {
  for (const hole of [0, 1, 2]) {
    const seeds = ["pool", "A", "B"];
    delete seeds[hole];
    const table = [protocol, creator, { ...holders, destination: { kind: "pda" as const, seeds } }];
    for (const prototype of [Array.prototype, ["pool", "A", "B"]]) {
      Object.setPrototypeOf(seeds, prototype);
      assert.deepEqual(validateRoutes(table).map(error => error.code), ["destination-malformed"]);
      assert.throws(() => toClaimPolicies(table), /destination-malformed/);
      assert.throws(() => routePayout(1n, table), /destination-malformed/);
    }
  }
});

test("a seed array cannot replace its own PDA encoding", () => {
  const seeds = Object.assign(["pool", "A"], { map: () => [] });
  const table = [protocol, creator, { ...holders, destination: { kind: "pda" as const, seeds } }];
  assert.deepEqual(validateRoutes(table), []);
  assert.equal(toClaimPolicies(table).get("holders")?.canonicalDestination, "pda:4:pool,1:A");
});

test("fees require primitive bigints even with only the protocol listed", () => {
  const table = [{ ...protocol, bps: 10_000 }];
  for (const fee of [0, -1, 0.5, NaN, "1", false, undefined, null, Object(1n), { valueOf: () => 1n }]) {
    assert.throws(() => routePayout(fee as bigint, table), { name: "TypeError", message: "fee must be a bigint" });
  }
  assert.throws(() => routePayout(-1n, table), { message: "fee cannot be negative" });
  assert.deepEqual(routePayout(1n, table), [{ id: "protocol", amount: 1n, carry: 0n }]);
});

test("removing a route cannot discard its unpaid share", () => {
  const first = routePayout(3n, halves);
  assert.deepEqual(first, [
    { id: "creator", amount: 1n, carry: 5_000n },
    { id: "holders", amount: 1n, carry: 5_000n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
  const carry = Object.fromEntries(first.map(row => [row.id, row.carry]));
  const reduced = [protocol, { ...creator, bps: 10_000 }];
  for (const fee of [0n, 1n]) {
    assert.throws(() => routePayout(fee, reduced, carry), /non-zero carry for absent route: holders/);
  }
  assert.deepEqual(routePayout(1n, halves, carry), [
    { id: "creator", amount: 1n, carry: 0n },
    { id: "holders", amount: 0n, carry: 10_000n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
  assert.deepEqual(routePayout(1n, reduced, { holders: 0n, referral: 0n, liquidity: 0n }), [
    { id: "creator", amount: 1n, carry: 0n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
});

test("a listed zero-weight route keeps its exact prior entitlement", () => {
  const table = [protocol, { ...creator, bps: 0 }, { ...holders, bps: 10_000 }];
  const prior = (1n << 64n) + 1n;
  const carry = Object.assign(Object.create(null), { creator: prior, protocol: 0n });
  assert.deepEqual(routePayout(1n, table, carry), [
    { id: "creator", amount: 1n, carry: prior - 10_000n },
    { id: "holders", amount: 0n, carry: 10_000n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
  assert.equal(carry.creator, prior);
});

test("unknown carry keys fail even when hidden or zero", () => {
  for (const key of ["holder", "toString", "__proto__", Symbol("creator")]) {
    for (const enumerable of [true, false]) {
      const carry = Object.defineProperty({ creator: 1n }, key, { value: 0n, enumerable });
      assert.throws(() => routePayout(0n, halves, carry), /unknown carry route/);
    }
  }
  const hidden = Object.defineProperty({}, "referral", { value: 1n });
  assert.throws(() => routePayout(0n, halves, hidden), /non-zero carry for absent route: referral/);
});

test("malformed carries fail before any distribution", () => {
  for (const value of [-1n, 0, "0", null, undefined]) {
    for (const id of ["creator", "liquidity"]) {
      assert.throws(() => routePayout(0n, halves, { [id]: value }), { message: "a carry must be a non-negative bigint" });
    }
    assert.throws(() => routePayout(0n, halves, { protocol: value as bigint }),
      { message: "the protocol route takes the remainder and carries nothing" });
  }
  for (const carry of [null, 0, [], new Map([["creator", 1n]]), Object.create({ creator: 1n })]) {
    assert.throws(() => routePayout(0n, halves, carry), /carry must be a route record/);
  }
});

test("payout uses each share and carry exactly once", () => {
  let creatorReads = 0;
  let protocolReads = 0;
  let carryReads = 0;
  const table = [
    { ...protocol, get bps() { return ++protocolReads === 1 ? 0 : 1; } },
    { ...creator, get bps() { return ++creatorReads === 1 ? 5_000 : 10_000; } },
    { ...holders },
  ];
  const carry = {
    get creator() {
      table[2].bps = 0;
      return ++carryReads === 1 ? 1n : 10_000n;
    },
  };
  assert.deepEqual(routePayout(3n, table, carry), [
    { id: "creator", amount: 1n, carry: 5_001n },
    { id: "holders", amount: 1n, carry: 5_000n },
    { id: "protocol", amount: 0n, carry: 0n },
  ]);
  assert.deepEqual([creatorReads, protocolReads, carryReads], [1, 1, 1]);
});

test("claim policies bind the checked wallet and indexed PDA seeds", () => {
  let addresses = 0;
  let destinations = 0;
  let indices = 0;
  let permissions = 0;
  let buckets = 0;
  const seeds = ["pool", "A"];
  Object.defineProperty(seeds, 1, { get: () => ++indices === 1 ? "A" : "B" });
  const table: FeeRoute[] = [
    protocol,
    {
      ...creator,
      get bucket(): RouteId { return ++buckets === 1 ? "creator" : "protocol"; },
      get permissionless() { return ++permissions !== 1; },
      destination: { kind: "wallet", get address() { return ++addresses === 1 ? "artist" : "other"; } },
    },
    {
      ...holders,
      get destination() {
        return { kind: "pda" as const, seeds: ++destinations === 1 ? seeds : [] };
      },
    },
  ];
  const policies = toClaimPolicies(table);
  assert.deepEqual(policies.get("creator"), { claimer: "artist", canonicalDestination: "artist", permissionless: false });
  assert.deepEqual(policies.get("holders"), {
    claimer: "pda:4:pool,1:A", canonicalDestination: "pda:4:pool,1:A", permissionless: true,
  });
  assert.deepEqual([addresses, destinations, indices, permissions, buckets], [1, 1, 1, 1, 1]);
});
