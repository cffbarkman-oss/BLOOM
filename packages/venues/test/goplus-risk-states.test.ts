import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  GoPlusVenue,
  decodeGoPlusTokenSecurity,
  securityFactors,
  type GoPlusFlags,
  type GoPlusReading,
  type GoPlusRiskRead,
} from "../src/goplus.js";
import { VenueUnavailableError } from "../src/types.js";

// Synthetic bodies shaped from the live shape check of 9 Dec 2026; see the fixture's syntheticNote.
const FIXTURE = readFileSync(new URL("../../test/fixtures/goplus-risk-states.json", import.meta.url), "utf8");

interface Fixture {
  mint: string;
  otherMint: string;
  addresses: { mintAuthority: string; balanceAuthority: string; metadataAuthority: string; feeAuthority: string };
  bodies: Record<string, Record<string, unknown>>;
}

const PARSED = JSON.parse(FIXTURE) as Fixture;
const MINT = PARSED.mint;
const A = PARSED.addresses;
const NOW = Date.UTC(2026, 11, 15);

/** The GoPlus key behind each flag, in GoPlusFlags order. */
const FIELD_OF: Record<keyof GoPlusFlags, string> = {
  mintAuthority: "mintable",
  freezeAuthority: "freezable",
  closeAuthority: "closable",
  balanceAuthority: "balance_mutable_authority",
  metadataAuthority: "metadata_mutable",
  transferFee: "transfer_fee",
  transferFeeAuthority: "transfer_fee_upgradable",
  transferHook: "transfer_hook",
  transferHookAuthority: "transfer_hook_upgradable",
  nonTransferable: "non_transferable",
  defaultAccountState: "default_account_state",
  defaultAccountStateAuthority: "default_account_state_upgradable",
  trustedToken: "trusted_token",
};

/** A fresh copy of a named fixture body, so no test sees another's edits. */
function body(name: string): Record<string, unknown> {
  const found = (JSON.parse(FIXTURE) as Fixture).bodies[name];
  assert.ok(found !== undefined, "fixture body " + name);
  return found;
}

/** The mint's record inside a fixture body. */
function record(name: string): Record<string, unknown> {
  return (body(name).result as Record<string, Record<string, unknown>>)[MINT]!;
}

/** A code-1 envelope around one record for the fixture mint. */
function envelope(fields: Record<string, unknown>): Record<string, unknown> {
  return { code: 1, message: "ok", result: { [MINT]: fields } };
}

function decode(payload: unknown): GoPlusRiskRead {
  return decodeGoPlusTokenSecurity(MINT, payload, NOW);
}

function observedFlags(read: GoPlusRiskRead): GoPlusFlags {
  assert.equal(read.status, "observed");
  return read.flags;
}

function readings(flags: GoPlusFlags): [keyof GoPlusFlags, GoPlusReading<unknown>][] {
  return (Object.keys(FIELD_OF) as (keyof GoPlusFlags)[]).map((key) => [key, flags[key]]);
}

function value<T>(reading: GoPlusReading<T>): T {
  assert.equal(reading.status, "observed", reading.field);
  return (reading as Extract<GoPlusReading<T>, { status: "observed" }>).value;
}

/** Decodes one field of an otherwise empty record. */
function one<K extends keyof GoPlusFlags>(key: K, raw: unknown): GoPlusFlags[K] {
  return observedFlags(decode(envelope({ [FIELD_OF[key]]: raw })))[key];
}

