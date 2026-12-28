import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fc from "fast-check";
import {
  SOLVER_COMMITMENT_DOMAIN, SOLVER_COMMITMENT_VERSION, checkSolverCommitment, solverCommitmentDigest,
} from "../src/crosschain-solver-commitment.js";
import type {
  SolverCommitmentCheck, SolverCommitmentResult, SolverCommitmentTerms, SolverSignatureVerifier,
} from "../src/crosschain-solver-commitment.js";
import { quoteHash } from "../src/hash.js";
import { syntheticQuote } from "./fixtures/quote.synthetic.js";

// Synthetic parties, assets and signatures only. No provider, network, clock or key is used.
type Term = keyof SolverCommitmentTerms;
type Verified = Extract<SolverCommitmentResult, { readonly status: "verified" }>;

/** 2026-12-28T00:00:00Z, in both units. */
const EXPIRY_SECONDS = 1_798_416_000;
const EXPIRY_MS = 1_798_416_000_000;
const TWO_53 = 2n ** 53n;
const U256_MAX = 2n ** 256n - 1n;

/** Both amounts are odd and larger than 2^53. No float can hold them exactly. */
const terms = (): SolverCommitmentTerms => ({
  version: SOLVER_COMMITMENT_VERSION,
  domain: SOLVER_COMMITMENT_DOMAIN,
  solverId: "synthetic-solver",
  quoteHash: "0a".repeat(32),
  routeId: "synthetic-route",
  idempotencyKey: "synthetic-attempt-1",
  input: { asset: { chain: "synthetic-base", assetId: "synthetic-usdc-base", decimals: 6 }, units: TWO_53 + 1n },
  output: {
    asset: { chain: "synthetic-solana", assetId: "synthetic-usdc-solana", decimals: 9 }, units: 2n * TWO_53 + 1n,
  },
  recipient: "synthetic-recipient",
  expiryMs: EXPIRY_MS,
});
const TERMS = Object.keys(terms()) as Term[];

/** Stands in for a signature. It fits one solver and one digest. There is no key. */
const signatureOf = (solverId: string, digest: string) => ["synthetic-signature", solverId, digest].join("|");
const signed = (offered: SolverCommitmentTerms) =>
  ({ terms: offered, signature: signatureOf(offered.solverId, solverCommitmentDigest(offered)) });
const verifySynthetic: SolverSignatureVerifier = ({ solverId, digest, signature }) =>
  signature === signatureOf(solverId, digest);

/** A check that verifies, with any part replaced. The parts may break the types on purpose. */
function check(parts: Partial<Record<keyof SolverCommitmentCheck, unknown>> = {}): SolverCommitmentResult {
  return checkSolverCommitment({
    commitment: signed(terms()), quoteTerms: terms(), nowMs: EXPIRY_MS - 1, verifySignature: verifySynthetic, ...parts,
  } as SolverCommitmentCheck);
}

const refused = (reason: string, ...fields: string[]) => ({ status: "refused", reason, finality: "unknown", fields });
const unknown = (reason: string, ...fields: string[]) => ({ status: "unknown", reason, finality: "unknown", fields });

/** A copy of `base` with one leaf replaced, named by its dotted path. */
function withLeaf(base: SolverCommitmentTerms, path: string, value: unknown): SolverCommitmentTerms {
  const copy = structuredClone(base);
  const names = path.split(".");
  const leaf = names.pop() as string;
  const parent = names.reduce<Record<string, unknown>>(
    (at, name) => at[name] as Record<string, unknown>, copy as unknown as Record<string, unknown>);
  assert.ok(Object.hasOwn(parent, leaf), "no such leaf: " + path);
  parent[leaf] = value;
  return copy;
}

function leafPaths(value: unknown, path = ""): string[] {
  if (typeof value !== "object" || value === null) return [path];
  return Object.entries(value).flatMap(([name, child]) => leafPaths(child, path === "" ? name : path + "." + name));
}

