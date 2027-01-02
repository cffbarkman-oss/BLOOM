import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCandles } from "@bark/chart";
import {
  FAIRNESS_AUDIT_CODES,
  FAIRNESS_AUDIT_SECTIONS,
  summarizeTokenPageFairnessAudit,
  type FairnessAuditCode,
  type FairnessAuditPageView,
  type TokenPageFairnessAudit,
  type TokenPageFairnessAuditInput,
} from "../src/fairness-section-audit.js";
import {
  composeHoldersSection, HOLDER_CONCENTRATION_THRESHOLDS,
  type HoldersFacts, type HoldersSection, type HoldersSectionInput,
} from "../src/holders-section.js";
import {
  composeIdentitySection, INVALID_ADDRESS_TEXT,
  type IdentitySection, type IdentitySectionInput, type MintAccountRead,
} from "../src/identity-section.js";
import { composeTokenPage, fairnessVerdict, type LaunchState, type TokenPageInput } from "../src/page.js";
import type { GraduationProgressInput, GraduationSection } from "../src/tokenpage-graduation-progress.js";

// Synthetic fixtures only, offline. The mints are made-up texts, not real tokens.
const MINT = "1".repeat(31) + "2";
const OTHER_MINT = "1".repeat(31) + "3";
const NOW = 1_800_000_000;
const SEEN = { source: "synthetic", slot: 4_000, observedAt: NOW - 30 };
const SUPPLY = 1_000_000n;
const TARGET = 85_000_000_000n;

type MintFacts = Extract<MintAccountRead, { state: "mint" }>;

const MINT_READ: MintFacts = {
  state: "mint", address: MINT, observation: SEEN, decimals: 6, supply: SUPPLY,
  mintAuthority: { present: false }, freezeAuthority: { present: false },
};

function identity(overrides: Partial<IdentitySectionInput> = {}): IdentitySection {
  return composeIdentitySection({
    address: MINT,
    mint: MINT_READ,
    metadata: { state: "observed", mint: MINT, observation: SEEN, record: { name: "Bark Test", symbol: "BTEST" } },
    registry: { state: "observed", entries: [] },
    now: NOW,
    ...overrides,
  });
}

/** The named amounts, then holders of `each` units. */
function spread(named: readonly bigint[], each = 10_000n): { address: string; amount: bigint }[] {
  const amounts = [...named];
  let left = SUPPLY - named.reduce((sum, amount) => sum + amount, 0n);
  for (; left > 0n; left -= amounts[amounts.length - 1]!) amounts.push(left < each ? left : each);
  return amounts.map((amount, i) => ({ address: "Holder" + i.toString().padStart(4, "0"), amount }));
}

type Observed = Extract<HoldersFacts, { state: "observed" }>;

function holders(
  amounts: readonly bigint[] = [], scope: Partial<Observed> = {}, overrides: Partial<HoldersSectionInput> = {},
): HoldersSection {
  const list = spread(amounts);
  return composeHoldersSection({
    mint: MINT,
    totalSupply: SUPPLY,
    holders: { state: "observed", holders: list, coverage: "complete", identity: "owner", observedAt: NOW - 20, ...scope },
    holderCount: list.length,
    clusters: [],
    now: NOW,
    ...overrides,
  });
}

function page(section: HoldersSection | null = holders(), overrides: Partial<TokenPageInput> = {}) {
  const shares = section?.concentration;
  const count = section?.holderCount;
  return composeTokenPage({
    identity: { mint: MINT, symbol: "BTEST", name: "Bark Test", decimals: 6 },
    tradeSubject: { mint: MINT, chain: "solana" },
    candles: buildCandles([{ timestamp: 60, price: 1, baseSize: 10n, quoteSize: 10n }], "1m"),
    markers: [],
    cost: { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n },
    risks: [],
    concentration: {
      holders: count?.state === "observed" ? count.value : 0,
      top10Bps: shares?.state === "observed" ? shares.top10Bps : 0,
      hhi: 0.01,
    },
    flow: { lateBuyerNetLamports: 7_000n, earlyBuyerNetLamports: -7_000n, topClusterVolumeBps: 0 },
    launch: { targetLamports: TARGET, raisedLamports: TARGET, reservedReleasedBps: 0 },
    authenticity: { verified: true, warnings: [] },
    now: NOW,
    ...overrides,
  });
}

/** A page whose parts agree: the shown line and holder figures come from the same facts. */
function input(overrides: Partial<TokenPageFairnessAuditInput> = {}): TokenPageFairnessAuditInput {
  const section = overrides.holders === undefined ? holders() : overrides.holders;
  const view = overrides.page === undefined ? page(section) : overrides.page;
  return {
    page: view,
    shownVerdict: view === null || "shownVerdict" in overrides ? null : fairnessVerdict(view as ReturnType<typeof page>),
    identity: identity(),
    holders: section,
    ...overrides,
  };
}

function codes(report: TokenPageFairnessAudit): string[] {
  return report.findings.map((finding) => finding.field === null ? finding.code : finding.code + ":" + finding.field);
}

function auditedCodes(overrides: Partial<TokenPageFairnessAuditInput>): string[] {
  return codes(summarizeTokenPageFairnessAudit(input(overrides)));
}

function detailOf(report: TokenPageFairnessAudit, code: FairnessAuditCode): string {
  const found = report.findings.filter((finding) => finding.code === code);
  assert.equal(found.length, 1, code);
  return found[0]!.detail;
}

