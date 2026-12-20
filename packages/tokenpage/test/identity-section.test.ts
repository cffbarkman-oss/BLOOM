import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  addressProblem,
  composeIdentitySection,
  IDENTITY_FIELD_TEXT,
  IDENTITY_PAGE_STATES,
  INVALID_ADDRESS_TEXT,
  type IdentityField,
  type IdentityFields,
  type IdentitySection,
  type IdentitySectionInput,
  type MintAccountRead,
  type OnChainObservation,
  type RegistryEntry,
} from "../src/identity-section.js";

// Synthetic fixtures only, offline. Addresses are base58 of made-up 32-byte values, built here.
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58(bytes: readonly number[]): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let text = "";
  for (; value > 0n; value /= 58n) text = ALPHABET.charAt(Number(value % 58n)) + text;
  return "1".repeat(zeros) + text;
}

function syntheticAddress(start: number): string {
  return base58(Array.from({ length: 32 }, (_, i) => (start + i * 7) % 256));
}

const NOW = 1_800_000_000;
const MINT = syntheticAddress(11);
const OTHER_MINT = syntheticAddress(12);
const HOLDER = syntheticAddress(13);
const MINT_SEEN: OnChainObservation = { source: "bark-read devnet", slot: 4_000, observedAt: NOW - 30 };
const META_SEEN: OnChainObservation = { source: "bark-read devnet metadata", slot: 4_002, observedAt: NOW - 20 };

type MintFacts = Extract<MintAccountRead, { state: "mint" }>;

function mintRead(overrides: Partial<MintFacts> = {}): MintFacts {
  return {
    state: "mint",
    address: MINT,
    observation: MINT_SEEN,
    decimals: 6,
    supply: 1_000_000_000_000_000n,
    mintAuthority: { present: false },
    freezeAuthority: { present: true, address: HOLDER },
    ...overrides,
  };
}

function entry(source: string, fields: Omit<RegistryEntry, "mint" | "source" | "observedAt">, observedAt = NOW - 60): RegistryEntry {
  return { mint: MINT, source, observedAt, ...fields };
}

function input(overrides: Partial<IdentitySectionInput> = {}): IdentitySectionInput {
  return {
    address: MINT,
    mint: mintRead(),
    metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: { name: "Bark Test", symbol: "BTEST" } },
    registry: { state: "observed", entries: [] },
    now: NOW,
    ...overrides,
  };
}

function fieldsOf(section: IdentitySection): IdentityFields {
  assert.ok(section.fields !== null, "expected fields in state " + section.state);
  return section.fields;
}

function observed<T>(field: IdentityField<T>): Extract<IdentityField<T>, { state: "observed" }> {
  assert.equal(field.state, "observed");
  return field as Extract<IdentityField<T>, { state: "observed" }>;
}

describe("addressProblem", () => {
  test("accepts base58 text of exactly 32 bytes", () => {
    assert.equal(addressProblem(MINT), null);
    assert.equal(addressProblem("1".repeat(32)), null, "32 zero bytes");
    const highest = base58(new Array<number>(32).fill(255));
    assert.equal(highest.length, 44);
    assert.equal(addressProblem(highest), null);
  });

  test("names empty, non-base58 and wrong-length input", () => {
    assert.equal(addressProblem(""), "empty");
    for (const bad of [MINT.slice(0, -1) + "0", "O" + MINT.slice(1), "I" + MINT.slice(1), "l" + MINT.slice(1)]) {
      assert.equal(addressProblem(bad), "not-base58", bad);
    }
    assert.equal(addressProblem(" " + MINT), "not-base58", "spaces are not trimmed here");
    assert.equal(addressProblem(MINT + "\n"), "not-base58");
    assert.equal(addressProblem("1".repeat(31)), "not-32-bytes");
    assert.equal(addressProblem("1".repeat(33)), "not-32-bytes");
    assert.equal(addressProblem("z".repeat(44)), "not-32-bytes", "44 characters can exceed 32 bytes");
    assert.equal(addressProblem(base58(new Array<number>(31).fill(9))), "not-32-bytes");
    assert.equal(addressProblem("2".repeat(5_000)), "not-32-bytes");
  });

  test("throws on a non-string", () => {
    assert.throws(() => addressProblem(42 as unknown as string), TypeError);
  });
});

