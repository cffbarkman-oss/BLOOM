/**
 * Fields that a claim holds and its creator never signed.
 * Synthetic: fixed test seeds, no real wallet, mint or network.
 *
 * The signed bytes do not show such a field, so the signature stays good. So anyone who passes a
 * claim on can add a link to it. These tests pin that the verifier and the signer both refuse, and
 * that a claim with no such field is judged as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { keypairFromSeed } from "@bark/txbuilder";
import {
  claimMessage, matchCreatorProof, signClaim, verifyClaim, type ClaimFailure, type CreatorClaim,
} from "../src/index.js";

type Unsigned = Omit<CreatorClaim, "signature">;

const NOW = 1_700_000_000;
const SIGNED_AT = NOW - 100;
const YEAR = 365 * 86_400;
const LINK = "https://example.invalid/not-signed";

function base58(bytes: Uint8Array): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let out = "";
  for (let num = BigInt("0x" + Buffer.from(bytes).toString("hex")); num > 0n; num /= 58n) {
    out = ALPHABET[Number(num % 58n)] + out;
  }
  return out;
}

const SEED = new Uint8Array(32).fill(41);
const CREATOR = base58(keypairFromSeed(SEED).publicKey);
const OTHER_CREATOR = base58(keypairFromSeed(new Uint8Array(32).fill(42)).publicKey);
const MINT = base58(new Uint8Array(32).fill(43));
const OTHER_MINT = base58(new Uint8Array(32).fill(44));
const PINNED = { now: NOW, expectedCreator: CREATOR };

const BARE: Unsigned = { version: 1, mint: MINT, creator: CREATOR, name: "Synthetic Hound", symbol: "HOUND", signedAt: SIGNED_AT };
const SITED: Unsigned = { ...BARE, website: "https://example.invalid/hound" };

const NOT_THIS_SEED = { name: "TypeError", message: "cannot sign: claim.creator is not the public key of this seed" };
const NOT_ALL_SIGNED = {
  name: "TypeError",
  message: "cannot sign: claim has a field other than version, mint, creator, name, symbol, website or signedAt",
};

/** The verifier is typed for honest callers. These cases hand it what a hostile one could. */
function verify(claim: unknown, options: unknown = PINNED): ReturnType<typeof verifyClaim> {
  return verifyClaim(claim as CreatorClaim, options as Parameters<typeof verifyClaim>[1]);
}
function accepts(claim: unknown, label: string): void {
  assert.deepEqual(verify(claim), { valid: true }, label);
}
function refuses(claim: unknown, reason: ClaimFailure, label: string, options: unknown = PINNED): void {
  assert.deepEqual(verify(claim, options), { valid: false, reason }, label);
}

const unreadable = (): never => {
  throw new Error("an unsigned field was read");
};

/** A copy of `claim` with one more own field. */
function withField(claim: object, name: PropertyKey, field: PropertyDescriptor): object {
  return Object.defineProperty({ ...claim }, name, { enumerable: true, ...field });
}

/** Every way in which an object can hold a field of its own. */
const OWN_FIELDS: Array<[label: string, name: string | symbol, field: PropertyDescriptor]> = [
  ["a link", "telegram", { value: LINK }],
  ["a field without a value", "telegram", { value: undefined }],
  ["a null field", "telegram", { value: null }],
  ["a getter", "telegram", { get: unreadable }],
  ["a hidden field", "telegram", { value: LINK, enumerable: false }],
  ["a hidden getter", "telegram", { get: unreadable, enumerable: false }],
  ["a symbol", Symbol("telegram"), { value: LINK }],
  ["a registered symbol", Symbol.for("name"), { value: LINK }],
  ["a hidden symbol", Symbol("telegram"), { value: LINK, enumerable: false }],
  ["an empty name", "", { value: LINK }],
  ["an index", "0", { value: LINK }],
  // Names close to a signed one. A page or a person could take them for it.
  ["another case", "Website", { value: LINK }],
  ["a trailing space", "website ", { value: LINK }],
  ["a Cyrillic letter", "websit\u0435", { value: LINK }],
  ["a second signature", "signatures", { value: LINK }],
  // Version 2 signs these three. Version 1 does not.
  ["the network", "network", { value: "solana-devnet" }],
  ["the genesis hash", "genesisHash", { value: MINT }],
  ["the end date", "expiresAt", { value: NOW + YEAR }],
  // Every object inherits these, so a check with `in` or a plain lookup would take them for known.
  ["a method name", "toString", { value: LINK }],
  ["the constructor", "constructor", { value: LINK }],
  ["an own __proto__", "__proto__", { value: { telegram: LINK } }],
];