/** A part as it arrives from outside the type system. */
function forged<T>(value: unknown): T {
  return value as T;
}

const flowOf = (late: unknown) =>
  forged<TokenPageInput["flow"]>({ lateBuyerNetLamports: late, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 });

// Complete pages.

test("a consistent page has no findings", () => {
  assert.deepEqual(summarizeTokenPageFairnessAudit(input()), {
    status: "complete",
    sections: { identity: "complete", launch: "complete", fairness: "complete", holders: "complete" },
    address: MINT,
    addressProblem: null,
    phase: "target-reached",
    verdict: "late buyers are net up 7000 lamports",
    concentration: "below-thresholds",
    findings: [],
  });
});

test("the audit is repeatable and leaves its input alone", () => {
  const parts = input({ shownVerdict: "other", holders: holders([600_000n]) });
  const before = structuredClone(parts);
  const first = summarizeTokenPageFairnessAudit(parts);
  assert.deepEqual(summarizeTokenPageFairnessAudit(parts), first);
  assert.deepEqual(parts, before);
  assert.equal(first.status, "defective");
});

test("missing parts are gaps and never a pass", () => {
  const empty = summarizeTokenPageFairnessAudit({ page: null, shownVerdict: null, identity: null, holders: null });
  assert.deepEqual(codes(empty), ["identity-missing", "launch-missing", "flow-missing", "holders-missing"]);
  assert.deepEqual(empty.sections, {
    identity: "incomplete", launch: "incomplete", fairness: "incomplete", holders: "incomplete",
  });
  assert.deepEqual(
    [empty.status, empty.address, empty.addressProblem, empty.phase, empty.verdict, empty.concentration],
    ["incomplete", null, null, "unknown", null, "unknown"],
  );
  // Omitted keys read the same as null.
  assert.deepEqual(summarizeTokenPageFairnessAudit(forged({})), empty);
  for (const bad of [null, undefined, [], "page"]) {
    assert.throws(() => summarizeTokenPageFairnessAudit(forged(bad)), TypeError);
  }
});

// Identity.

test("each invalid address names its own problem", () => {
  for (const [address, problem] of [
    ["", "empty"], ["0OIl", "not-base58"], [MINT + " ", "not-base58"], ["1".repeat(31), "not-32-bytes"],
  ] as const) {
    const report = summarizeTokenPageFairnessAudit({
      page: null, shownVerdict: null, holders: null, identity: composeIdentitySection({ address, now: NOW }),
    });
    assert.deepEqual(codes(report), ["address-invalid", "launch-missing", "flow-missing", "holders-missing"]);
    assert.equal(report.addressProblem, problem);
    assert.equal(report.address, address);
    assert.equal(report.sections.identity, "defective");
    assert.equal(detailOf(report, "address-invalid"), INVALID_ADDRESS_TEXT[problem]);
  }
});

test("a bad address is caught without an identity section", () => {
  const base = page();
  const report = summarizeTokenPageFairnessAudit(input({
    identity: null, holders: null, page: { ...base, identity: { ...base.identity, mint: "MintHolders" } },
  }));
  assert.equal(report.address, "MintHolders");
  assert.equal(report.addressProblem, "not-base58");
  assert.deepEqual(codes(report).slice(0, 2), ["identity-missing", "address-invalid"]);
});

test("a state that contradicts the address text is a defect", () => {
  const refused = composeIdentitySection({ address: "", now: NOW });
  assert.deepEqual(auditedCodes({ identity: forged({ ...refused, address: MINT }) }), ["identity-state-mismatch"]);
  // The text problem and the stated one differ.
  assert.deepEqual(codes(summarizeTokenPageFairnessAudit({
    page: null, shownVerdict: null, holders: null, identity: forged({ ...refused, address: "0" }),
  })).slice(0, 2), ["address-invalid", "identity-state-mismatch"]);
  const claimed = { ...identity(), address: "0" };
  assert.deepEqual(codes(summarizeTokenPageFairnessAudit({
    page: null, shownVerdict: null, holders: null, identity: claimed,
  })).slice(0, 2), ["address-invalid", "identity-state-mismatch"]);
});

test("not found, not read and unavailable stay apart", () => {
  const absent = (state: "no-account" | "not-a-mint") =>
    summarizeTokenPageFairnessAudit(input({ identity: identity({ mint: { state, address: MINT, observation: SEEN } }) }));
  assert.deepEqual(codes(absent("no-account")), ["identity-not-found"]);
  assert.equal(detailOf(absent("no-account"), "identity-not-found"), "No account exists at this address.");
  assert.equal(detailOf(absent("not-a-mint"), "identity-not-found"), "The account at this address is not a token mint.");
  assert.equal(absent("no-account").status, "defective");

  const unread = summarizeTokenPageFairnessAudit(input({ identity: identity({ mint: { state: "unknown" } }) }));
  assert.deepEqual([codes(unread), unread.status], [["identity-not-read"], "incomplete"]);
  const failed = identity({ mint: { state: "unavailable", reason: "timeout" } });
  assert.deepEqual(auditedCodes({ identity: failed }), ["identity-unavailable"]);
});

