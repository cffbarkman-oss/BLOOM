/**
 * Invariants of the claim bytes, the signer and the verifier.
 * Synthetic: fixed test seeds, no real wallet, mint or network.
 *
 * `claims-hostile.synthetic.test.ts` changes one thing in a signed claim at a time.
 * This file pins what that matrix takes for granted.
 * - The exact bytes, so other languages can verify a claim.
 * - No two claims share those bytes: every field can be read back out.
 * - The signature is the RFC 8032 one. It is recomputed here in integers.
 * - Every message byte and every signature character counts.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { keypairFromSeed, verifySignature } from "@bark/txbuilder";
import { claimMessage, signClaim, verifyClaim, type ClaimFailure, type CreatorClaim } from "../src/claims.js";

type Unsigned = Omit<CreatorClaim, "signature">;
type TextField = "mint" | "creator" | "name" | "symbol" | "website";

const NOW = 1_700_000_000;
const SIGNED_AT = NOW - 100;
const YEAR = 365 * 86_400;
/** The order of the ed25519 base point (RFC 8032, section 5.1). */
const GROUP_ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;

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

/** Ed25519 integers are little-endian. */
function fromLittleEndian(bytes: Uint8Array): bigint {
  return BigInt("0x" + Buffer.from(bytes).reverse().toString("hex"));
}

function toLittleEndian(value: bigint): Buffer {
  return Buffer.from(value.toString(16).padStart(64, "0"), "hex").reverse();
}

const SEEDS = [91, 92, 93, 94].map((fill) => new Uint8Array(32).fill(fill));
const SEED = SEEDS[0] as Uint8Array;
const SIGNER = keypairFromSeed(SEED);
const CREATOR = base58(SIGNER.publicKey);
const OTHER_CREATOR = base58(keypairFromSeed(SEEDS[1] as Uint8Array).publicKey);
const MINT = base58(new Uint8Array(32).fill(95));

const UNSIGNED: Required<Unsigned> = {
  version: 1,
  mint: MINT,
  creator: CREATOR,
  name: "Synthetic Hound",
  symbol: "HOUND",
  website: "https://example.invalid/hound",
  signedAt: SIGNED_AT,
};
const SIGNED = signClaim(UNSIGNED, SEED);
const SIGNATURE = Buffer.from(SIGNED.signature, "base64");
const PINNED = { now: NOW, expectedCreator: CREATOR };

/** The verifier is typed for honest callers. Some cases hand it what a hostile one could. */
function verify(claim: unknown, options: unknown = PINNED): ReturnType<typeof verifyClaim> {
  return verifyClaim(claim as CreatorClaim, options as Parameters<typeof verifyClaim>[1]);
}

function accepts(claim: unknown, label: string, options: unknown = PINNED): void {
  assert.deepEqual(verify(claim, options), { valid: true }, label);
}

function refuses(claim: unknown, reason: ClaimFailure, label: string, options: unknown = PINNED): void {
  assert.deepEqual(verify(claim, options), { valid: false, reason }, label);
}

