import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { encodeBase58, readToken2022Mint, type Token2022Mint } from "@bark/solana";
import { FLAG_REASON_TEXT, type AddressSlot, type Fact, type FactSource } from "../src/authority-flags.js";
import {
  assessTransferRestrictionFlags,
  missingTransferRestrictionFacts,
  TRANSFER_RESTRICTION_FLAG_IDS,
  transferRestrictionFactsOfMint,
  type SourcedTransferRestrictionFacts,
  type TransferRestrictionFacts,
  type TransferRestrictionFlag,
  type TransferRestrictionFlagId,
  type TransferRestrictionReport,
} from "../src/transfer-restriction-flags.js";

/*
 * Recorded bytes: the mint accounts below were read from devnet on 17 Dec 2026
 * (the same recordings as mint-facts-read.test.ts). Synthetic mints are built
 * here from the documented Token-2022 layout (solana-program/token-2022 at
 * bb1cb315): the 82-byte base, zero padding to byte 165, the account type
 * byte, then TLV entries. Offline and deterministic.
 */

const MINT = "So11111111111111111111111111111111111111112";
const AT = 1_797_524_800;
const AT_TEXT = "2026-12-17T16:26:40.000Z";
const SLOT = 534_121_343;
const NOT_INTEGRATED_TEXT = "Unavailable — analysis not integrated";

/** The wrapped SOL mint (SPL Token), with no mint and no freeze authority. Recorded. */
const NATIVE_HEX =
  "000000000000000000000000000000000000000000000000000000000000000000000000000000000000000009010000" +
  "00000000000000000000000000000000000000000000000000000000000000000000";

/** Circle's devnet USDC mint (SPL Token), freeze authority set. Recorded. */
const USDC_HEX =
  "01000000eb8544cf9118277a9632e9995066651bbfb1408b8573ebc02e53efab5abf0e0b8f4326111abdcbfd06010100" +
  "0000a80633ff067d88dfa5d4357bf44e26cecccf0866688103c6ba609fa44c18d208";

/**
 * PayPal USD on devnet (Token-2022). Extensions: MintCloseAuthority,
 * PermanentDelegate, TransferFeeConfig, ConfidentialTransferMint,
 * ConfidentialTransferFeeConfig, TransferHook, MetadataPointer, TokenMetadata.
 * No pause, default-state or non-transferable extension. Recorded.
 */
const PYUSD_HEX = [
  "0100000087546274de811ec904d381ad6a09ef41023c33cfd8d93bb0afcad5a069af30b2f0dce42b53f2110006010100",
  "0000b6036866c820320fd300c6478964433790f04ee6a7e055cca27f270f2200e52b0000000000000000000000000000",
  "000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000103002000e0b97c973edb17c07f08dd02b608453df1be4aac1180",
  "6acdd13bafe44ca410600c002000b6036866c820320fd300c6478964433790f04ee6a7e055cca27f270f2200e52b0100",
  "6c00e0b97c973edb17c07f08dd02b608453df1be4aac11806acdd13bafe44ca41060e0b97c973edb17c07f08dd02b608",
  "453df1be4aac11806acdd13bafe44ca41060000000000000000084020000000000000000000000000000000084020000",
  "000000000000000000000000000004004100e0b97c973edb17c07f08dd02b608453df1be4aac11806acdd13bafe44ca4",
  "106000000000000000000000000000000000000000000000000000000000000000000010008100e0b97c973edb17c07f",
  "08dd02b608453df1be4aac11806acdd13bafe44ca410607c55fbb4cc7c789ae85e6e801018fc03532fe18b4aa6cf5806",
  "447c8d81656f730100000000000000000000000000000000000000000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000000000e004000e0b97c973edb17c07f08dd02b608453df1be4aac",
  "11806acdd13bafe44ca41060000000000000000000000000000000000000000000000000000000000000000012004000",
  "e0b97c973edb17c07f08dd02b608453df1be4aac11806acdd13bafe44ca41060ab509f9421b12a55db3950fdb3758b3c",
  "0d6c175f034c0e41e77ea5f099113e0e1300b100e0b97c973edb17c07f08dd02b608453df1be4aac11806acdd13bafe4",
  "4ca41060ab509f9421b12a55db3950fdb3758b3c0d6c175f034c0e41e77ea5f099113e0e0a00000050617950616c2055",
  "53440500000050595553445200000068747470733a2f2f746f6b656e2d6d657461646174612e7061786f732e636f6d2f",
  "70797573645f6d657461646174612f73616e64626f782f736f6c616e612f70797573645f6d657461646174612e6a736f",
  "6e00000000",
].join("");
/** Freeze authority of the devnet PYUSD mint. */
const PYUSD_FREEZE = "DFWDTsWsyGgFLbVARTS92wHDKK2hwTUNk71uPM3mf16S";
/** Holds the close authority of the devnet PYUSD mint. */
const PYUSD_ADMIN = "G8ENSYKVGPbRTbcN1BxXuRMYeCq13271UjCUrrpZTJ4X";

