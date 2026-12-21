import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { ClusterNotAllowed, requireCluster } from "@bark/frontier-gates/cluster";
import { encodeBase58 } from "@bark/solana";
import { summarizeWalletBindingAudit as summarize, type WalletBindingAuditInput } from "../src/binding-session-audit.js";
import { connectExternal, embeddedWallet } from "../src/connection.js";
import { binding, receiptReview, type ConsumedConsent, type SignFeature } from "../src/gate.js";
import { digest } from "../src/proof.js";
import { WalletSession, type Chain, type SessionScope } from "../src/session.js";
import { devnetGenesis, fixtureBlockhash } from "../src/transaction.js";

const receiptOperation = "transfer-with-localnet-receipt";
const localGenesis = encodeBase58(Buffer.alloc(32, 7));
// The public cluster hashes from `@bark/frontier-gates/src/cluster.ts`.
const mainnetGenesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const testnetGenesis = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";

// A real external connection and login proof. The counters show the audit itself never
// prompts, signs or disconnects the wallet. Everything here is synthetic.
async function bound(chain: Chain = "solana:devnet", operation = "transfer") {
  const pair = generateKeyPairSync("ed25519");
  const publicKey: Uint8Array = Buffer.from(pair.publicKey.export({ format: "jwk" }).x!, "base64url");
  const address = encodeBase58(publicKey);
  const calls = { connects: 0, disconnects: 0, signs: 0 };
  let change: (() => void) | undefined;
  const identity = { account: { mode: "demo" as const, id: "demo" }, principalId: "person",
    beneficiaryId: "beneficiary", scopes: ["launchpad:read" as const] };
  const session = new WalletSession(identity, address, () => 100, chain);
  const account = { address, publicKey, chains: [chain] as string[], features: ["solana:signTransaction"] };
  const feature: SignFeature = { version: "1.0.0", supportedTransactionVersions: ["legacy"],
    async signTransaction() { calls.signs++; throw Error("audit must not sign"); } };
  const wallet = { accounts: [account] as readonly (typeof account)[], chains: [chain] as readonly string[], features: {
    "solana:signTransaction": feature as SignFeature | undefined,
    "standard:connect": { async connect() { calls.connects++; return { accounts: [account] }; } },
    "standard:disconnect": { async disconnect() { calls.disconnects++; } },
    "standard:events": { on(_event: "change", listener: () => void) {
      change = listener;
      return () => { change = undefined; };
    } },
  } };
  const connection = await connectExternal(wallet, address, session);
  const challenge = session.connect(address, 200);
  const signature: Uint8Array = sign(null, challenge, pair.privateKey);
  const { scope } = session.complete(challenge, signature);
  const local = chain === "solana:localnet";
  const draft: ConsumedConsent = { synthetic: true, attempt: "attempt", consentId: "grant", operation,
    quoteHash: digest("synthetic fee quote"), reviewHash: digest("synthetic reviewed transfer"),
    messageDigest: digest("synthetic transfer message"), genesis: local ? localGenesis : devnetGenesis,
    recentHashHex: local ? digest("synthetic local blockhash") : fixtureBlockhash, ...scope,
    issuedAt: 100, expiresAt: 130, lastValidHeight: 11n, recipient: encodeBase58(Buffer.alloc(32, 3)),
    asset: "SOL", decimals: 9, maxDebit: 5090n, minReceipt: 90n, fee: 5000n };
  // The receipt lane commits to the exact review the stub shows, as the localnet harness does.
  const consent: ConsumedConsent = operation === receiptOperation
    ? { ...draft, reviewHash: digest(JSON.stringify(receiptReview(draft, 90n))) } : draft;
  const input: WalletBindingAuditInput = { wallet: { kind: "external", connection }, consent, scope,
    committedBinding: binding(consent), proof: { message: challenge, signature },
    ...(local && { genesisPin: localGenesis }),
    ...(operation === receiptOperation && { receipt: { amount: 90n, shown: { ...receiptReview(consent, 90n) } } }) };
  return { pair, address, account, wallet, feature, session, scope, connection, challenge, signature, consent,
    input, calls, change: () => change?.() };
}
type Bound = Awaited<ReturnType<typeof bound>>;

