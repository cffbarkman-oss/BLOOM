import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import fc from "fast-check";
import { ABUSE_REASONS } from "../src/abuse.js";
import {
  CONDUCT_GROUNDS, CONDUCT_PROOF_PARTS, CONDUCT_RECORD_KINDS, CORROBORATION_LEVELS, ConductCorroborationError, TRADING_FACT_KINDS,
  assessConductCorroboration, conductActionAllowed, corroborationLevel,
  type ConductCaseParties, type ConductEvidenceItem, type CorroborationLevel,
} from "../src/conduct-corroboration.js";

// Spec file: docs/bark/engineering/conduct/SPEC.md.
// CE-S5 is at SPEC.md:82-85, CE-S6 at :86-92.
// CE-S8 and CE-S9 are at SPEC.md:97-98.
// CE-I1 to CE-I3 are at SPEC.md:113-115.
// Tests T-I1 to T-I5 are at SPEC.md:122-126.
// Tests T-B1 to T-B3 are at SPEC.md:133-135.
// Alpha rules A27 and A28 are at lines 132-133.
// Their file: docs/bark/product/private-alpha/DRAFT-Q11-Q16.md.

const digest = (label: string) => createHash("sha256").update("synthetic:" + label).digest("hex");
const none: ConductCaseParties = { conflictedPrincipals: [], linkedAccounts: [] };
const invalid = { name: "ConductCorroborationError" };

type Extra = Partial<ConductEvidenceItem>;
/** A reviewer-verified item proving `ground`; override any field. */
function verified(id: string, extra: Extra = {}): ConductEvidenceItem {
  return {
    id, kind: "content-record", source: "bark-journal", capturedAt: 1_000, digest: digest(id),
    subjectRef: "subject:" + id, derivedFrom: [], state: "reviewer-verified",
    verifiedBy: "reviewer-a", verifiedAt: 2_000,
    groundTest: { ground: "phishing-link", predicate: "phishing-link-test", version: 1 }, ...extra,
  };
}
function unchecked(id: string, extra: Extra = {}): ConductEvidenceItem {
  return {
    id, kind: "content-record", source: "bark-journal", capturedAt: 1_000, digest: digest(id),
    subjectRef: "subject:" + id, derivedFrom: [], state: "reported", ...extra,
  };
}
/** L1 proof: the journal link plus a capture of its target. */
function phishingProof(name: string, linkReviewer = "reviewer-a", captureReviewer = "reviewer-b"): ConductEvidenceItem[] {
  return [
    verified(name + "-link", { proof: name, subjectRef: "link:" + name, verifiedBy: linkReviewer }),
    verified(name + "-capture", {
      proof: name, kind: "destination-capture", source: "reviewer-capture",
      subjectRef: "destination:" + name, verifiedBy: captureReviewer,
    }),
  ];
}
/** The early whale: first buyer in the opening slot, large size, high tip, half the supply. */
function earlyWhale(state: "reviewer-verified" | "reported" = "reviewer-verified"): ConductEvidenceItem[] {
  const facts = [
    ["whale-timing", "trade-timing"], ["whale-size", "trade-size"], ["whale-tip", "priority-fee"],
    ["whale-share", "supply-share"], ["whale-score", "trading-score"],
  ] as const;
  return facts.map(([id, kind]) => state === "reviewer-verified"
    ? verified(id, { kind, source: "onchain-public-read", subjectRef: "tx:whale-first-buy",
      derivedFrom: id === "whale-score" ? ["whale-timing", "whale-size"] : [] })
    : unchecked(id, { kind, source: "onchain-public-read", subjectRef: "tx:whale-first-buy" }));
}
function actions(level: CorroborationLevel) {
  return { protective: conductActionAllowed(level, "protective"), lasting: conductActionAllowed(level, "lasting") };
}

