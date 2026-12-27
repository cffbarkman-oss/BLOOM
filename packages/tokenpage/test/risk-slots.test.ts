import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  RISK_SLOT_IDS, RISK_SLOT_REASON_TEXT, buildRiskSlots,
  type LpLockPart, type RiskSlotId, type RiskSlotInput, type RiskSlotLpInput, type RiskSlotRow, type RiskSlots,
} from "../src/risk-slots.js";

const NOW = 1_800_000_000;
const AT = 1_799_999_000;
const SCOPE9 = ". Scope: mint account at slot 9 (finalized, " + new Date(AT * 1000).toISOString().replace(".000Z", "Z") + ").";
const DAY = 86_400;

function build(slots: Partial<Record<RiskSlotId, RiskSlotInput>>, now = NOW): RiskSlots {
  return buildRiskSlots({ now, slots });
}

function row(slots: RiskSlots, id: RiskSlotId): RiskSlotRow {
  const found = slots.rows.find((item) => item.id === id);
  assert.ok(found, "row " + id + " exists");
  return found;
}

/** Calls through `unknown` so malformed shapes reach the runtime checks. */
function buildLoose(input: unknown): RiskSlots {
  return (buildRiskSlots as (raw: unknown) => RiskSlots)(input);
}

function refused(slots: unknown, pattern: RegExp): void {
  assert.throws(() => buildLoose({ now: NOW, slots }), (error: unknown) => {
    assert.ok(error instanceof TypeError);
    assert.match(error.message, pattern);
    return true;
  });
}

function absent(sentence: string): RiskSlotInput {
  return { state: "observed", present: false, sentence, source: "mint-account", observedAt: AT, slot: 9, commitment: "finalized" };
}

function lp(fields: Partial<RiskSlotLpInput>): RiskSlotLpInput {
  return { state: "lp", poolType: "lp-token", pool: "pool-A", source: "pool-read", observedAt: AT, slot: 9, commitment: "finalized", total: 1_000n, parts: [], otherPoolsNotChecked: 0, ...fields };
}

const STREAMFLOW = "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m";
const RAYDIUM = "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE";
const BURN_400: LpLockPart = { kind: "burned", amount: 400n, feeRights: null };

/** Section 2 flag ids, read from the spec itself. */
function specIds(): string[] {
  const spec = readFileSync(new URL("../../../../docs/bark/engineering/risk-states/SPEC.md", import.meta.url), "utf8");
  const start = spec.indexOf("## 2. Per-flag table");
  const end = spec.indexOf("Not risk flags", start);
  assert.ok(start > 0 && end > start, "the spec section 2 table is found");
  return [...spec.slice(start, end).matchAll(/^\| `([a-z0-9-]+)`/gmu)].map((match) => match[1] as string);
}

test("slot ids equal the spec section 2 list in order", () => {
  const ids = specIds();
  assert.equal(ids.length, 17);
  assert.deepEqual([...RISK_SLOT_IDS], ids);
});

test("an empty input still gives one row per spec id", () => {
  const slots = build({});
  assert.deepEqual(slots.rows.map((item) => item.id), [...RISK_SLOT_IDS]);
  for (const item of slots.rows) {
    assert.equal(item.state, "unavailable");
    assert.equal(item.finding, null);
    assert.equal(item.source, null);
    assert.equal(item.observedAt, null);
    assert.ok(item.label.length > 0);
  }
  assert.equal(slots.highest, null);
  assert.deepEqual(slots.coverage, {
    total: 17, observed: 0, unknown: 0, unavailable: 17, present: 0,
    summary: "none-observed", notKnownText: "17 checks not known",
  });
});

test("a missing input is unavailable, not integrated", () => {
  const slots = build({ "mint-authority": absent("mint authority revoked at slot 9") });
  for (const item of slots.rows) {
    if (item.id === "mint-authority" || item.id === "source-match") continue;
    assert.equal(item.reason, "not-integrated");
    assert.equal(item.text, "Unavailable — analysis not integrated");
  }
});

test("source-match is always unavailable, definition pending", () => {
  const missing = row(build({}), "source-match");
  assert.equal(missing.reason, "definition-pending");
  assert.equal(missing.text, "Unavailable — definition pending");
  const supplied = row(build({ "source-match": { state: "unavailable", reason: "definition-pending" } }), "source-match");
  assert.deepEqual(supplied, missing);
  refused({ "source-match": absent("bytecode matches source") }, /source-match stays unavailable/u);
  refused({ "source-match": { state: "unknown", reason: "field-missing", source: "registry", observedAt: AT } }, /source-match/u);
  refused({ "source-match": { state: "unavailable", reason: "not-integrated" } }, /source-match/u);
  refused({ "mint-authority": { state: "unavailable", reason: "definition-pending" } }, /belongs to the source-match slot/u);
});

test("every slot observed still leaves coverage partial", () => {
  const all: Partial<Record<RiskSlotId, RiskSlotInput>> = {};
  for (const id of RISK_SLOT_IDS) {
    if (id === "source-match" || id === "lp-lock") continue;
    all[id] = id === "honeypot"
      ? { state: "sell-simulation", outcome: "reverted", source: "sell-sim", observedAt: AT, slot: 9, commitment: "finalized" }
      : absent("not observed for " + id);
  }
  all["lp-lock"] = lp({ parts: [{ kind: "burned", amount: 1_000n, feeRights: null }] });
  const slots = build(all);
  // holder-concentration, developer-history and address-listing need flag-specific structural evidence.
  assert.equal(slots.coverage.observed, 13);
  assert.equal(slots.coverage.unavailable, 1);
  assert.equal(slots.coverage.summary, "partial");
  assert.equal(slots.coverage.notKnownText, "4 checks not known");
  assert.equal(row(slots, "lp-lock").text, "100% of LP tokens burned.");
});