test("every unknown field is its own gap", () => {
  const sparse = identity({
    mint: { ...MINT_READ, decimals: null, freezeAuthority: null },
    metadata: { state: "observed", mint: MINT, observation: SEEN, record: null },
  });
  assert.equal(sparse.state, "unidentified");
  const report = summarizeTokenPageFairnessAudit(input({ identity: sparse }));
  assert.deepEqual(report.findings, [
    ["name", "Name: Not known: no source names this token."],
    ["symbol", "Symbol: Not known: no source names this token."],
    ["decimals", "Decimals: Not known: the read did not report this."],
    ["freezeAuthority", "Freeze authority: Not known: the read did not report this."],
  ].map(([field, detail]) => ({ section: "identity", code: "identity-field-unknown", kind: "gap", field, detail })));

  const failed = identity({ metadata: { state: "unavailable", reason: "timeout" } });
  assert.deepEqual(auditedCodes({ identity: failed }), ["identity-field-unavailable:name", "identity-field-unavailable:symbol"]);
});

test("an unlisted reason is still an unknown field", () => {
  const base = identity({ mint: { ...MINT_READ, supply: null } });
  for (const reason of ["later", 7, undefined]) {
    const odd = forged<IdentitySection>({ ...base, fields: { ...base.fields, supply: { state: "unknown", reason } } });
    const report = summarizeTokenPageFairnessAudit(input({ identity: odd }));
    assert.deepEqual(codes(report), ["identity-field-unknown:supply"]);
    assert.equal(detailOf(report, "identity-field-unknown"), "Supply: Not known.");
  }
});

test("a page that shows another value is a defect", () => {
  const base = page();
  const shown = { ...base, identity: { mint: MINT, name: "Bark Test", symbol: "BARK", decimals: 9 } };
  assert.deepEqual(auditedCodes({ page: shown }), ["identity-field-mismatch:symbol", "identity-field-mismatch:decimals"]);
});

test("a differing registry is a warning, not a gap", () => {
  const disputed = identity({
    registry: { state: "observed", entries: [{ mint: MINT, source: "list", observedAt: NOW, decimals: 9 }] },
  });
  const report = summarizeTokenPageFairnessAudit(input({ identity: disputed }));
  assert.deepEqual([codes(report), report.status], [["identity-field-disputed:decimals"], "warned"]);
  assert.equal(detailOf(report, "identity-field-disputed"), "Decimals: registries that differ: 1.");
});

test("a state that its fields do not support is a defect", () => {
  assert.deepEqual(auditedCodes({ identity: forged({ ...identity(), state: "unidentified" }) }), ["identity-state-mismatch"]);
  assert.deepEqual(auditedCodes({ identity: forged({ ...identity(), state: "verified" }) }), ["identity-malformed"]);
  assert.deepEqual(auditedCodes({ identity: forged({ ...identity(), fields: null }) }), ["identity-malformed"]);
  assert.deepEqual(auditedCodes({ identity: forged({ state: "identified" }) }), ["identity-malformed"]);
});

test("an observed field needs a usable value", () => {
  const base = identity();
  // The page view is left out, so that only the field itself is judged.
  const audited = (name: string, change: object) => {
    const fields = forged<Record<string, object>>(base.fields);
    const odd = forged<IdentitySection>({ ...base, fields: { ...fields, [name]: { ...fields[name], ...change } } });
    return summarizeTokenPageFairnessAudit(input({ identity: odd, page: null }));
  };
  const rest = ["launch-missing", "flow-missing"];
  const bad: [string, unknown[]][] = [
    ["name", [undefined, "", "  ", 7]],
    ["symbol", [undefined, "", "  ", 7]],
    ["decimals", [undefined, -1, 256, 1.5, "6", 6n]],
    ["supply", [undefined, "1000000", 1_000_000, -1n, 1n << 64n]],
    ...["mintAuthority", "freezeAuthority"].map((name): [string, unknown[]] => [name, [
      undefined, null, "revoked", {}, { status: "unknown", holder: null }, { status: "present" }, { status: "present", holder: "0" },
    ]]),
  ];
  for (const [name, values] of bad) {
    for (const value of values) {
      const report = audited(name, { value });
      assert.deepEqual(codes(report), ["identity-malformed:" + name, ...rest], name + " " + String(value));
      assert.equal(report.sections.identity, "defective");
    }
    for (const disagreeing of [undefined, null, {}]) {
      assert.deepEqual(codes(audited(name, { disagreeing })), ["identity-malformed:" + name, ...rest]);
    }
  }
  const good: [string, unknown[]][] = [
    ["decimals", [0, 255]],
    ["supply", [0n, (1n << 64n) - 1n]],
    ["mintAuthority", [{ status: "revoked" }, { status: "present", holder: null }, { status: "present", holder: MINT }]],
  ];
  for (const [name, values] of good) {
    for (const value of values) assert.deepEqual(codes(audited(name, { value })), rest);
  }
});

test("parts of two tokens are never compared or mixed", () => {
  const foreign = holders([600_000n], {}, { mint: OTHER_MINT });
  const calm = page(holders());
  const report = summarizeTokenPageFairnessAudit(input({ holders: foreign, page: calm }));
  // The 60% holder belongs to the other token, and calm page figures prove nothing.
  assert.deepEqual([codes(report), report.concentration], [["holders-mint-mismatch"], "unknown"]);
  assert.equal(report.status, "defective");

  const other = { ...calm, identity: { mint: OTHER_MINT, name: "Other", symbol: "OTHER", decimals: 2 } };
  // Its 90% share belongs to the other token, so it raises no level here.
  const crowded = { ...other, concentration: { ...other.concentration, top10Bps: 9_000 } };
  const mixed = summarizeTokenPageFairnessAudit(input({ page: crowded }));
  assert.deepEqual(codes(mixed), ["page-mint-mismatch"]);
  assert.equal(mixed.concentration, "below-thresholds");
  assert.deepEqual(auditedCodes({ page: forged({ ...calm, identity: null }) }), ["page-identity-malformed"]);
});

