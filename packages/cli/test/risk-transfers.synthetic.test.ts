import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { GoPlusVenue, securityFactors, type TokenSecurity } from "@bark/venues";
import { commandRisk } from "../src/commands/risk.js";
import { withoutAssurance } from "../src/format.js";
import { renderRisk } from "../src/providers.js";

// SYNTHETIC. Invented answers shaped like GoPlus's live ones of 9 Dec 2026. No provider is contacted.

const MINT = "HzLVtvc1PptHdqfwWDQcvDv9o7PTvuzPaioffZupZmw";
const URL_READ = "https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=" + MINT;
const HEADING = "transfers (reported by GoPlus, not checked by Bark)";
const FEE = { current_fee_rate: { fee_rate: "0.0269", maximum_fee: "18446744073709551615" }, scheduled_fee_rate: [] };
const QUIET = { non_transferable: "0", transfer_fee: {}, transfer_hook: [] };
const FIELDS = { nonTransferable: "non_transferable", transferFee: "transfer_fee", transferHook: "transfer_hook" } as const;
const LABELS = { nonTransferable: "non-transferable", transferFee: "transfer fee", transferHook: "transfer hook" } as const;
const KEYS = Object.keys(FIELDS) as (keyof typeof FIELDS)[];

type Fields = Record<string, unknown>;
interface RiskJson {
  security: Fields;
  factors: { id: string; severity: number | null }[];
  transfers: { source: string } & Record<keyof typeof FIELDS, Fields>;
}

const envelope = (fields: Fields): Fields => ({ code: 1, message: "ok", result: { [MINT]: fields } });

/** Runs the real command against one invented answer. The test runner's own binary frames still reach stdout. */
async function run(t: TestContext, body: unknown, json: boolean) {
  const urls: string[] = [];
  let stdout = "";
  let stderr = "";
  const real = process.stdout.write;
  const mocks = [
    t.mock.method(globalThis, "fetch", async (url: string) => { urls.push(String(url)); return Response.json(body); }),
    t.mock.method(process, "exit", (code?: number) => { throw new Error("exit:" + String(code)); }),
    t.mock.method(process.stderr, "write", (chunk: string) => { stderr += chunk; return true; }),
    t.mock.method(process.stdout, "write", (chunk: unknown, ...rest: unknown[]) => {
      if (typeof chunk !== "string") return (real as (...args: unknown[]) => boolean).call(process.stdout, chunk, ...rest);
      stdout += chunk;
      return true;
    }),
  ];
  let exit: string | null = null;
  try {
    await commandRisk({ command: "risk", target: MINT, extra: [], rpcUrl: "", json, seconds: 0, taker: "", watchSeconds: 0, outPath: "" });
  } catch (error) {
    exit = (error as Error).message;
  } finally {
    for (const mock of mocks) mock.mock.restore();
  }
  return { stdout, stderr, exit, urls };
}

/** One record through both outputs: the JSON, the whole text, and the text's three transfer answers. */
async function both(t: TestContext, fields: Fields) {
  const text = await run(t, envelope(fields), false);
  const json = await run(t, envelope(fields), true);
  for (const result of [text, json]) assert.deepEqual([result.exit, result.stderr], [null, ""]);
  const lines = text.stdout.split("\n");
  const at = lines.indexOf(HEADING);
  assert.ok(at > 0, "the heading names the source");
  assert.equal(lines[at + 4], "", "three answers, then a blank line");
  const shown = Object.fromEntries(KEYS.map((key, index) => {
    const label = "  " + LABELS[key].padEnd(18);
    const line = lines[at + 1 + index]!;
    assert.ok(line.startsWith(label), line);
    return [key, line.slice(label.length)];
  })) as Record<keyof typeof FIELDS, string>;
  return { text: text.stdout, json: JSON.parse(json.stdout) as RiskJson, shown, urls: [text.urls, json.urls] };
}

test("non_transferable 1 says yes and 0 says no in both outputs", async (t) => {
  for (const [raw, word, value] of [["1", "yes", true], ["0", "no", false], [1, "yes", true], [0, "no", false]] as const) {
    const { shown, json } = await both(t, { ...QUIET, non_transferable: raw });
    assert.equal(shown.nonTransferable, word, JSON.stringify(raw));
    assert.deepEqual(json.transfers.nonTransferable, { status: "observed", field: "non_transferable", value, raw });
  }
});

