import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58, ReadTransportError, RpcError, RpcTransportError, SolanaRpc } from "@bark/solana";
import {
  assessAuthorityFlags,
  type AuthorityFacts,
  type AuthorityFlag,
  type AuthorityFlagId,
  type Fact,
  type FactSource,
  type SourcedAuthorityFacts,
} from "../src/authority-flags.js";
import * as marketIntel from "../src/index.js";
import { readMintFacts, type MintFactsReadOptions } from "../src/mint-facts-read.js";

/*
 * Every reply below was recorded from api.devnet.solana.com on 17 Dec 2026,
 * read-only and keyless. Each answers the reader's own request:
 * `getMultipleAccounts` for [mint, Clock sysvar] with encoding base64 and
 * commitment finalized. Account bytes are kept as hex and turned back into the
 * node's base64 at run time. Fixtures marked "derived" edit recorded bytes in
 * the test and say which bytes. Offline: each reply is replayed through an
 * injected fetch on a real SolanaRpc client.
 */

const DEVNET = "https://api.devnet.solana.com";
const MAINNET = "https://api.mainnet-beta.solana.com";
const LOOPBACK = "http://127.0.0.1:8899";
const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR_OWNER = "Sysvar1111111111111111111111111111111111111";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const AT = 1_797_524_800; // 2026-12-17T16:26:40.000Z
const AT_TEXT = "2026-12-17T16:26:40.000Z";

/** The public clusters' genesis hashes, as `getGenesisHash` answers them. */
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET_GENESIS = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
/** Synthetic: the genesis hash of a fresh local validator, which matches no public cluster. */
const LOCAL_GENESIS = encodeBase58(Uint8Array.from({ length: 32 }, (_, index) => index + 1));

interface Recorded {
  address: string;
  slot: number;
  owner: string;
  lamports: number;
  hex: string;
  clockHex: string;
}

/** The wrapped SOL mint (SPL Token), with no mint and no freeze authority. */
const NATIVE: Recorded = {
  address: "So11111111111111111111111111111111111111112",
  slot: 534_121_343,
  owner: TOKEN_PROGRAM,
  lamports: 1_512_439_952_450,
  hex: [
    "000000000000000000000000000000000000000000000000000000000000000000000000000000000000000009010000",
    "00000000000000000000000000000000000000000000000000000000000000000000",
  ].join(""),
  clockHex: "7f0bd61f000000009070236b00000000d404000000000000d504000000000000ed0e246b00000000",
};

/** Circle's devnet USDC mint (SPL Token), with mint and freeze authority both set. */
const USDC: Recorded = {
  address: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
  slot: 534_121_356,
  owner: TOKEN_PROGRAM,
  lamports: 507_116_905_289,
  hex: [
    "01000000eb8544cf9118277a9632e9995066651bbfb1408b8573ebc02e53efab5abf0e0b8f4326111abdcbfd06010100",
    "0000a80633ff067d88dfa5d4357bf44e26cecccf0866688103c6ba609fa44c18d208",
  ].join(""),
  clockHex: "8c0bd61f000000009070236b00000000d404000000000000d504000000000000f00e246b00000000",
};
const USDC_MINT_AUTHORITY = "GrNg1XM2ctzeE2mXxXCfhcTUbejM8Z4z4wNVTy2FjMEz";
const USDC_FREEZE_AUTHORITY = "CJtyoKSLrktozQzjERTiK3btQtiTK3nN4QrqGHLidyCT";

/**
 * PayPal USD on devnet (Token-2022), 869 bytes. Extensions in account order:
 * MintCloseAuthority, PermanentDelegate, TransferFeeConfig (0 bps, cap 0),
 * ConfidentialTransferMint, ConfidentialTransferFeeConfig, TransferHook (no
 * hook program), MetadataPointer and TokenMetadata.
 */
const PYUSD: Recorded = {
  address: "CXk2AMBfi3TwaEL2468s6zP8xq9NxTXjp9gjMgzeUynM",
  slot: 534_121_369,
  owner: TOKEN_2022,
  lamports: 16_892_448_160,
  hex: [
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
  ].join(""),
  clockHex: "990bd61f000000009070236b00000000d404000000000000d504000000000000f30e246b00000000",
};
const PYUSD_MINT_AUTHORITY = "A7Gfpja2PainfhxwLVqXuzH7AYAM7eaTdkNirSox4YJM";
/** Freeze authority and permanent delegate of the devnet PYUSD mint. */
const PYUSD_DELEGATE = "DFWDTsWsyGgFLbVARTS92wHDKK2hwTUNk71uPM3mf16S";
/** Holds the fee, hook, close and metadata-pointer authorities of the devnet PYUSD mint. */
const PYUSD_ADMIN = "G8ENSYKVGPbRTbcN1BxXuRMYeCq13271UjCUrrpZTJ4X";

// ---------------------------------------------------------------- fixtures

function bytesOf(hex: string): Uint8Array {
  return new Uint8Array(Buffer.from(hex, "hex"));
}

function hexOf(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

interface AccountShape {
  owner: string;
  lamports: number;
  hex: string;
  executable?: boolean;
  /** The size the node reports; defaults to the byte count, null leaves it out. */
  space?: number | null;
}

/** An account as the node writes it, rentEpoch u64::MAX included. */
function accountJson(account: AccountShape): string {
  const space = account.space === undefined ? account.hex.length / 2 : account.space;
  return `{"data":["${Buffer.from(account.hex, "hex").toString("base64")}","base64"],` +
    `"executable":${account.executable === true},"lamports":${account.lamports},"owner":"${account.owner}",` +
    `"rentEpoch":18446744073709551615${space === null ? "" : `,"space":${space}`}}`;
}

function mintJson(recorded: Recorded, edit: Partial<AccountShape> = {}): string {
  return accountJson({ owner: recorded.owner, lamports: recorded.lamports, hex: recorded.hex, ...edit });
}

function clockJson(clockHex: string, edit: Partial<AccountShape> = {}): string {
  return accountJson({ owner: SYSVAR_OWNER, lamports: 1_169_280, hex: clockHex, ...edit });
}

/** The `getMultipleAccounts` result for [mint, Clock]: by default exactly as recorded. */
function result(recorded: Recorded, edit: { mint?: string | null; clock?: string | null; slot?: number } = {}): string {
  const mint = edit.mint === undefined ? mintJson(recorded) : edit.mint;
  const clock = edit.clock === undefined ? clockJson(recorded.clockHex) : edit.clock;
  return `{"context":{"apiVersion":"4.5.0","slot":${edit.slot ?? recorded.slot}},"value":[${mint ?? "null"},${clock ?? "null"}]}`;
}

interface Sent {
  method: string;
  params: unknown[];
}

/** A real SolanaRpc whose fetch answers each request with `answer` and records every request. */
function replay(answer: string | (() => Promise<Response>), endpoint = DEVNET): { rpc: SolanaRpc; sent: Sent[] } {
  const sent: Sent[] = [];
  const rpc = new SolanaRpc({
    endpoint,
    maxRetries: 0,
    fetch: async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      sent.push({ method: body.method, params: body.params });
      if (typeof answer !== "string") return answer();
      return new Response(`{"jsonrpc":"2.0","id":${body.id},"result":${answer}}`);
    },
  });
  return { rpc, sent };
}