test("calm holders of another token never calm this one", () => {
  const foreign = holders([], {}, { mint: OTHER_MINT });
  const view = page();
  const crowded = { ...view, concentration: { ...view.concentration, top10Bps: 9_000 } };
  const high = summarizeTokenPageFairnessAudit(input({ holders: foreign, page: crowded }));
  assert.deepEqual([codes(high), high.concentration], [["holders-mint-mismatch", "concentration-high"], "high"]);
  // The largest holder of the other token is not named either.
  assert.equal(detailOf(high, "concentration-high"),
    "Largest holder: not known (limit 2000). Top ten: 9000 bps (limit 5000).");

  const alone = summarizeTokenPageFairnessAudit(input({ holders: foreign, page: null }));
  assert.deepEqual([codes(alone), alone.concentration],
    [["launch-missing", "flow-missing", "holders-mint-mismatch"], "unknown"]);
});

test("a page for another token raises no level", () => {
  const view = page();
  const crowded = { ...view.concentration, top10Bps: 9_000 };
  const other = { ...view, identity: { ...view.identity, mint: OTHER_MINT }, concentration: crowded };
  const report = summarizeTokenPageFairnessAudit(input({ holders: null, page: other }));
  assert.deepEqual([codes(report), report.concentration], [["page-mint-mismatch", "holders-missing"], "unknown"]);
  // Nor does a page that names no token.
  const nameless = summarizeTokenPageFairnessAudit(input({ holders: null, page: forged({ ...other, identity: null }) }));
  assert.deepEqual([codes(nameless), nameless.concentration], [["page-identity-malformed", "holders-missing"], "unknown"]);

  // Parts of the other token are still compared with each other.
  const both = summarizeTokenPageFairnessAudit(input({ holders: holders([], {}, { mint: OTHER_MINT }), page: other }));
  assert.deepEqual([codes(both), both.concentration],
    [["page-mint-mismatch", "holders-mint-mismatch", "page-concentration-mismatch"], "unknown"]);
});

// Launch phase.

const withLaunch = (launch: unknown, phase?: unknown): FairnessAuditPageView =>
  forged({ ...page(), launch, ...(phase === undefined ? {} : { phase }) });
const raise = (raisedLamports: bigint): LaunchState => ({ targetLamports: TARGET, raisedLamports, reservedReleasedBps: 0 });

test("the shown phase must follow from the raise", () => {
  assert.deepEqual(auditedCodes({ page: withLaunch(raise(TARGET - 1n), "curve") }), []);
  const early = summarizeTokenPageFairnessAudit(input({ page: withLaunch(raise(TARGET - 1n), "graduated") }));
  assert.deepEqual([codes(early), early.phase], [["phase-mismatch"], "curve"]);
  assert.equal(detailOf(early, "phase-mismatch"), "The page shows graduated. The raise figures say curve.");
  assert.deepEqual(auditedCodes({ page: withLaunch(raise(TARGET), "curve") }), ["phase-mismatch"]);
  assert.deepEqual(auditedCodes({ page: withLaunch(raise(TARGET), "target-reached") }), []);
  // A full raise does not show a graduation, so a page that claims one contradicts its figures.
  const full = summarizeTokenPageFairnessAudit(input({ page: withLaunch(raise(TARGET), "graduated") }));
  assert.deepEqual([codes(full), full.phase, full.status], [["phase-mismatch"], "target-reached", "defective"]);
  assert.equal(detailOf(full, "phase-mismatch"), "The page shows graduated. The raise figures say target-reached.");
});

const CURVE = "SyntheticCurve111111111111111111";
const graduationOf = (raisedUnits: bigint, migrated: boolean, over: Partial<GraduationProgressInput> = {}): GraduationProgressInput => ({
  network: "devnet",
  curve: {
    network: "devnet", mint: MINT, curve: CURVE, quote: { mint: "SyntheticQuote111111111111111111", symbol: "synSOL", decimals: 9 },
    amounts: { status: "observed", source: "synthetic", observedAt: NOW - 5, value: { raisedUnits, targetUnits: TARGET, open: true, coverage: "complete" } },
  },
  evidence: !migrated ? null : {
    network: "devnet", mint: MINT, curve: CURVE, pool: "SyntheticPoo11111111111111111111", signature: "2".repeat(8) + "3".repeat(72) + "4".repeat(8),
    slot: 4_000, commitment: "finalized", succeeded: true, source: "synthetic", observedAt: NOW - 5,
  },
  ...over,
});
/** A page with a graduation section of each kind, composed by the builder that hosts use. */
const withSection = (graduation: GraduationProgressInput, overrides: Partial<TokenPageInput> = {}) => page(holders(), { graduation, ...overrides });