describe("conduct corroboration level (CE-S5..S9, CE-I1..I3; proposal pending Q-C1, Q-C2, Q-C5)", () => {
  test("B11 thresholds map each level to the actions it allows (CE-S8, CE-S9, CE-S12)", () => {
    assert.deepEqual(actions("reported"), { protective: false, lasting: false });
    assert.deepEqual(actions("reviewer-verified"), { protective: true, lasting: false });
    assert.deepEqual(actions("independently-corroborated"), { protective: true, lasting: true });
    assert.throws(() => conductActionAllowed("verified" as CorroborationLevel, "protective"), invalid);
    assert.throws(() => conductActionAllowed("reported", "warning" as "protective"), invalid);
  });

  test("unchecked reports allow no action (CE-S5, CE-S12)", () => {
    assert.equal(corroborationLevel([], none), "reported");
    const reports = [unchecked("r1"), unchecked("r2", { source: "reporter-supplied", suppliedBy: "reporter-x" })];
    const result = assessConductCorroboration(reports, none);
    assert.equal(result.level, "reported");
    assert.deepEqual(result.grounds, []);
    assert.deepEqual(result.excluded, [{ id: "r1", why: "not-verified" }, { id: "r2", why: "not-verified" }]);
  });

  // SPEC.md:133.
  test("T-B1: link plus capture is one item, protective only", () => {
    const result = assessConductCorroboration(phishingProof("p1"), none);
    assert.equal(result.level, "reviewer-verified");
    assert.deepEqual(result.grounds, [{ ground: "phishing-link", level: "reviewer-verified", proofs: [["p1-link", "p1-capture"]] }]);
    assert.deepEqual(actions(result.level), { protective: true, lasting: false });
  });

  // SPEC.md:91 (rule 5) and SPEC.md:133.
  test("T-B1 untagged: parts without a proof id never reach the lasting penalty bar", () => {
    const untagged = phishingProof("p1").map(({ proof: _, ...rest }) => rest);
    const result = assessConductCorroboration(untagged, none);
    assert.notEqual(result.level, "independently-corroborated");
    assert.equal(result.level, "reported");
    assert.deepEqual(result.excluded, [{ id: "p1-link", why: "incomplete-proof" }, { id: "p1-capture", why: "incomplete-proof" }]);
    // A lone verified link lacks the capture L1 needs, so it stays reported.
    const [link] = phishingProof("p2");
    assert.equal(corroborationLevel([link!], none), "reported");
    // Two untagged halves of two proofs reach nothing either.
    assert.equal(corroborationLevel([...untagged, ...phishingProof("p3").map(({ proof: _, ...rest }) => rest)], none), "reported");
  });

  test("rule 5 table: each ground needs its listed part kinds and part count", () => {
    for (const ground of CONDUCT_GROUNDS) {
      const needs = CONDUCT_PROOF_PARTS[ground];
      const groundTest = { ground, predicate: ground + "-test", version: 1 };
      const full = Array.from({ length: Math.max(needs.minParts, needs.kinds.length) }, (_, i) =>
        verified(ground + "-" + i, { proof: ground, groundTest, kind: needs.kinds[i] ?? "content-record", verifiedBy: "reviewer-" + i }));
      assert.equal(corroborationLevel(full, none), "reviewer-verified", ground);
      // Drop one part: the proof no longer counts.
      assert.equal(corroborationLevel(full.slice(1), none), "reported", ground);
    }
  });

  // SPEC.md:134.
  test("T-B2: promotion plus its payment is one item", () => {
    const ground = { ground: "undisclosed-paid-promotion", predicate: "paid-promotion-test", version: 1 };
    const evidence = [
      verified("promo-post", { proof: "promo", groundTest: ground, subjectRef: "post:promo" }),
      verified("promo-payment", {
        proof: "promo", groundTest: ground, kind: "payment-proof", source: "onchain-public-read",
        subjectRef: "tx:promo-payment", verifiedBy: "reviewer-b",
      }),
    ];
    const level = corroborationLevel(evidence, none);
    assert.equal(level, "reviewer-verified");
    assert.deepEqual(actions(level), { protective: true, lasting: false });
  });

  // SPEC.md:135.
  test("T-B3: a second separate phishing proof allows a penalty", () => {
    const evidence = [...phishingProof("p1"), ...phishingProof("p2", "reviewer-b", "reviewer-a")];
    const result = assessConductCorroboration(evidence, none);
    assert.equal(result.level, "independently-corroborated");
    assert.deepEqual(result.grounds[0]!.proofs, [["p1-link", "p1-capture"], ["p2-link", "p2-capture"]]);
    assert.deepEqual(actions(result.level), { protective: true, lasting: true });
    assert.deepEqual(result.excluded, []);
  });

  // SPEC.md:122.
  test("T-I1 property: trading facts alone allow nothing", () => {
    const fact = fc.record({
      kind: fc.constantFrom(...TRADING_FACT_KINDS),
      source: fc.constantFrom("bark-observed-data", "onchain-public-read", "reviewer-capture", "bark-journal" as const),
      verifiedBy: fc.constantFrom("reviewer-a", "reviewer-b", "reviewer-c"),
      ground: fc.constantFrom(...CONDUCT_GROUNDS),
      subject: fc.nat(5),
      checked: fc.boolean(),
    });
    let sawVerified = 0;
    fc.assert(fc.property(fc.array(fact, { maxLength: 40 }), facts => {
      const evidence = facts.map((f, i) => f.checked
        ? verified("fact-" + i, { kind: f.kind, source: f.source, verifiedBy: f.verifiedBy, subjectRef: "tx:" + f.subject,
          groundTest: { ground: f.ground, predicate: f.ground + "-test", version: 1 } })
        : unchecked("fact-" + i, { kind: f.kind, source: f.source, subjectRef: "tx:" + f.subject }));
      if (facts.some(f => f.checked)) sawVerified++;
      const result = assessConductCorroboration(evidence, none);
      assert.equal(result.level, "reported");
      assert.deepEqual(actions(result.level), { protective: false, lasting: false });
      assert.ok(result.excluded.every(entry => entry.why === "trading-fact"));
      assert.equal(result.excluded.length, evidence.length);
    }), { numRuns: 300, seed: 1219 });
    assert.ok(sawVerified > 100, "generator must produce reviewer-verified trading facts");
  });

  // SPEC.md:123.
  test("T-I2 metamorphic: dropping trading facts changes nothing", () => {
    const item = fc.record({
      trading: fc.constantFrom(false, false, true),
      signal: fc.constantFrom(false, false, false, true),
      kind: fc.constantFrom(...CONDUCT_RECORD_KINDS),
      phishingPart: fc.constantFrom("content-record", "destination-capture" as const),
      tradingKind: fc.constantFrom(...TRADING_FACT_KINDS),
      source: fc.constantFrom("bark-journal", "bark-observed-data", "onchain-public-read", "reviewer-capture", "reporter-supplied" as const),
      state: fc.constantFrom("reviewer-verified", "reviewer-verified", "reviewer-verified", "reported", "rejected", "unavailable" as const),
      reviewer: fc.constantFrom("reviewer-a", "reviewer-b", "reviewer-a", "reviewer-b", "conflicted-reviewer"),
      reporter: fc.constantFrom("reporter-x", "reporter-y", "reporter-z", "reviewer-a", "reviewer-b"),
      proof: fc.option(fc.nat(4), { nil: undefined, freq: 2 }),
      ground: fc.constantFrom("threatening-content", "threatening-content", "threatening-content", "threatening-content", "phishing-link", "scam-report" as const),
      digestSlot: fc.nat(400),
      subjectSlot: fc.nat(400),
      parents: fc.array(fc.nat(60), { maxLength: 2 }),
    });
    const parties: ConductCaseParties = { conflictedPrincipals: ["conflicted-reviewer"], linkedAccounts: [["reporter-x", "reporter-y"]] };
    const seen: Record<CorroborationLevel, number> = { "reported": 0, "reviewer-verified": 0, "independently-corroborated": 0 };
    let removedSome = 0;
    fc.assert(fc.property(fc.array(item, { maxLength: 32 }), specs => {
      const evidence: ConductEvidenceItem[] = [];
      specs.forEach((s, i) => {
        const id = "item-" + i;
        // Derivation stays inside each class: trading facts from trading facts only (module rule).
        const sameClass = evidence.filter(other => TRADING_FACT_KINDS.includes(other.kind as never) === s.trading);
        const picked = s.parents.filter(p => p < sameClass.length).map(p => sameClass[p]!.id);
        const derivedFrom = picked.filter((id, at) => picked.indexOf(id) === at);
        // Proof parts of a phishing proof mostly carry an L1 part kind, so complete proofs occur.
        const phishingPart = s.proof === 0 || s.proof === 2;
        const kind = s.trading ? s.tradingKind : s.signal ? "abuse-signal" : phishingPart ? s.phishingPart : s.kind;
        const base: Extra = {
          kind, source: s.source, derivedFrom, digest: digest("slot-" + s.digestSlot), subjectRef: "subject-" + s.subjectSlot,
          ...(s.source === "reporter-supplied" ? { suppliedBy: s.reporter } : {}),
          // A proof proves one ground: the ground follows the proof id.
          ...(s.proof === undefined || s.trading || s.signal ? {} : { proof: "proof-" + s.proof }),
        };
        const ground = s.proof === undefined ? s.ground : (["phishing-link", "harassment", "phishing-link", "scam-report", "harassment"] as const)[s.proof]!;
        evidence.push(s.state === "reviewer-verified" || s.state === "rejected"
          ? verified(id, { ...base, state: s.state, verifiedBy: s.reviewer, groundTest: { ground, predicate: ground + "-test", version: 1 } })
          : unchecked(id, { ...base, state: s.state }));
      });
      const withFacts = corroborationLevel(evidence, parties);
      const withoutFacts = corroborationLevel(evidence.filter(entry => !TRADING_FACT_KINDS.includes(entry.kind as never)), parties);
      assert.equal(withoutFacts, withFacts);
      assert.deepEqual(actions(withoutFacts), actions(withFacts));
      seen[withFacts]++;
      if (specs.some(s => s.trading)) removedSome++;
    }), { numRuns: 1200, seed: 20261219 });
    // Non-vacuous: every level and real removals were exercised.
    for (const level of CORROBORATION_LEVELS) assert.ok(seen[level] > 10, level + " seen " + seen[level] + " " + JSON.stringify(seen));
    assert.ok(removedSome > 300);
  });

  // SPEC.md:124.
  test("T-I3 fixture: the early whale alone allows nothing", () => {
    for (const state of ["reviewer-verified", "reported"] as const) {
      const result = assessConductCorroboration(earlyWhale(state), none);
      assert.equal(result.level, "reported");
      assert.deepEqual(result.grounds, []);
      assert.deepEqual(actions(result.level), { protective: false, lasting: false });
      assert.deepEqual(result.excluded.map(entry => entry.why), Array(5).fill("trading-fact"));
    }
  });

  // SPEC.md:125.
  test("T-I4 control: whale plus a phishing link allows protection", () => {
    const evidence = [...earlyWhale(), ...phishingProof("whale-link")];
    const level = corroborationLevel(evidence, none);
    assert.equal(level, "reviewer-verified");
    assert.deepEqual(actions(level), { protective: true, lasting: false });
    // Trading facts neither cause nor excuse misconduct: same answer without them.
    assert.equal(corroborationLevel(phishingProof("whale-link"), none), level);
    // The whale does not lower a lasting case either.
    const lasting = [...earlyWhale(), ...phishingProof("p1"), ...phishingProof("p2", "reviewer-b", "reviewer-a")];
    assert.equal(corroborationLevel(lasting, none), "independently-corroborated");
  });

  // SPEC.md:126.
  test("T-I5: heuristic signals never raise a level", () => {
    const signals = [...ABUSE_REASONS.map(reason => ["abuse-signal", reason] as const), ["lookalike-match", "identical-symbol"] as const];
    for (const [kind, name] of signals) {
      // Worst case: verified, first-party, second reviewer, own subject.
      const signal = verified("signal-" + name, { kind, source: "bark-observed-data", subjectRef: "signal:" + name, verifiedBy: "reviewer-b" });
      const unverifiedSignal = unchecked("signal-" + name, { kind, subjectRef: "signal:" + name });
      for (const base of [[], earlyWhale(), phishingProof("p1")]) {
        const before = corroborationLevel(base, none);
        assert.equal(corroborationLevel([...base, signal], none), before, name);
        assert.equal(corroborationLevel([...base, unverifiedSignal], none), before, name);
        assert.equal(corroborationLevel([...base, signal, { ...signal, id: "signal-2-" + name, digest: digest("signal-2-" + name) }], none), before, name);
      }
      assert.deepEqual(assessConductCorroboration([signal], none).excluded, [{ id: signal.id, why: "heuristic-signal" }]);
    }
  });

  test("rule 3: one reporter or linked reporters count once", () => {
    const groundTest = { ground: "harassment", predicate: "harassment-test", version: 1 };
    const proof = (name: string, reporter: string) => [
      verified(name + "-post", { proof: name, groundTest, subjectRef: "post:" + name }),
      verified(name + "-shot", { proof: name, groundTest, source: "reporter-supplied", suppliedBy: reporter, subjectRef: "shot:" + name, verifiedBy: "reviewer-b" }),
    ];
    assert.equal(corroborationLevel([...proof("h1", "reporter-x"), ...proof("h2", "reporter-x")], none), "reviewer-verified");
    assert.equal(corroborationLevel([...proof("h1", "reporter-x"), ...proof("h2", "reporter-y")], none), "independently-corroborated");
    // Links are transitive, so x and y are joined via w.
    const linked: ConductCaseParties = { conflictedPrincipals: [], linkedAccounts: [["reporter-x", "reporter-w"], ["reporter-w", "reporter-y"]] };
    assert.equal(corroborationLevel([...proof("h1", "reporter-x"), ...proof("h2", "reporter-y")], linked), "reviewer-verified");
  });

  // SPEC.md:78 (CE-S4).
  test("CE-S4: reporters and linked accounts never verify", () => {
    const groundTest = { ground: "harassment", predicate: "harassment-test", version: 1 };
    const proof = (name: string, reporter: string, postReviewer: string, shotReviewer: string) => [
      verified(name + "-post", { proof: name, groundTest, subjectRef: "post:" + name, verifiedBy: postReviewer }),
      verified(name + "-shot", { proof: name, groundTest, source: "reporter-supplied", suppliedBy: reporter, subjectRef: "shot:" + name, verifiedBy: shotReviewer }),
    ];
    const h1 = proof("h1", "reporter-x", "reviewer-a", "reviewer-b");
    // Control: two clean reviewers on h2 reach the lasting bar.
    assert.equal(corroborationLevel([...h1, ...proof("h2", "reporter-y", "reviewer-a", "reviewer-c")], none), "independently-corroborated");
    const cases: [string, ConductEvidenceItem[], ConductCaseParties, string][] = [
      ["supplier verifies own item", proof("h2", "reporter-y", "reviewer-a", "reporter-y"), none, "h2-shot"],
      ["verifier linked to the supplier", proof("h2", "reporter-y", "reviewer-a", "alt-y"), { conflictedPrincipals: [], linkedAccounts: [["reporter-y", "alt-y"]] }, "h2-shot"],
      ["verifier linked to a conflicted principal", proof("h2", "reporter-y", "reviewer-a", "alt-c"), { conflictedPrincipals: ["creator-c"], linkedAccounts: [["creator-c", "alt-c"]] }, "h2-shot"],
      ["another reporter of the case verifies", proof("h2", "reporter-y", "reporter-x", "reviewer-c"), none, "h2-post"],
    ];
    for (const [label, h2, parties, conflictedId] of cases) {
      const result = assessConductCorroboration([...h1, ...h2], parties);
      assert.equal(result.level, "reviewer-verified", label);
      assert.ok(result.excluded.some(entry => entry.id === conflictedId && entry.why === "conflicted-verifier"), label);
    }
  });

  test("rules 1, 2, 4: shared digest, subject or chain", () => {
    const [a, b] = [phishingProof("p1"), phishingProof("p2", "reviewer-b", "reviewer-a")];
    assert.equal(corroborationLevel([...a, ...b], none), "independently-corroborated");
    // Rule 1: one shared digest between any two parts.
    assert.equal(corroborationLevel([...a, b[0]!, { ...b[1]!, digest: a[1]!.digest }], none), "reviewer-verified");
    // Rule 4: two captures of the same underlying link.
    assert.equal(corroborationLevel([...a, { ...b[0]!, subjectRef: a[0]!.subjectRef }, b[1]!], none), "reviewer-verified");
    // Rule 2: a chain through excluded items still links.
    const hop = unchecked("hop", { derivedFrom: [a[0]!.id] });
    const signal = unchecked("signal", { kind: "abuse-signal", derivedFrom: ["hop"] });
    assert.equal(corroborationLevel([...a, hop, signal, { ...b[0]!, derivedFrom: ["signal"] }, b[1]!], none), "reviewer-verified");
    // A derivation cycle terminates and links both items.
    const cycle = [{ ...a[0]!, derivedFrom: [b[0]!.id] }, a[1]!, { ...b[0]!, derivedFrom: [a[0]!.id] }, b[1]!];
    assert.equal(corroborationLevel(cycle, none), "reviewer-verified");
  });

  test("proposals Q-C1 (b) and Q-C5 (b)", () => {
    // One reviewer verified every part of both proofs.
    assert.equal(corroborationLevel([...phishingProof("p1", "solo", "solo"), ...phishingProof("p2", "solo", "solo")], none), "reviewer-verified");
    // Two linked reviewer accounts belong to one person.
    const split = [...phishingProof("p1", "ra", "ra"), ...phishingProof("p2", "ra-alt", "ra-alt")];
    assert.equal(corroborationLevel(split, none), "independently-corroborated");
    assert.equal(corroborationLevel(split, { conflictedPrincipals: [], linkedAccounts: [["ra", "ra-alt"]] }), "reviewer-verified");
    // Captures only (off-platform screenshots): protective at most.
    const groundTest = { ground: "threatening-content", predicate: "threat-test", version: 1 };
    const capture = (id: string, reviewer: string) => verified(id, { groundTest, source: "reviewer-capture", verifiedBy: reviewer });
    assert.equal(corroborationLevel([capture("c1", "reviewer-a"), capture("c2", "reviewer-b")], none), "reviewer-verified");
    assert.equal(corroborationLevel([capture("c1", "reviewer-a"), verified("j2", { groundTest, verifiedBy: "reviewer-b" })], none), "independently-corroborated");
  });

  test("a proof with an unverified part does not count (CE-S13)", () => {
    const [link, capture] = phishingProof("p1");
    for (const state of ["reported", "unavailable"] as const) {
      const partial = [link!, unchecked(capture!.id, { proof: "p1", state, source: "reviewer-capture", subjectRef: capture!.subjectRef })];
      const result = assessConductCorroboration(partial, none);
      assert.equal(result.level, "reported");
      assert.deepEqual(result.excluded, [{ id: capture!.id, why: "not-verified" }, { id: link!.id, why: "incomplete-proof" }]);
    }
    const rejected = [link!, { ...capture!, state: "rejected" as const }];
    assert.equal(corroborationLevel(rejected, none), "reported");
    // An unavailable proof never lowers another proof's level (CE-S13).
    const other = phishingProof("p2");
    assert.equal(corroborationLevel([...other, link!, unchecked("p1-gone", { proof: "p1", state: "unavailable" })], none), "reviewer-verified");
  });

  test("conflicted verifiers and unlisted grounds do not count", () => {
    const parties: ConductCaseParties = { conflictedPrincipals: ["reviewer-b"], linkedAccounts: [] };
    const result = assessConductCorroboration(phishingProof("p1"), parties);
    assert.equal(result.level, "reported");
    assert.deepEqual(result.excluded, [{ id: "p1-capture", why: "conflicted-verifier" }, { id: "p1-link", why: "incomplete-proof" }]);
    for (const ground of ["scam-report", "prohibited-link"]) {
      const scam = verified("scam", { groundTest: { ground, predicate: "scam-test", version: 1 } });
      assert.deepEqual(assessConductCorroboration([scam], none).excluded, [{ id: "scam", why: "not-conduct-ground" }]);
    }
  });

  test("two proofs under two grounds stay protective only", () => {
    const harassment = { ground: "harassment", predicate: "harassment-test", version: 1 };
    const posts = ["posts-1", "posts-2"].map(id => verified(id, { proof: "posts", groundTest: harassment, verifiedBy: "reviewer-b" }));
    const result = assessConductCorroboration([...phishingProof("p1"), ...posts], none);
    assert.equal(result.level, "reviewer-verified");
    assert.deepEqual(result.grounds.map(entry => [entry.ground, entry.level]), [["phishing-link", "reviewer-verified"], ["harassment", "reviewer-verified"]]);
  });

  test("malformed or contradictory evidence is refused, never read as a level", () => {
    const good = verified("ok");
    const cases: [string, unknown][] = [
      ["not an array", { length: 0 }],
      ["unknown kind", [{ ...good, kind: "vibes" }]],
      ["unknown source", [{ ...good, source: "rumour" }]],
      ["unknown state", [{ ...good, state: "verified" }]],
      ["short digest", [{ ...good, digest: "ab" }]],
      ["upper-case digest", [{ ...good, digest: good.digest.toUpperCase() }]],
      ["negative capture time", [{ ...good, capturedAt: -1 }]],
      ["fractional verify time", [{ ...good, verifiedAt: 2000.5 }]],
      ["verified before captured", [{ ...good, verifiedAt: 999 }]],
      ["verified without ground test", [{ ...good, groundTest: undefined }]],
      ["reported with a verifier", [unchecked("r", { verifiedBy: "reviewer-a" })]],
      ["unknown ground", [{ ...good, groundTest: { ground: "being-early", predicate: "p", version: 1 } }]],
      ["zero predicate version", [{ ...good, groundTest: { ground: "spam", predicate: "p", version: 0 } }]],
      ["reporter item without reporter", [{ ...good, source: "reporter-supplied" }]],
      ["reporter on a journal item", [{ ...good, suppliedBy: "reporter-x" }]],
      ["external item marked verified", [{ ...good, source: "external-unverified" }]],
      ["extra field", [{ ...good, score: 99 }]],
      ["empty identifier", [{ ...good, id: " " }]],
      ["duplicate id", [good, { ...good, digest: digest("other") }]],
      ["dangling derivation", [{ ...good, derivedFrom: ["missing"] }]],
      ["self derivation", [{ ...good, derivedFrom: ["ok"] }]],
      ["duplicate derivation", [verified("p"), { ...good, derivedFrom: ["p", "p"] }]],
      ["post derived from a trade", [verified("t", { kind: "trade-size" }), { ...good, derivedFrom: ["t"] }]],
      ["trade derived from a post", [good, verified("t", { kind: "trade-size", derivedFrom: ["ok"] })]],
      ["proof mixing grounds", [verified("a", { proof: "x" }), verified("b", { proof: "x", groundTest: { ground: "spam", predicate: "p", version: 1 } })]],
      ["too many items", Array.from({ length: 257 }, (_, i) => verified("bulk-" + i))],
      ["sparse array", [, good]],
      ["getter field", [Object.defineProperty({ ...good }, "digest", { get: () => good.digest, enumerable: true })]],
      ["class instance", [Object.assign(Object.create({ inherited: true }), good)]],
    ];
    for (const [label, evidence] of cases) {
      assert.throws(() => assessConductCorroboration(evidence as ConductEvidenceItem[], none), invalid, label);
    }
    for (const parties of [{}, { conflictedPrincipals: [], linkedAccounts: [[1]] }, { conflictedPrincipals: ["a", "a"], linkedAccounts: [] }, null]) {
      assert.throws(() => corroborationLevel([good], parties as unknown as ConductCaseParties), invalid);
    }
    assert.ok(new ConductCorroborationError("x") instanceof Error);
  });

  test("the assessment is pure: frozen input, same answer twice, nothing mutated", () => {
    const evidence = [...earlyWhale(), ...phishingProof("p1"), ...phishingProof("p2", "reviewer-b", "reviewer-a")];
    const frozen = Object.freeze(evidence.map(entry => Object.freeze({ ...entry, derivedFrom: Object.freeze([...entry.derivedFrom]) })));
    const copy = structuredClone(evidence);
    const first = assessConductCorroboration(frozen, none);
    assert.deepEqual(assessConductCorroboration(frozen, none), first);
    assert.deepEqual(evidence, copy);
    assert.equal(first.version, "conduct-corroboration-proposal-v1");
    // The full limit of 256 items is accepted.
    assert.equal(corroborationLevel(Array.from({ length: 256 }, (_, i) => unchecked("bulk-" + i)), none), "reported");
  });

  test("a trading fact supplied by a reviewer does not change the level (CE-I3, T-I2)", () => {
    const proof = phishingProof("p1");
    const base = assessConductCorroboration(proof, none);
    assert.equal(base.level, "reviewer-verified");
    const fact = unchecked("trade", {
      kind: "trade-size", source: "reporter-supplied", suppliedBy: "reviewer-a",
      subjectRef: "tx:trade",
    });
    const withFact = assessConductCorroboration([...proof, fact], none);
    assert.equal(withFact.level, base.level);
    assert.deepEqual(actions(withFact.level), actions(base.level));
  });

  test("the same post captured twice counts once toward a multi-post proof (CE-S6 rule 5)", () => {
    const harassment = { ground: "harassment", predicate: "harassment-test", version: 1 };
    const post = (id: string, subject: string) => verified(id, {
      proof: "posts", groundTest: harassment, verifiedBy: "reviewer-b", subjectRef: subject,
    });
    assert.equal(assessConductCorroboration([post("a", "post:1")], none).level, "reported");
    assert.equal(assessConductCorroboration([post("a", "post:1"), post("b", "post:1")], none).level, "reported");
    assert.equal(assessConductCorroboration([post("a", "post:1"), post("b", "post:2")], none).level, "reviewer-verified");
    assert.equal(assessConductCorroboration([
      post("a", "post:1"), post("a2", "post:1"), post("b", "post:2"), post("b2", "post:2"),
    ], none).level, "reviewer-verified");
    assert.equal(assessConductCorroboration([
      post("a", "post:1"),
      verified("b", { proof: "posts", groundTest: harassment, verifiedBy: "reviewer-b", subjectRef: "post:2", digest: digest("a") }),
    ], none).level, "reviewer-verified");
  });


  test("a phishing link and its capture may share one subjectRef (T-B1)", () => {
    const shared = phishingProof("one").map(item => ({ ...item, subjectRef: "link:one" }));
    assert.equal(assessConductCorroboration(shared, none).level, "reviewer-verified");
    const second = phishingProof("two", "reviewer-c", "reviewer-d").map(item => ({ ...item, subjectRef: "link:two" }));
    const level = assessConductCorroboration([...shared, ...second], none).level;
    assert.notEqual(level, "reported");
  });

});
