import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { keypairFromSeed } from "@bark/txbuilder";
import { claimMessage, signClaim, verifyClaim, type CreatorClaim } from "../src/claims.js";

const SEED = new Uint8Array(32).fill(7);
const KEYPAIR = keypairFromSeed(SEED);
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NOW = 1_700_000_000;

function claim(overrides: Partial<Omit<CreatorClaim, "signature">> = {}): Omit<CreatorClaim, "signature"> {
  return {
    version: 1,
    mint: MINT,
    creator: overrides.creator ?? toBase58(KEYPAIR.publicKey),
    name: "Bonk",
    symbol: "BONK",
    signedAt: NOW - 100,
    ...overrides,
  };
}

function toBase58(bytes: Uint8Array): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let num = 0n;
  for (const byte of bytes) num = num * 256n + BigInt(byte);
  let out = "";
  while (num > 0n) {
    out = ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  while (out.length < 44 && bytes[0] === 0) out = "1" + out;
  return out.padStart(44, "1");
}

test("a signed claim verifies against its own creator", () => {
  const signed = signClaim(claim(), SEED);
  assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: signed.creator }), { valid: true });
  // CLAUDE-wallet-authority-004: the creator field is self-asserted, so no pin means no verdict.
  for (const options of [{ now: NOW }, { now: NOW, expectedCreator: undefined }]) {
    assert.deepEqual(verifyClaim(signed, options), { valid: false, reason: "creator-unpinned" });
  }
  assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: "" }), { valid: false, reason: "wrong-creator" });
});

test("tampering with any signed field breaks verification", async (t) => {
  const signed = signClaim(claim(), SEED);
  assert.deepEqual(verifyClaim({ ...signed, name: "Bonk2" }, { now: NOW }), {
    valid: false,
    reason: "bad-signature",
  });
  assert.deepEqual(verifyClaim({ ...signed, signedAt: NOW - 50 }, { now: NOW }), {
    valid: false,
    reason: "bad-signature",
  });

  await t.test("CLAUDE-wallet-authority-005: any version but 1 is refused, even when it is the version that was signed", () => {
    for (const version of [99, 0, 2, -1, 1.5, "1", true, null, undefined]) {
      // signed with that version, by the pinned creator, in date: only the version check can refuse it
      const other = signClaim(claim({ version: version as never }), SEED);
      assert.deepEqual(verifyClaim(other, { now: NOW, expectedCreator: other.creator }), {
        valid: false,
        reason: "unsupported-version",
      }, "version " + String(version));
    }
    assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: signed.creator }), { valid: true });
  });
});