/** Synthetic keys: 32 bytes of one value each, and their base58 forms. */
const KEY_FREEZE = new Uint8Array(32).fill(4);
const KEY_CLOSE = new Uint8Array(32).fill(5);
const KEY_PAUSE = new Uint8Array(32).fill(6);
const PAUSE_ADDRESS = encodeBase58(KEY_PAUSE);

// ---------------------------------------------------------------- byte builders

function bytesOf(hex: string): Uint8Array {
  return new Uint8Array(Buffer.from(hex, "hex"));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function u16(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, value >> 8);
}

function option(key: Uint8Array | null): Uint8Array {
  return concat(Uint8Array.of(key === null ? 0 : 1, 0, 0, 0), key ?? new Uint8Array(32));
}

/** A TLV entry: type u16, length u16, value. */
function entry(type: number, value: Uint8Array = new Uint8Array(0)): Uint8Array {
  return concat(u16(type), u16(value.length), value);
}

/** A Token-2022 mint: no mint authority, supply 1, 6 decimals, then `freeze` and the TLV `entries`. */
function token2022(entries: Uint8Array[], freeze: Uint8Array | null = KEY_FREEZE): Uint8Array {
  const base = concat(option(null), Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0), Uint8Array.of(6, 1), option(freeze));
  return concat(base, new Uint8Array(165 - 82), Uint8Array.of(1), ...entries);
}

const CLOSE = (key: Uint8Array): Uint8Array => entry(3, key);
const DEFAULT_STATE = (code: number): Uint8Array => entry(6, Uint8Array.of(code));
const NON_TRANSFERABLE = entry(9);
/** Upstream PausableConfig: a 32-byte authority (all zero for none), then a paused byte. Never decoded here. */
const PAUSABLE = (authority: Uint8Array, paused: number): Uint8Array => entry(26, concat(authority, Uint8Array.of(paused)));

// ---------------------------------------------------------------- helpers

function barkRead(slot: number | null = SLOT): FactSource {
  return { kind: "bark-read", source: "Solana devnet RPC", observedAt: AT, slot, commitment: "finalized" };
}

const SCOPE = "Scope: this mint account, Bark read via Solana devnet RPC at slot " + SLOT + " (finalized, " + AT_TEXT + ").";

function sourced(facts: TransferRestrictionFacts, source: FactSource = barkRead()): SourcedTransferRestrictionFacts {
  return { mint: MINT, source, facts };
}

function assessMint(bytes: Uint8Array, program: "spl-token" | "token-2022" = "token-2022"): TransferRestrictionReport {
  return assessTransferRestrictionFlags(MINT, sourced(transferRestrictionFactsOfMint(readToken2022Mint(bytes), program)));
}

function flag(report: TransferRestrictionReport, id: TransferRestrictionFlagId): TransferRestrictionFlag {
  const found = report.flags.find((item) => item.id === id);
  assert.ok(found, "flag " + id);
  return found;
}

function seen<T>(value: T): Fact<T> {
  return { status: "observed", value };
}

const NOBODY: AddressSlot = { present: false };

/** Every setting observed absent, freeze authority revoked. */
function absentFacts(): TransferRestrictionFacts {
  return {
    closeAuthority: seen({ extension: false }),
    pause: seen({ extension: false }),
    nonTransferable: seen(false),
    defaultAccountState: seen({ extension: false }),
    freezeAuthority: seen(NOBODY),
  };
}

/** [status, reason] of each flag in report order. */
function states(report: TransferRestrictionReport): [string, string | null][] {
  return report.flags.map((item) => [item.status, item.reason]);
}

function partStates(report: TransferRestrictionReport): [string, string, string | null][] {
  return flag(report, "transfer-blocked").parts.map((part) => [part.id, part.status, part.reason]);
}

const NOT_BLOCKED_TEXT = "No non-transferable extension. No default-account-state extension. No pause extension. ";

// ---------------------------------------------------------------- classic SPL Token mints (Do 2)

