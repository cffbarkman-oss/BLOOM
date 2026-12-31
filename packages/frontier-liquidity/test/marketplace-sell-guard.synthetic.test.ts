import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import dgram from "node:dgram";
import net from "node:net";
import { NATIVE_SOL_MINT, PublicKey, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import type { MarketplaceSellCheck, MarketplaceSellGuardInput, SellGuardReason, SellLiquidityLabel } from "@bark/frontier-liquidity";
import { guardMarketplaceSell } from "@bark/frontier-liquidity/marketplace-sell-guard";
import { PrincipalShortfall, verifyPrefixes, type Account, type Binding, type Checkpoint, type Prefix } from "../src/controller.synthetic.js";

// Every reading is account bytes built here and judged by the controller itself. No validator, no network.
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest();
const key = (label: string) => encodeBase58(sha256("bark.synthetic.sell-guard-test/" + label));
const elf = Buffer.from("synthetic controller ELF bytes, never deployed");
const labels = { synthetic: true, profile: "test", cluster: "localnet" } as const;
const binding: Binding = { ...labels, genesis: key("genesis"), program: key("program"), binaryHash: sha256(elf).toString("hex"),
  state: key("pool"), principalMint: key("lp-mint"), feeMint: key("fee-mint"), fees: key("fees"), intake: key("intake"),
  source: key("source"), principal: 100n, accrued: 10n, initialFeeBalance: 15n };
const first = key("vault"), successor = key("successor");
const tokenMint = key("token"), quoteMint = key("quote"), quoteVault = { address: key("quote-vault"), owner: key("pool-authority") };
const programId = new PublicKey(binding.program);
const custody = findProgramAddress([decodeBase58(binding.state)], programId);
const receiver = findProgramAddress([Buffer.from("intake"), decodeBase58(binding.state)], programId).address.toString();
const programData = findProgramAddress([decodeBase58(binding.program)], new PublicKey(loader)).address.toString();
// Deposit, a claim of 3, then the whole position moves into the successor vault.
const history: Checkpoint[] = [{ position: first, claimed: 0n }, { position: first, claimed: 3n }, { position: successor, claimed: 3n }];
const NOW = 1_800_000_100, READ_AT = NOW - 10, LAST_SLOT = 12, OUTPUT = 5_000n;

function tokenAccount(mint: string, owner: string, amount: bigint) {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mint));
  data.set(decodeBase58(owner), 32);
  data.writeBigUInt64LE(amount, 64);
  data[108] = 1;
  if (mint === NATIVE_SOL_MINT) data.writeUInt32LE(1, 109);
  return data;
}
function bankAt(step: Checkpoint, reserve: bigint, quote: string): Account[] {
  const executable = Buffer.alloc(36);
  executable.writeUInt32LE(2);
  executable.set(decodeBase58(programData), 4);
  const pd = Buffer.concat([Buffer.alloc(45), elf]);
  pd.writeUInt32LE(3);
  const state = Buffer.alloc(288);
  state.writeBigUInt64LE(1n);
  state.writeBigUInt64LE(binding.accrued - step.claimed, 8);
  state.writeBigUInt64LE(binding.principal, 16);
  [step.position, binding.principalMint, binding.fees, binding.feeMint, binding.intake, receiver]
    .forEach((address, k) => state.set(decodeBase58(address), 24 + 32 * k));
  state[216] = custody.bump;
  state[217] = state[218] = state[219] = 1;
  state.set(decodeBase58(binding.source), 220);
  state.writeBigUInt64LE(binding.principal * 11n / 100n, 256);
  state.writeBigUInt64LE(90_000n, 264);
  state.writeBigInt64LE(1_700_000_000n, 272);
  state.writeBigUInt64LE(binding.accrued, 280);
  const mint = (supply: bigint) => { const data = Buffer.alloc(82); data.writeBigUInt64LE(supply, 36); data[45] = 1; return data; };
  const owner = custody.address.toString();
  const accounts: [string, string, Buffer][] = [
    [binding.program, loader, executable], [programData, loader, pd], [binding.state, binding.program, state],
    [binding.principalMint, tokenProgram, mint(binding.principal + 5n)], [binding.feeMint, tokenProgram, mint(binding.initialFeeBalance)],
    [first, tokenProgram, tokenAccount(binding.principalMint, owner, step.position === first ? binding.principal : 0n)],
    [successor, tokenProgram, tokenAccount(binding.principalMint, owner, step.position === successor ? binding.principal : 0n)],
    [binding.fees, tokenProgram, tokenAccount(binding.feeMint, owner, binding.initialFeeBalance - step.claimed)],
    [binding.intake, tokenProgram, tokenAccount(binding.feeMint, receiver, step.claimed)],
    [quoteVault.address, tokenProgram, tokenAccount(quote, quoteVault.owner, reserve)]];
  return accounts.map(([address, program, data]) => ({ address, owner: program, executable: address === binding.program, data }));
}

