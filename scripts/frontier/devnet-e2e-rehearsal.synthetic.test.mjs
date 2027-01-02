/**
 * Offline tests for the capped-wallet devnet rehearsal scaffold, scripts/frontier/devnet-e2e-rehearsal.mjs
 * (queue item devnet-02b-tests; round-2 OD-2 of BLOOM #120; spec docs/bark/backend/DEVNET-E2E-REHEARSAL.md
 * section 7). Written in a session separate from the script's implementer. The money checks (debit,
 * budget, floor, cap and close-out arithmetic) compute their expected values here, from the owner
 * limits, not from the script (owner decisions 8 Dec 2026 R6-R11).
 *
 * No test touches a network. In this process `fetch` is replaced by a fake devnet RPC that answers
 * read methods only; the one child process gets a `fetch` that refuses. Every file lives in a temporary
 * folder outside every repository. Nothing is signed or sent, and no key file is read: no test sets
 * BARK_DEVNET_KEYPAIR, so the pinned signer refuses before it opens anything.
 *
 * The last section (disposable wallet, 1 Jan 2027) is the exception, and it was written with the code it tests. Its
 * child processes set BARK_DEVNET_KEYPAIR to a text file. They sign offline with a public test key; the devnet is a fake.
 *
 * Steps the scaffold only describes (L3, D5-D11) end blocked today; those tests assert the fail-closed
 * refusal. Records that a step "passed" when it cannot pass today are seeded test fixtures, labelled as
 * such, used only to reach later guards. Same-model AI tests; not an independent or human audit.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// Devnet mode needs the devnet frontier profile. @bark/frontier-gates/profile reads it once, when the
// script first imports it (lazily), so it is fixed here before the script is loaded.
process.env.BARK_FRONTIER_PROFILE = "devnet";
const {
  APPROVED_ADDRESS, APPROVED_PLAN_SHA256, ENDPOINT, LIMITS, PRIORITY_PLUS_TIP, STEPS, Stop, checkEnvironment, checkEvidenceDirectory,
  checkInvokedPrograms, checkKeypairLocation, checkMessage, checkPrograms, checkSpend, inspectMessage, insideGitWorktree,
  loadPlan, main, recoveryVerdict, sendBlockers, summaryOutcome, validatePlan, worstCaseDebit,
} = await import("./devnet-e2e-rehearsal.mjs");

const repo = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const SCRIPT = fileURLToPath(new URL("./devnet-e2e-rehearsal.mjs", import.meta.url));
const SOURCE = readFileSync(SCRIPT, "utf8");

// ---- Facts written down here, independently of the script ----

const SOL = 1_000_000_000n;
const DEVNET_RPC = "https://api.devnet.solana.com";
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET_GENESIS = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const READ_ONLY = ["getGenesisHash", "getSlot", "getBalance", "getAccountInfo"];
// Spec section 5, S2: System, SPL Token, Token-2022, Associated Token and Compute Budget, plus the venue's two.
const STANDARD_PROGRAMS = [
  "11111111111111111111111111111111", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "ComputeBudget111111111111111111111111111111",
];
const VENUE_PROGRAMS = {
  "meteora-dbc-damm-v2": ["dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG"],
  "raydium-launchlab": ["DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6", "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb"],
};
// A non-upgradeable loader owner, so the fake RPC needs no programdata account.
const LOADER = "BPFLoader2111111111111111111111111111111111";
const RUN = "devnet-e2e-20261212T0930Z";
const STANDING = [/no reviewed devnet transaction signer/, /no reviewed message builder for the launch venue/];
const RECORD_FILES = Object.freeze({
  D0: "D0-preflight", D1: "D1-r1-smoke", D2: "D2-wallet-fence", D3: "D3-venue-idl", D4: "D4-program-drift",
  D5: "D5-launch", D6: "D6-buy", D7: "D7-sell", D8: "D8-migrate", D9: "D9-receipt", D10: "D10-claim",
  D11: "D11-recovery-drill",
});
const DEVNET_STEPS = Object.keys(RECORD_FILES);

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const executable = id => Buffer.from("synthetic executable bytes for " + id, "utf8");

// ---- Temporary folders, outside every repository ----

const root = realpathSync(mkdtempSync(join(tmpdir(), "bark-devnet-e2e-test-")));
after(() => rmSync(root, { recursive: true, force: true }));
let folders = 0;
function folder(name) {
  const path = join(root, String(++folders).padStart(3, "0") + "-" + name);
  mkdirSync(path, { recursive: true });
  return path;
}
// The PATH the script hands its children: an empty folder, so no tool (git, npm) can run.
const emptyBin = folder("empty-path");

// ---- A base58 codec and a message builder of the tests' own ----

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58encode(bytes) {
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let text = "";
  for (; value > 0n; value /= 58n) text = ALPHABET[Number(value % 58n)] + text;
  for (const byte of bytes) { if (byte !== 0) break; text = "1" + text; }
  return text;
}
function b58decode(text) {
  let value = 0n;
  for (const char of text) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error("not base58");
    value = value * 58n + BigInt(index);
  }
  const bytes = [];
  for (; value > 0n; value /= 256n) bytes.unshift(Number(value % 256n));
  for (const char of text) { if (char !== "1") break; bytes.unshift(0); }
  return Uint8Array.from(bytes);
}
const account = fill => b58encode(Buffer.alloc(32, fill));
function compactU16(value) {
  const out = [];
  for (;;) {
    const low = value & 0x7f;
    value >>= 7;
    if (value === 0) return [...out, low];
    out.push(low | 0x80);
  }
}
/** A legacy (or v0) message: header, static accounts, blockhash, instructions (and, for v0, no lookups). */
function message({ v0 = false, version = 0x80, required, accounts, instructions, trailing = [] }) {
  const bytes = [...(v0 ? [version] : []), required, 0, accounts.length - required, ...compactU16(accounts.length)];
  for (const address of accounts) {
    const raw = b58decode(address);
    assert.equal(raw.length, 32, "test fixture account must be 32 bytes");
    bytes.push(...raw);
  }
  bytes.push(...Buffer.alloc(32, 7), ...compactU16(instructions.length));
  for (const { program, keys = [], data = [] } of instructions)
    bytes.push(program, ...compactU16(keys.length), ...keys, ...compactU16(data.length), ...data);
  if (v0) bytes.push(...compactU16(0));
  return Uint8Array.from([...bytes, ...trailing]);
}

// ---- Plan fixtures ----

const programRow = id => ({ id, owner: LOADER, programDataSlot: null, executableSha256: digest(executable(id)) });
const tx = (amount, networkFee = 5_000, priorityFee = 10_000, rent = 0) =>
  ({ amountLamports: amount, networkFeeLamports: networkFee, priorityFeeLamports: priorityFee, rentLamports: rent });
/** A plan inside every owner limit: floor 2 SOL, run total 1.5 SOL, 0% Bark fee. */
function planJson({ venue = "raydium-launchlab", graduation = null } = {}) {
  const steps = {
    launch: { budgetLamports: 400_000_000, transactions: [tx(300_000_000, 5_000, 10_000, 2_039_280)] },
    buy: { budgetLamports: 300_000_000, transactions: [tx(200_000_000, 5_000, 10_000, 2_039_280)] },
    sell: { budgetLamports: 50_000_000, transactions: [tx(0)] },
    "recovery-drill": { budgetLamports: 200_000_000, transactions: [tx(50_000_000), tx(50_000_000)] },
  };
  if (graduation !== null) steps.migrate = { budgetLamports: 500_000_000, transactions: [tx(450_000_000)] };
  return {
    schema: "bark.devnet-e2e-plan.v1", feeConfig: { barkFeeBps: 0 }, floorLamports: 2_000_000_000,
    runTotalLamports: 1_500_000_000, venue: { name: venue, legalConfirmation: null },
    graduation: graduation === null ? null : { scaledQuoteTargetLamports: graduation },
    programs: [...STANDARD_PROGRAMS, ...VENUE_PROGRAMS[venue]].map(programRow), steps,
  };
}
// Independent arithmetic for the fixture: amount + network fee + priority fee + rent (spec 4.2).
const LAUNCH_WORST = 300_000_000n + 5_000n + 10_000n + 2_039_280n;
const DRILL_WORST = 2n * (50_000_000n + 5_000n + 10_000n);

function stops(fn, id, stopClass) {
  let caught;
  try { fn(); } catch (error) { caught = error; }
  assert.ok(caught instanceof Stop, "expected hard stop " + id + ", got " + (caught?.name ?? "no error"));
  assert.equal(caught.id, id, caught.message);
  if (stopClass !== undefined) assert.equal(caught.stopClass, stopClass);
  return caught;
}
function refusesPlan(mutate, id, stopClass, options) {
  const json = planJson(options);
  mutate(json);
  return stops(() => validatePlan(json), id, stopClass);
}

// ---- A fake devnet RPC and an in-process runner ----

function fakeDevnet({ genesis = DEVNET_GENESIS, balance = 5n * SOL, programs = {}, down = false, failBalance = false } = {}) {
  const calls = [];
  async function fetch(url, init = {}) {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), method: body.method, redirect: init.redirect, verb: init.method });
    if (down) throw new TypeError("synthetic: network down");
    const answer = payload => ({ status: 200, ok: true, json: async () => ({ jsonrpc: "2.0", id: body.id, ...payload }) });
    const slotted = value => answer({ result: { context: { slot: 4242 }, value } });
    if (body.method === "getGenesisHash") return answer({ result: genesis });
    if (body.method === "getSlot") return answer({ result: 4242 });
    if (body.method === "getBalance")
      return failBalance ? answer({ error: { code: -32000, message: "synthetic" } }) : slotted(Number(balance));
    if (body.method === "getAccountInfo") {
      const id = body.params[0];
      if (programs[id] === null) return slotted(null);
      const bytes = programs[id]?.bytes ?? executable(id);
      return slotted({ owner: programs[id]?.owner ?? LOADER, executable: true, lamports: 1, data: [bytes.toString("base64"), "base64"] });
    }
    throw new Error("synthetic devnet RPC: " + body.method + " is not a read method");
  }
  return { calls, fetch };
}

/** Runs main() with a fake devnet; every RPC call it made must be a read on the fixed endpoint. */
async function run(argv, { environment = {}, devnet = fakeDevnet() } = {}) {
  const out = [], err = [];
  const saved = { fetch: globalThis.fetch, log: console.log, error: console.error };
  globalThis.fetch = devnet.fetch;
  console.log = (...parts) => out.push(parts.join(" "));
  console.error = (...parts) => err.push(parts.join(" "));
  let code;
  try { code = await main(argv, Object.freeze({ path: emptyBin, ...environment })); }
  finally {
    globalThis.fetch = saved.fetch;
    console.log = saved.log;
    console.error = saved.error;
  }
  for (const call of devnet.calls) {
    assert.equal(call.url, DEVNET_RPC);
    assert.equal(call.redirect, "error");
    assert.equal(call.verb, "POST");
    assert.ok(READ_ONLY.includes(call.method), "RPC method outside the read-only list: " + call.method);
  }
  return { code, out: out.join("\n"), err: err.join("\n"), calls: devnet.calls };
}

function scenario(name, { plan = planJson(), raw } = {}) {
  const base = folder(name);
  const planPath = join(base, "plan.json");
  writeFileSync(planPath, raw ?? JSON.stringify(plan, null, 2) + "\n");
  const evidence = join(base, "evidence", RUN);
  return {
    base, plan, planPath, evidence, planSha256: digest(readFileSync(planPath)),
    args: (...extra) => ["--target", "devnet", "--plan", planPath, "--run-id", RUN, "--evidence-dir", evidence, ...extra],
  };
}
const files = dir => existsSync(dir) ? readdirSync(dir).sort() : [];
const record = (dir, name) => JSON.parse(readFileSync(join(dir, name), "utf8"));
const summaryOf = s => record(s.evidence, "summary.devnet.json");
const throughStep = (last, status = "passed") =>
  Object.fromEntries(DEVNET_STEPS.slice(0, DEVNET_STEPS.indexOf(last) + 1).map(id => [id, status]));

/** Test fixtures standing in for earlier records of this run id. They are not evidence. */
function seed(s, statuses, extra = {}) {
  mkdirSync(s.evidence, { recursive: true, mode: 0o700 });
  for (const [id, status] of Object.entries(statuses)) {
    const body = { step: id, status, runId: RUN, planSha256: s.planSha256, mode: "dry-run", synthetic: true,
      label: "test fixture: seeded record, not evidence" };
    if (id === "D0") Object.assign(body, { openingBalanceLamports: "5000000000",
      programs: s.plan.programs.map(row => ({ ...row, status: "observed" })) });
    Object.assign(body, extra[id] ?? {});
    writeFileSync(join(s.evidence, RECORD_FILES[id] + ".devnet.json"), JSON.stringify(body) + "\n", { mode: 0o600, flag: "wx" });
  }
}

function assertNotPassed(summary, code) {
  assert.notEqual(summary.status, "passed");
  assert.notEqual(code, 0);
  assert.equal(summary.exitCode, code, "the summary records the process exit code");
}

// =====================================================================================
// Refusals that need no network (spec section 7)
// =====================================================================================

test("precondition: the temporary folder is outside every Git worktree", () => {
  assert.equal(insideGitWorktree(root), false, "os.tmpdir() lies inside a Git worktree; these tests need it outside");
  assert.equal(insideGitWorktree(repo), true);
});

test("W6 S9: BARK_MAINNET_READ set to anything but empty or 0 stops the rehearsal", () => {
  for (const value of ["1", "true", "yes", "0x1", " ", "00"])
    stops(() => checkEnvironment({ mainnetRead: value }), "S9", "boundary");
  for (const value of [undefined, "", "0"]) checkEnvironment({ mainnetRead: value });
  // S9 wins over S1 when both are set.
  stops(() => checkEnvironment({ mainnetRead: "1", rpcUrl: DEVNET_RPC }), "S9", "boundary");
});

test("W6 S1: an RPC override variable stops the rehearsal, even when it is empty or names devnet", () => {
  for (const value of ["", DEVNET_RPC, "http://127.0.0.1:8899"]) {
    stops(() => checkEnvironment({ rpcUrl: value }), "S1", "boundary");
    stops(() => checkEnvironment({ devnetRpc: value }), "S1", "boundary");
  }
  checkEnvironment({});
});

test("S10: the evidence directory must be absolute, normalised and outside every repository", () => {
  const outside = folder("evidence-outside");
  checkEvidenceDirectory(join(outside, "devnet-e2e", RUN));
  for (const refused of [
    "relative/evidence", join(repo, "evidence"), join(repo, "docs", "not-yet", "made"),
    outside + "/", join(outside, "a") + "/../b", outside + "//x",
  ]) stops(() => checkEvidenceDirectory(refused), "S10", "process");
  // Another Git worktree on the host (a `.git` folder, or the `.git` file a linked worktree has).
  const clone = folder("other-clone");
  mkdirSync(join(clone, ".git"));
  stops(() => checkEvidenceDirectory(join(clone, "evidence", RUN)), "S10", "process");
  const linked = folder("linked-worktree");
  writeFileSync(join(linked, ".git"), "gitdir: /nowhere\n");
  stops(() => checkEvidenceDirectory(join(linked, "deep", "evidence")), "S10", "process");
  // A symlink that leads into the repository is followed, not trusted by its spelling.
  const links = folder("links");
  symlinkSync(repo, join(links, "into-repo"));
  stops(() => checkEvidenceDirectory(join(links, "into-repo", "evidence")), "S10", "process");
});

test("spec 4.3 (W2 boundary): the keypair path must be absolute and outside every Git worktree, and is never reported", () => {
  const outside = folder("keypair-outside");
  checkKeypairLocation(join(outside, "devnet.json"));
  const clone = folder("keypair-clone");
  mkdirSync(join(clone, ".git"));
  for (const refused of ["devnet.json", "./wallet/devnet.json", join(repo, "devnet.json"), join(repo, "scripts", "devnet.json"),
    join(clone, "devnet.json"), outside + "/x/../devnet.json", outside + "//devnet.json"]) {
    const stop = stops(() => checkKeypairLocation(refused), "W2", "boundary");
    assert.ok(!stop.message.includes(refused) && !stop.message.includes("devnet.json"), "the refusal names the path");
    assert.deepEqual(stop.facts, {});
  }
});

// =====================================================================================
// Plan validation (S2, S6, S7, S11, S12)
// =====================================================================================

test("plan: the fixture inside every owner limit is accepted with independently computed worst cases", () => {
  const plan = validatePlan(planJson());
  assert.equal(plan.floor, 2n * SOL);
  assert.equal(plan.runTotal, 3n * SOL / 2n);
  assert.deepEqual(plan.venue, { name: "raydium-launchlab", legalConfirmation: null });
  assert.equal(plan.graduation, null);
  assert.deepEqual(Object.keys(plan.steps), ["launch", "buy", "sell", "recovery-drill"]);
  assert.equal(plan.steps.launch.budget, 400_000_000n);
  assert.equal(plan.steps.launch.worstCase, LAUNCH_WORST);
  assert.equal(plan.steps.launch.transactions[0].worstCase, LAUNCH_WORST);
  assert.equal(plan.steps.sell.worstCase, 15_000n);
  assert.equal(plan.steps["recovery-drill"].worstCase, DRILL_WORST);
  assert.deepEqual(plan.programs.map(row => row.id), [...STANDARD_PROGRAMS, ...VENUE_PROGRAMS["raydium-launchlab"]]);
  assert.deepEqual(plan.programs.map(row => row.name), ["System", "SPL Token", "SPL Token-2022", "Associated Token",
    "Compute Budget", "Raydium LaunchLab", "Raydium CPMM"]);

  const scaled = validatePlan(planJson({ venue: "meteora-dbc-damm-v2", graduation: 500_000_000 }));
  assert.deepEqual(scaled.graduation, { scaledQuoteTarget: 500_000_000n, label: "devnet-scaled: not Config A" });
  assert.equal(scaled.steps.migrate.worstCase, 450_015_000n);
});

test("S7: a plan without a floor, or with a floor below 2 SOL, is refused", () => {
  refusesPlan(json => { delete json.floorLamports; }, "S7", "process");
  refusesPlan(json => { json.floorLamports = 1_999_999_999; }, "S7", "process");
  refusesPlan(json => { json.floorLamports = 0; }, "S7", "process");
  // A floor that is not whole lamports is refused as a malformed amount.
  for (const value of [null, "2000000000", 2_000_000_000.5, -1, 2 ** 53]) refusesPlan(json => { json.floorLamports = value; }, "S6", "process");
  assert.equal(validatePlan({ ...planJson(), floorLamports: 2_000_000_000 }).floor, 2n * SOL);
  assert.equal(validatePlan({ ...planJson(), floorLamports: 3_000_000_000 }).floor, 3n * SOL);
});

test("S11: the fee configuration must be the approved 0% Bark fee", () => {
  for (const value of [1, 68, "0", null, false, 0.5]) refusesPlan(json => { json.feeConfig.barkFeeBps = value; }, "S11", "evidence");
  refusesPlan(json => { json.feeConfig = {}; }, "S11", "evidence");
  refusesPlan(json => { json.feeConfig = { barkFeeBps: 0, creatorFeeBps: 20 }; }, "S6", "process");
  refusesPlan(json => { delete json.feeConfig; }, "S6", "process");
});

test("S6: the run total must be above 0 and at most 1.5 SOL", () => {
  refusesPlan(json => { json.runTotalLamports = 0; }, "S6", "process");
  refusesPlan(json => { json.runTotalLamports = 1_500_000_001; }, "S6", "process");
  refusesPlan(json => { delete json.runTotalLamports; }, "S6", "process");
  assert.equal(validatePlan({ ...planJson(), runTotalLamports: 1_500_000_000 }).runTotal, 1_500_000_000n);
});

test("S6: the per-transaction limit of 0.5 SOL counts amount, network fee, priority fee and rent", () => {
  // The sell step gets a 0.6 SOL budget (0.4 + 0.3 + 0.6 + 0.2 = 1.5 SOL, exactly the run total), so a
  // transaction just over 0.5 SOL still fits its step budget and only the per-transaction limit can refuse it.
  const budget = 600_000_000;
  const at = (...rows) => json => { json.steps.sell = { budgetLamports: budget, transactions: rows }; };
  const overOne = row => assert.match(refusesPlan(at(row), "S6", "process").message, /for one transaction/);
  const accepted = validatePlan((p => (at(tx(499_985_000))(p), p))(planJson()));
  assert.equal(accepted.steps.sell.worstCase, 500_000_000n);
  assert.equal(accepted.steps.sell.budget, 600_000_000n);
  overOne(tx(499_985_001));
  // Each debit term on its own pushes the same transaction one lamport over the limit.
  overOne(tx(500_000_000, 1, 0, 0));
  overOne(tx(500_000_000, 0, 1, 0));
  overOne(tx(500_000_000, 0, 0, 1));
  overOne(tx(500_000_001, 0, 0, 0));
  // The limit is per transaction: a later transaction over it is refused even when an earlier one is not.
  assert.match(refusesPlan(at(tx(0, 0, 0, 0), tx(500_000_001, 0, 0, 0)), "S6", "process").message, /transactions\[1\].*for one transaction/);
  // One transaction, a 1-lamport step budget: the budget refuses, not the per-transaction limit.
  assert.match(refusesPlan(json => { json.steps.sell = { budgetLamports: 1, transactions: [tx(250_000_000, 0, 0, 0)] }; }, "S6", "process").message,
    /more than its budget/);
  // Two transactions that are each inside the limit may not add up past the step budget.
  assert.match(refusesPlan(at(tx(300_000_000, 0, 0, 0), tx(300_000_001, 0, 0, 0)), "S6", "process").message, /more than its budget/);
  assert.equal(validatePlan((p => (at(tx(300_000_000, 0, 0, 0), tx(300_000_000, 0, 0, 0))(p), p))(planJson())).steps.sell.worstCase,
    600_000_000n);
});

test("S6: a step's worst case must fit its budget, and the budgets must fit the run total", () => {
  refusesPlan(json => { json.steps.launch.budgetLamports = Number(LAUNCH_WORST) - 1; }, "S6", "process");
  assert.equal(validatePlan((p => (p.steps.launch.budgetLamports = Number(LAUNCH_WORST), p))(planJson())).steps.launch.budget, LAUNCH_WORST);
  refusesPlan(json => { json.steps["recovery-drill"].transactions.push(tx(100_000_000)); }, "S6", "process");
  // Budgets 0.4 + 0.3 + 0.05 + 0.2 = 0.95 SOL; raise one so the sum is 1 lamport over the run total.
  refusesPlan(json => { json.steps.buy.budgetLamports += 550_000_001; }, "S6", "process");
  assert.ok(validatePlan((p => (p.steps.buy.budgetLamports += 550_000_000, p))(planJson())));
  refusesPlan(json => { json.runTotalLamports = 949_999_999; }, "S6", "process");
});