test("with a graduation section the shown phase follows from it, not from the raise", () => {
  const cases: [GraduationProgressInput, string, string[], string][] = [
    [graduationOf(TARGET - 1n, false), "curve", [], "complete"],
    [graduationOf(TARGET, false), "target-reached", [], "complete"],
    [graduationOf(TARGET, true), "graduated", [], "complete"],
    // Both parts agree that it is not known. That is still a gap, and never a pass.
    [graduationOf(TARGET, false, { curve: null }), "unknown", ["phase-unknown"], "incomplete"],
    [graduationOf(TARGET, true, { network: "localnet" }), "unknown", ["phase-unknown"], "incomplete"],
  ];
  const phases = ["curve", "target-reached", "graduated", "unknown"] as const;
  for (const [graduation, phase, expected, status] of cases) {
    // The raise of this page contradicts each section in turn and must not matter.
    for (const raisedLamports of [0n, TARGET]) {
      const view = withSection(graduation, { launch: raise(raisedLamports) });
      assert.equal(view.phase, phase);
      const report = summarizeTokenPageFairnessAudit(input({ page: view }));
      assert.deepEqual([codes(report), report.phase, report.sections.launch], [expected, phase, status], phase);
      for (const shown of phases.filter((other) => other !== phase)) {
        const edited = summarizeTokenPageFairnessAudit(input({ page: { ...view, phase: shown } }));
        assert.deepEqual([codes(edited), edited.phase, edited.status], [["phase-mismatch"], phase, "defective"], shown + " over " + phase);
        assert.equal(detailOf(edited, "phase-mismatch"), "The page shows " + shown + ". The graduation section says " + phase + ".");
      }
    }
  }
  assert.equal(detailOf(summarizeTokenPageFairnessAudit(input({ page: withSection(graduationOf(0n, false, { curve: null })) })), "phase-unknown"),
    "The page shows no known phase. The graduation section says unknown.");
});

test("a section that does not hold together supports no phase", () => {
  const view = withSection(graduationOf(TARGET, true));
  for (const section of [{ ...view.graduation, migration: null }, { ...view.graduation, state: "migrated" }, {}, "graduated", ["graduated"]]) {
    const report = summarizeTokenPageFairnessAudit(input({ page: forged({ ...view, graduation: section }) }));
    assert.deepEqual([codes(report), report.phase, report.status], [["phase-mismatch"], "unknown", "defective"], JSON.stringify(section));
  }
  // A page without the part is judged by its raise.
  for (const absent of [null, undefined]) {
    const report = summarizeTokenPageFairnessAudit(input({ page: forged({ ...view, graduation: absent }) }));
    assert.deepEqual([codes(report), report.phase], [["phase-mismatch"], "target-reached"]);
  }
});

test("a section stands without raise figures, and bad figures are still a finding", () => {
  const view = withSection(graduationOf(TARGET, true));
  const unread = summarizeTokenPageFairnessAudit(input({ page: { ...view, launch: null } }));
  assert.deepEqual([codes(unread), unread.phase, unread.status], [["launch-missing"], "graduated", "incomplete"]);
  for (const launch of [{ ...raise(1n), targetLamports: 0n }, { ...raise(1n), reservedReleasedBps: 10_001 }]) {
    const report = summarizeTokenPageFairnessAudit(input({ page: { ...view, launch } }));
    assert.deepEqual([codes(report), report.phase, report.status], [["launch-malformed"], "graduated", "defective"]);
  }
});

test("the phase of another token is never reported for this one", () => {
  const view = withSection(graduationOf(TARGET, true));
  const other = { ...view, identity: { ...view.identity, mint: OTHER_MINT } };
  const report = summarizeTokenPageFairnessAudit(input({ page: other }));
  assert.deepEqual([codes(report), report.phase, report.status], [["page-mint-mismatch"], "unknown", "defective"]);
  const nameless = summarizeTokenPageFairnessAudit(input({ page: forged({ ...view, identity: null }) }));
  assert.deepEqual([codes(nameless), nameless.phase], [["page-identity-malformed"], "unknown"]);
  // Without an identity section the page itself names the token.
  const alone = summarizeTokenPageFairnessAudit(input({ page: view, identity: null }));
  assert.deepEqual([codes(alone), alone.phase], [["identity-missing"], "graduated"]);
});

test("the shown phase and its section are each read once", () => {
  const view = withSection(graduationOf(TARGET, true));
  const reads = { phase: 0, graduation: 0, launch: 0 };
  const later: GraduationSection = { ...view.graduation!, state: "refused", migration: null };
  const shifting = {
    ...view,
    get phase() { reads.phase += 1; return reads.phase === 1 ? view.phase : "curve" as const; },
    get graduation() { reads.graduation += 1; return reads.graduation === 1 ? view.graduation! : later; },
    get launch() { reads.launch += 1; return reads.launch === 1 ? view.launch : null; },
  };
  const report = summarizeTokenPageFairnessAudit({ page: shifting, shownVerdict: fairnessVerdict(view), identity: identity(), holders: holders() });
  assert.deepEqual([codes(report), report.phase, reads], [[], "graduated", { phase: 1, graduation: 1, launch: 1 }]);
});

test("an unknown phase is a gap beside the figures", () => {
  for (const phase of ["unknown", "migrating", null, 1]) {
    const report = summarizeTokenPageFairnessAudit(input({ page: withLaunch(raise(1n), phase) }));
    assert.deepEqual([codes(report), report.phase, report.status], [["phase-unknown"], "curve", "incomplete"]);
    assert.equal(detailOf(report, "phase-unknown"), "The page shows no known phase. The raise figures say curve.");
  }
  const blind = summarizeTokenPageFairnessAudit(input({ page: withLaunch(null, "unknown") }));
  assert.deepEqual([codes(blind), blind.phase, blind.sections.launch],
    [["launch-missing", "phase-unknown"], "unknown", "incomplete"]);
  assert.equal(detailOf(blind, "phase-unknown"), "The page shows no known phase. The raise figures say nothing either.");
});