type Observed = Extract<MarketplaceSellGuardInput["reading"], { readonly state: "observed" }>;
type Mutable<T> = T extends bigint | string | number | boolean | null | Uint8Array ? T : { -readonly [K in keyof T]: Mutable<T[K]> };
type Case = Mutable<Omit<MarketplaceSellGuardInput, "reading">> & { reading: Mutable<Observed> };
// A fresh copy of the passing case. The preview has the shape that previewMarketSell of @bark/launch returns.
function passing({ reserve = OUTPUT, quote = quoteMint, slot = LAST_SLOT }: { reserve?: bigint; quote?: string; slot?: number } = {}): Case {
  const prefixes: Prefix[] = history.map((step, index) =>
    ({ ...labels, index, genesis: binding.genesis, slot: slot - history.length + 1 + index, accounts: bankAt(step, reserve, quote) }));
  // The clone turns each Buffer into a plain Uint8Array, as a host without Buffer would pass it.
  const input: MarketplaceSellGuardInput = {
    preview: { network: "devnet", side: "sell", requestId: "sell-1", tokenMint, quoteMint: quote, amount: "700", barkFeeBps: 0, previewedAt: NOW - 5,
      quote: { state: "observed", quoteId: "quote-1", expectedOutput: String(OUTPUT), worstOutput: "4900", quotedAt: NOW - 6, expiresAt: NOW + 30 } },
    market: { tokenMint, quoteMint: quote, binding, quoteVault },
    reading: { state: "observed", observedAt: READ_AT, expected: history, prefixes },
    now: NOW, maxAgeSeconds: 10, newestSlot: null,
  };
  return structuredClone(input) as Case;
}
function bytes(input: Case, address: string, prefix = history.length - 1) {
  const account = input.reading.prefixes[prefix].accounts.find(a => a.address === address);
  assert.ok(account, address);
  return Buffer.from(account.data.buffer, account.data.byteOffset, account.data.byteLength);
}
const setUnits = (input: Case, address: string, units: bigint, prefix?: number) => bytes(input, address, prefix).writeBigUInt64LE(units, 64);
function check(change: (input: Case) => void = () => {}, options?: Parameters<typeof passing>[0]) {
  const input = passing(options);
  change(input);
  return guardMarketplaceSell(input);
}
function refused(result: MarketplaceSellCheck, state: SellLiquidityLabel, reason: SellGuardReason, name: string = reason) {
  assert.deepEqual([result.allowed, result.state, result.reason], [false, state, reason], name);
  // Facts only stand next to a label that a fresh and verified reading supports.
  assert.equal(result.pool === null, state === "unknown" || state === "stale", name);
  assert.equal(result.sent, false, name);
}
const verifiedPool = { pool: binding.state, slot: LAST_SLOT, observedAt: READ_AT, principal: 100n, principalInCustody: 100n };