describe("four page states", () => {
  test("exports exactly the four spec states", () => {
    assert.deepEqual([...IDENTITY_PAGE_STATES], ["invalid-address", "not-found", "unidentified", "identified"]);
    assert.ok(Object.isFrozen(IDENTITY_PAGE_STATES));
  });

  test("each of the four states is reachable", () => {
    const reached = new Set<string>([
      composeIdentitySection({ address: "not an address", now: NOW }).state,
      composeIdentitySection(input({ mint: { state: "no-account", address: MINT, observation: MINT_SEEN } })).state,
      composeIdentitySection(input({ metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: null } })).state,
      composeIdentitySection(input()).state,
    ]);
    assert.deepEqual([...reached].sort(), [...IDENTITY_PAGE_STATES].sort());
  });

  test("invalid address: no fields and no read", () => {
    const section = composeIdentitySection({ address: "0xdeadbeef", now: NOW });
    assert.deepEqual(section, {
      state: "invalid-address",
      address: "0xdeadbeef",
      reason: "not-base58",
      sentence: INVALID_ADDRESS_TEXT["not-base58"],
      fields: null,
      generatedAt: NOW,
    });
    const empty = composeIdentitySection({ address: "", now: NOW, mint: { state: "unknown" } });
    assert.equal(empty.state, "invalid-address");
    assert.equal(empty.state === "invalid-address" && empty.reason, "empty");
  });

  test("invalid address refuses any supplied read", () => {
    const address = "1".repeat(31);
    assert.throws(() => composeIdentitySection({ address, now: NOW, mint: { state: "unavailable", reason: "timeout" } }), RangeError);
    assert.throws(() => composeIdentitySection({ address, now: NOW, registry: { state: "observed", entries: [] } }), RangeError);
    assert.throws(
      () => composeIdentitySection({ address, now: NOW, metadata: { state: "observed", mint: address, observation: META_SEEN, record: null } }),
      RangeError,
    );
  });

  test("not found: no account at the slot", () => {
    const section = composeIdentitySection(input({
      mint: { state: "no-account", address: MINT, observation: MINT_SEEN },
      metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: null },
    }));
    assert.equal(section.state, "not-found");
    assert.equal(section.fields, null);
    if (section.state !== "not-found") return;
    assert.equal(section.reason, "no-account");
    assert.deepEqual(section.observation, MINT_SEEN);
    assert.deepEqual(section.listedBy, []);
    assert.equal(section.sentence, "No account exists at this address (read at slot 4000).");
  });

  test("not found: the account is not a token mint", () => {
    const section = composeIdentitySection(input({ mint: { state: "not-a-mint", address: MINT, observation: MINT_SEEN } }));
    assert.equal(section.state, "not-found");
    assert.equal(section.state === "not-found" && section.reason, "not-a-mint");
  });

  test("registry and leftover metadata never make a missing mint found", () => {
    const section = composeIdentitySection(input({
      mint: { state: "no-account", address: MINT, observation: MINT_SEEN },
      registry: { state: "observed", entries: [entry("list-b", { name: "Bark Test" }), entry("list-a", { symbol: "BTEST", decimals: 6 })] },
    }));
    assert.equal(section.state, "not-found");
    assert.equal(section.fields, null);
    if (section.state !== "not-found") return;
    assert.deepEqual(section.listedBy, [
      { provenance: "on-chain", source: META_SEEN.source },
      { provenance: "registry", source: "list-a" },
      { provenance: "registry", source: "list-b" },
    ]);
    assert.match(section.sentence, /Still listed as a token by bark-read devnet metadata, list-a, list-b; the mint read wins\.$/);
  });

  test("an unread mint is unresolved, never not found", () => {
    const section = composeIdentitySection(input({ mint: undefined }));
    assert.equal(section.state, "unresolved");
    assert.ok(!(IDENTITY_PAGE_STATES as readonly string[]).includes(section.state));
    if (section.state !== "unresolved") return;
    assert.equal(section.reason, "not-read");
    const fields = fieldsOf(section);
    for (const field of [fields.decimals, fields.supply, fields.mintAuthority, fields.freezeAuthority]) {
      assert.deepEqual(field, { state: "unknown", reason: "not-read", text: IDENTITY_FIELD_TEXT["not-read"], claims: [] });
    }
    // On-chain metadata was read, so the name is still shown with its own source.
    assert.equal(observed(fields.name).value, "Bark Test");
  });

  test("a failed mint read is unresolved with unavailable fields", () => {
    const section = composeIdentitySection(input({ mint: { state: "unavailable", reason: "rpc timeout" } }));
    assert.equal(section.state, "unresolved");
    assert.equal(section.state === "unresolved" && section.reason, "source-error");
    assert.equal(section.sentence, "The address could not be read (rpc timeout); whether a token exists here is unknown.");
    const fields = fieldsOf(section);
    for (const field of [fields.decimals, fields.supply, fields.mintAuthority, fields.freezeAuthority]) {
      assert.deepEqual(field, {
        state: "unavailable",
        reason: "source-error",
        text: IDENTITY_FIELD_TEXT["source-error"],
        detail: "mint account: rpc timeout",
      });
    }
  });

  test("unidentified: mint read, no name or symbol anywhere", () => {
    const section = composeIdentitySection(input({
      metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: null },
    }));
    assert.equal(section.state, "unidentified");
    assert.match(section.sentence, /no name or symbol is known: on-chain facts only\.$/);
    const fields = fieldsOf(section);
    assert.deepEqual(fields.name, { state: "unknown", reason: "none-found", text: IDENTITY_FIELD_TEXT["none-found"], claims: [] });
    assert.equal(fields.symbol.state === "unknown" && fields.symbol.reason, "none-found");
    assert.equal(observed(fields.decimals).value, 6, "raw on-chain facts are still shown");
  });

  test("unidentified says why metadata is missing", () => {
    const unread = fieldsOf(composeIdentitySection(input({ metadata: undefined })));
    assert.equal(unread.name.state === "unknown" && unread.name.reason, "not-read");
    const failed = composeIdentitySection(input({
      metadata: { state: "unavailable", reason: "metadata rpc down" },
      registry: { state: "unavailable", reason: "list fetch failed" },
    }));
    assert.equal(failed.state, "unidentified");
    assert.deepEqual(fieldsOf(failed).symbol, {
      state: "unavailable",
      reason: "source-error",
      text: IDENTITY_FIELD_TEXT["source-error"],
      detail: "on-chain metadata: metadata rpc down; registry: list fetch failed",
    });
  });

  test("identified from on-chain metadata", () => {
    const section = composeIdentitySection(input());
    assert.equal(section.state, "identified");
    assert.equal(section.sentence, "Token mint found (read at slot 4000).");
    assert.equal(section.state === "identified" && section.observation.slot, 4_000);
    assert.equal(section.generatedAt, NOW);
  });

  test("identified from a registry alone, labelled as registry", () => {
    const section = composeIdentitySection(input({
      metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: null },
      registry: { state: "observed", entries: [entry("list-a", { symbol: "BTEST" })] },
    }));
    assert.equal(section.state, "identified");
    const symbol = observed(fieldsOf(section).symbol);
    assert.equal(symbol.provenance, "registry");
    assert.equal(symbol.slot, null);
    assert.equal(symbol.source, "list-a");
    assert.equal(fieldsOf(section).name.state, "unknown");
  });
});

