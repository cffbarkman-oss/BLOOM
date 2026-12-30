/**
 * The network-bound creator gate. Synthetic: fixed test seeds, no real wallet, mint or RPC. The three
 * public genesis hashes are constants; nothing here connects to a cluster.
 *
 * The gate itself cannot sign. These tests sign with the bare test keypair over the same bytes, as a
 * creator's wallet would, and as a forger could with a key of their own. Each refusal is pinned to
 * its exact reason. A control shows that the untouched claim passes with those pins.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { keypairFromSeed, verifySignature } from "@bark/txbuilder";
import * as gateModule from "../src/gate-signed-creators.js";
import {
  gateSignedCreator, networkClaimMessage, NETWORK_CLAIM_LIMITS, signClaim, verifyClaim,
  type CreatorClaim, type NetworkClaim, type SignedCreatorFailure, type SignedCreatorPins,
} from "../src/index.js";

type Unsigned = Omit<NetworkClaim, "signature">;
type Signer = ReturnType<typeof keypairFromSeed>;

const NOW = 1_700_000_000;
const DAY = 86_400;
const SIGNED_AT = NOW - 100;
const EXPIRES_AT = NOW + 30 * DAY;

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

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

const CREATOR_BYTES = new Uint8Array(32).fill(61);
const SIGNER = keypairFromSeed(CREATOR_BYTES);
const STRANGER = keypairFromSeed(new Uint8Array(32).fill(62));
const CREATOR = base58(SIGNER.publicKey);
const OTHER_CREATOR = base58(STRANGER.publicKey);
const MINT = base58(new Uint8Array(32).fill(63));
const OTHER_MINT = base58(new Uint8Array(32).fill(64));
const LOCAL = base58(new Uint8Array(32).fill(65));
const OTHER_LOCAL = base58(new Uint8Array(32).fill(66));

const UNSIGNED: Required<Unsigned> = {
  version: 2,
  network: "solana-devnet",
  genesisHash: DEVNET,
  mint: MINT,
  creator: CREATOR,
  name: "Synthetic Hound",
  symbol: "HOUND",
  website: "https://example.invalid/hound",
  signedAt: SIGNED_AT,
  expiresAt: EXPIRES_AT,
};
const PINS: Readonly<SignedCreatorPins> = Object.freeze({
  network: "solana-devnet", genesisHash: DEVNET, mint: MINT, creator: CREATOR, now: NOW,
});

/** Signs any fields with any key, as a forger can. */
function sign(change: Record<string, unknown> = {}, signer: Signer = SIGNER): NetworkClaim {
  const unsigned = { ...UNSIGNED, ...change } as Unsigned;
  return { ...unsigned, signature: Buffer.from(signer.sign(networkClaimMessage(unsigned))).toString("base64") };
}
const SIGNED = sign();

/** The gate is typed for honest callers. These tests also hand it what a hostile one could. */
function gate(claim: unknown, pins: unknown = PINS): ReturnType<typeof gateSignedCreator> {
  return gateSignedCreator(claim as NetworkClaim, pins as SignedCreatorPins);
}
function accepts(claim: NetworkClaim, pins: unknown = PINS, label?: string): void {
  assert.deepEqual(gate(claim, pins), { valid: true, claim }, label);
}
function refuses(claim: unknown, reason: SignedCreatorFailure, pins: unknown = PINS, label?: string): void {
  assert.deepEqual(gate(claim, pins), { valid: false, reason }, label);
}
function pinned(change: Record<string, unknown>): unknown {
  return { ...PINS, ...change };
}
function withSignature(bytes: Uint8Array): NetworkClaim {
  return { ...SIGNED, signature: Buffer.from(bytes).toString("base64") };
}

const NETWORKS = [
  { network: "solana-devnet", genesisHash: DEVNET },
  { network: "solana-localnet", genesisHash: LOCAL },
  { network: "solana-localnet", genesisHash: OTHER_LOCAL },
] as const;

test("a claim that matches every pin is accepted, on devnet and on localnet", () => {
  const { website: _website, ...bare } = SIGNED;
  for (const { network, genesisHash } of NETWORKS) {
    const pins = pinned({ network, genesisHash });
    accepts(sign({ network, genesisHash }), pins, network + " " + genesisHash);
    const siteless = sign({ network, genesisHash, website: undefined });
    delete siteless.website;
    accepts(siteless, pins, "no website, " + genesisHash);
    // A claim is published as JSON.
    accepts(JSON.parse(JSON.stringify(siteless)) as NetworkClaim, pins, "published, " + genesisHash);
  }
  refuses(bare, "bad-signature", PINS, "the signed website removed");
});

