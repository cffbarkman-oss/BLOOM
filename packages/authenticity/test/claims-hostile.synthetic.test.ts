/**
 * Hostile matrix for `verifyClaim`. Synthetic: fixed test seeds, no real wallet or mint.
 *
 * Each case changes one thing in a claim made by `signClaim`. The verifier gets the right
 * creator pin unless the case is about the pin. With no pin, every claim is refused as
 * "creator-unpinned". That hides a broken check. So the untouched claim is shown to verify
 * first. Each refusal is pinned to its exact reason.
 *
 * `signClaim` signs only for the creator its seed belongs to. A forger does not use it, so claims
 * it would refuse are signed here with the bare keypair over the same bytes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { keypairFromSeed } from "@bark/txbuilder";
import { claimMessage, signClaim, verifyClaim, type ClaimFailure, type CreatorClaim } from "../src/claims.js";

type Unsigned = Omit<CreatorClaim, "signature">;

const NOW = 1_700_000_000;
const SIGNED_AT = NOW - 100;
const YEAR = 365 * 86_400;
const SIGNER_SEED = new Uint8Array(32).fill(42);
const STRANGER_SEED = new Uint8Array(32).fill(43);
const SIGNER = keypairFromSeed(SIGNER_SEED);
const STRANGER = keypairFromSeed(STRANGER_SEED);

function base58(bytes: Uint8Array): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  let out = "";
  for (let num = BigInt("0x0" + Buffer.from(bytes).toString("hex")); num > 0n; num /= 58n) {
    out = ALPHABET[Number(num % 58n)] + out;
  }
  return "1".repeat(zeros) + out;
}

const CREATOR = base58(SIGNER.publicKey);
const OTHER_CREATOR = base58(STRANGER.publicKey);
const MINT = base58(new Uint8Array(32).fill(44));
const WEBSITE = "https://example.invalid";

const UNSIGNED: Required<Unsigned> = {
  version: 1,
  mint: MINT,
  creator: CREATOR,
  name: "Bonk",
  symbol: "BONK",
  website: WEBSITE,
  signedAt: SIGNED_AT,
};
const SIGNED = signClaim(UNSIGNED, SIGNER_SEED);
const PINNED = { now: NOW, expectedCreator: CREATOR };
/** The two refusals of `signClaim`. */
const NOT_A_KEY = { name: "TypeError", message: "cannot sign: claim.creator is not a base58 public key" };
const NOT_THIS_SEED = { name: "TypeError", message: "cannot sign: claim.creator is not the public key of this seed" };

/** The verifier is typed for honest callers. These cases hand it what a hostile one could. */
function verify(claim: unknown, options: unknown = PINNED): ReturnType<typeof verifyClaim> {
  return verifyClaim(claim as CreatorClaim, options as Parameters<typeof verifyClaim>[1]);
}

function refuses(claim: unknown, reason: ClaimFailure, options: unknown = PINNED, label?: string): void {
  assert.deepEqual(verify(claim, options), { valid: false, reason }, label);
}

function withSignature(bytes: Uint8Array): CreatorClaim {
  return { ...SIGNED, signature: Buffer.from(bytes).toString("base64") };
}

/** Signs any claim with any key, as a forger can. `signClaim` refuses to. */
function forge(unsigned: Unsigned, signer: typeof SIGNER): CreatorClaim {
  return { ...unsigned, signature: Buffer.from(signer.sign(claimMessage(unsigned))).toString("base64") };
}

function flipLastBit(text: string): string {
  return text.slice(0, -1) + String.fromCharCode(text.charCodeAt(text.length - 1) ^ 1);
}

test("control: the untouched claim verifies, with and without a website", () => {
  assert.deepEqual(verify(SIGNED), { valid: true });
  const { website: _website, ...bare } = UNSIGNED;
  assert.deepEqual(verify(signClaim(bare, SIGNER_SEED)), { valid: true });
});