function withConsent(b: Bound, override: Record<string, unknown>): WalletBindingAuditInput {
  const consent = { ...b.consent, ...override } as unknown as ConsumedConsent;
  let committedBinding: string | undefined;
  try { committedBinding = binding(consent); } catch { committedBinding = b.input.committedBinding; }
  return { ...b.input, consent, committedBinding };
}

test("an external devnet binding with complete evidence audits consistent", async () => {
  const b = await bound();
  const audit = summarize(b.input);
  assert.equal(audit.verdict, "consistent");
  assert.equal(audit.synthetic, true);
  assert.equal(audit.profile, "test");
  assert.equal(audit.walletKind, "external");
  assert.equal(audit.fingerprint, binding(b.consent));
  assert.match(audit.fingerprint ?? "", /^[0-9a-f]{64}$/);
  assert.deepEqual([audit.qualification, audit.wallet, audit.binding, audit.proof].map(check => check.status),
    ["pass", "pass", "pass", "pass"]);
  assert.deepEqual(audit.receipt, { status: "not-applicable", failed: [], unobserved: [] });
  assert.deepEqual([audit.failed, audit.unobserved], [[], []]);
  // Only connectExternal prompted. The audit left the session and connection as they were.
  assert.deepEqual(b.calls, { connects: 1, disconnects: 0, signs: 0 });
  assert.equal(b.session.current(b.scope), true);
  assert.equal(b.connection.selected().account, b.account);
});

test("the embedded wallet is refused while Q02 awaits an owner decision", async () => {
  const b = await bound();
  assert.throws(embeddedWallet, /required for Q02/);
  const external = summarize(b.input);
  const audit = summarize({ ...b.input, wallet: { kind: "embedded" } });
  assert.equal(audit.verdict, "refused");
  assert.equal(audit.walletKind, "embedded");
  assert.deepEqual(audit.wallet, { status: "fail", failed: ["embedded-awaits-owner-decision"], unobserved: [] });
  assert.deepEqual(audit.failed, ["wallet:embedded-awaits-owner-decision"]);
  // Embedded and external evidence differ only in the wallet section.
  assert.deepEqual({ ...audit, walletKind: "external", verdict: "consistent", wallet: external.wallet, failed: [] }, external);
  const unknown = summarize({ ...b.input, wallet: { kind: "custodial" } as never });
  assert.equal(unknown.walletKind, "unknown");
  assert.deepEqual(unknown.failed, ["wallet:wallet-kind-unknown"]);
});

test("missing evidence stays unknown and never audits consistent", async () => {
  const b = await bound();
  const bare = summarize({ wallet: { kind: "external" }, consent: b.consent });
  assert.equal(bare.verdict, "incomplete");
  assert.deepEqual(bare.failed, []);
  assert.deepEqual(bare.unobserved, ["wallet:connection-unobserved", "binding:scope-unobserved",
    "binding:binding-uncommitted", "proof:proof-unobserved"]);
  assert.deepEqual([bare.qualification, bare.wallet, bare.binding, bare.proof].map(check => check.status),
    ["pass", "unknown", "unknown", "unknown"]);
  const single: [WalletBindingAuditInput, string][] = [
    [{ ...b.input, wallet: { kind: "external" } }, "wallet:connection-unobserved"],
    [{ ...b.input, scope: undefined }, "binding:scope-unobserved"],
    [{ ...b.input, committedBinding: undefined }, "binding:binding-uncommitted"],
    [{ ...b.input, proof: undefined }, "proof:proof-unobserved"],
  ];
  for (const [input, code] of single) {
    const audit = summarize(input);
    assert.equal(audit.verdict, "incomplete", code);
    assert.deepEqual([audit.failed, audit.unobserved], [[], [code]], code);
  }
  // A failure outranks missing evidence, and both lists stay separate.
  const mixed = summarize({ wallet: { kind: "embedded" }, consent: b.consent });
  assert.equal(mixed.verdict, "refused");
  assert.deepEqual(mixed.failed, ["wallet:embedded-awaits-owner-decision"]);
  assert.deepEqual(mixed.unobserved, ["binding:scope-unobserved", "binding:binding-uncommitted", "proof:proof-unobserved"]);
});