describe("authority vocabulary", () => {
  test("observed authorities are exactly present or revoked", () => {
    const readings = [
      { present: true, address: HOLDER },
      { present: true, address: null },
      { present: false },
    ] as const;
    const statuses = new Set<string>();
    for (const mintAuthority of readings) {
      for (const freezeAuthority of readings) {
        const fields = fieldsOf(composeIdentitySection(input({ mint: mintRead({ mintAuthority, freezeAuthority }) })));
        for (const field of [fields.mintAuthority, fields.freezeAuthority]) statuses.add(observed(field).value.status);
      }
    }
    assert.deepEqual([...statuses].sort(), ["present", "revoked"]);
  });

  test("present keeps the holder; absent reads revoked", () => {
    const fields = fieldsOf(composeIdentitySection(input({
      mint: mintRead({ mintAuthority: { present: true, address: null }, freezeAuthority: { present: false } }),
    })));
    assert.deepEqual(observed(fields.mintAuthority).value, { status: "present", holder: null });
    assert.deepEqual(observed(fields.freezeAuthority).value, { status: "revoked" });
    const held = fieldsOf(composeIdentitySection(input()));
    assert.deepEqual(observed(held.freezeAuthority).value, { status: "present", holder: HOLDER });
  });

  test("an authority the read did not report is unknown, not revoked", () => {
    const fields = fieldsOf(composeIdentitySection(input({ mint: mintRead({ mintAuthority: null, freezeAuthority: null }) })));
    for (const field of [fields.mintAuthority, fields.freezeAuthority]) {
      assert.deepEqual(field, { state: "unknown", reason: "not-reported", text: IDENTITY_FIELD_TEXT["not-reported"], claims: [] });
    }
  });

  test("refuses a malformed authority reading", () => {
    const bad = [
      { present: true, address: "not-an-address" },
      { present: "yes" },
      { present: true, address: 7 },
      "revoked",
    ];
    for (const reading of bad) {
      assert.throws(
        () => composeIdentitySection(input({ mint: mintRead({ mintAuthority: reading as never }) })),
        (error: unknown) => error instanceof TypeError || error instanceof RangeError,
        JSON.stringify(reading),
      );
    }
  });
});