test("one unknown slot keeps coverage from complete", () => {
  const slots = build({
    "mint-authority": absent("mint authority revoked at slot 9"),
    "freeze-authority": { state: "unknown", reason: "field-missing", source: "goplus", observedAt: AT },
  });
  assert.equal(slots.coverage.unknown, 1);
  assert.equal(slots.coverage.observed, 1);
  assert.equal(slots.coverage.unavailable, 15);
  assert.notEqual(slots.coverage.summary, "complete");
  assert.equal(slots.coverage.notKnownText, "16 checks not known");
});

test("observed rows carry the supplied fact", () => {
  const slots = build({
    "freeze-authority": { state: "observed", present: true, severity: "medium", sentence: "freeze authority present at slot 9", source: "mint-account", observedAt: AT, evidence: "E2", slot: 9, commitment: "finalized" },
    "mint-authority": absent("mint authority revoked at slot 9"),
  });
  assert.deepEqual(row(slots, "freeze-authority"), {
    id: "freeze-authority", label: "Freeze authority", state: "observed", finding: "present", severity: "medium", reason: null,
    text: "Freeze authority present. Scope: mint account at slot 9 (finalized, " + new Date(AT * 1000).toISOString().replace(".000Z", "Z") + ").", source: "mint-account", observedAt: AT, evidence: "E2",
    values: [], lp: null, changeableBy: null,
  });
  const revoked = row(slots, "mint-authority");
  assert.equal(revoked.finding, "absent");
  assert.equal(revoked.severity, null);
  assert.equal(revoked.evidence, null);
  assert.equal(slots.coverage.present, 1);
});

test("highest is the most severe finding, ties by spec order", () => {
  const present = (severity: "low" | "medium" | "high"): RiskSlotInput =>
    ({ state: "observed", present: true, severity, sentence: severity + " finding", source: "read", observedAt: AT, slot: 9, commitment: "finalized" });
  const slots = build({
    "freeze-authority": present("high"),
    "transfer-hook": present("high"),
    "mint-authority": present("low"),
  });
  assert.equal(slots.highest?.id, "freeze-authority");
  assert.equal(slots.coverage.present, 3);
  assert.equal(build({ "mint-authority": absent("mint authority revoked at slot 9") }).highest, null);
});

test("each unknown reason shows its exact spec text", () => {
  const fixed = ["field-missing", "no-provider-record", "ambiguous", "method-unpublished"] as const;
  for (const reason of fixed) {
    const item = row(build({ "holder-concentration": { state: "unknown", reason, source: "goplus", observedAt: AT } }), "holder-concentration");
    assert.equal(item.state, "unknown");
    assert.equal(item.reason, reason);
    assert.equal(item.text, RISK_SLOT_REASON_TEXT[reason]);
    assert.equal(item.source, "goplus");
    assert.equal(item.observedAt, AT);
  }
  assert.equal(RISK_SLOT_REASON_TEXT["field-missing"], "Not known: the source did not report this.");
  assert.equal(RISK_SLOT_REASON_TEXT["ambiguous"], "Not known: the source's answer does not say either way.");
});

test("sources-disagree lists each source and value", () => {
  const values = [{ source: "goplus", value: "present" }, { source: "rugcheck", value: "revoked" }];
  const item = row(build({ "mint-authority": { state: "unknown", reason: "sources-disagree", source: "providers", observedAt: AT, values } }), "mint-authority");
  assert.equal(item.text, "Not known: sources disagree.");
  assert.deepEqual(item.values, values);
  const base = { state: "unknown", reason: "sources-disagree", source: "providers", observedAt: AT };
  refused({ "mint-authority": base }, /two or more sources/u);
  refused({ "mint-authority": { ...base, values: [values[0]] } }, /two or more sources/u);
  refused({ "mint-authority": { ...base, values: [values[0], values[0]] } }, /repeat a source/u);
  refused({ "mint-authority": { ...base, values: [values[0], { source: "x" }] } }, /value must be/u);
  refused({ "mint-authority": { state: "unknown", reason: "field-missing", source: "goplus", observedAt: AT, values } }, /only for sources-disagree/u);
});

test("a sell simulation test failure is unknown with its cause", () => {
  const item = row(build({ honeypot: { state: "unknown", reason: "simulation-test-failure", source: "sell-sim", observedAt: AT, detail: "blockhash-expired" } }), "honeypot");
  assert.equal(item.text, "Not known: the sell could not be simulated (blockhash expired).");
  refused({ honeypot: { state: "unknown", reason: "simulation-test-failure", source: "sell-sim", observedAt: AT } }, /detail must be/u);
  refused({ "transfer-hook": { state: "unknown", reason: "simulation-test-failure", source: "sim", observedAt: AT, detail: "x" } }, /belongs to the honeypot slot/u);
  refused({ honeypot: { state: "unknown", reason: "ambiguous", source: "sim", observedAt: AT, detail: "x" } }, /only for simulation-test-failure/u);
});

test("each unavailable reason shows its exact spec text", () => {
  const reasons = ["not-integrated", "source-error", "mainnet-read-off", "venue-program-changed"] as const;
  for (const reason of reasons) {
    const item = row(build({ "lp-lock": { state: "unavailable", reason } }), "lp-lock");
    assert.equal(item.state, "unavailable");
    assert.equal(item.reason, reason);
    assert.equal(item.text, RISK_SLOT_REASON_TEXT[reason]);
    assert.equal(item.source, null);
  }
  assert.equal(RISK_SLOT_REASON_TEXT["venue-program-changed"], "unavailable: venue program changed");
  assert.equal(RISK_SLOT_REASON_TEXT["source-error"], "Unavailable: the source could not be reached. Try again later.");
  refused({ "lp-lock": { state: "unavailable", reason: "no-lp-token" } }, /only from an LP read/u);
  refused({ "lp-lock": { state: "unavailable", reason: "gone" } }, /not an unavailable reason/u);
});

