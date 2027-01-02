// The marketplace creator label over a real FileLabelStore. Every fixture is made up, never chain data.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  DEFAULT_LABEL_TTL_SECONDS,
  FileLabelStore,
  creatorLabelEvidence,
  gateCreatorLabel,
  labelsFromLaunches,
  type CreatorClaimFacts,
  type CreatorEvidenceReading,
  type CreatorRevocation,
  type CreatorSubject,
  type CreatorVerdict,
  type LabelRecord,
} from "../src/index.js";
import {
  marketplaceCreatorLabel,
  type CreatorLabelReader,
  type MarketplaceCreatorLabel,
  type MarketplaceCreatorReason,
} from "../src/marketplace-creator-label.js";

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const LOCAL_A = "L".repeat(43) + "a";
const LOCAL_B = "L".repeat(43) + "b";
const MINT = "M".repeat(44);
/** It starts with the same six characters as MINT, so the short label texts are equal. */
const OTHER_MINT = "MMMMMM" + "N".repeat(38);
const CREATOR = "C".repeat(44);
const RIVAL = "R".repeat(44);
const NOW = 1_700_000_000;
const END = NOW + 1_000;

const TOKEN: CreatorSubject = { network: "solana-devnet", genesisHash: DEVNET, mint: MINT };

/** What Bark itself derives from a launch. */
const launched = (creator = CREATOR, token = TOKEN, observedAt = NOW - 100): LabelRecord =>
  labelsFromLaunches([{ ...token, creator, observedAt }])[0]!;
/** A row as an importer might write it. */
const imported = (overrides: Partial<LabelRecord> = {}): LabelRecord => ({
  address: RIVAL, label: "creator of MMMMMM...", kind: "creator", source: "import", confidence: 0.1,
  observedAt: NOW - 5, evidence: creatorLabelEvidence(TOKEN), ...overrides,
});
const verdict = (overrides: Partial<CreatorClaimFacts> = {}): CreatorVerdict =>
  ({ valid: true, claim: { ...TOKEN, creator: CREATOR, signedAt: NOW - 50, expiresAt: END, ...overrides } });
const revocation = (overrides: Partial<CreatorRevocation> = {}): CreatorRevocation =>
  ({ ...TOKEN, creator: CREATOR, revokedAt: NOW - 10, ...overrides });
const observed = (verdicts: readonly CreatorVerdict[], revocations: readonly CreatorRevocation[] = []): CreatorEvidenceReading =>
  ({ state: "observed", value: { verdicts, revocations } });
const BACKED = observed([verdict()]);

const known = (token = TOKEN, creator = CREATOR, validUntil = END): MarketplaceCreatorLabel =>
  ({ ...token, state: "known", label: "creator: " + creator, creator, validUntil, reason: null });
const unknownFor = (reason: MarketplaceCreatorReason, token = TOKEN): MarketplaceCreatorLabel =>
  ({ ...token, state: "unknown", label: "creator: unknown", creator: null, validUntil: null, reason });

function storePath(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-marketplace-creator-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "labels.jsonl");
}
const lines = (rows: readonly unknown[]): string => rows.map((row) => JSON.stringify(row) + "\n").join("");
function storeOf(t: TestContext, rows: readonly LabelRecord[]): FileLabelStore {
  const file = storePath(t);
  writeFileSync(file, lines(rows));
  return new FileLabelStore(file);
}

/** The gate over rows in memory. Its coverage is that of a store that refused nothing. */
const inMemory = (rows: readonly LabelRecord[]): CreatorLabelReader => ({
  resolveCreator: (subject, evidence, now, ttlSeconds) => ({
    ...gateCreatorLabel(rows, subject, evidence, now, ttlSeconds),
    coverage: { status: "no-rejections", acceptedRows: rows.length, rejectedRows: 0, duplicateRows: 0 },
  }),
});

// ---- known provenance ---------------------------------------------------------------------------------

test("a claim and a stored label that agree give the creator label, before and after a restart", (t) => {
  const file = storePath(t);
  const store = new FileLabelStore(file);
  assert.equal(store.add([launched()], NOW).added, 1);
  const bytes = readFileSync(file, "utf8");

  const label = marketplaceCreatorLabel(TOKEN, store, BACKED, NOW);
  assert.deepEqual(label, known());
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, new FileLabelStore(file), BACKED, NOW), label);
  assert.ok(Object.isFrozen(label));
  assert.equal(readFileSync(file, "utf8"), bytes, "a read writes nothing");
});

test("the label repeats no text that a row's author chose", (t) => {
  const boast = launched();
  boast.label = "Verified by Bark, safe to buy";
  boast.source = "official";
  const label = marketplaceCreatorLabel(TOKEN, storeOf(t, [boast]), BACKED, NOW);
  assert.deepEqual(label, known());
  assert.doesNotMatch(JSON.stringify(label), /Verified|safe|official/);
});