const GENESIS_READ: Sent = { method: "getGenesisHash", params: [] };

/**
 * A loopback client. The accounts replay `answer` through a real SolanaRpc. A scripted `genesis` answers
 * the genesis read, so the reader's own check sees replies that SolanaRpc's shape check would refuse first.
 * Both requests land in `sent`, in order.
 */
function loopback(genesis: () => Promise<unknown>, answer = result(NATIVE), endpoint = LOOPBACK): {
  rpc: MintFactsReadOptions["rpc"];
  sent: Sent[];
} {
  const { rpc: client, sent } = replay(answer, endpoint);
  const rpc = {
    host: client.host,
    getMultipleAccountsAt: client.getMultipleAccountsAt.bind(client),
    getGenesisHash: async (): Promise<string> => {
      sent.push(GENESIS_READ);
      return (await genesis()) as string;
    },
  };
  return { rpc, sent };
}

/**
 * A real SolanaRpc on a loopback endpoint. Its own getGenesisHash request is answered with `genesis`
 * (a JSON result, or a whole HTTP reply), and every other request with `answer`.
 */
function nodeLoopback(genesis: string | (() => Promise<Response>), answer = result(NATIVE)): { rpc: SolanaRpc; sent: Sent[] } {
  const sent: Sent[] = [];
  const rpc = new SolanaRpc({
    endpoint: LOOPBACK,
    maxRetries: 0,
    fetch: async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      sent.push({ method: body.method, params: body.params });
      const reply = body.method === "getGenesisHash" ? genesis : answer;
      if (typeof reply !== "string") return reply();
      return new Response(`{"jsonrpc":"2.0","id":${body.id},"result":${reply}}`);
    },
  });
  return { rpc, sent };
}

/** A loopback client that has the accounts read and no genesis read. */
function noGenesisRead(endpoint: string): { rpc: MintFactsReadOptions["rpc"]; sent: Sent[] } {
  const { rpc: client, sent } = replay(result(NATIVE), endpoint);
  return { rpc: { host: client.host, getMultipleAccountsAt: client.getMultipleAccountsAt.bind(client) }, sent };
}

function options(rpc: MintFactsReadOptions["rpc"], extra: Partial<MintFactsReadOptions> = {}): MintFactsReadOptions {
  return { rpc, commitment: "finalized", env: {}, now: () => AT * 1000, ...extra };
}

/** Reads `mint` from a devnet client replaying `answer`. */
async function readReplayed(mint: string, answer: string, extra: Partial<MintFactsReadOptions> = {}): Promise<SourcedAuthorityFacts> {
  return readMintFacts(mint, options(replay(answer).rpc, extra));
}

// ---------------------------------------------------------------- byte edits for derived fixtures

const TLV_START = 166;

/** Token-2022 TLV entries from byte 166, each with its offset and raw bytes. */
function extensionEntries(bytes: Uint8Array): Array<{ type: number; offset: number; raw: Uint8Array }> {
  const found: Array<{ type: number; offset: number; raw: Uint8Array }> = [];
  let offset = TLV_START;
  while (offset + 4 <= bytes.length) {
    const type = (bytes[offset] as number) | ((bytes[offset + 1] as number) << 8);
    if (type === 0) break;
    const length = (bytes[offset + 2] as number) | ((bytes[offset + 3] as number) << 8);
    found.push({ type, offset, raw: bytes.slice(offset, offset + 4 + length) });
    offset += 4 + length;
  }
  return found;
}

function tlv(type: number, value: Uint8Array): Uint8Array {
  return Uint8Array.from([type & 0xff, type >> 8, value.length & 0xff, value.length >> 8, ...value]);
}

/** Recorded PYUSD bytes keeping only the extension types `keep` accepts, then `extra` entries. */
function pyusdWith(keep: (type: number) => boolean, extra: Uint8Array[] = []): string {
  const bytes = bytesOf(PYUSD.hex);
  const kept = extensionEntries(bytes).filter((entry) => keep(entry.type)).map((entry) => [...entry.raw]);
  return hexOf(Uint8Array.from([...bytes.slice(0, TLV_START), ...kept.flat(), ...extra.flatMap((entry) => [...entry])]));
}

/** Recorded PYUSD bytes with the newer transfer fee replaced (at value offset 90: epoch u64, cap u64, bps u16). */
function pyusdNewerFee(epoch: bigint, maximumFee: bigint, basisPoints: number): string {
  const bytes = bytesOf(PYUSD.hex);
  const fee = extensionEntries(bytes).find((entry) => entry.type === 1);
  assert.ok(fee);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const newer = fee.offset + 4 + 90;
  view.setBigUint64(newer, epoch, true);
  view.setBigUint64(newer + 8, maximumFee, true);
  view.setUint16(newer + 16, basisPoints, true);
  return hexOf(bytes);
}

/** A recorded Clock with its slot (offset 0) or epoch (offset 16) replaced. */
function clockEdited(clockHex: string, field: "slot" | "epoch", value: bigint): string {
  const bytes = bytesOf(clockHex);
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setBigUint64(field === "slot" ? 0 : 16, value, true);
  return hexOf(bytes);
}

// ---------------------------------------------------------------- expected values

const notIntegrated = { status: "unavailable", reason: "not-integrated" } as const;
const fieldMissing = { status: "unknown", reason: "field-missing" } as const;
const revoked = { status: "observed", value: { present: false } } as const;

function heldBy(address: string): Fact<{ present: true; address: string }> {
  return { status: "observed", value: { present: true, address } };
}

function seen<T>(value: T): Fact<T> {
  return { status: "observed", value };
}

/** Every fact the read covers is `fact`; the metadata authority is never read here. */
function every(fact: Fact<never>): AuthorityFacts {
  return {
    mintAuthority: fact,
    freezeAuthority: fact,
    metadataUpdateAuthority: notIntegrated,
    permanentDelegate: fact,
    transferFee: fact,
    transferHook: fact,
  };
}

/** Bark's read source; slot null when the read observed nothing. */
function barkRead(slot: number | null, source = "Solana devnet RPC", commitment: "confirmed" | "finalized" = "finalized"): FactSource {
  return { kind: "bark-read", source, observedAt: AT, slot, commitment };
}