test("S6: amounts must be whole, non-negative, safe-integer lamports", () => {
  for (const field of ["amountLamports", "networkFeeLamports", "priorityFeeLamports", "rentLamports"])
    for (const value of [-1, 0.5, "1", null, 2 ** 53, undefined])
      refusesPlan(json => { json.steps.buy.transactions[0][field] = value; }, "S6", "process");
  refusesPlan(json => { json.steps.buy.budgetLamports = -1; }, "S6", "process");
});

test("S6: transactions per step are 1 to 16, steps are exactly the planned ones, and no field is unknown", () => {
  refusesPlan(json => { json.steps.sell.transactions = []; }, "S6", "process");
  refusesPlan(json => { json.steps.sell.transactions = Array.from({ length: 17 }, () => tx(0, 0, 0, 0)); }, "S6", "process");
  assert.ok(validatePlan((p => (p.steps.sell.transactions = Array.from({ length: 16 }, () => tx(0, 0, 0, 0)), p))(planJson())));
  refusesPlan(json => { delete json.steps.buy; }, "S6", "process");
  refusesPlan(json => { json.steps.claim = json.steps.sell; }, "S6", "process"); // D10 sends nothing: there is no claim step
  refusesPlan(json => { json.steps.migrate = json.steps.sell; }, "S6", "process"); // migrate needs a graduation target
  refusesPlan(json => { delete json.steps.migrate; }, "S6", "process", { graduation: 500_000_000 });
  refusesPlan(json => { json.extra = true; }, "S6", "process");
  refusesPlan(json => { json.steps.buy.transactions[0].tipLamports = 0; }, "S6", "process");
  refusesPlan(json => { json.schema = "bark.devnet-e2e-plan.v2"; }, "S6", "process");
  stops(() => validatePlan(null), "S6", "process");
  stops(() => validatePlan([]), "S6", "process");
});

test("S6: a devnet-scaled graduation target must be above 0 and at most 0.5 SOL; it is never implied", () => {
  refusesPlan(json => { json.graduation.scaledQuoteTargetLamports = 500_000_001; }, "S6", "process", { graduation: 500_000_000 });
  refusesPlan(json => { json.graduation.scaledQuoteTargetLamports = 0; }, "S6", "process", { graduation: 500_000_000 });
  refusesPlan(json => { delete json.graduation; }, "S6", "process"); // absent is not the same as null
  refusesPlan(json => { json.graduation.configA = true; }, "S6", "process", { graduation: 1 });
});

test("S2: the program allowlist is exactly the five standard programs plus the named venue's two", () => {
  refusesPlan(json => { json.venue.name = "pump-fun"; }, "S2", "boundary");
  refusesPlan(json => { json.venue.name = ["raydium-launchlab"]; }, "S2", "boundary"); // round-2 finding: array name
  refusesPlan(json => { json.venue.name = "toString"; }, "S2", "boundary");
  refusesPlan(json => { delete json.programs; }, "S2", "boundary");
  refusesPlan(json => { json.programs.pop(); }, "S2", "boundary");
  refusesPlan(json => { json.programs[6] = json.programs[0]; }, "S2", "boundary");
  refusesPlan(json => { json.programs.push(programRow(account(5))); }, "S2", "boundary");
  refusesPlan(json => { json.programs[0] = { ...json.programs[0], id: [json.programs[0].id] }; }, "S2", "boundary");
  // The other venue's programs are not admitted for this venue.
  refusesPlan(json => { json.programs.splice(5, 2, ...VENUE_PROGRAMS["meteora-dbc-damm-v2"].map(programRow)); }, "S2", "boundary");
  refusesPlan(json => { json.programs[1].owner = "not base58 0OIl"; }, "S2", "boundary");
  refusesPlan(json => { json.programs[1].executableSha256 = "A".repeat(64); }, "S2", "boundary");
  refusesPlan(json => { json.programs[1].executableSha256 = "a".repeat(63); }, "S2", "boundary");
  refusesPlan(json => { json.programs[1].programDataSlot = -1; }, "S2", "boundary");
  refusesPlan(json => { json.programs[1].programDataSlot = 1.5; }, "S2", "boundary");
  refusesPlan(json => { json.programs[1].programDataSlot = "7"; }, "S2", "boundary");
  assert.equal(validatePlan((p => (p.programs[1].programDataSlot = 7, p))(planJson())).programs[1].programDataSlot, 7);
});

test("S12: a legal confirmation, when given, needs a source and a YYYY-MM-DD date", () => {
  const venue = "meteora-dbc-damm-v2";
  refusesPlan(json => { json.venue.legalConfirmation = { source: "", date: "2026-12-10" }; }, "S12", "decision", { venue });
  refusesPlan(json => { json.venue.legalConfirmation = { source: "  ", date: "2026-12-10" }; }, "S12", "decision", { venue });
  refusesPlan(json => { json.venue.legalConfirmation = { source: "legal", date: "10 Dec 2026" }; }, "S12", "decision", { venue });
  refusesPlan(json => { json.venue.legalConfirmation = { source: "legal" }; }, "S12", "decision", { venue });
  refusesPlan(json => { json.venue.legalConfirmation = { source: "legal", date: "2026-12-10", by: "x" }; }, "S6", "process", { venue });
  const json = planJson({ venue });
  json.venue.legalConfirmation = { source: "legal team note", date: "2026-12-10" };
  assert.deepEqual(validatePlan(json).venue.legalConfirmation, { source: "legal team note", date: "2026-12-10" });
});

test("plan file: the digest binds the exact bytes, and no plan is approved today", () => {
  const dir = folder("plan-file");
  const path = join(dir, "plan.json");
  const text = JSON.stringify(planJson(), null, 2) + "\n";
  writeFileSync(path, text);
  const plan = loadPlan(path);
  assert.equal(plan.sha256, digest(Buffer.from(text, "utf8")));
  assert.equal(plan.approved, false);
  // The same plan with different whitespace is a different file and a different digest.
  writeFileSync(path, JSON.stringify(planJson()));
  assert.notEqual(loadPlan(path).sha256, plan.sha256);
  writeFileSync(path, "{ not json");
  stops(() => loadPlan(path), "S6", "process");
  stops(() => loadPlan(join(dir, "missing.json")), "S6", "process");
  // Setting the approved digest is the recorded go-ahead (docs/frontier/R1-DEVNET-FLOW.md); it is a
  // lowercase SHA-256 or null. Today it is null, so `--send` is refused by digest as well.
  assert.ok(APPROVED_PLAN_SHA256 === null || /^[0-9a-f]{64}$/.test(APPROVED_PLAN_SHA256));
  assert.equal(APPROVED_PLAN_SHA256, null, "an approved plan digest needs its own reviewed PR and Charlie's sign-off");
});

// =====================================================================================
// R6-R11 money checks, written independently of the implementer
// =====================================================================================

test("R6-R11: the owner limits, the pinned wallet and the endpoint are the decided values", () => {
  // 6 Dec #3 (cap 10 SOL), 8 Dec R1 (run <= 1.5 SOL, transaction <= 0.5 SOL, floor 2 SOL),
  // R4 (scaled target <= 0.5 SOL), 7 Dec 23:15 Q13 a and R2 (0% Bark fees).
  assert.deepEqual({ ...LIMITS }, { balanceCap: 10n * SOL, floorMin: 2n * SOL, runTotalMax: 3n * SOL / 2n,
    transactionMax: SOL / 2n, scaledTargetMax: SOL / 2n, barkFeeBps: 0 });
  assert.ok(Object.isFrozen(LIMITS));
  // The full address, not a prefix/suffix match (spec W2, OD10).
  assert.equal(APPROVED_ADDRESS, "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv");
  assert.equal(b58decode(APPROVED_ADDRESS).length, 32);
  assert.ok(APPROVED_ADDRESS.startsWith("FFJ3") && APPROVED_ADDRESS.endsWith("pv"));
  assert.equal(ENDPOINT, DEVNET_RPC);
});

test("R6-R11: worst-case debit is the exact sum of amount, network fee, priority fee and rent", () => {
  assert.equal(worstCaseDebit({ amount: 300_000_000n, networkFee: 5_000n, priorityFee: 10_000n, rent: 2_039_280n }), LAUNCH_WORST);
  assert.equal(worstCaseDebit({ amount: 0n, networkFee: 0n, priorityFee: 0n, rent: 0n }), 0n);
  // Bigint arithmetic: no rounding past 2^53.
  const big = 2n ** 53n + 1n;
  assert.equal(worstCaseDebit({ amount: big, networkFee: 1n, priorityFee: 1n, rent: 1n }), big + 3n);
});

const SPEND_OK = Object.freeze({ balance: 5n * SOL, worstCase: SOL / 10n, stepSpent: 0n, stepBudget: SOL / 2n,
  runSpent: 0n, runTotal: 3n * SOL / 2n, floor: 2n * SOL });

test("R6-R11 S6 S7: the pre-send spend check at each boundary", () => {
  checkSpend(SPEND_OK);
  const at = (change, id) => id === undefined ? checkSpend({ ...SPEND_OK, ...change })
    : stops(() => checkSpend({ ...SPEND_OK, ...change }), id, "process");
  // Balance cap 10 SOL (W3, S7).
  at({ balance: 10n * SOL });
  at({ balance: 10n * SOL + 1n }, "S7");
  // One transaction at most 0.5 SOL (S6). The step budget is raised to 1 SOL here, so the step budget
  // cannot refuse and only the per-transaction limit can.
  at({ worstCase: SOL / 2n, stepBudget: SOL });
  assert.match(at({ worstCase: SOL / 2n + 1n, stepBudget: SOL }, "S6").message, /One transaction would exceed/);
  // Step budget (S6): spent so far plus this transaction.
  at({ stepSpent: SOL / 2n - SOL / 10n });
  at({ stepSpent: SOL / 2n - SOL / 10n + 1n }, "S6");
  // Run total (S6).
  at({ runSpent: 3n * SOL / 2n - SOL / 10n });
  at({ runSpent: 3n * SOL / 2n - SOL / 10n + 1n }, "S6");
  // Floor after the debit (S7).
  at({ balance: 2n * SOL + SOL / 10n });
  at({ balance: 2n * SOL + SOL / 10n - 1n }, "S7");
  // The owner limits hold whatever the caller passes (8 Dec R1).
  at({ floor: 2n * SOL - 1n, balance: 3n * SOL }, "S7");
  at({ runTotal: 3n * SOL / 2n + 1n }, "S6");
  at({ floor: 0n }, "S7");
});

test("R6-R11 S6 S7: the spend check fails closed on a missing, negative or non-bigint value", () => {
  for (const name of Object.keys(SPEND_OK)) {
    const id = name === "balance" || name === "floor" ? "S7" : "S6";
    for (const value of [undefined, null, 5, "5", -1n, 5.5, Number(SPEND_OK[name])]) {
      const values = { ...SPEND_OK, [name]: value };
      if (value === undefined) delete values[name];
      stops(() => checkSpend(values), id, "process");
    }
  }
  // Not an object at all: every value is missing, and the first one checked (the balance) refuses.
  for (const values of [undefined, null, [], "values", 0]) stops(() => checkSpend(values), "S7", "process");
});