test("a claim with exactly the signed fields verifies as before", () => {
  for (const unsigned of [BARE, SITED]) {
    const signed = signClaim(unsigned, SEED);
    const label = "website " + String(unsigned.website);
    accepts(signed, label);
    accepts(Object.freeze({ ...signed }), label + ", frozen");
    accepts(JSON.parse(JSON.stringify(signed)), label + ", published");
    accepts(Object.fromEntries(Object.entries(signed).reverse()), label + ", reversed");
    accepts(Object.assign(Object.create(null), signed), label + ", no prototype");
    accepts(Object.create(signed), label + ", every field inherited");
    accepts(withField(signed, "website", { value: unsigned.website }), label + ", named even when absent");
    accepts(withField(signed, "website", { value: unsigned.website, enumerable: false }), label + ", hidden");
  }

  // The methods of a class are not statements about the token.
  class Published {
    readonly version = 1;
    readonly mint = MINT;
    readonly creator = CREATOR;
    readonly name = BARE.name;
    readonly symbol = BARE.symbol;
    readonly signedAt = SIGNED_AT;
    readonly signature = signClaim(SITED, SEED).signature;
    get website(): string | undefined {
      return SITED.website;
    }
    describe(): string {
      return this.name;
    }
  }
  accepts(new Published(), "a class instance");
});

test("a claim with an own field that is not signed is refused, whatever kind it is", () => {
  for (const unsigned of [BARE, SITED]) {
    const signed = signClaim(unsigned, SEED);
    for (const [label, name, field] of OWN_FIELDS) {
      const claim = withField(signed, name, field);
      assert.ok(Reflect.ownKeys(claim).includes(name), label);
      // The bytes are those of the genuine claim. Only the check on the names can refuse this one.
      assert.deepEqual(claimMessage(claim as CreatorClaim), claimMessage(signed), label);
      refuses(claim, "unsigned-field", label);
      refuses(Object.freeze(claim), "unsigned-field", label + ", frozen");
    }
    accepts(signed, "the claim itself");
  }

  // One is enough, and its place among the signed fields does not matter.
  const signed = signClaim(SITED, SEED);
  const entries = Object.entries(signed);
  for (let at = 0; at <= entries.length; at += 1) {
    const claim = Object.fromEntries([...entries.slice(0, at), ["telegram", LINK], ...entries.slice(at)]);
    refuses(claim, "unsigned-field", "at place " + at);
  }
});

test("a field added to a published claim is refused, also when it lands on the prototype", () => {
  const text = JSON.stringify(signClaim(BARE, SEED));
  accepts(JSON.parse(text), "as published");
  refuses(JSON.parse(text.slice(0, -1) + ',"telegram":"' + LINK + '"}'), "unsigned-field", "one more field");

  // JSON.parse gives the claim an own field of this name. Object.assign then sets the prototype,
  // so the copy has no field of its own to find, and still a page can read the link from it.
  const parsed = JSON.parse(text.slice(0, -1) + ',"__proto__":{"telegram":"' + LINK + '"}}') as object;
  const copy = Object.assign({}, parsed) as { telegram?: unknown };
  assert.deepEqual(Reflect.ownKeys(copy), Object.keys(JSON.parse(text) as object));
  assert.equal(copy.telegram, LINK);
  refuses(parsed, "unsigned-field", "as parsed");
  refuses(copy, "unsigned-field", "as copied");

  // An inherited value of a signed field is read like an own one. The signature refuses it.
  const sited = Object.assign({}, JSON.parse(text.slice(0, -1) + ',"__proto__":{"website":"' + LINK + '"}}'));
  refuses(sited, "bad-signature", "a website on the prototype");
});