describe("classic SPL Token mint", () => {
  test("recorded wrapped SOL: all three observed absent with scope", () => {
    const report = assessMint(bytesOf(NATIVE_HEX), "spl-token");
    assert.deepEqual(report.flags.map((item) => item.id), [...TRANSFER_RESTRICTION_FLAG_IDS]);
    assert.deepEqual(states(report), [["observed-false", null], ["observed-false", null], ["observed-false", null]]);
    assert.equal(flag(report, "close-authority").text, "No mint close authority extension. " + SCOPE);
    assert.equal(flag(report, "pause-authority").text, "No pause extension. " + SCOPE);
    assert.equal(flag(report, "transfer-blocked").text, NOT_BLOCKED_TEXT + SCOPE);
    for (const item of report.flags) {
      assert.deepEqual(item.basis, [barkRead()]);
      assert.deepEqual(item.addresses, []);
      // No key can switch these on later: a mint gets no new extension after it is created.
      assert.equal(item.changeAuthority, null);
    }
    assert.deepEqual(partStates(report), [
      ["non-transferable", "observed-false", null],
      ["default-frozen", "observed-false", null],
      ["paused", "observed-false", null],
    ]);
    assert.deepEqual(report.checks, { total: 3, observedByBarkRead: 3, observedByProviderOnly: 0, unknown: 0, unavailable: 0 });
  });

  test("recorded USDC with a freeze authority is still not blocked", () => {
    const report = assessMint(bytesOf(USDC_HEX), "spl-token");
    assert.deepEqual(states(report), [["observed-false", null], ["observed-false", null], ["observed-false", null]]);
    assert.equal(flag(report, "transfer-blocked").text, NOT_BLOCKED_TEXT + SCOPE);
  });

  test("a classic mint with extensions is a contract error", () => {
    const decoded = readToken2022Mint(token2022([NON_TRANSFERABLE]));
    assert.throws(() => transferRestrictionFactsOfMint(decoded, "spl-token"), /classic SPL Token mint has no extensions/);
  });
});

// ---------------------------------------------------------------- default-frozen (Do 1)

describe("default account state", () => {
  test("default frozen is transfer-blocked observed-true", () => {
    const report = assessMint(token2022([DEFAULT_STATE(2)]));
    const blocked = flag(report, "transfer-blocked");
    assert.equal(blocked.status, "observed-true");
    assert.equal(blocked.reason, null);
    assert.equal(blocked.text, "New token accounts start frozen; the freeze authority can thaw them. " + SCOPE);
    assert.equal(blocked.changeAuthority, "observed-true");
    assert.deepEqual(partStates(report), [
      ["non-transferable", "observed-false", null],
      ["default-frozen", "observed-true", null],
      ["paused", "observed-false", null],
    ]);
    assert.deepEqual(report.checks, { total: 3, observedByBarkRead: 3, observedByProviderOnly: 0, unknown: 0, unavailable: 0 });
  });

  test("default frozen with the freeze authority revoked cannot be thawed", () => {
    const blocked = flag(assessMint(token2022([DEFAULT_STATE(2)], null)), "transfer-blocked");
    assert.equal(blocked.status, "observed-true");
    assert.equal(blocked.text, "New token accounts start frozen; freeze authority revoked, so they cannot be thawed. " + SCOPE);
    assert.equal(blocked.changeAuthority, "observed-false");
  });

  test("default initialized pairs with the freeze authority (S-17)", () => {
    const present = flag(assessMint(token2022([DEFAULT_STATE(1)])), "transfer-blocked");
    assert.equal(present.status, "observed-false");
    assert.equal(present.changeAuthority, "observed-true");
    assert.equal(
      present.text,
      "No non-transferable extension. New token accounts start unfrozen now; the freeze authority can set this default to frozen instead. " +
        "No pause extension. " + SCOPE,
    );
    const revoked = flag(assessMint(token2022([DEFAULT_STATE(1)], null)), "transfer-blocked");
    assert.equal(revoked.status, "observed-false");
    assert.equal(revoked.changeAuthority, "observed-false");
    assert.match(revoked.text, /New token accounts start unfrozen now; freeze authority revoked\./);
  });

  test("default frozen with the freeze authority not known says so", () => {
    const facts = absentFacts();
    facts.defaultAccountState = seen({ extension: true, state: "frozen" });
    facts.freezeAuthority = { status: "unknown", reason: "field-missing" };
    const blocked = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    assert.equal(blocked.status, "observed-true");
    assert.equal(blocked.text, "New token accounts start frozen; freeze authority not known. " + SCOPE);
    assert.equal(blocked.changeAuthority, "unknown");
  });
});

// ---------------------------------------------------------------- non-transferable and close authority