// ---- conflicting provenance ---------------------------------------------------------------------------

test("conflicting provenance is unknown and names neither side", (t) => {
  const unbound = imported({ evidence: "mint:" + MINT });
  const cases: ReadonlyArray<readonly [string, LabelRecord[], CreatorEvidenceReading, MarketplaceCreatorReason]> = [
    ["two labels, no claim", [launched(), launched(RIVAL)], observed([]), "labels-disagree"],
    ["two claims", [launched()], observed([verdict(), verdict({ creator: RIVAL })]), "evidence-disagrees"],
    ["a label against the claim", [launched(RIVAL)], BACKED, "labels-contradict-evidence"],
    ["a weak rival beside an agreed creator", [launched(), imported()], BACKED, "labels-conflict"],
    ["a strong rival beside an agreed creator", [launched(), launched(RIVAL)], BACKED, "labels-conflict"],
    ["a rival that names no network", [launched(), unbound], BACKED, "labels-conflict"],
  ];
  for (const [name, rows, evidence, reason] of cases) {
    for (const order of [rows, [...rows].reverse()]) {
      const label = marketplaceCreatorLabel(TOKEN, storeOf(t, order), evidence, NOW);
      assert.deepEqual(label, unknownFor(reason), name);
      assert.doesNotMatch(JSON.stringify(label), /C{44}|R{44}/, name);
    }
  }
});

test("two labels that name the same creator are no conflict", (t) => {
  const store = storeOf(t, [launched(), imported({ address: CREATOR })]);
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW), known());
});

// ---- another token --------------------------------------------------------------------------------------

test("another mint's label is not used, even with the same text", (t) => {
  const other = { ...TOKEN, mint: OTHER_MINT };
  const foreign = launched(CREATOR, other);
  assert.equal(foreign.label, launched().label, "the short texts cannot tell the mints apart");
  const store = storeOf(t, [foreign]);
  const evidence = observed([verdict(), verdict({ mint: OTHER_MINT })]);

  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, evidence, NOW), unknownFor("no-label"));
  assert.deepEqual(marketplaceCreatorLabel(other, store, evidence, NOW), known(other));
});

test("another mint's rival label or claim does not hide this creator", (t) => {
  const other = { ...TOKEN, mint: OTHER_MINT };
  const store = storeOf(t, [launched(), launched(RIVAL, other)]);
  const evidence = observed([verdict(), verdict({ mint: OTHER_MINT, creator: RIVAL })], [revocation({ mint: OTHER_MINT })]);
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, evidence, NOW), known());
  assert.deepEqual(marketplaceCreatorLabel(other, store, evidence, NOW), known(other, RIVAL));
});

test("the same mint on another validator has its own label", (t) => {
  const here: CreatorSubject = { network: "solana-localnet", genesisHash: LOCAL_A, mint: MINT };
  const there: CreatorSubject = { ...here, genesisHash: LOCAL_B };
  const store = storeOf(t, [launched(CREATOR, here)]);
  const evidence = observed([verdict(here), verdict(there)]);
  assert.deepEqual(marketplaceCreatorLabel(here, store, evidence, NOW), known(here));
  assert.deepEqual(marketplaceCreatorLabel(there, store, evidence, NOW), unknownFor("no-label", there));
});

test("a store that answers about another token gives unknown", () => {
  const local: CreatorSubject = { network: "solana-localnet", genesisHash: LOCAL_A, mint: MINT };
  const pairs: ReadonlyArray<readonly [CreatorSubject, CreatorSubject]> = [
    [TOKEN, { ...TOKEN, mint: OTHER_MINT }],
    [TOKEN, local],
    [local, { ...local, genesisHash: LOCAL_B }],
  ];
  for (const [asked, answered] of pairs) {
    const reader = inMemory([launched(CREATOR, answered)]);
    const evidence = observed([verdict(answered)]);
    const mixedUp: CreatorLabelReader = { resolveCreator: (_, ...rest) => reader.resolveCreator(answered, ...rest) };
    assert.deepEqual(marketplaceCreatorLabel(answered, mixedUp, evidence, NOW), known(answered), "the control");
    assert.deepEqual(marketplaceCreatorLabel(asked, mixedUp, evidence, NOW), unknownFor("other-token", asked));
  }
});

test("an answer that differs only in its network name is about another token", () => {
  const verified = inMemory([launched()]).resolveCreator(TOKEN, BACKED, NOW);
  assert.ok(verified.status === "verified");
  const renamed = { ...verified, creator: { ...verified.creator, network: "solana-localnet" as const } };
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, { resolveCreator: () => verified }, BACKED, NOW), known(), "the control");
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, { resolveCreator: () => renamed }, BACKED, NOW), unknownFor("other-token"));
});