test("a signature by a different key does not verify", () => {
  const signed = signClaim(claim(), SEED);
  const otherKey = new Uint8Array(32).fill(9);
  const otherAddress = toBase58(keypairFromSeed(otherKey).publicKey);
  assert.deepEqual(verifyClaim({ ...signed, creator: otherAddress }, { now: NOW }), {
    valid: false,
    reason: "bad-signature",
  });

  // CLAUDE-wallet-authority-006: under a creator key of small order (the System Program id, 32 zero
  // bytes, is one) plain ed25519 verification accepts signatures made without any private key. The
  // seven encodings below are refused with either sign bit, as a creator key and as R.
  const smallOrder = [
    "00".repeat(32),
    "01" + "00".repeat(31),
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    "ec" + "ff".repeat(30) + "7f", // p - 1
    "ed" + "ff".repeat(30) + "7f", // p, read as 0
    "ee" + "ff".repeat(30) + "7f", // p + 1, read as 1
  ].flatMap((hex) => {
    const high = Buffer.from(hex, "hex");
    high[31] = (high[31] as number) | 0x80;
    return [Buffer.from(hex, "hex"), high];
  });
  const address = (bytes: Uint8Array): string => {
    const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let zeros = 0;
    while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
    let num = BigInt("0x" + (Buffer.from(bytes).toString("hex") || "0"));
    let out = "";
    for (; num > 0n; num /= 58n) out = ALPHABET[Number(num % 58n)] + out;
    return "1".repeat(zeros) + out;
  };
  const SYSTEM_PROGRAM = "1".repeat(32);
  assert.equal(address(smallOrder[0] as Buffer), SYSTEM_PROGRAM);

  // Scalars are little-endian. `scalar` is the secret scalar of the fixed test seed, so that
  // KEYPAIR.publicKey = scalar * B.
  const ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
  const fromLe = (bytes: Uint8Array): bigint => BigInt("0x" + Buffer.from(bytes).reverse().toString("hex"));
  const toLe = (value: bigint): Buffer => Buffer.from(value.toString(16).padStart(64, "0"), "hex").reverse();
  const clamped = Buffer.from(createHash("sha512").update(SEED).digest().subarray(0, 32));
  clamped[0] = (clamped[0] as number) & 248;
  clamped[31] = ((clamped[31] as number) & 127) | 64;
  const scalar = fromLe(clamped);

  const refused = { valid: false, reason: "bad-signature" };
  // Two kinds of forgery, neither of which uses a key the creator address belongs to:
  // - the review test's inputs: R of small order with S = 0;
  // - R = S * B for a known S, which verifies whenever the hash times the creator key is the
  //   identity (at least one message in eight). Here R is an ordinary point, so only the check on
  //   the creator key can refuse it.
  const forgeries = [
    ...smallOrder.map((r) => Buffer.concat([r, Buffer.alloc(32)])),
    Buffer.concat([KEYPAIR.publicKey, toLe(scalar % ORDER)]),
  ].map((signature) => signature.toString("base64"));
  const REVIEW_NOW = 1_800_000_000;
  for (const key of smallOrder) {
    const creator = address(key);
    for (let attempt = 1; attempt <= 64; attempt += 1) {
      const unsigned = claim({
        mint: "So11111111111111111111111111111111111111112",
        creator,
        name: "Original",
        symbol: "ORIG",
        signedAt: REVIEW_NOW - attempt,
      });
      for (const signature of forgeries) {
        assert.deepEqual(verifyClaim({ ...unsigned, signature }, { now: REVIEW_NOW, expectedCreator: creator }), refused);
      }
    }
  }

  // The holder of a real key can still choose a small-order R: with R = identity, S = h * scalar
  // satisfies the verification equation. Only the check on R refuses this one.
  const identity = smallOrder[2] as Buffer;
  const unsigned = claim();
  const h = fromLe(
    createHash("sha512").update(identity).update(KEYPAIR.publicKey).update(claimMessage(unsigned)).digest(),
  );
  const chosenR = Buffer.concat([identity, toLe(((h % ORDER) * scalar) % ORDER)]).toString("base64");
  assert.deepEqual(verifyClaim({ ...unsigned, signature: chosenR }, { now: NOW, expectedCreator: unsigned.creator }), refused);
});