test("known sufficient liquidity allows the sell preview", async t => {
  await t.test("the reserve that exactly covers the quote passes, with every fact and label", () => {
    const result = check();
    assert.deepEqual(result, {
      kind: "marketplace-sell-preview-check", synthetic: true, profile: "test", cluster: "localnet", coverage: "partial", sent: false,
      allowed: true, state: "sufficient", reason: null, message: "The pool could pay this quote when it was last read.",
      sell: { requestId: "sell-1", quoteId: "quote-1", tokenMint, quoteMint, amount: 700n, expectedOutput: OUTPUT },
      pool: { ...verifiedPool, quoteReserve: OUTPUT }, newestSlot: LAST_SLOT,
    });
    assert.ok([result, result.sell, result.pool].every(Object.isFrozen));
  });
  await t.test("amounts stay exact up to the largest token amount", () => {
    const top = (1n << 64n) - 1n;
    const largest = (input: Case) => { input.preview.amount = input.preview.quote.expectedOutput = input.preview.quote.worstOutput = String(top); };
    const result = check(largest, { reserve: top });
    assert.deepEqual([result.allowed, result.sell?.amount, result.sell?.expectedOutput, result.pool?.quoteReserve], [true, top, top, top]);
    refused(check(largest, { reserve: top - 1n }), "insufficient", "vault-too-small");
  });
  await t.test("a wrapped SOL vault pays a sell for SOL", () => {
    const result = check(undefined, { quote: NATIVE_SOL_MINT });
    assert.deepEqual([result.allowed, result.pool?.quoteReserve], [true, OUTPUT]);
  });
  await t.test("units that others sent into custody are not counted as principal", () => {
    const result = check(input => setUnits(input, successor, 105n));
    assert.deepEqual([result.allowed, result.pool], [true, { ...verifiedPool, quoteReserve: OUTPUT }]);
  });
  await t.test("a localnet preview passes as well", () => assert.equal(check(input => { input.preview.network = "localnet"; }).allowed, true));
});

test("withdrawn liquidity refuses the sell", async t => {
  for (const left of [0n, 1n, 99n]) await t.test(`${left} of 100 principal units left in custody`, () => {
    // The quote vault covers the quote, so only the withdrawal can be the reason.
    const result = check(input => setUnits(input, successor, left), { reserve: OUTPUT * 2n });
    refused(result, "withdrawn", "principal-withdrawn");
    assert.deepEqual(result.pool, { ...verifiedPool, principalInCustody: left, quoteReserve: null });
    assert.equal(result.newestSlot, LAST_SLOT);
  });
  await t.test("units in a retired vault count as still in custody", () => {
    const result = check(input => { setUnits(input, successor, 60n); setUnits(input, first, 39n); });
    refused(result, "withdrawn", "principal-withdrawn");
    assert.equal(result.pool?.principalInCustody, 99n);
    // All 100 units are still in custody, but not where the controller keeps them. That is a contradiction, not a withdrawal.
    refused(check(input => { setUnits(input, successor, 60n); setUnits(input, first, 40n); }), "unknown", "custody-unverified");
  });
  await t.test("only the newest read can say withdrawn, once the rest of it verifies", () => {
    refused(check(input => setUnits(input, first, 99n, 1)), "unknown", "custody-unverified", "an older read had the shortfall");
    const alone = (address: string, units: bigint) => check(input => { setUnits(input, successor, 0n); setUnits(input, address, units); });
    refused(alone(binding.fees, 11n), "unknown", "custody-unverified", "fee reserve short as well");
    refused(alone(binding.intake, 2n), "unknown", "custody-unverified", "intake short as well");
    refused(check(input => { setUnits(input, successor, 0n); bytes(input, binding.state)[216] ^= 1; }), "unknown", "custody-unverified");
  });
  await t.test("the controller gives the shortfall a type and keeps its refusal", () => {
    const input = passing();
    setUnits(input, successor, 40n);
    assert.throws(() => verifyPrefixes(input.market.binding, input.reading.expected, input.reading.prefixes), (error: unknown) => {
      assert.ok(error instanceof PrincipalShortfall);
      assert.deepEqual([error.message, error.index, error.units], ["Incomplete synthetic principal evidence", 2, 40n]);
      return true;
    });
  });
});

test("a reserve below the quoted output refuses the sell as insufficient", () => {
  for (const reserve of [0n, 1n, OUTPUT - 1n]) {
    const result = check(undefined, { reserve });
    refused(result, "insufficient", "vault-too-small", String(reserve));
    assert.deepEqual(result.pool, { ...verifiedPool, quoteReserve: reserve });
  }
  // The promised output decides, not the lower worst case.
  refused(check(undefined, { reserve: 4_900n }), "insufficient", "vault-too-small");
});