test("changing any one signed field is refused", async (t) => {
  // One change for each field of the signed input. A new claim field fails to compile until listed.
  const CHANGED: { [Field in keyof Unsigned]-?: { value: unknown; reason: ClaimFailure } } = {
    version: { value: 2, reason: "unsupported-version" },
    mint: { value: flipLastBit(MINT), reason: "bad-signature" },
    creator: { value: OTHER_CREATOR, reason: "wrong-creator" },
    name: { value: flipLastBit(UNSIGNED.name), reason: "bad-signature" },
    symbol: { value: flipLastBit(UNSIGNED.symbol), reason: "bad-signature" },
    website: { value: flipLastBit(WEBSITE), reason: "bad-signature" },
    signedAt: { value: SIGNED_AT ^ 1, reason: "bad-signature" },
  };
  // The signed bytes hold the domain prefix, then these fields.
  const signedParts = JSON.parse(new TextDecoder().decode(claimMessage(UNSIGNED))) as unknown[];
  assert.equal(signedParts.length, 1 + Object.keys(CHANGED).length);

  for (const [field, { value, reason }] of Object.entries(CHANGED)) {
    await t.test(field, () => {
      const tampered = { ...SIGNED, [field]: value };
      assert.notDeepEqual(claimMessage(tampered), claimMessage(SIGNED), "the change must reach the signed bytes");
      refuses(tampered, reason);
    });
  }

  await t.test("creator, with the pin moved to match", () => {
    // The pin alone must not carry the check: the signature covers the creator too.
    refuses({ ...SIGNED, creator: OTHER_CREATOR }, "bad-signature", { now: NOW, expectedCreator: OTHER_CREATOR });
  });

  await t.test("version, relabelled from a signed 2 to 1", () => {
    const later = signClaim({ ...UNSIGNED, version: 2 as never }, SIGNER_SEED);
    refuses({ ...later, version: 1 }, "bad-signature");
  });

  await t.test("website, removed or swapped for an empty one", () => {
    const { website: _website, ...removed } = SIGNED;
    refuses(removed, "bad-signature");
    refuses({ ...SIGNED, website: "" }, "bad-signature");
    const bare = signClaim(removed, SIGNER_SEED);
    refuses({ ...bare, website: "" }, "bad-signature");
  });

  await t.test("website, set to null where none was signed", () => {
    const { website: _website, ...unsigned } = UNSIGNED;
    const bare = signClaim(unsigned, SIGNER_SEED);
    const nulled = { ...bare, website: null };
    // Both sign the same bytes, so only the type check can tell them apart.
    assert.deepEqual(claimMessage(nulled as never), claimMessage(bare));
    refuses(nulled, "missing-field");
  });
});

test("text that only looks like the signed text is refused", async (t) => {
  const LOOKALIKES: Array<[string, Partial<Unsigned>]> = [
    ["a Cyrillic letter for the Latin o", { name: "B\u043Enk" }],
    ["a change of letter case", { name: "bonk" }],
    ["a trailing space", { name: "Bonk " }],
    ["a zero-width space", { name: "Bonk\u200B" }],
    ["a trailing NUL", { name: "Bonk\u0000" }],
    ["letters moved across the name and symbol boundary", { name: "Bon", symbol: "kBONK" }],
    ["name and symbol swapped", { name: "BONK", symbol: "Bonk" }],
  ];
  for (const [label, change] of LOOKALIKES) {
    await t.test(label, () => refuses({ ...SIGNED, ...change }, "bad-signature"));
  }

  await t.test("the decomposed form of a composed accent", () => {
    const composed = signClaim({ ...UNSIGNED, name: "Caf\u00E9" }, SIGNER_SEED);
    assert.deepEqual(verify(composed), { valid: true });
    refuses({ ...composed, name: "Cafe\u0301" }, "bad-signature");
  });

  await t.test("another lone surrogate or the replacement character", () => {
    // Plain UTF-8 writes every lone surrogate as U+FFFD. The JSON escape keeps them apart.
    assert.deepEqual(new TextEncoder().encode("A\uD800"), new TextEncoder().encode("A\uFFFD"));
    const lone = signClaim({ ...UNSIGNED, name: "A\uD800" }, SIGNER_SEED);
    assert.deepEqual(verify(lone), { valid: true });
    for (const name of ["A\uD801", "A\uDFFF", "A\uFFFD"]) {
      refuses({ ...lone, name }, "bad-signature", PINNED, JSON.stringify(name));
    }
  });
});

