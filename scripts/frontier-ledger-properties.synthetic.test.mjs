import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { runLedgerProperties } from "@bark/ledger/harness";
import { openSyntheticSession } from "./frontier-ledger-properties.mjs";

const cwd = new URL("../", import.meta.url);
const script = "scripts/frontier-ledger-properties.mjs";

// Compare contents even for files that were already dirty.
function trackedFiles() {
  return [[], ["--cached"]].map(flags => {
    const diff = execFileSync("git", ["diff", ...flags, "--binary", "--no-ext-diff", "--no-textconv", "--"],
      { cwd, maxBuffer: 32 * 1024 * 1024 });
    return createHash("sha256").update(diff).digest("hex");
  });
}

// Once around every run in this file: a child that changes a tracked file still fails it, without two Git diffs per child.
const before = trackedFiles();
after(() => assert.deepEqual(trackedFiles(), before, "tracked worktree or index changed"));

function run(profile, argv = [script]) {
  // An inherited NODE_TEST_CONTEXT would mask a missing profile.
  const child = spawnSync(process.execPath, argv, {
    cwd, encoding: "utf8", env: profile === undefined ? {} : { BARK_FRONTIER_PROFILE: profile },
  });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  return child;
}

const expectedStdout = JSON.stringify({
  synthetic: true,
  runs: [13, 29, 20261203, 104729, 2147483647].map(seed => ({ seed, small: 100, large: 100 })),
}) + "\n";

test("two synthetic runs report identical completed scenarios for every seed", () => {
  const first = run("test");
  const second = run("test");
  for (const child of [first, second]) {
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stderr, "");
  }
  assert.equal(second.stdout, first.stdout);
  assert.equal(first.stdout, expectedStdout);
});

test("a symlinked worktree runs every ledger property seed", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-ledger-properties-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const link = join(directory, "worktree");
  symlinkSync(fileURLToPath(cwd), link, "dir");
  for (const flags of [[], ["--preserve-symlinks-main"]]) {
    const child = run("test", [...flags, join(link, script)]);
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stderr, "");
    assert.equal(child.stdout, expectedStdout);
  }
});

test("unexpected arguments cannot silently select a different property run", () => {
  const child = run("test", [script, "--seed", "1.5"]);
  assert.equal(child.status, 1);
  assert.equal(child.stdout, "");
  assert.match(child.stderr, /synthetic ledger properties take no arguments/);
});

test("the CLI refuses missing, malformed and non-test profiles", () => {
  for (const [profile, reason] of [
    [undefined, /OwnerDecisionPending: Frontier profile unset/],
    ["", /OwnerDecisionPending: Unsupported frontier profile/],
    ["test ", /OwnerDecisionPending: Unsupported frontier profile/],
    ["mainnet", /OwnerDecisionPending: Unsupported frontier profile/],
    ["localnet", /OwnerDecisionPending: Owner decision and independent review required for Q05/],
    ["devnet", /OwnerDecisionPending: Owner decision and independent review required for Q05/],
  ]) {
    const child = run(profile);
    assert.equal(child.status, 1, String(profile));
    assert.equal(child.stdout, "");
    assert.match(child.stderr, reason);
  }
});

const fraction = (numerator, denominator) => ({ numerator, denominator });
const accruedA = fraction(27_021_597_764_222_980n, 3n);
const accruedB = fraction(3n, 7n);
const claim = { key: "synthetic-claim", assetId: "A", amount: 9_007_199_254_740_993n };
const scenario = {
  synthetic: true, size: "large", claim,
  assets: [
    { assetId: "B", accrued: accruedB, creatorShare: accruedB, serviceFee: 0n, restrictedFee: 17n },
    { assetId: "A", accrued: accruedA, creatorShare: accruedA, serviceFee: 2n, restrictedFee: 3n },
  ],
};