describe("non-transferable and close authority", () => {
  test("a non-transferable mint is blocked", () => {
    const blocked = flag(assessMint(token2022([NON_TRANSFERABLE])), "transfer-blocked");
    assert.equal(blocked.status, "observed-true");
    assert.equal(blocked.text, "Non-transferable: holders cannot transfer this token. " + SCOPE);
    assert.equal(blocked.changeAuthority, null);
  });

  test("every blocking setting is listed when several hold", () => {
    const blocked = flag(assessMint(token2022([NON_TRANSFERABLE, DEFAULT_STATE(2)], null)), "transfer-blocked");
    assert.equal(blocked.status, "observed-true");
    assert.equal(
      blocked.text,
      "Non-transferable: holders cannot transfer this token. " +
        "New token accounts start frozen; freeze authority revoked, so they cannot be thawed. " + SCOPE,
    );
  });

  test("recorded PYUSD: close authority present, transfers not blocked", () => {
    const report = assessMint(bytesOf(PYUSD_HEX));
    const close = flag(report, "close-authority");
    assert.equal(close.status, "observed-true");
    assert.equal(close.label, "Mint close authority");
    assert.deepEqual(close.addresses, [PYUSD_ADMIN]);
    assert.equal(
      close.text,
      "Mint close authority present, held by " + PYUSD_ADMIN + "; it can close the mint account once the supply is 0. " + SCOPE,
    );
    assert.deepEqual(states(report).slice(1), [["observed-false", null], ["observed-false", null]]);
    // Decoder sanity: the recorded freeze authority is what the default-state pairing would use.
    assert.equal(readToken2022Mint(bytesOf(PYUSD_HEX)).freezeAuthority?.toBase58(), PYUSD_FREEZE);
  });

  test("a close extension with an all-zero key is revoked", () => {
    const close = flag(assessMint(token2022([CLOSE(new Uint8Array(32))])), "close-authority");
    assert.equal(close.status, "observed-false");
    assert.equal(close.text, "Mint close authority revoked. " + SCOPE);
    const held = flag(assessMint(token2022([CLOSE(KEY_CLOSE)])), "close-authority");
    assert.equal(held.status, "observed-true");
    assert.equal(held.addresses.length, 1);
  });

  test("a close authority without a reported address", () => {
    const facts = absentFacts();
    facts.closeAuthority = seen({ extension: true, authority: { present: true, address: null } });
    const close = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "close-authority");
    assert.equal(close.status, "observed-true");
    assert.deepEqual(close.addresses, []);
    assert.match(close.text, /^Mint close authority present, address not reported;/);
  });
});

// ---------------------------------------------------------------- Pausable (Do 3)