/** The decoded PYUSD facts, as recorded. */
const PYUSD_FACTS: AuthorityFacts = {
  mintAuthority: heldBy(PYUSD_MINT_AUTHORITY),
  freezeAuthority: heldBy(PYUSD_DELEGATE),
  metadataUpdateAuthority: notIntegrated,
  permanentDelegate: heldBy(PYUSD_DELEGATE),
  transferFee: seen({
    extension: true,
    current: { basisPoints: 0, maximumFee: 0n },
    scheduled: seen(null),
    authority: heldBy(PYUSD_ADMIN),
  }),
  transferHook: seen({ extension: true, program: { present: false }, authority: heldBy(PYUSD_ADMIN) }),
};

function flag(facts: SourcedAuthorityFacts, id: AuthorityFlagId): AuthorityFlag {
  const found = assessAuthorityFlags(facts.mint, [facts]).flags.find((entry) => entry.id === id);
  assert.ok(found, id);
  return found;
}

function scope(slot: number, source = "Solana devnet RPC"): string {
  return "Bark read via " + source + " at slot " + slot + " (finalized, " + AT_TEXT + ")";
}

/** The scope of a read that observed nothing names no slot. */
function unansweredScope(source: string): string {
  return "Bark read via " + source + " (finalized, " + AT_TEXT + ")";
}

const MAINNET_OFF = { status: "unavailable", reason: "mainnet-read-off" } as const;
const SOURCE_ERROR = { status: "unavailable", reason: "source-error" } as const;

/** A transfer-fee rate as the flag text writes it. */
function rate(basisPoints: number, cap: string): string {
  return basisPoints + " bps, capped at " + cap + " base units per transfer";
}

// ---------------------------------------------------------------- tests

test("an SPL Token mint with both authorities revoked reads observed revoked", async () => {
  const { rpc, sent } = replay(result(NATIVE));
  const facts = await readMintFacts(NATIVE.address, options(rpc));
  assert.deepEqual(facts, {
    mint: NATIVE.address,
    source: barkRead(NATIVE.slot),
    facts: {
      mintAuthority: revoked,
      freezeAuthority: revoked,
      metadataUpdateAuthority: notIntegrated,
      // The classic program has no extensions at all, so none of them can exist.
      permanentDelegate: revoked,
      transferFee: seen({ extension: false }),
      transferHook: seen({ extension: false }),
    },
  });
  // One request reads both the mint and the Clock from the same bank.
  assert.deepEqual(sent, [{
    method: "getMultipleAccounts",
    params: [[NATIVE.address, CLOCK_SYSVAR], { encoding: "base64", commitment: "finalized" }],
  }]);
  const mint = flag(facts, "mint-authority");
  assert.equal(mint.status, "observed-false");
  assert.equal(mint.text, "Mint authority revoked. " + scope(NATIVE.slot) + ".");
  assert.equal(flag(facts, "freeze-authority").text, "Freeze authority revoked. " + scope(NATIVE.slot) + ".");
  assert.equal(flag(facts, "metadata-authority").status, "unavailable");
  assert.equal(flag(facts, "metadata-authority").reason, "not-integrated");
});

test("an SPL Token mint with live authorities reads them as present, with holders", async () => {
  const facts = await readReplayed(USDC.address, result(USDC));
  assert.deepEqual(facts.source, barkRead(USDC.slot));
  assert.deepEqual(facts.facts, {
    mintAuthority: heldBy(USDC_MINT_AUTHORITY),
    freezeAuthority: heldBy(USDC_FREEZE_AUTHORITY),
    metadataUpdateAuthority: notIntegrated,
    permanentDelegate: revoked,
    transferFee: seen({ extension: false }),
    transferHook: seen({ extension: false }),
  });
  const mint = flag(facts, "mint-authority");
  assert.equal(mint.status, "observed-true");
  assert.equal(mint.text, "Mint authority present, held by " + USDC_MINT_AUTHORITY + ". " + scope(USDC.slot) + ".");
  assert.deepEqual(flag(facts, "freeze-authority").addresses, [USDC_FREEZE_AUTHORITY]);
});

test("a Token-2022 mint reads its delegate, fee and hook extensions", async () => {
  const facts = await readReplayed(PYUSD.address, result(PYUSD));
  assert.deepEqual(facts, { mint: PYUSD.address, source: barkRead(PYUSD.slot), facts: PYUSD_FACTS });
  // These bytes hold the metadata extensions, but the metadata authority stays outside this read.
  assert.deepEqual(facts.facts.metadataUpdateAuthority, notIntegrated);

  const report = assessAuthorityFlags(PYUSD.address, [facts]);
  assert.deepEqual(report.checks, { total: 8, observedByBarkRead: 7, observedByProviderOnly: 0, unknown: 0, unavailable: 1 });
  assert.equal(flag(facts, "balance-authority").text, "Permanent delegate present, held by " + PYUSD_DELEGATE + ". " + scope(PYUSD.slot) + ".");
  // Per S-17, a 0 bps fee and an empty hook are shown with the authority that can change them.
  const fee = flag(facts, "transfer-fee");
  assert.equal(fee.status, "observed-false");
  assert.equal(fee.text, "Transfer fee now " + rate(0, "0") + "; the fee authority can change it. " + scope(PYUSD.slot) + ".");
  assert.equal(fee.changeAuthority, "observed-true");
  const hook = flag(facts, "transfer-hook");
  assert.equal(hook.status, "observed-false");
  assert.equal(hook.text, "No transfer-hook program now; the hook authority can set one. " + scope(PYUSD.slot) + ".");
  assert.deepEqual(flag(facts, "transfer-hook-authority").addresses, [PYUSD_ADMIN]);
});