// Check custody against the inputs independently of the paired journal postings.
function checkCustody(observation, outstanding) {
  const balances = observation.balances.map(row => [row.assetId, row.fundClass, row.available, row.reserved]);
  assert.deepEqual(balances, [
    ["B", "user-funds", 0n, 0n],
    ["B", "restricted-programme-funds", 17n, 0n],
    ["B", "beneficiary-liabilities", 0n, 0n],
    ["B", "bark-operating-money", 0n, 0n],
    ["A", "user-funds", 0n, 0n],
    ["A", "restricted-programme-funds", 3n, 0n],
    ["A", "beneficiary-liabilities", outstanding, 0n],
    ["A", "bark-operating-money", 2n, 0n],
  ]);
  const movements = [["B", 17n], ["A", claim.amount], ["A", 2n], ["A", 3n]];
  // Reservation and delivery each move the funded claim once.
  if (outstanding === 0n) movements.push(["A", claim.amount], ["A", claim.amount]);
  assert.deepEqual(observation.groups.map(group => group.postings), movements.map(([assetId, amount]) => [
    { assetId, side: "debit", amount }, { assetId, side: "credit", amount },
  ]));
}

test("accrual, settlement and replay conserve both assets beyond safe integer precision", () => {
  const session = openSyntheticSession(scenario);
  const accrued = session.apply({ kind: "accrue" });
  checkCustody(accrued, claim.amount);
  assert.deepEqual(accrued.payments, []);
  assert.deepEqual(accrued.entitlements, [
    { assetId: "B", paid: 0n, carry: accruedB },
    { assetId: "A", paid: 0n, carry: accruedA },
  ]);
  assert.deepEqual(accrued.splits, scenario.assets.map(({ assetId, creatorShare }) => ({
    assetId, allocations: [{ source: "creator-share", amount: creatorShare }], pending: fraction(0n, 1n),
  })));

  const settled = session.apply({ kind: "claim", claim });
  checkCustody(settled, 0n);
  assert.deepEqual(settled.splits, accrued.splits);
  assert.deepEqual(settled.entitlements, [
    { assetId: "B", paid: 0n, carry: accruedB },
    { assetId: "A", paid: claim.amount, carry: fraction(1n, 3n) },
  ]);
  assert.deepEqual(settled.payments, [
    { assetId: "A", amount: claim.amount, claimKey: claim.key, effectId: '["pay-Alice","0"]' },
  ]);
  assert.deepEqual(session.apply({ kind: "claim", claim: { ...claim } }), settled);
});

test("malformed scenarios fail before accrual", () => {
  const [b, a] = scenario.assets;
  for (const invalid of [
    { synthetic: false }, { size: "unknown" }, { assets: [] }, { assets: [a] },
    { assets: [a, { ...b, assetId: "A" }] },
    { claim: { ...claim, amount: 0n } }, { claim: { ...claim, amount: 1 } },
    { claim: { ...claim, key: " " } }, { claim: { ...claim, assetId: "absent" } },
  ]) {
    assert.throws(() => openSyntheticSession({ ...scenario, ...invalid }), /invalid synthetic ledger scenario/);
  }
  for (const invalid of [
    { assetId: " " }, { accrued: { numerator: 1n } }, { accrued: fraction(1n, 0n) },
    { creatorShare: fraction(-1n, 7n) }, { serviceFee: "0" }, { restrictedFee: -1n },
  ]) {
    assert.throws(() => openSyntheticSession({ ...scenario, assets: [a, { ...b, ...invalid }] }),
      /invalid synthetic ledger asset/);
  }
});

test("premature, unknown and mismatched events leave the claim untouched", () => {
  const session = openSyntheticSession(scenario);
  assert.throws(() => session.apply({ kind: "claim", claim }), /unexpected synthetic ledger event/);
  const before = session.apply({ kind: "accrue" });
  for (const event of [null, { kind: "unknown", claim }, { kind: "claim" },
    { kind: "claim", claim: { ...claim, key: "other" } },
    { kind: "claim", claim: { ...claim, assetId: "B" } },
    { kind: "claim", claim: { ...claim, amount: claim.amount - 1n } },
  ]) {
    assert.throws(() => session.apply(event), /unexpected synthetic ledger event/);
  }
  assert.deepEqual(session.apply({ kind: "accrue" }), before);
});

test("conservation detects a one-unit credit error in a synthetic session", () => {
  assert.throws(() => runLedgerProperties({
    open(input) {
      const session = openSyntheticSession(input);
      return {
        apply(event) {
          const observation = session.apply(event);
          observation.groups[0].postings.find(row => row.side === "credit").amount += 1n;
          return observation;
        },
      };
    },
  }, 13), error => {
    assert.match(error.message, /seed: 13/);
    assert.equal(error.cause.message, "ledger property [conservation]: unbalanced journal group for one asset");
    return true;
  });
});