describe("per-field source and provenance", () => {
  test("every observed field names its own source, time and slot", () => {
    const fields = fieldsOf(composeIdentitySection(input()));
    for (const field of [fields.decimals, fields.supply, fields.mintAuthority, fields.freezeAuthority]) {
      const seen = observed<unknown>(field);
      assert.equal(seen.provenance, "on-chain");
      assert.equal(seen.source, MINT_SEEN.source);
      assert.equal(seen.slot, MINT_SEEN.slot);
      assert.equal(seen.observedAt, MINT_SEEN.observedAt);
      assert.deepEqual(seen.disagreeing, []);
    }
    for (const field of [fields.name, fields.symbol]) {
      const seen = observed(field);
      assert.equal(seen.provenance, "on-chain");
      assert.equal(seen.source, META_SEEN.source);
      assert.equal(seen.slot, META_SEEN.slot);
      assert.equal(seen.observedAt, META_SEEN.observedAt);
    }
  });

  test("registry never overrides on-chain name or symbol", () => {
    const fields = fieldsOf(composeIdentitySection(input({
      registry: {
        state: "observed",
        entries: [
          entry("list-b", { name: "USD Coin", symbol: "USDC" }, NOW - 5),
          entry("list-a", { name: "Bark Test", symbol: "BTEST" }),
        ],
      },
    })));
    const name = observed(fields.name);
    assert.equal(name.value, "Bark Test");
    assert.equal(name.provenance, "on-chain");
    assert.deepEqual(name.disagreeing, [{ value: "USD Coin", source: "list-b", observedAt: NOW - 5 }]);
    const symbol = observed(fields.symbol);
    assert.equal(symbol.value, "BTEST");
    assert.deepEqual(symbol.disagreeing.map((claim) => claim.value), ["USDC"]);
  });

  test("registry decimals never override or fill on-chain decimals", () => {
    const registry = { state: "observed", entries: [entry("list-a", { decimals: 9 }), entry("list-b", { decimals: 6 })] } as const;
    const shown = observed(fieldsOf(composeIdentitySection(input({ registry }))).decimals);
    assert.equal(shown.value, 6);
    assert.equal(shown.provenance, "on-chain");
    assert.deepEqual(shown.disagreeing, [{ value: 9, source: "list-a", observedAt: NOW - 60 }]);
    const unreported = fieldsOf(composeIdentitySection(input({ registry, mint: mintRead({ decimals: null }) }))).decimals;
    assert.equal(unreported.state, "unknown");
    assert.equal(unreported.state === "unknown" && unreported.reason, "not-reported");
    assert.deepEqual(unreported.state === "unknown" && unreported.claims.map((claim) => claim.value), [9, 6]);
    const failed = fieldsOf(composeIdentitySection(input({ registry, mint: { state: "unavailable", reason: "down" } }))).decimals;
    assert.equal(failed.state, "unavailable");
  });

  test("registries that disagree leave the name unknown", () => {
    const fields = fieldsOf(composeIdentitySection(input({
      metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: null },
      registry: { state: "observed", entries: [entry("list-b", { name: "Bark Two" }), entry("list-a", { name: "Bark One" })] },
    })));
    assert.deepEqual(fields.name, {
      state: "unknown",
      reason: "registries-disagree",
      text: IDENTITY_FIELD_TEXT["registries-disagree"],
      claims: [
        { value: "Bark One", source: "list-a", observedAt: NOW - 60 },
        { value: "Bark Two", source: "list-b", observedAt: NOW - 60 },
      ],
    });
  });

  test("agreeing registries name the newest one, whatever the input order", () => {
    const entries = [
      entry("list-c", { name: "Bark Test" }, NOW - 100),
      entry("list-b", { name: "Bark Test" }, NOW - 10),
      entry("list-a", { name: "Bark Test" }, NOW - 10),
    ];
    const picks = [entries, [...entries].reverse()].map((list) => observed(fieldsOf(composeIdentitySection(input({
      metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: null },
      registry: { state: "observed", entries: list },
    }))).name));
    for (const pick of picks) {
      assert.equal(pick.source, "list-a", "the tie at NOW - 10 goes to the first source by name");
      assert.equal(pick.observedAt, NOW - 10);
      assert.equal(pick.provenance, "registry");
    }
  });

  test("padded or empty on-chain names", () => {
    const padded = fieldsOf(composeIdentitySection(input({
      metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: { name: "Bark Test\u0000\u0000\u0000", symbol: " BTEST " } },
    })));
    assert.equal(observed(padded.name).value, "Bark Test");
    assert.equal(observed(padded.symbol).value, "BTEST");
    const empty = fieldsOf(composeIdentitySection(input({
      metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: { name: "\u0000\u0000", symbol: "" } },
      registry: { state: "observed", entries: [entry("list-a", { name: "Bark Test" })] },
    })));
    assert.equal(observed(empty.name).provenance, "registry", "an empty on-chain name is no name");
    assert.equal(empty.symbol.state === "unknown" && empty.symbol.reason, "none-found");
  });
});