test("the signed bytes are one exact JSON array with its own prefix, version 2", () => {
  const text = (claim: Unsigned): string => Buffer.from(networkClaimMessage(claim)).toString("utf8");
  const claim: Unsigned = {
    version: 2, network: "solana-devnet", genesisHash: "G", mint: "M", creator: "C", name: "Bonk", symbol: "BONK",
    signedAt: 1700000000, expiresAt: 1700086400,
  };
  assert.equal(text(claim), '["bark-claim:v2",2,"solana-devnet","G","M","C","Bonk","BONK",null,1700000000,1700086400]');
  assert.equal(
    text({ ...claim, network: "solana-localnet", website: "" }),
    '["bark-claim:v2",2,"solana-localnet","G","M","C","Bonk","BONK","",1700000000,1700086400]',
  );
  // Text that would move a border in a plain join stays in its field.
  assert.notEqual(text({ ...claim, name: 'Bonk","BONK' }), text({ ...claim, name: "Bonk", symbol: 'BONK","BONK' }));

  // The same wallet key signs transactions. Read as a Solana message, these bytes name more signers
  // and read-only accounts than there are accounts. Solana refuses that.
  const [signers, , readonlyOthers, accounts] = networkClaimMessage(claim) as unknown as [number, number, number, number];
  assert.ok(signers < 0x80 && accounts < 0x80 && signers + readonlyOthers > accounts);
});

test("a claim made for one network is refused on every other", async (t) => {
  await t.test("version 1 cannot tell networks apart, so the gate refuses it", () => {
    const { version: _version, network: _network, genesisHash: _genesisHash, expiresAt: _expiresAt, ...shared } = UNSIGNED;
    const old = signClaim({ ...shared, version: 1 }, CREATOR_BYTES);
    // This is the replay: one verdict for all networks, because the claim names none.
    assert.deepEqual(verifyClaim(old, { now: NOW, expectedCreator: CREATOR }), { valid: true });
    for (const { network, genesisHash } of NETWORKS) {
      const pins = pinned({ network, genesisHash });
      refuses(old, "unsupported-version", pins);
      // The old signature does not cover fields that are added later.
      const dressed = { ...old, version: 2, network, genesisHash, expiresAt: EXPIRES_AT };
      refuses(dressed, "bad-signature", pins);
    }
  });

  await t.test("version 2 does not pass as version 1", () => {
    const options = { now: NOW, expectedCreator: CREATOR };
    assert.deepEqual(verifyClaim(SIGNED as never, options), { valid: false, reason: "unsupported-version" });
    const relabelled = { ...SIGNED, version: 1 } as unknown as CreatorClaim;
    assert.deepEqual(verifyClaim(relabelled, options), { valid: false, reason: "bad-signature" });
  });

  for (const from of NETWORKS) {
    for (const to of NETWORKS) {
      if (from === to) continue;
      const route = [from.network, from.genesisHash.slice(0, 4), "to", to.network, to.genesisHash.slice(0, 4)].join(" ");
      await t.test(route, () => {
        const claim = sign(from);
        accepts(claim, pinned(from));
        refuses(claim, "wrong-network", pinned(to));
        // Rewriting the network to match the pin breaks the signature.
        refuses({ ...claim, ...to }, "bad-signature", pinned(to));
      });
    }
  }
});

test("a network that is unknown or not enabled is refused, even when signed and pinned alike", async (t) => {
  const UNSUPPORTED: Array<[label: string, network: unknown, genesisHash: unknown]> = [
    ["mainnet", "solana-mainnet", MAINNET],
    ["testnet", "solana-testnet", TESTNET],
    ["mainnet under the devnet label", "solana-devnet", MAINNET],
    ["mainnet under the localnet label", "solana-localnet", MAINNET],
    ["testnet under the localnet label", "solana-localnet", TESTNET],
    ["devnet under the localnet label", "solana-localnet", DEVNET],
    ["a local hash under the devnet label", "solana-devnet", LOCAL],
    ["another chain", "base-sepolia", LOCAL],
    ["the bare word devnet", "devnet", DEVNET],
    ["another letter case", "Solana-Devnet", DEVNET],
    ["a trailing space", "solana-devnet ", DEVNET],
    ["an empty label", "", DEVNET],
    ["no label", undefined, DEVNET],
    ["a null label", null, DEVNET],
    ["a numeric label", 0, DEVNET],
    ["a boxed label", Object("solana-devnet"), DEVNET],
    ["a label in an array", ["solana-devnet"], DEVNET],
    ["an inherited property name", "constructor", DEVNET],
    ["no hash", "solana-devnet", undefined],
    ["no local hash", "solana-localnet", undefined],
    ["a null local hash", "solana-localnet", null],
    ["an empty local hash", "solana-localnet", ""],
    ["a local hash of 31 bytes", "solana-localnet", base58(new Uint8Array(31).fill(65))],
    ["a local hash of 33 bytes", "solana-localnet", base58(new Uint8Array(33).fill(65))],
    ["a local hash that is not base58", "solana-localnet", "0" + LOCAL.slice(1)],
    ["a local hash with a line break", "solana-localnet", LOCAL + "\n"],
    ["a boxed local hash", "solana-localnet", Object(LOCAL)],
  ];
  for (const [label, network, genesisHash] of UNSUPPORTED) {
    await t.test(label, () => {
      const claim = sign({ network, genesisHash });
      refuses(claim, "unsupported-network", pinned({ network, genesisHash }), "signed and pinned");
      refuses(claim, "unsupported-network", PINS, "signed only");
      refuses(SIGNED, "unsupported-network", pinned({ network, genesisHash }), "pinned only");
    });
  }
});

