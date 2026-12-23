import assert from "node:assert/strict";
import test from "node:test";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import {
  checkPlannerOptions, controls, InvalidFeeEvidence, previewConductAction, publishedConductCategories,
  replayPrerequisite, type ConductEvidence, type FixturePlanEvidence,
} from "../src/conduct.js";
import {
  cpmm, decodeRaydiumArguments, decodeRaydiumInstruction, inspectLaunchSwap, launchLab,
  planCpmmBaseInputSwap, planLaunchLabTrade, type UnqualifiedPartialPlan,
} from "../src/instruction-data.js";
import { inspectLaunchAccount } from "../src/launchlab-layout.js";
import { researchReport, serializeReport, validateReportProvenance, validateWindowProvenance } from "../src/measurement.js";
import { pauseLayoutRegistry, type PauseLayout } from "../src/pause.synthetic.js";
import { intents, trades, window } from "./fixtures/opening.synthetic.js";

// Synthetic role maps deliberately differ from message order.
const launch = {
  program: 8, event_authority: 0, quote_token_program: 12, base_token_program: 7,
  quote_token_mint: 15, base_token_mint: 1, quote_vault: 3, base_vault: 9,
  user_quote_token: 4, user_base_token: 6, pool_state: 2, platform_config: 10,
  global_config: 5, authority: 11, payer: 255,
};
const pool = {
  observation_state: 255, output_token_mint: 1, input_token_mint: 2,
  output_token_program: 4, input_token_program: 3, output_vault: 6, input_vault: 8,
  output_token_account: 9, input_token_account: 7, pool_state: 5, amm_config: 10, authority: 0, payer: 11,
};
const amounts = { amountIn: (1n << 63n) + 1n, minimumAmountOut: 1n << 63n };
const unsupported = { status: "unsupported" };

// Partial plans omit bytes. Supply the synthetic argument layout here.
function fixtureBytes({ action, args }: UnqualifiedPartialPlan) {
  const tags = { buy_exact_in: "faea0d7bd59c13ec", sell_exact_in: "9527de9bd37c981a", swap_base_input: "8fbe5adac41e33de" };
  const bytes = Buffer.alloc("shareFeeRate" in args ? 32 : 24);
  bytes.write(tags[action], "hex");
  bytes.writeBigUInt64LE(args.amountIn, 8);
  bytes.writeBigUInt64LE(args.minimumAmountOut, 16);
  if ("shareFeeRate" in args) bytes.writeBigUInt64LE(args.shareFeeRate, 24);
  return bytes;
}

test("LaunchLab round-trips adjacent u64s across the receiver boundary", () => {
  for (const action of ["buy_exact_in", "sell_exact_in"] as const) {
    for (const shareFeeRate of [0n, 1n]) {
      const args = { ...amounts, shareFeeRate };
      const plan = planLaunchLabTrade(action, launch, args);
      const fixed = plan.fixedAccounts.map(row => row.accountIndex);
      assert.deepEqual(fixed, [255, 11, 5, 10, 2, 6, 4, 9, 3, 1, 15, 7, 12, 0, 8]);
      assert.deepEqual(plan.args, args);
      assert.equal(plan.state, "unqualified-partial");
      assert.deepEqual(plan.missing, ["incomplete-account-list", "g7-binding"]);
      const bytes = fixtureBytes(plan);
      const expected = { status: "decoded", qualification: "unqualified", action, ...args };
      assert.deepEqual(decodeRaydiumArguments(launchLab, bytes), expected);
      const tail = shareFeeRate === 0n ? [16, 17, 18] : [19, 16, 17, 18];
      const indices = [...fixed, ...tail];
      assert.deepEqual(decodeRaydiumInstruction(launchLab, bytes, indices), {
        ...expected, fixedAccounts: plan.fixedAccounts,
        remainingAccounts: tail.map((accountIndex, i) => ({ position: 15 + i, accountIndex })),
      });
      const swap = inspectLaunchSwap(launchLab, bytes, indices);
      assert.equal(swap.status, "documented");
      assert.equal(swap.verification, "unverified");
      assert.equal(swap.action, action);
      assert.deepEqual(swap.amounts, amounts);
      assert.equal(swap.shareFeeRate, shareFeeRate);
      assert.deepEqual(swap.accounts.map(row => row.accountIndex), indices);
      assert.deepEqual(swap.accounts.slice(15).map(row => row.role), [
        ...(shareFeeRate === 0n ? [] : ["share_fee_receiver"]), "system_program", "platform_fee_vault", "creator_fee_vault",
      ]);
      // A partial plan alone cannot identify the fee vaults.
      assert.deepEqual(inspectLaunchSwap(launchLab, bytes, fixed), unsupported);
    }
  }
});