test("revoked or re-pointed external connections fail the wallet section", async () => {
  const changes: [string, (b: Bound) => unknown, readonly string[]][] = [
    ["wallet change event", b => b.change(), ["connection-revoked"]],
    ["closed connection", b => b.connection.close(), ["connection-revoked"]],
    ["session disconnected", b => b.session.disconnect(), ["connection-revoked"]],
    ["account removed", b => { b.wallet.accounts = []; }, ["connection-revoked"]],
    ["replaced public key", b => { b.account.publicKey = Buffer.alloc(32, 9); }, ["account-key-mismatch"]],
    ["chain dropped by account", b => { b.account.chains = []; }, ["chain-unsupported-by-wallet"]],
    ["chain dropped by wallet", b => { b.wallet.chains = []; }, ["chain-unsupported-by-wallet"]],
    ["sign feature removed", b => { b.wallet.features["solana:signTransaction"] = undefined; }, ["sign-feature-missing"]],
    ["account feature swapped", b => { b.account.features = ["solana:signAndSendTransaction"]; }, ["sign-feature-missing"]],
    ["old feature version", b => { (b.feature as { version: string }).version = "0.9.0"; }, ["sign-feature-missing"]],
  ];
  for (const [label, change, expected] of changes) {
    const b = await bound();
    await change(b);
    const audit = summarize(b.input);
    assert.deepEqual(audit.wallet, { status: "fail", failed: expected, unobserved: [] }, label);
    assert.equal(audit.verdict, "refused", label);
    assert.equal(b.calls.signs, 0, label);
  }
  // The connection belongs to another account than the consent names.
  const b = await bound(), other = await bound();
  const audit = summarize({ ...b.input, wallet: other.input.wallet });
  assert.deepEqual(audit.wallet.failed, ["account-address-mismatch"]);
  assert.deepEqual(audit.failed, ["wallet:account-address-mismatch"]);
});

test("invalid proofs are rejected and an unusable address fails closed", async () => {
  const b = await bound(), stranger = await bound();
  const flipped = Uint8Array.from(b.signature);
  flipped[40] ^= 1;
  // The altered byte is the closing bracket, so the bytes still name this login.
  const altered = Uint8Array.from(b.challenge);
  altered[altered.length - 1] ^= 1;
  const proofs: [string, { message: Uint8Array; signature: Uint8Array }, string | readonly string[]][] = [
    ["altered message", { message: altered, signature: b.signature }, "proof-rejected"],
    ["flipped signature bit", { message: b.challenge, signature: flipped }, "proof-rejected"],
    ["short signature", { message: b.challenge, signature: b.signature.subarray(0, 63) }, "proof-rejected"],
    ["long signature", { message: b.challenge, signature: Uint8Array.from([...b.signature, 0]) }, "proof-rejected"],
    ["zero signature", { message: b.challenge, signature: new Uint8Array(64) }, "proof-rejected"],
    ["stranger key", { message: b.challenge, signature: sign(null, b.challenge, stranger.pair.privateKey) }, "proof-rejected"],
    ["stranger login", { message: stranger.challenge, signature: stranger.signature },
      ["proof-rejected", "proof-not-login-challenge"]],
    ["array message", { message: [...b.challenge] as unknown as Uint8Array, signature: b.signature }, "proof-malformed"],
  ];
  for (const [label, proof, code] of proofs) {
    const audit = summarize({ ...b.input, proof });
    const codes = typeof code === "string" ? [code] : code;
    assert.deepEqual(audit.proof, { status: "fail", failed: codes, unobserved: [] }, label);
    assert.deepEqual(audit.failed, codes.map(each => "proof:" + each), label);
    assert.equal(audit.verdict, "refused", label);
  }
  // The untouched proof still verifies, so each refusal above comes from its single change.
  assert.equal(summarize(b.input).proof.status, "pass");
  const unparsable = summarize(withConsent(b, { address: "0OIl" }));
  assert.deepEqual(unparsable.proof.failed, ["proof-address-invalid", "proof-not-login-challenge"]);
  assert.equal(unparsable.verdict, "refused");
});

