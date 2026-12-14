import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  AUTHORITY_FLAG_IDS,
  FLAG_REASON_TEXT,
  assessAuthorityFlags,
  type AddressSlot,
  type AuthorityFacts,
  type AuthorityFlag,
  type AuthorityFlagId,
  type AuthorityFlagReport,
  type Fact,
  type FactSource,
  type ScheduledTransferFee,
  type SourcedAuthorityFacts,
  type TransferFeeFacts,
  type TransferFeeRate,
  type TransferHookFacts,
} from "../src/authority-flags.js";

// Synthetic base58 addresses (44 characters). No real mint, wallet or program.
const MINT = "Mint" + "1".repeat(40);
const HOLDER_A = "HoLdA" + "2".repeat(39);
const HOLDER_B = "HoLdB" + "3".repeat(39);
const HOOK_PROGRAM = "Hook" + "4".repeat(40);
const ZERO_ADDRESS = "1".repeat(32);
const U64_MAX = 18_446_744_073_709_551_615n;

const AT = 1_797_206_400; // 2026-12-14T00:00:00.000Z
const BARK: FactSource = { kind: "bark-read", source: "bark-rpc", observedAt: AT, slot: 380_000_000, commitment: "finalized" };
const GOPLUS: FactSource = { kind: "provider", source: "GoPlus", observedAt: AT + 60 };
const RUGCHECK: FactSource = { kind: "provider", source: "RugCheck", observedAt: AT + 120 };
const BARK_SCOPE = "Bark read via bark-rpc at slot 380000000 (finalized, 2026-12-14T00:00:00.000Z)";
const GOPLUS_SCOPE = "GoPlus (provider view, fetched 2026-12-14T00:01:00.000Z)";
const RUGCHECK_SCOPE = "RugCheck (provider view, fetched 2026-12-14T00:02:00.000Z)";

function seen<T>(value: T): Fact<T> {
  return { status: "observed", value };
}
const notReported = { status: "unknown", reason: "field-missing" } as const;
const readsOff = { status: "unavailable", reason: "mainnet-read-off" } as const;
const revoked: AddressSlot = { present: false };
function heldBy(address: string | null): AddressSlot {
  return { present: true, address };
}
function rate(basisPoints: number, maximumFee: bigint): TransferFeeRate {
  return { basisPoints, maximumFee };
}
function feeExtension(
  current: TransferFeeRate | null,
  authority: Fact<AddressSlot>,
  scheduled: Fact<ScheduledTransferFee | null> = seen(null),
): Fact<TransferFeeFacts> {
  return seen({ extension: true, current, scheduled, authority });
}
function hookExtension(program: AddressSlot, authority: Fact<AddressSlot>): Fact<TransferHookFacts> {
  return seen({ extension: true, program, authority });
}

/** A classic SPL mint with every authority revoked and no Token-2022 extensions. */
function facts(overrides: Partial<AuthorityFacts> = {}): AuthorityFacts {
  return {
    mintAuthority: seen(revoked),
    freezeAuthority: seen(revoked),
    metadataUpdateAuthority: seen(revoked),
    permanentDelegate: seen(revoked),
    transferFee: seen({ extension: false }),
    transferHook: seen({ extension: false }),
    ...overrides,
  };
}
function every(fact: Fact<never>): AuthorityFacts {
  return {
    mintAuthority: fact,
    freezeAuthority: fact,
    metadataUpdateAuthority: fact,
    permanentDelegate: fact,
    transferFee: fact,
    transferHook: fact,
  };
}
function from(source: FactSource, value: AuthorityFacts): SourcedAuthorityFacts {
  return { mint: MINT, source, facts: value };
}
function flag(report: AuthorityFlagReport, id: AuthorityFlagId): AuthorityFlag {
  const found = report.flags.find((item) => item.id === id);
  assert.ok(found, "missing flag " + id);
  return found;
}
function barkOnly(overrides: Partial<AuthorityFacts>): AuthorityFlagReport {
  return assessAuthorityFlags(MINT, [from(BARK, facts(overrides))]);
}
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