function harness(respond: (url: string) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const sleeps: number[] = [];
  const venue = new GoPlusVenue({
    baseUrl: "https://goplus.invalid",
    fetch: async (url, init) => {
      calls.push({ url, init });
      return respond(url);
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { venue, calls, sleeps };
}

test("a well-formed record states every safety field as observed with its raw value", () => {
  const read = decode(body("observed"));
  assert.deepEqual([read.source, read.mint, read.fetchedAt], ["goplus", MINT, NOW]);
  const flags = observedFlags(read);
  const raw = record("observed");
  for (const [key, reading] of readings(flags)) {
    assert.equal(reading.field, FIELD_OF[key]);
    assert.equal(reading.status, "observed", key);
    assert.deepEqual((reading as { raw?: unknown }).raw, raw[FIELD_OF[key]], key);
  }
  assert.deepEqual(value(flags.mintAuthority), {
    kind: "present", holders: [{ address: A.mintAuthority, providerListing: "not-listed" }],
  });
  assert.deepEqual(value(flags.freezeAuthority), { kind: "revoked" });
  assert.deepEqual(value(flags.closeAuthority), { kind: "revoked" });
  // GoPlus's malicious-address listing is kept per address, as GoPlus's view.
  assert.deepEqual(value(flags.balanceAuthority), {
    kind: "present", holders: [{ address: A.balanceAuthority, providerListing: "listed" }],
  });
  // The metadata list lives under metadata_upgrade_authority, not authority (L1).
  assert.deepEqual(value(flags.metadataAuthority), {
    kind: "present", holders: [{ address: A.metadataAuthority, providerListing: "not-listed" }],
  });
  assert.deepEqual(value(flags.transferFee), {
    kind: "configured", feeRate: "0.0269", maximumFee: 3_906_250_000_000_000_000n,
  });
  assert.deepEqual(value(flags.transferFeeAuthority), {
    kind: "present", holders: [{ address: A.feeAuthority, providerListing: "not-listed" }],
  });
  assert.equal(value(flags.transferHook), "none");
  assert.deepEqual(value(flags.transferHookAuthority), { kind: "revoked" });
  assert.equal(value(flags.nonTransferable), false);
  assert.equal(value(flags.defaultAccountState), "1");
  assert.deepEqual(value(flags.defaultAccountStateAuthority), { kind: "revoked" });
  assert.equal(value(flags.trustedToken), false);
});

test("a zero transfer fee is a configured fee, never no fee", () => {
  const flags = observedFlags(decode(body("zeroFee")));
  // F3: 0 is a valid fee. The extension exists; only {} means GoPlus reports none.
  assert.deepEqual(value(flags.transferFee), { kind: "configured", feeRate: "0", maximumFee: 0n });
  // S-17: the authority that can raise it is stated next to it.
  assert.deepEqual(value(flags.transferFeeAuthority), {
    kind: "present", holders: [{ address: A.feeAuthority, providerListing: "not-listed" }],
  });
  // Present, but GoPlus names nobody: the holders are unknown, never an empty list.
  assert.deepEqual(value(flags.transferHookAuthority), { kind: "present", holders: null });
  // An entry without malicious_address has an unknown listing, never "not-listed".
  assert.deepEqual(value(flags.defaultAccountStateAuthority), {
    kind: "present", holders: [{ address: A.feeAuthority, providerListing: "unknown" }],
  });
  assert.deepEqual(value(flags.metadataAuthority), { kind: "revoked" });
  assert.equal(value(flags.trustedToken), true);
});

test("absent and null fields are unknown field-missing and carry no value", () => {
  for (const name of ["missingFields", "nullFields"]) {
    const read = decode(body(name));
    // The record exists, so the read is observed; each field states its own gap.
    const flags = observedFlags(read);
    for (const [key, reading] of readings(flags)) {
      assert.deepEqual(reading, { status: "unknown", field: FIELD_OF[key], reason: "field-missing" }, name + " " + key);
    }
  }
});

test("unexpected types and contradictions are unknown ambiguous, never a default", () => {
  const flags = observedFlags(decode(body("unexpectedTypes")));
  for (const [key, reading] of readings(flags)) {
    assert.deepEqual(reading, { status: "unknown", field: FIELD_OF[key], reason: "ambiguous" }, key);
  }
});

test("GoPlus booleans parse strictly from exact 0/1 text or integers", () => {
  const accepted: [unknown, boolean][] = [["0", false], ["1", true], [0, false], [1, true]];
  const refused: unknown[] = [
    "", " 1", "1 ", "01", "00", "1.0", "+1", "-0", "true", "false", "yes", "no",
    true, false, 2, -1, 0.5, Number.MAX_SAFE_INTEGER, [], ["1"], {}, { status: "1" },
  ];
  for (const key of ["nonTransferable", "trustedToken"] as const) {
    for (const [raw, expected] of accepted) {
      assert.deepEqual(one(key, raw), { status: "observed", field: FIELD_OF[key], value: expected, raw }, key + " " + JSON.stringify(raw));
    }
    for (const raw of refused) {
      assert.deepEqual(one(key, raw), { status: "unknown", field: FIELD_OF[key], reason: "ambiguous" }, key + " " + JSON.stringify(raw));
    }
    assert.deepEqual(one(key, null), { status: "unknown", field: FIELD_OF[key], reason: "field-missing" });
  }
  // Authority status follows the same rule.
  for (const [status, expected] of [["0", { kind: "revoked" }], [0, { kind: "revoked" }], ["1", { kind: "present", holders: null }], [1, { kind: "present", holders: null }]] as const) {
    assert.deepEqual(value(one("freezeAuthority", { status, authority: [] })), expected, JSON.stringify(status));
  }
  for (const status of [...refused, null]) {
    assert.equal(one("freezeAuthority", { status, authority: [] }).status, "unknown", JSON.stringify(status));
  }
  assert.equal(one("freezeAuthority", { authority: [] }).status, "unknown");
  // Account-state codes: only "0", "1" or "2", kept as text.
  for (const raw of ["0", "1", "2", 0, 1, 2]) {
    assert.equal(value(one("defaultAccountState", raw)), String(raw));
  }
  for (const raw of ["3", "01", " 1", "", "frozen", true, 1.5, -1, [], {}]) {
    assert.equal(one("defaultAccountState", raw).status, "unknown", JSON.stringify(raw));
  }
});

test("authority lists keep live address objects and refuse contradictions", () => {
  const holder = (address: string, listing: string) => ({ address, providerListing: listing });
  const present = (authority: unknown) => value(one("mintAuthority", { status: "1", authority }));
  assert.deepEqual(present([
    { address: A.mintAuthority, malicious_address: 1 },
    { address: A.balanceAuthority, malicious_address: "0" },
    A.feeAuthority,
  ]), { kind: "present", holders: [holder(A.mintAuthority, "listed"), holder(A.balanceAuthority, "not-listed"), holder(A.feeAuthority, "unknown")] });
  for (const listing of [true, "yes", 2, null, "1 "]) {
    assert.deepEqual(present([{ address: A.mintAuthority, malicious_address: listing }]),
      { kind: "present", holders: [holder(A.mintAuthority, "unknown")] }, JSON.stringify(listing));
  }
  // Present stays present when the list is empty, absent or unreadable; only the holders are unknown.
  const notAKey = A.mintAuthority.slice(0, 31) + "0";
  for (const authority of [[], null, A.mintAuthority, {}, [{}], [null], [""], [notAKey], [{ address: "synthetic" }],
    [{ address: A.mintAuthority }, { address: 7 }]]) {
    assert.deepEqual(present(authority), { kind: "present", holders: null }, JSON.stringify(authority));
  }
  assert.deepEqual(value(one("mintAuthority", { status: "1" })), { kind: "present", holders: null });
  // Revoked needs a list that names nobody; a revoked status that names an address is ambiguous.
  for (const fields of [{ status: "0" }, { status: "0", authority: [] }, { status: "0", authority: null }]) {
    assert.deepEqual(value(one("mintAuthority", fields)), { kind: "revoked" }, JSON.stringify(fields));
  }
  for (const authority of [[A.mintAuthority], [{ address: A.mintAuthority, malicious_address: 0 }], [{}], "x", {}]) {
    assert.deepEqual(one("mintAuthority", { status: "0", authority }), { status: "unknown", field: "mintable", reason: "ambiguous" });
  }
  // The metadata list is read only under metadata_upgrade_authority.
  assert.deepEqual(value(one("metadataAuthority", { status: "1", authority: [{ address: A.metadataAuthority }] })),
    { kind: "present", holders: null });
});

test("transfer fee rates and caps are kept exactly or not read at all", () => {
  const fee = (current: unknown, extra: Record<string, unknown> = {}) => one("transferFee", { current_fee_rate: current, ...extra });
  assert.deepEqual(value(one("transferFee", {})), { kind: "none" });
  // No unit is asserted: the rate text is kept as sent.
  for (const rate of ["0", "0.0269", "1", "0.000001", "12.5"]) {
    assert.deepEqual(value(fee({ fee_rate: rate, maximum_fee: "5" })), { kind: "configured", feeRate: rate, maximumFee: 5n });
  }
  for (const rate of ["", ".5", "0.", "-0.1", "1e-2", "0x1", " 0.1", "0.1 ", "0,1", 0.0269, 0, null, true]) {
    assert.deepEqual(fee({ fee_rate: rate, maximum_fee: "5" }), { status: "unknown", field: "transfer_fee", reason: "ambiguous" }, JSON.stringify(rate));
  }
  // A non-empty object without a readable current rate is not "no fee".
  for (const current of [undefined, null, "0.0269", [], {}]) {
    assert.equal(fee(current, { scheduled_fee_rate: [] }).status, "unknown", JSON.stringify(current));
  }
  for (const [cap, expected] of [
    ["18446744073709551615", 18_446_744_073_709_551_615n], ["0", 0n], [5, 5n], [Number.MAX_SAFE_INTEGER, 9_007_199_254_740_991n],
    ["18446744073709551616", null], ["-1", null], ["1.5", null], ["007", null], [" 5", null], [2 ** 53, null], [-1, null],
    [null, null], [undefined, null],
  ] as const) {
    assert.deepEqual(value(fee({ fee_rate: "0.01", maximum_fee: cap })), { kind: "configured", feeRate: "0.01", maximumFee: expected }, String(cap));
  }
  // Hooks: [] is none, a non-empty list is present, anything else is not read.
  assert.equal(value(one("transferHook", [])), "none");
  assert.equal(value(one("transferHook", [{ synthetic: true }])), "present");
  for (const raw of [{}, "hook", 0, true, { length: 1 }]) {
    assert.equal(one("transferHook", raw).status, "unknown", JSON.stringify(raw));
  }
});

test("refusals and broken envelopes are unavailable reads with every flag unavailable", () => {
  const cases: [unknown, string, number | null][] = [
    [body("rateLimited"), "rate-limited", 4029],
    [body("notFungible"), "provider-refused", 7012],
    [body("unlistedCode"), "provider-refused", 5000],
    [body("missingCode"), "malformed-response", null],
    [body("textCode"), "malformed-response", null],
    [{ ...body("observed"), code: 1.5 }, "malformed-response", null],
    [body("resultList"), "malformed-response", null],
    [body("recordText"), "malformed-response", null],
    [{ code: 1, message: "ok" }, "malformed-response", null],
    [body("otherMint"), "mismatch", null],
    [[], "malformed-response", null],
    ["synthetic", "malformed-response", null],
    [null, "malformed-response", null],
    [undefined, "malformed-response", null],
  ];
  for (const [payload, reason, providerCode] of cases) {
    const read = decode(payload);
    const label = JSON.stringify(payload)?.slice(0, 60) ?? "undefined";
    assert.equal(read.status, "unavailable", label);
    assert.deepEqual(read.status === "unavailable" ? [read.reason, read.providerCode, read.httpStatus] : null, [reason, providerCode, null], label);
    for (const [key, reading] of readings(read.flags)) {
      assert.deepEqual(reading, { status: "unavailable", field: FIELD_OF[key], reason: "source-error" }, label + " " + key);
    }
  }
});

test("no provider record is an unknown read, not an empty record", () => {
  for (const name of ["noRecord", "nullRecord"]) {
    const read = decode(body(name));
    assert.deepEqual([read.status, read.status === "unknown" ? read.reason : null], ["unknown", "no-provider-record"], name);
    for (const [key, reading] of readings(read.flags)) {
      assert.deepEqual(reading, { status: "unknown", field: FIELD_OF[key], reason: "no-provider-record" }, name + " " + key);
    }
  }
});

test("venue reads map HTTP and transport failures to unavailable reads", async () => {
  const ok = harness(() => Response.json(body("observed")));
  const read = await ok.venue.tokenSecurityFlags(MINT, () => NOW);
  assert.equal(read.status, "observed");
  assert.equal(read.fetchedAt, NOW);
  assert.equal(ok.calls.length, 1);
  assert.equal(ok.calls[0]!.url, "https://goplus.invalid/api/v1/solana/token_security?contract_addresses=" + MINT);
  assert.equal(ok.calls[0]!.init?.method, "GET");
  assert.equal(new Headers(ok.calls[0]!.init?.headers).get("authorization"), null);

  const unavailable = async (respond: () => Response | Promise<Response>, reason: string, httpStatus: number | null, calls: number) => {
    const run = harness(respond);
    const failed = await run.venue.tokenSecurityFlags(MINT, () => NOW + 1);
    assert.equal(failed.status, "unavailable", reason);
    assert.deepEqual(failed.status === "unavailable" ? [failed.reason, failed.httpStatus, failed.fetchedAt] : null, [reason, httpStatus, NOW + 1]);
    assert.ok(readings(failed.flags).every(([, reading]) => reading.status === "unavailable"));
    assert.equal(run.calls.length, calls, reason);
    return run;
  };
  // HTTP 429 and 5xx are retried by the shared read client, then stay unavailable.
  const limited = await unavailable(() => Response.json({ code: 429 }, { status: 429 }), "rate-limited", 429, 4);
  assert.deepEqual(limited.sleeps, [200, 400, 800]);
  await unavailable(() => new Response("synthetic", { status: 503 }), "provider-error", 503, 4);
  await unavailable(() => Response.json({ synthetic: true }, { status: 403 }), "provider-error", 403, 1);
  await unavailable(() => Promise.reject(new TypeError("synthetic network failure")), "transport-failure", null, 4);
  await unavailable(() => new Response("<html>synthetic</html>", { status: 200 }), "transport-failure", null, 4);
  // A refusal sent with HTTP 200 is not retried and keeps GoPlus's code.
  const refused = await unavailable(() => Response.json(body("rateLimited")), "rate-limited", null, 1);
  assert.deepEqual(refused.sleeps, []);
});

test("tokenSecurity rejects refusals sent with HTTP 200 instead of reporting no record", async () => {
  // On trunk before this change, a 4029 rate limit read as "no security record" (null).
  for (const name of ["rateLimited", "notFungible", "unlistedCode", "otherMint", "textCode", "resultList", "recordText"]) {
    const venue = new GoPlusVenue({ fetch: async () => Response.json(body(name)) });
    await assert.rejects(venue.tokenSecurity(MINT), (error: unknown) => {
      assert.ok(error instanceof VenueUnavailableError, name);
      assert.equal(error.venue, "goplus");
      // The message names Bark's reason and code only, never provider text.
      assert.doesNotMatch(error.message, /too many|fungible|synthetic/i);
      return true;
    }, name);
  }
  const rateLimited = new GoPlusVenue({ fetch: async () => Response.json(body("rateLimited")) });
  await assert.rejects(rateLimited.tokenSecurity(MINT), /rate-limited \(code 4029\)/);
  for (const name of ["noRecord", "nullRecord"]) {
    const venue = new GoPlusVenue({ fetch: async () => Response.json(body(name)) });
    assert.equal(await venue.tokenSecurity(MINT), null, name);
  }
  // tokenSecurity still reads a body without code, as its callers and tests send.
  const legacy = new GoPlusVenue({ fetch: async () => Response.json(body("missingCode")) });
  assert.equal((await legacy.tokenSecurity(MINT))?.mintable.status, "0");
});

test("tokenSecurity keeps live authority addresses and the metadata upgrade list", async () => {
  const venue = new GoPlusVenue({ fetch: async () => Response.json(body("observed")) });
  const security = await venue.tokenSecurity(MINT);
  assert.ok(security !== null);
  // On trunk before this change, every live {address} object was dropped (L1).
  assert.deepEqual(security.mintable, { status: "1", authority: [A.mintAuthority] });
  assert.deepEqual(security.balanceMutable, { status: "1", authority: [A.balanceAuthority] });
  assert.deepEqual(security.metadataMutable, { status: "1", authority: [A.metadataAuthority] });
  const mint = securityFactors(security).find((factor) => factor.id === "mint-authority");
  assert.equal(mint?.detail, "Mint authority held by " + A.mintAuthority);
});

test("unknown and unavailable readings never read as revoked, none, false or zero", async () => {
  const authorityFactors: [string, keyof GoPlusFlags][] = [
    ["mint-authority", "mintAuthority"], ["freeze-authority", "freezeAuthority"],
    ["close-authority", "closeAuthority"], ["balance-authority", "balanceAuthority"],
  ];
  let checked = 0;
  for (const name of Object.keys(PARSED.bodies)) {
    const read = decode(body(name));
    for (const [key, reading] of readings(read.flags)) {
      if (reading.status === "observed") continue;
      checked++;
      // Only a reason, never a value that a renderer could show as false, none, [] or 0.
      assert.deepEqual(Object.keys(reading).sort(), ["field", "reason", "status"], name + " " + key);
      assert.ok(["field-missing", "ambiguous", "no-provider-record", "source-error"].includes(reading.reason));
    }
    // For the same record, the older summary and its factors agree: a field that is not observed
    // here is never revoked there. (Refused reads are covered above; tokenSecurity alone still
    // reads a body without `code`, so only observed reads are compared.)
    if (read.status !== "observed") continue;
    const venue = new GoPlusVenue({ fetch: async () => Response.json(body(name)) });
    const security = await venue.tokenSecurity(MINT);
    assert.ok(security !== null, name);
    const factors = securityFactors(security);
    for (const [id, key] of authorityFactors) {
      if (read.flags[key].status === "observed") continue;
      const factor = factors.find((item) => item.id === id);
      assert.equal(factor?.severity, null, name + " " + id);
      assert.match(factor?.detail ?? "", /unknown/i);
      assert.doesNotMatch(factor?.detail ?? "", /revoked/i, name + " " + id);
    }
    if (read.flags.transferFee.status !== "observed") assert.equal(security.transferFee, null, name);
    if (read.flags.transferHook.status !== "observed") assert.equal(security.transferHook, null, name);
  }
  assert.ok(checked > 13 * 10, "every fixture shape reaches this check");
});