function withSignature(bytes: Uint8Array): CreatorClaim {
  return { ...SIGNED, signature: Buffer.from(bytes).toString("base64") };
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/** The array a claim must sign, written independently of the source. */
function signedFields(claim: Unsigned): unknown[] {
  return [
    "bark-claim:v1", claim.version, claim.mint, claim.creator, claim.name, claim.symbol,
    claim.website === undefined ? null : claim.website, claim.signedAt,
  ];
}

const SEPARATORS = [",", "|", ":", ";", " ", "\n", "\u0000", "\"", "\\", "\",\"", "null"];
/** One field that reads like two once a plain join has lost the border. */
const HOSTILE_TEXTS = [
  "", "a", ...SEPARATORS.map((separator) => "a" + separator + "a"),
  "null", "a\\", "a\"]", "\\u0061", "\uD800", "\\ud800", "\uFFFD",
];

test("the signed bytes are one exact compact JSON array", () => {
  const claim: Unsigned = { version: 1, mint: "M", creator: "C", name: "Bonk", symbol: "BONK", signedAt: 1700000000 };
  assert.equal(
    hex(claimMessage(claim)),
    hex(Buffer.from('["bark-claim:v1",1,"M","C","Bonk","BONK",null,1700000000]', "latin1")),
  );
  assert.equal(
    hex(claimMessage({ ...claim, website: "https://example.invalid/?a=1&b=<2>" })),
    hex(Buffer.from('["bark-claim:v1",1,"M","C","Bonk","BONK","https://example.invalid/?a=1&b=<2>",1700000000]', "latin1")),
  );
  // An empty site is a statement of its own. It is not the absent one.
  assert.equal(
    hex(claimMessage({ ...claim, website: "" })),
    hex(Buffer.from('["bark-claim:v1",1,"M","C","Bonk","BONK","",1700000000]', "latin1")),
  );
});

test("each kind of character has one pinned byte form", () => {
  // JSON libraries differ here. Go escapes `<` and U+2028, and Python escapes all non-ASCII text.
  // A verifier that keeps those defaults rebuilds other bytes and rejects genuine claims.
  // The right-hand side holds one character per byte.
  const FORMS: Array<[label: string, name: string, bytes: string]> = [
    ["quote", "\"", "\\\""],
    ["backslash", "\\", "\\\\"],
    ["newline", "\n", "\\n"],
    ["tab", "\t", "\\t"],
    ["NUL", "\u0000", "\\u0000"],
    ["last control character", "\u001F", "\\u001f"],
    ["DEL, not escaped", "\u007F", "\x7F"],
    ["slash, not escaped", "/", "/"],
    ["markup, not escaped", "<&>'", "<&>'"],
    ["two-byte letter", "\u00E9", "\xC3\xA9"],
    ["line separator, not escaped", "\u2028", "\xE2\x80\xA8"],
    ["four-byte emoji", "\u{1F436}", "\xF0\x9F\x90\xB6"],
    ["lone high surrogate", "\uD800", "\\ud800"],
    ["lone low surrogate", "\uDFFF", "\\udfff"],
  ];
  for (const [label, name, bytes] of FORMS) {
    assert.equal(
      hex(claimMessage({ version: 1, mint: "M", creator: "C", name, symbol: "S", signedAt: 0 })),
      hex(Buffer.from('["bark-claim:v1",1,"M","C","' + bytes + '","S",null,0]', "latin1")),
      label,
    );
  }
});

test("every field can be read back from the bytes, so no two claims collide", () => {
  // A map with an inverse is injective. Every pair of text fields takes every pair of hostile values.
  const strict = new TextDecoder("utf-8", { fatal: true });
  const TEXT_FIELDS: TextField[] = ["mint", "creator", "name", "symbol", "website"];
  for (const first of TEXT_FIELDS) {
    for (const second of TEXT_FIELDS) {
      if (first === second) continue;
      for (const one of HOSTILE_TEXTS) {
        for (const two of HOSTILE_TEXTS) {
          const claim: Unsigned = { ...UNSIGNED, [first]: one, [second]: two };
          assert.deepEqual(JSON.parse(strict.decode(claimMessage(claim))), signedFields(claim));
        }
      }
    }
  }
});

test("a grid of separator-laden claims has no collision where a joined string has many", () => {
  assert.equal(new Set(HOSTILE_TEXTS).size, HOSTILE_TEXTS.length);
  const grid: Unsigned[] = [];
  for (const name of HOSTILE_TEXTS) {
    for (const symbol of HOSTILE_TEXTS) {
      for (const website of [undefined, ...HOSTILE_TEXTS]) {
        grid.push({ version: 1, mint: "M", creator: "C", name, symbol, website, signedAt: 0 });
      }
    }
  }
  assert.equal(new Set(grid.map((claim) => hex(claimMessage(claim)))).size, grid.length);
  // The control: the same grid does catch each plain join, so the line above is not an easy pass.
  for (const separator of SEPARATORS) {
    const joined = new Set(grid.map((claim) => signedFields(claim).map(String).join(separator)));
    assert.ok(joined.size < grid.length, JSON.stringify(separator));
  }
});

test("the signing time is exact decimal digits up to the largest safe integer", () => {
  const TIMES = [0, 1, 9, 10, 99, 100, NOW - 1, NOW, NOW * 1000, 2 ** 31, 2 ** 32, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER];
  for (const signedAt of TIMES) {
    const claim = { ...UNSIGNED, signedAt };
    const text = Buffer.from(claimMessage(claim)).toString("latin1");
    assert.ok(text.endsWith('/hound",' + BigInt(signedAt).toString() + "]"), text);
    accepts(signClaim(claim, SEED), String(signedAt), { now: signedAt, expectedCreator: CREATOR });
  }
  // Negative zero equals zero, and JSON writes both as "0". One time, one form.
  assert.equal(hex(claimMessage({ ...UNSIGNED, signedAt: -0 })), hex(claimMessage({ ...UNSIGNED, signedAt: 0 })));
});

test("the bytes depend on the seven fields and on nothing else about the object", () => {
  const expected = hex(claimMessage(UNSIGNED));
  const reversed = Object.fromEntries(Object.entries(UNSIGNED).reverse()) as unknown as Unsigned;
  assert.deepEqual(Object.keys(reversed), Object.keys(UNSIGNED).reverse());
  assert.equal(hex(claimMessage(reversed)), expected, "property order");
  assert.equal(hex(claimMessage(SIGNED)), expected, "the signature is not part of what it signs");
  assert.equal(hex(claimMessage(Object.assign(Object.create(null), UNSIGNED) as Unsigned)), expected, "no prototype");

  const { website: _website, ...bare } = UNSIGNED;
  assert.equal(hex(claimMessage({ ...bare, website: undefined })), hex(claimMessage(bare)), "undefined is absent");

  // Current behaviour: an unknown property is neither signed nor refused. A page must not
  // show one as something the creator attested.
  const extra = { ...SIGNED, telegram: "https://example.invalid/not-signed" };
  assert.equal(hex(claimMessage(extra)), expected, "extra property");
  accepts(extra, "extra property");
});

test("a value that only writes the same bytes as the signed one is refused by its type", () => {
  // JSON unwraps boxed values and calls toJSON. The signature cannot tell these apart.
  const CASES: Array<[field: keyof Unsigned, reason: ClaimFailure]> = [
    ["version", "unsupported-version"],
    ["mint", "missing-field"],
    ["creator", "missing-field"],
    ["name", "missing-field"],
    ["symbol", "missing-field"],
    ["website", "missing-field"],
    ["signedAt", "missing-field"],
  ];
  assert.deepEqual(CASES.map(([field]) => field).sort(), Object.keys(UNSIGNED).sort());
  for (const [field, reason] of CASES) {
    const value = UNSIGNED[field];
    for (const [label, twin] of [["boxed", Object(value)], ["toJSON", { toJSON: () => value }]] as Array<[string, unknown]>) {
      const claim = { ...SIGNED, [field]: twin };
      assert.equal(hex(claimMessage(claim as never)), hex(claimMessage(SIGNED)), field + " " + label);
      refuses(claim, reason, field + " " + label);
    }
  }
  refuses({ ...SIGNED, signature: Object(SIGNED.signature) }, "malformed-signature", "boxed signature");
});

test("the claim bytes can never be a Solana transaction message", () => {
  // The same wallet key signs transactions. A legacy message starts with three counts and the
  // account total: signers, read-only signers, read-only others. Solana refuses it when
  // signers plus read-only others exceed the accounts. The fixed prefix does that.
  for (const claim of [UNSIGNED, { ...UNSIGNED, mint: "", creator: "", name: "", symbol: "" }]) {
    const [signers, , readonlyOthers, accounts] = claimMessage(claim) as unknown as [number, number, number, number];
    assert.ok(signers < 0x80, "the high bit would mark a versioned message");
    assert.ok(accounts < 0x80, "the account total is a single byte");
    assert.ok(signers + readonlyOthers > accounts, [signers, readonlyOthers, accounts].join(" "));
  }
});

test("signClaim returns the RFC 8032 signature over the pinned bytes", () => {
  // Written out, not taken from claimMessage: signer and message must agree with this text.
  const message = Buffer.from(
    '["bark-claim:v1",1,"' + MINT + '","' + CREATOR + '","Synthetic Hound","HOUND","https://example.invalid/hound",1699999900]',
    "latin1",
  );
  const sha512 = (...parts: Uint8Array[]): Buffer => createHash("sha512").update(Buffer.concat(parts)).digest();
  const expanded = sha512(SEED);
  const clamped = Buffer.from(expanded.subarray(0, 32));
  clamped[0] = (clamped[0] as number) & 248;
  clamped[31] = ((clamped[31] as number) & 127) | 64;
  const pointR = SIGNATURE.subarray(0, 32);
  const nonce = fromLittleEndian(sha512(expanded.subarray(32), message)) % GROUP_ORDER;
  const challenge = fromLittleEndian(sha512(pointR, SIGNER.publicKey, message)) % GROUP_ORDER;

  assert.equal(SIGNATURE.length, 64);
  // S fixes the nonce, so a random nonce or a pre-hashed message fails here.
  assert.equal(
    fromLittleEndian(SIGNATURE.subarray(32)),
    (nonce + challenge * fromLittleEndian(clamped)) % GROUP_ORDER,
  );
  // With S right, the signature verifies only if R is the nonce times the base point.
  assert.equal(verifySignature(message, SIGNATURE, SIGNER.publicKey), true);
});

test("signClaim repeats itself and leaves its inputs alone", () => {
  const input = Object.freeze({ ...UNSIGNED });
  const seed = Uint8Array.from(SEED);
  const first = signClaim(input, seed);
  assert.deepEqual(first, { ...UNSIGNED, signature: SIGNED.signature });
  assert.deepEqual(signClaim(input, seed), first);
  assert.deepEqual(seed, SEED);
  assert.deepEqual(input, UNSIGNED);
  // Signing a claim that already carries a signature replaces it. The old one leaves no trace.
  assert.deepEqual(signClaim({ ...UNSIGNED, signature: "stale" } as Unsigned, seed), first);
});

test("a claim verifies for the key that signed it and for no other", () => {
  const keys = SEEDS.map((seed) => ({ seed, creator: base58(keypairFromSeed(seed).publicKey) }));
  assert.equal(new Set(keys.map(({ creator }) => creator)).size, SEEDS.length);
  for (const [signerIndex, { seed }] of keys.entries()) {
    for (const [creatorIndex, { creator }] of keys.entries()) {
      const label = "seed " + signerIndex + ", creator " + creatorIndex;
      const claim = signClaim({ ...UNSIGNED, creator }, seed);
      const pin = { now: NOW, expectedCreator: creator };
      if (signerIndex === creatorIndex) accepts(claim, label, pin);
      else refuses(claim, "bad-signature", label, pin);
    }
  }
});

test("a signed claim survives being published as JSON", () => {
  for (const website of [undefined, ...HOSTILE_TEXTS]) {
    // An empty name is refused, so the hostile text goes after a letter.
    const claim = signClaim({ ...UNSIGNED, name: "n" + (website ?? ""), website }, SEED);
    const published = JSON.parse(JSON.stringify(claim)) as CreatorClaim;
    assert.equal("website" in published, website !== undefined);
    accepts(published, JSON.stringify(website) ?? "absent");
  }
});

test("a change at any position of any text field is refused", () => {
  const FIELDS: Array<[field: TextField, reason: ClaimFailure]> = [
    ["mint", "bad-signature"],
    ["creator", "wrong-creator"],
    ["name", "bad-signature"],
    ["symbol", "bad-signature"],
    ["website", "bad-signature"],
  ];
  for (const [field, reason] of FIELDS) {
    const text = UNSIGNED[field];
    for (let at = 0; at < text.length; at += 1) {
      const before = text.slice(0, at);
      const letter = text.charAt(at);
      const after = text.slice(at + 1);
      const CHANGES: Array<[string, string]> = [
        ["flipped", before + String.fromCharCode(letter.charCodeAt(0) ^ 1) + after],
        ["dropped", before + after],
        ["doubled", before + letter + letter + after],
        ["swapped with the next", before + after.charAt(0) + letter + after.slice(1)],
      ];
      for (const [label, changed] of CHANGES) {
        // Swapping equal neighbours, or the last letter with nothing, changes nothing.
        if (changed === text) continue;
        refuses({ ...SIGNED, [field]: changed }, reason, field + " " + at + " " + label);
      }
    }
  }
});

test("the creator's own signature over any altered message is refused", () => {
  // The key is right each time, so only the comparison of the whole message can refuse.
  const message = claimMessage(UNSIGNED);
  accepts(withSignature(SIGNER.sign(message)), "unaltered");
  for (let at = 0; at < message.length; at += 1) {
    const flipped = Uint8Array.from(message);
    flipped[at] = (flipped[at] as number) ^ (1 << (at & 7));
    refuses(withSignature(SIGNER.sign(flipped)), "bad-signature", "byte " + at + " flipped");
    const shorter = Buffer.concat([message.subarray(0, at), message.subarray(at + 1)]);
    refuses(withSignature(SIGNER.sign(shorter)), "bad-signature", "byte " + at + " dropped");
  }
  for (const tail of ["\n", " ", "\u0000", "]"]) {
    const longer = Buffer.concat([message, Buffer.from(tail)]);
    refuses(withSignature(SIGNER.sign(longer)), "bad-signature", "with " + JSON.stringify(tail) + " appended");
  }
  const digest = createHash("sha512").update(message).digest();
  refuses(withSignature(SIGNER.sign(digest)), "bad-signature", "the digest signed in place of the message");
});

test("a foreign character anywhere in the signature text is malformed", () => {
  const FOREIGN = ["=", "-", "_", " ", "\n", "\u0000", ".", "\u00E9", "\uD800"];
  const { signature } = SIGNED;
  let tried = 0;
  for (let at = 0; at < signature.length; at += 1) {
    for (const character of FOREIGN) {
      if (signature.charAt(at) === character) continue;
      const changed = signature.slice(0, at) + character + signature.slice(at + 1);
      refuses({ ...SIGNED, signature: changed }, "malformed-signature", at + " " + JSON.stringify(character));
      tried += 1;
    }
  }
  // All but the two positions where the text already holds its own padding.
  assert.equal(tried, 88 * FOREIGN.length - 2);
});

test("the right signature in another text form is malformed", () => {
  const FORMS: Array<[string, string]> = [
    ["base58, as wallets show it", base58(SIGNATURE)],
    ["hex", hex(SIGNATURE)],
    ["upper-case hex", hex(SIGNATURE).toUpperCase()],
    ["hex with 0x", "0x" + hex(SIGNATURE)],
    ["base64 applied twice", Buffer.from(SIGNED.signature).toString("base64")],
    ["a JSON array of bytes", JSON.stringify([...SIGNATURE])],
    ["a data URL", "data:;base64," + SIGNED.signature],
    ["quoted", JSON.stringify(SIGNED.signature)],
  ];
  for (const [label, signature] of FORMS) {
    refuses({ ...SIGNED, signature }, "malformed-signature", label);
  }
});

test("sixty-four wrong bytes are refused and never throw", () => {
  const pointR = SIGNATURE.subarray(0, 32);
  const scalarS = SIGNATURE.subarray(32);
  const FORGED: Array<[string, Buffer]> = [
    ["all zero", Buffer.alloc(64)],
    ["all ones", Buffer.alloc(64, 0xff)],
    ["R alone, S zero", Buffer.concat([pointR, Buffer.alloc(32)])],
    ["S alone, R zero", Buffer.concat([Buffer.alloc(32), scalarS])],
    ["halves swapped", Buffer.concat([scalarS, pointR])],
    ["R twice", Buffer.concat([pointR, pointR])],
    ["S twice", Buffer.concat([scalarS, scalarS])],
    ["reversed", Buffer.from(SIGNATURE).reverse()],
    ["S negated", Buffer.concat([pointR, toLittleEndian(GROUP_ORDER - fromLittleEndian(scalarS))])],
    ["S equal to the group order", Buffer.concat([pointR, toLittleEndian(GROUP_ORDER)])],
    ["the creator key as R", Buffer.concat([SIGNER.publicKey, scalarS])],
  ];
  for (const [label, bytes] of FORGED) {
    assert.equal(bytes.length, 64, label);
    refuses(withSignature(bytes), "bad-signature", label);
  }
});

test("a pin that is not exactly the creator text is refused", () => {
  // Loose equality would take the first three. The pin is compared as text, never converted.
  const PINS: Array<[string, unknown]> = [
    ["boxed", Object(CREATOR)],
    ["one-element array", [CREATOR]],
    ["object with toString", { toString: () => CREATOR }],
    ["null", null],
    ["false", false],
    ["zero", 0],
    ["trailing space", CREATOR + " "],
    ["lower case", CREATOR.toLowerCase()],
    ["prefix", CREATOR.slice(0, -1)],
    ["the mint", MINT],
    ["another wallet", OTHER_CREATOR],
  ];
  for (const [label, expectedCreator] of PINS) {
    assert.notEqual(expectedCreator, CREATOR, label);
    refuses(SIGNED, "wrong-creator", label, { now: NOW, expectedCreator });
  }
});

test("faults are reported in one fixed order until none is left", () => {
  // The claim starts with every fault at once. Each step names the reason given, then repairs
  // that one fault. An early success, or a skipped check, breaks the chain.
  const sibling = signClaim({ ...UNSIGNED, name: "Another Hound" }, SEED);
  let claim: Record<string, unknown> = { ...SIGNED, version: 2, mint: "", signature: "short" };
  let options: Record<string, unknown> = { now: NaN, expectedCreator: OTHER_CREATOR };
  const REPAIRS: { [Reason in ClaimFailure]: { claim?: object; options?: object } } = {
    "missing-field": { claim: { mint: MINT } },
    "unsupported-version": { claim: { version: 1 } },
    "malformed-signature": { claim: { signature: sibling.signature } },
    "invalid-clock": { options: { now: SIGNED_AT - 61 } },
    "wrong-creator": { options: { expectedCreator: undefined } },
    "bad-signature": { claim: { signature: SIGNED.signature } },
    "future-dated": { options: { now: SIGNED_AT + YEAR + 1 } },
    "expired": { options: { now: NOW } },
    "creator-unpinned": { options: { expectedCreator: CREATOR } },
  };
  for (const [reason, repair] of Object.entries(REPAIRS)) {
    refuses(claim, reason as ClaimFailure, "before the repair of " + reason, options);
    claim = { ...claim, ...repair.claim };
    options = { ...options, ...repair.options };
  }
  accepts(claim, "every fault repaired", options);

  // An empty or cut-off signature is canonical base64, so only its length gives it away.
  // That is reported before the broken clock, which the whole signature does reach.
  const broken = { ...PINNED, now: NaN };
  refuses(SIGNED, "invalid-clock", "64 signature bytes", broken);
  assert.equal(withSignature(SIGNATURE.subarray(0, 0)).signature, "");
  for (const length of [0, 63]) {
    refuses(withSignature(SIGNATURE.subarray(0, length)), "malformed-signature", length + " signature bytes", broken);
  }

  // The chain met the forged signature while the clock ran behind. A clock that runs ahead
  // gets the same reason. Only a genuine claim has its age judged.
  const stale = { ...PINNED, now: SIGNED_AT + YEAR + 1 };
  refuses(SIGNED, "expired", "genuine and stale", stale);
  refuses({ ...SIGNED, signature: sibling.signature }, "bad-signature", "forged and stale", stale);
  // One wrong byte is enough, in the first half of the signature or in the second.
  for (const at of [0, 63]) {
    const changed = Buffer.from(SIGNATURE);
    changed[at] = (changed[at] as number) ^ 1;
    refuses(withSignature(changed), "bad-signature", "signature byte " + at + " changed and stale", stale);
  }
});

test("verifyClaim is a pure check that repeats its verdict", () => {
  const claim = Object.freeze({ ...SIGNED });
  const options = Object.freeze({ ...PINNED });
  for (let round = 0; round < 3; round += 1) {
    accepts(claim, "round " + round, options);
    refuses(Object.freeze({ ...claim, name: "Synthetic Wolf" }), "bad-signature", "round " + round, options);
  }
  assert.deepEqual(claim, SIGNED);
  assert.deepEqual(options, PINNED);
});

test("a valid verdict says nothing about the mint text or an empty symbol", () => {
  // Current behaviour, pinned so that a change is a decision. The verifier takes no expected
  // mint and does not check that the mint is an address. A caller must itself compare the
  // claim's mint with the token it is showing. An empty symbol passes too, unlike an empty name.
  for (const change of [{ mint: "not an address" }, { mint: OTHER_CREATOR }, { symbol: "" }]) {
    accepts(signClaim({ ...UNSIGNED, ...change }, SEED), JSON.stringify(change));
  }
  refuses(signClaim({ ...UNSIGNED, name: "" }, SEED), "missing-field", "empty name");
  refuses(signClaim({ ...UNSIGNED, mint: "" }, SEED), "missing-field", "empty mint");
});