test("a claim about one mint is refused for every other subject", async (t) => {
  await t.test("another mint, also with the claim rewritten to name it", () => {
    refuses(SIGNED, "wrong-subject", pinned({ mint: OTHER_MINT }));
    refuses({ ...SIGNED, mint: OTHER_MINT }, "wrong-subject");
    refuses({ ...SIGNED, mint: OTHER_MINT }, "bad-signature", pinned({ mint: OTHER_MINT }));
    accepts(sign({ mint: OTHER_MINT }), pinned({ mint: OTHER_MINT }));
  });

  await t.test("a signature moved from the creator's claim about another mint", () => {
    refuses({ ...SIGNED, signature: sign({ mint: OTHER_MINT }).signature }, "bad-signature");
  });

  await t.test("a missing or malformed pin, even when the claim repeats it", () => {
    const NOT_ADDRESSES = [undefined, null, "", "not an address", MINT.slice(0, -2), MINT + "1", " " + MINT, 7, Object(MINT), [MINT]];
    for (const mint of NOT_ADDRESSES) {
      const label = JSON.stringify(mint) ?? "absent";
      refuses(SIGNED, "subject-unpinned", pinned({ mint }), label);
      refuses(sign({ mint }), "subject-unpinned", pinned({ mint }), label);
    }
  });
});

test("a claim by anyone but the pinned creator is refused", async (t) => {
  await t.test("a stranger's own genuine claim about the mint", () => {
    const claim = sign({ creator: OTHER_CREATOR }, STRANGER);
    accepts(claim, pinned({ creator: OTHER_CREATOR }));
    refuses(claim, "wrong-creator");
  });

  await t.test("a stranger signing under the creator's name", () => {
    refuses(sign({}, STRANGER), "bad-signature");
    refuses({ ...SIGNED, creator: OTHER_CREATOR }, "bad-signature", pinned({ creator: OTHER_CREATOR }));
  });

  await t.test("a missing or malformed pin, even when the claim repeats it", () => {
    for (const creator of [undefined, null, "", "not an address", CREATOR.slice(0, -2), CREATOR + "\n", 7, Object(CREATOR), [CREATOR]]) {
      const label = JSON.stringify(creator) ?? "absent";
      refuses(SIGNED, "creator-unpinned", pinned({ creator }), label);
      refuses(sign({ creator }), "creator-unpinned", pinned({ creator }), label);
    }
  });

  await t.test("a creator address with any bit of the key flipped", () => {
    // About half of these are not points on the curve. They are refused and never throw.
    for (let bit = 0; bit < 256; bit += 1) {
      const flipped = Uint8Array.from(SIGNER.publicKey);
      flipped[bit >> 3] = (flipped[bit >> 3] as number) ^ (1 << (bit & 7));
      const creator = base58(flipped);
      refuses(sign({ creator }), "bad-signature", pinned({ creator }), "bit " + bit);
    }
  });
});