test("unknown liquidity refuses the sell and stays unknown", async t => {
  const noReading = { "liquidity-unknown": [null, undefined, { state: "unknown" }, {}, { state: "live" }, 7, "observed"],
    "liquidity-unavailable": [{ state: "unavailable" }] } as const;
  for (const [reason, readings] of Object.entries(noReading)) for (const reading of readings) await t.test(`${reason}: ${JSON.stringify(reading)}`, () => {
    const result = check(input => { input.newestSlot = 9; (input as { reading: unknown }).reading = reading; });
    refused(result, "unknown", reason as SellGuardReason);
    assert.equal(result.newestSlot, 9, "a failed read moves nothing");
  });
  const unverified: [string, (input: Case) => void][] = [
    ["no bank read", input => { input.reading.prefixes = []; input.reading.expected = []; }],
    ["a missing prefix", input => { delete input.reading.prefixes[1]; }],
    ["a missing account", input => { input.reading.prefixes[2].accounts = input.reading.prefixes[2].accounts.filter(a => a.address !== successor); }],
    ["prefixes that only look like a list", input => { (input.reading as { prefixes: unknown }).prefixes = { ...input.reading.prefixes, length: 3 }; }],
    ["another pool's controller", input => { input.market.binding.state = key("other-pool"); }],
    ["a missing controller record", input => { delete (input.market as { binding?: unknown }).binding; }],
    ["a missing market", input => { delete (input as { market?: unknown }).market; }],
    ["a sealed launch without a deposit", input => { bytes(input, binding.state).writeBigUInt64LE(2n); }],
    ["a cancelled launch", input => { bytes(input, binding.state).writeBigUInt64LE(3n); }],
    ["code in the reading", input => { Object.assign(input.reading.prefixes, { at: () => undefined }); }],
  ];
  for (const [name, change] of unverified) await t.test(name, () => {
    const result = check(input => { input.newestSlot = 9; change(input); });
    refused(result, "unknown", name === "code in the reading" ? "liquidity-unknown" : "custody-unverified");
    assert.equal(result.newestSlot, 9, "an unverified slot is not kept");
  });
  const ages: [string, (input: Case) => void][] = [
    ["reading from the future", input => { input.reading.observedAt = NOW + 1; }],
    ["fractional time", input => { input.reading.observedAt = READ_AT + 0.5; }],
    ["missing time", input => { delete (input.reading as { observedAt?: number }).observedAt; }],
    ["broken clock", input => { input.now = NaN; }],
    ["clock that is text", input => { (input as { now: unknown }).now = String(NOW + 1_000); }],
    ["clock behind the preview", input => { input.now = NOW - 6; }],
    ["no age limit", input => { input.maxAgeSeconds = Infinity; }],
    ["missing age limit", input => { delete (input as { maxAgeSeconds?: number }).maxAgeSeconds; }],
  ];
  for (const [name, change] of ages) await t.test(name, () => refused(check(change), "unknown", "age-unknown"));
});

test("stale liquidity refuses the sell and stays stale", async t => {
  await t.test("the age limit is the last fresh second", () => {
    assert.equal(check(input => { input.maxAgeSeconds = 10; }).allowed, true);
    refused(check(input => { input.maxAgeSeconds = 9; }), "stale", "reading-too-old");
    refused(check(input => { input.now = NOW + 1; }), "stale", "reading-too-old");
  });
  await t.test("an old reading is not called withdrawn or insufficient", () => {
    refused(check(input => { input.maxAgeSeconds = 9; setUnits(input, successor, 0n); }), "stale", "reading-too-old");
    refused(check(input => { input.maxAgeSeconds = 9; }, { reserve: 0n }), "stale", "reading-too-old");
  });
  await t.test("an expired quote is stale, whatever the pool holds", () => {
    const expired = (input: Case) => { input.preview.quote.expiresAt = NOW; };
    refused(check(expired), "stale", "quote-expired");
    refused(check(input => { expired(input); (input as { reading: unknown }).reading = null; }), "stale", "quote-expired");
    assert.equal(check(input => { input.preview.quote.expiresAt = NOW + 1; }).allowed, true);
  });
});