test("malformed slot inputs are refused, never dropped", () => {
  refused({ "mint-authority": { state: "observed", present: true, sentence: "s", source: "r", observedAt: AT } }, /needs a severity/u);
  refused({ "mint-authority": { state: "observed", present: true, severity: "critical", sentence: "s", source: "r", observedAt: AT } }, /needs a severity/u);
  refused({ "mint-authority": { ...absent("revoked"), severity: "low" } }, /refused on an absent finding/u);
  refused({ "mint-authority": { ...absent("revoked"), present: "no" } }, /present must be/u);
  refused({ "mint-authority": { ...absent("revoked"), observedAt: AT + 0.5 } }, /observedAt must be/u);
  refused({ "mint-authority": { ...absent("revoked"), observedAt: -1 } }, /observedAt must be/u);
  refused({ "mint-authority": { ...absent("revoked"), observedAt: NOW + 1 } }, /later than now/u);
  refused({ "mint-authority": { ...absent("revoked"), source: " " } }, /source must be/u);
  refused({ "mint-authority": { ...absent("revoked"), evidence: "" } }, /evidence must be/u);
  refused({ "mint-authority": { ...absent("revoked"), sentence: "line\nbreak" } }, /single-line/u);
  refused({ "mint-authority": { state: "unknown", reason: "lock-expired", source: "r", observedAt: AT } }, /not an unknown reason/u);
  refused({ "mint-authority": { state: "maybe" } }, /state must be/u);
  refused({ "mint-authority": null }, /input must be an object/u);
  refused({ "mint-authority": [] }, /input must be an object/u);
});

test("Bark wording never says safe, clean, trusted or scam", () => {
  for (const word of ["Safe to trade", "clean history", "TRUSTED dev", "not a scam", "ｓａｆｅ"]) {
    refused({ "mint-authority": absent(word) }, /RS S-6 forbids/u);
  }
  refused({ honeypot: { state: "unknown", reason: "simulation-test-failure", source: "sim", observedAt: AT, detail: "looks clean" } }, /RS S-6/u);
});

test("unknown slot ids and bad top-level input are refused", () => {
  refused({ "lp-locked": absent("x") }, /not a spec id/u);
  refused(JSON.parse('{"__proto__": {"state": "unavailable", "reason": "not-integrated"}}'), /not a spec id/u);
  refused([], /slots must be an object/u);
  assert.throws(() => buildLoose(null), /input must be an object/u);
  assert.throws(() => buildLoose({ now: -5, slots: {} }), /now must be/u);
  assert.throws(() => buildLoose({ now: 8_640_000_000_001, slots: {} }), /now must be/u);
});

test("error messages never echo the rejected value", () => {
  const secretish = "VALUE-THAT-MUST-NOT-ECHO";
  for (const slots of [
    { [secretish]: absent("x") },
    { "mint-authority": { ...absent("x"), source: secretish + "\n" } },
    { "mint-authority": absent("safe " + secretish) },
  ]) {
    assert.throws(() => buildLoose({ now: NOW, slots }), (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.ok(!error.message.includes(secretish));
      return true;
    });
  }
});

test("input key order does not change the output", () => {
  const forward = build({
    "mint-authority": absent("mint authority revoked at slot 9"),
    honeypot: { state: "unavailable", reason: "source-error" },
    "lp-lock": lp({ parts: [BURN_400] }),
  });
  const backward = build({
    "lp-lock": lp({ parts: [BURN_400] }),
    honeypot: { state: "unavailable", reason: "source-error" },
    "mint-authority": absent("mint authority revoked at slot 9"),
  });
  assert.deepEqual(backward, forward);
});

test("a bonding curve has no LP token and is unavailable", () => {
  const item = row(build({ "lp-lock": lp({ poolType: "bonding-curve", total: undefined, otherPoolsNotChecked: 0 }) }), "lp-lock");
  assert.equal(item.state, "unavailable");
  assert.equal(item.reason, "no-lp-token");
  assert.equal(item.text, "No LP token exists before graduation.");
  assert.equal(item.finding, null);
  assert.equal(item.source, null);
  assert.deepEqual(item.lp, {
    pool: "pool-A", poolType: "bonding-curve", source: "pool-read", observedAt: AT,
    total: null, parts: [], notKnownAmount: null, otherPoolsNotChecked: 0,
  });
  refused({ "lp-lock": lp({ poolType: "bonding-curve", total: undefined, parts: [BURN_400] }) }, /no LP token to burn/u);
  refused({ "lp-lock": lp({ poolType: "bonding-curve" }) }, /total is refused/u);
  refused({ "lp-lock": lp({ poolType: "bonding-curve", total: undefined, unknownReason: "ambiguous" }) }, /unknownReason is refused/u);
});

test("an LP burn names its share; the rest is not known", () => {
  const slots = build({ "lp-lock": lp({ parts: [BURN_400] }) });
  const item = row(slots, "lp-lock");
  assert.equal(item.state, "observed");
  assert.equal(item.finding, null);
  assert.equal(item.severity, null);
  assert.equal(item.text, "40% of LP tokens burned; 60% not known.");
  assert.equal(item.lp?.notKnownAmount, 600n);
  assert.equal(slots.coverage.observed, 1);
  assert.equal(slots.coverage.present, 0);
  assert.equal(slots.highest, null);
});

test("a named locker shows unlock time; the rest stays not known", () => {
  const hold: LpLockPart = {
    kind: "locker", amount: 333n, locker: "Streamflow", lockerProgram: STREAMFLOW,
    unlocksAt: NOW + 30 * DAY, cancellable: false, feeRights: "creator",
  };
  const open: LpLockPart = { ...hold, amount: 1n, locker: "Raydium LP-Lock", lockerProgram: RAYDIUM, unlocksAt: null, cancellable: null, feeRights: null };
  const item = row(build({ "lp-lock": lp({ parts: [BURN_400, hold, open], otherPoolsNotChecked: 2 }) }), "lp-lock");
  assert.equal(item.text, "40% of LP tokens burned; 33.3% of LP tokens held by Streamflow, unlocks 2027-02-14T08:00:00Z;"
    + " 26.7% not known. 2 other pools not checked.");
  assert.deepEqual(item.lp?.parts[1], {
    kind: "locker", amount: 333n, share: "33.3%", locker: "Streamflow", lockerProgram: STREAMFLOW,
    unlocksAt: NOW + 30 * DAY, cancellable: false, feeRights: "creator", expired: false, permanent: false, qualified: true, evidenceId: null,
  });
  assert.equal(item.lp?.notKnownAmount, 267n);
});