test("a claim holds from its signing until the second it expires", async (t) => {
  await t.test("each edge of the period", () => {
    const EDGES: Array<[now: number, reason: SignedCreatorFailure | null]> = [
      [0, "future-dated"],
      [SIGNED_AT - 61, "future-dated"],
      [SIGNED_AT - 60, null],
      [SIGNED_AT, null],
      [EXPIRES_AT - 1, null],
      [EXPIRES_AT, "expired"],
      [EXPIRES_AT + 1, "expired"],
      [NOW * 1000, "expired"], // milliseconds passed as seconds
      [Number.MAX_SAFE_INTEGER, "expired"],
    ];
    for (const [now, reason] of EDGES) {
      if (reason === null) accepts(SIGNED, pinned({ now }), "at " + now);
      else refuses(SIGNED, reason, pinned({ now }), "at " + now);
    }
  });

  await t.test("an expired claim cannot be given a new date", () => {
    const later = pinned({ now: EXPIRES_AT });
    refuses({ ...SIGNED, expiresAt: EXPIRES_AT + 1 }, "bad-signature", later);
    refuses({ ...SIGNED, signedAt: SIGNED_AT + DAY, expiresAt: EXPIRES_AT + DAY }, "bad-signature", later);
    accepts(sign({ expiresAt: EXPIRES_AT + 1 }), later);
  });

  await t.test("a period that is empty, reversed or longer than a year", () => {
    const { lifetimeSeconds } = NETWORK_CLAIM_LIMITS;
    assert.equal(lifetimeSeconds, 365 * DAY);
    const lasting = (seconds: number): NetworkClaim => sign({ expiresAt: SIGNED_AT + seconds });
    for (const seconds of [0, -1, -SIGNED_AT, lifetimeSeconds + 1, Number.MAX_SAFE_INTEGER - SIGNED_AT]) {
      refuses(lasting(seconds), "invalid-window", pinned({ now: SIGNED_AT }), seconds + " seconds");
    }
    for (const seconds of [1, lifetimeSeconds]) {
      accepts(lasting(seconds), pinned({ now: SIGNED_AT + seconds - 1 }), seconds + " seconds");
      refuses(lasting(seconds), "expired", pinned({ now: SIGNED_AT + seconds }), seconds + " seconds");
    }
  });

  await t.test("a time that is not whole seconds", () => {
    // Comparisons with NaN are false, so an unchecked NaN would mean that a claim never expires.
    for (const field of ["signedAt", "expiresAt"]) {
      for (const value of [undefined, null, NaN, Infinity, -Infinity, -1, NOW + 0.5, String(NOW), "never", true, Object(NOW), [NOW], 2 ** 53]) {
        refuses(sign({ [field]: value }), "missing-field", PINS, field + " " + String(value));
      }
    }
  });

  await t.test("the caller's age limit shortens the period and never extends it", () => {
    accepts(SIGNED, pinned({ maxAgeSeconds: 100 }));
    refuses(SIGNED, "expired", pinned({ maxAgeSeconds: 99 }));
    accepts(SIGNED, pinned({ now: SIGNED_AT, maxAgeSeconds: 0 }));
    refuses(SIGNED, "expired", pinned({ maxAgeSeconds: 0 }));
    refuses(SIGNED, "expired", pinned({ now: EXPIRES_AT, maxAgeSeconds: Number.MAX_SAFE_INTEGER }));
  });

  await t.test("a clock or age limit that is not whole seconds", () => {
    const CLOCKS = [null, NaN, Infinity, -1, NOW + 0.5, String(NOW), "", true, {}, [NOW], new Date(NOW * 1000), BigInt(NOW), 2 ** 53];
    for (const value of [undefined, ...CLOCKS]) refuses(SIGNED, "invalid-clock", pinned({ now: value }), "now " + String(value));
    for (const value of CLOCKS) refuses(SIGNED, "invalid-clock", pinned({ maxAgeSeconds: value }), "age " + String(value));
    for (const pins of [null, undefined, {}, 7, "pins", []]) {
      assert.deepEqual(gateSignedCreator(SIGNED, pins as never), { valid: false, reason: "invalid-clock" });
    }
  });
});

test("changing any one signed field is refused, whatever the pins say", async (t) => {
  // A new claim field compiles only once this table lists it. `moved` pins the changed value too,
  // so only the signature is left to refuse the claim.
  const CHANGED: { [Field in keyof Unsigned]-?: { value: unknown; reason: SignedCreatorFailure; moved?: SignedCreatorFailure } } = {
    version: { value: 3, reason: "unsupported-version" },
    network: { value: "solana-localnet", reason: "unsupported-network" },
    genesisHash: { value: LOCAL, reason: "unsupported-network" },
    mint: { value: OTHER_MINT, reason: "wrong-subject", moved: "bad-signature" },
    creator: { value: OTHER_CREATOR, reason: "wrong-creator", moved: "bad-signature" },
    name: { value: "Synthetic Wolf", reason: "bad-signature" },
    symbol: { value: "WOLF", reason: "bad-signature" },
    website: { value: "https://example.invalid/wolf", reason: "bad-signature" },
    signedAt: { value: SIGNED_AT + 1, reason: "bad-signature" },
    expiresAt: { value: EXPIRES_AT + 1, reason: "bad-signature" },
  };
  // The signed bytes hold the prefix and then exactly these fields.
  const parts = JSON.parse(Buffer.from(networkClaimMessage(UNSIGNED)).toString("utf8")) as unknown[];
  assert.deepEqual(parts, ["bark-claim:v2", ...Object.keys(CHANGED).map((field) => UNSIGNED[field as keyof Unsigned])]);
  accepts(SIGNED);

  for (const [field, { value, reason, moved }] of Object.entries(CHANGED)) {
    await t.test(field, () => {
      refuses({ ...SIGNED, [field]: value }, reason);
      if (moved !== undefined) refuses({ ...SIGNED, [field]: value }, moved, pinned({ [field]: value }));
    });
  }

  await t.test("every character of each free text field", () => {
    for (const field of ["name", "symbol", "website"] as const) {
      const text = UNSIGNED[field];
      for (let at = 0; at < text.length; at += 1) {
        const other = String.fromCharCode(text.charCodeAt(at) ^ 1);
        refuses({ ...SIGNED, [field]: text.slice(0, at) + other + text.slice(at + 1) }, "bad-signature", PINS, field + " " + at);
      }
    }
    refuses({ ...SIGNED, website: "" }, "bad-signature");
    refuses({ ...SIGNED, name: "Synthetic Hound\u200B" }, "bad-signature");
  });

  await t.test("any version but 2, also when that version was signed", () => {
    for (const version of [1, 3, 0, -2, 2.5, "2", true, null, undefined, NaN, Object(2), [2]]) {
      refuses(sign({ version }), "unsupported-version", PINS, String(version));
    }
  });
});