test("an older or failed read never replaces a withdrawal that was already seen", () => {
  let newestSlot: number | null = null;
  const next = (change: (input: Case) => void, slot?: number) => {
    const result = check(input => { input.newestSlot = newestSlot; change(input); }, { slot });
    newestSlot = result.newestSlot;
    return result;
  };
  assert.equal(next(() => {}, 20).allowed, true);
  refused(next(input => setUnits(input, successor, 0n), 21), "withdrawn", "principal-withdrawn");
  // A lagging node answers late. Its read is recent and verifies, but the withdrawal is newer.
  refused(next(() => {}, 20), "stale", "reading-behind");
  refused(next(input => { (input as { reading: unknown }).reading = { state: "unavailable" }; }), "unknown", "liquidity-unavailable");
  refused(next(() => {}, 20), "stale", "reading-behind");
  assert.equal(newestSlot, 21);
  // A withdrawal is noted even when the preview is refused first.
  refused(next(input => { setUnits(input, successor, 0n); input.preview.quote.expiresAt = NOW; }, 22), "stale", "quote-expired");
  refused(next(() => {}, 21), "stale", "reading-behind");
  // A read without a usable age still proves its slot. So does an old one.
  refused(next(input => { input.reading.observedAt = NOW + 1; }, 22), "unknown", "age-unknown");
  assert.equal(newestSlot, 22);
  refused(next(input => { input.reading.observedAt = NOW - 11; }, 23), "stale", "reading-too-old");
  refused(next(() => {}, 22), "stale", "reading-behind");
  assert.equal(newestSlot, 23);
  // The same bank read again is not older.
  refused(next(input => setUnits(input, successor, 0n), 23), "withdrawn", "principal-withdrawn");
  // After a restart the host has no slot, and the age limit still stops a replayed reading.
  refused(check(input => { input.reading.observedAt = NOW - 11; }), "stale", "reading-too-old");
  for (const lost of [undefined, NaN, -1, 1.5, "21"]) assert.throws(() => check(input => { (input as { newestSlot: unknown }).newestSlot = lost; }), TypeError);
});

test("an unverified quote vault leaves the pool partial, not empty", async t => {
  const vault = quoteVault.address;
  const cases: [string, (input: Case) => void][] = [
    ["not in the newest read", input => { input.reading.prefixes[2].accounts = input.reading.prefixes[2].accounts.filter(a => a.address !== vault); }],
    ["listed twice", input => { const { accounts } = input.reading.prefixes[2]; accounts.push(accounts.find(a => a.address === vault)!); }],
    ["another token program", input => { input.reading.prefixes[2].accounts.find(a => a.address === vault)!.owner = binding.program; }],
    ["another mint", input => { bytes(input, vault).set(decodeBase58(tokenMint)); }],
    ["another owner", input => { bytes(input, vault).set(decodeBase58(key("stranger")), 32); }],
    ["a delegate", input => { bytes(input, vault)[72] = 1; }],
    ["frozen", input => { bytes(input, vault)[108] = 2; }],
    ["a native account of another mint", input => { bytes(input, vault)[109] = 1; }],
    ["a close authority", input => { bytes(input, vault)[129] = 1; }],
    ["truncated", input => { const row = input.reading.prefixes[2].accounts.find(a => a.address === vault)!; row.data = row.data.slice(0, 164); }],
    ["no vault in the market record", input => { delete (input.market as { quoteVault?: unknown }).quoteVault; }],
  ];
  for (const [name, change] of cases) await t.test(name, () => {
    const result = check(change, { reserve: OUTPUT * 2n });
    refused(result, "partial", "vault-unverified");
    assert.deepEqual(result.pool, { ...verifiedPool, quoteReserve: null });
  });
  await t.test("a wrapped SOL vault that is not native", () =>
    refused(check(input => { bytes(input, vault)[109] = 0; }, { quote: NATIVE_SOL_MINT }), "partial", "vault-unverified"));
});

test("a malformed preview or one for another market is refused", async t => {
  const malformed: [string, (preview: Record<string, unknown>, quote: Record<string, unknown>) => void][] = [
    ["mainnet", preview => { preview.network = "mainnet-beta"; }], ["a buy", preview => { preview.side = "buy"; }],
    ["a Bark fee", preview => { preview.barkFeeBps = 1; }], ["an unknown Bark fee", preview => { delete preview.barkFeeBps; }],
    ["no request", preview => { preview.requestId = ""; }], ["one mint for both sides", preview => { preview.tokenMint = quoteMint; }],
    ["no quote", preview => { preview.quote = null; }], ["an unknown quote", (_, quote) => { quote.state = "unknown"; }],
    ["worst above expected", (_, quote) => { quote.worstOutput = "5001"; }],
    ["previewed before its quote", (_, quote) => { quote.quotedAt = NOW - 4; }], ["born expired", (_, quote) => { quote.expiresAt = NOW - 5; }],
    ...["0", "-1", "1.5", "007", "1e3", " 1", "", "18446744073709551616", 700, 700n, null].flatMap(value =>
      ["amount", "expectedOutput"].map((field): (typeof malformed)[number] => [`${field} ${typeof value} ${value}`, (preview, quote) => {
        (field === "amount" ? preview : quote)[field] = value;
      }])),
  ];
  for (const [name, change] of malformed) await t.test(name, () => {
    const result = check(input => change(input.preview as never, input.preview.quote as never), { reserve: (1n << 64n) - 1n });
    refused(result, "unknown", "preview-malformed");
    assert.equal(result.sell, null);
  });
  await t.test("another market", () => {
    refused(check(input => { input.preview.tokenMint = key("other-token"); }), "unknown", "other-market");
    refused(check(input => { input.preview.quoteMint = key("other-quote"); }), "unknown", "other-market");
  });
});