describe("pausable extension", () => {
  test("an undecoded Pausable is unavailable not-integrated", () => {
    const report = assessMint(token2022([PAUSABLE(KEY_PAUSE, 0)]));
    const pause = flag(report, "pause-authority");
    assert.equal(pause.status, "unavailable");
    assert.equal(pause.reason, "not-integrated");
    assert.equal(pause.text, NOT_INTEGRATED_TEXT);
    assert.deepEqual(pause.basis, []);
    const blocked = flag(report, "transfer-blocked");
    assert.equal(blocked.status, "unavailable");
    assert.equal(blocked.reason, "not-integrated");
    assert.equal(blocked.text, NOT_INTEGRATED_TEXT);
    assert.deepEqual(partStates(report), [
      ["non-transferable", "observed-false", null],
      ["default-frozen", "observed-false", null],
      ["paused", "unavailable", "not-integrated"],
    ]);
    assert.deepEqual(report.checks, { total: 3, observedByBarkRead: 1, observedByProviderOnly: 0, unknown: 0, unavailable: 2 });
  });

  test("Pausable bytes that look revoked are never read as revoked", () => {
    // Zero authority and paused 0 would read "revoked, not paused" if decoded; this module must not guess.
    for (const bytes of [PAUSABLE(new Uint8Array(32), 0), PAUSABLE(new Uint8Array(32), 1), PAUSABLE(KEY_PAUSE, 1)]) {
      const report = assessMint(token2022([bytes]));
      assert.deepEqual(states(report).slice(1), [["unavailable", "not-integrated"], ["unavailable", "not-integrated"]]);
      for (const item of report.flags.slice(1)) {
        assert.doesNotMatch(item.text, /revoked|not paused|no pause/i);
      }
    }
  });

  test("an undecoded Pausable does not hide a blocking setting", () => {
    const report = assessMint(token2022([PAUSABLE(KEY_PAUSE, 0), NON_TRANSFERABLE]));
    assert.equal(flag(report, "transfer-blocked").status, "observed-true");
    assert.equal(flag(report, "pause-authority").status, "unavailable");
  });

  test("S-17: not paused now with an unknown authority shows both", () => {
    const facts = absentFacts();
    facts.pause = seen({ extension: true, paused: seen(false), authority: { status: "unknown", reason: "field-missing" } });
    const report = assessTransferRestrictionFlags(MINT, sourced(facts));
    const blocked = flag(report, "transfer-blocked");
    assert.equal(blocked.status, "observed-false");
    assert.equal(blocked.changeAuthority, "unknown");
    assert.equal(
      blocked.text,
      "No non-transferable extension. No default-account-state extension. Not paused now; pause authority not known. " + SCOPE,
    );
    const pause = flag(report, "pause-authority");
    assert.equal(pause.status, "unknown");
    assert.equal(pause.reason, "field-missing");
    assert.equal(pause.text, FLAG_REASON_TEXT["field-missing"]);
  });

  test("S-17: an unavailable pause authority reads as not known", () => {
    const facts = absentFacts();
    facts.pause = seen({ extension: true, paused: seen(false), authority: { status: "unavailable", reason: "source-error" } });
    const report = assessTransferRestrictionFlags(MINT, sourced(facts));
    assert.match(flag(report, "transfer-blocked").text, /Not paused now; pause authority not known\./);
    assert.equal(flag(report, "transfer-blocked").changeAuthority, "unavailable");
    assert.deepEqual(states(report)[1], ["unavailable", "source-error"]);
  });

  test("S-17: not paused with a present or revoked authority", () => {
    const facts = absentFacts();
    facts.pause = seen({ extension: true, paused: seen(false), authority: seen({ present: true, address: PAUSE_ADDRESS }) });
    const present = assessTransferRestrictionFlags(MINT, sourced(facts));
    assert.match(flag(present, "transfer-blocked").text, /Not paused now; the pause authority can pause them\./);
    assert.equal(flag(present, "transfer-blocked").changeAuthority, "observed-true");
    const pause = flag(present, "pause-authority");
    assert.equal(pause.status, "observed-true");
    assert.deepEqual(pause.addresses, [PAUSE_ADDRESS]);
    assert.equal(pause.text, "Pause authority present, held by " + PAUSE_ADDRESS + ". " + SCOPE);

    facts.pause = seen({ extension: true, paused: seen(false), authority: seen(NOBODY) });
    const revoked = assessTransferRestrictionFlags(MINT, sourced(facts));
    assert.match(flag(revoked, "transfer-blocked").text, /Not paused now; pause authority revoked\./);
    assert.equal(flag(revoked, "transfer-blocked").changeAuthority, "observed-false");
    assert.equal(flag(revoked, "pause-authority").text, "Pause authority revoked. " + SCOPE);
  });

  test("paused now is blocked, with who can resume", () => {
    const facts = absentFacts();
    facts.pause = seen({ extension: true, paused: seen(true), authority: seen({ present: true, address: PAUSE_ADDRESS }) });
    const blocked = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    assert.equal(blocked.status, "observed-true");
    assert.equal(blocked.text, "Transfers are paused now; the pause authority can resume them. " + SCOPE);

    facts.pause = seen({ extension: true, paused: seen(true), authority: seen(NOBODY) });
    assert.match(
      flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked").text,
      /^Transfers are paused now; pause authority revoked, so they cannot be resumed\./,
    );
    facts.pause = seen({ extension: true, paused: seen(true), authority: { status: "unknown", reason: "ambiguous" } });
    assert.match(
      flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked").text,
      /^Transfers are paused now; pause authority not known\./,
    );
  });

  test("an unknown paused flag keeps transfer-blocked unknown", () => {
    const facts = absentFacts();
    facts.pause = seen({ extension: true, paused: { status: "unknown", reason: "ambiguous" }, authority: seen(NOBODY) });
    const report = assessTransferRestrictionFlags(MINT, sourced(facts));
    assert.deepEqual(states(report), [["observed-false", null], ["observed-false", null], ["unknown", "ambiguous"]]);
    assert.equal(flag(report, "transfer-blocked").text, FLAG_REASON_TEXT.ambiguous);
  });
});

// ---------------------------------------------------------------- unrecognised extensions and failed reads