test("a claim of the wrong form is refused without being decoded or thrown on", async (t) => {
  await t.test("missing or mistyped text", () => {
    for (const field of ["mint", "creator", "name"]) {
      for (const value of [undefined, null, "", 7, {}, ["x"], Object("x"), { toJSON: () => "x" }]) {
        refuses(sign({ [field]: value }), "missing-field", PINS, field + " " + JSON.stringify(value));
      }
    }
    // An empty symbol or site passes, as in version 1, but null does not.
    for (const field of ["symbol", "website"]) {
      for (const value of [null, 7, {}, Object("x")]) {
        refuses(sign({ [field]: value }), "missing-field", PINS, field + " " + JSON.stringify(value));
      }
      accepts(sign({ [field]: "" }), PINS, field);
    }
    refuses(sign({ symbol: undefined }), "missing-field");
    for (const claim of [null, undefined, 7, "claim", [], {}, () => SIGNED]) {
      const reason = claim === null || claim === undefined ? "missing-field" : "unsupported-version";
      assert.deepEqual(gateSignedCreator(claim as never, PINS), { valid: false, reason });
    }
  });

  await t.test("a signature in any but its one canonical text", () => {
    for (const signature of [undefined, null]) refuses({ ...SIGNED, signature }, "missing-field");
    const good = SIGNED.signature;
    const bytes = Buffer.from(good, "base64");
    assert.equal(good.length, 88);
    const unusedBits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const VARIANTS: unknown[] = [
      "", 7, {}, true, Object(good), [good],
      good.slice(0, -1), good.slice(0, -2), good + "=", good + "\n", " " + good,
      "!" + good.slice(0, 85) + "==", // the right length, one foreign character
      good.slice(0, 85) + unusedBits[unusedBits.indexOf(good[85] as string) + 1] + "==",
      bytes.toString("hex"), base58(bytes),
      bytes.subarray(0, 63).toString("base64"),
      Buffer.concat([bytes, Buffer.alloc(1)]).toString("base64"), // 65 bytes also take 88 characters
      Buffer.concat([bytes, Buffer.alloc(2)]).toString("base64"),
    ];
    for (const signature of VARIANTS) refuses({ ...SIGNED, signature }, "malformed-signature", PINS, JSON.stringify(signature));
    accepts(SIGNED);
  });

  await t.test("a text field over its limit, and none at it", () => {
    assert.deepEqual(NETWORK_CLAIM_LIMITS, { nameLength: 128, symbolLength: 64, websiteLength: 2048, lifetimeSeconds: 31_536_000 });
    assert.ok(Object.isFrozen(NETWORK_CLAIM_LIMITS));
    for (const [field, limit] of [["name", 128], ["symbol", 64], ["website", 2048]] as const) {
      accepts(sign({ [field]: "x".repeat(limit) }), PINS, field);
      refuses(sign({ [field]: "x".repeat(limit + 1) }), "oversized-field", PINS, field);
    }
  });

  await t.test("huge text is refused by its length, before any encoding", (t) => {
    const huge = "1".repeat(8_000_000);
    const HUGE: Array<[change: object, reason: SignedCreatorFailure]> = [
      [{ network: huge }, "unsupported-network"],
      [{ network: "solana-localnet", genesisHash: huge }, "unsupported-network"],
      [{ mint: huge }, "wrong-subject"],
      [{ creator: huge }, "wrong-creator"],
      [{ name: huge }, "oversized-field"],
      [{ symbol: huge }, "oversized-field"],
      [{ website: huge }, "oversized-field"],
      [{ signature: huge }, "malformed-signature"],
    ];
    const stringify = t.mock.method(JSON, "stringify");
    const from = t.mock.method(Buffer, "from");
    const reasons = HUGE.map(([change]) => {
      const verdict = gate({ ...SIGNED, ...change });
      return verdict.valid ? "accepted" : verdict.reason;
    });
    const longest = Math.max(0, ...from.mock.calls.map(({ arguments: [value] }) => (value as { length: number }).length));
    const encoded = stringify.mock.callCount();
    const control = gate(SIGNED);
    const encodedByControl = stringify.mock.callCount() - encoded;
    stringify.mock.restore();
    from.mock.restore();
    assert.deepEqual(reasons, HUGE.map(([, reason]) => reason));
    assert.ok(longest <= 88, "decoded " + longest + " characters");
    assert.equal(encoded, 0, "no refused claim was encoded");
    // The spy does see a claim that reaches the signature check.
    assert.equal(control.valid, true);
    assert.equal(encodedByControl, 1);
  });
});