test("each caller field is read once and never changed", () => {
  const input = passing(), before = passing();
  const reads: string[] = [];
  const once = Object.defineProperties({}, Object.fromEntries(Object.entries(input).map(([name, value]) =>
    [name, { enumerable: true, get: () => { reads.push(name); return value; } }]))) as MarketplaceSellGuardInput;
  assert.equal(guardMarketplaceSell(once).allowed, true);
  assert.deepEqual(reads.sort(), ["market", "maxAgeSeconds", "newestSlot", "now", "preview", "reading"]);
  assert.deepEqual(input, before);

  // A bank read that shows a full vault on a second look would turn this refusal into a pass.
  const looks = [passing({ reserve: 0n }), passing()].map(({ reading }) => reading.prefixes[2].accounts);
  const shifting = passing();
  let count = 0;
  Object.defineProperty(shifting.reading.prefixes[2], "accounts", { enumerable: true, get: () => looks[Math.min(count++, 1)] });
  refused(guardMarketplaceSell(shifting), "insufficient", "vault-too-small");
  assert.equal(count, 1);

  const broken = passing();
  Object.defineProperty(broken.reading, "prefixes", { enumerable: true, get: () => { throw new Error("host failure"); } });
  refused(guardMarketplaceSell(broken), "unknown", "liquidity-unknown");
});

test("the guard does not send a transaction", t => {
  const connect = t.mock.method(net.Socket.prototype, "connect", () => { throw new Error("connected"); });
  const datagram = t.mock.method(dgram.Socket.prototype, "send", () => { throw new Error("sent"); });
  const request = t.mock.method(globalThis, "fetch", () => { throw new Error("fetched"); });
  const waiting = process.getActiveResourcesInfo();
  const results = [
    check(), check(undefined, { reserve: 0n }), check(input => setUnits(input, successor, 0n)), check(input => { input.maxAgeSeconds = 0; }),
    check(input => { input.market.quoteVault.owner = key("stranger"); }), check(input => { (input as { reading: unknown }).reading = null; }),
  ];
  assert.deepEqual(results.map(result => result.state), ["sufficient", "insufficient", "withdrawn", "stale", "partial", "unknown"]);
  assert.deepEqual([connect, datagram, request].map(mock => mock.mock.callCount()), [0, 0, 0]);
  // Nothing was left to run later either, such as a socket or a timer.
  assert.deepEqual(process.getActiveResourcesInfo(), waiting);
  // A result is plain facts. It carries nothing to sign, send or call.
  const walk = (value: unknown): void => {
    assert.ok(value === null || ["bigint", "boolean", "number", "string"].includes(typeof value) ||
      typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype, String(value));
    if (value !== null && typeof value === "object") Object.values(value).forEach(walk);
  };
  for (const result of results) {
    walk(result);
    assert.equal(result.sent, false);
    assert.deepEqual(Object.keys(result).sort(), ["allowed", "cluster", "coverage", "kind", "message", "newestSlot", "pool", "profile",
      "reason", "sell", "sent", "state", "synthetic"]);
  }
});

test("the guard ships behind the package fence and the root still exposes only types", async () => {
  assert.deepEqual(Object.keys(await import("@bark/frontier-liquidity/marketplace-sell-guard")), ["guardMarketplaceSell"]);
  assert.deepEqual(Object.keys(await import("@bark/frontier-liquidity")), []);
  for (const profile of ["localnet", "devnet"]) {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", 'import "@bark/frontier-liquidity/marketplace-sell-guard"'],
      { encoding: "utf8", env: { BARK_FRONTIER_PROFILE: profile } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /OwnerDecisionPending/);
  }
});