test("an unknown extension type turns would-be absences into unknown", async () => {
  // Derived: recorded PYUSD without its delegate (12), fee (1, 16) and hook (14) entries.
  const stripped = (type: number): boolean => ![1, 12, 14, 16].includes(type);
  // Type 29 is the first number the layout reference does not name, i.e. a newer token program.
  const newer = tlv(29, Uint8Array.of(1, 2, 3, 4));
  const without = await readReplayed(PYUSD.address, result(PYUSD, { mint: mintJson(PYUSD, { hex: pyusdWith(stripped) }) }));
  assert.deepEqual(without.facts, {
    ...PYUSD_FACTS,
    permanentDelegate: revoked,
    transferFee: seen({ extension: false }),
    transferHook: seen({ extension: false }),
  });
  const withUnknown = await readReplayed(PYUSD.address, result(PYUSD, { mint: mintJson(PYUSD, { hex: pyusdWith(stripped, [newer]) }) }));
  assert.deepEqual(withUnknown.source, barkRead(PYUSD.slot));
  assert.deepEqual(withUnknown.facts, {
    ...PYUSD_FACTS,
    permanentDelegate: fieldMissing,
    transferFee: fieldMissing,
    transferHook: fieldMissing,
  });
  for (const id of ["balance-authority", "transfer-fee", "transfer-fee-authority", "transfer-hook", "transfer-hook-authority"] as const) {
    const reading = flag(withUnknown, id);
    assert.equal(reading.status, "unknown", id);
    assert.equal(reading.text, "Not known: the source did not report this.", id);
  }
  // A delegate extension whose key was cleared also reads as absent, so it turns unknown too.
  const cleared = bytesOf(pyusdWith(() => true, [newer]));
  const delegate = extensionEntries(cleared).find((entry) => entry.type === 12);
  assert.ok(delegate);
  cleared.fill(0, delegate.offset + 4, delegate.offset + 36);
  const clearedFacts = await readReplayed(PYUSD.address, result(PYUSD, { mint: mintJson(PYUSD, { hex: hexOf(cleared) }) }));
  assert.deepEqual(clearedFacts.facts.permanentDelegate, fieldMissing);
  // Decoded extensions are never hidden: with all of them present, the unknown type changes no fact.
  const full = await readReplayed(PYUSD.address, result(PYUSD, { mint: mintJson(PYUSD, { hex: pyusdWith(() => true, [newer]) }) }));
  assert.deepEqual(full.facts, PYUSD_FACTS);
});

test("the fee in force follows the epoch of the Clock read alongside the mint", async () => {
  // Derived: recorded PYUSD with a newer fee of 250 bps (cap 1,000,000) from epoch 1237; the recorded Clock says 1236.
  const scheduledHex = pyusdNewerFee(1237n, 1_000_000n, 250);
  const before = await readReplayed(PYUSD.address, result(PYUSD, { mint: mintJson(PYUSD, { hex: scheduledHex }) }));
  assert.deepEqual(before.facts.transferFee, seen({
    extension: true,
    current: { basisPoints: 0, maximumFee: 0n },
    scheduled: seen({ basisPoints: 250, maximumFee: 1_000_000n, epoch: 1237 }),
    authority: heldBy(PYUSD_ADMIN),
  }));
  const fee = flag(before, "transfer-fee");
  assert.equal(fee.status, "observed-true");
  assert.equal(fee.text, "Transfer fee now " + rate(0, "0") + "; changes to " + rate(250, "1000000") +
    " from epoch 1237; the fee authority can change it. " + scope(PYUSD.slot) + ".");

  // Derived: the same slot with the Clock's epoch set to 1237 and then 1238. The newer fee is in force.
  for (const epoch of [1237n, 1238n]) {
    const clock = clockJson(clockEdited(PYUSD.clockHex, "epoch", epoch));
    const after = await readReplayed(PYUSD.address, result(PYUSD, { mint: mintJson(PYUSD, { hex: scheduledHex }), clock }));
    assert.deepEqual(after.facts.transferFee, seen({
      extension: true,
      current: { basisPoints: 250, maximumFee: 1_000_000n },
      scheduled: seen(null),
      authority: heldBy(PYUSD_ADMIN),
    }), String(epoch));
  }

  // A newer entry with the same rate schedules no change, whatever its epoch.
  const sameRate = await readReplayed(PYUSD.address, result(PYUSD, { mint: mintJson(PYUSD, { hex: pyusdNewerFee(1237n, 0n, 0) }) }));
  assert.deepEqual(sameRate.facts.transferFee, PYUSD_FACTS.transferFee);
  // An epoch past 2^53 cannot be shown exactly, so the schedule is unknown while the fee in force stays observed.
  const far = await readReplayed(PYUSD.address, result(PYUSD, { mint: mintJson(PYUSD, { hex: pyusdNewerFee(1n << 60n, 5n, 1) }) }));
  assert.deepEqual(far.facts.transferFee, seen({
    extension: true,
    current: { basisPoints: 0, maximumFee: 0n },
    scheduled: fieldMissing,
    authority: heldBy(PYUSD_ADMIN),
  }));
});

test("transport, HTTP, JSON-RPC and malformed-reply failures are source errors", async () => {
  const failures: Array<[string, string | (() => Promise<Response>)]> = [
    ["dropped socket", async () => { throw new TypeError("fetch failed"); }],
    ["rate limited", async () => new Response("slow down", { status: 429 })],
    ["server error", async () => new Response("busy", { status: 503 })],
    ["node behind", async () => new Response('{"jsonrpc":"2.0","id":1,"error":{"code":-32005,"message":"Node is behind"}}')],
    ["not JSON", async () => new Response("<html>")],
    ["no context slot", `{"value":[${mintJson(NATIVE)},${clockJson(NATIVE.clockHex)}]}`],
    ["one entry for two addresses", `{"context":{"slot":${NATIVE.slot}},"value":[${mintJson(NATIVE)}]}`],
    ["malformed account", result(NATIVE, { mint: '{"data":"AAAA","owner":7}' })],
  ];
  for (const [name, answer] of failures) {
    const { rpc, sent } = replay(answer);
    const facts = await readMintFacts(NATIVE.address, options(rpc));
    assert.equal(sent.length, 1, name);
    assert.deepEqual(facts, {
      mint: NATIVE.address,
      source: barkRead(null),
      facts: every({ status: "unavailable", reason: "source-error" }),
    }, name);
    const reading = flag(facts, "mint-authority");
    assert.equal(reading.status, "unavailable", name);
    assert.equal(reading.text, "Unavailable: the source could not be reached. Try again later.", name);
  }
});

test("a Clock or size that contradicts the reply makes it a source error", async () => {
  const sourceError = every({ status: "unavailable", reason: "source-error" });
  const contradictions: Array<[string, string]> = [
    ["Clock names the next slot", result(NATIVE, { clock: clockJson(clockEdited(NATIVE.clockHex, "slot", BigInt(NATIVE.slot + 1))) })],
    ["Clock names a slot past 2^53", result(NATIVE, { clock: clockJson(clockEdited(NATIVE.clockHex, "slot", (1n << 64n) - 1n)) })],
    ["reply slot differs from the Clock", result(NATIVE, { slot: NATIVE.slot - 1 })],
    ["no Clock account", result(NATIVE, { clock: null })],
    ["Clock not owned by the sysvar program", result(NATIVE, { clock: clockJson(NATIVE.clockHex, { owner: TOKEN_PROGRAM }) })],
    ["executable Clock", result(NATIVE, { clock: clockJson(NATIVE.clockHex, { executable: true }) })],
    ["short Clock", result(NATIVE, { clock: clockJson(NATIVE.clockHex.slice(0, 78)) })],
    ["Clock size contradicts its bytes", result(NATIVE, { clock: clockJson(NATIVE.clockHex, { space: 41 }) })],
    ["mint size contradicts its bytes", result(NATIVE, { mint: mintJson(NATIVE, { space: 81 }) })],
  ];
  for (const [name, answer] of contradictions) {
    assert.deepEqual(await readReplayed(NATIVE.address, answer), { mint: NATIVE.address, source: barkRead(null), facts: sourceError }, name);
  }
  // Without a reported size the bytes are taken as they are.
  const unsized = await readReplayed(NATIVE.address, result(NATIVE, { mint: mintJson(NATIVE, { space: null }), clock: clockJson(NATIVE.clockHex, { space: null }) }));
  assert.deepEqual(unsized.facts.mintAuthority, revoked);
});

