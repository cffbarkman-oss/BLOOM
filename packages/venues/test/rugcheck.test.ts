import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  RUGCHECK_MAX_REPORT_BYTES,
  createRugCheckVenue,
  decodeRugCheckReport,
  type RugCheckFact,
  type RugCheckOptions,
  type RugCheckRead,
} from "../src/rugcheck.js";
import { VenueUnavailableError } from "../src/types.js";

// Synthetic report shaped from the live shape check (9 Dec 2026) and the public API description.
const FIXTURE = readFileSync(new URL("../../test/fixtures/rugcheck-report.json", import.meta.url), "utf8");
const MINT = "CrTvEWYm4fxgUvne1Jmbp5nFd7wKHmahJppuTnztKkqh";
const OTHER_MINT = "DiWCNgh8hPDyxWKpbHu9pJjqAfC39Ayhrs2rAEFU4Rzm";
const HOLDER = "5s9Bhcsq982nKQyn5UAKLibENoRW4KHgmwLAfP5dDaDM";
const LOCKER_OWNER = "5e5w2nZkLfCPciZZyEfFxDwTAF8dLmN8JUwvs2kcVgME";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const PLACEHOLDER = "11111111111111111111111111111111";
const NOW = Date.UTC(2026, 11, 13);

function fixture(): Record<string, unknown> {
  return JSON.parse(FIXTURE) as Record<string, unknown>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function harness(respond: (url: string, init?: RequestInit) => Response | Promise<Response>, extra: RugCheckOptions = {}) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const sleeps: number[] = [];
  const venue = createRugCheckVenue({
    baseUrl: "https://rugcheck.invalid",
    fetch: async (url, init) => {
      calls.push({ url, init });
      return respond(url, init);
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: () => NOW,
    ...extra,
  });
  return { venue, calls, sleeps };
}

function observed(read: RugCheckRead): Extract<RugCheckRead, { status: "observed" }> {
  assert.equal(read.status, "observed");
  return read as Extract<RugCheckRead, { status: "observed" }>;
}

function decode(payload: unknown): Extract<RugCheckRead, { status: "observed" }> {
  return observed(decodeRugCheckReport(MINT, payload, NOW));
}

function unknown(field: string, reason: "field-missing" | "ambiguous"): RugCheckFact<never> {
  return { status: "unknown", field, reason };
}

function withBigInts(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() + "n" : value;
}

test("a full report decodes into on-chain facts and RugCheck's labelled view", async () => {
  const { venue, calls } = harness(() => jsonResponse(FIXTURE));
  assert.equal(venue.id, "rugcheck");
  const read = observed(await venue.report(MINT));

  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://rugcheck.invalid/v1/tokens/" + MINT + "/report");
  assert.equal(calls[0]!.init?.method, "GET");
  const headers = new Headers(calls[0]!.init?.headers);
  assert.equal(headers.get("authorization"), null);
  assert.equal(headers.get("x-api-key"), null);

  assert.equal(read.source, "rugcheck");
  assert.equal(read.mint, MINT);
  assert.equal(read.fetchedAt, NOW);
  assert.deepEqual(read.facts, {
    tokenProgram: { status: "observed", field: "tokenProgram", value: TOKEN_2022 },
    mintAuthority: { status: "observed", field: "token.mintAuthority", value: { kind: "revoked" } },
    freezeAuthority: {
      status: "observed",
      field: "token.freezeAuthority",
      value: { kind: "present", address: "AVVK5k9sQ4BqB9g9ZfCkcnYGNyjenjWLv2mJTN3AHaCk" },
    },
    supply: { status: "observed", field: "token.supply", value: 999_999_000_000_000n },
    decimals: { status: "observed", field: "token.decimals", value: 6 },
    transferFee: {
      status: "observed",
      field: "token_extensions.transferFeeConfig",
      value: {
        kind: "configured",
        // 3906250000000000000 is above 2^53 in JSON, so the cap is not exact and stays null.
        older: { epoch: 624n, basisPoints: 420, maximumFee: null },
        newer: { epoch: 698n, basisPoints: 269, maximumFee: 5_000_000_000n },
        configAuthority: {
          status: "observed",
          field: "token_extensions.transferFeeConfig.transferFeeConfigAuthority",
          value: { kind: "present", address: "GogkCeRda3ivoozxp1QJWyxV18UEYiNZ2SjSjGtKmSnB" },
        },
      },
    },
    metadataMutable: { status: "observed", field: "tokenMeta.mutable", value: true },
    // The fixture's "1111..." update authority is the placeholder, so it is not an address.
    metadataUpdateAuthority: unknown("tokenMeta.updateAuthority", "ambiguous"),
  });
  assert.deepEqual(read.providerView, {
    risks: {
      status: "observed",
      field: "risks",
      value: [
        { name: "Freeze Authority still enabled", level: "danger", value: "", description: "Synthetic: tokens can be frozen by the authority", score: 7500 },
        { name: "Fee config enabled", level: "warn", value: "", description: "Synthetic: the transfer fee can be changed", score: 500 },
        { name: "Creator history of rugged tokens", level: "danger", value: "", description: "Synthetic: creator attribution by RugCheck", score: 4000 },
      ],
    },
    score: { status: "observed", field: "score", value: 12001 },
    scoreNormalised: { status: "observed", field: "score_normalised", value: 45 },
    rugged: { status: "observed", field: "rugged", value: false },
    lpLockedPct: { status: "observed", field: "lpLockedPct", value: 79.26 },
    lockers: {
      status: "observed",
      field: "lockers",
      value: [
        {
          id: "synthetic-locker-expired",
          programId: "6NPYNJu3dXfTCTFDRKjrX8aN6FsBk93Ry7TbbAaPjuq7",
          tokenAccount: "CSQZWadXxCL6TBCsub8eHDUDkPdDnvVS3gpjcvH3tRRU",
          unlockAt: 1_749_612_748,
          expiredAtFetch: true,
          usdcLocked: 1234.5,
          type: "synthetic",
        },
        {
          id: "synthetic-locker-open",
          programId: "6NPYNJu3dXfTCTFDRKjrX8aN6FsBk93Ry7TbbAaPjuq7",
          tokenAccount: "VdFr8nd1NBEGgtm2FZyZUfGHw12Q3HTkKFxhZBr9seG",
          unlockAt: 1_893_456_000,
          expiredAtFetch: false,
          usdcLocked: 98765.25,
          type: "synthetic",
        },
      ],
    },
    holderCount: { status: "observed", field: "totalHolders", value: 4321 },
    creator: { status: "observed", field: "creator", value: "4sEawKTTHor6vyvtRpW68f8WFxMrHZXzykBcJr4CuHvN" },
  });

  // Holder and lock-owner wallets are not copied out, and the raw payload is not kept (6 Dec #4).
  const output = JSON.stringify(read, withBigInts);
  assert.ok(!output.includes(HOLDER));
  assert.ok(!output.includes(LOCKER_OWNER));
  assert.ok(!output.includes("Synthetic Fixture Token"));
});

test("the fee comes only from token_extensions; the top-level transferFee zero is never read", () => {
  const field = "token_extensions.transferFeeConfig";

  // The fixture's top-level transferFee says pct 0; with no extension data the fee is unknown, never 0.
  const noExtensions = fixture();
  delete noExtensions.token_extensions;
  assert.deepEqual(decode(noExtensions).facts.transferFee, unknown(field, "field-missing"));

  const nullExtensions = fixture();
  nullExtensions.token_extensions = null;
  assert.deepEqual(decode(nullExtensions).facts.transferFee, unknown("token_extensions", "ambiguous"));
  nullExtensions.tokenProgram = SPL_TOKEN;
  assert.deepEqual(decode(nullExtensions).facts.transferFee, {
    status: "observed",
    field: "token_extensions",
    value: { kind: "none" },
  });

  const variant = (config: unknown): RugCheckFact<unknown> => {
    const payload = fixture();
    payload.token_extensions = { transferFeeConfig: config };
    return decode(payload).facts.transferFee;
  };
  assert.deepEqual(variant(null), { status: "observed", field, value: { kind: "none" } });
  const entry = { epoch: 700, maximumFee: 0, transferFeeBasisPoints: 0 };
  assert.deepEqual(variant({ transferFeeConfigAuthority: null, olderTransferFee: entry, newerTransferFee: entry }), {
    status: "observed",
    field,
    value: {
      // 0 bps is a valid fee (F3), and a revoked config authority cannot change it.
      kind: "configured",
      older: { epoch: 700n, basisPoints: 0, maximumFee: 0n },
      newer: { epoch: 700n, basisPoints: 0, maximumFee: 0n },
      configAuthority: { status: "observed", field: field + ".transferFeeConfigAuthority", value: { kind: "revoked" } },
    },
  });
  const configured = variant({ olderTransferFee: entry, newerTransferFee: entry }) as { value: { configAuthority: unknown } };
  assert.deepEqual(configured.value.configAuthority, unknown(field + ".transferFeeConfigAuthority", "field-missing"));
  assert.deepEqual(variant({ olderTransferFee: entry }), unknown(field, "ambiguous"));
  assert.deepEqual(variant({ olderTransferFee: entry, newerTransferFee: { ...entry, transferFeeBasisPoints: 10_001 } }), unknown(field, "ambiguous"));
  assert.deepEqual(variant({ olderTransferFee: entry, newerTransferFee: { ...entry, epoch: -1 } }), unknown(field, "ambiguous"));
  assert.deepEqual(variant("269"), unknown(field, "ambiguous"));
});

test("placeholders, zero defaults and inexact numbers stay unknown, never revoked or empty", () => {
  const payload = fixture();
  const token = payload.token as Record<string, unknown>;
  token.mintAuthority = PLACEHOLDER;
  token.freezeAuthority = "not-an-address";
  token.supply = 8_799_426_208_803_710_488; // above 2^53: JSON.parse cannot keep it exact
  payload.totalHolders = 0;
  payload.score = 0;
  payload.score_normalised = 0;
  payload.lockers = {};
  payload.creator = null;
  payload.lpLockedPct = 101;
  payload.rugged = "false";
  let read = decode(payload);
  assert.deepEqual(read.facts.mintAuthority, unknown("token.mintAuthority", "ambiguous"));
  assert.deepEqual(read.facts.freezeAuthority, unknown("token.freezeAuthority", "ambiguous"));
  assert.deepEqual(read.facts.supply, unknown("token.supply", "ambiguous"));
  assert.deepEqual(read.providerView.holderCount, unknown("totalHolders", "ambiguous"));
  assert.deepEqual(read.providerView.score, unknown("score", "ambiguous"));
  assert.deepEqual(read.providerView.scoreNormalised, unknown("score_normalised", "ambiguous"));
  assert.deepEqual(read.providerView.lockers, unknown("lockers", "ambiguous"));
  assert.deepEqual(read.providerView.creator, unknown("creator", "field-missing"));
  assert.deepEqual(read.providerView.lpLockedPct, unknown("lpLockedPct", "ambiguous"));
  assert.deepEqual(read.providerView.rugged, unknown("rugged", "ambiguous"));

  // A u64 sent as a decimal string is exact; one above u64 is not.
  token.supply = "8799426208803710488";
  assert.deepEqual(decode(payload).facts.supply, { status: "observed", field: "token.supply", value: 8_799_426_208_803_710_488n });
  token.supply = "18446744073709551616";
  assert.deepEqual(decode(payload).facts.supply, unknown("token.supply", "ambiguous"));

  // A mint account that is not an object is no evidence of a revoked authority.
  payload.token = null;
  payload.creator = PLACEHOLDER;
  read = decode(payload);
  assert.deepEqual(read.facts.mintAuthority, unknown("token.mintAuthority", "ambiguous"));
  assert.deepEqual(read.facts.decimals, unknown("token.decimals", "ambiguous"));
  assert.deepEqual(read.providerView.creator, unknown("creator", "ambiguous"));

  // A lock with no usable unlock date has no expiry either way.
  const undated = fixture();
  undated.lockers = { only: { programID: "6NPYNJu3dXfTCTFDRKjrX8aN6FsBk93Ry7TbbAaPjuq7", unlockDate: 0 } };
  const locks = decode(undated).providerView.lockers;
  assert.equal(locks.status, "observed");
  assert.deepEqual(locks.status === "observed" ? locks.value : null, [
    { id: "only", programId: "6NPYNJu3dXfTCTFDRKjrX8aN6FsBk93Ry7TbbAaPjuq7", tokenAccount: null, unlockAt: null, expiredAtFetch: null, usdcLocked: null, type: null },
  ]);
  undated.lockers = { only: { unlockDate: 1_893_456_000 } };
  assert.deepEqual(decode(undated).providerView.lockers, unknown("lockers", "ambiguous"));

  // An empty default mint record (an unread mint) is no evidence: its nulls are not revoked
  // authorities and its zeros are not a supply or decimals.
  const blank = fixture();
  blank.token = { mintAuthority: null, supply: 0, decimals: 0, isInitialized: false, freezeAuthority: null };
  const mintFacts = (payload: Record<string, unknown>) => {
    const facts = decode(payload).facts;
    return [facts.mintAuthority, facts.freezeAuthority, facts.supply, facts.decimals];
  };
  const allAmbiguous = [
    unknown("token.mintAuthority", "ambiguous"),
    unknown("token.freezeAuthority", "ambiguous"),
    unknown("token.supply", "ambiguous"),
    unknown("token.decimals", "ambiguous"),
  ];
  assert.deepEqual(mintFacts(blank), allAmbiguous);
  // Only an explicit isInitialized: true reads the record; a missing or non-boolean flag does not.
  for (const flagValue of [undefined, null, "true", 1]) {
    const unflagged = fixture();
    const record = unflagged.token as Record<string, unknown>;
    if (flagValue === undefined) delete record.isInitialized;
    else record.isInitialized = flagValue;
    assert.deepEqual(mintFacts(unflagged), allAmbiguous);
  }
  // An absent key is still missing, not ambiguous.
  blank.token = { isInitialized: false };
  assert.deepEqual(mintFacts(blank), [
    unknown("token.mintAuthority", "field-missing"),
    unknown("token.freezeAuthority", "field-missing"),
    unknown("token.supply", "field-missing"),
    unknown("token.decimals", "field-missing"),
  ]);
  // The same values in an initialised record are read as sent.
  blank.token = { mintAuthority: null, supply: 0, decimals: 0, isInitialized: true, freezeAuthority: null };
  assert.deepEqual(mintFacts(blank), [
    { status: "observed", field: "token.mintAuthority", value: { kind: "revoked" } },
    { status: "observed", field: "token.freezeAuthority", value: { kind: "revoked" } },
    { status: "observed", field: "token.supply", value: 0n },
    { status: "observed", field: "token.decimals", value: 0 },
  ]);
});

test("missing sections stay unknown per field and no score is invented", () => {
  const read = decode({ mint: MINT });
  for (const value of [...Object.values(read.facts), ...Object.values(read.providerView)]) {
    assert.equal(value.status, "unknown");
    assert.equal(value.status === "unknown" ? value.reason : null, "field-missing");
  }
  assert.deepEqual(read.providerView.score, unknown("score", "field-missing"));
  assert.deepEqual(read.facts.transferFee, unknown("token_extensions.transferFeeConfig", "field-missing"));

  const partial = fixture();
  delete partial.token;
  delete partial.risks;
  delete partial.lpLockedPct;
  const sparse = decode(partial);
  assert.deepEqual(sparse.facts.mintAuthority, unknown("token.mintAuthority", "field-missing"));
  assert.deepEqual(sparse.facts.supply, unknown("token.supply", "field-missing"));
  assert.deepEqual(sparse.providerView.risks, unknown("risks", "field-missing"));
  assert.deepEqual(sparse.providerView.lpLockedPct, unknown("lpLockedPct", "field-missing"));
  assert.equal(sparse.facts.transferFee.status, "observed");
});

test("a malformed risk entry makes the list unknown instead of dropping it", () => {
  const payload = fixture();
  payload.risks = [{ name: "Mutable metadata", level: "warn" }, { level: "danger", score: 9000 }];
  assert.deepEqual(decode(payload).providerView.risks, unknown("risks", "ambiguous"));
  payload.risks = "danger";
  assert.deepEqual(decode(payload).providerView.risks, unknown("risks", "ambiguous"));
  // An empty list is what RugCheck listed: none. It is not a statement that the token has no risk.
  payload.risks = [];
  assert.deepEqual(decode(payload).providerView.risks, { status: "observed", field: "risks", value: [] });
  // A level outside info, warn and danger is kept as null, never mapped to a milder one.
  payload.risks = [{ name: "New check", level: "critical", score: "high" }];
  assert.deepEqual(decode(payload).providerView.risks, {
    status: "observed",
    field: "risks",
    value: [{ name: "New check", level: null, value: null, description: null, score: null }],
  });
});

test("an unknown mint is no provider record; other HTTP 400s are unavailable", async () => {
  let body: unknown = { error: "not found" };
  const { venue, calls } = harness(() => jsonResponse(body, 400));
  assert.deepEqual(await venue.report(MINT), {
    status: "unknown",
    reason: "no-provider-record",
    source: "rugcheck",
    mint: MINT,
    fetchedAt: NOW,
  });
  assert.equal(calls.length, 1);

  body = { error: "invalid parameters" };
  assert.deepEqual(await venue.report(MINT), {
    status: "unavailable",
    reason: "provider-error",
    httpStatus: 400,
    source: "rugcheck",
    mint: MINT,
    fetchedAt: NOW,
  });
  body = "not found";
  assert.equal((await venue.report(MINT)).status, "unavailable");
});

test("rate limits and server errors are unavailable after the retry budget", async () => {
  let status = 429;
  const { venue, calls, sleeps } = harness(() => jsonResponse({ error: "Rate limit exceeded" }, status));
  assert.deepEqual(await venue.report(MINT), {
    status: "unavailable",
    reason: "rate-limited",
    httpStatus: 429,
    source: "rugcheck",
    mint: MINT,
    fetchedAt: NOW,
  });
  assert.equal(calls.length, 4);
  assert.deepEqual(sleeps, [200, 400, 800]);

  status = 503;
  const failed = await venue.report(MINT);
  assert.equal(failed.status, "unavailable");
  assert.deepEqual(failed.status === "unavailable" ? [failed.reason, failed.httpStatus] : null, ["provider-error", 503]);

  status = 404;
  calls.length = 0;
  const missing = await venue.report(MINT);
  assert.deepEqual(missing.status === "unavailable" ? [missing.reason, missing.httpStatus] : null, ["provider-error", 404]);
  assert.equal(calls.length, 1);
});

test("error and malformed bodies with HTTP 200 are unavailable, never an empty report", async () => {
  const reasonFor = async (respond: () => Response | Promise<Response>) => {
    const read = await harness(respond).venue.report(MINT);
    assert.equal(read.status, "unavailable");
    return read.status === "unavailable" ? [read.reason, read.httpStatus] : null;
  };
  assert.deepEqual(await reasonFor(() => jsonResponse({ error: "Rate limit exceeded" })), ["provider-error", null]);
  assert.deepEqual(await reasonFor(() => jsonResponse("<html>busy</html>")), ["malformed-response", null]);
  assert.deepEqual(await reasonFor(() => new Response(null, { status: 200 })), ["malformed-response", null]);
  assert.deepEqual(await reasonFor(() => jsonResponse([])), ["malformed-response", null]);
  assert.deepEqual(await reasonFor(() => jsonResponse({ ...fixture(), mint: undefined })), ["malformed-response", null]);
  assert.deepEqual(await reasonFor(() => jsonResponse({ ...fixture(), mint: OTHER_MINT })), ["mismatch", null]);
  assert.deepEqual(await reasonFor(() => Promise.reject(new TypeError("fetch failed"))), ["transport-failure", null]);
});

test("an oversized report is refused before parsing and never downloaded again", async () => {
  assert.equal(RUGCHECK_MAX_REPORT_BYTES, 4 * 1024 * 1024);
  assert.ok(RUGCHECK_MAX_REPORT_BYTES > 2_550_000, "the bound admits the 2.55 MB the live check saw");
  const bytes = new TextEncoder().encode(FIXTURE);

  // Streamed body with no declared length: reading stops once the bound is passed.
  let pulled = 0;
  let cancelled = false;
  const streamed = (chunk: number) => new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      const start = pulled * chunk;
      if (start >= bytes.length) {
        controller.close();
        return;
      }
      pulled += 1;
      controller.enqueue(bytes.slice(start, start + chunk));
    },
    cancel() {
      cancelled = true;
    },
  }), { status: 200 });
  const big = harness(() => streamed(256), { maxBodyBytes: 1024 });
  const refused = await big.venue.report(MINT);
  assert.deepEqual(refused, { status: "unavailable", reason: "oversized", httpStatus: null, source: "rugcheck", mint: MINT, fetchedAt: NOW });
  assert.equal(big.calls.length, 1, "an oversized body is not fetched again");
  assert.deepEqual(big.sleeps, []);
  assert.ok(cancelled);
  assert.ok(pulled * 256 < bytes.length, "the rest of the body is never read");

  // A declared length over the bound is refused without reading the body at all.
  let bodyRead = false;
  const declared = harness(() => new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      bodyRead = true;
      controller.close();
    },
  }, { highWaterMark: 0 }), { status: 200, headers: { "content-length": String(5 * 1024 * 1024) } }));
  const declaredRead = await declared.venue.report(MINT);
  assert.deepEqual(declaredRead.status === "unavailable" ? declaredRead.reason : null, "oversized");
  assert.equal(bodyRead, false);
  assert.equal(declared.calls.length, 1);

  // Exactly at the bound is read, and multi-byte text split across chunks decodes intact.
  const withAccent = fixture();
  withAccent.risks = [{ name: "Synthetic résumé €", level: "info" }];
  const accentBytes = new TextEncoder().encode(JSON.stringify(withAccent));
  const chunked = harness(() => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < accentBytes.length; at += 7) controller.enqueue(accentBytes.slice(at, at + 7));
      controller.close();
    },
  }), { status: 200 }), { maxBodyBytes: accentBytes.length });
  const read = observed(await chunked.venue.report(MINT));
  assert.deepEqual(read.providerView.risks.status === "observed" ? read.providerView.risks.value[0]!.name : null, "Synthetic résumé €");
});

test("ids that are not public keys are refused before any request", async () => {
  const { venue, calls } = harness(() => jsonResponse(FIXTURE));
  for (const id of ["", "not a key", "../v1/tokens", MINT + "1", "1111111111111111111111111111111", MINT + "/report?refresh=true"]) {
    await assert.rejects(() => venue.report(id), (error: unknown) => {
      assert.ok(error instanceof VenueUnavailableError);
      assert.equal(error.venue, "rugcheck");
      return true;
    });
  }
  assert.equal(calls.length, 0);
  for (const maxBodyBytes of [0, -1, 1.5, Number.NaN]) {
    assert.throws(() => createRugCheckVenue({ maxBodyBytes }), RangeError);
  }
});