test("a valid signature over bytes other than this login challenge is no proof", async () => {
  const b = await bound(), stranger = await bound();
  const login = (chain: string, principal: string, address: string) => Buffer.from("Bark synthetic wallet login\n"
    + JSON.stringify(["https://bark.invalid", chain, principal, { mode: "demo", id: "demo" }, "beneficiary", address,
      "00".repeat(24), 100, 200]));
  const messages: [string, Uint8Array][] = [
    ["synthetic transaction bytes", Buffer.from("synthetic unsigned transfer message")],
    ["login header not first", Buffer.concat([Buffer.from("x"), b.challenge])],
    ["another principal", login("solana:devnet", "another-person", b.address)],
    ["another chain", login("solana:localnet", "person", b.address)],
    ["another address", login("solana:devnet", "person", stranger.address)],
  ];
  for (const [label, message] of messages) {
    // The consent's own key signs each message, so only the challenge check refuses it.
    const audit = summarize({ ...b.input, proof: { message, signature: sign(null, message, b.pair.privateKey) } });
    assert.deepEqual(audit.proof, { status: "fail", failed: ["proof-not-login-challenge"], unobserved: [] }, label);
    assert.deepEqual(audit.failed, ["proof:proof-not-login-challenge"], label);
  }
  // The same builder with this consent's chain, principal and address passes.
  const own = login("solana:devnet", "person", b.address);
  assert.equal(summarize({ ...b.input, proof: { message: own, signature: sign(null, own, b.pair.privateKey) } }).proof.status,
    "pass");
});

test("qualification-only restrictions refuse other chains and landable devnet terms", async () => {
  const b = await bound();
  const cases: [string, Record<string, unknown>, readonly string[]][] = [
    ["mainnet chain", { chain: "solana:mainnet" }, ["chain-not-qualification"]],
    ["landable blockhash", { recentHashHex: digest("a landable blockhash") }, ["devnet-blockhash-not-fixture"]],
    ["foreign genesis", { genesis: localGenesis }, ["devnet-genesis-mismatch"]],
    ["real consent", { synthetic: false }, ["consent-not-synthetic"]],
    ["receipt lane on devnet", { operation: receiptOperation }, ["operation-not-qualified"]],
    ["unknown operation", { operation: "swap" }, ["operation-not-qualified"]],
  ];
  for (const [label, override, expected] of cases) {
    const audit = summarize(withConsent(b, override));
    assert.deepEqual(audit.qualification, { status: "fail", failed: expected, unobserved: [] }, label);
    assert.equal(audit.verdict, "refused", label);
  }
});

test("qualification follows the frontier profile outside the test worker", () => {
  // A child process selects its profile explicitly. Only the qualification section is read.
  const url = new URL("../src/binding-session-audit.js", import.meta.url).href;
  const script = [
    "const [url, chain, operation, pin] = process.argv.slice(1);",
    "const { summarizeWalletBindingAudit } = await import(url);",
    "const { devnetGenesis, fixtureBlockhash } = await import(new URL(\"./transaction.js\", url).href);",
    "const local = chain === \"solana:localnet\";",
    "const consent = { synthetic: true, chain, operation, genesis: local ? pin : devnetGenesis,",
    "  recentHashHex: local ? \"ab\".repeat(32) : fixtureBlockhash };",
    "const audit = summarizeWalletBindingAudit({ wallet: { kind: \"embedded\" }, consent, genesisPin: pin });",
    "console.log(JSON.stringify([audit.profile, audit.verdict, audit.qualification.failed]));",
  ].join("\n");
  const runs: [string, Chain, string, readonly string[]][] = [
    ["devnet", "solana:devnet", "transfer", []],
    ["devnet", "solana:localnet", "transfer", ["localnet-outside-test-profile"]],
    ["devnet", "solana:localnet", receiptOperation, ["localnet-outside-test-profile", "operation-not-qualified"]],
    ["localnet", "solana:devnet", "transfer", ["profile-not-qualification"]],
  ];
  for (const [selected, chain, operation, expected] of runs) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, url, chain, operation, localGenesis],
      { encoding: "utf8", env: { BARK_FRONTIER_PROFILE: selected } });
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), [selected, "refused", expected], selected + " " + chain);
  }
});