test("concentrated pools use position liquidity wording", () => {
  const item = row(build({ "lp-lock": lp({ poolType: "concentrated", total: 7n, parts: [{ kind: "burned", amount: 7n, feeRights: "creator" }] }) }), "lp-lock");
  assert.equal(item.text, "100% of position liquidity burned.");
  assert.equal(item.lp?.notKnownAmount, 0n);
});

test("nothing observed on a pool is unknown with its reason", () => {
  const item = row(build({ "lp-lock": lp({ poolType: "concentrated", unknownReason: "ambiguous", otherPoolsNotChecked: 1 }) }), "lp-lock");
  assert.equal(item.state, "unknown");
  assert.equal(item.reason, "ambiguous");
  assert.equal(item.text, "Not known: the source's answer does not say either way. 1 other pool not checked.");
  assert.equal(item.source, "pool-read");
  refused({ "lp-lock": lp({}) }, /unknownReason is required/u);
  refused({ "lp-lock": lp({ unknownReason: "sources-disagree" as never }) }, /unknownReason is not a reason/u);
  refused({ "lp-lock": lp({ parts: [BURN_400], unknownReason: "ambiguous" }) }, /refused when parts were observed/u);
});

test("an expired lock returns the share to not known", () => {
  const lapsed: LpLockPart = {
    kind: "locker", amount: 500n, locker: "Streamflow", lockerProgram: STREAMFLOW,
    unlocksAt: NOW - DAY, cancellable: true, feeRights: null,
  };
  const partial = row(build({ "lp-lock": lp({ parts: [BURN_400, lapsed] }) }), "lp-lock");
  assert.equal(partial.state, "observed");
  assert.equal(partial.text, "40% of LP tokens burned; 60% not known; " + "lock expired at 2027-01-14T08:00:00Z.");
  assert.equal(partial.lp?.notKnownAmount, 600n);
  assert.equal(partial.lp?.parts[1]?.expired, true);

  const onlyLapsed = row(build({ "lp-lock": lp({ parts: [lapsed] }) }), "lp-lock");
  assert.equal(onlyLapsed.state, "unknown");
  assert.equal(onlyLapsed.reason, "lock-expired");
  assert.equal(onlyLapsed.text, "Not known: lock expired at 2027-01-14T08:00:00Z.");

  const atUnlock = row(build({ "lp-lock": lp({ parts: [{ ...lapsed, unlocksAt: NOW }] }) }), "lp-lock");
  assert.equal(atUnlock.reason, "lock-expired");
});

test("tiny shares round toward not known", () => {
  const item = row(build({ "lp-lock": lp({ total: 1_000_000n, parts: [{ kind: "burned", amount: 1n, feeRights: null }] }) }), "lp-lock");
  assert.equal(item.text, "under 0.01% of LP tokens burned; 100% not known.");
  const third = row(build({ "lp-lock": lp({ total: 3n, parts: [{ kind: "burned", amount: 1n, feeRights: null }] }) }), "lp-lock");
  assert.equal(third.text, "33.33% of LP tokens burned; 66.67% not known.");
  const fives = row(build({ "lp-lock": lp({ total: 10_000n, parts: [{ kind: "burned", amount: 405n, feeRights: null }] }) }), "lp-lock");
  assert.equal(fives.text, "4.05% of LP tokens burned; 95.95% not known.");
});

test("malformed LP reads are refused", () => {
  refused({ "lp-lock": lp({ parts: [{ kind: "burned", amount: 1_001n, feeRights: null }] }) }, /more than total/u);
  refused({ "lp-lock": lp({ parts: [{ ...BURN_400, evidenceId: "burn-1" }, { ...BURN_400, evidenceId: "burn-2" }, { kind: "burned", amount: 201n, feeRights: null, evidenceId: "burn-3" }] }) }, /more than total/u);
  refused({ "lp-lock": lp({ total: 0n }) }, /total must be a positive bigint/u);
  refused({ "lp-lock": lp({ total: 10 as never }) }, /total must be a positive bigint/u);
  refused({ "lp-lock": lp({ parts: [{ kind: "burned", amount: 0n, feeRights: null }] }) }, /amount must be/u);
  refused({ "lp-lock": lp({ parts: [{ kind: "burned", amount: 1n }] as never }) }, /feeRights must be/u);
  refused({ "lp-lock": lp({ parts: [{ ...BURN_400, unlocksAt: NOW }] as never }) }, /refused on a burned part/u);
  refused({ "lp-lock": lp({ parts: [{ kind: "staked", amount: 1n, feeRights: null }] as never }) }, /burned or locker/u);
  const hold = { kind: "locker", amount: 1n, locker: "L", lockerProgram: "P", unlocksAt: null, cancellable: null, feeRights: null };
  refused({ "lp-lock": lp({ parts: [{ ...hold, cancellable: "no" }] as never }) }, /cancellable must be/u);
  refused({ "lp-lock": lp({ parts: [{ ...hold, unlocksAt: undefined }] as never }) }, /unlocksAt must be/u);
  refused({ "lp-lock": lp({ parts: [{ ...hold, lockerProgram: "" }] as never }) }, /lockerProgram must be/u);
  refused({ "lp-lock": lp({ parts: "none" as never }) }, /parts must be an array/u);
  refused({ "lp-lock": lp({ poolType: "amm" as never }) }, /poolType must be/u);
  refused({ "lp-lock": lp({ otherPoolsNotChecked: -1 }) }, /otherPoolsNotChecked/u);
  refused({ "lp-lock": absent("LP not locked") }, /only from an LP read/u);
  refused({ "mint-authority": lp({ parts: [BURN_400] }) }, /belongs to the lp-lock slot/u);
});