test("signClaim signs only for the creator whose key the seed derives", async (t) => {
  const CREATOR = toBase58(KEYPAIR.publicKey);
  const OTHER_SEED = new Uint8Array(32).fill(9);
  const OTHER_CREATOR = toBase58(keypairFromSeed(OTHER_SEED).publicKey);
  const NOT_A_KEY = { name: "TypeError", message: "cannot sign: claim.creator is not a base58 public key" };
  const NOT_THIS_SEED = { name: "TypeError", message: "cannot sign: claim.creator is not the public key of this seed" };
  const NOT_ALL_SIGNED = {
    name: "TypeError",
    message: "cannot sign: claim has a field other than version, mint, creator, name, symbol, website or signedAt",
  };

  /** Requires the exact refusal. The call returns nothing and leaves the claim alone. */
  const refusesToSign = (unsigned: unknown, seed: Uint8Array, error: typeof NOT_A_KEY, label: string): void => {
    let returned: unknown = "nothing";
    assert.throws(() => {
      returned = signClaim(Object.freeze(unsigned) as never, seed);
    }, error, label);
    assert.equal(returned, "nothing", label);
  };

  await t.test("the matching seed signs the same bytes as ever, and the claim verifies under its pin", () => {
    for (const [seed, creator] of [[SEED, CREATOR], [OTHER_SEED, OTHER_CREATOR]] as const) {
      for (const change of [{}, { website: "https://example.invalid" }]) {
        const unsigned = Object.freeze(claim({ creator, ...change }));
        const signature = Buffer.from(keypairFromSeed(seed).sign(claimMessage(unsigned))).toString("base64");
        const signed = signClaim(unsigned, seed);
        assert.deepEqual(signed, { ...unsigned, signature });
        assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: creator }), { valid: true });
      }
    }
  });

  await t.test("a creator that is some other key is refused", () => {
    refusesToSign(claim({ creator: OTHER_CREATOR }), SEED, NOT_THIS_SEED, "another wallet as creator");
    refusesToSign(claim({ creator: CREATOR }), OTHER_SEED, NOT_THIS_SEED, "another wallet's seed");
    refusesToSign(claim({ creator: MINT }), SEED, NOT_THIS_SEED, "the mint as creator");
    refusesToSign(claim({ creator: "1".repeat(32) }), SEED, NOT_THIS_SEED, "the System Program id");
    // This address less one character is still 32 bytes. It reads as another key.
    refusesToSign(claim({ creator: CREATOR.slice(0, -1) }), SEED, NOT_THIS_SEED, "one character short");
  });

  await t.test("a creator that is no key at all is refused", () => {
    const MALFORMED: Array<[string, unknown]> = [
      ["absent", undefined],
      ["null", null],
      ["empty", ""],
      ["a number", 7],
      ["not base58", "0OIl" + CREATOR.slice(4)],
      ["two characters short, 31 bytes", CREATOR.slice(0, -2)],
      ["one character long", CREATOR + "1"],
      ["leading space", " " + CREATOR],
      ["trailing newline", CREATOR + "\n"],
      // JSON writes the next two as the right address, so the signed bytes would look genuine.
      ["boxed", Object(CREATOR)],
      ["an object with toJSON", { toJSON: () => CREATOR }],
      ["a one-element array", [CREATOR]],
      ["the raw key bytes", KEYPAIR.publicKey],
    ];
    for (const [label, creator] of MALFORMED) {
      refusesToSign({ ...claim(), creator }, SEED, NOT_A_KEY, label);
    }
    refusesToSign(null, SEED, NOT_A_KEY, "no claim");
  });

  await t.test("every field is signed and returned, however the claim holds it", () => {
    const FIELDS = ["version", "mint", "creator", "name", "symbol", "website", "signedAt"] as const;
    const SITE = { website: "https://example.invalid" };
    /** `values` as a claim that keeps `held` where a spread does not look, and counts every read. */
    const holding = (
      values: Omit<CreatorClaim, "signature">, held: readonly string[], where: "own" | "inherited",
    ): { unsigned: Omit<CreatorClaim, "signature">; reads: Map<string, number> } => {
      const reads = new Map<string, number>();
      const prototype = {};
      const unsigned = Object.create(prototype) as Omit<CreatorClaim, "signature">;
      for (const [name, value] of Object.entries(values)) {
        const hidden = held.includes(name);
        Object.defineProperty(hidden && where === "inherited" ? prototype : unsigned, name, {
          enumerable: !hidden,
          get: () => {
            reads.set(name, (reads.get(name) ?? 0) + 1);
            return value;
          },
        });
      }
      return { unsigned: Object.freeze(unsigned), reads };
    };

    for (const values of [claim(), claim(SITE)]) {
      const names = FIELDS.filter((name) => name in values);
      const signature = Buffer.from(KEYPAIR.sign(claimMessage(values))).toString("base64");
      for (const held of [[], ...names.map((name) => [name]), names]) {
        for (const where of ["own", "inherited"] as const) {
          const label = where + " " + held.join();
          const { unsigned, reads } = holding(values, held, where);
          const signed = signClaim(unsigned, SEED);
          assert.deepEqual(Object.fromEntries(reads), Object.fromEntries(names.map((name) => [name, 1])), label);
          assert.deepEqual(signed, { ...values, signature }, label);
          // A claim is published as JSON, and JSON keeps own enumerable fields only.
          const published = JSON.parse(JSON.stringify(signed)) as CreatorClaim;
          assert.deepEqual(verifyClaim(published, { now: NOW, expectedCreator: CREATOR }), { valid: true }, label);
          const stranger = holding({ ...values, creator: OTHER_CREATOR }, held, where);
          refusesToSign(stranger.unsigned, SEED, NOT_THIS_SEED, label);
        }
      }
    }

    class Launch {
      readonly version = 1;
      readonly mint = MINT;
      readonly creator = CREATOR;
      readonly name = "Bonk";
      readonly symbol = "BONK";
      readonly signedAt = NOW - 100;
      get website(): string {
        return SITE.website;
      }
    }
    assert.deepEqual(signClaim(new Launch(), SEED), signClaim(claim(SITE), SEED));
  });

  await t.test("signed fields are read once, in message order", () => {
    const SITE = "https://example.invalid";
    // Reading `name` loads the metadata that holds the website, and `website` comes first in the claim.
    for (const fallback of [undefined, "https://fallback.invalid"]) {
      const loading = (): Omit<CreatorClaim, "signature"> => {
        let site: string | undefined = fallback;
        return Object.freeze({
          get website() {
            return site;
          },
          get name() {
            site = SITE;
            return "Bonk";
          },
          version: 1 as const,
          mint: MINT,
          creator: CREATOR,
          symbol: "BONK",
          signedAt: NOW - 100,
        });
      };
      const signed = signClaim(loading(), SEED);
      assert.equal(signed.signature, Buffer.from(KEYPAIR.sign(claimMessage(loading()))).toString("base64"));
      assert.deepEqual(signed, signClaim(claim({ website: SITE }), SEED));
      assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: CREATOR }), { valid: true });
    }

    // The same holds for any order of the keys, wherever each one lives.
    const values = claim({ website: SITE });
    const keys = Reflect.ownKeys(values) as Array<keyof typeof values>;
    const logged = (order: typeof keys, hidden: number): { unsigned: typeof values; log: PropertyKey[] } => {
      const log: PropertyKey[] = [];
      const prototype = {};
      const unsigned = Object.create(prototype) as typeof values;
      order.forEach((key, index) => {
        // The fields take turns: ordinary, not enumerable, inherited.
        const place = (index + hidden) % 3;
        Object.defineProperty(place === 2 ? prototype : unsigned, key, {
          enumerable: place !== 1,
          get: () => {
            log.push(key);
            return values[key];
          },
        });
      });
      return { unsigned: Object.freeze(unsigned), log };
    };
    const message = logged(keys, 0);
    const signature = Buffer.from(KEYPAIR.sign(claimMessage(message.unsigned))).toString("base64");
    assert.equal(message.log.length, 7);
    for (const base of [keys, [...keys].reverse()]) {
      for (let turn = 0; turn < base.length; turn += 1) {
        for (const hidden of [0, 1, 2]) {
          const { unsigned, log } = logged([...base.slice(turn), ...base.slice(0, turn)], hidden);
          assert.deepEqual(signClaim(unsigned, SEED), { ...values, signature });
          assert.deepEqual(log, message.log);
        }
      }
    }

    // A field that the message leaves out is refused, and it is never read. It used to come back unsigned.
    for (const extra of ["note", Symbol("mark")]) {
      const { unsigned, log } = logged(keys, 0);
      const noted = Object.defineProperty(Object.create(Object.getPrototypeOf(unsigned) as object), extra, {
        enumerable: true,
        get: () => log.push(extra),
      }) as typeof values;
      Object.defineProperties(noted, Object.getOwnPropertyDescriptors(unsigned));
      refusesToSign(noted, SEED, NOT_ALL_SIGNED, String(extra));
      assert.deepEqual(log, message.log, String(extra));
    }
  });

  await t.test("a website that is not there stays absent", () => {
    const bare = signClaim(claim(), SEED);
    assert.equal(Object.hasOwn(bare, "website"), false);
    for (const website of [undefined, null]) {
      const empty = { value: website, enumerable: false };
      const hidden = Object.defineProperty(claim(), "website", empty);
      const inherited = Object.assign(Object.create(Object.defineProperty({}, "website", empty)), claim());
      for (const unsigned of [hidden, inherited]) {
        assert.deepEqual(signClaim(unsigned, SEED), bare);
      }
      // As an ordinary field it comes back as given.
      assert.deepEqual(signClaim({ ...claim(), website } as never, SEED), { ...bare, website });
    }
    assert.deepEqual(verifyClaim(bare, { now: NOW, expectedCreator: CREATOR }), { valid: true });
  });

  await t.test("a creator that changes between reads is checked, signed and returned as one value", () => {
    const shifting = (first: string, later: string): Omit<CreatorClaim, "signature"> => {
      let reads = 0;
      return {
        ...claim(),
        get creator() {
          reads += 1;
          return reads === 1 ? first : later;
        },
      };
    };
    const signed = signClaim(shifting(CREATOR, OTHER_CREATOR), SEED);
    assert.deepEqual(signed, signClaim(claim(), SEED));
    assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: CREATOR }), { valid: true });
    refusesToSign(shifting(OTHER_CREATOR, CREATOR), SEED, NOT_THIS_SEED, "the right key only on a later read");
  });
});