test("the localnet receipt lane needs the pinned validator genesis", async () => {
  const b = await bound("solana:localnet", receiptOperation);
  const audit = summarize(b.input);
  assert.equal(audit.verdict, "consistent");
  assert.deepEqual([audit.qualification.status, audit.receipt.status], ["pass", "pass"]);
  for (const genesisPin of [undefined, ""]) {
    const unpinned = summarize({ ...b.input, genesisPin });
    assert.equal(unpinned.verdict, "incomplete");
    assert.deepEqual(unpinned.unobserved, ["qualification:localnet-genesis-unpinned"]);
  }
  const wrong = summarize({ ...b.input, genesisPin: encodeBase58(Buffer.alloc(32, 8)) });
  assert.deepEqual(wrong.failed, ["qualification:localnet-genesis-mismatch"]);
  // A plain localnet transfer qualifies too, and has no receipt review to audit.
  const local = await bound("solana:localnet");
  const plain = summarize(local.input);
  assert.equal(plain.verdict, "consistent");
  assert.equal(plain.receipt.status, "not-applicable");
  // Consent and pin agree here, yet a public cluster hash or a malformed pin never qualifies.
  const pins: [string, string, string][] = [
    ["mainnet genesis", mainnetGenesis, "localnet-genesis-public"],
    ["devnet genesis", devnetGenesis, "localnet-genesis-public"],
    ["testnet genesis", testnetGenesis, "localnet-genesis-public"],
    ["short text pin", "pin", "localnet-genesis-malformed"],
    ["31-byte pin", encodeBase58(Buffer.alloc(31, 7)), "localnet-genesis-malformed"],
    ["non-base58 pin", "0".repeat(44), "localnet-genesis-malformed"],
  ];
  for (const [label, pin, code] of pins) {
    const audit = summarize({ ...withConsent(local, { genesis: pin }), genesisPin: pin });
    assert.equal(audit.verdict, "refused", label);
    assert.deepEqual([audit.failed, audit.unobserved], [["qualification:" + code], []], label);
    // The audit agrees with the cluster gate on every pin, so the copied hashes stay twins.
    await assert.rejects(requireCluster({ getGenesisHash: async () => pin }, "localnet", pin), ClusterNotAllowed, label);
  }
  await requireCluster({ getGenesisHash: async () => localGenesis }, "localnet", localGenesis);
});

