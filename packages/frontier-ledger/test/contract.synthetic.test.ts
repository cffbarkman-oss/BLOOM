import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { openSimulation } from "./fixtures.synthetic.js";
import { claim, collection, delivery, direction, earning, grant, nonTradeEarning, occurrence, policy, price } from "./fixtures.synthetic.js";

test("wave-3 public ledger kit runs on isolated test-profile sessions", () => {
  execFileSync(process.execPath, [new URL("../../../../scripts/frontier-ledger-kit.synthetic.mjs", import.meta.url).pathname]);
});

test("non-test profiles deny the F10 fixture even on direct access", () => {
  const port = new URL("../src/delivery.synthetic.js", import.meta.url);
  for (const profile of ["devnet", "localnet", "unsupported"]) {
    const result = spawnSync(process.execPath, ["--input-type=module", "-e",
      'const {fixtureDeliveryEvidence} = await import(' + JSON.stringify(port.href) + '); fixtureDeliveryEvidence.read({})'],
      { encoding: "utf8", env: { BARK_FRONTIER_PROFILE: profile } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /OwnerDecisionPending/);
  }
});

test("quarantined custody cannot discharge a previously reserved second leg", () => {
  const s = openSimulation(policy([direction("Alice", 500000n), direction("Bob", 500000n)]), () => 1n);
  s.accrue(earning(2n)); s.collect(collection(2n));
  for (const owner of ["Alice", "Bob"]) {
    const r = claim(1n, owner);
    s.reserve(r, price, grant(r));
  }
  assert.throws(() => s.settle({ ...delivery(1n), sourceDebit: 2n }));
  const held = s.snapshot();
  assert.throws(() => s.settle(delivery(1n, "Bob")));
  assert.deepEqual(s.snapshot(), held);
});

test("same-signature distinct invocations earn and fund exactly nine units", () => {
  const s = openSimulation(policy(), () => 1n);
  for (const [amount, index] of [[7n, "0"], [2n, "1"]] as const) {
    const fee = { ...earning(amount), ...occurrence("earn", index) };
    const cash = { ...collection(amount), ...occurrence("cash", index) };
    s.collect(cash); s.collect(cash); s.accrue(fee); s.accrue(fee);
  }
  assert.equal(s.balance("beneficiary-liabilities", "available"), 9n);
  assert.deepEqual(s.snapshot().lots.map(l => l.remaining), [
    { numerator: 7n, denominator: 1n }, { numerator: 2n, denominator: 1n }]);
});

test("§5a.3.10 approved expense asset B retains one shared retry budget after a failed leg", () => {
  const B = { ...policy().asset, assetId: "B" };
  const b = openSimulation({ ...policy(), asset: B,
    operatingBudget: { intent: "batch", maximum: 3n, destination: "fee-recipient" } }, () => 1n);
  b.collect({ ...collection(0n), asset: B, operating: 4n, grossDebit: 4n });
  b.reserveExpenses("batch");
  const cost = { ...delivery(2n), asset: B, claimKey: "batch", destination: "fee-recipient" };
  b.recordExpense(cost); b.recordExpense(cost); b.reserveExpenses("batch");
  assert.throws(() => b.reserveExpenses("new-attempt"));
  assert.equal(b.balance("bark-operating-money", "reserved"), 1n);
  assert.equal(b.balance("bark-operating-money", "available"), 1n);
  assert.equal(b.balance("beneficiary-liabilities", "available"), 0n);
  assert.equal(b.snapshot().receipts.length, 0);
  assert.throws(() => b.recordExpense({ ...cost, ...occurrence("over-budget") }));
  assert.ok(b.snapshot().held);
});

test("incompatible 3/5 lots retain both liabilities but cannot fund a whole-unit claim", () => {
  const base = policy();
  const s = openSimulation({ ...base, versions: [...base.versions,
    { ...base.versions[0], id: "v2", effective: 604800n }] }, () => 604800n);
  s.accrueNonTradeEarning(nonTradeEarning(3n, 5n));
  s.accrueNonTradeEarning({ ...nonTradeEarning(3n, 5n), ...occurrence("new"), occurrence: 604800n });
  s.collect(collection(2n));
  assert.equal(s.canClaim(claim(1n), price, grant(claim(1n))), false);
  assert.deepEqual(s.snapshot().lots.map(l => l.remaining), Array(2).fill({ numerator: 3n, denominator: 5n }));
});

test("failed batch rolls back only new reservations", () => {
  const s = openSimulation(policy([direction("Alice", 500000n), direction("Bob", 500000n)]), () => 1n);
  s.accrue(earning(4n)); s.collect(collection(4n));
  const leg = (q: bigint, who: string) => {
    const request = claim(q, who);
    return { request, grant: grant(request), price };
  };
  const alice = leg(2n, "Alice"), bob = leg(2n, "Bob");
  s.reserveBatch([alice]);
  const before = s.snapshot();
  assert.throws(() => s.reserveBatch([alice, bob, leg(1n, "Carol")]));
  assert.deepEqual(s.snapshot(), before);
  s.reserveBatch([bob, alice]); s.reserveBatch([alice, bob]);
  assert.equal(s.balance("beneficiary-liabilities", "reserved"), 4n);

  // research-01/ledger-key-replay: a reused key with any changed term fails the whole batch and
  // unwinds the new leg reserved before it, in either leg order.
  const keyed = openSimulation(policy([direction("Alice", 500000n), direction("Bob", 500000n)]), () => 1n);
  keyed.accrue(earning(4n)); keyed.collect(collection(4n));
  keyed.reserveBatch([alice]);
  const reserved = keyed.snapshot();
  const changed = { ...alice.request, amount: 1n };
  for (const [label, conflict] of [
    ["request", { request: changed, price, grant: grant(changed) }],
    ["request with original grant", { request: changed, price, grant: alice.grant }],
    ["grant", { ...alice, grant: { ...alice.grant, expires: alice.grant.expires - 1n } }],
    ["price", { ...alice, price: { ...price, issued: 1n } }],
  ] as const) {
    for (const batch of [[bob, conflict], [conflict, bob]]) {
      assert.throws(() => keyed.reserveBatch(batch), /claim key conflict/, label);
      assert.deepEqual(keyed.snapshot(), reserved, label);
    }
  }
  keyed.reserveBatch([bob, alice]);
  assert.deepEqual(keyed.snapshot().consumedGrants, [alice.grant.id, bob.grant.id]);
  assert.equal(keyed.balance("beneficiary-liabilities", "reserved"), 4n);
});

test("handoff rechecks bound terms, exclusive expiry and one-use exposure", () => {
  for (const at of [99n, 100n, 101n]) {
    let now = 98n;
    const s = openSimulation(policy(), () => now);
    const request = claim(1n), approved = { ...grant(request), expires: 100n };
    s.accrue(earning(1n)); s.collect(collection(1n)); s.reserve(request, price, approved);
    now = at;
    assert.throws(() => s.handoff(request, price, { ...approved, destination: "changed" }));
    if (now < 100n) s.handoff(request, price, approved);
    assert.throws(() => s.handoff(request, price, approved));
    assert.equal(s.balance("beneficiary-liabilities", "reserved"), 1n);
    assert.equal(s.snapshot().receipts.length, 0);
  }
});

test("§5a.3.5 charity replacements retain vested lots and use the later approved boundary", () => {
  const base = policy([direction("old-charity", 1000000n, "charity-held")]);
  for (const [period, ordinary, replacement, notice, boundary] of [
    [86400n, 604800n, 2592000n, 3600n, 2678400n], [43200n, 172800n, 432000n, 0n, 432000n]
  ]) {
    const open = (effective: bigint) => openSimulation({ ...base, periodSeconds: period, noticeSeconds: ordinary,
      replacementNoticeSeconds: replacement, versions: [...base.versions, { id: "successor", notice, effective,
        directions: [direction("new-charity", 1000000n, "charity-held")] }] }, () => boundary + 1n);
    assert.throws(() => open(boundary - 1n)); assert.throws(() => open(boundary + 1n));
    const s = open(boundary);
    s.accrue({ ...earning(5n), occurrence: boundary });
    s.accrue({ ...earning(4n), ...occurrence("old"), occurrence: boundary - 1n });
    assert.deepEqual(s.snapshot().lots.map(l => [l.instruction, l.remaining.numerator]),
      [["new-charity", 5n], ["old-charity", 4n]]);
  }
});

test("§5a.3.1 independent service and creator changes leave unrelated allocations intact", () => {
  for (const [creator, service] of [[7n, 13n], [8n, 13n], [7n, 14n], [0n, 13n]]) {
    const s = openSimulation(policy([direction("Alice", 400000n), direction("pool", 500000n, "holder-pool"),
      direction("charity", 100000n, "charity-held")]), () => 1n);
    s.accrue(earning(creator)); s.collect({ ...collection(creator), operating: service - 3n,
      referral: 3n, restricted: 2n, grossDebit: creator + service + 2n });
    const lots = s.snapshot().lots;
    for (const [id, rate] of [["Alice", 4n], ["pool", 5n], ["charity", 1n]] as const) {
      const q = lots.find(l => l.instruction === id)?.remaining ?? { numerator: 0n, denominator: 1n };
      assert.equal(q.numerator * 10n, creator * rate * q.denominator);
    }
    assert.equal(s.balance("beneficiary-liabilities", "available"), creator);
    assert.equal(s.balance("bark-operating-money", "available"), service - 3n);
  }
});

test("an older residue leaves the next independently payable version available", () => {
  const base = policy();
  const s = openSimulation({ ...base, versions: [...base.versions,
    { ...base.versions[0], id: "v2", effective: 604800n }] }, () => 604800n);
  s.accrueNonTradeEarning(nonTradeEarning(3n, 5n)); s.collect(collection(2n));
  s.accrue({ ...earning(1n), ...occurrence("new"), occurrence: 604800n });
  const request = claim(1n), uncloneable = { ...price, extra: () => 1n };
  const initial = s.snapshot();
  assert.throws(() => s.reserveBatch([{ request, price: uncloneable, grant: grant(request) }]));
  assert.deepEqual(s.snapshot(), initial);
  s.reserve(request, price, grant(request));
  assert.deepEqual(s.snapshot().lots.map(l => [l.version, l.locked.numerator]), [["v1", 0n], ["v2", 1n]]);
});

test("§5a.5 all 6 read/reserve and 20 read/reserve/handoff worker interleavings", () => {
  function* interleave(a: number, b: number, prefix = ""): Generator<string> {
    if (!a && !b) yield prefix;
    if (a) yield* interleave(a - 1, b, prefix + "a");
    if (b) yield* interleave(a, b - 1, prefix + "b");
  }
  for (const stages of [2, 3]) {
    const schedules = [...interleave(stages, stages)];
    assert.equal(schedules.length, stages === 2 ? 6 : 20);
    for (const schedule of schedules) {
      const s = openSimulation(policy(), () => 1n);
      s.accrue(earning(1n)); s.collect(collection(1n));
      const steps = { a: 0, b: 0 };
      for (const worker of schedule) {
        const who = worker as keyof typeof steps;
        const r = { ...claim(1n), id: worker, idempotencyKey: worker };
        const before = s.snapshot();
        const stage = steps[who]++;
        if (stage === 0) {
          assert.equal(s.canClaim(r, price, grant(r)), before.consumedGrants.length === 0);
          assert.deepEqual(s.snapshot(), before);
        } else if (stage === 1 && before.consumedGrants.length === 0) s.reserve(r, price, grant(r));
        else if (stage === 1) assert.throws(() => s.reserve(r, price, grant(r)));
        else if (before.consumedGrants.includes(grant(r).id)) s.handoff(r, price, grant(r));
        else assert.throws(() => s.handoff(r, price, grant(r)));
      }
      assert.equal(s.balance("beneficiary-liabilities", "reserved"), 1n);
      assert.equal(s.snapshot().consumedGrants.length, 1);
      assert.equal(s.snapshot().handedOff.length, stages === 3 ? 1 : 0);
      assert.equal(s.snapshot().receipts.length, 0);
    }
  }
});

test("§5a.3.2 prior thirds survive a sale over 100 completed P and P2 periods", () => {
  for (const periodSeconds of [86400n, 43200n]) {
    const s = openSimulation({ ...policy([direction("pool", 1000000n, "holder-pool")]), periodSeconds },
      () => periodSeconds * 100n);
    for (let day = 0n; day < 100n; day++) {
      const start = periodSeconds * day;
      s.accrue({ ...earning(1n), ...occurrence("day-" + day), occurrence: start });
      s.collect({ ...collection(1n), ...occurrence("fund-" + day) });
      const opening = day <= 1n ? 1n : 0n;
      const closing = day === 0n ? 1n : 0n;
      s.close({ synthetic: true, project: "P", mint: "M", earningsComplete: true, complete: true, supply: 3n,
        start, end: start + periodSeconds, excludedOwners: ["pool"], accounts: [
          { id: "a", owner: "Alice", opening, closing },
          { id: "b", owner: "Bob", opening: 3n - opening, closing: 3n - closing }],
        transfers: day === 1n ? [{ id: "sale", time: start, ordinal: 0n, from: "a", to: "b", units: 1n }] : [] });
    }
    const alice = s.snapshot().lots.filter(l => l.instruction === "Alice");
    assert.deepEqual(alice.map(l => l.remaining), [{ numerator: 1n, denominator: 3n }]);
    assert.equal(s.canClaim(claim(1n), price, grant(claim(1n))), false);
    assert.equal(s.balance("beneficiary-liabilities", "available"), 100n);
  }
});