describe("missing evidence", () => {
  test("an unnamed extension type turns every absence into unknown", () => {
    const report = assessMint(token2022([entry(300, Uint8Array.of(7))]));
    assert.deepEqual(states(report), [["unknown", "field-missing"], ["unknown", "field-missing"], ["unknown", "field-missing"]]);
    for (const item of report.flags) {
      assert.equal(item.text, FLAG_REASON_TEXT["field-missing"]);
      assert.deepEqual(item.basis, []);
    }
    assert.deepEqual(report.checks, { total: 3, observedByBarkRead: 0, observedByProviderOnly: 0, unknown: 3, unavailable: 0 });
  });

  test("an unnamed type does not undo decoded restrictions", () => {
    const report = assessMint(token2022([entry(300), DEFAULT_STATE(2), CLOSE(KEY_CLOSE)]));
    assert.deepEqual(states(report), [["observed-true", null], ["unknown", "field-missing"], ["observed-true", null]]);
  });

  test("unknown beats unavailable when no part blocks", () => {
    const facts = absentFacts();
    facts.nonTransferable = { status: "unavailable", reason: "source-error" };
    facts.pause = { status: "unknown", reason: "no-provider-record" };
    const blocked = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    assert.equal(blocked.status, "unknown");
    assert.equal(blocked.reason, "no-provider-record");
  });

  test("no source gives every flag not integrated", () => {
    const report = assessTransferRestrictionFlags(MINT, null);
    assert.deepEqual(states(report), [
      ["unavailable", "not-integrated"],
      ["unavailable", "not-integrated"],
      ["unavailable", "not-integrated"],
    ]);
    for (const item of report.flags) assert.equal(item.text, NOT_INTEGRATED_TEXT);
    assert.deepEqual(report.checks, { total: 3, observedByBarkRead: 0, observedByProviderOnly: 0, unknown: 0, unavailable: 3 });
  });

  test("a failed read with no slot carries its reason everywhere", () => {
    for (const reason of ["source-error", "mainnet-read-off"] as const) {
      const facts = missingTransferRestrictionFacts({ status: "unavailable", reason });
      const report = assessTransferRestrictionFlags(MINT, sourced(facts, barkRead(null)));
      assert.deepEqual(states(report), [["unavailable", reason], ["unavailable", reason], ["unavailable", reason]]);
      for (const item of report.flags) assert.equal(item.text, FLAG_REASON_TEXT[reason]);
    }
  });

  test("a provider source is named as a provider view", () => {
    const provider: FactSource = { kind: "provider", source: "Example provider", observedAt: AT };
    const report = assessTransferRestrictionFlags(MINT, sourced(absentFacts(), provider));
    assert.equal(
      flag(report, "close-authority").text,
      "No mint close authority extension. Scope: this mint account, Example provider (provider view, fetched " + AT_TEXT + ").",
    );
    assert.deepEqual(report.checks, { total: 3, observedByBarkRead: 0, observedByProviderOnly: 3, unknown: 0, unavailable: 0 });
  });
});

// ---------------------------------------------------------------- contract errors and purity

describe("contract", () => {
  test("malformed input throws", () => {
    const good = sourced(absentFacts());
    const withFacts = (edit: Record<string, unknown>): unknown => ({ ...good, facts: { ...good.facts, ...edit } });
    const bad: [unknown, RegExp][] = [
      [{ ...good, mint: "So11111111111111111111111111111111111111113" }, /another mint/],
      [sourced(absentFacts(), barkRead(null)), /observed facts but no slot/],
      [{ ...good, source: { ...barkRead(), source: "safe source" } }, /neutral source name/],
      [{ ...good, source: { ...barkRead(), commitment: "processed" } }, /commitment/],
      [withFacts({ pause: { status: "unknown", reason: "not-integrated" } }), /unknown reason/],
      [withFacts({ pause: { status: "unavailable", reason: "field-missing" } }), /unavailable reason/],
      [withFacts({ pause: { status: "unknown" } }), /unknown reason/],
      [withFacts({ pause: seen({ extension: false, authority: seen(NOBODY) }) }), /no extension but sets authority/],
      [withFacts({ pause: seen({ extension: true, paused: seen(0), authority: seen(NOBODY) }) }), /paused\.value must be a boolean/],
      [withFacts({ defaultAccountState: seen({ extension: true, state: "uninitialized" }) }), /initialized or frozen/],
      [withFacts({ nonTransferable: seen("no") }), /must be a boolean/],
      [withFacts({ closeAuthority: seen({ extension: true, authority: { present: false, address: PAUSE_ADDRESS } }) }), /absent but names/],
      [withFacts({ freezeAuthority: seen({ present: true, address: "0OIl" }) }), /base58 address/],
      [withFacts({ freezeAuthority: undefined }), /must be an object/],
    ];
    for (const [input, message] of bad) {
      assert.throws(() => assessTransferRestrictionFlags(MINT, input as SourcedTransferRestrictionFacts), message);
    }
    assert.throws(() => assessTransferRestrictionFlags("not a mint", null), /base58 address/);
    assert.throws(
      () => missingTransferRestrictionFacts({ status: "observed", value: true } as unknown as { status: "unknown"; reason: "field-missing" }),
      /unknown or unavailable/,
    );
    const decoded = readToken2022Mint(bytesOf(NATIVE_HEX));
    assert.throws(() => transferRestrictionFactsOfMint(decoded, "token" as "spl-token"), /program must be/);
    assert.throws(() => transferRestrictionFactsOfMint(null as unknown as Token2022Mint, "spl-token"), /decoded mint/);
  });

  test("input is not changed and output is a copy", () => {
    const facts = absentFacts();
    facts.pause = seen({ extension: true, paused: seen(false), authority: seen({ present: true, address: PAUSE_ADDRESS }) });
    const input = sourced(facts);
    const before = JSON.stringify(input);
    const first = assessTransferRestrictionFlags(MINT, Object.freeze(input));
    assert.equal(JSON.stringify(input), before);
    first.flags[0]?.basis.push(barkRead(1));
    flag(first, "pause-authority").addresses.push("x");
    assert.deepEqual(assessTransferRestrictionFlags(MINT, input), assessTransferRestrictionFlags(MINT, input));
    assert.deepEqual(flag(assessTransferRestrictionFlags(MINT, input), "pause-authority").addresses, [PAUSE_ADDRESS]);
  });

  test("no text uses verdict words", () => {
    const reports = [
      assessMint(bytesOf(NATIVE_HEX), "spl-token"),
      assessMint(bytesOf(PYUSD_HEX)),
      assessMint(token2022([PAUSABLE(KEY_PAUSE, 0), DEFAULT_STATE(2), NON_TRANSFERABLE, CLOSE(KEY_CLOSE)])),
      assessTransferRestrictionFlags(MINT, null),
    ];
    for (const report of reports) {
      for (const item of report.flags) {
        assert.doesNotMatch(item.text, /safe|clean|trusted|scam/i);
        for (const part of item.parts) assert.doesNotMatch(part.text, /safe|clean|trusted|scam/i);
        // A part list exists only on transfer-blocked.
        assert.equal(item.parts.length, item.id === "transfer-blocked" ? 3 : 0);
      }
    }
  });
});