test("LP text never reads unlocked over a sweep of reads", () => {
  const banned = ["unlocked", "not locked", " 0% locked", "safe", "protected"];
  let checked = 0;
  for (const total of [1n, 2n, 3n, 7n, 10n]) {
    for (let burned = 0n; burned <= total; burned += 1n) {
      for (let held = 0n; burned + held <= total; held += 1n) {
        for (const unlocksAt of [NOW - 1, NOW, NOW + 1]) {
          const parts: LpLockPart[] = [];
          if (burned > 0n) parts.push({ kind: "burned", amount: burned, feeRights: null });
          if (held > 0n) parts.push({ kind: "locker", amount: held, locker: "L", lockerProgram: "P", unlocksAt, cancellable: null, feeRights: null });
          const input = lp({ total, parts, ...(parts.length === 0 ? { unknownReason: "field-missing" as const } : {}) });
          const item = row(build({ "lp-lock": input }), "lp-lock");
          // Sweep locks have unknown cancellability, so they never count as observed protection.
          const live = burned;
          for (const word of banned) assert.ok(!item.text.toLowerCase().includes(word), item.text);
          assert.equal(item.lp?.notKnownAmount, total - live);
          assert.equal(item.state, live > 0n ? "observed" : "unknown");
          assert.equal(item.text.includes("not known") || item.text.includes("Not known"), live < total);
          checked += 1;
        }
      }
    }
  }
  assert.equal(checked, 3 * (3 + 6 + 10 + 36 + 66));
});

test("an absent setting names an authority that can change it", () => {
  const fee = absent("0 bps now");
  const present = (sentence: string): RiskSlotInput => ({ state: "observed", present: true, severity: "medium", sentence, source: "mint-account", observedAt: AT, slot: 9, commitment: "finalized" });

  const live = build({ "transfer-fee": fee, "transfer-fee-authority": present("fee authority present") });
  assert.equal(row(live, "transfer-fee").text, "Transfer fee not charged now; the fee authority can change it" + SCOPE9);
  assert.deepEqual(row(live, "transfer-fee").changeableBy, { id: "transfer-fee-authority", authority: "present" });

  const missing = build({ "transfer-hook": absent("no hook program now") });
  assert.equal(row(missing, "transfer-hook").text, "no hook program now; hook authority not known" + SCOPE9);
  assert.deepEqual(row(missing, "transfer-hook").changeableBy, { id: "transfer-hook-authority", authority: "not-known" });

  const unknownPause = build({
    "transfer-blocked": absent("not paused now"),
    "pause-authority": { state: "unknown", reason: "field-missing", source: "mint-account", observedAt: AT },
  });
  assert.equal(row(unknownPause, "transfer-blocked").text, "not paused now; pause authority not known" + SCOPE9);

  const revoked = build({ "transfer-fee": fee, "transfer-fee-authority": absent("fee authority revoked") });
  assert.equal(row(revoked, "transfer-fee").text, "Transfer fee not charged now" + SCOPE9);
  assert.equal(row(revoked, "transfer-fee").changeableBy, null);

  const charged = build({ "transfer-fee": present("transfer fee 300 bps") });
  assert.equal(row(charged, "transfer-fee").changeableBy, null);
  assert.equal(row(charged, "mint-authority").changeableBy, null);
});

const SCOPED = { slot: 9, commitment: "finalized" as const };

test("review #427 B1: locker display names come from the reviewed program mapping", () => {
  const bad: LpLockPart = { kind: "locker", amount: 500n, locker: "Streamflow. Rest unlocked and safe", lockerProgram: STREAMFLOW, unlocksAt: NOW + DAY, cancellable: false, feeRights: null };
  refused({ "lp-lock": lp({ parts: [bad] }) }, /locker name does not match/u);
  const ok: LpLockPart = { ...bad, locker: "Streamflow" };
  const item = row(build({ "lp-lock": lp({ parts: [ok] }) }), "lp-lock");
  assert.match(item.text, /held by Streamflow/u);
  assert.doesNotMatch(item.text, /unlocked|safe/iu);
});

test("review #427 B2: unqualified locks stay in the not-known remainder", () => {
  const base = { kind: "locker" as const, amount: 1_000n, locker: "Streamflow", lockerProgram: STREAMFLOW, unlocksAt: NOW + DAY, cancellable: false, feeRights: null };
  const cases: LpLockPart[] = [
    { ...base, locker: "Unknown locker", lockerProgram: "UnreviewedProgram111" },
    { ...base, unlocksAt: null },
    { ...base, cancellable: null },
  ];
  for (const part of cases) {
    const item = row(build({ "lp-lock": lp({ parts: [part] }) }), "lp-lock");
    assert.equal(item.state, "unknown");
    assert.equal(item.lp?.notKnownAmount, 1_000n);
    const concentrated = row(build({ "lp-lock": lp({ poolType: "concentrated", parts: [part] }) }), "lp-lock");
    assert.equal(concentrated.state, "unknown");
  }
  const permanent = row(build({ "lp-lock": lp({ parts: [{ ...base, unlocksAt: null, permanent: true }] }) }), "lp-lock");
  assert.equal(permanent.state, "observed");
  assert.match(permanent.text, /permanent lock/u);
  assert.equal(permanent.lp?.notKnownAmount, 0n);
});

test("review #427 B3: sell simulations keep high severity and never read as absence", () => {
  const reverted = row(build({ honeypot: { state: "sell-simulation", outcome: "reverted", source: "sell-sim", observedAt: AT, ...SCOPED } }), "honeypot");
  assert.equal(reverted.finding, "present");
  assert.equal(reverted.severity, "high");
  assert.match(reverted.text, /unattributed/u);
  refused({ honeypot: { state: "observed", present: true, severity: "low", sentence: "sell reverted", source: "sell-sim", observedAt: AT, ...SCOPED } }, /only from a sell simulation/u);
  refused({ honeypot: { state: "observed", present: false, sentence: "no restrictions", source: "GoPlus", observedAt: AT } }, /only from a sell simulation/u);
  refused({ honeypot: { state: "sell-simulation", outcome: "ran", source: "GoPlus provider", observedAt: AT } }, /Bark.s own simulation/u);
  const ran = row(build({ honeypot: { state: "sell-simulation", outcome: "ran", source: "sell-sim", observedAt: AT, ...SCOPED } }), "honeypot");
  assert.equal(ran.state, "unknown");
  assert.equal(ran.finding, null);
});