test("unusable raise figures never confirm a phase", () => {
  for (const launch of [
    { ...raise(1n), targetLamports: 0n }, { ...raise(-1n) }, { ...raise(1n), raisedLamports: 1 }, {}, "raised",
  ]) {
    const report = summarizeTokenPageFairnessAudit(input({ page: withLaunch(launch) }));
    assert.deepEqual([codes(report), report.phase, report.status], [["launch-malformed"], "unknown", "defective"]);
  }
  const reserve = withLaunch({ ...raise(TARGET), reservedReleasedBps: 10_001 });
  assert.deepEqual(auditedCodes({ page: reserve }), ["launch-malformed"]);
});

// Fairness line.

test("late buyers under water are a warning with exact lamports", () => {
  const loss = 9_007_199_254_740_993n;
  const report = summarizeTokenPageFairnessAudit(input({ page: page(holders(), { flow: flowOf(-loss) }) }));
  assert.deepEqual([codes(report), report.status], [["late-buyers-down"], "warned"]);
  assert.equal(report.verdict, "late buyers are net down 9007199254740993 lamports");
  assert.equal(detailOf(report, "late-buyers-down"), "Late buyers are net down 9007199254740993 lamports.");
});

test("an empty flow reads differently after graduation", () => {
  const quiet = withSection(graduationOf(TARGET, true), { flow: flowOf(0n) });
  assert.deepEqual(auditedCodes({ page: quiet }), ["late-flow-absent-after-graduation"]);
  // A full raise is not over yet: no graduation is verified.
  assert.deepEqual(auditedCodes({ page: page(holders(), { flow: flowOf(0n) }) }), ["late-flow-unrecorded"]);
  const launch = { targetLamports: TARGET, raisedLamports: 0n, reservedReleasedBps: 0 };
  const early = page(holders(), { flow: flowOf(0n), launch });
  assert.deepEqual(auditedCodes({ page: early }), ["late-flow-unrecorded"]);
  // Without raise figures and a graduation section nothing says that the curve is over.
  assert.deepEqual(auditedCodes({ page: forged({ ...quiet, launch: null, graduation: undefined }) }), ["launch-missing", "late-flow-unrecorded"]);
});

test("the shown line must be the one the flow gives", () => {
  assert.deepEqual(auditedCodes({ shownVerdict: null }), ["verdict-missing"]);
  const stale = summarizeTokenPageFairnessAudit(input({ shownVerdict: "late buyers are net up 7001 lamports" }));
  assert.deepEqual([codes(stale), stale.sections.fairness], [["verdict-mismatch"], "defective"]);
  assert.equal(stale.verdict, "late buyers are net up 7000 lamports");
  assert.deepEqual(auditedCodes({ shownVerdict: "" }), ["verdict-mismatch"]);
});

test("a flow that is not a bigint gives no verdict", () => {
  for (const late of [-5_000, Number.NaN, "7000", undefined]) {
    const view = page(holders(), { flow: flowOf(late) });
    const report = summarizeTokenPageFairnessAudit(input({ page: view, shownVerdict: "late buyers are net up" }));
    assert.deepEqual([codes(report), report.verdict], [["flow-malformed", "verdict-unsupported"], null]);
  }
  const bare = forged<FairnessAuditPageView>({ ...page(), flow: undefined });
  assert.deepEqual(auditedCodes({ page: bare, shownVerdict: null }), ["flow-missing"]);
});

// Holder concentration.

test("levels follow the published limits to the last unit", () => {
  const { high, elevated } = HOLDER_CONCENTRATION_THRESHOLDS;
  const unit = SUPPLY / 10_000n;
  const ten = (bps: number) => Array.from({ length: 10 }, () => (BigInt(bps) * unit) / 10n);
  const cases: [bigint[], string[], string][] = [
    [[BigInt(high.top1Bps) * unit], ["concentration-high"], "high"],
    [[BigInt(high.top1Bps) * unit - 1n], ["concentration-elevated"], "elevated"],
    [ten(high.top10Bps), ["concentration-high"], "high"],
    [[ten(high.top10Bps)[0]! - 1n, ...ten(high.top10Bps).slice(1)], ["concentration-elevated"], "elevated"],
    [[BigInt(elevated.top1Bps) * unit], ["concentration-elevated"], "elevated"],
    [[BigInt(elevated.top1Bps) * unit - 1n], [], "below-thresholds"],
    [ten(elevated.top10Bps), ["concentration-elevated"], "elevated"],
    [[ten(elevated.top10Bps)[0]! - 1n, ...ten(elevated.top10Bps).slice(1)], [], "below-thresholds"],
  ];
  for (const [amounts, expected, level] of cases) {
    const report = summarizeTokenPageFairnessAudit(input({ holders: holders(amounts) }));
    assert.deepEqual([codes(report), report.concentration], [expected, level]);
  }
});

test("a high level is a warning that states both limits", () => {
  const report = summarizeTokenPageFairnessAudit(input({ holders: holders([410_000n]) }));
  assert.deepEqual(report.findings, [{
    section: "holders",
    code: "concentration-high",
    kind: "warning",
    field: null,
    detail: "Largest holder: 4100 bps (limit 2000). Top ten: 5000 bps (limit 5000).",
  }]);
  assert.deepEqual([report.status, report.sections.holders, report.sections.identity], ["warned", "warned", "complete"]);
});