test("a signature that is not exactly the creator's is refused", async (t) => {
  const signature = Buffer.from(SIGNED.signature, "base64");

  await t.test("any single bit flipped", () => {
    assert.equal(signature.length, 64);
    for (let bit = 0; bit < signature.length * 8; bit += 1) {
      const flipped = Uint8Array.from(signature);
      flipped[bit >> 3] = (flipped[bit >> 3] as number) ^ (1 << (bit & 7));
      refuses(withSignature(flipped), "bad-signature", PINNED, "bit " + bit);
    }
  });

  await t.test("the malleable twin with the group order added to S", () => {
    // RFC 8032 requires S below the group order L. A lax verifier takes S + L as well.
    const L = 2n ** 252n + 27742317777372353535851937790883648493n;
    const s = BigInt("0x" + Buffer.from(signature.subarray(32)).reverse().toString("hex"));
    assert.ok(s < L);
    const twin = Buffer.from((s + L).toString(16).padStart(64, "0"), "hex").reverse();
    refuses(withSignature(Buffer.concat([signature.subarray(0, 32), twin])), "bad-signature");
  });

  await t.test("moved from another claim by the same creator", () => {
    const sibling = signClaim({ ...UNSIGNED, mint: flipLastBit(MINT) }, SIGNER_SEED);
    assert.deepEqual(verify(sibling), { valid: true });
    refuses({ ...SIGNED, signature: sibling.signature }, "bad-signature");
  });

  await t.test("made by another wallet over the same bytes", () => {
    assert.throws(() => signClaim(UNSIGNED, STRANGER_SEED), NOT_THIS_SEED);
    refuses(forge(UNSIGNED, STRANGER), "bad-signature");
  });

  await t.test("made over the same fields under another domain prefix", () => {
    const fields = [1, MINT, CREATOR, UNSIGNED.name, UNSIGNED.symbol, WEBSITE, SIGNED_AT];
    const under = (prefix: string[]): CreatorClaim =>
      withSignature(SIGNER.sign(new TextEncoder().encode(JSON.stringify([...prefix, ...fields]))));
    // The right prefix verifies here, so the prefix causes each refusal.
    assert.deepEqual(verify(under(["bark-claim:v1"])), { valid: true });
    for (const prefix of [[], ["bark-claim:v2"], ["BARK-CLAIM:V1"], ["bark-embed:v1"]]) {
      refuses(under(prefix), "bad-signature", PINNED, JSON.stringify(prefix));
    }
  });
});

test("a signature of the wrong length is refused as malformed", async (t) => {
  const signature = Buffer.from(SIGNED.signature, "base64");

  await t.test("any other number of bytes, in canonical base64", () => {
    const longer = Buffer.concat([signature, signature]);
    for (let length = 0; length <= longer.length; length += 1) {
      if (length === signature.length) continue;
      refuses(withSignature(longer.subarray(0, length)), "malformed-signature", PINNED, length + " bytes");
    }
  });

  await t.test("the base64 text cut off at any point", () => {
    for (let length = 0; length < SIGNED.signature.length; length += 1) {
      const cut = SIGNED.signature.slice(0, length);
      refuses({ ...SIGNED, signature: cut }, "malformed-signature", PINNED, length + " characters");
    }
  });
});