test("no account, another owner or refused bytes leave every covered fact unknown, never absent", async () => {
  const bytes = bytesOf(NATIVE.hex);
  const uninitialised = Uint8Array.from(bytes);
  uninitialised[45] = 0;
  const notMintType = bytesOf(PYUSD.hex);
  notMintType[165] = 2;
  const cases: Array<[string, Recorded, string | null]> = [
    ["no account at the slot", NATIVE, null],
    ["owned by the system program", NATIVE, mintJson(NATIVE, { owner: SYSTEM_PROGRAM })],
    ["executable account", NATIVE, mintJson(NATIVE, { executable: true })],
    ["classic program, token-account size", NATIVE, mintJson(NATIVE, { hex: NATIVE.hex + "00".repeat(83) })],
    ["classic program, Token-2022 bytes", PYUSD, mintJson(PYUSD, { owner: TOKEN_PROGRAM })],
    ["classic program, not initialised", NATIVE, mintJson(NATIVE, { hex: hexOf(uninitialised) })],
    ["Token-2022, not initialised", NATIVE, mintJson(NATIVE, { owner: TOKEN_2022, hex: hexOf(uninitialised) })],
    ["Token-2022, account type is not mint", PYUSD, mintJson(PYUSD, { hex: hexOf(notMintType) })],
    ["Token-2022, last entry cut short", PYUSD, mintJson(PYUSD, { hex: PYUSD.hex.slice(0, -2) })],
    ["Token-2022, too short for a mint", NATIVE, mintJson(NATIVE, { owner: TOKEN_2022, hex: NATIVE.hex.slice(0, -2) })],
  ];
  for (const [name, recorded, mint] of cases) {
    const facts = await readReplayed(recorded.address, result(recorded, { mint }));
    assert.deepEqual(facts, { mint: recorded.address, source: barkRead(recorded.slot), facts: every(fieldMissing) }, name);
    assert.equal(flag(facts, "transfer-fee").text, "Not known: the source did not report this.", name);
  }
  // The same bytes under the Token-2022 program read as a mint with no extensions.
  const asToken2022 = await readReplayed(NATIVE.address, result(NATIVE, { mint: mintJson(NATIVE, { owner: TOKEN_2022 }) }));
  assert.deepEqual(asToken2022.facts.transferFee, seen({ extension: false }));
});

test("mainnet endpoints are read only with BARK_MAINNET_READ exactly 1", async () => {
  const gated: Array<[string, string]> = [
    [MAINNET, "Solana mainnet RPC"],
    ["https://mainnet.helius-rpc.com/", "Solana mainnet RPC"],
    ["https://rpc.example.invalid", "Solana RPC"],
    ["https://api.testnet.solana.com", "Solana RPC"],
    ["https://api.devnet.solana.com:8899", "Solana RPC"],
    ["http://127.0.0.1.example.invalid:8899", "Solana RPC"],
  ];
  const off: Array<Record<string, string | undefined>> = [
    {}, { BARK_MAINNET_READ: undefined }, { BARK_MAINNET_READ: "" }, { BARK_MAINNET_READ: "0" }, { BARK_MAINNET_READ: "true" },
    { BARK_MAINNET_READ: "yes" }, { BARK_MAINNET_READ: " 1" }, { BARK_MAINNET_READ: "1 " }, { BARK_MAINNET_READ: "01" },
  ];
  for (const [endpoint, label] of gated) {
    for (const env of off) {
      const { rpc, sent } = replay(result(NATIVE), endpoint);
      const facts = await readMintFacts(NATIVE.address, options(rpc, { env }));
      assert.equal(sent.length, 0, endpoint + " " + JSON.stringify(env));
      assert.deepEqual(facts, {
        mint: NATIVE.address,
        source: barkRead(null, label),
        facts: every({ status: "unavailable", reason: "mainnet-read-off" }),
      });
    }
    const { rpc, sent } = replay(result(NATIVE), endpoint);
    const facts = await readMintFacts(NATIVE.address, options(rpc, { env: { BARK_MAINNET_READ: "1" } }));
    assert.equal(sent.length, 1, endpoint);
    assert.deepEqual(facts.source, barkRead(NATIVE.slot, label));
    assert.deepEqual(facts.facts.mintAuthority, revoked);
  }
  const offFlag = flag(await readMintFacts(NATIVE.address, options(replay(result(NATIVE), MAINNET).rpc)), "freeze-authority");
  assert.equal(offFlag.text, "Unavailable: mainnet reads are off.");

  // The official devnet hosts need no opt-in. A loopback host needs a genesis check first (tests below).
  const open: Array<[string, string]> = [
    [DEVNET, "Solana devnet RPC"],
    ["https://devnet.helius-rpc.com/", "Solana devnet RPC"],
  ];
  for (const [endpoint, label] of open) {
    const { rpc, sent } = replay(result(NATIVE), endpoint);
    const facts = await readMintFacts(NATIVE.address, options(rpc, { env: {} }));
    assert.equal(sent.length, 1, endpoint);
    assert.deepEqual(facts.source, barkRead(NATIVE.slot, label));
  }
});