test("a softened level is a defect and the warning stays", () => {
  const section = holders([600_000n]);
  assert.equal(section.concentration.state, "observed");
  const soft = forged<HoldersSection>({ ...section, concentration: { ...section.concentration, level: "below-thresholds" } });
  const report = summarizeTokenPageFairnessAudit(input({ holders: soft }));
  assert.deepEqual([codes(report), report.concentration], [["concentration-level-mismatch", "concentration-high"], "high"]);
  assert.equal(detailOf(report, "concentration-level-mismatch"), "The shown level is not the proven one, high.");
});

test("partial and per-account balances never prove calm", () => {
  const some = [{ address: "HolderA", amount: 10_000n }];
  const partial = summarizeTokenPageFairnessAudit(input({ holders: holders([], { holders: some, coverage: "partial" }) }));
  assert.deepEqual([codes(partial), partial.concentration, partial.status], [["holders-partial"], "unknown", "incomplete"]);
  // A complete scan that misses supply is a lower bound too.
  const short = summarizeTokenPageFairnessAudit(input({ holders: holders([], { holders: some }) }));
  assert.deepEqual([codes(short), short.concentration], [["holders-partial"], "unknown"]);
  const accounts = summarizeTokenPageFairnessAudit(input({ holders: holders([], { identity: "token-account" }) }));
  assert.deepEqual([codes(accounts), accounts.concentration], [["holders-by-account"], "unknown"]);
  const crowd = [{ address: "HolderA", amount: 500_000n }];
  assert.deepEqual(auditedCodes({ holders: holders([], { holders: crowd, coverage: "partial" }) }),
    ["holders-partial", "concentration-high"]);
});

test("a partial scan shown as exact is a defect", () => {
  const some = [{ address: "HolderA", amount: 10_000n }];
  const section = holders([], { holders: some, coverage: "partial" });
  const sure = forged<HoldersSection>({
    ...section, concentration: { ...section.concentration, bound: "exact", level: "below-thresholds" },
  });
  const report = summarizeTokenPageFairnessAudit(input({ holders: sure }));
  assert.deepEqual(codes(report), ["holders-partial", "concentration-bound-overstated", "concentration-level-mismatch"]);
  assert.equal(report.concentration, "unknown");
});

test("unread, unavailable and unsupplied evidence stay apart", () => {
  // The page view still shows figures, and calm ones prove nothing.
  const view = page();
  const read = (facts: HoldersFacts) =>
    summarizeTokenPageFairnessAudit(input({ page: view, holders: holders([], {}, { holders: facts, holderCount: null }) }));
  const unread = read({ state: "unknown" });
  assert.deepEqual([codes(unread), unread.concentration], [["holders-not-read", "holder-count-unknown"], "unknown"]);
  const failed = read({ state: "unavailable", reason: "timeout" });
  assert.deepEqual([codes(failed), failed.concentration], [["holders-unavailable", "holder-count-unknown"], "unknown"]);

  const unshared = holders([], {}, { totalSupply: null, clusters: undefined });
  assert.deepEqual(auditedCodes({ page: view, holders: unshared }), ["clusters-not-read", "concentration-unknown"]);
  const outage = forged<HoldersSection>({
    ...holders(), clusters: { state: "unavailable", reason: "x" }, concentration: { state: "unavailable", reason: "x" },
  });
  assert.deepEqual(auditedCodes({ page: view, holders: outage }), ["clusters-unavailable", "concentration-unavailable"]);
});

test("page figures must agree with the section", () => {
  const view = page();
  const showing = (top10Bps: unknown, count: unknown = view.concentration.holders) =>
    forged<FairnessAuditPageView>({ ...view, concentration: { holders: count, top10Bps, hhi: 0 } });
  assert.equal(view.concentration.top10Bps, 1_000);
  const report = summarizeTokenPageFairnessAudit(input({ page: showing(999) }));
  assert.deepEqual(codes(report), ["page-concentration-mismatch"]);
  assert.equal(detailOf(report, "page-concentration-mismatch"),
    "The page view says 999 bps for the top ten. The section says 1000 bps.");
  assert.deepEqual(auditedCodes({ page: showing(1_000, 7) }), ["holder-count-mismatch"]);
  for (const bad of [showing(10_001), showing(1.5), showing(Number.NaN), showing(1_000, -1)]) {
    assert.deepEqual(auditedCodes({ page: bad }), ["page-concentration-malformed"]);
  }

  // Against lower bounds only a smaller page figure is a contradiction.
  const some = holders([], { holders: [{ address: "HolderA", amount: 10_000n }], coverage: "partial" }, { holderCount: 100 });
  assert.deepEqual(auditedCodes({ holders: some, page: showing(100) }), ["holders-partial"]);
  assert.deepEqual(auditedCodes({ holders: some, page: showing(101) }), ["holders-partial"]);
  assert.deepEqual(auditedCodes({ holders: some, page: showing(99) }), ["holders-partial", "page-concentration-mismatch"]);
});

test("the ends of the share range are usable figures", () => {
  const sole = holders([], { holders: [{ address: "HolderA", amount: SUPPLY }] });
  const report = summarizeTokenPageFairnessAudit(input({ holders: sole }));
  assert.deepEqual(codes(report), ["concentration-high"]);
  assert.equal(detailOf(report, "concentration-high"),
    "Largest holder: 10000 bps (limit 2000). Top ten: 10000 bps (limit 5000).");
  const view = page(null);
  assert.deepEqual([view.concentration.holders, view.concentration.top10Bps], [0, 0]);
  assert.deepEqual(auditedCodes({ page: view, holders: null }), ["holders-missing"]);
});