test("R6-R11 S6 S7: the spend check agrees with an independent oracle on 4000 boundary cases", () => {
  // Written from the owner limits only (6 Dec #3, 8 Dec R1), not from the script.
  const allowed = v => v.floor >= 2n * SOL && v.runTotal <= 3n * SOL / 2n && v.balance <= 10n * SOL
    && v.worstCase <= SOL / 2n && v.stepSpent + v.worstCase <= v.stepBudget
    && v.runSpent + v.worstCase <= v.runTotal && v.balance - v.worstCase >= v.floor;
  let state = 0x2b1d5eedn;
  const next = bound => { state = (state * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n; return state % bound; };
  const near = (anchors, spread) => {
    const anchor = anchors[Number(next(BigInt(anchors.length)))];
    const value = anchor + next(2n * spread + 1n) - spread;
    return value < 0n ? 0n : value;
  };
  let refused = 0, passed = 0;
  for (let index = 0; index < 4000; index++) {
    const v = {
      floor: near([2n * SOL, 3n * SOL], 3n), runTotal: near([3n * SOL / 2n, SOL], 3n),
      worstCase: near([SOL / 2n, SOL / 10n, 0n], 3n), stepBudget: near([SOL / 2n, SOL / 4n], 3n),
      stepSpent: near([0n, SOL / 4n, 2n * SOL / 5n], 3n), runSpent: near([0n, SOL, 7n * SOL / 5n], 3n),
    };
    v.balance = near([10n * SOL, v.floor + v.worstCase, 5n * SOL], 2n);
    if (allowed(v)) { checkSpend(v); passed++; }
    else {
      let caught;
      try { checkSpend(v); } catch (error) { caught = error; }
      assert.ok(caught instanceof Stop && ["S6", "S7"].includes(caught.id), "the oracle refuses but the check allows: " + JSON.stringify(v, (_k, x) => typeof x === "bigint" ? x.toString() : x));
      refused++;
    }
  }
  assert.ok(refused > 500 && passed > 200, "the generator must exercise both sides (" + refused + " refused, " + passed + " allowed)");
});

// =====================================================================================
// Money 15 A: priority fee plus tip per transaction (owner decision, 11 Dec), checked independently
// =====================================================================================

// From the decision text: refuse above 0.01 SOL of priority fee plus tip per transaction; warn above 0.001 SOL.
const CEILING = SOL / 100n;
const WARN_LINE = SOL / 1000n;
/** The fixture plan with one planned priority fee changed. A plan has no tip field, so this fee is the whole sum. */
function withPriority(lamports, step = "buy", index = 0, options) {
  const json = planJson(options);
  json.steps[step].transactions[index].priorityFeeLamports = Number(lamports);
  return json;
}
const BUY_WORST_BEFORE_PRIORITY = 200_000_000n + 5_000n + 2_039_280n;
// The expected texts for the buy step's first transaction.
const REFUSED_10_000_001 = "Plan: steps.buy.transactions[0] has a priority fee plus tip of 0.010000001 SOL. "
  + "The ceiling of owner decision Money 15 A is 0.010000000 SOL per transaction";
const WARNED_1_000_001 = "steps.buy.transactions[0]: priority fee plus tip of 0.001000001 SOL is above the 0.001000000 SOL "
  + "warn line (owner decision Money 15 A)";

test("Money 15 A: the ceiling (0.01 SOL) and the warn line (0.001 SOL) are frozen constants in the script", () => {
  assert.equal(CEILING, 10_000_000n);
  assert.equal(WARN_LINE, 1_000_000n);
  assert.deepEqual({ ...PRIORITY_PLUS_TIP }, { max: CEILING, warnAbove: WARN_LINE });
  assert.ok(Object.isFrozen(PRIORITY_PLUS_TIP));
  // No import from @bark/execution: the script holds a local copy of the reviewed values.
  assert.doesNotMatch(SOURCE, /@bark\/execution/);
});

test("Money 15 A S6: 10,000,001 lamports is refused, 10,000,000 is accepted and 1,000,001 warns", () => {
  // The three values from the item: 10,000,001 is refused, 10,000,000 accepted with a warning, 1,000,001 warned.
  const refused = stops(() => validatePlan(withPriority(10_000_001n)), "S6", "process");
  assert.equal(refused.message, REFUSED_10_000_001);
  const atCeiling = validatePlan(withPriority(10_000_000n));
  assert.equal(atCeiling.steps.buy.transactions[0].priorityFee, 10_000_000n);
  assert.equal(atCeiling.steps.buy.worstCase, BUY_WORST_BEFORE_PRIORITY + 10_000_000n);
  assert.deepEqual(atCeiling.warnings, ["steps.buy.transactions[0]: priority fee plus tip of 0.010000000 SOL is above the "
    + "0.001000000 SOL warn line (owner decision Money 15 A)"]);
  assert.deepEqual(validatePlan(withPriority(1_000_001n)).warnings, [WARNED_1_000_001]);
  assert.deepEqual(validatePlan(withPriority(1_000_000n)).warnings, []);
  assert.deepEqual(validatePlan(planJson()).warnings, [], "the fixture plans 10,000 lamports, below the warn line");
  // An oracle written from the decision alone covers three lamports either side of 0, the warn line and the ceiling.
  for (const anchor of [0n, WARN_LINE, CEILING]) for (let delta = -3n; delta <= 3n; delta++) {
    const value = anchor + delta;
    if (value < 0n) continue;
    if (value > CEILING) {
      assert.match(stops(() => validatePlan(withPriority(value)), "S6", "process").message, /\. The ceiling of owner decision Money 15 A is 0\.010000000 SOL per transaction$/);
      continue;
    }
    const plan = validatePlan(withPriority(value));
    assert.equal(plan.warnings.length, value > WARN_LINE ? 1 : 0, value + " lamports");
    assert.equal(plan.steps.buy.worstCase, BUY_WORST_BEFORE_PRIORITY + value, "exact worst case at " + value + " lamports");
  }
  // At the largest safe integer, far above the ceiling, it is refused too; nothing wraps or rounds.
  assert.match(stops(() => validatePlan(withPriority(BigInt(Number.MAX_SAFE_INTEGER))), "S6", "process").message,
    / of 9007199\.254740991 SOL\. The ceiling of owner decision Money 15 A /);
});

test("Money 15 A: the ceiling holds for each transaction in every step, not for a step's total", () => {
  // One lamport over the ceiling in each step, where each budget still has room, so only Money 15 can refuse.
  const scaled = { graduation: 500_000_000 };
  for (const [step, options] of [["launch"], ["buy"], ["sell"], ["recovery-drill"], ["migrate", scaled]]) {
    const { message } = stops(() => validatePlan(withPriority(CEILING + 1n, step, 0, options)), "S6", "process");
    assert.ok(message.startsWith("Plan: steps." + step + ".transactions[0] has a priority fee plus tip of 0.010000001 SOL"), message);
    assert.equal(validatePlan(withPriority(CEILING, step, 0, options)).warnings.length, 1, step);
  }
  // A later transaction over the ceiling is refused even when the first one is within it.
  assert.match(stops(() => validatePlan(withPriority(CEILING + 1n, "recovery-drill", 1)), "S6", "process").message,
    /^Plan: steps\.recovery-drill\.transactions\[1\] has a priority fee plus tip/);
  // Two transactions at the ceiling make 0.02 SOL together yet each is within it, so both pass and each warns in plan order.
  const json = withPriority(CEILING, "recovery-drill", 0);
  json.steps["recovery-drill"].transactions[1].priorityFeeLamports = Number(CEILING);
  json.steps.launch.transactions[0].priorityFeeLamports = Number(WARN_LINE + 1n);
  assert.deepEqual(validatePlan(json).warnings.map(text => text.slice(0, text.indexOf(":"))),
    ["steps.launch.transactions[0]", "steps.recovery-drill.transactions[0]", "steps.recovery-drill.transactions[1]"]);
  // The 0.5 SOL limit is a separate check, which a fee at the ceiling plus 0.49 SOL and 1 lamport still breaks.
  const sell = planJson();
  sell.steps.sell = { budgetLamports: 600_000_000, transactions: [tx(490_000_000, 1, Number(CEILING), 0)] };
  assert.match(stops(() => validatePlan(sell), "S6", "process").message, /steps\.sell\.transactions\[0\] is above 0\.500000000 SOL for one transaction/);
});

// =====================================================================================
// Guards before signing and after landing (S2, S3, S4, S5)
// =====================================================================================

test("S3: any program change, or an unavailable program, stops", () => {
  const pins = planJson().programs;
  const observed = () => pins.map(row => ({ ...row, status: "observed" }));
  checkPrograms(pins, observed());
  checkPrograms(pins, [...observed(), { id: account(9), status: "observed", owner: LOADER, programDataSlot: 1, executableSha256: "0".repeat(64) }]);
  const change = mutate => { const rows = observed(); mutate(rows[6]); return stops(() => checkPrograms(pins, rows), "S3", "evidence"); };
  assert.ok(/program change/.test(change(row => { row.executableSha256 = "f".repeat(64); }).message));
  change(row => { row.owner = "BPFLoaderUpgradeab1e11111111111111111111111"; });
  change(row => { row.programDataSlot = 1; });
  change(row => { delete row.programDataSlot; }); // missing is not null
  assert.ok(/unavailable/.test(change(row => { row.status = "unavailable"; }).message));
  stops(() => checkPrograms(pins, observed().slice(0, 6)), "S3", "evidence");
  stops(() => checkPrograms(pins, []), "S3", "evidence");
});

const PAYER = APPROVED_ADDRESS;
const MINT = account(9);
const ALLOWLIST = [...STANDARD_PROGRAMS, ...VENUE_PROGRAMS["raydium-launchlab"]];
const encode = bytes => b58encode(bytes);

test("S2 S4: a legacy or v0 message is admitted only with allowlisted programs and exactly the expected signers", () => {
  const launch = message({ required: 2, accounts: [PAYER, MINT, STANDARD_PROGRAMS[0], VENUE_PROGRAMS["raydium-launchlab"][0]],
    instructions: [{ program: 2, keys: [0, 1], data: [2, 0, 0, 0] }, { program: 3, keys: [0, 1], data: [1] }] });
  assert.deepEqual(inspectMessage(launch, encode), { signers: [PAYER, MINT], programs: [STANDARD_PROGRAMS[0], VENUE_PROGRAMS["raydium-launchlab"][0]] });
  assert.deepEqual(checkMessage(launch, { allowlist: ALLOWLIST, expectedSigners: [MINT, PAYER] }, encode).signers, [PAYER, MINT]);
  const v0 = message({ v0: true, required: 1, accounts: [PAYER, STANDARD_PROGRAMS[4]], instructions: [{ program: 1, data: [3, 1, 0, 0, 0] }] });
  assert.deepEqual(checkMessage(v0, { allowlist: ALLOWLIST, expectedSigners: [PAYER] }, encode).programs, [STANDARD_PROGRAMS[4]]);

  // S2: a program outside the allowlist, top-level, even next to admitted ones.
  const stranger = account(4);
  const unknown = message({ required: 1, accounts: [PAYER, STANDARD_PROGRAMS[0], stranger], instructions: [{ program: 1 }, { program: 2 }] });
  assert.deepEqual(stops(() => checkMessage(unknown, { allowlist: ALLOWLIST, expectedSigners: [PAYER] }, encode), "S2", "boundary").facts, { unknown: [stranger] });
  // The other venue's program is not admitted for this plan.
  const meteora = message({ required: 1, accounts: [PAYER, VENUE_PROGRAMS["meteora-dbc-damm-v2"][0]], instructions: [{ program: 1 }] });
  stops(() => checkMessage(meteora, { allowlist: ALLOWLIST, expectedSigners: [PAYER] }, encode), "S2", "boundary");

  // S4: an extra signer, a missing signer, or a different payer.
  const expected = { allowlist: ALLOWLIST, expectedSigners: [PAYER] };
  stops(() => checkMessage(launch, expected, encode), "S4", "boundary");
  stops(() => checkMessage(v0, { allowlist: ALLOWLIST, expectedSigners: [PAYER, MINT] }, encode), "S4", "boundary");
  const otherPayer = message({ required: 1, accounts: [account(3), STANDARD_PROGRAMS[0]], instructions: [{ program: 1 }] });
  assert.deepEqual(stops(() => checkMessage(otherPayer, expected, encode), "S4", "boundary").facts, { signers: [account(3)] });
});

test("S2: a message that cannot be parsed in full is never admitted", () => {
  const expected = { allowlist: ALLOWLIST, expectedSigners: [PAYER] };
  const good = { required: 1, accounts: [PAYER, STANDARD_PROGRAMS[0]], instructions: [{ program: 1, keys: [0], data: [9] }] };
  checkMessage(message(good), expected, encode);
  const refused = bytes => stops(() => checkMessage(bytes, expected, encode), "S2", "boundary");
  refused(message({ ...good, v0: true, version: 0x81 })); // an unknown message version
  refused(message({ ...good, instructions: [{ program: 2 }] })); // program index past the static keys (a lookup table)
  refused(message({ ...good, instructions: [] }));
  refused(message({ ...good, required: 0 }));
  refused(message(good).subarray(0, 60));
  refused(message({ ...good, instructions: [{ program: 1, data: [1, 2, 3] }] }).subarray(0, -2));
  refused(new Uint8Array(0));
});

test("S2: every invoked program in the logs, CPI included, must be admitted; missing logs are never checked", () => {
  const invoke = (id, depth = 1) => "Program " + id + " invoke [" + depth + "]";
  const venue = VENUE_PROGRAMS["raydium-launchlab"][0];
  checkInvokedPrograms([invoke(venue), invoke(STANDARD_PROGRAMS[1], 2), "Program " + venue + " success"], ALLOWLIST);
  const stranger = account(4);
  assert.deepEqual(stops(() => checkInvokedPrograms([invoke(venue), invoke(stranger, 2)], ALLOWLIST), "S2", "boundary").facts, { unknown: [stranger] });
  for (const logs of [undefined, null, "Program x invoke [1]", {}, [invoke(venue), 7], [invoke(venue), "Log truncated"]])
    stops(() => checkInvokedPrograms(logs, ALLOWLIST), "S2", "evidence");
  // No invoke line at all, an empty list, or a program log that only mimics one, leaves the programs unknown.
  for (const logs of [[], ["Program log: " + invoke(stranger)], [" " + invoke(venue)], [invoke(venue) + " "]])
    stops(() => checkInvokedPrograms(logs, ALLOWLIST), "S2", "evidence");
});

test("S5: Outcome unknown. Don't retry. A verdict needs both proofs; expiry alone never decides", () => {
  const expired = { lastValidBlockHeight: 1000, finalizedBlockHeight: 1001 };
  const finalized = err => ({ confirmationStatus: "finalized", err });
  assert.equal(recoveryVerdict({ ...expired, signatureStatus: null, balancesChanged: false }), "not-executed");
  assert.equal(recoveryVerdict({ ...expired, signatureStatus: finalized(null), balancesChanged: true }), "executed");
  // Landed but failed on-chain: the fee was paid, the trade did not happen. Never "executed".
  assert.equal(recoveryVerdict({ ...expired, signatureStatus: finalized({ InstructionError: [0, "Custom"] }), balancesChanged: true }), "landed-failed");

  const unknown = values => {
    const stop = stops(() => recoveryVerdict(values), "S5", "evidence");
    assert.ok(stop.message.startsWith("Outcome unknown. Don't retry."));
  };
  // It can still land: the finalized height has not passed the last valid height.
  for (const finalizedBlockHeight of [999, 1000]) unknown({ lastValidBlockHeight: 1000, finalizedBlockHeight, signatureStatus: null, balancesChanged: false });
  for (const heights of [{}, { lastValidBlockHeight: 1000 }, { lastValidBlockHeight: "1000", finalizedBlockHeight: 2000 }, { lastValidBlockHeight: 1000, finalizedBlockHeight: 1e300 }])
    unknown({ ...heights, signatureStatus: null, balancesChanged: false });
  // Expired, but whether it executed is not proven.
  unknown({ ...expired, balancesChanged: false });
  unknown({ ...expired, signatureStatus: null });
  unknown({ ...expired, signatureStatus: null, balancesChanged: "no" });
  // A status that is not finalized, not an object, or has no err field.
  unknown({ ...expired, signatureStatus: { confirmationStatus: "confirmed", err: null }, balancesChanged: true });
  unknown({ ...expired, signatureStatus: "finalized", balancesChanged: true });
  unknown({ ...expired, signatureStatus: { confirmationStatus: "finalized" }, balancesChanged: true });
  // Status and balances disagree: notify Charlie, no verdict.
  unknown({ ...expired, signatureStatus: null, balancesChanged: true });
  unknown({ ...expired, signatureStatus: finalized(null), balancesChanged: false });
  unknown({ ...expired, signatureStatus: finalized({ InstructionError: [0, "Custom"] }), balancesChanged: false });
});

// =====================================================================================
// The send path is closed today
// =====================================================================================

test("send path: no combination of inputs clears the send blockers today", () => {
  const plan = validatePlan(planJson());
  for (const send of [false, true]) for (const keypairSet of [false, true]) for (const phaseLPassed of [false, true])
    for (const candidate of [undefined, { ...plan, approved: false }, { ...plan, approved: true }]) {
      const blockers = sendBlockers({ plan: candidate, send, keypairSet, phaseLPassed });
      assert.ok(blockers.length >= 2);
      for (const pattern of STANDING) assert.ok(blockers.some(text => pattern.test(text)), String(pattern));
    }
  // With every other precondition met, exactly the two standing blockers remain for a plan with a wallet.
  const ready = wallet => sendBlockers({ plan: { ...plan, wallet, approved: true }, send: true, keypairSet: true, phaseLPassed: true });
  assert.equal(ready({ address: account(5) }).length, 2);
  // An approved v1 plan or unbound draft stays blocked.
  for (const wallet of [undefined, { address: null }])
    assert.deepEqual(ready(wallet).slice(2), ["the plan names no disposable wallet: a v1 plan or an unbound draft can never lead to a send"]);
  const missing = sendBlockers({ plan: { ...plan, approved: false }, send: true, keypairSet: false, phaseLPassed: false }).join("\n");
  assert.match(missing, /plan digest is not the one Charlie approved/);
  assert.match(missing, /BARK_DEVNET_KEYPAIR is not set/);
  assert.match(missing, /Phase L \(L1, L2, L3\) has not passed/);
  assert.match(sendBlockers({ plan: undefined, send: true }).join("\n"), /plan digest is not the one Charlie approved/);
  // Meteora is invoked as deployed only after legal confirms it (8 Dec R3, B9).
  const meteora = validatePlan(planJson({ venue: "meteora-dbc-damm-v2" }));
  assert.ok(sendBlockers({ plan: meteora, send: false }).some(text => /no legal confirmation/.test(text)));
  const confirmed = planJson({ venue: "meteora-dbc-damm-v2" });
  confirmed.venue.legalConfirmation = { source: "legal team note", date: "2026-12-10" };
  assert.ok(!sendBlockers({ plan: validatePlan(confirmed), send: false }).some(text => /no legal confirmation/.test(text)));
  assert.ok(!sendBlockers({ plan, send: false }).some(text => /no legal confirmation/.test(text)));
});

test("steps: L3 and D5-D11 are the send steps; D0-D4, D9 and D12 only read", () => {
  assert.deepEqual(STEPS.map(step => step.id), ["L1", "L2", "L3", ...DEVNET_STEPS, "D12"]);
  assert.deepEqual(STEPS.filter(step => step.kind === "send").map(step => step.id), ["L3", "D5", "D6", "D7", "D8", "D10", "D11"]);
  for (const step of STEPS) assert.equal(step.target, step.id.startsWith("L") ? "localnet" : "devnet");
  for (const id of DEVNET_STEPS) assert.equal(STEPS.find(step => step.id === id).file, RECORD_FILES[id]);
  assert.ok(Object.isFrozen(STEPS));
});

// =====================================================================================
// D12: a run with no executed steps never reports passed
// =====================================================================================

test("D12: the summary is passed only when every step is passed, skipped or unsupported", () => {
  const all = status => Object.fromEntries(DEVNET_STEPS.map(id => [id, status]));
  for (const steps of [{}, [], null, undefined, "passed", all("not-run")]) {
    const outcome = summaryOutcome(steps, { exitCode: 0 });
    assert.notEqual(outcome.status, "passed");
    assert.equal(outcome.exitCode, 2);
  }
  assert.deepEqual(summaryOutcome(all("not-run"), {}), { status: "not-run", exitCode: 2 });
  assert.deepEqual(summaryOutcome({ ...all("not-run"), D0: "passed" }, { exitCode: 0 }), { status: "incomplete", exitCode: 2 });
  for (const bad of ["blocked", "stopped", "unknown", "not-run", "failed", "", "PASSED"])
    assert.deepEqual(summaryOutcome({ ...all("passed"), D9: bad }, { exitCode: 0 }), { status: "incomplete", exitCode: 2 });
  assert.deepEqual(summaryOutcome({ ...all("passed"), D3: "skipped", D8: "unsupported" }, { exitCode: 0 }), { status: "passed", exitCode: 0 });
  // A stop, a block or an error keeps its outcome, whatever the step map says.
  assert.deepEqual(summaryOutcome(all("passed"), { status: "stopped", exitCode: 3 }), { status: "stopped", exitCode: 3 });
  assert.deepEqual(summaryOutcome(all("passed"), { status: "blocked", exitCode: 2 }), { status: "blocked", exitCode: 2 });
  assert.deepEqual(summaryOutcome(all("passed"), { status: "error", exitCode: 1 }), { status: "error", exitCode: 1 });
  // An outcome cannot claim a pass the step map does not support.
  assert.deepEqual(summaryOutcome(all("not-run"), { status: "passed", exitCode: 0 }), { status: "not-run", exitCode: 2 });
  assert.notEqual(summaryOutcome(all("not-run"), { status: "passed", exitCode: 3 }).status, "passed");
});

// =====================================================================================
// W5 and S8: source assertions (spec 4.1: "Its tests assert this on the source")
// =====================================================================================

test("W5 S8: the source has no airdrop, faucet, signing or send call, and a single read-only RPC client", () => {
  for (const banned of ["requestAirdrop", "sendTransaction", "sendRawTransaction", "signTransaction", "signAllTransactions", "signOffchainMessage"])
    assert.ok(!SOURCE.includes(banned), "the script mentions " + banned);
  assert.ok(!/\.sign\s*\(/.test(SOURCE), "the script calls a sign method");
  assert.ok(!/faucet\w*\s*\(/i.test(SOURCE), "the script calls a faucet");
  // The only URL in the file is the fixed devnet endpoint; no faucet or mainnet host.
  assert.deepEqual([...new Set([...SOURCE.matchAll(/\bhttps?:\/\/[^\s"'`)]+/g)].map(match => match[0]))], [DEVNET_RPC]);
  assert.match(SOURCE, /^export const ENDPOINT = "https:\/\/api\.devnet\.solana\.com";$/m);
  // The RPC client allows four read methods and refuses everything else with S8.
  const list = /^const READ_METHODS = (\[[^\]]*\]);$/m.exec(SOURCE);
  assert.ok(list, "READ_METHODS is not a literal list");
  assert.deepEqual(JSON.parse(list[1]), READ_ONLY);
  assert.match(SOURCE, /if \(!READ_METHODS\.includes\(method\)\) throw new Stop\("S8", "boundary"/);
  for (const [, method] of SOURCE.matchAll(/\brpc\("(\w+)"/g)) assert.ok(READ_ONLY.includes(method), method);
  // One fetch call: POST to the fixed endpoint, redirects refused.
  assert.equal((SOURCE.match(/\bfetch\(/g) ?? []).length, 1);
  assert.match(SOURCE, /fetch\(ENDPOINT, \{ method: "POST", redirect: "error",/);

  // The disposable wallet of a v2 plan has its own reader in the protected gates package, under the same rules. No caller supplies it.
  const gate = readFileSync(join(repo, "packages", "frontier-gates", "src", "keys.ts"), "utf8");
  for (const banned of ["requestAirdrop", "sendTransaction", "sendRawTransaction", "simulateTransaction"]) assert.ok(!gate.includes(banned), banned);
  assert.deepEqual([...gate.matchAll(/\bhttps?:\/\/[^\s"'`)]+/g)].map(match => match[0]), [DEVNET_RPC]);
  assert.equal((gate.match(/\bfetch\(/g) ?? []).length, 1);
  assert.match(gate, /fetch\(DEVNET_ENDPOINT, \{ method: "POST", redirect: "error",/);
  assert.deepEqual([.../^type ReadMethod = (.*);$/m.exec(gate)[1].matchAll(/"(\w+)"/g)].map(match => match[1]).sort(),
    ["getBalance", "getEpochInfo", "getFeeForMessage", "getGenesisHash", "getSignatureStatuses", "getSignaturesForAddress", "getTransaction", "isBlockhashValid"]);
  assert.ok(!SOURCE.includes("walletReader") && /openDevnetWallet\(bytes, context\.keypair\)/.test(SOURCE), "the script passes no reader");
});

test("W2 W6: the environment is read once, by literal names, and no child process receives the keypair", () => {
  assert.deepEqual([...new Set([...SOURCE.matchAll(/process\.env\.([A-Z_]+)/g)].map(match => match[1]))].sort(),
    ["BARK_DEVNET_KEYPAIR", "BARK_DEVNET_RPC", "BARK_MAINNET_READ", "BARK_RPC_URL", "PATH"]);
  assert.ok(!/\.\.\.\s*process\.env/.test(SOURCE), "the whole environment is forwarded somewhere");
  assert.ok(!/process\.env\[/.test(SOURCE), "a computed environment read");
  const childCalls = SOURCE.split("\n").filter(line => /\bchild\(context,/.test(line));
  assert.ok(childCalls.length >= 5);
  for (const line of childCalls) assert.ok(!/keypair|KEYPAIR/.test(line), line.trim());
  assert.match(SOURCE, /env: \{ PATH: context\.path \?\? "", HOME: homedir\(\), \.\.\.env \}/);
  // The key file is opened only through the pinned signer, and only its public address is compared.
  assert.equal((SOURCE.match(/loadDevnetSigner\(context\.keypair\)/g) ?? []).length, 1);
  assert.equal((SOURCE.match(/= loadDevnetSigner\(/g) ?? []).length, 1);
  assert.match(SOURCE, /if \(address !== APPROVED_ADDRESS\) throw new Stop\("W2"/);
});

// =====================================================================================
// The command line, in process, with a fake devnet RPC
// =====================================================================================

test("offline plan: --dry-run, or no --target, contacts no network and writes nothing", async () => {
  const s = scenario("dry-run");
  for (const argv of [["--dry-run"], [], ["--plan", s.planPath], ["--dry-run", ...s.args()], ["--plan", s.planPath, "--evidence-dir", s.evidence, "--step", "buy"]]) {
    const result = await run(argv);
    assert.equal(result.code, 0, result.err);
    assert.equal(result.calls.length, 0);
    assert.match(result.out, /No network is contacted, nothing is signed or sent, no file is written/);
    assert.match(result.out, /Send path today: blocked\./);
    for (const pattern of STANDING) assert.match(result.out, pattern);
  }
  assert.deepEqual(files(join(s.base, "evidence")), []);
  const { out } = await run(["--dry-run", "--plan", s.planPath]);
  // The owner limits as shown to the operator.
  assert.match(out, /cap 10\.000000000 SOL, no top-up; run total <= 1\.500000000 SOL; one transaction <= 0\.500000000 SOL; floor >= 2\.000000000 SOL; Bark fees 0%/);
  assert.match(out, new RegExp("Plan: sha256 " + s.planSha256 + " \\(not approved\\)"));
  assert.match(out, /launch: budget 0\.400000000 SOL, 1 transaction\(s\), worst case 0\.302054280 SOL/);
  for (const id of ["W1", "W2", "W3", "W4", "W5", "W6", "S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10", "S11", "S12"])
    assert.match(out, new RegExp("^  " + id + " ", "m"));
  assert.match(out, /Approved plan digest: none recorded, so --send is refused/);
});

test("usage: unknown targets, flags and combinations exit 1 before any network or file", async () => {
  const s = scenario("usage");
  for (const argv of [["--target", "mainnet"], ["--target", "mainnet-beta", "--plan", s.planPath], ["--target", "testnet"],
    ["--send"], ["--dry-run", "--send", "--target", "devnet"], ["--rpc", DEVNET_RPC], ["--step", "r1-smoke"],
    ["--step", "program-drift"], ["--step", "airdrop"], ["--plan"], ["--target", "devnet"],
    s.args("--run-id", "devnet-e2e-today"), ["--target", "localnet", "--plan", s.planPath, "--evidence-dir", s.evidence, "--run-id", RUN],
    ["--target", "localnet", "--plan", s.planPath, "--evidence-dir", s.evidence, "--validator", "relative/validator"]]) {
    const result = await run(argv);
    assert.equal(result.code, 1, argv.join(" ") + "\n" + result.err);
    assert.match(result.err, /^Usage: /);
    assert.equal(result.calls.length, 0);
  }
  assert.deepEqual(files(join(s.base, "evidence")), []);
});

test("W6 S9 S1: the script refuses to start under mainnet read or an RPC override, before anything else", async () => {
  const s = scenario("env-refusal");
  for (const [environment, id] of [[{ mainnetRead: "1" }, "S9"], [{ rpcUrl: DEVNET_RPC }, "S1"], [{ devnetRpc: "" }, "S1"]]) {
    for (const argv of [["--dry-run"], s.args("--preflight"), s.args("--send")]) {
      const result = await run(argv, { environment });
      assert.equal(result.code, 3);
      assert.match(result.err, new RegExp("^STOP " + id + " \\[boundary\\]"));
      assert.equal(result.calls.length, 0);
    }
  }
  assert.deepEqual(files(join(s.base, "evidence")), []);
});

test("S7 S10 via the command line: a plan without a floor, or evidence inside a repository, stops before any network", async () => {
  const noFloor = planJson();
  delete noFloor.floorLamports;
  const s = scenario("no-floor", { plan: noFloor });
  let result = await run(s.args("--preflight"));
  assert.equal(result.code, 3);
  assert.match(result.err, /^STOP S7 \[process\]: Plan: no balance floor/);
  assert.equal(result.calls.length, 0);
  assert.deepEqual(files(join(s.base, "evidence")), []);

  const t = scenario("evidence-in-repo");
  const inside = join(repo, "scripts", "frontier", "devnet-e2e-evidence-probe-" + process.pid);
  result = await run(["--target", "devnet", "--plan", t.planPath, "--run-id", RUN, "--evidence-dir", inside, "--preflight"]);
  assert.equal(result.code, 3);
  assert.match(result.err, /^STOP S10 \[process\]/);
  assert.equal(result.calls.length, 0);
  assert.equal(existsSync(inside), false, "nothing is written inside the repository");
});

test("Money 15 A via the command line: the warning is printed; a plan above the ceiling stops before any network", async () => {
  const warned = scenario("money15-warned", { plan: withPriority(WARN_LINE + 1n) });
  const text = "Warning: " + WARNED_1_000_001;
  const warnings = out => out.split("\n").filter(line => line.includes("Warning"));
  let result = await run(["--dry-run", "--plan", warned.planPath]);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(warnings(result.out), ["  " + text]);
  const limits = result.out.split("\n").find(line => line.startsWith("Owner limits: "));
  assert.ok(limits.endsWith("; Bark fees 0% (configuration only); priority fee plus tip <= 0.010000000 SOL per transaction, "
    + "with a warning above 0.001000000 SOL (owner decision Money 15 A)"), limits);
  // A devnet run in dry-run mode prints the warning once as well and otherwise runs as before: a fresh close-out is not-run.
  result = await run(warned.args("--step", "closeout"));
  assert.equal(result.code, 2, result.err);
  assert.deepEqual(warnings(result.out), [text]);
  assert.equal(summaryOf(warned).status, "not-run");
  // Exactly at the warn line nothing is printed.
  const quiet = scenario("money15-quiet", { plan: withPriority(WARN_LINE) });
  for (const argv of [["--dry-run", "--plan", quiet.planPath], quiet.args("--step", "closeout")])
    assert.deepEqual(warnings((await run(argv)).out), [], argv.join(" "));
  // One lamport over the ceiling stops as the plan is read: no network call, file or step, and exit 3.
  const over = scenario("money15-over", { plan: withPriority(CEILING + 1n) });
  for (const argv of [["--dry-run", "--plan", over.planPath], over.args("--preflight"), over.args("--send")]) {
    result = await run(argv);
    assert.equal(result.code, 3, argv.join(" ") + "\n" + result.err);
    assert.ok(result.err.startsWith("STOP S6 [process]: " + REFUSED_10_000_001 + " Nothing further is sent."), result.err);
    assert.equal(result.calls.length, 0);
    assert.doesNotMatch(result.out, /^Plan: sha256/m);
  }
  assert.deepEqual(files(join(over.base, "evidence")), []);
});

test("W2: a keypair path inside a Git worktree is refused and never appears in output or evidence", async () => {
  const s = scenario("keypair-in-repo");
  const probe = join(repo, "devnet-keypair-location-probe-" + process.pid + ".json");
  const result = await run(s.args("--preflight"), { environment: { keypair: probe } });
  assert.equal(result.code, 3);
  assert.match(result.err, /^STOP W2 \[boundary\]: The keypair path is refused/);
  assert.equal(existsSync(probe), false);
  const written = files(s.evidence);
  assert.deepEqual(written, ["STOP-start.devnet.json", "summary.devnet.json"]);
  for (const text of [result.out, result.err, ...written.map(name => readFileSync(join(s.evidence, name), "utf8"))])
    assert.ok(!text.includes(probe) && !text.includes("keypair-location-probe"), "the keypair path was reported");
  assertNotPassed(summaryOf(s), result.code);
});

test("send: --send is refused before any step, with the standing blockers, whatever else is set", async () => {
  for (const [name, plan, environment] of [
    ["send-keypair", planJson(), { keypair: join(root, "absent-devnet-keypair.json") }],
    ["send-no-keypair", planJson(), {}],
    ["send-meteora", planJson({ venue: "meteora-dbc-damm-v2", graduation: 500_000_000 }), {}],
  ]) {
    const s = scenario(name, { plan });
    const result = await run(s.args("--send"), { environment });
    assert.equal(result.code, 2, result.err);
    assert.match(result.err, /^BLOCKED \[decision\] before any send:/);
    for (const pattern of STANDING) assert.match(result.err, pattern);
    assert.match(result.err, /plan digest is not the one Charlie approved/);
    assert.match(result.err, /Phase L \(L1, L2, L3\) has not passed/);
    if (name === "send-no-keypair") assert.match(result.err, /BARK_DEVNET_KEYPAIR is not set/);
    if (name === "send-meteora") assert.match(result.err, /no legal confirmation/);
    // No step ran: the only record is the close-out.
    assert.deepEqual(files(s.evidence), ["summary.devnet.json"]);
    const summary = summaryOf(s);
    assertNotPassed(summary, result.code);
    assert.equal(summary.status, "blocked");
    assert.equal(summary.mode, "send");
    assert.equal(summary.transactionsSent, 0);
    assert.ok(Object.values(summary.steps).every(status => status === "not-run"));
    assert.ok(!/D0 preflight passed/.test(result.out));
  }
});

test("D12 (round-2 blocking finding): --step closeout on a fresh run id is not-run, never passed", async () => {
  const s = scenario("closeout-fresh");
  const result = await run(s.args("--step", "closeout"));
  assert.equal(result.code, 2);
  assert.deepEqual(files(s.evidence), ["summary.devnet.json"]);
  const summary = summaryOf(s);
  assertNotPassed(summary, result.code);
  assert.equal(summary.status, "not-run");
  assert.deepEqual(summary.steps, Object.fromEntries(DEVNET_STEPS.map(id => [id, "not-run"])));
  assert.equal(summary.transactionsSent, 0);
  assert.equal(summary.openingBalanceLamports, "unknown", "no D0 record: the opening balance is unknown, never 0");
  assert.equal(summary.cumulativeSpendLamports, "unknown");
});

test("D0: with no keypair set, W2 blocks after W6, W5, W1, W3 and W4 passed; the records carry their observations", async () => {
  const s = scenario("preflight-no-keypair");
  const result = await run(s.args("--preflight"));
  assert.equal(result.code, 2, result.err);
  assert.match(result.err, /W2 not checked: BARK_DEVNET_KEYPAIR is not set/);
  assert.deepEqual(files(s.evidence), ["D0-preflight.devnet.json", "summary.devnet.json"]);
  const d0 = record(s.evidence, "D0-preflight.devnet.json");
  assert.equal(d0.status, "blocked");
  assert.equal(d0.stopClass, "decision");
  assert.deepEqual(d0.checks.map(row => [row.check, row.result]), [["W6", "passed"], ["W5", "passed"], ["W1", "passed"], ["W3", "passed"], ["W4", "passed"]]);
  assert.equal(d0.checks[2].genesis, DEVNET_GENESIS);
  assert.equal(d0.checks[3].balanceLamports, "5000000000");
  assert.equal(d0.programs.length, 7);
  assert.ok(d0.programs.every(row => row.status === "observed"));
  // Run conventions (spec 3.1): verified cluster, label, mode, plan binding, no approval.
  assert.equal(d0.cluster, "devnet");
  assert.equal(d0.profile, "devnet");
  assert.equal(d0.genesis, DEVNET_GENESIS);
  assert.equal(d0.label, "devnet rehearsal: not production, not qualification evidence");
  assert.equal(d0.rpc, DEVNET_RPC);
  assert.equal(d0.mode, "dry-run");
  assert.equal(d0.runId, RUN);
  assert.equal(d0.planSha256, s.planSha256);
  assert.equal(d0.planApproved, false);
  assert.equal(d0.commitment, "finalized");
  const summary = summaryOf(s);
  assertNotPassed(summary, result.code);
  assert.equal(summary.status, "blocked");
  assert.equal(summary.steps.D0, "blocked");
  assert.equal(summary.transactionsSent, 0);
  // Evidence is private: files 0600, the folder 0700.
  assert.equal(statSync(s.evidence).mode & 0o777, 0o700);
  for (const name of files(s.evidence)) assert.equal(statSync(join(s.evidence, name)).mode & 0o777, 0o600);
});

test("D0 W2: a keypair path outside every worktree is still refused or blocked here; nothing passes, the path is never reported", async () => {
  const s = scenario("preflight-keypair-outside");
  const keypair = join(s.base, "absent-devnet-keypair.json");
  const result = await run(s.args("--preflight"), { environment: { keypair } });
  // Blocked (toolchain) where the pinned signer CLI is absent; stopped (W2) where it exists, because
  // the signer refuses any path that is not BARK_DEVNET_KEYPAIR, which no test sets.
  assert.ok([2, 3].includes(result.code), result.err);
  assert.ok(!/D0 preflight passed/.test(result.out));
  assert.equal(existsSync(keypair), false);
  for (const name of files(s.evidence)) {
    const text = readFileSync(join(s.evidence, name), "utf8");
    assert.ok(!text.includes(keypair) && !text.includes("absent-devnet-keypair"));
    if (name.startsWith("D0") || name.startsWith("STOP")) assert.notEqual(JSON.parse(text).status, "passed");
  }
  assert.ok(!(result.out + result.err).includes(keypair));
  assertNotPassed(summaryOf(s), result.code);
});

test("S1: a mainnet or testnet genesis stops D0; records say cluster and profile unknown, never devnet", async () => {
  for (const genesis of [MAINNET_GENESIS, TESTNET_GENESIS, "not-a-hash", ""]) {
    const s = scenario("genesis-" + (genesis.slice(0, 6) || "empty"));
    const result = await run(s.args("--preflight"), { devnet: fakeDevnet({ genesis }) });
    assert.equal(result.code, 3);
    assert.match(result.err, /^STOP S1 \[boundary\]/);
    assert.ok(!result.calls.some(call => call.method === "getAccountInfo"), "no program read on an unverified cluster");
    const stop = record(s.evidence, "STOP-D0.devnet.json");
    assert.equal(stop.stop, "S1");
    for (const field of ["cluster", "profile", "genesis", "slot"]) assert.equal(stop[field], "unknown", field);
    const summary = summaryOf(s);
    assertNotPassed(summary, result.code);
    assert.equal(summary.status, "stopped");
    assert.equal(summary.steps.D0, "stopped");
    assert.equal(summary.cluster, "unknown");
    assert.equal(summary.closingBalanceLamports, "unknown");
    assert.equal(summary.floorHeld, "unknown");
  }
});

test("S1 and unknown: with the network down the cluster is unverifiable and no balance reads as 0", async () => {
  const s = scenario("network-down");
  const result = await run(s.args("--preflight"), { devnet: fakeDevnet({ down: true }) });
  assert.equal(result.code, 3);
  assert.match(result.err, /^STOP S1 \[boundary\]: Wrong or unverifiable cluster/);
  const summary = summaryOf(s);
  assertNotPassed(summary, result.code);
  for (const field of ["openingBalanceLamports", "closingBalanceLamports", "cumulativeSpendLamports", "floorHeld", "withinPlan", "slot"])
    assert.equal(summary[field], "unknown", field);
});

test("READ: an unreadable balance stops D0 and stays unknown, never 0", async () => {
  const s = scenario("balance-unreadable");
  const result = await run(s.args("--preflight"), { devnet: fakeDevnet({ failBalance: true }) });
  assert.equal(result.code, 3);
  assert.match(result.err, /^STOP READ \[evidence\]/);
  assert.equal(record(s.evidence, "STOP-D0.devnet.json").stop, "READ");
  const summary = summaryOf(s);
  assertNotPassed(summary, result.code);
  for (const field of ["openingBalanceLamports", "closingBalanceLamports", "cumulativeSpendLamports", "floorHeld", "withinPlan"])
    assert.equal(summary[field], "unknown", field);
});

test("W3 W4 S7: D0 stops above the 10 SOL cap or without room for the plan above the floor", async () => {
  // Plan total 1.5 SOL, floor 2 SOL: the opening balance needs at least 3.5 SOL and at most 10 SOL.
  for (const [balance, code, check] of [
    [10n * SOL + 1n, 3, /^STOP S7 \[process\]: The balance is above the 10 SOL cap/],
    [10n * SOL, 2, /W2 not checked/],
    [7n * SOL / 2n, 2, /W2 not checked/],
    [7n * SOL / 2n - 1n, 3, /^STOP S7 \[process\]: W4 failed/],
    [0n, 3, /^STOP S7 \[process\]: W4 failed/],
  ]) {
    const s = scenario("balance-" + balance);
    const result = await run(s.args("--preflight"), { devnet: fakeDevnet({ balance }) });
    assert.equal(result.code, code, balance + ": " + result.err);
    assert.match(result.err, check);
    assertNotPassed(summaryOf(s), result.code);
  }
});

test("S3: a program that differs from the plan, or cannot be read, stops D0", async () => {
  const venue = VENUE_PROGRAMS["raydium-launchlab"][1];
  for (const programs of [{ [venue]: { bytes: Buffer.from("upgraded") } }, { [venue]: { owner: "BPFLoader1111111111111111111111111111111111" } },
    { [venue]: null }, { [STANDARD_PROGRAMS[2]]: { bytes: Buffer.alloc(0) } }]) {
    const s = scenario("drift");
    const result = await run(s.args("--preflight"), { devnet: fakeDevnet({ programs }) });
    assert.equal(result.code, 3, result.err);
    assert.match(result.err, /^STOP S3 \[evidence\]/);
    assert.equal(record(s.evidence, "STOP-D0.devnet.json").stop, "S3");
    assertNotPassed(summaryOf(s), result.code);
  }
});

test("D5: with D0-D4 recorded, every pre-send check runs and the send is still refused", async () => {
  const s = scenario("launch-boundary");
  seed(s, throughStep("D4"));
  const result = await run(s.args("--step", "launch"));
  assert.equal(result.code, 2, result.err);
  const d5 = record(s.evidence, "D5-launch.devnet.json");
  assert.equal(d5.status, "blocked");
  assert.equal(d5.stopClass, "decision");
  for (const pattern of STANDING) assert.ok(d5.reasons.some(text => pattern.test(text)));
  assert.deepEqual(d5.checks, ["W1", "W6", "S3", "W3", "S6", "S7"]);
  // Independent arithmetic: 5 SOL minus the launch worst case.
  assert.equal(d5.balanceLamports, "5000000000");
  assert.equal(d5.projection.worstCaseLamports, LAUNCH_WORST.toString());
  assert.equal(d5.projection.balanceAfterLamports, (5n * SOL - LAUNCH_WORST).toString());
  assert.equal(d5.cluster, "devnet");
  assert.equal(d5.mode, "dry-run");
  const summary = summaryOf(s);
  assertNotPassed(summary, result.code);
  assert.deepEqual(summary.steps, { ...throughStep("D4"), D5: "blocked", D6: "not-run", D7: "not-run", D8: "not-run",
    D9: "not-run", D10: "not-run", D11: "not-run" });
  assert.equal(summary.transactionsSent, 0);
});

test("S7 at the send boundary: the balance after the worst case must stay at or above the floor", async () => {
  const exact = 2n * SOL + LAUNCH_WORST;
  for (const [balance, code] of [[exact, 2], [exact - 1n, 3], [10n * SOL + 1n, 3]]) {
    const s = scenario("launch-floor-" + balance);
    seed(s, throughStep("D4"));
    const result = await run(s.args("--step", "launch"), { devnet: fakeDevnet({ balance }) });
    assert.equal(result.code, code, balance + ": " + result.err);
    if (code === 3) {
      assert.match(result.err, /^STOP S7 \[process\]/);
      assert.equal(record(s.evidence, "STOP-D5.devnet.json").stop, "S7");
      assert.equal(summaryOf(s).steps.D5, "stopped");
    } else assert.equal(record(s.evidence, "D5-launch.devnet.json").projection.balanceAfterLamports, (2n * SOL).toString());
    assertNotPassed(summaryOf(s), result.code);
  }
});

test("S3 and S1 at the send boundary: programs are re-read against D0 and the cluster re-verified", async () => {
  const changed = scenario("launch-drift");
  seed(changed, throughStep("D4"), { D0: { programs: changed.plan.programs.map((row, index) =>
    ({ ...row, status: "observed", executableSha256: index === 5 ? "0".repeat(64) : row.executableSha256 })) } });
  let result = await run(changed.args("--step", "launch"));
  assert.equal(result.code, 3);
  assert.match(result.err, /^STOP S3 \[evidence\]: Detected program change/);
  assertNotPassed(summaryOf(changed), result.code);

  const wrong = scenario("launch-mainnet");
  seed(wrong, throughStep("D4"));
  result = await run(wrong.args("--step", "launch"), { devnet: fakeDevnet({ genesis: MAINNET_GENESIS }) });
  assert.equal(result.code, 3);
  assert.match(result.err, /^STOP S1 \[boundary\]/);
  assert.equal(record(wrong.evidence, "STOP-D5.devnet.json").cluster, "unknown");
  assertNotPassed(summaryOf(wrong), result.code);
});

test("D5-D11: a send or receipt step without its earlier steps recorded is blocked, never run", async () => {
  for (const [name, id] of [["launch", "D5"], ["buy", "D6"], ["sell", "D7"], ["migrate", "D8"], ["receipt", "D9"], ["claim", "D10"], ["recovery-drill", "D11"]]) {
    const s = scenario("early-" + name);
    const result = await run(s.args("--step", name));
    assert.equal(result.code, 2, name + ": " + result.err);
    assert.match(result.err, new RegExp(id + " needs D"));
    const step = record(s.evidence, RECORD_FILES[id] + ".devnet.json");
    assert.equal(step.status, "blocked");
    assert.equal(step.stopClass, "process");
    assert.equal(step.cluster, "unknown", "the block comes before any devnet read");
    assertNotPassed(summaryOf(s), result.code);
  }
});

test("D8: without a scaled target migration is unsupported, and the run is then incomplete, not passed", async () => {
  const s = scenario("migrate-unsupported");
  seed(s, throughStep("D7"));
  let result = await run(s.args("--step", "migrate"));
  assert.equal(result.code, 0, result.err);
  const d8 = record(s.evidence, "D8-migrate.devnet.json");
  assert.equal(d8.status, "unsupported");
  assert.match(d8.reason, /no approved devnet-scaled graduation target/);
  assert.equal(existsSync(join(s.evidence, "summary.devnet.json")), false);
  result = await run(s.args("--step", "closeout"));
  assert.equal(result.code, 2);
  const summary = summaryOf(s);
  assertNotPassed(summary, result.code);
  assert.equal(summary.status, "incomplete");
  assert.equal(summary.steps.D8, "unsupported");
  assert.equal(summary.steps.D9, "not-run");

  // With a scaled target the migration reaches the send boundary and is refused there.
  const scaled = scenario("migrate-scaled", { plan: planJson({ graduation: 500_000_000 }) });
  seed(scaled, throughStep("D7"));
  result = await run(scaled.args("--step", "migrate"));
  assert.equal(result.code, 2, result.err);
  const blocked = record(scaled.evidence, "D8-migrate.devnet.json");
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.projection.worstCaseLamports, "450015000");
});

test("D9-D11: receipt, claim and recovery drill end blocked at their boundary", async () => {
  const receipt = scenario("receipt");
  seed(receipt, throughStep("D8"));
  let result = await run(receipt.args("--step", "receipt"));
  assert.equal(result.code, 2);
  assert.match(result.err, /D9 reconciles landed transactions; none can exist before the send path does/);
  assertNotPassed(summaryOf(receipt), result.code);

  const claim = scenario("claim");
  seed(claim, { D0: "passed", D9: "passed" });
  result = await run(claim.args("--step", "claim"));
  assert.equal(result.code, 2, result.err);
  const d10 = record(claim.evidence, "D10-claim.devnet.json");
  assert.equal(d10.status, "blocked");
  assert.deepEqual(d10.checks, ["W1", "W6", "S3"], "no claim spend is planned: D10 sends nothing");
  assertNotPassed(summaryOf(claim), result.code);

  const drill = scenario("drill");
  seed(drill, { D0: "passed", D9: "passed" });
  result = await run(drill.args("--step", "recovery-drill"));
  assert.equal(result.code, 2, result.err);
  const d11 = record(drill.evidence, "D11-recovery-drill.devnet.json");
  assert.equal(d11.status, "blocked");
  assert.equal(d11.projection.worstCaseLamports, DRILL_WORST.toString());
  assert.equal(d11.projection.balanceAfterLamports, (5n * SOL - DRILL_WORST).toString());
  for (const pattern of STANDING) assert.ok(d11.reasons.some(text => pattern.test(text)));
  assertNotPassed(summaryOf(drill), result.code);

  // D10 with D9 recorded but no D0 record: the run fails closed, whatever the exit path.
  const orphan = scenario("claim-no-d0");
  seed(orphan, { D9: "passed" });
  result = await run(orphan.args("--step", "claim"));
  assert.notEqual(result.code, 0);
  if (existsSync(join(orphan.evidence, "summary.devnet.json"))) assertNotPassed(summaryOf(orphan), result.code);
});

test("S10: a recorded step is never overwritten, and the summary keeps its recorded status", async () => {
  const s = scenario("rerun-recorded");
  seed(s, throughStep("D5"));
  const before = readFileSync(join(s.evidence, "D5-launch.devnet.json"), "utf8");
  const result = await run(s.args("--step", "launch"));
  assert.equal(result.code, 3);
  assert.match(result.err, /^STOP S10 \[process\]: D5 is already recorded in this run id/);
  assert.equal(readFileSync(join(s.evidence, "D5-launch.devnet.json"), "utf8"), before);
  assert.equal(record(s.evidence, "STOP-start.devnet.json").stop, "S10");
  const summary = summaryOf(s);
  assertNotPassed(summary, result.code);
  assert.equal(summary.steps.D5, "passed", "round-2 finding: the re-run does not turn a recorded pass into stopped");
});

test("S10: a closed run id refuses further work and leaves its evidence untouched", async () => {
  const s = scenario("closed-run");
  await run(s.args("--step", "closeout"));
  const before = files(s.evidence).map(name => [name, readFileSync(join(s.evidence, name), "utf8")]);
  for (const argv of [s.args("--preflight"), s.args("--step", "closeout"), s.args("--send")]) {
    const result = await run(argv);
    assert.equal(result.code, 3);
    assert.match(result.err, /^STOP S10 \[process\]: This run id is closed/);
    assert.equal(result.calls.length, 0);
  }
  assert.deepEqual(files(s.evidence).map(name => [name, readFileSync(join(s.evidence, name), "utf8")]), before);
  // An earlier record from another plan, run id or mode in the same folder ends the run (S10, exit 3)
  // instead of being trusted. Each binding is broken on its own, so dropping any one of them fails a case.
  for (const [name, extra] of [
    ["other-plan", { D2: { planSha256: "0".repeat(64) } }],
    ["other-run", { D0: { runId: "devnet-e2e-20261212T0931Z" } }],
    ["other-mode", { D1: { mode: "send" } }],
  ]) {
    const other = scenario(name);
    seed(other, throughStep("D4"), extra);
    const result = await run(other.args("--step", "launch"));
    assert.equal(result.code, 3, name + ": " + result.err);
    assert.match(result.err, /^STOP S10 \[process\]: An earlier record belongs to another run id, plan or mode/m, name);
    assert.ok(!existsSync(join(other.evidence, "D5-launch.devnet.json")) || record(other.evidence, "D5-launch.devnet.json").status !== "passed", name);
  }
});

// Spec S10, "evidence cannot be written": a write that fails is a stop, and a close-out that cannot be
// recorded is never a pass (exit 3, not 0). Each case below fails if the script swallows the write error,
// drops the 0 -> 3 change, overwrites an existing file, or returns 0 when the summary is missing.
const snapshot = (dir, except) => files(dir).filter(name => name !== except).map(name => [name, readFileSync(join(dir, name), "utf8")]);
const EVERY_STEP = { ...throughStep("D11"), D8: "unsupported" };

test("S10: a close-out whose summary path is taken by a link is not recorded and exits 3, never 0", async () => {
  const s = scenario("closeout-link");
  seed(s, EVERY_STEP);
  const before = snapshot(s.evidence);
  // A dangling link: the run id is not closed (no summary file exists), but an exclusive create must
  // refuse the link instead of writing through it to its target.
  const target = join(s.base, "summary-link-target.json");
  symlinkSync(target, join(s.evidence, "summary.devnet.json"));
  const result = await run(s.args("--step", "closeout"));
  assert.equal(result.code, 3, result.err);
  assert.match(result.err, /Close-out could not be recorded \(S10\): the run is not recorded as passed\./);
  assert.equal(existsSync(target), false, "the summary was written through the link");
  assert.ok(lstatSync(join(s.evidence, "summary.devnet.json")).isSymbolicLink());
  assert.deepEqual(snapshot(s.evidence, "summary.devnet.json"), before);
});

test("S10: an unwritable evidence folder leaves no summary and never exits 0", { skip: process.getuid?.() === 0 && "root ignores folder modes" }, async () => {
  // Every step recorded as passing: only the missing summary keeps this run from exit 0.
  const closeout = scenario("closeout-read-only");
  seed(closeout, EVERY_STEP);
  // D0-D4 recorded: D5 ends blocked at its boundary, and neither its record nor the summary can be written.
  const launch = scenario("launch-read-only");
  seed(launch, throughStep("D4"));
  const before = [snapshot(closeout.evidence), snapshot(launch.evidence)];
  let results;
  try {
    chmodSync(closeout.evidence, 0o500);
    chmodSync(launch.evidence, 0o500);
    results = [await run(closeout.args("--step", "closeout")), await run(launch.args("--step", "launch"))];
  } finally {
    chmodSync(closeout.evidence, 0o700);
    chmodSync(launch.evidence, 0o700);
  }
  const [closed, launched] = results;
  assert.equal(closed.code, 3, closed.err);
  assert.match(closed.err, /Close-out could not be recorded \(S10\): the run is not recorded as passed\./);
  assert.equal(launched.code, 2, launched.err);
  assert.match(launched.err, /^BLOCKED \[decision\] before any send:/);
  assert.match(launched.err, /^The blocked step could not be recorded\.$/m);
  assert.match(launched.err, /^Close-out could not be recorded\.$/m);
  assert.deepEqual([snapshot(closeout.evidence), snapshot(launch.evidence)], before, "a record was written or changed");
});

test("S10: a stop whose record file already exists does not overwrite it, and the run still exits 3", async () => {
  const s = scenario("stop-record-exists");
  seed(s, throughStep("D5"));
  const stale = "test fixture: an earlier STOP record, not evidence\n";
  writeFileSync(join(s.evidence, "STOP-start.devnet.json"), stale, { mode: 0o600, flag: "wx" });
  const result = await run(s.args("--step", "launch"));
  assert.equal(result.code, 3, result.err);
  assert.match(result.err, /^STOP S10 \[process\]: D5 is already recorded in this run id/);
  assert.match(result.err, /^The stop could not be recorded\.$/m);
  assert.equal(readFileSync(join(s.evidence, "STOP-start.devnet.json"), "utf8"), stale);
  const summary = summaryOf(s);
  assertNotPassed(summary, result.code);
  assert.equal(summary.status, "stopped");
});

test("R6-R11 D12: close-out spend, plan and floor arithmetic; passed only with every step passing, the floor held and the spend within the plan", async () => {
  const everyStep = { ...throughStep("D11"), D8: "unsupported" };
  // Opening 5 SOL (seeded D0). Spend = opening - closing; within plan when spend <= 1.5 SOL; floor held when closing >= 2 SOL.
  // Owner rule (8 Dec R1, spec 4.2): a pass needs the floor held and the spend within the plan. A broken floor
  // is a hard stop S7, a spend above the plan total S6 (exit 3); the floor's S7 is named when both broke.
  // (Follow-up of the devnet-02-fix1 round-1 medium and the devnet-02b-tests review: devnet-02c-closeout-floor.)
  for (const [closing, spend, withinPlan, floorHeld] of [
    [4_250_000_000n, 750_000_000n, true, true],
    [3_500_000_000n, 1_500_000_000n, true, true],
    [3_499_999_999n, 1_500_000_001n, false, true],
    [2_000_000_000n, 3_000_000_000n, false, true],
    [1_999_999_999n, 3_000_000_001n, false, false],
  ]) {
    const s = scenario("closeout-" + closing);
    seed(s, everyStep);
    const result = await run(s.args("--step", "closeout"), { devnet: fakeDevnet({ balance: closing }) });
    const summary = summaryOf(s);
    assert.equal(summary.exitCode, result.code, "the summary records the process exit code");
    assert.deepEqual(summary.steps, everyStep, "every step has a passing record: only the balance check decides");
    if (withinPlan && floorHeld) {
      assert.equal(result.code, 0, result.err);
      assert.equal(summary.status, "passed");
      assert.equal(summary.stop, undefined);
      assert.equal(summary.reason, undefined);
    } else {
      const [id, broken] = floorHeld ? ["S6", /the cumulative spend is above the plan total/] : ["S7", /the closing balance is below the plan floor/];
      assertNotPassed(summary, result.code);
      assert.equal(result.code, 3, "closing " + closing + ": " + result.err);
      assert.equal(summary.status, "stopped");
      assert.deepEqual(Object.keys(summary.stop).sort(), ["id", "reason", "stopClass"]);
      assert.equal(summary.stop.id, id, "stop at closing " + closing);
      assert.equal(summary.stop.stopClass, "process");
      assert.match(summary.stop.reason, /^D12: /);
      assert.match(summary.stop.reason, broken);
      if (!withinPlan) assert.match(summary.stop.reason, /the cumulative spend is above the plan total/);
      assert.match(result.err, new RegExp("^STOP " + id + " \\[process\\]: D12: .* The run is not a pass\\.$", "m"));
    }
    assert.equal(summary.openingBalanceLamports, "5000000000");
    assert.equal(summary.closingBalanceLamports, closing.toString());
    assert.equal(summary.cumulativeSpendLamports, spend.toString());
    assert.equal(summary.planTotalLamports, "1500000000");
    assert.equal(summary.floorLamports, "2000000000");
    assert.equal(summary.withinPlan, withinPlan, "within plan at closing " + closing);
    assert.equal(summary.floorHeld, floorHeld, "floor held at closing " + closing);
    assert.equal(summary.transactionsSent, 0);
  }
  // Every step passing, but a balance was not observed: missing evidence is never a pass. An unreadable
  // closing balance, or a D0 record without an opening balance, leaves a check `unknown`: incomplete,
  // exit 2. A floor seen broken still stops (S7), whatever else is unknown.
  for (const [name, closing, opening, figures, outcome] of [
    ["closing-unreadable", null, "5000000000",
      { closingBalanceLamports: "unknown", cumulativeSpendLamports: "unknown", floorHeld: "unknown", withinPlan: "unknown" }, ["incomplete", 2]],
    ["opening-missing", 4_250_000_000n, undefined,
      { closingBalanceLamports: "4250000000", cumulativeSpendLamports: "unknown", floorHeld: true, withinPlan: "unknown" }, ["incomplete", 2]],
    ["opening-missing-floor-broken", 1_999_999_999n, undefined,
      { closingBalanceLamports: "1999999999", cumulativeSpendLamports: "unknown", floorHeld: false, withinPlan: "unknown" }, ["stopped", 3, "S7"]],
  ]) {
    const s = scenario("closeout-" + name);
    seed(s, everyStep, { D0: { openingBalanceLamports: opening } });
    const devnet = closing === null ? fakeDevnet({ failBalance: true }) : fakeDevnet({ balance: closing });
    const result = await run(s.args("--step", "closeout"), { devnet });
    const summary = summaryOf(s);
    assertNotPassed(summary, result.code);
    assert.equal(result.code, outcome[1], name + ": " + result.err);
    assert.equal(summary.status, outcome[0], name);
    assert.deepEqual(summary.steps, everyStep);
    assert.equal(summary.openingBalanceLamports, opening ?? "unknown", name);
    for (const [field, value] of Object.entries(figures)) assert.equal(summary[field], value, name + ": " + field);
    assert.equal(summary.planTotalLamports, "1500000000");
    assert.equal(summary.floorLamports, "2000000000");
    assert.equal(summary.transactionsSent, 0);
    if (outcome[0] === "incomplete") {
      assert.equal(summary.stop, undefined, name);
      assert.match(summary.reason, /^D12: the floor check or the plan total is unknown .*missing evidence is never a pass$/);
      assert.match(result.err, /^INCOMPLETE: D12: /m);
    } else {
      assert.equal(summary.stop.id, outcome[2], name);
      assert.match(summary.stop.reason, /the closing balance is below the plan floor/);
      assert.doesNotMatch(summary.stop.reason, /plan total/, "an unknown spend is not reported as above the plan");
    }
  }
  // One step short of a passing record: incomplete, exit 2.
  for (const missing of ["D3", "D11"]) {
    const s = scenario("closeout-missing-" + missing);
    const steps = { ...everyStep };
    delete steps[missing];
    seed(s, steps);
    const result = await run(s.args("--step", "closeout"));
    assert.equal(result.code, 2);
    const summary = summaryOf(s);
    assertNotPassed(summary, result.code);
    assert.equal(summary.status, "incomplete");
    assert.equal(summary.steps[missing], "not-run");
  }
});

test("D12 (follow-up of #173): the step text and the spec name S7, S6 and `incomplete` as the close-out applies them", async () => {
  // With every step passing, the close-out is run against a broken floor, an overspent plan total and an unread balance.
  const seen = [];
  for (const [name, devnet] of [["floor", fakeDevnet({ balance: 1_999_999_999n })], ["spend", fakeDevnet({ balance: 3_499_999_999n })],
    ["unread", fakeDevnet({ failBalance: true })]]) {
    const s = scenario("closeout-text-" + name);
    seed(s, EVERY_STEP);
    const result = await run(s.args("--step", "closeout"), { devnet });
    seen.push([summaryOf(s).stop?.id ?? summaryOf(s).status, result.code]);
  }
  assert.deepEqual(seen, [["S7", 3], ["S6", 3], ["incomplete", 2]]);
  const { stops: text } = STEPS.find(step => step.id === "D12");
  const spec = readFileSync(join(repo, "docs", "bark", "backend", "DEVNET-E2E-REHEARSAL.md"), "utf8");
  const start = spec.indexOf("#### D12. Close-out"), end = spec.indexOf("\n## 4. Wallet rules");
  assert.ok(start >= 0 && end > start, "the spec has its D12 section");
  const condition = spec.slice(start, end).split("- **Stop condition:**")[1];
  assert.ok(condition, "the spec's D12 section has a stop condition");
  for (const [label, words] of [["step text", text], ["spec", condition]]) {
    assert.doesNotMatch(words, /^\s*none\b/, label + ": a close-out can stop since #173");
    for (const [outcome] of seen) assert.match(words, new RegExp("\\b" + outcome + "\\b"), label + " names " + outcome);
    assert.ok(words.indexOf("S7") < words.indexOf("S6"), label + ": S7 comes first, as it wins when both checks break");
    assert.match(words, /exit `?3\b/, label);
    assert.match(words, /`incomplete`, exit `?2/, label);
    assert.match(words, /`unknown`, never 0/, label);
    assert.match(words, /never a pass \(S10\)/, label);
  }
  // The offline plan prints the step text as it is.
  assert.ok((await run(["--dry-run"])).out.split("\n").includes("      evidence: summary.devnet.json; stops: " + text));
});

test("Phase L: the keypair must be unset, and a missing toolchain blocks with a summary that is not passed", async () => {
  const s = scenario("localnet");
  const validator = join(s.base, "no-solana-test-validator");
  const argv = ["--target", "localnet", "--plan", s.planPath, "--run-id", RUN, "--validator", validator];
  let result = await run([...argv, "--evidence-dir", join(s.base, "with-keypair")], { environment: { keypair: join(s.base, "devnet.json") } });
  assert.equal(result.code, 3);
  assert.match(result.err, /^STOP W2 \[boundary\]: BARK_DEVNET_KEYPAIR must be unset for Phase L/);
  assert.equal(record(join(s.base, "with-keypair"), "L3-summary.localnet.json").status, "stopped");

  // `npm` is not on the (empty) PATH the script gives its children, so L1 cannot start.
  const evidence = join(s.base, "no-toolchain");
  result = await run([...argv, "--evidence-dir", evidence]);
  assert.equal(result.code, 2, result.err);
  assert.match(result.err, /^BLOCKED \[toolchain\] before any send:/);
  assert.equal(result.calls.length, 0, "Phase L makes no devnet call");
  assert.deepEqual(files(evidence), ["L1-test-localnet.localnet.json", "L1-test-localnet.localnet.log", "L3-summary.localnet.json"]);
  assert.equal(record(evidence, "L1-test-localnet.localnet.json").status, "blocked");
  const summary = record(evidence, "L3-summary.localnet.json");
  assertNotPassed(summary, result.code);
  assert.deepEqual(summary.steps, { L1: "blocked", L2: "not-run", L3: "not-run" });
  assert.equal(summary.label, "localnet rehearsal: synthetic");
  assert.equal(summary.synthetic, true);
});

test("S12: an unset, unsupported or non-devnet frontier profile blocks devnet mode before any network call", () => {
  // A separate process, so the profile is read afresh. Its fetch refuses and reports any call.
  const preload = "data:text/javascript," + encodeURIComponent(
    "globalThis.fetch = async () => { process.stderr.write('OFFLINE-TEST-FETCH-CALLED\\n'); throw new TypeError('offline test'); };");
  for (const [profile, reason] of [[undefined, /BARK_FRONTIER_PROFILE is unset or unsupported \(S12\)/],
    ["mainnet", /BARK_FRONTIER_PROFILE is unset or unsupported \(S12\)/], ["test", /BARK_FRONTIER_PROFILE=devnet is required/]]) {
    const s = scenario("profile-" + (profile ?? "unset"));
    const childEnv = profile === undefined ? {} : { BARK_FRONTIER_PROFILE: profile };
    const result = spawnSync(process.execPath, ["--import", preload, SCRIPT, ...s.args("--preflight")],
      { cwd: repo, env: childEnv, encoding: "utf8", timeout: 60_000 });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /^BLOCKED \[decision\] before any send:/m);
    assert.match(result.stderr, reason);
    assert.ok(!result.stderr.includes("OFFLINE-TEST-FETCH-CALLED"), "devnet mode called fetch before the profile check");
    const summary = summaryOf(s);
    assertNotPassed(summary, result.status);
    assert.equal(summary.cluster, "unknown");
    assert.equal(summary.profile, "unknown");
    assert.equal(record(s.evidence, "D0-preflight.devnet.json").status, "blocked");
  }
});

// =====================================================================================
// Follow-ups of the devnet-08 review (queue item devnet-08b-ceiling-from-policy, plan-03): the Money 15 A
// copy cannot drift from policy.ts, its warnings reach the evidence, and a stop before any run writes nothing.
// Unlike the header above says of the file, the item's implementer wrote these tests, as the item asked; they
// check text, records and a constant copy, not money arithmetic, and are no independent check.
// =====================================================================================

const POLICY = join(repo, "packages", "execution", "src", "policy.ts");
/**
 * The value of the one `export const <name> = <integer literal>;` line of policy.ts, as a bigint. It
 * fails closed: a missing or repeated declaration, or any other form (an expression, a type annotation,
 * an exponent, a trailing comment), throws, so a drift can never pass by going unread.
 */
function policyLamports(source, name) {
  const found = [...source.matchAll(new RegExp("^export const " + name + " = ([0-9][0-9_]*);$", "gm"))];
  if (found.length !== 1) throw new Error(name + ": expected one integer literal declaration in policy.ts, found " + found.length);
  return BigInt(found[0][1].replaceAll("_", ""));
}

test("Money 15 A drift: the script's ceiling and warn line equal the reviewed constants in packages/execution/src/policy.ts", () => {
  const source = readFileSync(POLICY, "utf8");
  const policy = { max: policyLamports(source, "MAX_PRIORITY_PLUS_TIP_LAMPORTS"),
    warnAbove: policyLamports(source, "WARN_PRIORITY_PLUS_TIP_LAMPORTS") };
  // Three sources agree: the decision text (CEILING and WARN_LINE above), policy.ts and the script's frozen copy.
  assert.deepEqual(policy, { max: CEILING, warnAbove: WARN_LINE });
  assert.deepEqual({ ...PRIORITY_PLUS_TIP }, policy);
  // The reader cannot pass vacuously: a changed value reads as that value, and any other form or count refuses.
  for (const name of ["MAX_PRIORITY_PLUS_TIP_LAMPORTS", "WARN_PRIORITY_PLUS_TIP_LAMPORTS"]) {
    const [line] = source.match(new RegExp("^export const " + name + " = .*$", "m"));
    const declare = rest => "export const " + name + rest;
    assert.equal(policyLamports(source.replace(line, declare(" = 20_000_000;")), name), 20_000_000n, name);
    assert.equal(policyLamports(source.replace(line, declare(" = 1_000_001;")), name), WARN_LINE + 1n, name);
    for (const changed of [declare(" = 2 * 5_000_000;"), declare(": number = 10_000_000;"), declare(" = 1e7;"),
      declare(" = 10_000_000; // raised"), "", line + "\n" + line])
      assert.throws(() => policyLamports(source.replace(line, changed), name), /expected one integer literal declaration/, name + ": " + changed);
  }
});

test("Money 15 A: the S6 hard-stop line takes its amount from the constant, and no code line hard-codes one", async () => {
  const { code, out } = await run(["--dry-run"]);
  assert.equal(code, 0);
  assert.deepEqual(out.split("\n").filter(line => line.startsWith("  S6 ")), ["  S6 [process] spend above the step budget, "
    + "the per-transaction limit or the plan total, or a priority fee plus tip above 0.010000000 SOL in one transaction (Money 15 A)"]);
  // Comments may name the decided amounts. Code must format them from PRIORITY_PLUS_TIP, so no literal such as
  // 0.01 SOL, 0.001 SOL or 0.010000000 SOL may sit in a line of code.
  const codeLines = SOURCE.split("\n").filter(line => !/^\s*(?:\/\/|\/\*\*|\*)/.test(line));
  for (const kept of ['  ["S6", "process", ', "      + \"; priority fee plus tip <= \"", "    throw new Stop(\"S6\", \"process\", \"Plan: \" + at"])
    assert.ok(codeLines.some(line => line.startsWith(kept)), "the filter keeps the code line " + kept.trim());
  for (const line of codeLines) assert.doesNotMatch(line, /\b0\.0*10*\s?SOL\b/, line.trim());
  for (const sample of ["0.01 SOL", "0.001 SOL", "0.010000000 SOL", "0.001000000 SOL"]) assert.match(sample, /\b0\.0*10*\s?SOL\b/);
});

test("Money 15 A: every record of a run carries the plan's warnings as planWarnings, D0 and the summary included", async () => {
  // Two warned transactions, in plan order: the launch at the ceiling and the buy one lamport over the warn line.
  const warnedPlan = () => {
    const json = withPriority(WARN_LINE + 1n);
    json.steps.launch.transactions[0].priorityFeeLamports = Number(CEILING);
    return json;
  };
  const expected = ["steps.launch.transactions[0]: priority fee plus tip of 0.010000000 SOL is above the 0.001000000 SOL "
    + "warn line (owner decision Money 15 A)", WARNED_1_000_001];
  const everyRecord = (s, want) => {
    const names = files(s.evidence).filter(name => name.endsWith(".json"));
    assert.ok(names.length >= 2, names.join(", "));
    for (const name of names) assert.deepEqual(record(s.evidence, name).planWarnings, want, name);
    return names;
  };

  // D0 blocked at W2 (no keypair): the D0 record and the summary hold both warnings; the console prints each once.
  const blocked = scenario("money15-records-blocked", { plan: warnedPlan() });
  let result = await run(blocked.args("--preflight"));
  assert.equal(result.code, 2, result.err);
  assert.equal(record(blocked.evidence, "D0-preflight.devnet.json").status, "blocked");
  assert.deepEqual(everyRecord(blocked, expected), ["D0-preflight.devnet.json", "summary.devnet.json"]);
  assert.deepEqual(result.out.split("\n").filter(line => line.includes("Warning")), expected.map(text => "Warning: " + text));

  // D0 stopped (mainnet genesis, S1): the STOP record and the summary keep them.
  const stopped = scenario("money15-records-stopped", { plan: warnedPlan() });
  result = await run(stopped.args("--preflight"), { devnet: fakeDevnet({ genesis: MAINNET_GENESIS }) });
  assert.equal(result.code, 3, result.err);
  assert.deepEqual(everyRecord(stopped, expected), ["STOP-D0.devnet.json", "summary.devnet.json"]);
  assert.equal(summaryOf(stopped).status, "stopped");

  // A later step, blocked at its send boundary: its record and the summary carry them too (seeded D0-D4 are fixtures).
  const launch = scenario("money15-records-launch", { plan: warnedPlan() });
  seed(launch, throughStep("D4"));
  result = await run(launch.args("--step", "launch"));
  assert.equal(result.code, 2, result.err);
  assert.deepEqual(record(launch.evidence, "D5-launch.devnet.json").planWarnings, expected);
  assert.deepEqual(summaryOf(launch).planWarnings, expected);

  // The Phase L summary as well (toolchain block: npm is not on the empty PATH).
  const local = scenario("money15-records-localnet", { plan: warnedPlan() });
  result = await run(["--target", "localnet", "--plan", local.planPath, "--run-id", RUN, "--evidence-dir", local.evidence,
    "--validator", join(local.base, "no-solana-test-validator")]);
  assert.equal(result.code, 2, result.err);
  assert.deepEqual(everyRecord(local, expected), ["L1-test-localnet.localnet.json", "L3-summary.localnet.json"]);

  // Exactly at the warn line: an empty list in every record, never a missing field.
  const quiet = scenario("money15-records-quiet", { plan: withPriority(WARN_LINE) });
  result = await run(quiet.args("--preflight"));
  assert.equal(result.code, 2, result.err);
  assert.deepEqual(everyRecord(quiet, []), ["D0-preflight.devnet.json", "summary.devnet.json"]);
  for (const name of files(quiet.evidence)) assert.ok(Object.hasOwn(record(quiet.evidence, name), "planWarnings"), name);
});

test("Section 5: a hard stop before the run starts writes nothing and runs no close-out, as the spec now says", async () => {
  const noFloor = planJson();
  delete noFloor.floorLamports;
  const feeOn = planJson();
  feeOn.feeConfig.barkFeeBps = 1;
  for (const [id, s, options] of [
    ["S9", scenario("early-mainnet-read"), { environment: { mainnetRead: "1" } }],
    ["S1", scenario("early-rpc-override"), { environment: { rpcUrl: DEVNET_RPC } }],
    ["S7", scenario("early-no-floor", { plan: noFloor })],
    ["S11", scenario("early-fee", { plan: feeOn })],
    ["S6", scenario("early-ceiling", { plan: withPriority(CEILING + 1n) })],
  ]) {
    for (const argv of [s.args("--preflight"), s.args("--step", "closeout")]) {
      const result = await run(argv, options);
      assert.equal(result.code, 3, id + ": " + result.err);
      assert.match(result.err, new RegExp("^STOP " + id + " \\["), id);
      assert.doesNotMatch(result.out, /^Summary: /m, id + ": no close-out");
      assert.equal(result.calls.length, 0, id);
    }
    assert.deepEqual(files(join(s.base, "evidence")), [], id + ": nothing is written");
  }
  // S10 before the run: evidence inside a repository is never created, and a closed run id stays as it was.
  const inRepo = scenario("early-evidence-in-repo");
  const inside = join(repo, "scripts", "frontier", "devnet-e2e-early-stop-probe-" + process.pid);
  let result = await run(["--target", "devnet", "--plan", inRepo.planPath, "--run-id", RUN, "--evidence-dir", inside, "--step", "closeout"]);
  assert.equal(result.code, 3, result.err);
  assert.match(result.err, /^STOP S10 \[process\]: The evidence directory must be/);
  assert.equal(existsSync(inside), false);
  const closed = scenario("early-closed-run");
  assert.equal((await run(closed.args("--step", "closeout"))).code, 2);
  const before = snapshot(closed.evidence);
  result = await run(closed.args("--step", "closeout"));
  assert.equal(result.code, 3, result.err);
  assert.match(result.err, /^STOP S10 \[process\]: This run id is closed/);
  assert.doesNotMatch(result.out, /^Summary: /m);
  assert.deepEqual(snapshot(closed.evidence), before);

  // The spec: the STOP record and close-out are promised for a stop during a run only, and the early stops are named.
  const spec = readFileSync(join(repo, "docs", "bark", "backend", "DEVNET-E2E-REHEARSAL.md"), "utf8");
  const start = spec.indexOf("## 5. Hard stop conditions"), end = spec.indexOf("\n| # | Condition |", start);
  assert.ok(start >= 0 && end > start, "the spec has its section 5 preamble");
  const preamble = spec.slice(start, end);
  assert.doesNotMatch(preamble, /On any hard stop/);
  assert.match(preamble, /^On a hard stop during a run the script: .*writes `\$EVID\/STOP-<step>\.devnet\.json`.*runs D12 close-out/m);
  const early = preamble.split("\n").find(line => line.startsWith("A run starts only after"));
  assert.ok(early, "the spec names the stops before a run");
  assert.match(early, /writes nothing: no STOP record, no close-out and no summary/);
  assert.match(early, /exits `3`/);
  assert.match(early, /every plan-check refusal/);
  for (const stop of ["S1", "S9", "S10"]) assert.match(early, new RegExp("\\b" + stop + "\\b"), stop);
});

// =====================================================================================
// The disposable wallet of a v2 plan (queue item p0-m2-c6-fresh-wallet-binding). Written in the session that
// wrote the code under test, so these are no independent check. The limits below come from the owner's text.
// =====================================================================================

const rules = await import("@bark/frontier-gates/devnet-wallet-binding");
const { devnetWalletReader } = await import("@bark/frontier-gates/keys");
// The address of a public test key with a fixed seed. Nobody funds it.
const WALLET_SEED = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, 9)]);
const WALLET = b58encode(Buffer.from(createPublicKey(createPrivateKey({ format: "der", type: "pkcs8", key: WALLET_SEED }))
  .export({ format: "jwk" }).x, "base64url"));
const TERMS = { genesisHash: DEVNET_GENESIS, singleUse: true, fundingLamports: 4_000_000_000, transactionCapLamports: 500_000_000,
  cumulativeCapLamports: 1_200_000_000, floorLamports: 2_000_000_000, priorityPlusTipCapLamports: 1_000_000, maxTransactions: 12 };
/** The v1 fixture as a v2 plan: its own wallet and limits, and a tip per transaction. */
function planV2(address = WALLET, change = () => {}) {
  const { floorLamports, runTotalLamports, steps, ...rest } = planJson();
  for (const step of Object.values(steps)) for (const row of step.transactions) row.tipLamports = 0;
  const json = { ...rest, schema: "bark.devnet-e2e-plan.v2", wallet: { address, ...TERMS }, steps };
  change(json);
  return json;
}
const PLAN_V2_TOTAL = LAUNCH_WORST + 200_000_000n + 5_000n + 10_000n + 2_039_280n + 15_000n + DRILL_WORST;
const planBytes = json => Buffer.from(JSON.stringify(json, null, 2) + "\n");
const loadV2 = json => loadPlan(undefined, rules, planBytes(json));

test("v2 plan: it binds its wallet and limits to the digest of its exact bytes, and it is not approved", () => {
  const plan = loadV2(planV2());
  assert.deepEqual([plan.wallet.address, plan.floor, plan.runTotal, plan.approved], [WALLET, 2n * SOL, 6n * SOL / 5n, false]);
  // The least floor of a v2 plan is also the least one that the pre-send check accepts.
  assert.equal(plan.floor, LIMITS.floorMin);
  const spend = { balance: 5n * SOL / 2n, worstCase: SOL / 2n, stepSpent: 0n, stepBudget: SOL, runSpent: 0n, runTotal: plan.runTotal, floor: plan.floor };
  checkSpend(spend);
  assert.match(stops(() => checkSpend({ ...spend, balance: spend.balance - 1n }), "S7", "process").message, /below the floor/);
  assert.equal(plan.sha256, digest(planBytes(planV2())));
  assert.notEqual(loadV2(planV2(account(9))).sha256, plan.sha256);
  assert.match(stops(() => loadV2(planV2(APPROVED_ADDRESS)), "W2", "boundary").message, /old pinned wallet is not a disposable wallet/);
  // Neither format takes members of the other one, and a v2 plan needs the built rules.
  for (const change of [json => { json.floorLamports = 2_000_000_000; }, json => { json.runTotalLamports = 1; }, json => { delete json.wallet; },
    json => { delete json.steps.buy.transactions[0].tipLamports; }]) stops(() => loadV2(planV2(WALLET, change)), "S6", "process");
  stops(() => loadPlan(undefined, undefined, planBytes(planV2())), "S6", "process");
  refusesPlan(json => { json.wallet = { address: WALLET, ...TERMS }; }, "S6", "process");
  refusesPlan(json => { json.steps.buy.transactions[0].tipLamports = 0; }, "S6", "process");
  stops(() => loadPlan(undefined, rules, Buffer.from(JSON.stringify(planV2()))), "S6", "process");
});

test("v2 plan: every owner limit holds for the whole plan, to the lamport", () => {
  // The buy takes what the case needs: each row costs exactly its amount plus 5,000 lamports of network fee.
  const buys = (costs, extra = 0) => planV2(WALLET, json => {
    for (const step of Object.values(json.steps)) Object.assign(step, { budgetLamports: 1, transactions: [] });
    const row = amount => ({ ...tx(amount - 5_000, 5_000, 0), tipLamports: 0 });
    Object.assign(json.steps, { launch: { budgetLamports: 5_000, transactions: [row(5_000)] }, sell: { budgetLamports: 5_000, transactions: [row(5_000)] },
      "recovery-drill": { budgetLamports: 5_000, transactions: [row(5_000)] },
      buy: { budgetLamports: 1_200_000_000 - 15_000, transactions: [...costs.map(row), ...Array.from({ length: extra }, () => row(5_000))] } });
  });
  const refuses = (json, text) => assert.match(stops(() => loadV2(json), "S6", "process").message, text);
  const rest = 200_000_000 - 15_000;
  loadV2(buys([500_000_000, 500_000_000, rest]));
  refuses(buys([500_000_001]), /is above 0\.500000000 SOL for one transaction/);
  refuses(buys([500_000_000, 500_000_000, rest + 1]), /budget/);
  loadV2(buys([5_000], 8)); // 12 transactions with the other three steps
  refuses(buys([5_000], 9), /no transaction left/);
  const fee = (priority, tip) => planV2(WALLET, json => Object.assign(json.steps.buy.transactions[0], { priorityFeeLamports: priority, tipLamports: tip }));
  loadV2(fee(600_000, 400_000));
  refuses(fee(600_000, 400_001), /priority fee plus tip is above the plan's limit/);
  // A tighter plan is held to its own limits.
  refuses(planV2(WALLET, json => { json.wallet.transactionCapLamports = Number(LAUNCH_WORST) - 1; }), /One transaction would exceed/);
  refuses(planV2(WALLET, json => { json.wallet.floorLamports = Number(4n * SOL - PLAN_V2_TOTAL) + 1; }), /below the plan's floor/);
  loadV2(planV2(WALLET, json => { json.wallet.floorLamports = Number(4n * SOL - PLAN_V2_TOTAL); }));
  // The funding is one exact amount, and the floor is at least 2 SOL.
  for (const funding of [3_999_999_999, 4_000_000_001, 2_000_000_000])
    refuses(planV2(WALLET, json => { json.wallet.fundingLamports = funding; }), /breaks an owner limit: fundingLamports/);
  for (const floor of [1_999_999_999, 500_000_000, 0])
    refuses(planV2(WALLET, json => { json.wallet.floorLamports = floor; }), /breaks an owner limit: floorLamports/);
  refuses(planV2(WALLET, json => { json.wallet.maxTransactions = 13; }), /breaks an owner limit: maxTransactions/);
});

test("draft tool: it prints a canonical v2 plan and its digest offline, and it approves nothing", async () => {
  const s = scenario("draft-tool");
  const draft = (...extra) => run(["--draft-wallet-plan", "--plan", s.planPath, ...extra]);
  const bound = await draft("--wallet", WALLET);
  assert.equal(bound.code, 0, bound.err);
  assert.deepEqual(JSON.parse(bound.out), planV2());
  assert.equal(bound.err, "sha256 " + digest(Buffer.from(bound.out + "\n")) + " (not approved)");
  const unbound = await draft();
  assert.deepEqual(JSON.parse(unbound.out), planV2(null));
  assert.match(unbound.err, / \(not approved\); unbound draft: it names no wallet and cannot sign$/);
  // A v1 run total becomes the cumulative cap. The fixture's 1.5 SOL above was lowered to 1.2 SOL; a tighter one stays.
  for (const [runTotal, cap] of [[1_200_000_001, 1_200_000_000], [1_200_000_000, 1_200_000_000], [1_199_999_999, 1_199_999_999]]) {
    writeFileSync(s.planPath, planBytes({ ...planJson(), runTotalLamports: runTotal }));
    assert.deepEqual(JSON.parse((await draft("--wallet", WALLET)).out), planV2(WALLET, json => { json.wallet.cumulativeCapLamports = cap; }));
  }
  // The floor of a v1 plan was set for the old pinned wallet. The draft states the owner's 4 SOL and 2 SOL instead.
  writeFileSync(s.planPath, planBytes({ ...planJson(), floorLamports: 3_000_000_000 }));
  const { wallet: drafted } = JSON.parse((await draft("--wallet", WALLET)).out);
  assert.deepEqual([drafted.fundingLamports, drafted.floorLamports], [4_000_000_000, 2_000_000_000]);
  // A v2 draft is an input too: its tighter limits stay and only the wallet changes.
  const tighter = json => Object.assign(json.wallet, { cumulativeCapLamports: 1_100_000_000, maxTransactions: 6, floorLamports: 2_500_000_000 });
  writeFileSync(s.planPath, planBytes(planV2(null, tighter)));
  assert.deepEqual(JSON.parse((await draft("--wallet", WALLET)).out), planV2(WALLET, tighter));
  for (const [args, code, text] of [[["--wallet", APPROVED_ADDRESS], 3, /old pinned wallet/], [["--wallet", "x"], 3, /malformed wallet address/],
    [["--wallet"], 1, /incomplete option/], [["--target", "devnet"], 1, /no --target/]]) {
    const result = await draft(...args);
    assert.deepEqual([result.code, result.out], [code, ""]);
    assert.match(result.err, text);
  }
  // A v2 plan with one of the earlier terms is refused, so no draft carries it forward.
  for (const [old, name] of [[{ fundingLamports: 2_000_000_000, floorLamports: 500_000_000 }, "funding"],
    [{ fundingLamports: 2_000_000_000 }, "funding"], [{ floorLamports: 500_000_000 }, "floor"]]) {
    writeFileSync(s.planPath, planBytes(planV2(null, json => Object.assign(json.wallet, old))));
    for (const wallet of [[], ["--wallet", WALLET]]) {
      const result = await draft(...wallet);
      assert.deepEqual([result.code, result.out, result.calls], [3, "", []]);
      assert.match(result.err, new RegExp("^STOP S6 \\[process\\]: Plan: The wallet plan breaks an owner limit: " + name + "Lamports"));
    }
  }
  const stray = await run(s.args("--preflight", "--wallet", WALLET));
  assert.equal(stray.code, 1, "no option names the wallet of a run");
  for (const result of [bound, unbound, stray]) assert.deepEqual(result.calls, []);
  assert.deepEqual(files(s.evidence), []);
});

test("the committed LaunchLab draft is a v1 plan that still loads, and its v2 form fits the wallet limits", async () => {
  const path = join(repo, "docs", "frontier", "devnet-plan.launchlab.draft.json");
  const source = loadPlan(path, rules);
  assert.deepEqual([source.wallet, source.runTotal], [undefined, 165_000_000n]);
  const result = await run(["--draft-wallet-plan", "--plan", path]);
  assert.equal(result.code, 0, result.err);
  const plan = loadPlan(undefined, rules, Buffer.from(result.out + "\n"));
  assert.equal(plan.wallet.address, null);
  // The run total of the v1 plan stays the cap of all spending, and the wallet budget enforces it to the lamport.
  assert.deepEqual([plan.runTotal, plan.wallet.limits.cumulative], [165_000_000n, 165_000_000n]);
  assert.deepEqual([plan.wallet.limits.funding, plan.wallet.limits.floor, plan.floor], [4n * SOL, 2n * SOL, 2n * SOL]);
  const debit = amount => rules.admitDebit(plan.wallet.limits, { balance: 4n * SOL, spent: 0n, transactions: 0n },
    { amount, networkFee: 5_000n, priorityFee: 0n, tip: 0n, rent: 0n });
  assert.equal(debit(164_995_000n).spent, 165_000_000n);
  assert.throws(() => debit(164_995_001n), /would exceed its cumulative spending limit/);
  assert.ok(sendBlockers({ plan, send: true, keypairSet: true, phaseLPassed: true }).some(text => /names no disposable wallet/.test(text)));
});

test("offline plan: a v2 plan shows its own wallet and its own limits only", async () => {
  const s = scenario("offline-v2", { raw: planBytes(planV2()) });
  const { code, out } = await run(["--plan", s.planPath]);
  assert.equal(code, 0);
  assert.match(out, new RegExp("^Disposable wallet \\(from the plan\\): " + WALLET + "$", "m"));
  assert.match(out, /one funding of exactly 4\.000000000 SOL, no top-up; all spending together <= 1\.200000000 SOL/);
  assert.match(out, /one transaction <= 0\.500000000 SOL; floor >= 2\.000000000 SOL;/);
  assert.match(out, /or for a v2 plan its one funding of 4 SOL$/m);
  assert.match(out, /or above 10 SOL \(4 SOL for a v2 plan\)$/m);
  assert.doesNotMatch(out, /Approved wallet \(pinned\)|Owner limits: start 5 SOL/);
  // The hard stop is the wallet's 0.001 SOL, or the plan's tighter limit, and a tip is part of the worst case.
  const tipStop = (text, cap, source) => assert.ok(text.includes("or a priority fee plus tip above " + cap + " SOL in one transaction (" + source + ")"), text);
  const worst = /Before each send: worst case = amount \+ network fee \+ priority fee \+ tip \+ rent; stop if/;
  tipStop(out, "0.001000000", "the plan's own limit");
  assert.match(out, worst);
  assert.doesNotMatch(out, /0\.010000000 SOL|Money 15 A/);
  const tighter = scenario("offline-v2-tighter", { raw: planBytes(planV2(WALLET, json => { json.wallet.priorityPlusTipCapLamports = 20_000; })) });
  tipStop((await run(["--plan", tighter.planPath])).out, "0.000020000", "the plan's own limit");
  // A v1 plan has no tips and keeps the ceiling of Money 15 A.
  for (const args of [["--plan", scenario("offline-v1-tips").planPath], []]) {
    const v1 = (await run(args)).out;
    tipStop(v1, "0.010000000", "Money 15 A");
    assert.match(v1, /worst case = amount \+ network fee \+ priority fee \+ rent; stop if/);
    assert.doesNotMatch(v1, worst);
  }
});

test("D0 with a v2 plan: a draft, an unapproved plan, too much balance and another cluster never reach the key", async () => {
  for (const [name, json, devnet, code, text] of [
    ["draft", planV2(null), {}, 2, /names no wallet/], ["unapproved", planV2(), { balance: 4n * SOL }, 2, /digest of the plan is not the one Charlie approved/],
    ["too-much", planV2(), { balance: 4n * SOL + 1n }, 3, /^STOP S7 \[process\]: The balance is above the one funding of 4 SOL/],
    ["mainnet", planV2(), { genesis: MAINNET_GENESIS }, 3, /^STOP S1 /]]) {
    const s = scenario("v2-" + name, { raw: planBytes(json) });
    const result = await run(s.args("--preflight"), { devnet: fakeDevnet(devnet), environment: { keypair: join(s.base, "absent.json") } });
    assert.equal(result.code, code, result.err);
    assert.match(result.err, text);
    assert.ok(result.calls.every(call => !["getSignaturesForAddress", "getTransaction"].includes(call.method)));
    assertNotPassed(summaryOf(s), code);
    assert.equal(summaryOf(s).cumulativeSpendLamports, "unknown", "no budget was read, so its spending is unknown");
  }
});

// What an approved plan would do. None is approved, so these cases run a copy of the built files with a stand-in
// approval in it, in processes whose CLI, home directory and devnet are fakes. The committed script stays as it is.
const OTHER = account(11);
const PRELOAD = `
  import childProcess from "node:child_process";
  import { createHash } from "node:crypto";
  import fs from "node:fs";
  import { syncBuiltinESMExports } from "node:module";
  import os from "node:os";
  const at = name => new URL("./" + name, import.meta.url);
  const { appendFileSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync } = fs;
  const { spawnSync } = childProcess, { userInfo } = os;
  const world = () => JSON.parse(readFileSync(at("world.json"), "utf8"));
  // The key check walks up through /opt, which is world-writable on some hosts, so that folder is a stand-in too.
  const cli = path => String(path).startsWith("/opt/bark/") || path === "/opt/bark" || path === "/opt";
  const program = path => /[/]bin[/]solana(-keygen)?$/.test(path);
  fs.existsSync = path => cli(path) || existsSync(path);
  fs.realpathSync = (path, ...rest) => cli(path) ? path : realpathSync(path, ...rest);
  fs.lstatSync = (path, ...rest) => cli(path)
    ? { uid: 0, mode: 0o755, isFile: () => program(path), isDirectory: () => !program(path) } : lstatSync(path, ...rest);
  childProcess.spawnSync = (name, ...rest) => {
    if (!cli(name)) return spawnSync(name, ...rest);
    appendFileSync(at("calls.log"), "key\\n");
    return { status: 0, stdout: world().key + "\\n" };
  };
  os.userInfo = () => ({ ...userInfo(), homedir: world().home });
  // Another process changes both places of the budget just before this one rereads them.
  let budgetReads = 0;
  fs.readdirSync = (path, ...rest) => {
    const { base, later, wallet } = world();
    if (String(path).endsWith("/" + wallet) && ++budgetReads === 2 && later) spawnSync("/bin/cp", ["-a", later + "/.", base]);
    return readdirSync(path, ...rest);
  };
  syncBuiltinESMExports();
  let balanceReads = 0;
  globalThis.fetch = async (url, init) => {
    const { method, params } = JSON.parse(init.body), { genesis, slot, history, bytes, owner, listed, only, balances, epoch, statuses, fee, wallet, rowChange, ...rest } = world();
    // A change to the transactions can be meant for one of them only.
    const found = only === undefined || only === params?.[0] ? rest.found : undefined;
    if (url !== ${JSON.stringify(DEVNET_RPC)}) throw new Error("another endpoint");
    appendFileSync(at("calls.log"), method + "\\n");
    // Every transaction starts from the balance that the one before it left, unless the world says otherwise.
    let balance = 0;
    const rows = history.map(({ signature, change, before = balance, failed, paid, slot }, index) =>
      ({ signature, slot: slot ?? 100 + index, err: failed ? { InstructionError: [0, { Custom: 1 }] } : null, paid, before, after: balance = before + change }));
    const row = rows.find(one => one.signature === params?.[0]), status = rows.find(one => one.signature === params?.[0]?.[0]);
    const entry = ({ signature, slot, err }) => ({ signature, slot, err, memo: null, blockTime: null, confirmationStatus: "finalized" });
    const slotted = value => ({ context: { slot }, value });
    const result = {
      getGenesisHash: () => genesis, getSlot: () => slot,
      // Every slot has one block, apart from the first 3,242.
      getEpochInfo: () => ({ absoluteSlot: slot, blockHeight: slot - 3242, epoch: 9, slotIndex: 1, slotsInEpoch: 432000, transactionCount: 1, ...epoch }),
      isBlockhashValid: () => slotted(true),
      getFeeForMessage: () => slotted(fee === undefined ? 5_000 : fee),
      getSignatureStatuses: () => slotted(statuses ?? [status ? { slot: status.slot, confirmations: null, err: status.err, confirmationStatus: "finalized" } : null]),
      getBalance: () => slotted(balances?.[balanceReads++] ?? balance),
      getAccountInfo: () => slotted({ owner, executable: true, lamports: 1, data: [Buffer.from(bytes + params[0]).toString("base64"), "base64"] }),
      getSignaturesForAddress: () => listed ?? rows.map(one => ({ ...entry(one), ...rowChange })).reverse(),
      // Where the wallet does not pay, it is the second account: another one comes first, as in a transfer that funds it.
      getTransaction: () => found === null ? null : { slot: row.slot, version: 0, transaction: { signatures: [row.signature], message: { accountKeys: [row.paid ? wallet : ${JSON.stringify(OTHER)}] } },
        meta: { err: row.err, preBalances: row.paid ? [row.before] : [7, row.before], postBalances: row.paid ? [row.after] : [7, row.after],
          loadedAddresses: { writable: row.paid ? [] : [wallet], readonly: [] }, ...found?.meta }, ...found?.top },
    }[method]();
    return { status: 200, ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result }) };
  };`;
function approvedTree(name, json = planV2()) {
  const base = folder(name), tree = join(base, "tree"), keys = join(base, "keys"), home = join(base, "home"), states = join(base, "states"), keypair = join(keys, "wallet.json");
  // Under umask 002 both were group-writable, and the key check refuses a key file below such a folder.
  for (const path of [root, base]) chmodSync(path, 0o700);
  for (const path of [tree, keys, home, states]) mkdirSync(path, { mode: 0o700 });
  for (const name of ["frontier-gates", "frontier-wallet", "solana"]) for (const path of ["package.json", "dist/src"])
    cpSync(join(repo, "packages", name, path), join(tree, "packages", name, path), { recursive: true });
  for (const path of ["docs/frontier/denied-public-keys.json", "docs/frontier/decisions.json", "docs/frontier/assumptions.json",
    "docs/frontier/owner/decisions.json", "scripts/program-drift.mjs"]) cpSync(join(repo, path), join(tree, path));
  mkdirSync(join(tree, "node_modules/@bark"), { recursive: true });
  for (const name of ["frontier-gates", "frontier-wallet", "solana"]) symlinkSync(join(tree, "packages", name), join(tree, "node_modules/@bark", name));
  // The latest state of a budget has one fixed place, and only root can make it. The copy uses a folder beside its home directory.
  const gates = join(tree, "packages/frontier-gates/dist/src/keys.js"), place = "const LATEST_STATES = \"/var/lib/bark-devnet-wallets\";", built = readFileSync(gates, "utf8");
  assert.equal(built.split(place).length, 2);
  writeFileSync(gates, built.replace(place, "const LATEST_STATES = " + JSON.stringify(states) + ";"));
  const script = join(tree, "scripts/frontier/devnet-e2e-rehearsal.mjs"), plan = join(base, "plan.json");
  mkdirSync(join(tree, "scripts/frontier"), { recursive: true });
  const line = "export const APPROVED_PLAN_SHA256 = null;";
  assert.equal(SOURCE.split(line).length, 2);
  writeFileSync(script, SOURCE.replace(line, "export const APPROVED_PLAN_SHA256 = \"" + digest(planBytes(json)) + "\";"));
  writeFileSync(plan, planBytes(json));
  writeFileSync(keypair, "synthetic text, not a key", { mode: 0o600 });
  writeFileSync(join(base, "preload.mjs"), PRELOAD);
  writeFileSync(join(base, "calls.log"), "");
  const world = { genesis: DEVNET_GENESIS, slot: 4_242, history: [], key: WALLET, wallet: WALLET, home, base, owner: LOADER, bytes: "synthetic executable bytes for " };
  const start = (args, input) => {
    writeFileSync(join(base, "world.json"), JSON.stringify(world));
    return spawnSync(process.execPath, ["--import", pathToFileURL(join(base, "preload.mjs")).href, ...args], { cwd: tree, encoding: "utf8",
      input, timeout: 60_000, env: { BARK_FRONTIER_PROFILE: "devnet", BARK_DEVNET_KEYPAIR: keypair, PATH: emptyBin } });
  };
  let runs = 0;
  const begin = () => {
    const runId = "devnet-e2e-20261212T10" + String(++runs).padStart(2, "0") + "Z", evidence = join(base, "evidence", runId);
    return { runId, evidence, run: (...args) => start([script, "--target", "devnet", "--plan", plan, "--run-id", runId, "--evidence-dir", evidence, ...args]) };
  };
  return {
    base, tree, keypair, world, plan, start, home, states,
    /** A finalized transaction in the next slot. */
    lands: row => { world.history.push({ slot: ++world.slot, ...row }); },
    budget: join(home, ".bark-devnet-wallets", WALLET),
    latest: join(states, WALLET + ".json"),
    calls: () => readFileSync(join(base, "calls.log"), "utf8").split("\n"),
    /** D0 under a run id that was never used before, in a process of its own. */
    preflight() {
      const { evidence, run } = begin(), result = run("--preflight");
      const d0 = existsSync(join(evidence, "D0-preflight.devnet.json")) ? record(evidence, "D0-preflight.devnet.json") : undefined;
      return { code: result.status, err: result.stderr, d0, summary: record(evidence, "summary.devnet.json") };
    },
    /** One planned step in a process of its own. The record of D0 is `d0`; those of the other earlier steps are test fixtures. */
    step(name, id, d0) {
      const { runId, evidence, run } = begin(), earlier = DEVNET_STEPS.slice(0, DEVNET_STEPS.indexOf(id));
      mkdirSync(evidence, { recursive: true, mode: 0o700 });
      for (const one of earlier) writeFileSync(join(evidence, RECORD_FILES[one] + ".devnet.json"), JSON.stringify(one === "D0" ? { ...d0, runId }
        : { step: one, status: "passed", runId, planSha256: d0.planSha256, mode: "dry-run", synthetic: true, label: "test fixture: seeded record, not evidence" }));
      const result = run("--step", name), found = file => existsSync(join(evidence, file)) ? record(evidence, file) : undefined;
      return { code: result.status, err: result.stderr, blocked: found(RECORD_FILES[id] + ".devnet.json"), stopped: found("STOP-" + id + ".devnet.json"),
        summary: record(evidence, "summary.devnet.json") };
    },
  };
}

// Signs one synthetic transfer with the public test key, through the real session and the devnet profile, or settles the last
// one. The wallet reads the fake devnet through its own reader. Nothing here hands it one.
const SIGN = `
  import assert from "node:assert/strict";
  import { createPrivateKey, sign } from "node:crypto";
  import { readFileSync, writeFileSync } from "node:fs";
  import { devnetWalletReader, openDevnetWallet } from "@bark/frontier-gates/keys";
  import { createDevnetSignerSession, bindDevnetSignerTransport } from "@bark/frontier-wallet/devnet-signer";
  import { decodeBase58, encodeBase58 } from "@bark/solana";
  const [plan, keypair, seed, old, amount, out] = process.argv.slice(2);
  const cluster = { getGenesisHash: devnetWalletReader.getGenesisHash, isBlockhashValid: async () => true, observeFee: async () => 5_000n };
  const wallet = await openDevnetWallet(readFileSync(plan), keypair);
  if (amount === "settle") { console.log(await wallet.settle(wallet.budget().reservation)); process.exit(0); }
  const recentHashHex = "ab".repeat(32), lamports = Buffer.alloc(8);
  lamports.writeBigUInt64LE(BigInt(amount));
  const transfer = payer => Buffer.concat([Buffer.from([1, 0, 1, 3]), decodeBase58(payer), Buffer.alloc(32, 3), Buffer.alloc(32),
    Buffer.from(recentHashHex, "hex"), Buffer.from([1, 2, 2, 0, 1, 12, 2, 0, 0, 0]), lamports]);
  const session = message => createDevnetSignerSession({ chain: "solana:devnet", message, recentHashHex, networkFeeLamports: 5_000n }, cluster, wallet);
  assert.throws(() => session(transfer(old)), { message: "Devnet preview refused" });
  const message = transfer(wallet.address), one = session(message);
  assert.equal((await bindDevnetSignerTransport(Buffer.concat([Buffer.from([1]), Buffer.alloc(64), message]), one, cluster)).payer, wallet.address);
  const key = createPrivateKey({ format: "der", type: "pkcs8", key: Buffer.from(seed, "hex") });
  const signature = await one.sign(message, { kind: "devnet-test", publicKey: wallet.address, sign: bytes => sign(null, bytes, key) });
  writeFileSync(out, encodeBase58(signature));`;

/** An approved tree that can also sign a transfer and then settle it. \`land\` puts the last signed one into finalized history. */
function signingTree(name, json) {
  const at = approvedTree(name, json), out = join(at.base, "signature");
  writeFileSync(join(at.tree, "sign.mjs"), SIGN);
  const session = (amount, code = 0) => {
    const result = at.start([join(at.tree, "sign.mjs"), at.plan, at.keypair, WALLET_SEED.toString("hex"), APPROVED_ADDRESS, String(amount), out]);
    assert.equal(result.status, code, result.stderr);
    return code === 0 ? result.stdout.trim() : result.stderr;
  };
  return { ...at, session, settle: code => session("settle", code),
    land: (change, failed = false) => at.lands({ signature: readFileSync(out, "utf8"), change, failed, paid: true }) };
}
const FUNDING = { signature: b58encode(Buffer.alloc(64, 1)), change: 4_000_000_000 };
const budgetOf = (spent, transactions) => ({ funded: true, spent, transactions, pending: false, reservation: null });

test("an approved plan: D0 records the fresh wallet, accepts its one funding, and no new run id resets its spending", () => {
  const at = signingTree("approved"), { history } = at.world;
  // Only the stand-in has no inode number.
  assert.equal(at.start(["-p", "require('node:fs').lstatSync('/opt').ino"]).stdout, "undefined\n", "the host's own /opt must not decide the result");

  let run = at.preflight();
  assert.equal(run.code, 2, run.err);
  assert.match(run.err, /recorded as fresh and not funded: send exactly 4 SOL once, then start a new run id/);
  assert.equal(run.d0.status, "blocked");
  assert.deepEqual(files(at.budget), ["000.json"]);

  // The earlier amount, or the right one in two parts, is refused and leaves the wallet unfunded.
  for (const parts of [[2_000_000_000], [2_000_000_000, 2_000_000_000], [3_999_999_999]]) {
    for (const [index, change] of parts.entries()) at.lands({ signature: b58encode(Buffer.alloc(64, index + 1)), change });
    run = at.preflight();
    assert.equal(run.code, 3, run.err);
    assert.match(run.err, /^STOP W2 \[boundary\]: W2 failed: The wallet needs exactly one funding of 4 SOL/);
    assert.deepEqual(files(at.budget), ["000.json"]);
    history.length = 0;
  }
  // The net change is 4 SOL and so is the reported balance, but the wallet held 5 SOL before it.
  at.lands({ ...FUNDING, before: 5_000_000_000 });
  at.world.balances = [4_000_000_000, 4_000_000_000, 4_000_000_000];
  run = at.preflight();
  assert.equal(run.code, 3, run.err);
  assert.match(run.err, /^STOP W2 \[boundary\]: W2 failed: The finalized history is incomplete or disagrees with the balance/);
  assert.deepEqual(files(at.budget), ["000.json"]);
  delete at.world.balances;

  history.length = 0;
  at.lands(FUNDING);
  run = at.preflight();
  assert.equal(run.d0?.status, "passed", run.err);
  assert.deepEqual([run.d0.address, run.d0.openingBalanceLamports], [WALLET, "4000000000"]);
  assert.deepEqual(run.d0.walletBudget, budgetOf("0", 0));

  at.session(499_995_000);
  run = at.preflight();
  assert.equal(run.code, 3);
  assert.match(run.err, /^STOP S5 \[evidence\]: Outcome unknown\. Don't retry\./);
  assert.equal(run.summary.cumulativeSpendLamports, "500000000", "an unknown outcome counts in full");
  // It is absent, and it can still land up to its last block. Nothing else may be signed until then.
  for (const blocks of [0, 149]) {
    at.world.slot += blocks;
    assert.match(at.settle(1), /Outcome unknown\. Don't retry\. The transaction can still land/);
  }
  assert.match(at.session(5, 1), /Outcome unknown\. Don't retry\. The last reservation has no proven outcome/);

  at.land(-5_000, true); // It failed on chain and took only its fee. The budget still counts all of it.
  assert.equal(at.settle(), "landed-failed");
  run = at.preflight();
  assert.equal(run.d0?.status, "passed", run.err);
  assert.deepEqual(run.d0.walletBudget, budgetOf("500000000", 1));
  assert.equal(run.summary.cumulativeSpendLamports, "500000000");

  at.session(50_000_000);
  at.world.slot += 151;
  assert.equal(at.settle(), "not-executed");
  assert.deepEqual(at.preflight().d0.walletBudget, budgetOf("550005000", 2));
  // The balance that D0 reads first is stale. The wallet's own snapshot differs, so nothing is projected from either.
  for (const first of [4_000_000_000, 3_999_994_999]) {
    at.world.balances = [first];
    run = at.preflight();
    assert.equal(run.code, 3);
    assert.match(run.err, /^STOP READ \[evidence\]: W4 failed: two finalized reads of the balance disagree, so nothing was projected/);
    assert.equal(run.d0, undefined);
  }
  delete at.world.balances;

  at.session(50_000_001);
  at.land(-50_005_001);
  assert.equal(at.settle(), "executed");
  run = at.preflight();
  assert.equal(run.code, 3);
  assert.match(run.err, /^STOP S6 \[process\]: Plan: The wallet would exceed its cumulative spending limit/);
  assert.equal(run.summary.cumulativeSpendLamports, "600010001");

  // Either place of the budget is needed. D0 repairs neither.
  rmSync(at.latest);
  for (let round = 0; round < 2; round++) assert.match(at.preflight().err, /^STOP W2 \[boundary\]: W2 failed: The wallet budget is missing, corrupt or not private/);
  assert.equal(existsSync(at.latest), false);
});

test("W4 with a v2 plan: what is left of the plan total must fit above the plan's floor, to the lamport", () => {
  /** Four transactions of 5,000 lamports under a plan total of 0.165 SOL, so only the total can break the floor. */
  const small = floorLamports => planV2(WALLET, json => {
    for (const step of Object.values(json.steps)) Object.assign(step, { budgetLamports: 5_000, transactions: [{ ...tx(0, 5_000, 0), tipLamports: 0 }] });
    Object.assign(json.wallet, { cumulativeCapLamports: 165_000_000, floorLamports });
  });
  const funded = (name, floor) => {
    const at = signingTree(name, small(floor));
    assert.match(at.preflight().err, /recorded as fresh/);
    at.lands(FUNDING);
    return at;
  };
  // The case of the review: 4 SOL less 0.165 SOL leaves 3.835 SOL. A floor of 3.84 SOL fails, and so does one lamport too much.
  for (const floor of [3_840_000_000, 3_835_000_001]) {
    const at = funded("w4-" + floor, floor), run = at.preflight();
    assert.equal(run.code, 3, run.err);
    assert.match(run.err, /^STOP S7 \[process\]: W4 failed: the balance less what is left of the plan total is below the floor/);
    assert.equal(run.d0, undefined);
  }
  const at = funded("w4-exact", 3_835_000_000), w4 = () => {
    const run = at.preflight();
    assert.equal(run.d0?.status, "passed", run.err);
    return run.d0.checks.find(row => row.check === "W4");
  };
  const facts = { check: "W4", result: "passed", planTotalLamports: "165000000", floorLamports: "3835000000" };
  assert.deepEqual(w4(), { ...facts, balanceSlot: 4_243, balanceLamports: "4000000000", spentLamports: "0" });
  // Spending 0.1 SOL leaves 0.065 SOL of the total and the same 3.835 SOL at the end.
  at.session(99_995_000);
  at.land(-100_000_000);
  assert.equal(at.settle(), "executed");
  assert.deepEqual(w4(), { ...facts, balanceSlot: 4_244, balanceLamports: "3900000000", spentLamports: "100000000" });
});

test("D0 with a v2 plan: a budget that another process changes during the preflight passes nothing", () => {
  /** Copies both places of the budget. */
  const copy = (from, to) => {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    assert.equal(spawnSync("/bin/cp", ["-a", join(from, "home"), join(from, "states"), to]).status, 0);
  };
  // A floor of 3 SOL is the case of the review: 4 SOL with the 0.5 SOL spent later would pass it, and no coherent pair does. A floor of 2.8 SOL fits both pairs.
  for (const [floor, alone] of [[3_000_000_000, /^STOP S7 \[process\]: W4 failed: the balance less what is left of the plan total is below the floor/], [2_800_000_000, undefined]]) {
    const at = signingTree("concurrent-" + floor, planV2(WALLET, json => { json.wallet.floorLamports = floor; }));
    assert.match(at.preflight().err, /recorded as fresh/);
    at.lands(FUNDING);
    const before = at.preflight();
    if (alone) assert.match(before.err, alone); else assert.equal(before.d0?.status, "passed", before.err);
    const unspent = join(at.base, "unspent"), later = join(at.base, "later"), { slot, history } = structuredClone(at.world);
    copy(at.base, unspent);
    at.session(499_995_000);
    at.land(-500_000_000);
    assert.equal(at.settle(), "executed");
    copy(at.base, later);
    // D0 reads 4 SOL and the unspent budget. Then the other process settles its payment.
    for (const one of [at.home, at.states]) rmSync(one, { recursive: true });
    copy(unspent, at.base);
    Object.assign(at.world, { slot, history, later });
    const run = at.preflight();
    assert.equal(run.code, 3, run.err);
    assert.match(run.err, alone ?? /^STOP W2 \[boundary\]: W2 failed: The wallet budget changed after the wallet was opened/);
    assert.equal(run.d0, undefined);
    assert.equal(run.summary.cumulativeSpendLamports, alone ? "0" : "unknown", "a budget that is known to be out of date is not shown");
  }
});

test("D0 with a v2 plan: an old copy of the home directory hides no reservation, and a payment that D0 saw stays", () => {
  const at = signingTree("home-copy"), old = join(at.base, "old");
  // Without the place outside the home directory nothing starts, and the key file is not touched.
  rmSync(at.states, { recursive: true });
  assert.match(at.preflight().err, /^STOP W2 \[boundary\]: W2 failed: The directory for the latest state of the budget is missing, not private or inside the home directory/);
  assert.ok(!at.calls().includes("key"));
  mkdirSync(at.states, { mode: 0o700 });
  assert.match(at.preflight().err, /recorded as fresh/);
  at.lands(FUNDING);
  assert.equal(at.preflight().d0?.status, "passed");
  assert.equal(spawnSync("/bin/cp", ["-a", at.home, old]).status, 0);
  at.session(499_995_000);
  const spent = at.preflight();
  assert.match(spent.err, /^STOP S5 \[evidence\]: Outcome unknown\. Don't retry\./);
  // The case of the review: everything in the home directory is put back to the time before the reservation. Its records fit each other.
  const now = join(at.base, "now");
  assert.equal(spawnSync("/bin/mv", [at.home, now]).status, 0);
  assert.equal(spawnSync("/bin/cp", ["-a", old, at.home]).status, 0);
  for (let round = 0; round < 2; round++) assert.match(at.preflight().err, /^STOP W2 \[boundary\]: W2 failed: The wallet budget and the record of its latest state disagree/);
  assert.match(at.session(499_995_000, 1), /DevnetWalletRefused: The wallet budget and the record of its latest state disagree/);
  rmSync(at.home, { recursive: true });
  assert.equal(spawnSync("/bin/mv", [now, at.home]).status, 0);
  assert.match(at.preflight().err, /Outcome unknown/);

  // The payment lands and D0 sees it, still with an open outcome. Then the answers take it back, and the message has expired.
  at.land(-6_000);
  assert.match(at.preflight().err, /Outcome unknown/);
  assert.deepEqual([files(at.budget).length, JSON.parse(readFileSync(join(at.budget, "004.json"), "utf8").split("\n", 1)[0]).kind], [5, "observed"]);
  const [fund, paid] = at.world.history;
  at.world.slot += 151;
  for (const history of [[fund], [fund, { ...paid, change: -5_000 }]]) {
    at.world.history = history;
    assert.match(at.settle(1), /The finalized history contradicts the last stored one/);
    assert.match(at.preflight().err, /^STOP W2 \[boundary\]: W2 failed: The finalized history contradicts the last stored one/);
  }
  at.world.history = [fund, paid];
  assert.equal(at.settle(), "executed");
  assert.equal(at.preflight().summary.cumulativeSpendLamports, "500000000");
});

test("D5 and D6 with a v2 plan: the wallet is checked again right before the step, and the send stays refused", () => {
  const at = signingTree("step-again"), { world } = at, plan = planV2();
  assert.match(at.preflight().err, /recorded as fresh/);
  at.lands(FUNDING);
  const { d0 } = at.preflight();
  assert.equal(d0.status, "passed");
  /** The step ends at the send boundary. Exactly the standing blockers are left. */
  const blocked = (name, id, worst, balance, spent, transactions) => {
    const { code, err, blocked: found, summary } = at.step(name, id, d0);
    assert.equal(code, 2, err);
    assert.deepEqual([found.status, found.reasons.length, summary.transactionsSent], ["blocked", STANDING.length, 0]);
    for (const [index, pattern] of STANDING.entries()) assert.match(found.reasons[index], pattern);
    assert.deepEqual(found.checks, ["W1", "W6", "S3", "W2", "W3", "W4", "S6", "S7"]);
    assert.deepEqual([found.balanceLamports, found.balanceSlot, found.walletBudget], [String(balance), world.slot, budgetOf(String(spent), transactions)]);
    assert.deepEqual([found.projection.worstCaseLamports, found.projection.balanceAfterLamports], [String(worst), String(balance - worst)]);
    assert.equal(summary.cumulativeSpendLamports, String(spent));
  };
  const stopped = (name, id, stop, text, spent) => {
    const { code, err, blocked: found, stopped: kept, summary } = at.step(name, id, d0);
    assert.equal(code, 3, err);
    assert.match(err, text);
    assert.deepEqual([found, kept.stop, summary.cumulativeSpendLamports, summary.transactionsSent], [undefined, stop, spent, 0]);
  };
  blocked("launch", "D5", LAUNCH_WORST, 4n * SOL, 0n, 0);

  // D0 passed. Since then the wallet was topped up, or paid something that nobody recorded. D0's record says nothing about that.
  const { slot, history } = structuredClone(world), payment = { signature: b58encode(Buffer.alloc(64, 7)) };
  for (const change of [{ change: -5_000, paid: true }, { change: -1_900_000_000, paid: true }, { change: -5_000 }]) {
    at.lands({ ...payment, ...change });
    stopped("launch", "D5", "W2", /^STOP W2 \[boundary\]: W2 failed: The wallet needs exactly one funding of 4 SOL: a top-up, another amount and unrecorded spending/, "unknown");
    Object.assign(world, structuredClone({ slot, history }));
  }
  at.lands({ ...payment, change: 1 });
  stopped("launch", "D5", "W2", /^STOP W2 \[boundary\]: W2 failed: The balance is, or once was, above the one funding of 4 SOL/, "unknown");
  Object.assign(world, structuredClone({ slot, history }));

  // A reservation made since D0 has no outcome yet.
  at.session(499_995_000);
  for (const [name, id] of [["launch", "D5"], ["buy", "D6"]]) stopped(name, id, "S5", /^STOP S5 \[evidence\]: Outcome unknown\. Don't retry\. /, "500000000");
  at.land(-500_000_000);
  assert.equal(at.settle(), "executed");
  // The rest of the plan still fits. With another 0.2 SOL spent the launch and all that follows do not. Without the launch they do.
  blocked("launch", "D5", LAUNCH_WORST, 7n * SOL / 2n, SOL / 2n, 1);
  at.session(199_995_000);
  at.land(-200_000_000);
  assert.equal(at.settle(), "executed");
  stopped("launch", "D5", "S6", /^STOP S6 \[process\]: Plan: The wallet would exceed its cumulative spending limit/, "700000000");
  blocked("buy", "D6", PLAN_V2_TOTAL - LAUNCH_WORST - 15_000n - DRILL_WORST, 33n * SOL / 10n, 7n * SOL / 10n, 2);
  assert.equal(plan.steps.buy.transactions.length, 1);
  // A lost budget record stops the step as well.
  rmSync(at.latest);
  stopped("buy", "D6", "W2", /^STOP W2 \[boundary\]: W2 failed: The wallet budget is missing, corrupt or not private/, "unknown");
});

test("D5 with a v2 plan whose wallet cannot be checked stays blocked for that reason too", async () => {
  const s = scenario("v2-step-unchecked", { raw: planBytes(planV2()), plan: planV2() });
  seed(s, throughStep("D4"));
  const result = await run(s.args("--step", "launch"), { environment: { keypair: join(s.base, "absent.json") } });
  assert.equal(result.code, 2, result.err);
  const { reasons, checks, balanceLamports } = record(s.evidence, "D5-launch.devnet.json");
  assert.deepEqual([reasons[0], reasons.length], ["W2 not checked: the digest of the plan is not the one Charlie approved", 1 + STANDING.length]);
  for (const [index, pattern] of STANDING.entries()) assert.match(reasons[index + 1], pattern);
  // Nothing was read about the wallet, so nothing about it is shown as checked.
  assert.deepEqual([checks, balanceLamports], [["W1", "W6", "S3"], undefined]);
  assertNotPassed(summaryOf(s), result.code);
});

test("an approved plan: a used wallet, unreadable history, another key and an exposed key file are refused", () => {
  const at = approvedTree("approved-refused"), fund = FUNDING;
  const unavailable = /^STOP W2 \[boundary\]: W2 failed: The finalized wallet history is unavailable/;
  const incoherent = /^STOP W2 \[boundary\]: W2 failed: The finalized history is incomplete or disagrees with the balance/;
  const second = { signature: b58encode(Buffer.alloc(64, 2)), change: -5_000, paid: true };
  const listed = { signature: fund.signature, slot: 100, err: null, confirmationStatus: "finalized" };
  const other = b58encode(Buffer.alloc(64, 7));
  for (const [name, change, text] of [
    ["funded before it was recorded", { history: [fund] }, /^STOP W2 \[boundary\]: W2 failed: The wallet has finalized history but no budget/],
    ["a list that may be cut off", { history: [fund], listed: Array(1000).fill(listed) }, unavailable], ["no list", { listed: "none" }, unavailable],
    ["an empty list beside a balance", { history: [fund], listed: [] }, incoherent], ["a transaction listed twice", { history: [fund], listed: [listed, listed] }, incoherent],
    ["a processed row", { history: [fund], rowChange: { confirmationStatus: "processed" } }, unavailable],
    ["a confirmed row", { history: [fund], rowChange: { confirmationStatus: "confirmed" } }, unavailable],
    ["a row of unknown status", { history: [fund], rowChange: { confirmationStatus: null } }, unavailable],
    ["a row without err", { history: [fund], listed: [{ ...listed, err: undefined }] }, unavailable],
    ["a row without err for a transaction that failed", { history: [{ ...fund, failed: true }], listed: [{ ...listed, err: undefined }] }, unavailable],
    ["a failed row for a transaction without err", { history: [fund], rowChange: { err: "AccountInUse" }, found: { top: { meta: { preBalances: [7, 0], postBalances: [7, 4e9],
      loadedAddresses: { writable: [WALLET], readonly: [] } } } } }, unavailable],
    ["a row that failed beside a transaction that did not", { history: [fund], rowChange: { err: "AccountInUse" } }, unavailable],
    ["a row of another slot", { history: [fund], rowChange: { slot: 101 } }, unavailable], ["a row without a slot", { history: [fund], listed: [{ ...listed, slot: undefined }] }, unavailable],
    ["a transaction newer than the balance", { history: [fund], rowChange: { slot: 4243 }, found: { top: { slot: 4243 } } }, incoherent],
    ["another transaction", { history: [fund], found: { top: { transaction: { signatures: [other], message: { accountKeys: [OTHER] } } } } }, unavailable],
    ["no transaction", { history: [fund], found: null }, unavailable], ["a transaction without err", { history: [fund], found: { top: { meta: { preBalances: [7, 0], postBalances: [7, 4e9], loadedAddresses: { writable: [WALLET], readonly: [] } } } } }, unavailable],
    ["no balances", { history: [fund], found: { meta: { preBalances: [], postBalances: [] } } }, unavailable],
    ["a balance in text form", { history: [fund], found: { meta: { preBalances: [7, "0"], postBalances: [7, "4000000000"] } } }, unavailable],
    ["a negative balance", { history: [fund], found: { meta: { preBalances: [7, -1] } } }, unavailable],
    ["another account's row", { history: [fund], found: { meta: { loadedAddresses: { writable: [account(12)], readonly: [] } } } }, unavailable],
    ["funding from 5 to 9 SOL", { history: [{ ...fund, before: 5e9 }], balances: [4e9, 4e9] }, incoherent],
    ["a second transaction that starts elsewhere", { history: [fund, { ...second, before: 3e9 }], balances: [4e9 - 5_000, 4e9 - 5_000] }, incoherent],
    ["more than the funding in between", { history: [fund, { signature: other, change: 1 }, { ...second, change: -2 }] }, /W2 failed: The balance is, or once was, above the one funding of 4 SOL/],
    ["another key", { key: account(9) }, /^STOP W2 \[boundary\]: W2 failed: the key file was refused or is not the plan's wallet/],
    ["mainnet", { genesis: MAINNET_GENESIS }, /^STOP S1 /]]) {
    const before = { ...at.world };
    Object.assign(at.world, change);
    const run = at.preflight();
    for (const key of Object.keys(change)) { delete at.world[key]; if (key in before) at.world[key] = before[key]; }
    assert.equal(run.code, 3, name + ": " + run.err);
    assert.match(run.err, text, name);
    assert.deepEqual([run.d0, files(at.budget)], [undefined, []], name);
    assert.equal(run.summary.cumulativeSpendLamports, "unknown", name);
  }
  chmodSync(at.keypair, 0o644);
  const keyUses = at.calls().filter(call => call === "key").length;
  assert.match(at.preflight().err, /the key file was refused/);
  assert.equal(at.calls().filter(call => call === "key").length, keyUses, "an exposed key file is never handed to the CLI");
  chmodSync(at.keypair, 0o600);
  assert.match(at.preflight().err, /recorded as fresh/);
});

// Tries every malformed answer in one process: on opening the wallet again, and on settling the open reservation of a wallet that is open.
const MALFORMED = `
  import { readFileSync, writeFileSync } from "node:fs";
  import { openDevnetWallet } from "@bark/frontier-gates/keys";
  const [plan, keypair, file, cases] = process.argv.slice(2), world = readFileSync(file, "utf8");
  const open = () => openDevnetWallet(readFileSync(plan), keypair);
  const told = async run => { try { return await run(); } catch (error) { return error.message; } };
  const wallet = await open(), { reservation } = wallet.budget(), list = [];
  for (const [name, change] of JSON.parse(readFileSync(cases, "utf8"))) {
    writeFileSync(file, JSON.stringify({ ...JSON.parse(world), ...change }));
    list.push([name, await told(async () => (await open()).opened.balance.toString()), await told(() => wallet.settle(reservation)), wallet.budget().reservation === reservation]);
  }
  console.log(JSON.stringify(list));`;

test("a malformed or contradictory devnet answer neither opens a wallet nor settles anything", () => {
  const at = signingTree("malformed"), { world } = at;
  writeFileSync(join(at.tree, "malformed.mjs"), MALFORMED);
  assert.match(at.preflight().err, /recorded as fresh/);
  at.lands(FUNDING);
  const unavailable = "The finalized wallet history is unavailable", unknown = "Outcome unknown. Don't retry. ";
  const unread = unknown + "The finalized evidence is unavailable";
  /** Each case with what opening and settling say. A wallet that opens tells its balance. */
  const tell = cases => {
    const file = join(at.base, "cases.json");
    writeFileSync(file, JSON.stringify(cases.map(([name, change]) => [name, change])));
    const result = at.start([join(at.tree, "malformed.mjs"), at.plan, at.keypair, join(at.base, "world.json"), file]);
    assert.equal(result.status, 0, result.stderr);
    const list = JSON.parse(result.stdout);
    assert.equal(list.length, cases.length);
    for (const [index, [name, , opening = unavailable, settling = unread]] of cases.entries()) assert.deepEqual(list[index], [name, opening, settling, true]);
  };

  at.session(499_995_000);
  at.land(-5_000, true);
  const payment = world.history.at(-1), third = account(12), custom = code => ({ InstructionError: [0, { Custom: code }] });
  const fund = (meta, accountKeys, top = {}) => ({ only: FUNDING.signature, found: { meta,
    top: accountKeys === undefined ? top : { transaction: { signatures: [FUNDING.signature], message: { accountKeys } }, ...top } } });
  const loaded = (writable, readonly = []) => ({ writable, readonly });
  const status = { slot: payment.slot, confirmations: null, err: custom(1), confirmationStatus: "finalized" };
  const left = String(4n * SOL - 5_000n), disagree = unknown + "Its status and the finalized balances disagree";
  tell([
    ["balances that are no list", fund({ preBalances: { 0: 7, 1: 0, length: 2 }, postBalances: { 0: 7, 1: 4e9, length: 2 } })],
    ["balances before that are no list", fund({ preBalances: { 0: 7, 1: 0, length: 2 } })], ["balances after that are no list", fund({ postBalances: { 0: 7, 1: 4e9, length: 2 } })],
    ["both lists cut off behind the wallet", fund({ loadedAddresses: loaded([WALLET], [third]) })],
    ["the list before cut off", fund({ loadedAddresses: loaded([WALLET], [third]), postBalances: [7, 4e9, 1] })],
    ["the list after cut off", fund({ loadedAddresses: loaded([WALLET], [third]), preBalances: [7, 0, 1] })],
    ["a balance too many", fund({ preBalances: [7, 0, 1], postBalances: [7, 4e9, 1] })],
    ["the wallet twice among the loaded accounts", fund({ loadedAddresses: loaded([WALLET], [WALLET]), preBalances: [7, 0, 5e9], postBalances: [7, 4e9, 9e9] })],
    ["the wallet twice, once of its own", fund({ preBalances: [7, 0, 5e9], postBalances: [7, 4e9, 9e9] }, [OTHER, WALLET])],
    ["another account twice", fund({ loadedAddresses: loaded([WALLET], [OTHER]), preBalances: [7, 0, 7], postBalances: [7, 4e9, 7] })],
    // The cases of the review: no account of the message itself, so the first loaded one seems to be the payer. And fewer of them than signatures.
    ["no account but loaded ones, the wallet first", fund({ loadedAddresses: loaded([WALLET, OTHER]), preBalances: [0, 7], postBalances: [4e9, 7] }, [])],
    ["no account but loaded ones, the wallet second", fund({ loadedAddresses: loaded([OTHER, WALLET]) }, [])],
    ["a payment by a loaded account", { only: payment.signature, found: { meta: { loadedAddresses: loaded([WALLET]) }, top: { transaction: { signatures: [payment.signature], message: { accountKeys: [] } } } } }],
    ["a payment by a loaded account that is only read", { only: payment.signature, found: { meta: { loadedAddresses: loaded([], [WALLET]) }, top: { transaction: { signatures: [payment.signature], message: { accountKeys: [] } } } } }],
    ["more signatures than accounts that can sign", fund({}, undefined, { transaction: { signatures: [FUNDING.signature, payment.signature], message: { accountKeys: [OTHER] } } })],
    ["a malformed account", fund({}, ["other"])], ["an account that is no text", fund({}, [7])], ["accounts that are no list", fund({}, { 0: OTHER, length: 1 })],
    ["accounts as one text", fund({}, OTHER)], ["loaded accounts as one text", fund({ loadedAddresses: { writable: WALLET, readonly: [] } })],
    ["no message", fund({}, undefined, { transaction: { signatures: [FUNDING.signature], message: null } })],
    ["signatures that are no list", fund({}, undefined, { transaction: { signatures: { 0: FUNDING.signature }, message: { accountKeys: [OTHER] } } })],
    ["loaded accounts that are no list", fund({ loadedAddresses: { writable: { 0: WALLET, length: 1 }, readonly: [] } })], ["half of the loaded accounts", fund({ loadedAddresses: { writable: [WALLET] } })],
    ["loaded accounts as a list", fund({ loadedAddresses: [] })], ["no loaded accounts", fund({ loadedAddresses: null })],
    ...[null, -1, "7", 0.5].map(other => ["another account with a balance of " + JSON.stringify(other), fund({ preBalances: [other, 0] })]),
    ["a success whose older status says that it failed", fund({ status: { Err: "AccountInUse" } })], ["an older status without a meaning", fund({ status: null })],
    ...[false, "", "no name", "NoSuchError", {}, [], { Custom: null }, { One: 1, Two: 2 }, { InstructionError: false }, { InstructionError: [0, "NoSuchError"] }, { InstructionError: [256, "GenericError"] }, { AccountInUse: 1 }].map(err => ["an error of " + JSON.stringify(err), { rowChange: { err }, found: { meta: { err } } }]),
    ["a list with another error than the transaction", { only: payment.signature, found: { meta: { err: custom(2) } } }],
    ["a failure whose older status says that it succeeded", { only: payment.signature, found: { meta: { status: { Ok: null } } } }],
    // The history is fine in these cases, so the wallet opens. It settles nothing.
    ...[[], [null, null], [null, status], [status, null], [status, status], { 0: status, length: 1 }, "finalized", [[status]], [{ ...status, slot: String(status.slot) }], [{ ...status, slot: undefined }],
      [{ ...status, err: undefined }], [{ ...status, err: {} }], [{ ...status, err: { InstructionError: false } }], [{ ...status, confirmationStatus: null }], [{ ...status, status: { Ok: null } }],
      ...[-1, 0.5, "0", false, undefined].map(confirmations => [{ ...status, confirmations }])]
      .map(statuses => ["the statuses " + JSON.stringify(statuses), { statuses }, left]),
    // The RPC counts confirmations only until a transaction is final.
    ...[0, 31].map(confirmations => ["finalized beside a count of " + confirmations, { statuses: [{ ...status, confirmations }] }, left, unknown + "Its status is not finalized, or it does not say whether it failed"]),
    ["a height that did not grow over two blocks", { epoch: { absoluteSlot: world.slot, blockHeight: world.slot - 3243 } }, left, unknown + "The block height is older than the reservation, or impossible for its slot"],
    ["a status with another error", { statuses: [{ ...status, err: custom(2) }] }, left, disagree], ["a status of success", { statuses: [{ ...status, err: null }] }, left, disagree],
    ["a status with an error of another kind", { statuses: [{ ...status, err: "AccountInUse" }] }, left, disagree], ["no status", { statuses: [null] }, left, disagree],
    ...[{ blockHeight: world.slot + 1 }, { blockHeight: "1000" }, { blockHeight: null }, { absoluteSlot: null }, { absoluteSlot: -1 }].map(epoch => ["the height " + JSON.stringify(epoch), { epoch }, left]),
  ]);
  // The older status may be there when it agrees. Another account may hold more than a JSON number states exactly. Both are ordinary answers.
  Object.assign(world, fund({ status: { Ok: null }, preBalances: [2 ** 60, 0], postBalances: [2 ** 60, 4e9] }));
  assert.equal(at.settle(), "landed-failed");
  for (const key of ["only", "found"]) delete world[key];

  // The case of the review: the message is past its last block and absent. Two entries that begin with null do not prove that.
  at.session(5);
  world.slot += 151;
  tell([...[[null, null], [null, status], [], { 0: null, length: 1 }, {}].map(statuses => ["the statuses " + JSON.stringify(statuses), { statuses }, left]),
    ["a payment that no longer exists", { history: world.history.slice(0, 1) }, "The finalized history contradicts the last stored one: a proven transaction changed, is gone or was added later",
      unknown + "The finalized history contradicts the last stored one: a proven transaction changed, is gone or was added later"]]);
  assert.equal(at.settle(), "not-executed");
});

test("the wallet's reader asks for finalized data only, the height before the status and the balances last", async () => {
  const signature = b58encode(Buffer.alloc(64, 2)), query = { reservation: "ab".repeat(32), wallet: WALLET, message: "cd".repeat(32), signature };
  const epoch = { absoluteSlot: 1_500, blockHeight: 1_151, epoch: 1, slotIndex: 1, slotsInEpoch: 432_000, transactionCount: 1 };
  const row = (one, slot) => ({ signature: one, slot, err: null, memo: null, blockTime: null, confirmationStatus: "finalized" });
  const found = (one, slot, keys, before, after) => ({ slot, version: 0, transaction: { signatures: [one], message: { accountKeys: keys } },
    meta: { err: null, status: { Ok: null }, preBalances: before, postBalances: after, loadedAddresses: { writable: [], readonly: [] } } });
  const honest = { getGenesisHash: DEVNET_GENESIS, getEpochInfo: epoch, isBlockhashValid: { context: { slot: 1_499 }, value: true }, getBalance: { context: { slot: 1_501 }, value: 3_999_994_000 },
    getSignatureStatuses: { context: { slot: 1_510 }, value: [{ slot: 400, confirmations: null, err: null, status: { Ok: null }, confirmationStatus: "finalized" }] },
    getSignaturesForAddress: [row(signature, 400), row(FUNDING.signature, 300)],
    [FUNDING.signature]: found(FUNDING.signature, 300, [OTHER, WALLET], [5_000_000_000, 0], [1_000_000_000, 4_000_000_000]),
    [signature]: found(signature, 400, [WALLET, OTHER], [4_000_000_000, 0], [3_999_994_000, 1_000]) };
  /** One read against these replies, and what it asked for. */
  const ask = async (read, change = {}) => {
    const replies = { ...honest, ...change }, calls = [], saved = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const { method, params } = JSON.parse(init.body);
      assert.deepEqual([url, init.method, init.redirect], [DEVNET_RPC, "POST", "error"]);
      calls.push([method, ...params]);
      const result = replies[method === "getTransaction" ? params[0] : method];
      return { status: 200, ok: true, json: async () => structuredClone({ jsonrpc: "2.0", id: 1, result, ...change.envelope }) };
    };
    try { return { calls, value: await read() }; } finally { globalThis.fetch = saved; }
  };
  const outcome = change => ask(() => devnetWalletReader.readOutcome(query), change), commitment = "finalized";
  const { calls, value } = await outcome();
  const detail = { commitment, encoding: "json", maxSupportedTransactionVersion: 0 };
  assert.deepEqual(calls, [["getEpochInfo", { commitment, minContextSlot: 0 }], ["getSignatureStatuses", [signature], { searchTransactionHistory: true }],
    ["getBalance", WALLET, { commitment, minContextSlot: 1_500 }], ["getSignaturesForAddress", WALLET, { commitment, limit: 1000, minContextSlot: 1_501 }],
    ["getTransaction", FUNDING.signature, detail], ["getTransaction", signature, detail]]);
  assert.deepEqual(value, { ...query, blockHeight: 1_151, slot: 1_500, statusSlot: 1_510, status: { slot: 400, confirmations: null, confirmationStatus: "finalized", err: null },
    chain: { slot: 1_501, balance: 3_999_994_000n, history: [
      { signature: FUNDING.signature, slot: 300, err: null, paid: false, before: 0n, after: 4_000_000_000n },
      { signature, slot: 400, err: null, paid: true, before: 4_000_000_000n, after: 3_999_994_000n }] } });
  // One entry was asked for. Null in it says that the RPC has none. Every other reply says nothing at all.
  assert.equal((await outcome({ getSignatureStatuses: { context: { slot: 1_510 }, value: [null] } })).value.status, null);
  const unreadable = { message: "The devnet reply is missing, malformed or contradicts itself" };
  const refuses = async (read, changes) => { for (const change of changes) await assert.rejects(ask(read, change), unreadable, JSON.stringify(change)); };
  const settles = () => devnetWalletReader.readOutcome(query);
  await refuses(settles, [null, {}, { context: { slot: 1_510 }, value: [] }, { context: { slot: 1_510 } }, { context: { slot: 1_510 }, value: [null, null] },
    { context: { slot: 1_499 }, value: [null] }, { context: { slot: "1510" }, value: [null] }, { value: [null] }].map(getSignatureStatuses => ({ getSignatureStatuses })));
  const unsigned = await ask(() => devnetWalletReader.readOutcome({ ...query, signature: null }));
  assert.ok(unsigned.calls.every(([method]) => method !== "getSignatureStatuses"));
  assert.deepEqual([unsigned.value.signature, unsigned.value.status], [null, undefined]);

  await refuses(settles, [null, {}, { ...epoch, blockHeight: undefined }, { ...epoch, blockHeight: "1151" }, { ...epoch, absoluteSlot: undefined }, { ...epoch, blockHeight: 1_501 }]
    .map(getEpochInfo => ({ getEpochInfo })));
  await refuses(settles, [{ context: { slot: 1_499 }, value: 1 }, { context: {}, value: 1 }, { context: { slot: 1_501 }, value: null }, { context: { slot: 1_501 }, value: -1 }]
    .map(getBalance => ({ getBalance })));
  await refuses(settles, [{ id: 2 }, { jsonrpc: "1.0" }, { error: { code: -32_000 } }].map(envelope => ({ envelope })));

  // The wallet is a loaded account here, and another account pays. In the last case the payer is a loaded account too, and nobody signs.
  const loadedWallet = (accountKeys, writable) => ({ [FUNDING.signature]: { ...honest[FUNDING.signature], transaction: { signatures: [FUNDING.signature], message: { accountKeys } },
    meta: { ...honest[FUNDING.signature].meta, loadedAddresses: { writable, readonly: [] } } } });
  assert.deepEqual((await outcome(loadedWallet([OTHER], [WALLET]))).value.chain.history, value.chain.history);
  await refuses(settles, [loadedWallet([], [OTHER, WALLET])]);

  // The fee of the exact message bytes. Without a number it is unknown.
  const bytes = Buffer.from([1, 0, 1, 250, 251]), fee = change => ask(() => devnetWalletReader.readFee(bytes, 1_500), change), quote = (value, slot = 1_500) => ({ getFeeForMessage: { context: { slot }, value } });
  assert.deepEqual(await fee(quote(5_000)), { value: 5_000n, calls: [["getFeeForMessage", "AQAB+vs=", { commitment, minContextSlot: 1_500 }]] });
  await refuses(() => devnetWalletReader.readFee(bytes, 1_500), [quote(null), quote(undefined), quote("5000"), quote(-1), quote(0.5), quote(5_000, 1_499), { getFeeForMessage: 5_000 }, { getFeeForMessage: null }]);

  const blockhash = account(7), check = change => ask(() => devnetWalletReader.readBlockhash(blockhash), change);
  assert.deepEqual(await check(), { value: { valid: true, blockHeight: 1_151, slot: 1_500 }, calls: [["isBlockhashValid", blockhash, { commitment }], ["getEpochInfo", { commitment, minContextSlot: 1_499 }]] });
  assert.equal((await check({ isBlockhashValid: { context: { slot: 1_499 }, value: false } })).value.valid, false);
  // Without its own slot, or with an older height, the message's last block would be unknown.
  await refuses(() => devnetWalletReader.readBlockhash(blockhash), [{ isBlockhashValid: { value: true } }, { isBlockhashValid: null },
    ...["1499", -1, 1.5, null].map(slot => ({ isBlockhashValid: { context: { slot }, value: true } })), { isBlockhashValid: { context: { slot: 1_499 }, value: "true" } },
    { getEpochInfo: { ...epoch, absoluteSlot: 1_498 } }, { getEpochInfo: { ...epoch, blockHeight: 1_501 } }]);
});