describe("supply", () => {
  test("unknown supply is never 0", () => {
    const section = composeIdentitySection(input({ mint: mintRead({ supply: null }) }));
    const supply = fieldsOf(section).supply;
    assert.deepEqual(supply, { state: "unknown", reason: "not-reported", text: IDENTITY_FIELD_TEXT["not-reported"], claims: [] });
    assert.ok(!("value" in supply));
    assert.equal(fieldsOf(composeIdentitySection(input({ mint: undefined }))).supply.state, "unknown");
  });

  test("a registry supply is ignored", () => {
    const listing = { ...entry("list-a", { name: "Bark Test" }), supply: 0n } as RegistryEntry;
    const supply = fieldsOf(composeIdentitySection(input({
      mint: mintRead({ supply: null }),
      registry: { state: "observed", entries: [listing] },
    }))).supply;
    assert.equal(supply.state, "unknown");
  });

  test("observed zero and u64 maximum are real values", () => {
    const zero = observed(fieldsOf(composeIdentitySection(input({ mint: mintRead({ supply: 0n }) }))).supply);
    assert.equal(zero.value, 0n);
    assert.equal(zero.provenance, "on-chain");
    const max = (1n << 64n) - 1n;
    assert.equal(observed(fieldsOf(composeIdentitySection(input({ mint: mintRead({ supply: max }) }))).supply).value, max);
  });

  test("refuses a supply outside u64 or not a bigint", () => {
    for (const supply of [-1n, 1n << 64n, 1_000 as unknown as bigint, "0" as unknown as bigint]) {
      assert.throws(() => composeIdentitySection(input({ mint: mintRead({ supply }) })), RangeError, String(supply));
    }
  });
});