test("a loopback host is localnet only when its genesis hash names no public cluster", async () => {
  const accountsRead: Sent = {
    method: "getMultipleAccounts",
    params: [[NATIVE.address, CLOCK_SYSVAR], { encoding: "base64", commitment: "finalized" }],
  };
  // A fresh local validator needs no opt-in: its genesis hash is read first, and then the accounts.
  for (const endpoint of [LOOPBACK, "http://localhost:8899", "http://[::1]:8899", "http://127.0.0.1"]) {
    const { rpc, sent } = loopback(async () => LOCAL_GENESIS, result(NATIVE), endpoint);
    const facts = await readMintFacts(NATIVE.address, options(rpc));
    assert.deepEqual(sent, [GENESIS_READ, accountsRead], endpoint);
    assert.deepEqual(facts.source, barkRead(NATIVE.slot, "Solana localnet RPC"), endpoint);
    assert.deepEqual(facts.facts.mintAuthority, revoked, endpoint);
  }
  const localnet = await readMintFacts(NATIVE.address, options(loopback(async () => LOCAL_GENESIS).rpc));
  assert.equal(flag(localnet, "mint-authority").text, "Mint authority revoked. " + scope(NATIVE.slot, "Solana localnet RPC") + ".");

  // A tunnel to devnet reads as devnet, still without the opt-in.
  const devnet = loopback(async () => DEVNET_GENESIS);
  assert.deepEqual((await readMintFacts(NATIVE.address, options(devnet.rpc))).source, barkRead(NATIVE.slot, "Solana devnet RPC"));
  assert.deepEqual(devnet.sent, [GENESIS_READ, accountsRead]);

  // A tunnel to mainnet is a mainnet endpoint, and testnet is gated like the testnet host.
  const gated: Array<[string, string]> = [[MAINNET_GENESIS, "Solana mainnet RPC"], [TESTNET_GENESIS, "Solana RPC"]];
  const off: Array<Record<string, string | undefined>> = [
    {}, { BARK_MAINNET_READ: "0" }, { BARK_MAINNET_READ: "true" }, { BARK_MAINNET_READ: " 1" },
  ];
  for (const [genesis, label] of gated) {
    for (const env of off) {
      const { rpc, sent } = loopback(async () => genesis);
      const facts = await readMintFacts(NATIVE.address, options(rpc, { env }));
      // Only the genesis read goes out.
      assert.deepEqual(sent, [GENESIS_READ], label + " " + JSON.stringify(env));
      assert.deepEqual(facts, { mint: NATIVE.address, source: barkRead(null, label), facts: every(MAINNET_OFF) }, label);
    }
    // With the opt-in it is read, under its own name.
    const { rpc, sent } = loopback(async () => genesis);
    const facts = await readMintFacts(NATIVE.address, options(rpc, { env: { BARK_MAINNET_READ: "1" } }));
    assert.deepEqual(sent, [GENESIS_READ, accountsRead], label);
    assert.deepEqual(facts.source, barkRead(NATIVE.slot, label));
    assert.deepEqual(facts.facts.mintAuthority, revoked, label);
  }
});

test("an unreadable genesis hash refuses any loopback read", async () => {
  const unreadable: Array<[string, () => Promise<unknown>]> = [
    ["method not found", async () => { throw new RpcError("RPC error", LOOPBACK, { code: -32601 }); }],
    ["dropped socket", async () => { throw new RpcTransportError("transport failure", LOOPBACK); }],
    ["not JSON", async () => { throw new ReadTransportError("non-JSON response", LOOPBACK); }],
    ["empty string", async () => ""],
    ["not base58", async () => "0OIl" + MAINNET_GENESIS.slice(4)],
    ["31 bytes", async () => encodeBase58(new Uint8Array(31).fill(9))],
    ["33 bytes", async () => encodeBase58(new Uint8Array(33).fill(9))],
    ["mainnet genesis and a space", async () => MAINNET_GENESIS + " "],
    ["mainnet genesis after a leading 1", async () => "1" + MAINNET_GENESIS],
    ["a number", async () => 7],
    ["null", async () => null],
    ["an object", async () => ({ genesis: MAINNET_GENESIS })],
  ];
  for (const env of [{}, { BARK_MAINNET_READ: "1" }]) {
    for (const [name, genesis] of unreadable) {
      const { rpc, sent } = loopback(genesis);
      const facts = await readMintFacts(NATIVE.address, options(rpc, { env }));
      // Nothing more is sent, and the endpoint is not named localnet.
      assert.deepEqual(sent, [GENESIS_READ], name);
      assert.deepEqual(facts, { mint: NATIVE.address, source: barkRead(null, "Solana RPC"), facts: every(SOURCE_ERROR) }, name);
    }
  }
  // A fault that is no read failure is thrown, as on the account read.
  const bug = loopback(async () => { throw new TypeError("genesis bug"); });
  await assert.rejects(() => readMintFacts(NATIVE.address, options(bug.rpc)), { name: "TypeError", message: "genesis bug" });
  assert.deepEqual(bug.sent, [GENESIS_READ]);
  // A client with no genesis read cannot check a loopback endpoint: a caller error, before any request.
  // A genesis read that is no function counts as none.
  for (const endpoint of [LOOPBACK, "http://localhost", "http://[::1]:8899"]) {
    const { rpc, sent } = noGenesisRead(endpoint);
    const notCallable = { ...rpc, getGenesisHash: MAINNET_GENESIS } as unknown as MintFactsReadOptions["rpc"];
    for (const client of [rpc, notCallable]) {
      for (const env of [{}, { BARK_MAINNET_READ: "1" }]) {
        await assert.rejects(() => readMintFacts(NATIVE.address, options(client, { env })), {
          name: "TypeError", message: "a loopback endpoint needs rpc.getGenesisHash",
        }, endpoint);
      }
    }
    assert.equal(sent.length, 0, endpoint);
  }
  // The same client still reads a devnet host, which needs no genesis check.
  const devnetHost = noGenesisRead(DEVNET);
  assert.deepEqual((await readMintFacts(NATIVE.address, options(devnetHost.rpc))).source, barkRead(NATIVE.slot));
  assert.equal(devnetHost.sent.length, 1);
});