test("a high page figure warns without a holders section", () => {
  const view = page();
  const crowded = { ...view, concentration: { ...view.concentration, top10Bps: 5_000 } };
  const report = summarizeTokenPageFairnessAudit(input({ page: crowded, holders: null }));
  assert.deepEqual([codes(report), report.concentration], [["holders-missing", "concentration-high"], "high"]);
  assert.equal(detailOf(report, "concentration-high"),
    "Largest holder: not known (limit 2000). Top ten: 5000 bps (limit 5000).");
});

test("malformed holder parts are reported, not read", () => {
  const section = holders();
  const shares = (overrides: object) => forged<HoldersSection>({ ...section, concentration: { ...section.concentration, ...overrides } });
  for (const bad of [
    shares({ top1Bps: 10_001 }), shares({ top1Bps: "100" }), shares({ top5Bps: 99 }), shares({ top10Bps: 499 }),
    shares({ top5Bps: Number.NaN }), shares({ top10Bps: 10_001 }), shares({ bound: "about" }), shares({ state: "seen" }),
  ]) {
    const report = summarizeTokenPageFairnessAudit(input({ page: page(), holders: bad }));
    assert.deepEqual([codes(report), report.concentration], [["concentration-malformed"], "unknown"]);
  }
  for (const part of [{ state: "read" }, { coverage: null }, { identity: null }, { clusters: null }, { clusters: { state: "seen" } }]) {
    assert.deepEqual(auditedCodes({ page: page(), holders: forged({ ...section, ...part }) }), ["holders-malformed"]);
  }
  assert.deepEqual(auditedCodes({ page: page(), holders: forged({ ...section, mint: 1 }) }), ["holders-malformed"]);
});

// Report.

test("every code keeps its section and kind", () => {
  const table: Record<string, string[]> = {};
  for (const [code, { section, kind }] of Object.entries(FAIRNESS_AUDIT_CODES)) {
    (table[section + " " + kind] ??= []).push(code);
  }
  assert.deepEqual(table, {
    "identity gap": [
      "identity-missing", "identity-not-read", "identity-unavailable", "identity-field-unknown", "identity-field-unavailable",
    ],
    "identity defect": [
      "identity-malformed", "page-identity-malformed", "address-invalid", "page-mint-mismatch", "identity-state-mismatch",
      "identity-not-found", "identity-field-mismatch",
    ],
    "identity warning": ["identity-field-disputed"],
    "launch gap": ["launch-missing", "phase-unknown"],
    "launch defect": ["launch-malformed", "phase-mismatch"],
    "fairness gap": ["flow-missing", "verdict-missing", "late-flow-unrecorded", "late-flow-absent-after-graduation"],
    "fairness defect": ["flow-malformed", "verdict-unsupported", "verdict-mismatch"],
    "fairness warning": ["late-buyers-down"],
    "holders gap": [
      "holders-missing", "holders-not-read", "holders-unavailable", "holders-partial", "holders-by-account",
      "holder-count-unknown", "clusters-not-read", "clusters-unavailable", "concentration-unknown", "concentration-unavailable",
    ],
    "holders defect": [
      "holders-malformed", "holders-mint-mismatch", "holder-count-mismatch", "concentration-malformed",
      "concentration-bound-overstated", "concentration-level-mismatch", "page-concentration-malformed", "page-concentration-mismatch",
    ],
    "holders warning": ["concentration-high", "concentration-elevated"],
  });
});

test("findings keep the code order and the worst kind wins", () => {
  const section = holders([600_000n], {}, { clusters: undefined });
  const view = page(section, { flow: flowOf(-1n) });
  const report = summarizeTokenPageFairnessAudit(input({
    page: { ...view, phase: "unknown", identity: { ...view.identity, symbol: "X" } },
    holders: section, identity: identity({ mint: { ...MINT_READ, supply: null } }),
  }));
  assert.deepEqual(codes(report), [
    "identity-field-unknown:supply", "identity-field-mismatch:symbol", "phase-unknown", "late-buyers-down",
    "clusters-not-read", "concentration-high",
  ]);
  assert.deepEqual(report.sections, {
    identity: "defective", launch: "incomplete", fairness: "warned", holders: "incomplete",
  });
  assert.equal(report.status, "defective");
  for (const finding of report.findings) {
    const { section: owner, kind } = FAIRNESS_AUDIT_CODES[finding.code];
    assert.deepEqual([finding.section, finding.kind], [owner, kind]);
  }
  assert.deepEqual(Object.keys(report.sections), [...FAIRNESS_AUDIT_SECTIONS]);
});

test("details never repeat text from the input", () => {
  const hostile = "<img src=x onerror=alert(1)>";
  const report = summarizeTokenPageFairnessAudit(forged({
    page: { ...page(), phase: hostile, identity: { mint: hostile, name: hostile, symbol: hostile, decimals: hostile } },
    shownVerdict: hostile,
    identity: { ...identity(), state: hostile, reason: hostile },
    holders: { ...holders(), mint: hostile, coverage: hostile },
  }));
  assert.deepEqual(codes(report), [
    "identity-malformed", "page-mint-mismatch", "phase-unknown", "verdict-mismatch", "holders-malformed", "holders-mint-mismatch",
  ]);
  assert.equal(JSON.stringify(report).includes("onerror"), false);
});