test("CPMM drops foreign fee fields and keeps both token programs distinct", () => {
  const input = { ...amounts, shareFeeRate: 1n };
  const plan = planCpmmBaseInputSwap(pool, input);
  const indices = plan.fixedAccounts.map(row => row.accountIndex);
  assert.deepEqual(indices, [11, 0, 10, 5, 7, 9, 8, 6, 3, 4, 2, 1, 255]);
  assert.deepEqual(plan.args, amounts);
  assert.equal(plan.state, "unqualified-partial");
  assert.deepEqual(plan.missing, ["g7-binding"]);
  const bytes = fixtureBytes(plan);
  const expected = { status: "decoded", qualification: "unqualified", action: "swap_base_input", ...amounts };
  assert.deepEqual(decodeRaydiumArguments(cpmm, bytes), expected);
  assert.deepEqual(decodeRaydiumInstruction(cpmm, bytes, indices), {
    ...expected, fixedAccounts: plan.fixedAccounts, remainingAccounts: [],
  });
});

test("fee-bearing swaps reject every short view and damaged discriminator", () => {
  const plan = planLaunchLabTrade("sell_exact_in", launch, { ...amounts, shareFeeRate: 1n });
  const indices = [...plan.fixedAccounts.map(row => row.accountIndex), 19, 16, 17, 18];
  const bytes = fixtureBytes(plan);
  for (const tag of ["9527de9bd37c981a", "5fc8472208090ba6", "18d3742869039938", "faea0d7bd59c13ec"]) {
    bytes.write(tag, "hex");
    assert.equal(inspectLaunchSwap(launchLab, bytes, indices).status, "documented");
    for (let length = 0; length < 32; length++) {
      assert.deepEqual(inspectLaunchSwap(launchLab, bytes.subarray(0, length), indices), unsupported);
    }
    for (let bit = 0; bit < 64; bit++) {
      const damaged = Buffer.from(bytes);
      damaged[bit >> 3] ^= 1 << (bit % 8);
      assert.deepEqual(inspectLaunchSwap(launchLab, damaged, indices), unsupported);
    }
  }
});

test("packed account views reject wrong owners, clipped ends and shifted headers", () => {
  for (const [kind, tag, size, field, offset] of [
    ["pool_state", "f7ede3f5d7c3de46", 429, "vesting_schedule.allocated_share_amount", 133],
    ["global_config", "95089ccaa0fcb0d9", 371, "min_quote_fund_raising", 75],
    ["platform_config", "a04e8000f853e6a0", 944, "platform_vesting_scale", 792],
  ] as const) {
    const slab = new Uint8Array(size + 2).fill(0xa5);
    const bytes = slab.subarray(1, -1);
    bytes.set(Buffer.from(tag, "hex"));
    bytes.set([1, 2, 3, 4, 5, 6, 7, 0x80], offset);
    const account = inspectLaunchAccount(launchLab, bytes);
    assert.equal(account.status, "documented");
    assert.equal(account.kind, kind);
    assert.equal(account.verification, "unverified");
    assert.equal(account.fields[field], 0x8007_0605_0403_0201n);
    assert.deepEqual(inspectLaunchAccount(launchLab + " ", bytes), unsupported);
    for (const bad of [bytes.subarray(0, offset + 7), bytes.subarray(0, -1), slab.subarray(0, size), slab.subarray(2)]) {
      assert.deepEqual(inspectLaunchAccount(launchLab, bad), unsupported);
    }
    for (let i = 0; i < 8; i++) {
      const bad = bytes.slice();
      bad[i] ^= 1;
      assert.deepEqual(inspectLaunchAccount(launchLab, bad), unsupported);
    }
  }
});

const fee = { mint: "synthetic-quote", decimals: 255n, units: 1n << 63n };
const planEvidence: FixturePlanEvidence = {
  synthetic: true, scheduledFee: fee, feeCeiling: fee, slot: 1n << 60n, publicFromSlot: 1n << 60n,
  nativeAdmission: true, observedLane: "exclusive-relay",
};