test("every older reason still comes first for a claim with an unsigned field", () => {
  const signed = signClaim(SITED, SEED);
  const sibling = signClaim({ ...SITED, name: "Another Hound" }, SEED);
  const FAULTS: Array<[reason: ClaimFailure, claim: object, options?: object]> = [
    ["missing-field", { ...signed, mint: "" }],
    ["missing-field", { ...signed, website: null }],
    ["missing-field", { ...signed, signature: undefined }],
    ["unsupported-version", { ...signed, version: 2 }],
    ["malformed-signature", { ...signed, signature: "short" }],
    ["invalid-clock", signed, { ...PINNED, now: NaN }],
    ["wrong-creator", signed, { ...PINNED, expectedCreator: OTHER_CREATOR }],
    ["bad-signature", { ...signed, signature: sibling.signature }],
    ["bad-signature", { ...signed, website: LINK }],
    // A key of small order, for which a signature proves nothing.
    ["bad-signature", { ...signed, creator: "1".repeat(32) }, { ...PINNED, expectedCreator: "1".repeat(32) }],
    ["future-dated", signed, { ...PINNED, now: SIGNED_AT - 61 }],
    ["expired", signed, { ...PINNED, now: SIGNED_AT + YEAR + 1 }],
    ["creator-unpinned", signed, { now: NOW }],
  ];
  // A new reason compiles only once this table lists it.
  const OLDER: { [Reason in Exclude<ClaimFailure, "unsigned-field">]: true } = {
    "bad-signature": true, "wrong-creator": true, "expired": true, "future-dated": true, "missing-field": true,
    "malformed-signature": true, "creator-unpinned": true, "unsupported-version": true, "invalid-clock": true,
  };
  assert.deepEqual([...new Set(FAULTS.map(([reason]) => reason))].sort(), Object.keys(OLDER).sort());
  for (const [reason, claim, options] of FAULTS) {
    refuses(claim, reason, reason + " alone", options);
    for (const [label, name, field] of OWN_FIELDS) {
      refuses(withField(claim, name, field), reason, reason + " with " + label, options);
    }
  }
});

test("signClaim refuses a claim with an own field that it would not sign", (t) => {
  for (const unsigned of [BARE, SITED]) {
    for (const [label, name, field] of OWN_FIELDS) {
      const claim = Object.freeze(withField(unsigned, name, field)) as Unsigned;
      const stringify = t.mock.method(JSON, "stringify");
      let returned: unknown = "nothing";
      assert.throws(() => {
        returned = signClaim(claim, SEED);
      }, NOT_ALL_SIGNED, label);
      const encoded = stringify.mock.callCount();
      stringify.mock.restore();
      assert.equal(returned, "nothing", label);
      assert.equal(encoded, 0, label + ": the message was made, so it could be signed");
    }

    // The same spy does see a claim that is signed.
    const stringify = t.mock.method(JSON, "stringify");
    const signed = signClaim(unsigned, SEED);
    const encoded = stringify.mock.callCount();
    stringify.mock.restore();
    assert.equal(encoded, 1);
    assert.deepEqual(Object.keys(signed).sort(), [...Object.keys(unsigned), "signature"].sort());
    accepts(signed, "the signer never makes a claim that the verifier refuses for its fields");

    // An older signature is no statement. It is replaced, as before.
    assert.deepEqual(signClaim({ ...unsigned, signature: "stale" } as Unsigned, SEED), signed);

    // An inherited field stays behind, because the signer always returns a new object.
    const heir = Object.assign(Object.create({ telegram: LINK }), unsigned) as Unsigned;
    assert.equal((heir as { telegram?: unknown }).telegram, LINK);
    const clean = signClaim(heir, SEED);
    assert.deepEqual(clean, signed);
    assert.equal((clean as { telegram?: unknown }).telegram, undefined);
  }

  // The older refusal comes first, so a wrong seed is still reported as one.
  const strange = { ...BARE, creator: OTHER_CREATOR, telegram: LINK };
  assert.throws(() => signClaim(strange, SEED), NOT_THIS_SEED);
});

test("matchCreatorProof judges a version 1 claim the same with and without an unsigned field", () => {
  const launch = {
    state: "observed",
    value: {
      network: "solana-devnet", genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", mint: MINT, creator: CREATOR,
    },
  } as const;
  const signed = signClaim(SITED, SEED);
  const elsewhere = signClaim({ ...SITED, mint: OTHER_MINT }, SEED);
  const CASES: Array<[claim: CreatorClaim, now: number, status: string, reason: string]> = [
    [signed, NOW, "unknown", "network-unbound"],
    [signed, SIGNED_AT - 61, "unknown", "network-unbound"],
    [signed, SIGNED_AT + YEAR + 1, "unknown", "network-unbound"],
    [elsewhere, NOW, "rejected", "wrong-subject"],
    // A forgery must not pass for a good claim with a field too many.
    [{ ...elsewhere, mint: MINT }, NOW, "rejected", "bad-signature"],
    [{ ...signed, name: "Copycat" }, NOW, "rejected", "bad-signature"],
  ];
  for (const [claim, now, status, reason] of CASES) {
    for (const value of [claim, { ...claim, telegram: LINK }, { ...claim, network: "solana-devnet" as const }]) {
      // The exact shape also shows that no field of the claim comes back.
      assert.deepEqual(
        matchCreatorProof({ state: "observed", value }, launch, now),
        { valid: false, status, reason },
        reason + " at " + now + " with " + Object.keys(value).length + " fields",
      );
    }
  }
});