test("review #427 B4: observed wording is generated, contradictions and unscoped on-chain reads are refused", () => {
  const absentNoRisk = row(build({ "mint-authority": { state: "observed", present: false, sentence: "no risk", source: "mint-account", observedAt: AT, ...SCOPED } }), "mint-authority");
  assert.equal(absentNoRisk.text, "Mint authority revoked" + SCOPE9);
  refused({ "mint-authority": { state: "observed", present: true, severity: "high", sentence: "Mint authority revoked", source: "mint-account", observedAt: AT, ...SCOPED } }, /contradicts a present finding/u);
  refused({ "mint-authority": { state: "observed", present: false, sentence: "revoked", source: "mint-account", observedAt: AT } }, /needs its slot/u);
  refused({ "mint-authority": { state: "observed", present: false, sentence: "revoked", source: "mint-account", observedAt: AT, slot: 9 } }, /needs commitment/u);
});

test("review #427: exported slot ids and reason text are frozen", () => {
  assert.ok(Object.isFrozen(RISK_SLOT_IDS));
  assert.ok(Object.isFrozen(RISK_SLOT_REASON_TEXT));
});

// ---------------------------------------------------------------- review of 721db4080: five blocking and two residual high findings

const observedInput = (fields: Record<string, unknown> = {}): RiskSlotInput =>
  ({ state: "observed", present: true, severity: "high", source: "mint-account", observedAt: AT, slot: 9, commitment: "finalized", ...fields } as RiskSlotInput);