describe("review fix-forward for #424", () => {
  test("defect 1: a cleared close key beside an unnamed extension is unknown, a held one stays observed", () => {
    const cleared = assessMint(token2022([entry(300, Uint8Array.of(7)), CLOSE(new Uint8Array(32))]));
    const close = flag(cleared, "close-authority");
    assert.equal(close.status, "unknown");
    assert.equal(close.reason, "field-missing");
    assert.doesNotMatch(close.text, /revoked/);
    const held = assessMint(token2022([entry(300, Uint8Array.of(7)), CLOSE(KEY_CLOSE)]));
    assert.equal(flag(held, "close-authority").status, "observed-true");
    const plain = assessMint(token2022([CLOSE(new Uint8Array(32))]));
    assert.equal(flag(plain, "close-authority").status, "observed-false");
  });

  test("defect 2: missing pause evidence keeps the pause authority not known in the aggregate", () => {
    const undecoded = flag(assessMint(token2022([PAUSABLE(KEY_PAUSE, 0)], null)), "transfer-blocked");
    assert.notEqual(undecoded.changeAuthority, "observed-false");
    assert.equal(undecoded.parts.find((part) => part.id === "paused")?.changeAuthority, "unavailable");

    const facts = absentFacts();
    facts.pause = seen({
      extension: true,
      paused: { status: "unknown", reason: "ambiguous" },
      authority: seen({ present: true, address: PAUSE_ADDRESS }),
    });
    const present = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    assert.equal(present.parts.find((part) => part.id === "paused")?.changeAuthority, "observed-true");
    assert.equal(present.changeAuthority, "observed-true");

    facts.pause = seen({
      extension: true,
      paused: { status: "unknown", reason: "ambiguous" },
      authority: { status: "unknown", reason: "field-missing" },
    });
    const unknown = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    assert.equal(unknown.parts.find((part) => part.id === "paused")?.changeAuthority, "unknown");
    assert.notEqual(unknown.changeAuthority, "observed-false");
  });

  test("defect 3: mixed states keep the S-17 pause pairing in the summary", () => {
    const facts = absentFacts();
    facts.defaultAccountState = seen({ extension: true, state: "frozen" });
    facts.freezeAuthority = seen({ present: true, address: encodeBase58(KEY_FREEZE) });
    facts.pause = seen({ extension: true, paused: seen(false), authority: { status: "unknown", reason: "field-missing" } });
    const blocked = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    assert.equal(blocked.status, "observed-true");
    assert.match(blocked.text, /New token accounts start frozen/);
    assert.match(blocked.text, /Not paused now; pause authority not known\./);

    facts.nonTransferable = { status: "unknown", reason: "field-missing" };
    facts.defaultAccountState = seen({ extension: false });
    const unresolved = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    assert.equal(unresolved.status, "unknown");
    assert.match(unresolved.text, /Not paused now; pause authority not known\./);
    assert.ok(unresolved.text.includes(FLAG_REASON_TEXT["field-missing"]));
    assert.deepEqual(unresolved.basis, []);
  });

  test("defect 4: observed parts keep scoped provenance when the aggregate is unresolved", () => {
    const facts = absentFacts();
    facts.defaultAccountState = { status: "unknown", reason: "field-missing" };
    facts.pause = { status: "unavailable", reason: "not-integrated" };
    const blocked = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    assert.equal(blocked.status, "unknown");
    const part = blocked.parts.find((item) => item.id === "non-transferable");
    assert.equal(part?.status, "observed-false");
    assert.deepEqual(part?.basis, [barkRead()]);
    assert.ok(part?.text.endsWith(SCOPE));
    for (const item of blocked.parts.filter((p) => p.status === "unknown" || p.status === "unavailable")) {
      assert.deepEqual(item.basis, []);
    }
  });
});