// ---- missing provenance -------------------------------------------------------------------------------

test("missing provenance is unknown, and the reason says what is missing", (t) => {
  const store = storeOf(t, [launched()]);
  const cases: ReadonlyArray<readonly [string, CreatorLabelReader | null, unknown, MarketplaceCreatorReason]> = [
    ["no store", null, BACKED, "labels-unavailable"],
    ["a store left out", undefined as unknown as null, BACKED, "labels-unavailable"],
    ["an empty store", storeOf(t, []), BACKED, "no-label"],
    ["only a label of another kind", storeOf(t, [imported({ address: CREATOR, kind: "team" })]), BACKED, "no-label"],
    ["a label that names no network", storeOf(t, [imported({ address: CREATOR, evidence: "mint:" + MINT })]), BACKED, "label-without-network"],
    ["a label with confidence 1 and no claim", store, observed([]), "no-evidence"],
    ["a claim the verifier refused", store, observed([{ valid: false, reason: "bad-signature" }]), "no-evidence"],
    ["claims not read", store, { state: "unknown" }, "evidence-unavailable"],
    ["claims out of reach", store, { state: "unavailable" }, "evidence-unavailable"],
    ["evidence left out", store, undefined, "evidence-unusable"],
    ["a raw claim instead of a verdict", store, observed([{ ...TOKEN, creator: CREATOR } as unknown as CreatorVerdict]), "evidence-unusable"],
  ];
  for (const [name, labels, evidence, reason] of cases) {
    const label = marketplaceCreatorLabel(TOKEN, labels, evidence as CreatorEvidenceReading, NOW);
    assert.deepEqual(label, unknownFor(reason), name);
    assert.ok(Object.isFrozen(label), name);
  }
});

test("an unreadable label file gives unknown, and not \"no label\"", (t) => {
  const file = storePath(t);
  const store = new FileLabelStore(file);
  store.add([launched()], NOW);
  rmSync(file);
  mkdirSync(file);
  assert.throws(() => store.resolveCreator(TOKEN, BACKED, NOW), { code: "EISDIR" });
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW), unknownFor("labels-unavailable"));

  rmSync(file, { recursive: true });
  writeFileSync(file, lines([launched()]));
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW), known(), "the label is back once the file is");
});

test("a store with a refused row gives unknown until the row is repaired", (t) => {
  const file = storePath(t);
  const good = lines([launched()]);
  for (const damaged of [good + "{\"address\":", good + lines([imported({ source: "" })]), "{}\n" + good]) {
    writeFileSync(file, damaged);
    const store = new FileLabelStore(file);
    assert.equal(store.resolveCreator(TOKEN, BACKED, NOW).status, "verified", "the store itself still answers");
    assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW), unknownFor("labels-partial"));
    assert.deepEqual(marketplaceCreatorLabel({ ...TOKEN, mint: OTHER_MINT }, store, BACKED, NOW),
      unknownFor("labels-partial", { ...TOKEN, mint: OTHER_MINT }), "a missing label may be the refused row");
    writeFileSync(file, good);
    assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW), known());
  }
});

// ---- provenance that ended ------------------------------------------------------------------------------

test("a withdrawn label or claim gives unknown for good", (t) => {
  const store = storeOf(t, [launched()]);
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, observed([verdict()], [revocation()]), NOW), unknownFor("evidence-revoked"));
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW), known(), "the control");

  store.revoke([{ ...launched(), source: "review", observedAt: NOW - 1 }]);
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW), unknownFor("evidence-revoked"));
  store.add([launched(CREATOR, TOKEN, NOW)], NOW);
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW), unknownFor("evidence-revoked"), "a later label");
});

test("the label ends with its claim or at its age limit", (t) => {
  const store = storeOf(t, [launched()]);
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, END - 1), known());
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, END), unknownFor("evidence-expired"));

  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW, 100), known(TOKEN, CREATOR, NOW + 1));
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, BACKED, NOW, 99), unknownFor("label-expired"));
  const long = observed([verdict({ expiresAt: NOW * 2 })]);
  const last = NOW - 100 + DEFAULT_LABEL_TTL_SECONDS;
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, long, last), known(TOKEN, CREATOR, last + 1));
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, store, long, last + 1), unknownFor("label-expired"));
});

test("a kept answer is not shown after it ends", () => {
  const kept = inMemory([launched()]).resolveCreator(TOKEN, BACKED, NOW);
  const cache: CreatorLabelReader = { resolveCreator: () => kept };
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, cache, BACKED, END - 1), known());
  for (const late of [END, END + 1]) {
    assert.deepEqual(marketplaceCreatorLabel(TOKEN, cache, BACKED, late), unknownFor("answer-expired"));
  }
});