test("a creator that is not the signing key is refused", async (t) => {
  // Each claim is genuinely signed over its own creator text and pinned to it.
  // Only reading the key can refuse it. The signer reads the key too, and refuses first.
  const refusesCreator = (creator: string, label: string): void => {
    assert.throws(() => signClaim({ ...UNSIGNED, creator }, SIGNER_SEED), NOT_A_KEY, label);
    const claim = forge({ ...UNSIGNED, creator }, SIGNER);
    refuses(claim, "wrong-creator", { now: NOW, expectedCreator: creator }, label);
  };
  const key = SIGNER.publicKey;

  await t.test("base58 of too few or too many bytes", () => {
    refusesCreator(base58(key.subarray(0, 31)), "last byte dropped");
    refusesCreator(base58(key.subarray(1)), "first byte dropped");
    refusesCreator(base58(Uint8Array.from([...key, 1])), "one byte appended");
    refusesCreator(base58(Uint8Array.from([0, ...key])), "one zero byte prepended");
    refusesCreator(base58(Uint8Array.from([...SIGNER_SEED, ...key])), "64 bytes, the shape of a keypair file");
    refusesCreator("1".repeat(31), "31 zero bytes");
    refusesCreator("1".repeat(33), "33 zero bytes");
  });

  await t.test("the right key written any other way", () => {
    refusesCreator(Buffer.from(key).toString("hex"), "hex");
    refusesCreator(Buffer.from(key).toString("base64"), "base64");
    refusesCreator(" " + CREATOR, "leading space");
    refusesCreator(CREATOR + "\n", "trailing newline");
    refusesCreator("0OIl" + CREATOR.slice(4), "characters outside base58");
  });

  await t.test("any single bit of the key flipped", () => {
    for (let bit = 0; bit < key.length * 8; bit += 1) {
      const flipped = Uint8Array.from(key);
      flipped[bit >> 3] = (flipped[bit >> 3] as number) ^ (1 << (bit & 7));
      const creator = base58(flipped);
      refuses({ ...SIGNED, creator }, "bad-signature", { now: NOW, expectedCreator: creator }, "bit " + bit);
      assert.throws(() => signClaim({ ...UNSIGNED, creator }, SIGNER_SEED), NOT_THIS_SEED, "bit " + bit);
    }
  });

  await t.test("signing with a seed that is not 32 bytes", () => {
    for (const length of [0, 16, 31, 33, 64]) {
      assert.throws(() => signClaim(UNSIGNED, new Uint8Array(length)), /seed must be 32 bytes/, length + " bytes");
    }
  });

  await t.test("signing with a secret pasted as the creator, which the error must not repeat", () => {
    // A seed is 32 bytes, so it reads as a key. The 64 bytes of a keypair file do not.
    const PASTED: Array<[string, typeof NOT_A_KEY]> = [
      [base58(SIGNER_SEED), NOT_THIS_SEED],
      [base58(Uint8Array.from([...SIGNER_SEED, ...key])), NOT_A_KEY],
    ];
    for (const [creator, expected] of PASTED) {
      assert.throws(() => signClaim({ ...UNSIGNED, creator }, SIGNER_SEED), (error: Error) => {
        assert.deepEqual({ name: error.name, message: error.message }, expected);
        assert.equal(inspect(error, { depth: null, showHidden: true }).includes(creator), false);
        return true;
      });
    }
  });
});

test("a clock that is not whole Unix seconds is refused", async (t) => {
  // The claim is in date. Skipping the clock check would let several of these pass.
  const CLOCKS: Array<[string, unknown]> = [
    ["absent", undefined],
    ["null", null],
    ["a boolean", true],
    ["a numeric string", String(NOW)],
    ["an empty string", ""],
    ["an object", {}],
    ["a one-number array", [NOW]],
    ["a Date", new Date(NOW * 1000)],
    ["an object with valueOf", { valueOf: () => NOW }],
    ["a bigint", BigInt(NOW)],
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["negative Infinity", -Infinity],
    ["negative", -1],
    ["fractional", NOW + 0.5],
    ["past the safe integers", Number.MAX_SAFE_INTEGER + 1],
  ];
  for (const [label, now] of CLOCKS) {
    await t.test(label, () => refuses(SIGNED, "invalid-clock", { ...PINNED, now }));
  }
});

test("a clock far from the signing time is refused", async (t) => {
  const at = (now: number) => ({ ...PINNED, now });

  await t.test("a future now, once past the age limit", () => {
    // The verifier cannot know that its only clock runs ahead. Inside the limit it passes.
    assert.deepEqual(verify(SIGNED, at(SIGNED_AT + YEAR)), { valid: true });
    refuses(SIGNED, "expired", at(SIGNED_AT + YEAR + 1));
    refuses(SIGNED, "expired", at(Number.MAX_SAFE_INTEGER));
  });

  await t.test("milliseconds passed as seconds", () => {
    refuses(SIGNED, "expired", at(NOW * 1000));
  });

  await t.test("a past now, beyond the minute of allowed skew", () => {
    assert.deepEqual(verify(SIGNED, at(SIGNED_AT - 60)), { valid: true });
    refuses(SIGNED, "future-dated", at(SIGNED_AT - 61));
    refuses(SIGNED, "future-dated", at(0));
  });
});