describe("contradictory or malformed reads", () => {
  test("refuses facts about another mint", () => {
    assert.throws(() => composeIdentitySection(input({ mint: mintRead({ address: OTHER_MINT }) })), /another address/);
    assert.throws(
      () => composeIdentitySection(input({ metadata: { state: "observed", mint: OTHER_MINT, observation: META_SEEN, record: null } })),
      /another mint/,
    );
    assert.throws(
      () => composeIdentitySection(input({ registry: { state: "observed", entries: [{ ...entry("list-a", {}), mint: OTHER_MINT }] } })),
      /another mint/,
    );
  });

  test("refuses a duplicate registry source", () => {
    const entries = [entry("list-a", { name: "Bark Test" }), entry("list-a", { name: "Bark Test" })];
    assert.throws(() => composeIdentitySection(input({ registry: { state: "observed", entries } })), /listed twice/);
  });

  test("refuses observations after now and malformed slots", () => {
    assert.throws(() => composeIdentitySection(input({ mint: mintRead({ observation: { ...MINT_SEEN, observedAt: NOW + 1 } }) })), RangeError);
    assert.throws(() => composeIdentitySection(input({ mint: mintRead({ observation: { ...MINT_SEEN, slot: -1 } }) })), RangeError);
    assert.throws(() => composeIdentitySection(input({ mint: mintRead({ observation: { ...MINT_SEEN, slot: 1.5 } }) })), RangeError);
    assert.throws(
      () => composeIdentitySection(input({ registry: { state: "observed", entries: [entry("list-a", {}, NOW + 1)] } })),
      RangeError,
    );
    assert.throws(() => composeIdentitySection(input({ now: -1 })), RangeError);
  });

  test("refuses bad decimals and non-string names", () => {
    for (const decimals of [256, -1, 1.5]) {
      assert.throws(() => composeIdentitySection(input({ mint: mintRead({ decimals }) })), RangeError, String(decimals));
      assert.throws(
        () => composeIdentitySection(input({ registry: { state: "observed", entries: [entry("list-a", { decimals })] } })),
        RangeError,
      );
    }
    assert.throws(
      () => composeIdentitySection(input({ metadata: { state: "observed", mint: MINT, observation: META_SEEN, record: { name: 7 as unknown as string, symbol: "B" } } })),
      TypeError,
    );
    assert.throws(() => composeIdentitySection(input({ mint: { state: "unavailable", reason: " " } })), TypeError);
    assert.throws(() => composeIdentitySection(input({ mint: { state: "found" } as unknown as MintAccountRead })), TypeError);
  });

  test("is deterministic and does not alias its input", () => {
    const first = composeIdentitySection(input());
    const again = composeIdentitySection(input());
    assert.deepEqual(first, again);
    if (first.state !== "identified") return assert.fail("expected identified");
    assert.notEqual(first.observation, MINT_SEEN);
  });
});