describe("authority flags", () => {
  test("a fully revoked classic mint is observed-false with its scope", () => {
    const report = barkOnly({});
    assert.deepEqual(report.flags.map((item) => item.id), [...AUTHORITY_FLAG_IDS]);
    for (const item of report.flags) {
      assert.equal(item.status, "observed-false", item.id);
      assert.equal(item.reason, null);
      assert.deepEqual(item.basis, [BARK]);
      assert.ok(item.text.endsWith(BARK_SCOPE + "."), item.text);
    }
    assert.equal(flag(report, "mint-authority").text, "Mint authority revoked. " + BARK_SCOPE + ".");
    assert.equal(flag(report, "transfer-fee").text, "No transfer-fee extension. " + BARK_SCOPE + ".");
    assert.equal(flag(report, "transfer-hook-authority").text, "No transfer-hook extension. " + BARK_SCOPE + ".");
    assert.deepEqual(report.checks, { total: 8, observedByBarkRead: 8, observedByProviderOnly: 0, unknown: 0, unavailable: 0 });
  });

  test("present authorities name their holders", () => {
    const report = barkOnly({
      mintAuthority: seen(heldBy(HOLDER_A)),
      freezeAuthority: seen(heldBy(null)),
      metadataUpdateAuthority: seen(heldBy(HOLDER_B)),
      permanentDelegate: seen(heldBy(HOLDER_B)),
    });
    const mint = flag(report, "mint-authority");
    assert.equal(mint.status, "observed-true");
    assert.deepEqual(mint.addresses, [HOLDER_A]);
    assert.equal(mint.text, "Mint authority present, held by " + HOLDER_A + ". " + BARK_SCOPE + ".");
    assert.equal(flag(report, "freeze-authority").text, "Freeze authority present, address not reported. " + BARK_SCOPE + ".");
    assert.deepEqual(flag(report, "freeze-authority").addresses, []);
    assert.equal(flag(report, "metadata-authority").status, "observed-true");
    assert.equal(flag(report, "balance-authority").text, "Permanent delegate present, held by " + HOLDER_B + ". " + BARK_SCOPE + ".");
  });

  test("a charged transfer fee shows Bark's rate and its authority", () => {
    const report = barkOnly({ transferFee: feeExtension(rate(250, 5_000n), seen(heldBy(HOLDER_A))) });
    const fee = flag(report, "transfer-fee");
    assert.equal(fee.status, "observed-true");
    assert.equal(
      fee.text,
      "Transfer fee now 250 bps, capped at 5000 base units per transfer; the fee authority can change it. " + BARK_SCOPE + ".",
    );
    assert.deepEqual(fee.fee, { current: rate(250, 5_000n), scheduled: seen(null) });
    assert.equal(fee.changeAuthority, "observed-true");
    const authority = flag(report, "transfer-fee-authority");
    assert.equal(authority.status, "observed-true");
    assert.deepEqual(authority.addresses, [HOLDER_A]);
  });

  test("a zero fee is always paired with its authority (S-17)", () => {
    const cases: [Fact<AddressSlot>, string, string][] = [
      [seen(heldBy(HOLDER_A)), "the fee authority can change it", "observed-true"],
      [seen(revoked), "fee authority revoked", "observed-false"],
      [notReported, "fee authority not known", "unknown"],
      [readsOff, "fee authority not known", "unavailable"],
    ];
    for (const [authority, phrase, authorityStatus] of cases) {
      const report = barkOnly({ transferFee: feeExtension(rate(0, 1_000n), authority) });
      const fee = flag(report, "transfer-fee");
      assert.equal(fee.status, "observed-false");
      assert.equal(fee.text, "Transfer fee now 0 bps, capped at 1000 base units per transfer; " + phrase + ". " + BARK_SCOPE + ".");
      assert.equal(fee.changeAuthority, authorityStatus);
      assert.equal(flag(report, "transfer-fee-authority").status, authorityStatus);
    }
    const unknownAuthority = flag(barkOnly({ transferFee: feeExtension(rate(0, 1_000n), notReported) }), "transfer-fee-authority");
    assert.equal(unknownAuthority.reason, "field-missing");
    assert.equal(unknownAuthority.text, FLAG_REASON_TEXT["field-missing"]);
  });

  test("a raise scheduled before revoking the authority still raises the flag", () => {
    const scheduled = seen({ basisPoints: 10_000, maximumFee: U64_MAX, epoch: 900 });
    const fee = flag(barkOnly({ transferFee: feeExtension(rate(0, 0n), seen(revoked), scheduled) }), "transfer-fee");
    assert.equal(fee.status, "observed-true");
    assert.ok(fee.text.includes("changes to 10000 bps, capped at " + U64_MAX + " base units per transfer from epoch 900"), fee.text);
    assert.ok(fee.text.includes("fee authority revoked"), fee.text);
  });

  test("an unknown schedule never lets a zero fee read as fixed", () => {
    const fee = flag(barkOnly({ transferFee: feeExtension(rate(0, 1_000n), seen(revoked), notReported) }), "transfer-fee");
    assert.equal(fee.status, "observed-false");
    assert.ok(fee.text.includes("; scheduled change not known; fee authority revoked."), fee.text);
    assert.deepEqual(fee.fee?.scheduled, notReported);
  });

  test("dust fees count; a zero cap charges nothing", () => {
    const dust = flag(barkOnly({ transferFee: feeExtension(rate(1, 1n), seen(revoked)) }), "transfer-fee");
    assert.equal(dust.status, "observed-true");
    const capped = flag(barkOnly({ transferFee: feeExtension(rate(250, 0n), seen(heldBy(HOLDER_A))) }), "transfer-fee");
    assert.equal(capped.status, "observed-false");
    assert.ok(capped.text.startsWith("Transfer fee now 250 bps, capped at 0 base units per transfer, so nothing is charged;"));
    assert.ok(capped.text.includes("the fee authority can change it"));
  });

  test("a transfer hook pairs with the hook authority", () => {
    const running = barkOnly({ transferHook: hookExtension(heldBy(HOOK_PROGRAM), seen(heldBy(HOLDER_A))) });
    assert.equal(flag(running, "transfer-hook").status, "observed-true");
    assert.equal(
      flag(running, "transfer-hook").text,
      "Transfers run hook program " + HOOK_PROGRAM + "; the hook authority can change it. " + BARK_SCOPE + ".",
    );
    assert.deepEqual(flag(running, "transfer-hook").addresses, [HOOK_PROGRAM]);
    const empty = barkOnly({ transferHook: hookExtension(revoked, seen(heldBy(HOLDER_A))) });
    assert.equal(flag(empty, "transfer-hook").status, "observed-false");
    assert.equal(flag(empty, "transfer-hook").text, "No transfer-hook program now; the hook authority can set one. " + BARK_SCOPE + ".");
    assert.equal(flag(empty, "transfer-hook").changeAuthority, "observed-true");
    const unsure = barkOnly({ transferHook: hookExtension(revoked, notReported) });
    assert.ok(flag(unsure, "transfer-hook").text.startsWith("No transfer-hook program now; hook authority not known."));
  });

  test("unknown and unavailable facts never produce absence wording", () => {
    const reasons = ["field-missing", "no-provider-record", "ambiguous", "method-unpublished"] as const;
    for (const reason of reasons) {
      const report = assessAuthorityFlags(MINT, [from(BARK, every({ status: "unknown", reason } as Fact<never>))]);
      for (const item of report.flags) {
        assert.equal(item.status, "unknown", item.id);
        assert.equal(item.reason, reason);
        assert.equal(item.text, FLAG_REASON_TEXT[reason]);
        assert.deepEqual(item.basis, []);
        assert.equal(item.fee, null);
        assert.doesNotMatch(item.text, /revoked|0 bps|no transfer|none/i);
      }
      assert.equal(report.checks.unknown, 8);
    }
    for (const reason of ["not-integrated", "source-error", "mainnet-read-off"] as const) {
      const report = assessAuthorityFlags(MINT, [from(BARK, every({ status: "unavailable", reason } as Fact<never>))]);
      for (const item of report.flags) {
        assert.equal(item.status, "unavailable");
        assert.equal(item.text, FLAG_REASON_TEXT[reason]);
        assert.doesNotMatch(item.text, /revoked|0 bps|no transfer|none/i);
      }
    }
    assert.equal(FLAG_REASON_TEXT["mainnet-read-off"], "Unavailable: mainnet reads are off.");
  });

  test("no sources at all leaves every flag not integrated", () => {
    const report = assessAuthorityFlags(MINT, []);
    for (const item of report.flags) {
      assert.equal(item.status, "unavailable");
      assert.equal(item.reason, "not-integrated");
      assert.equal(item.text, "Unavailable — analysis not integrated");
      assert.deepEqual(item.readings, []);
    }
    assert.deepEqual(report.checks, { total: 8, observedByBarkRead: 0, observedByProviderOnly: 0, unknown: 0, unavailable: 8 });
  });

  test("Bark's own read wins and a disagreeing provider is listed (S-7)", () => {
    const report = assessAuthorityFlags(MINT, [
      from(GOPLUS, facts({ mintAuthority: seen(heldBy(HOLDER_A)), freezeAuthority: seen(heldBy(HOLDER_B)) })),
      from(BARK, facts({ freezeAuthority: seen(heldBy(HOLDER_A)) })),
    ]);
    const mint = flag(report, "mint-authority");
    assert.equal(mint.status, "observed-false");
    assert.deepEqual(mint.basis, [BARK]);
    assert.deepEqual(mint.readings.map((item) => item.source.source), ["bark-rpc", "GoPlus"]);
    assert.equal(mint.disagreements.length, 1);
    assert.equal(mint.disagreements[0]?.text, GOPLUS_SCOPE + ": Mint authority present, held by " + HOLDER_A);
    // Same verdict, different holder: still shown in the expanded view.
    const freeze = flag(report, "freeze-authority");
    assert.deepEqual(freeze.addresses, [HOLDER_A]);
    assert.equal(freeze.disagreements[0]?.text, GOPLUS_SCOPE + ": Freeze authority present, held by " + HOLDER_B);
    assert.equal(report.checks.observedByBarkRead, 8);
  });

  test("providers that disagree without a Bark read give sources disagree (S-8)", () => {
    const report = assessAuthorityFlags(MINT, [
      from(BARK, every(readsOff as Fact<never>)),
      from(GOPLUS, facts({ mintAuthority: seen(heldBy(null)) })),
      from(RUGCHECK, facts()),
    ]);
    const mint = flag(report, "mint-authority");
    assert.equal(mint.status, "unknown");
    assert.equal(mint.reason, "sources-disagree");
    assert.equal(mint.text, "Not known: sources disagree.");
    assert.deepEqual(mint.basis, []);
    assert.deepEqual(mint.disagreements.map((item) => item.text), [
      GOPLUS_SCOPE + ": Mint authority present, address not reported",
      RUGCHECK_SCOPE + ": Mint authority revoked",
    ]);
    assert.equal(mint.readings[0]?.text, BARK_SCOPE + ": " + FLAG_REASON_TEXT["mainnet-read-off"]);
  });

  test("agreeing providers count apart and are never picked between", () => {
    const report = assessAuthorityFlags(MINT, [
      from(BARK, every(readsOff as Fact<never>)),
      from(GOPLUS, facts({ mintAuthority: seen(heldBy(HOLDER_A)) })),
      from(RUGCHECK, facts({ mintAuthority: seen(heldBy(HOLDER_B)) })),
    ]);
    const mint = flag(report, "mint-authority");
    assert.equal(mint.status, "observed-true");
    assert.deepEqual(mint.basis, [GOPLUS, RUGCHECK]);
    assert.deepEqual(mint.addresses, [HOLDER_A, HOLDER_B]);
    assert.equal(
      mint.text,
      "Mint authority present, sources report different holders: " + HOLDER_A + ", " + HOLDER_B + ". " + GOPLUS_SCOPE + "; " + RUGCHECK_SCOPE + ".",
    );
    assert.deepEqual(mint.disagreements, []);
    assert.deepEqual(report.checks, { total: 8, observedByBarkRead: 0, observedByProviderOnly: 8, unknown: 0, unavailable: 0 });
  });

  test("a check that ran outranks one that could not run", () => {
    const ran = assessAuthorityFlags(MINT, [
      from(BARK, every({ status: "unavailable", reason: "source-error" } as Fact<never>)),
      from(GOPLUS, every({ status: "unknown", reason: "no-provider-record" } as Fact<never>)),
    ]);
    assert.equal(flag(ran, "freeze-authority").reason, "no-provider-record");
    const barkFirst = assessAuthorityFlags(MINT, [
      from(GOPLUS, every({ status: "unknown", reason: "field-missing" } as Fact<never>)),
      from(BARK, every({ status: "unknown", reason: "ambiguous" } as Fact<never>)),
    ]);
    assert.equal(flag(barkFirst, "transfer-hook").reason, "ambiguous");
    const neither = assessAuthorityFlags(MINT, [
      from(GOPLUS, every({ status: "unavailable", reason: "source-error" } as Fact<never>)),
      from(BARK, every(readsOff as Fact<never>)),
    ]);
    assert.equal(flag(neither, "mint-authority").status, "unavailable");
    assert.equal(flag(neither, "mint-authority").reason, "mainnet-read-off");
  });

  test("a provider's no-extension cannot stand against Bark's observed extension", () => {
    const report = assessAuthorityFlags(MINT, [
      from(BARK, facts({ transferFee: feeExtension(rate(0, 1_000n), notReported) })),
      from(GOPLUS, facts()),
      from(RUGCHECK, facts({ transferFee: feeExtension(rate(0, 1_000n), seen(heldBy(HOLDER_A))) })),
    ]);
    const fee = flag(report, "transfer-fee");
    assert.equal(fee.status, "observed-false");
    assert.deepEqual(fee.basis, [BARK]);
    assert.deepEqual(fee.disagreements.map((item) => item.source.source), ["GoPlus"]);
    assert.ok(fee.text.includes("the fee authority can change it"), fee.text);
    const authority = flag(report, "transfer-fee-authority");
    assert.equal(authority.status, "observed-true");
    assert.deepEqual(authority.basis, [RUGCHECK]);
    assert.deepEqual(authority.disagreements.map((item) => item.text), [GOPLUS_SCOPE + ": No transfer-fee extension"]);
    assert.equal(report.checks.observedByProviderOnly, 1);
  });

  test("providers that disagree on the extension leave its authority not known (S-2, S-8)", () => {
    const sawNone = facts();
    const sawExtensions = facts({
      transferFee: feeExtension(rate(500, 1_000n), notReported),
      transferHook: hookExtension(heldBy(HOOK_PROGRAM), notReported),
    });
    const cases: [SourcedAuthorityFacts[], number][] = [
      [[from(GOPLUS, sawNone), from(RUGCHECK, sawExtensions)], 0],
      [[from(BARK, every(readsOff as Fact<never>)), from(GOPLUS, sawNone), from(RUGCHECK, sawExtensions)], 1],
    ];
    for (const [sources, offset] of cases) {
      const report = assessAuthorityFlags(MINT, sources);
      for (const [setting, authority, name] of [
        ["transfer-fee", "transfer-fee-authority", "Transfer-fee"],
        ["transfer-hook", "transfer-hook-authority", "Transfer-hook"],
      ] as const) {
        assert.equal(flag(report, setting).reason, "sources-disagree");
        const item = flag(report, authority);
        assert.equal(item.status, "unknown");
        assert.equal(item.reason, "sources-disagree");
        assert.equal(item.text, "Not known: sources disagree.");
        assert.deepEqual(item.basis, []);
        assert.deepEqual(item.addresses, []);
        assert.deepEqual(item.disagreements.map((reading) => reading.text), [
          GOPLUS_SCOPE + ": No " + name.toLowerCase() + " extension",
          RUGCHECK_SCOPE + ": " + name + " extension present. " + FLAG_REASON_TEXT["field-missing"],
        ]);
        assert.equal(item.readings.length, 2 + offset);
        assert.equal(flag(report, setting).changeAuthority, "unknown");
      }
      assert.deepEqual(report.checks, { total: 8, observedByBarkRead: 0, observedByProviderOnly: 4, unknown: 4, unavailable: 0 });
    }
  });

  test("Bark's no-extension wins and lists a provider that saw the extension (S-7)", () => {
    const report = assessAuthorityFlags(MINT, [
      from(BARK, facts()),
      from(RUGCHECK, facts({ transferFee: feeExtension(rate(500, 1_000n), notReported) })),
    ]);
    const authority = flag(report, "transfer-fee-authority");
    assert.equal(authority.status, "observed-false");
    assert.equal(authority.text, "No transfer-fee extension. " + BARK_SCOPE + ".");
    assert.deepEqual(authority.disagreements.map((reading) => reading.text), [
      RUGCHECK_SCOPE + ": Transfer-fee extension present. " + FLAG_REASON_TEXT["field-missing"],
    ]);
    assert.deepEqual(flag(report, "transfer-fee").disagreements.map((reading) => reading.source.source), ["RugCheck"]);
  });

  test("provider fee numbers are never shown", () => {
    for (const current of [rate(250, 100n), null]) {
      const report = assessAuthorityFlags(MINT, [from(GOPLUS, facts({ transferFee: feeExtension(current, notReported) }))]);
      const fee = flag(report, "transfer-fee");
      assert.equal(fee.status, "observed-true");
      assert.equal(fee.fee, null);
      assert.equal(fee.text, "Transfer fee configured, rate not verified; fee authority not known. " + GOPLUS_SCOPE + ".");
      assert.doesNotMatch(fee.text, /250|bps/);
    }
    const zero = assessAuthorityFlags(MINT, [from(GOPLUS, facts({ transferFee: feeExtension(rate(0, 5n), seen(revoked), notReported) }))]);
    assert.equal(
      flag(zero, "transfer-fee").text,
      "No transfer fee charged now; scheduled change not known; fee authority revoked. " + GOPLUS_SCOPE + ".",
    );
  });

  test("self-referencing and zero-address authorities stay present", () => {
    const report = barkOnly({ mintAuthority: seen(heldBy(MINT)), freezeAuthority: seen(heldBy(ZERO_ADDRESS)) });
    assert.equal(flag(report, "mint-authority").status, "observed-true");
    assert.deepEqual(flag(report, "mint-authority").addresses, [MINT]);
    assert.equal(flag(report, "freeze-authority").status, "observed-true");
  });

  test("contract errors throw instead of defaulting", () => {
    const withFacts = (overrides: Record<string, unknown>) =>
      () => assessAuthorityFlags(MINT, [from(BARK, { ...facts(), ...overrides } as AuthorityFacts)]);
    const fee = (value: unknown) => withFacts({ transferFee: seen(value) });
    assert.throws(withFacts({ mintAuthority: { status: "unknown" } }), /without an unknown reason/);
    assert.throws(withFacts({ mintAuthority: { status: "unknown", reason: "source-error" } }), /without an unknown reason/);
    assert.throws(withFacts({ mintAuthority: { status: "unknown", reason: "sources-disagree" } }), /without an unknown reason/);
    assert.throws(withFacts({ mintAuthority: { status: "unavailable", reason: "no-lp-token" } }), /without an unavailable reason/);
    assert.throws(withFacts({ mintAuthority: { status: "observed-true", value: revoked } }), /status must be/);
    assert.throws(withFacts({ transferHook: undefined }), /transferHook must be an object/);
    assert.throws(withFacts({ freezeAuthority: seen({ present: false, address: HOLDER_A }) }), /absent but names an address/);
    assert.throws(withFacts({ freezeAuthority: seen({ present: true }) }), /must be a base58 address/);
    assert.throws(withFacts({ freezeAuthority: seen(heldBy("not an address\u0000")) }), /must be a base58 address/);
    assert.throws(withFacts({ freezeAuthority: seen({ present: "yes", address: null }) }), /present must be a boolean/);
    assert.throws(fee({ extension: true, current: rate(10_001, 1n), scheduled: seen(null), authority: seen(revoked) }), RangeError);
    assert.throws(fee({ extension: true, current: rate(2.5, 1n), scheduled: seen(null), authority: seen(revoked) }), RangeError);
    assert.throws(fee({ extension: true, current: rate(1, -1n), scheduled: seen(null), authority: seen(revoked) }), /u64/);
    assert.throws(fee({ extension: true, current: rate(1, U64_MAX + 1n), scheduled: seen(null), authority: seen(revoked) }), /u64/);
    assert.throws(fee({ extension: true, current: { basisPoints: 1, maximumFee: 5 }, scheduled: seen(null), authority: seen(revoked) }), /u64/);
    assert.throws(fee({ extension: true, current: rate(1, 1n), scheduled: seen({ ...rate(1, 1n), epoch: -1 }), authority: seen(revoked) }), /epoch/);
    assert.throws(fee({ extension: false, authority: seen(heldBy(HOLDER_A)) }), /no extension but sets authority/);
    assert.throws(withFacts({ transferHook: seen({ extension: false, program: heldBy(HOOK_PROGRAM) }) }), /no extension but sets program/);
    assert.throws(withFacts({ transferHook: seen({ extension: "maybe" }) }), /extension must be a boolean/);

    const one = (source: unknown, mint: unknown = MINT) => () =>
      assessAuthorityFlags(MINT, [{ mint, source, facts: facts() } as SourcedAuthorityFacts]);
    assert.throws(one(BARK, HOLDER_A), /describes another mint/);
    assert.throws(one({ ...GOPLUS, source: "SafeScan" }), /neutral source name/);
    assert.throws(one({ ...GOPLUS, source: "" }), /neutral source name/);
    assert.throws(one({ ...GOPLUS, observedAt: 1.5 }), /observedAt/);
    assert.throws(one({ ...BARK, slot: -1 }), /slot/);
    assert.throws(one({ ...BARK, commitment: "processed" }), /commitment/);
    assert.throws(one({ ...GOPLUS, kind: "oracle" }), /kind must be/);
    assert.throws(() => assessAuthorityFlags(MINT, [from(GOPLUS, facts()), from(GOPLUS, facts())]), /repeats the source/);
    assert.throws(
      () => assessAuthorityFlags(MINT, [from(BARK, facts()), from({ ...BARK, source: "bark-rpc-2" }, facts())]),
      /at most one source may be a Bark read/,
    );
    assert.throws(() => assessAuthorityFlags("not-a-mint", []), /mint must be a base58 address/);
    assert.throws(() => assessAuthorityFlags(MINT, {} as SourcedAuthorityFacts[]), /sources must be an array/);
  });

  test("output is deterministic, copied and leaves the input untouched", () => {
    const input = deepFreeze([
      from(BARK, facts({ transferFee: feeExtension(rate(25, 9n), seen(heldBy(HOLDER_A)), seen({ ...rate(50, 9n), epoch: 3 })) })),
      from(GOPLUS, facts({ mintAuthority: seen(heldBy(HOLDER_B)) })),
    ]);
    const first = assessAuthorityFlags(MINT, input);
    assert.deepEqual(assessAuthorityFlags(MINT, input), first);
    const fee = flag(first, "transfer-fee");
    assert.ok(fee.fee !== null);
    assert.notEqual(fee.basis[0], BARK);
    fee.fee.current.basisPoints = 9_999;
    assert.equal(flag(assessAuthorityFlags(MINT, input), "transfer-fee").fee?.current.basisPoints, 25);
  });

  test("every combination keeps the state rules", () => {
    const slots: Fact<AddressSlot>[] = [
      seen(revoked),
      seen(heldBy(HOLDER_A)),
      seen(heldBy(null)),
      notReported,
      { status: "unavailable", reason: "source-error" },
    ];
    const fees: Fact<TransferFeeFacts>[] = [seen({ extension: false }), { status: "unknown", reason: "ambiguous" }, readsOff];
    for (const current of [null, rate(0, 0n), rate(0, 9n), rate(1, 1n), rate(250, 0n)]) {
      for (const scheduled of [seen(null), seen({ ...rate(500, 10n), epoch: 7 }), notReported] as Fact<ScheduledTransferFee | null>[]) {
        for (const authority of [seen(revoked), seen(heldBy(HOLDER_B)), { status: "unavailable", reason: "not-integrated" }] as Fact<AddressSlot>[]) {
          fees.push(feeExtension(current, authority, scheduled));
        }
      }
    }
    const hooks: Fact<TransferHookFacts>[] = [seen({ extension: false }), notReported, readsOff];
    for (const program of [revoked, heldBy(HOOK_PROGRAM), heldBy(null)]) {
      for (const authority of [seen(revoked), seen(heldBy(HOLDER_A)), notReported] as Fact<AddressSlot>[]) {
        hooks.push(hookExtension(program, authority));
      }
    }
    const variants: AuthorityFacts[] = [];
    slots.forEach((slot, s) => {
      fees.forEach((transferFee, f) => {
        hooks.forEach((transferHook, h) => {
          variants.push({
            mintAuthority: slot,
            freezeAuthority: slots[(s + 1) % slots.length] as Fact<AddressSlot>,
            metadataUpdateAuthority: slots[(s + f) % slots.length] as Fact<AddressSlot>,
            permanentDelegate: slots[(s + h) % slots.length] as Fact<AddressSlot>,
            transferFee,
            transferHook,
          });
        });
      });
    });
    let reports = 0;
    variants.forEach((variant, position) => {
      const other = variants[(position * 7 + 3) % variants.length] as AuthorityFacts;
      for (const sources of [[from(BARK, variant)], [from(GOPLUS, variant)], [from(BARK, variant), from(GOPLUS, other)], [from(GOPLUS, variant), from(RUGCHECK, other)]]) {
        const report = assessAuthorityFlags(MINT, sources);
        reports += 1;
        assert.deepEqual(report.flags.map((item) => item.id), [...AUTHORITY_FLAG_IDS]);
        const counted = report.checks.observedByBarkRead + report.checks.observedByProviderOnly + report.checks.unknown + report.checks.unavailable;
        assert.equal(counted, report.checks.total);
        for (const item of report.flags) {
          const isObserved = item.status === "observed-true" || item.status === "observed-false";
          assert.equal(item.reason === null, isObserved, item.id);
          assert.equal(item.basis.length > 0, isObserved, item.id);
          assert.doesNotMatch(item.text, /safe|clean|trusted|scam/i);
          if (!isObserved) assert.equal(item.text, FLAG_REASON_TEXT[item.reason as keyof typeof FLAG_REASON_TEXT]);
          else assert.match(item.text, /Bark read via bark-rpc at slot|provider view, fetched/);
          // S-2: a flag no source observed can never be observed.
          if (item.readings.every((reading) => reading.status === "unknown" || reading.status === "unavailable")) {
            assert.ok(!isObserved, item.id + ": " + item.text);
          }
          // S-17: a zero or empty setting always names the authority that can change it.
          if (item.status === "observed-false" && item.id === "transfer-fee" && !item.text.startsWith("No transfer-fee extension")) {
            assert.match(item.text, /fee authority/);
          }
          if (item.status === "observed-false" && item.id === "transfer-hook" && !item.text.startsWith("No transfer-hook extension")) {
            assert.match(item.text, /hook authority/);
          }
          if (item.fee !== null) assert.equal(item.basis[0]?.kind, "bark-read");
        }
        // An authority reads "No … extension" only when its setting does, and, unless Bark's read decides
        // it (S-7), only when no source observed the extension.
        for (const [id, authorityId, none] of [
          ["transfer-fee", "transfer-fee-authority", "No transfer-fee extension"],
          ["transfer-hook", "transfer-hook-authority", "No transfer-hook extension"],
        ] as const) {
          const setting = flag(report, id);
          const authority = flag(report, authorityId);
          if (!authority.text.startsWith(none)) continue;
          assert.ok(setting.text.startsWith(none), authority.text + " / " + setting.text);
          const sawExtension = setting.readings.some(
            (reading) => (reading.status === "observed-true" || reading.status === "observed-false") && !reading.text.endsWith(": " + none),
          );
          assert.ok(!sawExtension || setting.basis[0]?.kind === "bark-read", authorityId + ": " + authority.text);
        }
      }
    });
    assert.equal(reports, variants.length * 4);
  });
});