test("the verdict carries the verified values and nothing else", async (t) => {
  await t.test("unsigned extras are left out", () => {
    const verdict = gate({ ...SIGNED, telegram: "https://example.invalid/not-signed", verified: true });
    assert.deepEqual(verdict, { valid: true, claim: SIGNED });
  });

  await t.test("the verdict is frozen and separate from the input", () => {
    const input = { ...SIGNED };
    const verdict = gate(input);
    assert.ok(verdict.valid);
    input.name = "Copycat";
    assert.equal(verdict.claim.name, UNSIGNED.name);
    assert.ok(Object.isFrozen(verdict) && Object.isFrozen(verdict.claim));
    assert.ok(Object.isFrozen(gate(null)));
  });

  await t.test("each field is read once, so a second read cannot show other text", () => {
    const shifting = (values: object, later: Record<string, unknown>): { subject: object; reads: Record<string, number> } => {
      const reads: Record<string, number> = {};
      const subject = {};
      for (const [field, value] of Object.entries(values)) {
        Object.defineProperty(subject, field, {
          enumerable: true,
          get: () => {
            reads[field] = (reads[field] ?? 0) + 1;
            return reads[field] === 1 ? value : later[field];
          },
        });
      }
      return { subject, reads };
    };
    const claim = shifting(SIGNED, sign({ mint: OTHER_MINT, name: "Copycat" }, STRANGER) as never);
    const pins = shifting({ ...PINS, maxAgeSeconds: DAY }, { now: 0, maxAgeSeconds: 0 });
    assert.deepEqual(gate(claim.subject, pins.subject), { valid: true, claim: SIGNED });
    const once = (values: object): object => Object.fromEntries(Object.keys(values).map((field) => [field, 1]));
    assert.deepEqual(claim.reads, once(SIGNED));
    assert.deepEqual(pins.reads, once({ ...PINS, maxAgeSeconds: DAY }));
    // Genuine only from the second read on: the first read decides.
    refuses(shifting(sign({ name: "Copycat" }, STRANGER), SIGNED as never).subject, "bad-signature");
  });

  await t.test("a field that throws when read is a refusal", () => {
    const throwing = (values: object, field: string): object => Object.defineProperty({ ...values }, field, {
      get: () => {
        throw new Error("hostile getter");
      },
    });
    for (const field of Object.keys(SIGNED)) refuses(throwing(SIGNED, field), "missing-field", PINS, field);
    for (const field of [...Object.keys(PINS), "maxAgeSeconds"]) refuses(SIGNED, "invalid-clock", throwing(PINS, field), field);
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    refuses(proxy, "missing-field");
    refuses(SIGNED, "invalid-clock", proxy);
  });

  await t.test("the same input gives the same verdict and is not changed", () => {
    const claim = Object.freeze({ ...SIGNED });
    for (let round = 0; round < 3; round += 1) {
      accepts(claim);
      refuses(Object.freeze({ ...claim, name: "Copycat" }), "bad-signature");
    }
    assert.deepEqual(claim, SIGNED);
  });
});