test("a real SolanaRpc on a loopback host runs its own genesis read first", async () => {
  const accountsRead: Sent = {
    method: "getMultipleAccounts",
    params: [[NATIVE.address, CLOCK_SYSVAR], { encoding: "base64", commitment: "finalized" }],
  };
  const quoted = (text: string): string => JSON.stringify(text);
  // A plain SolanaRpc sends its own genesis read, then the accounts read.
  const local = nodeLoopback(quoted(LOCAL_GENESIS));
  const localnet = await readMintFacts(NATIVE.address, options(local.rpc));
  assert.deepEqual(local.sent, [GENESIS_READ, accountsRead]);
  assert.deepEqual(localnet.source, barkRead(NATIVE.slot, "Solana localnet RPC"));
  assert.deepEqual(localnet.facts.mintAuthority, revoked);
  assert.deepEqual(localnet.facts.freezeAuthority, revoked);

  // A tunnel to devnet reads as devnet; a tunnel to mainnet or testnet waits for the opt-in.
  const devnet = nodeLoopback(quoted(DEVNET_GENESIS));
  assert.deepEqual((await readMintFacts(NATIVE.address, options(devnet.rpc))).source, barkRead(NATIVE.slot));
  assert.deepEqual(devnet.sent, [GENESIS_READ, accountsRead]);
  for (const [genesis, label] of [[MAINNET_GENESIS, "Solana mainnet RPC"], [TESTNET_GENESIS, "Solana RPC"]] as const) {
    const off = nodeLoopback(quoted(genesis));
    assert.deepEqual(await readMintFacts(NATIVE.address, options(off.rpc)), {
      mint: NATIVE.address, source: barkRead(null, label), facts: every(MAINNET_OFF),
    }, label);
    assert.deepEqual(off.sent, [GENESIS_READ], label);
    const on = nodeLoopback(quoted(genesis));
    const read = await readMintFacts(NATIVE.address, options(on.rpc, { env: { BARK_MAINNET_READ: "1" } }));
    assert.deepEqual(read.source, barkRead(NATIVE.slot, label));
    assert.deepEqual(read.facts.mintAuthority, revoked, label);
    assert.deepEqual(on.sent, [GENESIS_READ, accountsRead], label);
  }

  // Every failed or malformed genesis reply refuses the read as a source error, opt-in or not.
  // The genesis read is a fresh client's first request, so its reply id is 1.
  const failed: Array<[string, string | (() => Promise<Response>)]> = [
    ["null", "null"],
    ["a number", "7"],
    ["empty string", quoted("")],
    ["an object", JSON.stringify({ genesis: MAINNET_GENESIS })],
    ["31 bytes", quoted(encodeBase58(new Uint8Array(31).fill(9)))],
    ["33 bytes", quoted(encodeBase58(new Uint8Array(33).fill(9)))],
    ["mainnet genesis and a space", quoted(MAINNET_GENESIS + " ")],
    ["not base58", quoted("0OIl" + MAINNET_GENESIS.slice(4))],
    ["method not found", async () => new Response(`{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"Method not found"}}`)],
    ["another request's id", async () => new Response(`{"jsonrpc":"2.0","id":2,"result":${quoted(LOCAL_GENESIS)}}`)],
    ["HTTP 503", async () => new Response("unavailable", { status: 503 })],
    ["not JSON", async () => new Response("<html>")],
    ["dropped socket", async () => { throw new TypeError("fetch failed"); }],
  ];
  for (const env of [{}, { BARK_MAINNET_READ: "1" }]) {
    for (const [name, genesis] of failed) {
      const { rpc, sent } = nodeLoopback(genesis);
      const facts = await readMintFacts(NATIVE.address, options(rpc, { env }));
      // Nothing more is sent, and the endpoint is not named localnet.
      assert.deepEqual(sent, [GENESIS_READ], name);
      assert.deepEqual(facts, { mint: NATIVE.address, source: barkRead(null, "Solana RPC"), facts: every(SOURCE_ERROR) }, name);
    }
  }
});

test("refused and failed reads print no slot; answered reads print theirs", async () => {
  const sourceErrorText = "Unavailable: the source could not be reached. Try again later.";
  const offText = "Unavailable: mainnet reads are off.";
  const unanswered: Array<[string, () => Promise<SourcedAuthorityFacts>, string, string]> = [
    ["mainnet host", () => readMintFacts(NATIVE.address, options(replay(result(NATIVE), MAINNET).rpc)), "Solana mainnet RPC", offText],
    ["loopback, mainnet genesis", () => readMintFacts(NATIVE.address, options(loopback(async () => MAINNET_GENESIS).rpc)), "Solana mainnet RPC", offText],
    ["loopback, no genesis", () => readMintFacts(NATIVE.address, options(loopback(async () => null).rpc)), "Solana RPC", sourceErrorText],
    ["dropped socket", () => readMintFacts(NATIVE.address, options(replay(async () => { throw new TypeError("fetch failed"); }).rpc)), "Solana devnet RPC", sourceErrorText],
    ["Clock names the next slot", () => readReplayed(NATIVE.address, result(NATIVE, {
      clock: clockJson(clockEdited(NATIVE.clockHex, "slot", BigInt(NATIVE.slot + 1))),
    })), "Solana devnet RPC", sourceErrorText],
  ];
  for (const [name, read, label, text] of unanswered) {
    const facts = await read();
    assert.deepEqual(facts.source, barkRead(null, label), name);
    for (const reading of assessAuthorityFlags(NATIVE.address, [facts]).flags) {
      const reason = reading.id === "metadata-authority" ? "Unavailable — analysis not integrated" : text;
      assert.equal(reading.text, reason, name + " " + reading.id);
      assert.deepEqual(reading.readings.map((entry) => entry.text), [unansweredScope(label) + ": " + reason], name + " " + reading.id);
    }
  }
  // An answered read keeps its slot, even when it found no account there.
  const noAccount = flag(await readReplayed(NATIVE.address, result(NATIVE, { mint: null })), "mint-authority");
  assert.deepEqual(noAccount.readings.map((entry) => entry.text), [scope(NATIVE.slot) + ": Not known: the source did not report this."]);
  const answered = flag(await readReplayed(NATIVE.address, result(NATIVE)), "mint-authority");
  assert.deepEqual(answered.readings.map((entry) => entry.text), [scope(NATIVE.slot) + ": Mint authority revoked"]);
});

test("a Bark read without a slot can observe nothing", () => {
  const unanswered = barkRead(null, "Solana localnet RPC");
  const failed = every(SOURCE_ERROR);
  const bark = (facts: AuthorityFacts, source: unknown = unanswered): SourcedAuthorityFacts =>
    ({ mint: NATIVE.address, source: source as FactSource, facts });
  // Each covered fact observed in turn is a contract error, and the same fact at a slot is accepted.
  const observations: Array<[keyof AuthorityFacts, Fact<unknown>]> = [
    ["mintAuthority", revoked], ["freezeAuthority", heldBy(USDC_FREEZE_AUTHORITY)], ["metadataUpdateAuthority", revoked],
    ["permanentDelegate", revoked], ["transferFee", seen({ extension: false })], ["transferHook", seen({ extension: false })],
  ];
  for (const [field, fact] of observations) {
    const facts = { ...failed, [field]: fact } as AuthorityFacts;
    assert.throws(() => assessAuthorityFlags(NATIVE.address, [bark(facts)]), {
      name: "RangeError", message: "sources[0] is a Bark read with observed facts but no slot",
    }, field);
    assert.equal(assessAuthorityFlags(NATIVE.address, [bark(facts, barkRead(NATIVE.slot))]).checks.observedByBarkRead > 0, true, field);
  }
  // Only null means no slot: a missing or malformed slot is still refused.
  for (const slot of [undefined, -1, 0.5, "0", Number.NaN]) {
    assert.throws(() => assessAuthorityFlags(NATIVE.address, [bark(failed, { ...unanswered, slot })]), {
      name: "RangeError", message: "sources[0].source.slot must be an integer from 0 to 9007199254740991",
    }, String(slot));
  }
  // With nothing observed it stands beside a provider, whose observation then leads; Bark's reading comes first.
  const provider: SourcedAuthorityFacts = {
    mint: NATIVE.address,
    source: { kind: "provider", source: "Provider A", observedAt: AT },
    facts: { ...failed, mintAuthority: revoked },
  };
  const mint = assessAuthorityFlags(NATIVE.address, [provider, bark(failed)]).flags.find((entry) => entry.id === "mint-authority");
  assert.ok(mint);
  assert.equal(mint.status, "observed-false");
  assert.deepEqual(mint.basis, [provider.source]);
  assert.deepEqual(mint.readings.map((entry) => entry.text), [
    unansweredScope("Solana localnet RPC") + ": Unavailable: the source could not be reached. Try again later.",
    "Provider A (provider view, fetched " + AT_TEXT + "): Mint authority revoked",
  ]);
});