test("a matching replay never authorizes a planner control", () => {
  assert.deepEqual(controls, ["scheduled-opening", "native-fee-decay", "restricted-admission", "exclusive-relay"]);
  const pending = (error: unknown) => error instanceof OwnerDecisionPending && error.message.endsWith("Q04");
  for (const control of controls) {
    assert.equal(replayPrerequisite(control, planEvidence), "matches");
    assert.equal(checkPlannerOptions({ [control]: false }), undefined);
    assert.throws(() => checkPlannerOptions({ [control]: true }), pending);
  }
  const unknownOption = { "scheduled-opening": false, fanout: false };
  assert.throws(() => checkPlannerOptions(unknownOption), pending);
});

test("missing and blocking evidence stay scoped to one control", () => {
  const cases = [
    ["scheduled-opening", { publicFromSlot: (1n << 60n) + 1n }, { slot: null }],
    ["native-fee-decay", { scheduledFee: { ...fee, units: fee.units + 1n } }, { scheduledFee: null }],
    ["restricted-admission", { nativeAdmission: false }, { nativeAdmission: null }],
    ["exclusive-relay", { observedLane: "fanout" }, { observedLane: null }],
  ] as const;
  for (const [target, blocked, missing] of cases) {
    for (const control of controls) {
      assert.equal(replayPrerequisite(control, { ...planEvidence, ...blocked }), control === target ? "would-hold" : "matches");
      assert.equal(replayPrerequisite(control, { ...planEvidence, ...missing }), control === target ? "unknown" : "matches");
    }
  }
});

test("incomplete numeric fee evidence stops even unrelated replays", () => {
  for (const side of ["scheduledFee", "feeCeiling"] as const) {
    for (const field of ["units", "decimals"] as const) {
      const partial = { ...fee };
      Reflect.deleteProperty(partial, field);
      const broken = { ...planEvidence, [side]: partial };
      const invalid = (error: unknown) => error instanceof InvalidFeeEvidence && error.field === side + "." + field;
      for (const control of controls) {
        assert.throws(() => replayPrerequisite(control, broken), invalid, control);
      }
      assert.throws(() => researchReport(window, [], [{ ...intents[0], plan: broken }]), invalid);
    }
  }
});

test("fee comparisons require both sides and matching denominations", () => {
  for (const side of ["scheduledFee", "feeCeiling"] as const) {
    for (const value of [null, { ...fee, mint: "" }, { ...fee, mint: "other" }, { ...fee, decimals: 254n }]) {
      assert.equal(replayPrerequisite("native-fee-decay", { ...planEvidence, [side]: value }), "unknown");
    }
  }
  // Current mint checks use truthiness and equality. Whitespace passes both.
  const blank = { ...fee, mint: " " };
  assert.equal(replayPrerequisite("native-fee-decay", { ...planEvidence, scheduledFee: blank, feeCeiling: blank }), "matches");
});

test("published categories bind independent reviews and exclude planner controls", () => {
  const categories = publishedConductCategories();
  assert.equal(Object.isFrozen(categories), true);
  const names = ["phishing", "impersonation", "promotion", "harassment", "spam"] as const;
  assert.deepEqual(Object.keys(categories), names);
  const proposal = { decisionRef: "synthetic-case", category: "spam", action: "block" } as const;
  const item: ConductEvidence = { ...proposal, synthetic: true, kind: "direct-conduct-observation",
    itemRef: "item", sourceRef: "origin" };
  const review = { ...proposal, synthetic: true, itemRef: item.itemRef, reviewerRef: "reviewer" } as const;
  for (const category of names) {
    const proposed = { ...proposal, category };
    const evidence = [{ ...item, category }];
    assert.deepEqual(previewConductAction(proposed, evidence, [{ ...review, category }]), {
      ...proposed, profile: "test", synthetic: true,
      appeal: { procedure: "ListingAppealModel", decisionRef: proposal.decisionRef },
    });
    for (const other of names) {
      if (other !== category) assert.equal(previewConductAction(proposed, evidence, [{ ...review, category: other }]), null);
    }
  }
  for (const category of controls) {
    // @ts-expect-error A control is outside the published category union.
    assert.equal(previewConductAction({ ...proposal, category }, [{ ...item, category }], [{ ...review, category }]), null);
  }
});