describe("review fix-forward for #424, remaining provenance defect", () => {
  const bases = (report: TransferRestrictionReport): FactSource[][] =>
    report.flags.flatMap((item) => [item.basis, item.changeAuthorityBasis, ...item.parts.flatMap((part) => [part.basis, part.changeAuthorityBasis])]);

  test("a present freeze authority keeps scoped provenance when every setting is unknown", () => {
    const report = assessMint(token2022([entry(300, Uint8Array.of(7))], KEY_FREEZE));
    const blocked = flag(report, "transfer-blocked");
    assert.equal(blocked.status, "unknown");
    assert.equal(blocked.changeAuthority, "observed-true");
    assert.deepEqual(blocked.basis, []);
    assert.deepEqual(blocked.changeAuthorityBasis, [barkRead()]);
    const part = blocked.parts.find((item) => item.id === "default-frozen");
    assert.equal(part?.status, "unknown");
    assert.equal(part?.changeAuthority, "observed-true");
    assert.deepEqual(part?.basis, []);
    assert.deepEqual(part?.changeAuthorityBasis, [barkRead()]);
    assert.ok(bases(report).some((basis) => basis.length > 0));
    assert.deepEqual(report.checks, { total: 3, observedByBarkRead: 0, observedByProviderOnly: 0, unknown: 3, unavailable: 0 });
  });

  test("a revoked freeze authority keeps scoped provenance when every setting is unknown", () => {
    const report = assessMint(token2022([entry(300, Uint8Array.of(7))], null));
    const blocked = flag(report, "transfer-blocked");
    assert.equal(blocked.status, "unknown");
    const part = blocked.parts.find((item) => item.id === "default-frozen");
    assert.equal(part?.status, "unknown");
    assert.equal(part?.changeAuthority, "observed-false");
    assert.deepEqual(part?.basis, []);
    assert.deepEqual(part?.changeAuthorityBasis, [barkRead()]);
    // The aggregate authority follows the same rule: observed means scoped.
    if (blocked.changeAuthority === "observed-false" || blocked.changeAuthority === "observed-true") {
      assert.deepEqual(blocked.changeAuthorityBasis, [barkRead()]);
    }
    assert.deepEqual(report.checks, { total: 3, observedByBarkRead: 0, observedByProviderOnly: 0, unknown: 3, unavailable: 0 });
  });

  test("a present pause authority keeps scoped provenance when the pause state is unknown", () => {
    const facts = absentFacts();
    facts.pause = seen({
      extension: true,
      paused: { status: "unknown", reason: "ambiguous" },
      authority: seen({ present: true, address: PAUSE_ADDRESS }),
    });
    const blocked = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    const part = blocked.parts.find((item) => item.id === "paused");
    assert.equal(part?.status, "unknown");
    assert.deepEqual(part?.basis, []);
    assert.deepEqual(part?.changeAuthorityBasis, [barkRead()]);
    assert.deepEqual(blocked.changeAuthorityBasis, [barkRead()]);
  });

  test("a change authority that is not observed carries no change-authority provenance", () => {
    const facts = absentFacts();
    facts.defaultAccountState = { status: "unknown", reason: "field-missing" };
    facts.freezeAuthority = { status: "unknown", reason: "field-missing" };
    const blocked = flag(assessTransferRestrictionFlags(MINT, sourced(facts)), "transfer-blocked");
    const part = blocked.parts.find((item) => item.id === "default-frozen");
    assert.equal(part?.changeAuthority, "unknown");
    assert.deepEqual(part?.changeAuthorityBasis, []);

    const none = assessTransferRestrictionFlags(MINT, null);
    for (const item of none.flags) {
      assert.deepEqual(item.changeAuthorityBasis, []);
      for (const p of item.parts) assert.deepEqual(p.changeAuthorityBasis, []);
    }
  });

  test("provider sources scope the change authority as provider views", () => {
    const provider: FactSource = { kind: "provider", source: "Example", observedAt: AT } as FactSource;
    const facts = absentFacts();
    facts.defaultAccountState = { status: "unknown", reason: "field-missing" };
    facts.freezeAuthority = seen({ present: true, address: encodeBase58(KEY_FREEZE) });
    const blocked = flag(assessTransferRestrictionFlags(MINT, sourced(facts, provider)), "transfer-blocked");
    const part = blocked.parts.find((item) => item.id === "default-frozen");
    assert.deepEqual(part?.changeAuthorityBasis, [provider]);
  });
});