test("receipt review flags every shown field that differs from the consent", async () => {
  const b = await bound("solana:localnet", receiptOperation);
  const shown = b.input.receipt!.shown;
  const { feeLamports: _dropped, ...withoutFee } = shown;
  const receipts: [string, NonNullable<WalletBindingAuditInput["receipt"]>, readonly string[]][] = [
    ["shown amount", { amount: 90n, shown: { ...shown, amountLamports: "91" } }, ["receipt-field-differs:amountLamports"]],
    ["shown amount as number", { amount: 90n, shown: { ...shown, amountLamports: 90 } }, ["receipt-field-differs:amountLamports"]],
    ["shown fee missing", { amount: 90n, shown: withoutFee }, ["receipt-field-differs:feeLamports"]],
    ["shown extra fields", { amount: 90n, shown: { zeta: 1, ...shown, alpha: 2 } },
      ["receipt-field-extra:alpha", "receipt-field-extra:zeta"]],
    ["plan amount", { amount: 91n, shown },
      ["min-receipt-not-exact", "max-debit-not-exact", "review-hash-mismatch", "receipt-field-differs:amountLamports"]],
    ["zero amount", { amount: 0n, shown }, ["receipt-amount-invalid"]],
    ["number amount", { amount: 90 as unknown as bigint, shown }, ["receipt-amount-invalid"]],
    ["shown null", { amount: 90n, shown: null as never }, ["receipt-shown-malformed"]],
  ];
  for (const [label, receipt, expected] of receipts) {
    const audit = summarize({ ...b.input, receipt });
    assert.deepEqual(audit.receipt, { status: "fail", failed: expected, unobserved: [] }, label);
    assert.equal(audit.verdict, "refused", label);
  }
  const terms: [string, Record<string, unknown>, readonly string[]][] = [
    ["consent receipt", { minReceipt: 89n }, ["min-receipt-not-exact"]],
    ["consent cap", { maxDebit: 5091n }, ["max-debit-not-exact"]],
    ["consent fee", { fee: 4999n }, ["max-debit-not-exact", "review-hash-mismatch", "receipt-field-differs:feeLamports"]],
    ["placeholder review hash", { reviewHash: digest("synthetic reviewed transfer") }, ["review-hash-mismatch"]],
    ["one hex digit off", { reviewHash: b.consent.reviewHash.replace(/^./, c => c === "0" ? "1" : "0") },
      ["review-hash-mismatch"]],
    ["number fee", { fee: 5000 }, ["receipt-terms-invalid"]],
    ["missing height", { lastValidHeight: undefined }, ["receipt-review-uncomputable"]],
    ["unknown operation", { operation: "swap" }, ["operation-unknown"]],
  ];
  for (const [label, override, expected] of terms)
    assert.deepEqual(summarize(withConsent(b, override)).receipt.failed, expected, label);
  // The stub always says localnet, so a devnet consent cannot carry a receipt review.
  const devnet = await bound();
  const draft = { ...devnet.consent, operation: receiptOperation };
  const consent = { ...draft, reviewHash: digest(JSON.stringify(receiptReview(draft, 90n))) };
  const onDevnet = summarize({ ...devnet.input, consent, receipt: { amount: 90n, shown: { ...receiptReview(consent, 90n) } } });
  assert.deepEqual(onDevnet.receipt.failed, ["receipt-chain-not-localnet"]);
  const plain = summarize({ ...devnet.input, receipt: b.input.receipt });
  assert.deepEqual(plain.receipt.failed, ["receipt-review-unexpected"]);
  assert.equal(b.calls.signs + devnet.calls.signs, 0);
});

test("the committed binding is checked against every consent field", async () => {
  const b = await bound();
  const fields = Object.keys(b.consent);
  assert.equal(fields.length, 22);
  for (const field of fields) {
    const value = (b.consent as unknown as Record<string, unknown>)[field];
    const changed = typeof value === "bigint" ? value + 1n : typeof value === "number" ? value + 1
      : typeof value === "boolean" ? !value : value + "x";
    const audit = summarize({ ...b.input, consent: { ...b.consent, [field]: changed } as ConsumedConsent });
    assert.ok(audit.binding.failed.includes("binding-mismatch"), field);
    assert.notEqual(audit.fingerprint, b.input.committedBinding, field);
  }
  const copy = summarize({ ...b.input, consent: { ...b.consent } });
  assert.deepEqual(copy.binding, { status: "pass", failed: [], unobserved: [] });
  assert.deepEqual(summarize({ ...b.input, committedBinding: digest("another reservation") }).failed,
    ["binding:binding-mismatch"]);
});