test("only the creator's exact signature over the exact bytes is accepted", async (t) => {
  const signature = Buffer.from(SIGNED.signature, "base64");
  const GROUP_ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
  const fromLe = (bytes: Uint8Array): bigint => BigInt("0x" + Buffer.from(bytes).reverse().toString("hex"));
  const toLe = (value: bigint): Buffer => Buffer.from(value.toString(16).padStart(64, "0"), "hex").reverse();
  const sha512 = (...parts: Uint8Array[]): Buffer => createHash("sha512").update(Buffer.concat(parts)).digest();
  /** The scalar behind the test key (RFC 8032). Times the base point, it gives the public key. */
  const clamped = Buffer.from(sha512(CREATOR_BYTES).subarray(0, 32));
  clamped[0] = (clamped[0] as number) & 248;
  clamped[31] = ((clamped[31] as number) & 127) | 64;
  const scalar = fromLe(clamped);

  await t.test("any single bit of the signature flipped", () => {
    for (let bit = 0; bit < 512; bit += 1) {
      const flipped = Uint8Array.from(signature);
      flipped[bit >> 3] = (flipped[bit >> 3] as number) ^ (1 << (bit & 7));
      refuses(withSignature(flipped), "bad-signature", PINS, "bit " + bit);
    }
  });

  await t.test("the malleable twin with the group order added to S", () => {
    const twin = toLe(fromLe(signature.subarray(32)) + GROUP_ORDER);
    refuses(withSignature(Buffer.concat([signature.subarray(0, 32), twin])), "bad-signature");
  });

  await t.test("the creator's signature over the same fields under another prefix", () => {
    const fields = Object.values(UNSIGNED);
    const under = (prefix: string[]): NetworkClaim =>
      withSignature(SIGNER.sign(new TextEncoder().encode(JSON.stringify([...prefix, ...fields]))));
    accepts(under(["bark-claim:v2"]));
    for (const prefix of [[], ["bark-claim:v1"], ["BARK-CLAIM:V2"], ["bark-embed:v2"]]) {
      refuses(under(prefix), "bad-signature", PINS, JSON.stringify(prefix));
    }
  });

  await t.test("a signature that needs no private key, for every key of small order", () => {
    // The points of order dividing eight, from the curve equation alone. Nothing is copied from
    // the list in the source. Any curve point times the group order lands among them.
    const P = 2n ** 255n - 19n;
    const mod = (value: bigint): bigint => ((value % P) + P) % P;
    const power = (base: bigint, exponent: bigint): bigint => {
      let result = 1n;
      for (let b = mod(base), e = exponent; e > 0n; e >>= 1n, b = (b * b) % P) if (e & 1n) result = (result * b) % P;
      return result;
    };
    const inverse = (value: bigint): bigint => power(value, P - 2n);
    const D = mod(-121665n * inverse(121666n));
    type Point = { x: bigint; y: bigint };
    const add = (a: Point, b: Point): Point => {
      const cross = mod(D * mod(a.x * b.x) * mod(a.y * b.y));
      return { x: mod((a.x * b.y + b.x * a.y) * inverse(1n + cross)), y: mod((a.y * b.y + a.x * b.x) * inverse(1n - cross)) };
    };
    const times = (point: Point, count: bigint): Point => {
      let result: Point = { x: 0n, y: 1n };
      for (let p = point, n = count; n > 0n; n >>= 1n, p = add(p, p)) if (n & 1n) result = add(result, p);
      return result;
    };
    const lift = (y: bigint): Point | null => {
      const square = mod((y * y - 1n) * inverse(D * y * y + 1n));
      const root = power(square, (P + 3n) / 8n);
      for (const x of [root, mod(root * power(2n, (P - 1n) / 4n))]) if (mod(x * x) === square) return { x, y };
      return null;
    };
    let generator: Point | null = null;
    for (let y = 2n; generator === null; y += 1n) {
      const point = lift(y);
      const torsion = point === null ? null : times(point, GROUP_ORDER);
      // Order exactly eight: four times it is not the identity.
      if (torsion !== null && times(torsion, 4n).y !== 1n) generator = torsion;
    }
    const heights = new Set<bigint>();
    for (let n = 0n; n < 8n; n += 1n) heights.add(times(generator, n).y);
    assert.equal(heights.size, 5);
    // A height below 19 has a second text, itself plus P. Each text has two sign bits.
    const encodings = [...heights].flatMap((y) => (y < 19n ? [y, y + P] : [y])).flatMap((y) => [y, y + 2n ** 255n]).map(toLe);
    assert.equal(encodings.length, 14);
    assert.ok(encodings.some((bytes) => base58(bytes) === "1".repeat(32)), "the System Program id is one");

    // With a known S, R = S * B verifies once the hash cancels the key.
    const keyless = Buffer.concat([SIGNER.publicKey, toLe(scalar % GROUP_ORDER)]);
    // Node 22 accepts points of small order in crypto.verify. Node 24 refuses them there already.
    // The gate must refuse every forgery on both, so only the plain ed25519 checks use this.
    const nodeAcceptsIdentityKey = verifySignature(new Uint8Array(0), keyless, toLe(1n));
    let acceptedByPlainEd25519 = 0;
    for (const encoding of encodings) {
      const creator = base58(encoding);
      for (let attempt = 0; attempt < 48; attempt += 1) {
        const unsigned = { ...UNSIGNED, creator, signedAt: SIGNED_AT - attempt };
        const old = { version: 1, mint: MINT, creator, name: "Hound", symbol: "HOUND", signedAt: SIGNED_AT - attempt } as const;
        if (verifySignature(networkClaimMessage(unsigned), keyless, encoding)) acceptedByPlainEd25519 += 1;
        const forged = keyless.toString("base64");
        refuses({ ...unsigned, signature: forged }, "bad-signature", pinned({ creator }), creator);
        // The gate keeps a copy of the list in `verifyClaim`. Both must refuse the same keys.
        const verdict = verifyClaim({ ...old, signature: forged }, { now: NOW, expectedCreator: creator });
        assert.deepEqual(verdict, { valid: false, reason: "bad-signature" });
      }
    }
    if (nodeAcceptsIdentityKey) {
      assert.ok(acceptedByPlainEd25519 >= encodings.length, "the forgeries are real: " + acceptedByPlainEd25519);
    }

    // The holder of a real key can still pick R of small order. With R = identity, the equation
    // holds for S = hash times scalar. Only the check on R refuses it.
    const identity = toLe(1n);
    const message = networkClaimMessage(UNSIGNED);
    const h = fromLe(sha512(identity, SIGNER.publicKey, message)) % GROUP_ORDER;
    const chosen = Buffer.concat([identity, toLe((h * scalar) % GROUP_ORDER)]);
    assert.equal(verifySignature(message, chosen, SIGNER.publicKey), nodeAcceptsIdentityKey);
    refuses(withSignature(chosen), "bad-signature");
    for (const encoding of encodings) {
      refuses(withSignature(Buffer.concat([encoding, signature.subarray(32)])), "bad-signature");
    }
  });
});