test("review 721db4080 B1: only Bark's own sell simulation is accepted", () => {
  for (const source of ["RugCheck", "rugcheck", "Go Plus pre_execution", "GoPlus", "helius", "sell-sim-provider"]) {
    refused({ honeypot: { state: "sell-simulation", outcome: "reverted", source, observedAt: AT, ...SCOPED } }, /Bark's own simulation/u);
  }
  const ok = row(build({ honeypot: { state: "sell-simulation", outcome: "reverted", attributed: true, source: "bark-sell-simulation", observedAt: AT, ...SCOPED } }), "honeypot");
  assert.equal(ok.severity, "high");
});

test("review 721db4080 B2: caller prose never reaches the displayed text", () => {
  const present = row(build({ "mint-authority": observedInput({ source: "mint-account. Mint authority revoked" }) }), "mint-authority");
  assert.doesNotMatch(present.text, /revoked/u);
  const safe = row(build({ "mint-authority": observedInput({ source: "Safe to trade" }) }), "mint-authority");
  assert.doesNotMatch(safe.text, /safe to trade/iu);
  const failed = row(build({ honeypot: { state: "sell-simulation", outcome: "failed", source: "sell-sim", observedAt: AT, detail: "no risk", ...SCOPED } }), "honeypot");
  assert.doesNotMatch(failed.text, /no risk/u);
  assert.match(failed.text, /no reason given/u);
});

test("review 721db4080 B3: on-chain provenance is structural and LP reads carry slot and commitment", () => {
  for (const source of ["Helius", "Solana", "sell-sim"]) {
    refused({ "mint-authority": { state: "observed", present: false, source, observedAt: AT } }, /needs its slot/u);
  }
  const provider = row(build({ "mint-authority": { state: "observed", present: false, source: "goplus", observedAt: AT, readKind: "provider" } }), "mint-authority");
  assert.equal(provider.state, "observed");
  assert.match(provider.text, /provider view/u);
  refused({ "mint-authority": { state: "observed", present: false, source: "goplus", observedAt: AT, readKind: "provider", slot: 9 } }, /refused on a provider/u);
  const locker: LpLockPart = { kind: "locker", amount: 1_000n, locker: "Streamflow", lockerProgram: STREAMFLOW, unlocksAt: NOW + DAY, cancellable: false, feeRights: null };
  refused({ "lp-lock": lp({ parts: [locker], slot: undefined }) }, /needs its slot/u);
  refused({ "lp-lock": lp({ parts: [locker], commitment: "processed" as never }) }, /commitment/u);
});

test("review 721db4080 B4: zero charges, zero rates, missing extensions and revoked authorities stay distinct", () => {
  const capped = row(build({ "transfer-fee": { ...absent("x"), feeBps: 250, feeCap: 0n } as RiskSlotInput }), "transfer-fee");
  assert.doesNotMatch(capped.text, /^0 bps/u);
  assert.match(capped.text, /fee cap is 0/u);
  const zero = row(build({ "transfer-fee": { ...absent("x"), feeBps: 0 } as RiskSlotInput }), "transfer-fee");
  assert.match(zero.text, /^0 bps now/u);
  const provider = row(build({ "transfer-fee": { state: "observed", present: false, source: "goplus", observedAt: AT, readKind: "provider" } }), "transfer-fee");
  assert.doesNotMatch(provider.text, /0 bps/u);
  const noHook = row(build({ "transfer-hook-authority": { ...absent("x"), extensionPresent: false } as RiskSlotInput }), "transfer-hook-authority");
  assert.doesNotMatch(noHook.text, /revoked/u);
  assert.match(noHook.text, /No transfer hook extension/u);
});

test("review 721db4080 B5: unsupported observations do not count as answered checks", () => {
  for (const id of ["holder-concentration", "developer-history", "address-listing"] as const) {
    const item = row(build({ [id]: observedInput() }), id);
    assert.equal(item.state, "unknown", id);
    assert.equal(build({ [id]: observedInput() }).coverage.observed, 0, id);
  }
  const concentration = observedInput({ concentration: { population: "token-accounts", n: 20, denominator: "mint-supply", exclusions: ["pool"], snapshotSlot: 9, truncated: false } });
  assert.equal(row(build({ "holder-concentration": concentration }), "holder-concentration").state, "observed");
  const noBasis = observedInput({ concentration: { population: "token-accounts", n: 20, denominator: "circulating", exclusions: [], snapshotSlot: 9, truncated: false } });
  assert.equal(row(build({ "holder-concentration": noBasis }), "holder-concentration").reason, "method-unpublished");
  const dev = observedInput({ developer: { deployer: "dep", attribution: "bark-rpc-history", priorTokens: 2 } });
  assert.equal(row(build({ "developer-history": dev }), "developer-history").state, "observed");
  const listing = observedInput({ listing: { address: "addr", list: "GoPlus malicious_address" } });
  assert.equal(row(build({ "address-listing": listing }), "address-listing").state, "observed");
});

test("review 721db4080 H1: duplicate LP evidence is refused before summing", () => {
  for (const poolType of ["lp-token", "concentrated"] as const) {
    const lock: LpLockPart = { kind: "locker", amount: 500n, locker: "Streamflow", lockerProgram: STREAMFLOW, unlocksAt: NOW + DAY, cancellable: false, feeRights: null };
    refused({ "lp-lock": lp({ poolType, parts: [lock, { ...lock }] }) }, /repeat a holding/u);
    refused({ "lp-lock": lp({ poolType, parts: [{ ...lock, evidenceId: "lock-1" }, { ...lock, amount: 100n, evidenceId: "lock-1" }] }) }, /repeat an evidence identity/u);
    const distinct = row(build({ "lp-lock": lp({ poolType, parts: [{ ...lock, evidenceId: "lock-1" }, { ...lock, evidenceId: "lock-2" }] }) }), "lp-lock");
    assert.equal(distinct.lp?.notKnownAmount, 0n);
  }
});

test("review 721db4080 H2: a cancellable holding is not described as permanent", () => {
  const base = { kind: "locker" as const, amount: 1_000n, locker: "Streamflow", lockerProgram: STREAMFLOW, unlocksAt: null, permanent: true, feeRights: null };
  const cancellable = row(build({ "lp-lock": lp({ parts: [{ ...base, cancellable: true }] }) }), "lp-lock");
  assert.doesNotMatch(cancellable.text, /permanent/u);
  assert.match(cancellable.text, /no scheduled unlock, cancellable/u);
  const irrevocable = row(build({ "lp-lock": lp({ parts: [{ ...base, cancellable: false }] }) }), "lp-lock");
  assert.match(irrevocable.text, /permanent lock/u);
});

test("contract: mixed evidence identities cannot count one LP holding twice", () => {
  const burned = { kind: "burned", amount: 500n, feeRights: null } as const;
  refused({ "lp-lock": { state: "lp", poolType: "lp-token", pool: "pool", source: "lp-read", observedAt: AT, total: 1000n,
    parts: [{ ...burned, evidenceId: "burn-1" }, burned], otherPoolsNotChecked: 0, slot: 9, commitment: "finalized" } }, /distinct evidence identities/);
});

test("contract: a failed sell simulation without a slot is unknown, not a throw", () => {
  const failed = row(build({ honeypot: { state: "sell-simulation", outcome: "failed", source: "sell-sim", observedAt: AT, detail: "timeout" } }), "honeypot");
  assert.equal(failed.state, "unknown");
  assert.equal(failed.reason, "simulation-test-failure");
});

test("contract: LP disagreement values never read unlocked or safe", () => {
  refused({ "lp-lock": { state: "unknown", reason: "sources-disagree", source: "lp-read", observedAt: AT,
    values: [{ source: "a", value: "unlocked and safe" }, { source: "b", value: "not locked" }] } }, /unlocked|S-6/);
});

test("contract: LP disagreement wording variants that read unlocked are refused", () => {
  for (const value of ["not  locked", "Locked: 0%", "0.00% of LP tokens locked"]) {
    refused({ "lp-lock": { state: "unknown", reason: "sources-disagree", source: "lp-read", observedAt: AT,
      values: [{ source: "a", value }, { source: "b", value: "40% burned" }] } }, /unlocked/);
  }
  refused({ "lp-lock": { state: "unknown", reason: "sources-disagree", source: "lp-read", observedAt: AT,
    values: [{ source: "GoPlus: unlocked", value: "40% burned" }, { source: "b", value: "20% burned" }] } }, /unlocked/);
  const ok = row(build({ "lp-lock": { state: "unknown", reason: "sources-disagree", source: "lp-read", observedAt: AT,
    values: [{ source: "a", value: "40% locked" }, { source: "b", value: "100% locked" }] } } as never), "lp-lock");
  assert.equal(ok.state, "unknown");
});

test("contract: malformed optional sell fields are refused", () => {
  refused({ honeypot: { state: "sell-simulation", outcome: "failed", source: "sell-sim", observedAt: AT, detail: "timeout", slot: -1 } }, /slot/);
  refused({ honeypot: { state: "sell-simulation", outcome: "failed", source: "sell-sim", observedAt: AT, detail: "timeout", slot: "9" } }, /slot/);
  refused({ honeypot: { state: "sell-simulation", outcome: "failed", source: "sell-sim", observedAt: AT, detail: "timeout", commitment: "processed" } }, /commitment/);
  refused({ honeypot: { state: "sell-simulation", outcome: "reverted", source: "sell-sim", observedAt: AT, slot: 9, commitment: "finalized", detail: {} } }, /detail/);
});

test("contract: sparse LP and disagreement arrays are refused", () => {
  refused({ "lp-lock": { state: "lp", poolType: "lp-token", pool: "pool", source: "lp-read", observedAt: AT, total: 1000n,
    parts: new Array(1), otherPoolsNotChecked: 0, slot: 9, commitment: "finalized" } }, /sparse/);
  refused({ "lp-lock": { state: "unknown", reason: "sources-disagree", source: "lp-read", observedAt: AT, values: new Array(2) } }, /sparse/);
});

test("contract: LP disagreement values are replaced by controlled wording", () => {
  const input = { "lp-lock": { state: "unknown", reason: "sources-disagree", source: "lp-read", observedAt: AT,
    values: [{ source: "a", value: "Locked LP: 0%" }, { source: "b", value: "LP is not currently locked" }, { source: "c", value: "LP tokens aren't locked" }] } };
  let lp;
  try { lp = row(build(input as never), "lp-lock"); }
  catch (error) { assert.ok(error instanceof TypeError); return; }

  assert.equal(lp.state, "unknown");
  assert.deepEqual(lp.values.map((item) => item.value), ["not known", "not known", "not known"]);
  assert.doesNotMatch(JSON.stringify(lp, (_k, v) => typeof v === "bigint" ? String(v) : v), /unlocked|not locked|0%/i);
});

test("contract: malformed fee and extension fields are refused on a present finding", () => {
  const base = { state: "observed", present: true, severity: "high", source: "mint-account", observedAt: AT, slot: 9, commitment: "finalized" };
  refused({ "transfer-fee": { ...base, feeBps: "invalid" } }, /feeBps/);
  refused({ "transfer-fee": { ...base, feeCap: -1n } }, /feeCap/);
  refused({ "transfer-fee": { ...base, extensionPresent: "false" } }, /extensionPresent/);
});

test("contract: LP disagreement source labels are controlled", () => {
  let lp;
  try {
    lp = row(build({ "lp-lock": { state: "unknown", reason: "sources-disagree", source: "lp-read", observedAt: AT,
      values: [{ source: "GoPlus: LP is not currently locked", value: "x" }, { source: "b", value: "y" }] } } as never), "lp-lock");
  } catch (error) { assert.ok(error instanceof TypeError); return; }
  assert.deepEqual(lp.values.map((item) => item.source), ["source 1", "source 2"]);
});

test("contract: malformed optional curve slot and commitment are refused", () => {
  const curve = { state: "lp", poolType: "bonding-curve", pool: "pool", source: "lp-read", observedAt: AT, parts: [], otherPoolsNotChecked: 0 };
  refused({ "lp-lock": { ...curve, slot: -1 } }, /slot/);
  refused({ "lp-lock": { ...curve, slot: "9" } }, /slot/);
  refused({ "lp-lock": { ...curve, commitment: "processed" } }, /commitment/);
});

test("contract: an LP source label that reads unlocked is not returned", () => {
  const lp = row(build({ "lp-lock": { state: "lp", poolType: "lp-token", pool: "pool", source: "GoPlus: LP unlocked", observedAt: AT, total: 1000n,
    parts: [], unknownReason: "field-missing", otherPoolsNotChecked: 0, slot: 9, commitment: "finalized" } }), "lp-lock");
  assert.equal(lp.source, "lp-read");
  assert.equal(lp.lp?.source, "lp-read");
});

test("contract: duplicate disagreement sources are refused before labels are controlled", () => {
  refused({ "lp-lock": { state: "unknown", reason: "sources-disagree", source: "lp-read", observedAt: AT,
    values: [{ source: "GoPlus", value: "a" }, { source: "GoPlus", value: "b" }] } }, /repeat a source/);
});

test("contract: a burned part refuses a permanent field", () => {
  refused({ "lp-lock": { state: "lp", poolType: "concentrated", pool: "pool", source: "lp-read", observedAt: AT, total: 100n,
    parts: [{ kind: "burned", amount: 100n, feeRights: null, permanent: "false" }], otherPoolsNotChecked: 0, slot: 9, commitment: "finalized" } }, /permanent/);
});

test("contract: LP source labels are controlled identifiers or the neutral lp-read", () => {
  for (const source of ["GoPlus: Locked LP: 0%", "LP tokens aren't locked", "GoPlus: LP is not currently locked"]) {
    const lp = row(build({ "lp-lock": { state: "lp", poolType: "lp-token", pool: "pool", source, observedAt: AT, total: 1000n,
      parts: [], unknownReason: "field-missing", otherPoolsNotChecked: 0, slot: 9, commitment: "finalized" } }), "lp-lock");
    assert.equal(lp.source, "lp-read", source);
    assert.equal(lp.lp?.source, "lp-read", source);
    const unknown = row(build({ "lp-lock": { state: "unknown", reason: "field-missing", source, observedAt: AT } }), "lp-lock");
    assert.equal(unknown.source, "lp-read", source);
  }
  const kept = row(build({ "lp-lock": { state: "lp", poolType: "lp-token", pool: "pool", source: "pool-read", observedAt: AT, total: 1000n,
    parts: [], unknownReason: "field-missing", otherPoolsNotChecked: 0, slot: 9, commitment: "finalized" } }), "lp-lock");
  assert.equal(kept.source, "pool-read");
});

test("timed LP lock with cancellable: true names cancellability in row text (#427 Fable fix-forward)", () => {
  const model = buildRiskSlots({
    now: NOW,
    slots: {
      "lp-lock": lp({
        parts: [{
          kind: "locker",
          locker: "Streamflow",
          lockerProgram: STREAMFLOW,
          amount: 600n,
          unlocksAt: NOW + 86_400_000,
          cancellable: true,
          feeRights: null,
        }],
      }),
    },
  });
  const row = model.rows.find((r) => r.id === "lp-lock")!;
  assert.equal(row.state, "observed");
  assert.match(row.text, /cancellable/);
});

test("absent transfer-fee with positive feeBps and nonzero or missing feeCap is refused (#427 Fable fix-forward)", () => {
  assert.throws(() => buildRiskSlots({
    now: NOW,
    slots: {
      "transfer-fee": {
        state: "observed",
        present: false,
        readKind: "bark-read",
        source: "bark-onchain",
        observedAt: AT,
        slot: 9,
        commitment: "finalized",
        feeBps: 250,
        feeCap: 5n,
      },
    },
  }), /feeBps > 0/);
});