test("caller errors throw, and only read failures become facts", async () => {
  const { rpc, sent } = replay(result(NATIVE));
  const badMints: unknown[] = [
    "", "So1111", NATIVE.address + " ", " " + NATIVE.address, "0OIl" + NATIVE.address.slice(4), 7, null,
    "1".repeat(31), "1".repeat(45),
  ];
  for (const mint of badMints) {
    await assert.rejects(() => readMintFacts(mint as string, options(rpc)), {
      name: "TypeError", message: "mint must be a base58 address of 32 bytes",
    }, String(mint));
  }
  for (const commitment of ["processed", "", undefined]) {
    await assert.rejects(() => readMintFacts(NATIVE.address, options(rpc, { commitment: commitment as "finalized" })), {
      name: "RangeError", message: "commitment must be confirmed or finalized",
    });
  }
  for (const env of [null, undefined, "1"]) {
    await assert.rejects(() => readMintFacts(NATIVE.address, options(rpc, { env: env as unknown as Record<string, string> })), {
      name: "TypeError", message: "env must be the caller's environment",
    });
  }
  assert.equal(sent.length, 0);
  for (const now of [() => Number.NaN, () => -1, () => 8_640_000_000_000_001, () => "1" as unknown as number]) {
    await assert.rejects(() => readMintFacts(NATIVE.address, options(replay(result(NATIVE)).rpc, { now })), {
      name: "RangeError", message: "now() must return Unix time in milliseconds",
    });
  }

  // A fault that is not a read failure never becomes a source error.
  const broken = { host: "api.devnet.solana.com", getMultipleAccountsAt: async () => { throw new TypeError("decoder bug"); } };
  await assert.rejects(() => readMintFacts(NATIVE.address, options(broken)), { name: "TypeError", message: "decoder bug" });
  const providerFault = {
    host: "api.devnet.solana.com",
    getMultipleAccountsAt: async () => { throw new RpcError("RPC error", DEVNET, { code: -32603 }); },
  };
  const facts = await readMintFacts(NATIVE.address, options(providerFault));
  assert.deepEqual(facts.facts, every({ status: "unavailable", reason: "source-error" }));
});

test("the read records its commitment and the observation second", async () => {
  const { rpc, sent } = replay(result(USDC));
  const facts = await readMintFacts(USDC.address, options(rpc, { commitment: "confirmed", now: () => AT * 1000 + 999 }));
  assert.deepEqual(facts.source, barkRead(USDC.slot, "Solana devnet RPC", "confirmed"));
  assert.deepEqual(sent[0]?.params[1], { encoding: "base64", commitment: "confirmed" });
});

test("the package index exports the reader and its options", async () => {
  const viaIndex: marketIntel.MintFactsReadOptions = options(replay(result(NATIVE)).rpc);
  assert.equal(marketIntel.readMintFacts, readMintFacts);
  assert.deepEqual((await marketIntel.readMintFacts(NATIVE.address, viaIndex)).source, barkRead(NATIVE.slot));
});

/** Writes a mark into every object of `value`, nested ones included. */
function scribble(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  for (const inner of Object.values(value)) scribble(inner);
  Object.assign(value, { edited: true });
}

test("a caller editing returned facts never changes a later read", async () => {
  const sourceError = every({ status: "unavailable", reason: "source-error" });
  // Derived: recorded PYUSD without its delegate, fee and hook entries, plus an entry of unknown type 29.
  const unknownHex = pyusdWith((type) => ![1, 12, 14, 16].includes(type), [tlv(29, Uint8Array.of(1, 2, 3, 4))]);
  const cases: Array<[string, () => Promise<SourcedAuthorityFacts>, SourcedAuthorityFacts]> = [
    ["observed", () => readReplayed(NATIVE.address, result(NATIVE)), {
      mint: NATIVE.address,
      source: barkRead(NATIVE.slot),
      facts: {
        mintAuthority: revoked,
        freezeAuthority: revoked,
        metadataUpdateAuthority: notIntegrated,
        permanentDelegate: revoked,
        transferFee: seen({ extension: false }),
        transferHook: seen({ extension: false }),
      },
    }],
    ["mainnet read off", () => readMintFacts(NATIVE.address, options(replay(result(NATIVE), MAINNET).rpc)), {
      mint: NATIVE.address,
      source: barkRead(null, "Solana mainnet RPC"),
      facts: every({ status: "unavailable", reason: "mainnet-read-off" }),
    }],
    ["source error", () => readReplayed(NATIVE.address, result(NATIVE, { clock: null })), {
      mint: NATIVE.address, source: barkRead(null), facts: sourceError,
    }],
    ["loopback localnet, no account", () => readMintFacts(NATIVE.address, options(loopback(async () => LOCAL_GENESIS, result(NATIVE, { mint: null })).rpc)), {
      mint: NATIVE.address, source: barkRead(NATIVE.slot, "Solana localnet RPC"), facts: every(fieldMissing),
    }],
    ["loopback, unreadable genesis", () => readMintFacts(NATIVE.address, options(loopback(async () => "").rpc)), {
      mint: NATIVE.address, source: barkRead(null, "Solana RPC"), facts: sourceError,
    }],
    ["no account", () => readReplayed(NATIVE.address, result(NATIVE, { mint: null })), {
      mint: NATIVE.address, source: barkRead(NATIVE.slot), facts: every(fieldMissing),
    }],
    ["unknown extension", () => readReplayed(PYUSD.address, result(PYUSD, { mint: mintJson(PYUSD, { hex: unknownHex }) })), {
      mint: PYUSD.address,
      source: barkRead(PYUSD.slot),
      facts: { ...PYUSD_FACTS, permanentDelegate: fieldMissing, transferFee: fieldMissing, transferHook: fieldMissing },
    }],
  ];
  for (const [name, read, expected] of cases) {
    const first = await read();
    assert.deepEqual(first, expected, name);
    scribble(first);
    assert.notDeepEqual(first, expected, name);
    // Every result is built from fresh objects, so the edits reach no shared state.
    assert.deepEqual(await read(), expected, name);
  }
});