test("opening limits reject empty ranges and withhold mismatched trade evidence", () => {
  for (const change of [{ startSlot: -1n }, { endSlot: window.startSlot }, { topK: 0n }, { decimals: 256n }]) {
    assert.throws(() => researchReport({ ...window, ...change }, [], []), /Invalid opening window/);
  }
  for (const change of [{ projectId: "other" }, { programId: "other" }, { mint: "other" }, { phase: "curve" as const }]) {
    const report = researchReport({ ...window, ...change }, [trades[0]], []);
    assert.equal(report.verdict, "incomplete");
    assert.deepEqual(report.opening, { status: "unknown", totalUnits: null, topShare: null,
      hhi: null, patternWindows: null, provenance: report.window.provenance });
  }
});

test("reordered receipts serialize identically across a u64 carry", () => {
  const opening = { ...window, topK: 1n };
  const max = (1n << 64n) - 1n;
  const first = { ...trades[0], receipt: { ...trades[0].receipt!, spendableUnits: max } };
  const last = { ...trades[3], receipt: { ...trades[3].receipt!, spendableUnits: 1n } };
  const outside = trades[4];
  const report = researchReport(opening, [first, last, outside], intents);
  const replay = researchReport(opening, [outside, last, first, last], [...intents].reverse());
  const json = serializeReport(report);
  assert.equal(serializeReport(replay), json);
  const wire = JSON.parse(json);
  assert.equal(wire.opening.totalUnits, "18446744073709551616");
  assert.deepEqual(wire.opening.topShare, { numerator: max.toString(), denominator: (max + 1n).toString() });
  assert.deepEqual(wire.opening.hhi, { numerator: ((max * max + 1n) / 2n).toString(), denominator: (1n << 127n).toString() });
  assert.equal(wire.window.startSlot, "100");
  assert.equal(wire.window.endSlot, "110");
  assert.equal(wire.verdict, "incomplete");
  assert.equal(validateReportProvenance(wire), undefined);
  assert.equal(serializeReport(wire), json);
});

const windowError = { name: "TypeError", message: "Invalid F11 window provenance" };
const evidenceError = { name: "TypeError", message: "Invalid F11 evidence provenance" };

test("a foreign window stays invalid under an otherwise valid report", () => {
  const report = researchReport(window, [], []);
  const { provenance } = report.window;
  assert.equal(validateWindowProvenance(report.window, "test"), undefined);
  for (const change of [
    { ...provenance, profile: "localnet" as const },
    { ...provenance, adapterVersions: { ...provenance.adapterVersions, extra: "1" } },
    { ...provenance, lane: "fanout" },
  ]) {
    const foreign = { ...report, window: { ...report.window, provenance: change } } as typeof report;
    assert.throws(() => validateWindowProvenance(foreign.window, "test"), windowError);
    assert.throws(() => validateReportProvenance(foreign), windowError);
    assert.throws(() => serializeReport(foreign), windowError);
  }
  const relabelled = { ...report, profile: "devnet" as const };
  assert.throws(() => validateReportProvenance(relabelled), windowError);
});

test("a valid window cannot legitimize altered report metadata", () => {
  const report = researchReport(window, [], []);
  const invalid = { name: "TypeError", message: "Invalid F11 report provenance" };
  for (const change of [
    { adapterVersions: { "synthetic-opening": "2" } }, { genesisHash: "synthetic-genesis" },
    { environment: "localnet" }, { cluster: "devnet" }, { synthetic: false },
    { lane: "fanout", baselineLane: "fanout" }, { baselineLane: "exclusive-relay" },
    { devnet: { status: "observed" } },
  ]) {
    const altered = { ...report, ...change } as typeof report;
    assert.throws(() => validateReportProvenance(altered), invalid);
    assert.throws(() => serializeReport(altered), invalid);
  }
});

test("each issue, attempt, pair and cohort needs matching provenance", () => {
  const report = researchReport(window, [trades[0]], [intents[0]]);
  assert.deepEqual(report.issues.map(row => row.kind), ["unmatched-position", "unmatched-intent"]);
  const copy = structuredClone(report);
  assert.deepEqual(copy.comparisons.map(group => group.candidate), controls);
  assert.deepEqual(copy.comparisons.map(group => group.pairs.length), [1, 1, 1, 1]);
  assert.equal(copy.baseline.attemptsPerIntent.length, 1);
  const groups = [copy.baseline, ...copy.comparisons];
  const rows = [copy.opening, ...copy.issues, ...copy.baseline.attemptsPerIntent,
    ...copy.comparisons.flatMap(group => group.pairs),
    ...groups.flatMap(group => [group, group.assigned, group.preAdmissionEligible, group.eligibleSubmitted, group.unknownEligibility])];
  // Replace only one reference. The original provenance object is shared.
  for (const row of rows) {
    const original = row.provenance;
    Object.assign(row, { provenance: { ...original, profile: "devnet" } });
    assert.throws(() => validateReportProvenance(copy), evidenceError);
    assert.throws(() => serializeReport(copy), evidenceError);
    Object.assign(row, { provenance: original });
  }
  assert.equal(serializeReport(copy), serializeReport(report));
});