test("a fee and a hook are stated as GoPlus reports them, and only an observed absence reads as none", async (t) => {
  const absent = await both(t, QUIET);
  assert.deepEqual(absent.shown, { nonTransferable: "no", transferFee: "none", transferHook: "none" });
  assert.deepEqual(absent.json.transfers, {
    source: "goplus",
    nonTransferable: { status: "observed", field: "non_transferable", value: false, raw: "0" },
    transferFee: { status: "observed", field: "transfer_fee", value: { kind: "none" }, raw: {} },
    transferHook: { status: "observed", field: "transfer_hook", value: "none", raw: [] },
  });

  const hook = [{ synthetic: true }];
  const present = await both(t, { non_transferable: "1", transfer_fee: FEE, transfer_hook: hook });
  assert.deepEqual(present.shown, { nonTransferable: "yes", transferFee: "configured, rate not verified", transferHook: "present" });
  assert.deepEqual(present.json.transfers, {
    source: "goplus",
    nonTransferable: { status: "observed", field: "non_transferable", value: true, raw: "1" },
    // The rate keeps GoPlus's own text and the largest u64 cap stays exact.
    transferFee: {
      status: "observed", field: "transfer_fee", raw: FEE,
      value: { kind: "configured", feeRate: "0.0269", maximumFee: "18446744073709551615" },
    },
    transferHook: { status: "observed", field: "transfer_hook", value: "present", raw: hook },
  });
});

test("a configured fee of zero is never shown as no fee, and no fee gets a unit", async (t) => {
  for (const rate of ["0", "0.0269", "1", "269"]) {
    const { shown, json } = await both(t, { ...QUIET, transfer_fee: { current_fee_rate: { fee_rate: rate } } });
    assert.equal(shown.transferFee, "configured, rate not verified", rate);
    assert.doesNotMatch(shown.transferFee, /[0-9%]|bps|percent|none/i);
    // A cap that GoPlus did not send is null, never 0.
    assert.deepEqual(json.transfers.transferFee.value, { kind: "configured", feeRate: rate, maximumFee: null });
  }
});

test("a missing or null field is unknown in both outputs, never no or none", async (t) => {
  for (const key of KEYS) {
    const { [FIELDS[key]]: _dropped, ...without } = QUIET as Fields;
    for (const fields of [without, { ...without, [FIELDS[key]]: null }]) {
      const { shown, json } = await both(t, fields);
      assert.equal(shown[key], "unknown (not reported)", key);
      assert.deepEqual(json.transfers[key], { status: "unknown", field: FIELDS[key], reason: "field-missing" });
      // The gap stays with its own field: the other two are still observed.
      for (const other of KEYS) if (other !== key) assert.equal(json.transfers[other].status, "observed", key + " " + other);
    }
  }
  const empty = await both(t, {});
  assert.deepEqual(new Set(Object.values(empty.shown)), new Set(["unknown (not reported)"]));
});

test("an unreadable value is unknown and never reaches the terminal", async (t) => {
  const unreadable: Record<keyof typeof FIELDS, unknown[]> = {
    nonTransferable: ["", " 1", "01", "2", "true", true, false, 2, -1, [], ["1"], {}, "\u001b[2K0", "\u202e0"],
    transferFee: [[], "0", 0, false, { current_fee_rate: {} }, { current_fee_rate: null }, { scheduled_fee_rate: [] },
      { current_fee_rate: { fee_rate: 0.0269 } }, { current_fee_rate: { fee_rate: "1e-2" } }, { current_fee_rate: { fee_rate: "0\u001b[2K" } }],
    transferHook: [{}, "", "none", 0, false, { length: 0 }, "\u001b[2K"],
  };
  for (const key of KEYS) {
    for (const raw of unreadable[key]) {
      const { shown, json, text } = await both(t, { ...QUIET, [FIELDS[key]]: raw });
      assert.equal(shown[key], "unknown (reported, but not readable)", key + " " + JSON.stringify(raw));
      assert.deepEqual(json.transfers[key], { status: "unknown", field: FIELDS[key], reason: "ambiguous" });
      assert.doesNotMatch(text, /[\u001b\u202e]/);
    }
  }
});