test("expiry and future dating are separate failures", async (t) => {
  const old = signClaim(claim({ signedAt: NOW - 400 * 86_400 }), SEED);
  assert.deepEqual(verifyClaim(old, { now: NOW }), { valid: false, reason: "expired" });

  const future = signClaim(claim({ signedAt: NOW + 3_600 }), SEED);
  assert.deepEqual(verifyClaim(future, { now: NOW }), { valid: false, reason: "future-dated" });

  const FIFTY_YEARS = 50 * 365 * 86_400;

  await t.test("CLAUDE-wallet-authority-005: a signedAt that is not whole seconds does not make a claim last for ever", () => {
    // Both staleness comparisons are false for NaN, so each of these used to verify fifty years on.
    for (const signedAt of [NaN, "never", undefined, null, Infinity, -Infinity, NOW + 0.5, -1, String(NOW)]) {
      const timeless = signClaim(claim({ signedAt: signedAt as never }), SEED);
      for (const now of [NOW, NOW + FIFTY_YEARS]) {
        assert.deepEqual(verifyClaim(timeless, { now, expectedCreator: timeless.creator }), {
          valid: false,
          reason: "missing-field",
        }, "signedAt " + String(signedAt));
      }
    }
  });

  await t.test("CLAUDE-wallet-authority-005: a clock or age limit that is not whole seconds is refused, not read as no limit", () => {
    const fresh = signClaim(claim(), SEED);
    const pin = { expectedCreator: fresh.creator };
    const refused = { valid: false, reason: "invalid-clock" };
    for (const now of [NaN, undefined, null, Infinity, -1, NOW + 0.5, String(NOW)]) {
      // the 400-day-old claim used to pass as in date, because `NaN - signedAt > maxAge` is false
      assert.deepEqual(verifyClaim(old, { ...pin, now: now as never }), refused, "now " + String(now));
      assert.deepEqual(verifyClaim(fresh, { ...pin, now: now as never }), refused, "now " + String(now));
    }
    for (const maxAgeSeconds of [NaN, Infinity, -1, 0.5, "10", null]) {
      assert.deepEqual(verifyClaim(old, { ...pin, now: NOW, maxAgeSeconds: maxAgeSeconds as never }), refused,
        "maxAgeSeconds " + String(maxAgeSeconds));
      assert.deepEqual(verifyClaim(fresh, { ...pin, now: NOW, maxAgeSeconds: maxAgeSeconds as never }), refused);
    }
    for (const options of [null, {}, 7]) {
      assert.deepEqual(verifyClaim(fresh, options as never), refused);
    }
    // whole seconds still decide: the limit is inclusive, zero is a limit, and an absent one is a year
    assert.deepEqual(verifyClaim(fresh, { ...pin, now: NOW, maxAgeSeconds: 100 }), { valid: true });
    assert.deepEqual(verifyClaim(fresh, { ...pin, now: NOW, maxAgeSeconds: 99 }), { valid: false, reason: "expired" });
    assert.deepEqual(verifyClaim(fresh, { ...pin, now: NOW, maxAgeSeconds: 0 }), { valid: false, reason: "expired" });
    assert.deepEqual(verifyClaim(fresh, { ...pin, now: NOW - 100, maxAgeSeconds: 0 }), { valid: true });
    assert.deepEqual(verifyClaim(fresh, { ...pin, now: NOW + 365 * 86_400 - 100 }), { valid: true });
    assert.deepEqual(verifyClaim(fresh, { ...pin, now: NOW + 365 * 86_400 - 99 }), { valid: false, reason: "expired" });
  });
});