test("malformed consent terms fail the binding section with exact codes", async () => {
  const b = await bound();
  const u64 = (1n << 64n) - 1n;
  const cases: [string, Record<string, unknown>, readonly string[]][] = [
    ["negative fee", { fee: -1n }, ["fee-negative"]],
    ["zero receipt", { minReceipt: 0n }, ["min-receipt-not-positive"]],
    ["cap at u64", { maxDebit: u64 }, []],
    ["cap above u64", { maxDebit: u64 + 1n }, ["max-debit-above-u64"]],
    ["cap one below receipt and fee", { maxDebit: 5089n }, ["max-debit-below-receipt-and-fee"]],
    ["number fee", { fee: 5000 }, ["bigint-field-invalid"]],
    ["negative height", { lastValidHeight: -1n }, ["height-negative"]],
    ["empty window", { issuedAt: 130 }, ["window-invalid"]],
    ["fractional expiry", { expiresAt: 130.5 }, ["window-invalid"]],
    ["uppercase quote hash", { quoteHash: digest("synthetic fee quote").toUpperCase() }, ["quote-hash-malformed"]],
    ["hash-like object", { reviewHash: { toString: () => digest("synthetic reviewed transfer") } }, ["review-hash-malformed"]],
    ["short message digest", { messageDigest: "ab" }, ["message-digest-malformed"]],
    ["empty attempt", { attempt: "" }, ["attempt-missing"]],
    ["empty consent id", { consentId: "" }, ["consent-id-missing"]],
    ["empty recipient", { recipient: "" }, ["recipient-missing"]],
    ["other asset", { asset: "USDC" }, ["asset-not-sol"]],
    ["other decimals", { decimals: 6 }, ["asset-not-sol"]],
  ];
  for (const [label, override, expected] of cases)
    assert.deepEqual(summarize(withConsent(b, override)).binding.failed, expected, label);
  const missing = summarize(withConsent(b, { lastValidHeight: undefined }));
  assert.deepEqual(missing.binding.failed, ["bigint-field-invalid", "binding-uncomputable"]);
  assert.equal(missing.fingerprint, null);
});

test("the session scope must match the consent field by field", async () => {
  const b = await bound(), stranger = await bound();
  const fields: [keyof SessionScope, string, string][] = [
    ["sessionId", "another-session", "scope-session-mismatch"],
    ["principal", "another-person", "scope-principal-mismatch"],
    ["address", stranger.address, "scope-address-mismatch"],
    ["chain", "solana:localnet", "scope-chain-mismatch"],
  ];
  for (const [field, value, code] of fields) {
    const audit = summarize({ ...b.input, scope: { ...b.scope, [field]: value } });
    assert.deepEqual(audit.binding.failed, [code], field);
    assert.deepEqual(audit.failed, ["binding:" + code], field);
  }
  // A fresh login after reconnecting issues a new session id, which the old consent does not name.
  const again = await connectExternal(b.wallet, b.address, b.session);
  const challenge = b.session.connect(b.address, 200);
  const { scope } = b.session.complete(challenge, sign(null, challenge, b.pair.privateKey));
  const stale = summarize({ ...b.input, wallet: { kind: "external", connection: again }, scope });
  assert.deepEqual(stale.failed, ["binding:scope-session-mismatch"]);
});

test("the audit is deterministic, frozen and fails closed on hostile input", async () => {
  const b = await bound("solana:localnet", receiptOperation);
  const first = summarize(b.input);
  assert.deepEqual(summarize(b.input), first);
  assert.deepEqual(summarize({ ...b.input, consent: Object.freeze({ ...b.consent }) }), first);
  for (const part of [first, first.failed, first.unobserved, first.qualification, first.wallet, first.binding,
    first.receipt, first.receipt.failed, first.proof, first.proof.unobserved]) assert.ok(Object.isFrozen(part));
  assert.throws(() => { (first.failed as string[]).push("x"); }, TypeError);
  const malformed = ["qualification", "wallet", "binding", "receipt", "proof"].map(name => name + ":input-malformed");
  for (const hostile of [null, { wallet: null, consent: null, proof: null }]) {
    const audit = summarize(hostile as never);
    assert.equal(audit.verdict, "refused");
    assert.equal(audit.walletKind, "unknown");
    assert.equal(audit.fingerprint, null);
    assert.deepEqual([audit.failed, audit.unobserved], [malformed, []]);
  }
});