test("the factor list is the same whatever the transfer report says", async (t) => {
  const authorities = ["mint-authority", "freeze-authority", "close-authority", "balance-authority"];
  const cases: [Fields, string[]][] = [
    [{}, [...authorities, "provider-trust"]],
    [{ ...QUIET, trusted_token: 1 }, authorities],
    [{ non_transferable: "1", default_account_state: "2" }, [...authorities, "provider-trust"]],
    [{ non_transferable: "1", transfer_fee: FEE, transfer_hook: [{}] }, [...authorities, "transfer-fee", "transfer-hook", "provider-trust"]],
    [{ transfer_fee: null, transfer_hook: "x", mintable: { status: "1" } }, [...authorities, "provider-trust"]],
  ];
  for (const [fields, ids] of cases) {
    const { json } = await both(t, fields);
    assert.deepEqual(Object.keys(json), ["security", "factors", "transfers"]);
    assert.deepEqual(json.factors.map((factor) => factor.id), ids);
    const security = await new GoPlusVenue({ fetch: async () => Response.json(envelope(fields)) }).tokenSecurity(MINT);
    assert.deepEqual(json.factors, securityFactors(security!));
  }
});

test("the whole text keeps its old lines around the transfer report", async (t) => {
  const { text } = await both(t, {
    ...QUIET, metadata: { name: "Synthetic", symbol: "SYNTH" }, holder_count: "57998", trusted_token: 1, default_account_state: "2",
    mintable: { status: "0", authority: [] }, freezable: { status: "1", authority: [] },
    closable: { status: "0", authority: [] }, balance_mutable_authority: { status: "0", authority: [] },
  });
  assert.equal(text, [
    "mint       " + MINT,
    "token      SYNTH / Synthetic",
    "holders    57,998",
    "trusted    yes",
    "",
    HEADING,
    "  non-transferable  no",
    "  transfer fee      none",
    "  transfer hook     none",
    "",
    "factors (worst first)",
    "  !!  90%  Freeze authority",
    "        Freeze authority is active (address unknown)",
    "       0%  Mint authority",
    "        Mint authority is revoked",
    "       0%  Account close authority",
    "        Account close authority is revoked",
    "       0%  Balance mutation authority",
    "        Balance mutation authority is revoked",
    "",
  ].join("\n"));
  assert.equal(withoutAssurance(text), text, "no assurance wording");
});

test("default_account_state is not shown, whatever its code", async (t) => {
  const plain = await both(t, QUIET);
  for (const code of ["0", "1", "2"]) {
    const { text, json } = await both(t, { ...QUIET, default_account_state: code, default_account_state_upgradable: { status: "1" } });
    assert.equal(text, plain.text);
    assert.deepEqual(json.transfers, plain.json.transfers);
  }
});

test("each run sends exactly one request, for the security record", async (t) => {
  for (const fields of [{}, QUIET, { non_transferable: "1", transfer_fee: FEE, transfer_hook: [{}] }]) {
    assert.deepEqual((await both(t, fields)).urls, [[URL_READ], [URL_READ]]);
  }
});

test("no record or a refusal prints no transfer report at all", async (t) => {
  for (const json of [false, true]) {
    const missing = await run(t, { code: 1, message: "ok", result: {} }, json);
    assert.deepEqual([missing.exit, missing.stdout, missing.urls.length], ["exit:1", "", 1]);
    assert.equal(missing.stderr, "no security record for " + MINT + "\n");
    const refused = await run(t, { code: 4029, message: "synthetic limit", result: null }, json);
    assert.match(refused.exit ?? "", /rate-limited \(code 4029\)/);
    assert.deepEqual([refused.stdout, refused.urls.length], ["", 1]);
  }
});

test("the report comes from the record alone, with or without factors", async () => {
  const security = await new GoPlusVenue({ fetch: async () => Response.json({ result: { [MINT]: { non_transferable: "1" } } }) }).tokenSecurity(MINT);
  const text = renderRisk(security!, []);
  assert.match(text, /^ {2}non-transferable {2}yes$/m);
  assert.match(text, /^ {2}transfer fee {6}unknown \(not reported\)$/m);
  assert.ok(text.endsWith("\n\nno risk factors reported"));
  // A record that is not an object is a failed read. It prints as unavailable, never as an absence.
  const broken = renderRisk({ ...security!, raw: "synthetic" as unknown as TokenSecurity["raw"] }, []);
  for (const key of KEYS) assert.ok(broken.includes("  " + LABELS[key].padEnd(18) + "unavailable (source-error)\n"), key);
});