test("a malformed or missing signature is named, not silently invalid", async (t) => {
  const signed = signClaim(claim(), SEED);
  assert.deepEqual(verifyClaim({ ...signed, signature: "short" }, { now: NOW }), {
    valid: false,
    reason: "malformed-signature",
  });
  assert.deepEqual(verifyClaim({ ...signed, name: "" }, { now: NOW }), {
    valid: false,
    reason: "missing-field",
  });
  const pinned = { now: NOW, expectedCreator: signed.creator };

  await t.test("CLAUDE-wallet-authority-005: a missing or mistyped field returns a reason instead of throwing", () => {
    // a missing mint or signature used to throw a TypeError
    const missing = { valid: false, reason: "missing-field" };
    for (const field of ["mint", "creator", "name", "symbol", "signedAt", "signature"] as const) {
      for (const value of [undefined, null]) {
        assert.deepEqual(verifyClaim({ ...signed, [field]: value } as never, pinned), missing, field + " " + String(value));
      }
    }
    for (const field of ["mint", "creator", "name", "symbol", "website"] as const) {
      for (const value of [7, {}, ["x"], true]) {
        assert.deepEqual(verifyClaim({ ...signed, [field]: value } as never, pinned), missing, field + " " + JSON.stringify(value));
      }
    }
    for (const entry of [null, undefined, 7, "claim", []]) {
      assert.deepEqual(verifyClaim(entry as never, pinned), missing);
    }
    for (const signature of [7, {}, ["x"], true, ""]) {
      assert.deepEqual(verifyClaim({ ...signed, signature } as never, pinned), { valid: false, reason: "malformed-signature" });
    }
    // an absent website is still a valid claim, and a present one is signed
    assert.deepEqual(verifyClaim(signed, pinned), { valid: true });
    const withSite = signClaim(claim({ website: "https://example.invalid" }), SEED);
    assert.deepEqual(verifyClaim(withSite, pinned), { valid: true });
    assert.deepEqual(verifyClaim({ ...withSite, website: undefined }, pinned), { valid: false, reason: "bad-signature" });
  });

  await t.test("CLAUDE-wallet-authority-005: only the canonical base64 of the signature is accepted", () => {
    const good = signed.signature;
    assert.equal(good.length, 88);
    const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    // The last character before the padding carries two bits of the signature and four unused bits.
    const lastIndex = ALPHABET.indexOf(good[85] as string);
    assert.equal(lastIndex % 16, 0, "the canonical form leaves the unused bits zero");
    const variants = [
      good.slice(0, -2), // no padding
      good.slice(0, -1), // half the padding
      good + "=", // extra padding
      good + "AAAA", // more characters after the padding
      good.slice(0, 40) + "\n" + good.slice(40), // a line break, as wrapped base64 has
      " " + good,
      good.slice(0, 40) + "!" + good.slice(40), // a character outside the alphabet
      good.replaceAll("+", "-").replaceAll("/", "_") + ".", // the URL-safe alphabet and a trailing dot
      good.slice(0, 85) + ALPHABET[lastIndex + 1] + good.slice(86), // the unused bits set
    ];
    for (const variant of variants) {
      assert.notEqual(variant, good);
      // The lenient decoder reads every one of them as the same 64 bytes, so each used to verify.
      assert.deepEqual(Buffer.from(variant, "base64"), Buffer.from(good, "base64"), JSON.stringify(variant));
      assert.deepEqual(verifyClaim({ ...signed, signature: variant }, pinned), { valid: false, reason: "malformed-signature" },
        JSON.stringify(variant));
    }
    assert.deepEqual(verifyClaim(signed, pinned), { valid: true });
  });
});

test("AUD-110 uses Unix seconds when no claim clock is supplied", (t) => {
  t.mock.method(Date, "now", () => NOW * 1000);
  // A millisecond clock would report "expired". The default call carries no creator pin.
  assert.deepEqual(verifyClaim(signClaim(claim(), SEED)), { valid: false, reason: "creator-unpinned" });
});