test("faults are reported in one fixed order until none is left", () => {
  // Both arguments start with every fault at once. Each step names the reason given, then repairs
  // that fault alone, so a skipped check or an early success breaks the chain. A new reason does not
  // compile until EVERY lists it, and then it needs a step.
  let claim: Record<string, unknown> = {
    ...SIGNED, version: 1, network: "solana-mainnet", mint: "", creator: OTHER_CREATOR, name: "Another Hound",
    symbol: "x".repeat(65), expiresAt: SIGNED_AT, signature: "short",
  };
  let pins: Record<string, unknown> = { network: "solana-mainnet", genesisHash: LOCAL, now: NaN };
  const REPAIRS: Array<[reason: SignedCreatorFailure, repair: { claim?: object; pins?: object }]> = [
    ["invalid-clock", { pins: { now: SIGNED_AT - 61 } }],
    ["unsupported-network", { pins: { network: "solana-localnet" } }],
    ["subject-unpinned", { pins: { mint: OTHER_MINT } }],
    ["creator-unpinned", { pins: { creator: CREATOR } }],
    ["unsupported-version", { claim: { version: 2 } }],
    ["unsupported-network", { claim: { network: "solana-devnet" } }],
    ["missing-field", { claim: { mint: MINT } }],
    ["oversized-field", { claim: { symbol: UNSIGNED.symbol } }],
    ["invalid-window", { claim: { expiresAt: EXPIRES_AT } }],
    ["malformed-signature", { claim: { signature: SIGNED.signature } }],
    ["wrong-network", { pins: { network: "solana-devnet", genesisHash: DEVNET } }],
    ["wrong-subject", { pins: { mint: MINT } }],
    ["wrong-creator", { claim: { creator: CREATOR } }],
    ["bad-signature", { claim: { name: UNSIGNED.name } }],
    ["future-dated", { pins: { now: EXPIRES_AT } }],
    ["expired", { pins: { now: NOW } }],
  ];
  const EVERY: { [Reason in SignedCreatorFailure]: true } = {
    "bad-signature": true, "wrong-creator": true, "expired": true, "future-dated": true, "missing-field": true,
    "malformed-signature": true, "creator-unpinned": true, "unsupported-version": true, "invalid-clock": true,
    "unsupported-network": true, "wrong-network": true, "subject-unpinned": true, "wrong-subject": true,
    "invalid-window": true, "oversized-field": true,
  };
  assert.deepEqual([...new Set(REPAIRS.map(([reason]) => reason))].sort(), Object.keys(EVERY).sort());
  for (const [step, [reason, repair]] of REPAIRS.entries()) {
    refuses(claim, reason, pins, "step " + step + ", before the repair of " + reason);
    claim = { ...claim, ...repair.claim };
    pins = { ...pins, ...repair.pins };
  }
  accepts(claim as unknown as NetworkClaim, pins, "every fault repaired");
});

test("the gate module offers nothing that signs", () => {
  assert.deepEqual(Object.keys(gateModule).sort(), ["NETWORK_CLAIM_LIMITS", "gateSignedCreator", "networkClaimMessage"]);
});