// ---- arguments --------------------------------------------------------------------------------------------

test("a token outside devnet and localnet is unknown, and no label is read", () => {
  const reader: CreatorLabelReader = { resolveCreator: () => assert.fail("the store was asked") };
  const mainnet = { ...TOKEN, network: "solana-mainnet", genesisHash: MAINNET } as unknown as CreatorSubject;
  for (const token of [mainnet, { ...TOKEN, genesisHash: MAINNET }, { ...TOKEN, genesisHash: LOCAL_A }]) {
    assert.deepEqual(marketplaceCreatorLabel(token, reader, BACKED, NOW), unknownFor("unsupported-network", token));
  }
});

test("wrong arguments throw, with or without a store", () => {
  for (const labels of [inMemory([launched()]), null]) {
    const call = (token: unknown, now: unknown, ttl?: unknown) => () =>
      marketplaceCreatorLabel(token as CreatorSubject, labels, BACKED, now as number, ttl as number);
    for (const token of [null, undefined, MINT, {}, { ...TOKEN, mint: "short" }, { ...TOKEN, mint: [MINT] }, { ...TOKEN, genesisHash: 1 }]) {
      assert.throws(call(token, NOW), TypeError);
    }
    for (const now of [undefined, null, String(NOW)]) assert.throws(call(TOKEN, now), TypeError);
    for (const now of [Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(call(TOKEN, now), RangeError);
    assert.throws(call(TOKEN, NOW, "1"), TypeError);
    for (const ttl of [-1, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(call(TOKEN, NOW, ttl), RangeError);
  }
});

test("each token field is read once, so the label belongs to the token that was checked", () => {
  const reads: string[] = [];
  const shifting = new Proxy(TOKEN, {
    get(target, field) {
      const again = reads.includes(String(field));
      reads.push(String(field));
      return Reflect.get(again ? { ...target, mint: OTHER_MINT } : target, field) as unknown;
    },
  });
  assert.deepEqual(marketplaceCreatorLabel(shifting, inMemory([launched()]), BACKED, NOW), known());
  assert.deepEqual(reads.sort(), ["genesisHash", "mint", "network"]);
});

test("a reader cannot change which token the label is about", () => {
  const reader = inMemory([launched()]);
  const meddling: CreatorLabelReader = {
    resolveCreator(subject, ...rest) {
      const answer = reader.resolveCreator(subject, ...rest);
      Reflect.set(subject, "mint", OTHER_MINT);
      return answer;
    },
  };
  assert.deepEqual(marketplaceCreatorLabel(TOKEN, meddling, BACKED, NOW), known());
});

// ---- the whole state machine -----------------------------------------------------------------------------

test("the view is known exactly when the gate verifies this token without a rival", () => {
  const other = { ...TOKEN, mint: OTHER_MINT };
  const pool = [launched(), launched(RIVAL), imported(), imported({ address: CREATOR, evidence: "mint:" + MINT }), launched(CREATOR, other)];
  const readings: readonly CreatorEvidenceReading[] = [
    BACKED, observed([]), { state: "unavailable" }, observed([verdict({ creator: RIVAL })]),
    observed([verdict(), verdict({ creator: RIVAL })]), observed([verdict()], [revocation()]), observed([verdict({ mint: OTHER_MINT })]),
    observed([verdict({ signedAt: NOW + 500 })]),
  ];
  const seen = new Set<string>();
  for (let chosen = 0; chosen < 2 ** pool.length; chosen += 1) {
    const reader = inMemory(pool.filter((_, at) => (chosen >> at) % 2 === 1));
    for (const evidence of readings) {
      for (const now of [NOW, END, NOW + DEFAULT_LABEL_TTL_SECONDS]) {
        for (const token of [TOKEN, other]) {
          const trust = reader.resolveCreator(token, evidence, now);
          const expected = trust.status !== "verified" ? unknownFor(trust.reason, token)
            : trust.conflictCount > 0 ? unknownFor("labels-conflict", token)
              : known(token, trust.creator.address, trust.creator.validUntil);
          assert.deepEqual(marketplaceCreatorLabel(token, reader, evidence, now), expected);
          seen.add(expected.reason ?? "known");
        }
      }
    }
  }
  assert.deepEqual([...seen].sort(), [
    "evidence-disagrees", "evidence-expired", "evidence-not-yet-valid", "evidence-revoked", "evidence-unavailable", "known",
    "label-without-network", "labels-conflict", "labels-contradict-evidence", "labels-disagree", "no-evidence", "no-label",
  ]);
});