test("serialization checks nested evidence before and after JSON hooks", () => {
  const report = researchReport(window, [], [intents[0]]);
  const attempt = report.baseline.attemptsPerIntent[0];
  const foreign = { ...attempt, provenance: { ...attempt.provenance, profile: "localnet" as const } };
  const withAttempt = (row: typeof attempt) => ({
    ...report, baseline: { ...report.baseline, attemptsPerIntent: [row] },
  });
  const concealed = { ...foreign, toJSON: () => attempt };
  const injected = { ...attempt, toJSON: () => foreign };
  assert.throws(() => serializeReport(withAttempt(concealed)), evidenceError);
  assert.equal(validateReportProvenance(withAttempt(injected)), undefined);
  assert.throws(() => serializeReport(withAttempt(injected)), evidenceError);
});

const layout: PauseLayout = {
  executableHash: "a".repeat(64), idlVersion: "synthetic-v1", account: "fixture-pool", owner: "fixture-program",
  length: 3, actionOffset: 2, discriminator: 255, actionMask: 128, maxAgeSlots: 0n,
};
const slot = 1n << 60n;
const observation = {
  synthetic: true, profile: "test", executableHash: layout.executableHash, idlVersion: layout.idlVersion,
  owner: layout.owner, account: layout.account, slot, bytes: Uint8Array.of(255, 0, 128),
} as const;

test("pause registration refuses ambiguous bindings and impossible byte layouts", () => {
  const invalid = /Invalid or ambiguous pause layout/;
  assert.throws(() => pauseLayoutRegistry([layout, { ...layout, owner: "other", actionMask: 1 }]), invalid);
  for (const change of [
    { executableHash: "g".repeat(64) }, { executableHash: "b".repeat(63) }, { idlVersion: " " },
    { account: "" }, { owner: " " }, { length: 1 }, { length: 1025 }, { length: 3.5 },
    { actionOffset: 0 }, { actionOffset: 3 }, { actionOffset: 1.5 }, { discriminator: -1 },
    { discriminator: 256 }, { discriminator: 0.5 }, { actionMask: 0 }, { actionMask: 3 },
    { actionMask: 256 }, { maxAgeSlots: -1n },
  ]) {
    assert.throws(() => pauseLayoutRegistry([{ ...layout, ...change }]), invalid);
  }
});

test("each pause mask allows exactly two action bytes", () => {
  for (const actionMask of [1, 2, 4, 8, 16, 32, 64, 128]) {
    const inspect = pauseLayoutRegistry([{ ...layout, actionMask }]);
    for (let action = 0; action < 256; action++) {
      const bytes = Uint8Array.of(255, 255, action);
      const state = action === 0 ? "unpaused" : action === actionMask ? "paused" : "pause-state-unknown";
      assert.deepEqual(inspect({ ...observation, bytes }, slot), {
        synthetic: true, profile: "test", label: "unqualified-synthetic", state,
      }, "mask " + actionMask + ", byte " + action);
    }
  }
});

test("registered snapshots bind executable, profile and exact observation slot", () => {
  const original = { ...layout };
  const sibling = { ...layout, executableHash: "b".repeat(64), actionOffset: 1 };
  const inspect = pauseLayoutRegistry([original, sibling]);
  original.actionOffset = 1;
  original.maxAgeSlots = 1n;
  assert.equal(inspect(observation, slot).state, "paused");
  assert.equal(inspect({ ...observation, executableHash: sibling.executableHash }, slot).state, "unpaused");
  for (const now of [slot - 1n, slot + 1n]) {
    assert.equal(inspect(observation, now).state, "pause-state-unknown");
  }
  assert.equal(inspect({ ...observation, slot: -1n }, -1n).state, "pause-state-unknown");
  for (const change of [{ profile: "localnet" }, { synthetic: false }, { slot: 1 }]) {
    assert.equal(inspect({ ...observation, ...change } as typeof observation, slot).state, "pause-state-unknown");
  }
});