/** The same data, with the keys of every object put in another order. */
function reordered(value: unknown, order: (names: string[]) => string[]): unknown {
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(order(Object.keys(value)).map(name =>
    [name, reordered((value as Record<string, unknown>)[name], order)]));
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function assertDeepFrozen(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  assert.ok(Object.isFrozen(value));
  Object.values(value).forEach(assertDeepFrozen);
}

/** One well-formed change per leaf. Version and domain have no second well-formed value. */
const CHANGES: readonly (readonly [path: string, value: unknown])[] = [
  ["version", 2],
  ["domain", "bark.quote.another-message"],
  ["solverId", "synthetic-solver-2"],
  ["quoteHash", "0b" + "0a".repeat(31)],
  ["routeId", "synthetic-route-2"],
  ["idempotencyKey", "synthetic-attempt-2"],
  ["input.asset.chain", "synthetic-base-testnet"],
  ["input.asset.assetId", "synthetic-usdt-base"],
  ["input.asset.decimals", 7],
  ["input.units", TWO_53],
  ["output.asset.chain", "synthetic-solana-devnet"],
  ["output.asset.assetId", "synthetic-usdt-solana"],
  ["output.asset.decimals", 8],
  ["output.units", 2n * TWO_53],
  ["recipient", "synthetic-recipient-2"],
  ["expiryMs", EXPIRY_MS + 1],
];
const termOf = (path: string) => path.split(".")[0] as Term;
const isFixed = (path: string) => path === "version" || path === "domain";

describe("the digest", () => {
  test("is SHA-256 over the canonical text, which any solver can rebuild", () => {
    // Written by hand: sorted keys, no spaces, and the amounts as decimal strings.
    const text = '{"domain":"bark.quote.crosschain-solver-commitment","expiryMs":1798416000000,' +
      '"idempotencyKey":"synthetic-attempt-1",' +
      '"input":{"asset":{"assetId":"synthetic-usdc-base","chain":"synthetic-base","decimals":6},"units":"9007199254740993"},' +
      '"output":{"asset":{"assetId":"synthetic-usdc-solana","chain":"synthetic-solana","decimals":9},' +
      '"units":"18014398509481985"},' +
      '"quoteHash":"' + "0a".repeat(32) + '","recipient":"synthetic-recipient","routeId":"synthetic-route",' +
      '"solverId":"synthetic-solver","version":1}';
    assert.equal(solverCommitmentDigest(terms()), createHash("sha256").update(text, "utf8").digest("hex"));
    // Computed from the same text outside Node, with Python hashlib.
    assert.equal(solverCommitmentDigest(terms()), "8d7084f5db6f0510e30cea3942ef4194509325f7c5982be4649297bb1a3acf40");
    // JSON text carries the amounts as strings, and the digest is the same.
    assert.equal(solverCommitmentDigest(JSON.parse(text) as SolverCommitmentTerms), solverCommitmentDigest(terms()));
  });

  test("does not depend on key order, and neither does the check", () => {
    const base = solverCommitmentDigest(terms());
    const reversed = reordered(terms(), names => [...names].reverse()) as SolverCommitmentTerms;
    assert.notDeepEqual(Object.keys(reversed), TERMS);
    assert.equal(solverCommitmentDigest(reversed), base);
    const result = check({ commitment: signed(reversed) });
    assert.equal(result.status, "verified");
    assert.equal((result as Verified).digest, base);

    fc.assert(fc.property(fc.infiniteStream(fc.nat(1_000)), ranks => {
      const shuffled = reordered(terms(), names => names
        .map(name => ({ name, rank: ranks.next().value as number }))
        .sort((a, b) => a.rank - b.rank).map(({ name }) => name)) as SolverCommitmentTerms;
      assert.equal(solverCommitmentDigest(shuffled), base);
      assert.equal(check({ commitment: signed(shuffled) }).status, "verified");
      assert.equal(check({ quoteTerms: shuffled }).status, "verified");
    }), { seed: 1818, numRuns: 100 });
  });

  test("keeps the terms apart: text moved from one to the next is another promise", () => {
    const pair = (solverId: string, routeId: string) => solverCommitmentDigest({ ...terms(), solverId, routeId });
    assert.notEqual(pair("ab", "c"), pair("a", "bc"));
    assert.notEqual(pair('a","version":1', "b"), pair("a", "b"));
    const { input, output } = terms();
    const swapped = { ...terms(), input: output, output: input };
    assert.notEqual(solverCommitmentDigest(swapped), solverCommitmentDigest(terms()));
    assert.deepEqual(check({ commitment: signed(swapped) }), refused("term-mismatch", "input", "output"));
  });
});

describe("every term binds", () => {
  test("the table below changes every leaf of the terms once", () => {
    assert.deepEqual(CHANGES.map(([path]) => path), leafPaths(terms()));
    const digests = [terms(), ...CHANGES.map(([path, value]) => withLeaf(terms(), path, value))].map(solverCommitmentDigest);
    assert.equal(new Set(digests).size, CHANGES.length + 1, "all digests differ from the original and from each other");
  });

  for (const [path, value] of CHANGES) {
    test(path + ": a change gives another digest and is refused", () => {
      const changed = withLeaf(terms(), path, value);
      assert.notEqual(solverCommitmentDigest(changed), solverCommitmentDigest(terms()));
      // The solver really signed the changed terms. Nobody may even look at that signature.
      const neverAsked = () => assert.fail("the verifier was asked about refused terms");
      const reason = isFixed(path) ? "malformed" : "term-mismatch";
      assert.deepEqual(check({ commitment: signed(changed), verifySignature: neverAsked }), refused(reason, termOf(path)));
      // The same difference on Bark's side.
      assert.deepEqual(check({ quoteTerms: changed, verifySignature: neverAsked }),
        isFixed(path) ? unknown("quote-malformed", path) : refused("term-mismatch", termOf(path)));
    });

    test(path + ": the old signature does not fit the changed terms", () => {
      // Both sides agree on the new terms here. Only the signature can stop it.
      const changed = withLeaf(terms(), path, value);
      const result = check({ commitment: { terms: changed, signature: signed(terms()).signature }, quoteTerms: changed });
      assert.deepEqual(result, isFixed(path) ? refused("malformed", path) : refused("signature-invalid", "signature"));
    });
  }

  test("a commitment to one quote does not carry over to an edited quote", () => {
    const quote = syntheticQuote();
    const edited = { ...quote, recoveryConditions: "Edited after the solver signed" };
    const committed = { ...terms(), quoteHash: quoteHash(quote) };
    assert.equal(check({ commitment: signed(committed), quoteTerms: committed }).status, "verified");
    // No other term shows this edit. Only the hash of the whole quote does.
    assert.deepEqual(check({ commitment: signed(committed), quoteTerms: { ...committed, quoteHash: quoteHash(edited) } }),
      refused("term-mismatch", "quoteHash"));
  });

  test("all differing terms are named, in the order of the terms", () => {
    const wellFormed = CHANGES.filter(([path]) => !isFixed(path));
    const changed = wellFormed.reduce((at, [path, value]) => withLeaf(at, path, value), terms());
    assert.deepEqual(check({ commitment: signed(changed) }), refused("term-mismatch", ...TERMS.slice(2)));
  });
});

describe("a verified commitment", () => {
  test("claims optimistic_prefunded and nothing stronger", () => {
    const result = check() as Verified;
    assert.deepEqual(result, {
      status: "verified", reason: "signature-valid", finality: "optimistic_prefunded",
      digest: solverCommitmentDigest(terms()), terms: terms(),
    });
    // @ts-expect-error The type has no room for a stronger claim.
    const stronger: Verified["finality"] = "finalized";
    assert.notEqual(result.finality, stronger);
  });

  test("the verifier gets the solver, digest and signature once and cannot change them", () => {
    const calls: unknown[][] = [];
    const commitment = signed(terms());
    const result = check({ commitment, verifySignature: (...args: unknown[]) => calls.push(args) > 0 });
    assert.equal(result.status, "verified");
    assert.deepEqual(calls, [[
      { solverId: "synthetic-solver", digest: solverCommitmentDigest(terms()), signature: commitment.signature },
    ]]);
    assertDeepFrozen(calls[0][0]);
  });
});

describe("amounts above 2^53", () => {
  test("one unit of difference counts, where a float sees none", () => {
    assert.equal(Number(TWO_53), Number(TWO_53 + 1n), "the two amounts are equal as floats");
    for (const side of ["input", "output"] as const) {
      for (const units of [TWO_53 + 1n, 2n ** 64n - 1n, U256_MAX]) {
        const exact = withLeaf(terms(), side + ".units", units);
        const less = withLeaf(terms(), side + ".units", units - 1n);
        assert.notEqual(solverCommitmentDigest(exact), solverCommitmentDigest(less));
        assert.deepEqual(check({ commitment: signed(less), quoteTerms: exact }), refused("term-mismatch", side));
        const result = check({ commitment: signed(exact), quoteTerms: exact }) as Verified;
        assert.equal(result.status, "verified");
        assert.equal(result.terms[side].units, units);
      }
    }
  });

  test("a decimal string is refused, although it gives the digest of the bigint", () => {
    const text = withLeaf(terms(), "input.units", "9007199254740993");
    assert.equal(solverCommitmentDigest(text), solverCommitmentDigest(terms()));
    assert.deepEqual(check({ commitment: signed(text) }), refused("malformed", "input"));
    assert.deepEqual(check({ quoteTerms: text }), unknown("quote-malformed", "input"));
  });
});

describe("expiry", () => {
  test("the deadline itself is too late, even with a valid signature", () => {
    assert.equal(check({ nowMs: EXPIRY_MS - 1 }).status, "verified");
    for (const nowMs of [EXPIRY_MS, EXPIRY_MS + 1, EXPIRY_MS * 2]) {
      for (const verifySignature of [verifySynthetic, () => true, () => assert.fail("asked too late"), undefined]) {
        assert.deepEqual(check({ nowMs, verifySignature }), refused("expired", "expiryMs"));
      }
    }
  });

  test("only the given time counts, never the clock of the host", () => {
    // The first deadline passed in January 1978. The second lies in the year 9999, far ahead.
    for (const expiryMs of [253_402_300_801, 253_402_300_799_999]) {
      const agreed = { ...terms(), expiryMs };
      const at = (nowMs: number) => check({ commitment: signed(agreed), quoteTerms: agreed, nowMs });
      assert.equal(at(expiryMs - 1).status, "verified");
      assert.deepEqual(at(expiryMs), refused("expired", "expiryMs"));
    }
  });

  test("no usable time gives unknown, never verified", () => {
    const neverAsked = () => assert.fail("the verifier was asked without a clock reading");
    for (const nowMs of [
      "unknown", undefined, null, Number.NaN, Number.NEGATIVE_INFINITY, 0, -1, EXPIRY_SECONDS, EXPIRY_MS - 0.5,
      EXPIRY_MS * 1_000, BigInt(EXPIRY_MS - 1), String(EXPIRY_MS - 1), new Date(EXPIRY_MS - 1),
    ]) {
      assert.deepEqual(check({ nowMs, verifySignature: neverAsked }), unknown("clock-unknown"));
    }
  });
});

describe("the verifier", () => {
  test("a missing verifier gives unknown", () => {
    for (const verifySignature of [undefined, null, true, "verified", {}, { verifySignature: () => true }]) {
      assert.deepEqual(check({ verifySignature }), unknown("verifier-missing"));
    }
    const { verifySignature: _omitted, ...rest } =
      { commitment: signed(terms()), quoteTerms: terms(), nowMs: EXPIRY_MS - 1, verifySignature: verifySynthetic };
    assert.deepEqual(checkSolverCommitment(rest), unknown("verifier-missing"));
  });

  test("a throwing verifier gives unknown, whatever it throws, and its text stays out", () => {
    for (const thrown of [new Error("private detail"), new RangeError("x"), "true", true, undefined, null, { valid: true }]) {
      assert.deepEqual(check({ verifySignature: () => { throw thrown; } }), unknown("verifier-failed"));
    }
    class Unbound {
      #trusted = true;
      verify() { return this.#trusted; }
    }
    assert.deepEqual(check({ verifySignature: new Unbound().verify }), unknown("verifier-failed"));
  });

  test("an answer that is not a boolean gives unknown, even a truthy one", () => {
    for (const answer of [
      undefined, null, 1, 0, "true", "", 1n, {}, [], Object(true), { valid: true }, Promise.resolve(true), () => true,
    ]) {
      assert.deepEqual(check({ verifySignature: () => answer }), unknown("verifier-answer-malformed"));
    }
  });

  test("false refuses, and so does a signature of another solver or over another digest", () => {
    assert.deepEqual(check({ verifySignature: () => false }), refused("signature-invalid", "signature"));
    const digest = solverCommitmentDigest(terms());
    for (const signature of [
      signatureOf("synthetic-solver-2", digest), signatureOf("synthetic-solver", "0b".repeat(32)),
    ]) {
      assert.deepEqual(check({ commitment: { terms: terms(), signature } }), refused("signature-invalid", "signature"));
    }
  });
});

const BAD_TEXT = [undefined, null, "", " \t\n", 7, 7n, true, ["synthetic"], Object("synthetic"), "\ud800", "a\udc00b"];
const BAD_ASSETS = [
  undefined, null, "synthetic", {}, { chain: "c", assetId: "a" }, { chain: "c", decimals: 6 }, { assetId: "a", decimals: 6 },
  { chain: "", assetId: "a", decimals: 6 }, { chain: "c", assetId: " ", decimals: 6 },
  { chain: "c", assetId: "\udfff", decimals: 6 },
  ...[undefined, -1, 6.5, Number.NaN, Infinity, 2 ** 53, "6", 6n].map(decimals => ({ chain: "c", assetId: "a", decimals })),
  { chain: "c", assetId: "a", decimals: 6, symbol: "USDC" }, { chain: "c", assetId: "a", decimals: 6, [Symbol("note")]: 1 },
];
const { asset: GOOD_ASSET } = terms().input;
const BAD_AMOUNTS = [
  undefined, null, 5n, "5", [], {}, { units: 5n }, { asset: GOOD_ASSET },
  ...[undefined, null, 0n, -1n, 5, "5", Object(5n)].map(units => ({ asset: GOOD_ASSET, units })),
  ...BAD_ASSETS.map(asset => ({ asset, units: 5n })),
  { asset: GOOD_ASSET, units: 5n, approximate: true },
];
const BAD_VALUES: Readonly<Record<Term, readonly unknown[]>> = {
  version: [undefined, null, 0, 2, 1n, "1", true],
  domain: [undefined, null, "", SOLVER_COMMITMENT_DOMAIN + " ", SOLVER_COMMITMENT_DOMAIN.toUpperCase()],
  solverId: BAD_TEXT,
  quoteHash: [
    ...BAD_TEXT, "0A".repeat(32), "0x" + "0a".repeat(31), "0a".repeat(31), "0a".repeat(33), "0g".repeat(32),
    "0a".repeat(32) + "\n",
  ],
  routeId: BAD_TEXT,
  idempotencyKey: BAD_TEXT,
  input: BAD_AMOUNTS,
  output: BAD_AMOUNTS,
  recipient: BAD_TEXT,
  expiryMs: [
    undefined, null, 0, -1, Number.NaN, Infinity, EXPIRY_SECONDS, EXPIRY_MS + 0.5, EXPIRY_MS * 1_000, BigInt(EXPIRY_MS),
    String(EXPIRY_MS), new Date(EXPIRY_MS),
  ],
};

describe("malformed data", () => {
  // The verifier always agrees, so only the reading of the data can stop these.
  const yes = () => true;
  const offer = (value: unknown) => check({ commitment: { terms: value, signature: "synthetic" }, verifySignature: yes });
  const quote = (value: unknown) => check({ quoteTerms: value, verifySignature: yes });
  for (const name of TERMS) {
    test(name + ": a bad value is refused from the solver and unknown from the quote", () => {
      const { [name]: _removed, ...without } = terms();
      for (const bad of [without, ...BAD_VALUES[name].map(value => ({ ...terms(), [name]: value }))]) {
        assert.deepEqual(offer(bad), refused("malformed", name));
        assert.deepEqual(quote(bad), unknown("quote-malformed", name));
        // Agreeing on a bad value does not make it good.
        assert.deepEqual(check({ commitment: { terms: bad, signature: "synthetic" }, quoteTerms: bad, verifySignature: yes }),
          refused("malformed", name));
      }
    });
  }

  test("a field that is not a term is refused, never dropped", () => {
    for (const extra of [{ onlyIf: "price holds" }, { [Symbol("note")]: 1 }, { Version: 1 }]) {
      const more = { ...terms(), ...extra };
      assert.deepEqual(offer(more), refused("malformed", "terms"));
      assert.deepEqual(quote(more), unknown("quote-malformed", "terms"));
    }
    const hidden = Object.defineProperty({ ...terms() }, "onlyIf", { value: "price holds", enumerable: false });
    assert.deepEqual(offer(hidden), refused("malformed", "terms"));
  });

  test("an inherited term does not count", () => {
    const { recipient, ...own } = terms();
    const heir = Object.assign(Object.create({ recipient }) as object, own);
    assert.equal((heir as SolverCommitmentTerms).recipient, recipient);
    assert.deepEqual(offer(heir), refused("malformed", "recipient"));
  });

  test("a missing signature is refused, and all faults are listed", () => {
    for (const signature of [...BAD_TEXT, new Uint8Array(64)]) {
      const commitment = { terms: terms(), signature };
      assert.deepEqual(check({ commitment, verifySignature: yes }), refused("malformed", "signature"));
    }
    const twoFaults = { ...terms(), expiryMs: 0, solverId: "" };
    assert.deepEqual(check({ commitment: { terms: twoFaults } }), refused("malformed", "solverId", "expiryMs", "signature"));
  });

  test("a value that is no commitment at all gives a status, never an exception", () => {
    for (const nothing of [undefined, null, 7, "terms", true, [], () => true]) {
      const whole = checkSolverCommitment(nothing as unknown as SolverCommitmentCheck);
      assert.deepEqual(whole, refused("malformed", "terms", "signature"));
      assert.deepEqual(check({ commitment: nothing }), refused("malformed", "terms", "signature"));
      assert.deepEqual(offer(nothing), refused("malformed", "terms"));
      assert.deepEqual(quote(nothing), unknown("quote-malformed", "terms"));
    }
  });
});

describe("the documented order", () => {
  test("repairing one fault at a time reveals the next reason", () => {
    // Each step repairs the fault that the step before it reported, and nothing else.
    const parts: Partial<Record<keyof SolverCommitmentCheck, unknown>> = {
      commitment: null, quoteTerms: null, nowMs: "unknown", verifySignature: undefined,
    };
    for (const [repair, expected] of [
      [{}, refused("malformed", "terms", "signature")],
      [{ commitment: signed(terms()) }, unknown("quote-malformed", "terms")],
      [{ quoteTerms: { ...terms(), routeId: "synthetic-route-2" } }, refused("term-mismatch", "routeId")],
      [{ quoteTerms: terms() }, unknown("clock-unknown")],
      [{ nowMs: EXPIRY_MS }, refused("expired", "expiryMs")],
      [{ nowMs: EXPIRY_MS - 1 }, unknown("verifier-missing")],
      [{ verifySignature: () => { throw new Error("synthetic"); } }, unknown("verifier-failed")],
      [{ verifySignature: () => "true" }, unknown("verifier-answer-malformed")],
      [{ verifySignature: () => false }, refused("signature-invalid", "signature")],
    ] as const) {
      const result = check(Object.assign(parts, repair));
      assert.deepEqual(result, expected);
      assertDeepFrozen(result);
    }
    assert.equal(check(Object.assign(parts, { verifySignature: verifySynthetic })).status, "verified");
  });
});

describe("the result is a frozen copy", () => {
  test("frozen input is fine, and a later change of the input changes nothing", () => {
    assert.equal(check({ commitment: deepFreeze(signed(terms())), quoteTerms: deepFreeze(terms()) }).status, "verified");
    const offered = structuredClone(terms()) as { recipient: string; output: { units: bigint } };
    const commitment = signed(offered as unknown as SolverCommitmentTerms);
    const result = check({
      commitment,
      // The verifier itself changes the message after the comparison and before the result.
      verifySignature: () => {
        offered.recipient = "synthetic-thief";
        offered.output.units = 1n;
        return true;
      },
    }) as Verified;
    offered.recipient = "synthetic-thief-2";
    assertDeepFrozen(result);
    assert.deepEqual(result.terms, terms());
    assert.equal(result.digest, solverCommitmentDigest(terms()));
  });

  test("each field is read only once, so a second answer has no effect", () => {
    const reads: string[] = [];
    /** Every leaf answers with `first` once, and with `later` on every other read. */
    function shifting(first: object, later: object, path: string): object {
      return Object.defineProperties({}, Object.fromEntries(Object.keys(first).map(name => {
        const at = path + "." + name;
        const [now, next] = [first, later].map(side => (side as Record<string, unknown>)[name]);
        const nested = typeof now === "object" && now !== null ? shifting(now, next as object, at) : undefined;
        return [name, {
          enumerable: true,
          get() {
            const seen = reads.includes(at);
            reads.push(at);
            return nested ?? (seen ? next : now);
          },
        }];
      })));
    }
    const other = CHANGES.reduce((at, [path, value]) => withLeaf(at, path, value), terms());
    const first = { commitment: signed(terms()), quoteTerms: terms(), nowMs: EXPIRY_MS - 1, verifySignature: verifySynthetic };
    const later = {
      commitment: { terms: other, signature: "synthetic" }, quoteTerms: other, nowMs: EXPIRY_MS, verifySignature: () => false,
    };
    const result = checkSolverCommitment(shifting(first, later, "") as SolverCommitmentCheck) as Verified;
    assert.equal(result.status, "verified");
    assert.deepEqual(result.terms, terms());
    assert.equal(new Set(reads).size, reads.length, "a field was read twice");
    assert.deepEqual(reads.filter(at => at.startsWith(".commitment.terms.")).length, 20, "all 16 leaves and 4 inner objects");
  });

  test("an error from the caller's own getter comes through unchanged", () => {
    const failure = new Error("synthetic getter failure");
    const offered = Object.defineProperty({ ...terms() }, "recipient", { enumerable: true, get() { throw failure; } });
    assert.throws(() => check({ commitment: { terms: offered, signature: "synthetic" } }), error => error === failure);
  });
});

describe("property: agreement with an independent rule", () => {
  test("only equal terms, time left and a true answer verify", () => {
    const wellFormed = CHANGES.filter(([path]) => !isFixed(path));
    const verifiers = [
      ["verifier-missing", undefined],
      ["verifier-failed", () => { throw new Error("synthetic"); }],
      ["verifier-answer-malformed", () => 1],
      ["signature-invalid", () => false],
      ["signature-valid", verifySynthetic],
    ] as const;
    // Which leaves are changed on one side. About half of the sides change none.
    const changedLeaves = fc.option(
      fc.subarray(wellFormed.map((_, index) => index), { minLength: 1, maxLength: 3 }), { nil: [] as number[], freq: 2 });
    const build = (indexes: readonly number[]) =>
      indexes.reduce((at, index) => withLeaf(at, ...wellFormed[index]), terms());
    const tally: Record<string, number> = {};
    fc.assert(fc.property(changedLeaves, changedLeaves, fc.boolean(), fc.integer({ min: -2, max: 1 }), fc.nat(4),
      (offeredLeaves, otherLeaves, same, offset, which) => {
        const quotedLeaves = same ? offeredLeaves : otherLeaves;
        const offered = build(offeredLeaves);
        const quoted = build(quotedLeaves);
        const [answer, verifySignature] = verifiers[which];
        const nowMs = offered.expiryMs + offset;
        const result = check({ commitment: signed(offered), quoteTerms: quoted, nowMs, verifySignature });
        tally[result.reason] = (tally[result.reason] ?? 0) + 1;

        // The oracle knows only which leaves were changed. It reads neither the terms nor the digests.
        const unequal = wellFormed.map(([path]) => termOf(path))
          .filter((_, index) => offeredLeaves.includes(index) !== quotedLeaves.includes(index));
        assert.equal(solverCommitmentDigest(offered) === solverCommitmentDigest(quoted), unequal.length === 0);
        assert.equal(result.finality, result.status === "verified" ? "optimistic_prefunded" : "unknown");
        if (unequal.length > 0) assert.deepEqual(result, refused("term-mismatch", ...new Set(unequal)));
        else if (offset >= 0) assert.deepEqual(result, refused("expired", "expiryMs"));
        else if (answer === "signature-valid") {
          assert.deepEqual(result, {
            status: "verified", reason: answer, finality: "optimistic_prefunded",
            digest: solverCommitmentDigest(offered), terms: offered,
          });
        } else if (answer === "signature-invalid") assert.deepEqual(result, refused(answer, "signature"));
        else assert.deepEqual(result, unknown(answer));
      },
    ), { seed: 1818, numRuns: 2_000 });
    for (const reason of ["term-mismatch", "expired", ...verifiers.map(([name]) => name)]) {
      assert.ok(tally[reason] >= 50, "too few cases of " + reason + ": " + JSON.stringify(tally));
    }
  });
});
