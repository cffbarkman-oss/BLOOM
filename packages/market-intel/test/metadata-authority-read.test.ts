import assert from "node:assert/strict";
import { test } from "node:test";
import {
  encodeBase58,
  findMetadataAddress,
  findProgramAddress,
  PublicKey,
  RpcError,
  RpcTransportError,
  type RpcAccountInfo,
} from "@bark/solana";
import { assessAuthorityFlags, type AuthorityFlag } from "../src/authority-flags.js";
import {
  readMetadataAuthority,
  toSourcedAuthorityFacts,
  type BarkReadSource,
  type MetadataAuthorityReadOptions,
  type SourcedMetadataAuthority,
} from "../src/metadata-authority-read.js";
import { readMintFacts } from "../src/mint-facts-read.js";

/*
 * Offline. Every client below is a spy: it records each request and answers
 * from fixtures, so no test opens a socket and none reads mainnet.
 *
 * The USDC mint bytes and its Clock are recorded from the devnet node on
 * 17 Dec 2026 (the same reply `mint-facts-read.test.ts` replays). Metadata
 * accounts are synthetic: built here in the Token Metadata program's
 * `MetadataV1` layout. Fixtures marked "derived" edit those bytes and say how.
 */

const DEVNET_HOST = "api.devnet.solana.com";
const MAINNET_HOST = "api.mainnet-beta.solana.com";
const LOOPBACK_HOST = "127.0.0.1:8899";
const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR_OWNER = "Sysvar1111111111111111111111111111111111111";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const METADATA_PROGRAM = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const AT = 1_797_524_800; // 2026-12-17T16:26:40.000Z
const AT_TEXT = "2026-12-17T16:26:40.000Z";

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET_GENESIS = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
/** Synthetic: the genesis hash of a fresh local validator, which matches no public cluster. */
const LOCAL_GENESIS = encodeBase58(Uint8Array.from({ length: 32 }, (_, index) => index + 1));

/** Circle's devnet USDC mint (SPL Token), recorded with its Clock at this slot. */
const USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const SLOT = 534_121_356;
const USDC_HEX = [
  "01000000eb8544cf9118277a9632e9995066651bbfb1408b8573ebc02e53efab5abf0e0b8f4326111abdcbfd06010100",
  "0000a80633ff067d88dfa5d4357bf44e26cecccf0866688103c6ba609fa44c18d208",
].join("");
const CLOCK_HEX = "8c0bd61f000000009070236b00000000d404000000000000d504000000000000f00e246b00000000";
/** Synthetic update authority. */
const UPDATER = encodeBase58(new Uint8Array(32).fill(7));
const OTHER_MINT = encodeBase58(new Uint8Array(32).fill(9));
const METADATA_PDA = findMetadataAddress(USDC).address.toBase58();

// ---------------------------------------------------------------- fixtures

function bytesOf(hex: string): Uint8Array {
  return new Uint8Array(Buffer.from(hex, "hex"));
}

interface AccountShape {
  owner: string;
  bytes: Uint8Array;
  executable?: boolean;
  /** The size the node reports; defaults to the byte count, null leaves it out. */
  space?: number | null;
}

function account(shape: AccountShape): RpcAccountInfo {
  const info: RpcAccountInfo = {
    data: [Buffer.from(shape.bytes).toString("base64"), "base64"],
    executable: shape.executable === true,
    lamports: 5_616_720,
    owner: shape.owner,
    rentEpoch: Number.MAX_SAFE_INTEGER,
  };
  const space = shape.space === undefined ? shape.bytes.length : shape.space;
  if (space !== null) info.space = space;
  return info;
}

function padded(text: string, max: number): number[] {
  const raw = [...Buffer.from(text, "utf8")];
  const out = [...raw, ...new Array<number>(max - raw.length).fill(0)];
  return [max & 0xff, (max >> 8) & 0xff, 0, 0, ...out];
}

interface MetadataShape {
  isMutable?: boolean | number;
  updateAuthority?: string;
  mint?: string;
  key?: number;
}

/** Synthetic `MetadataV1` bytes: fixed prefix, then a zeroed optional tail as the program leaves it. */
function metadataBytes(shape: MetadataShape = {}): Uint8Array {
  const mutable = shape.isMutable ?? false;
  return Uint8Array.from([
    shape.key ?? 4,
    ...new PublicKey(shape.updateAuthority ?? UPDATER).toBytes(),
    ...new PublicKey(shape.mint ?? USDC).toBytes(),
    ...padded("USD Coin", 32),
    ...padded("USDC", 10),
    ...padded("usdc.json", 200),
    0xf4, 0x01, // seller fee 500 bps
    0, // creators: None
    0, // primary sale not happened
    typeof mutable === "number" ? mutable : mutable ? 1 : 0,
    ...new Array<number>(40).fill(0),
  ]);
}

function metadataAccount(shape: MetadataShape = {}, edit: Partial<AccountShape> = {}): RpcAccountInfo {
  return account({ owner: METADATA_PROGRAM, bytes: metadataBytes(shape), ...edit });
}

function mintAccount(edit: Partial<AccountShape> = {}): RpcAccountInfo {
  return account({ owner: TOKEN_PROGRAM, bytes: bytesOf(USDC_HEX), ...edit });
}

function clockAccount(edit: Partial<AccountShape> = {}): RpcAccountInfo {
  return account({ owner: SYSVAR_OWNER, bytes: bytesOf(CLOCK_HEX), ...edit });
}

interface Reply {
  slot?: number;
  value?: Array<RpcAccountInfo | null>;
}

/** The [metadata, mint, Clock] reply at the recorded slot; any slot or entry may be replaced. */
function reply(edit: { metadata?: RpcAccountInfo | null; mint?: RpcAccountInfo | null; clock?: RpcAccountInfo | null } = {}): Reply {
  return {
    slot: SLOT,
    value: [
      edit.metadata === undefined ? metadataAccount() : edit.metadata,
      edit.mint === undefined ? mintAccount() : edit.mint,
      edit.clock === undefined ? clockAccount() : edit.clock,
    ],
  };
}

interface Sent {
  method: string;
  params: unknown[];
}

type Rpc = MetadataAuthorityReadOptions["rpc"];

/**
 * A spy client for `host`. Each account read records its request, then
 * answers `answer` or throws what `answer` throws. `genesis` adds the
 * genesis read a loopback endpoint needs.
 */
function spy(
  answer: Reply | (() => Promise<Reply>),
  host: string | null = DEVNET_HOST,
  genesis?: () => Promise<unknown>,
): { rpc: Rpc; sent: Sent[] } {
  const sent: Sent[] = [];
  const rpc: Rpc = {
    host,
    getMultipleAccountsAt: async (addresses, commitment) => {
      sent.push({ method: "getMultipleAccounts", params: [[...addresses], commitment] });
      const out = typeof answer === "function" ? await answer() : answer;
      return { slot: out.slot ?? SLOT, value: out.value ?? [] };
    },
  };
  if (genesis !== undefined) {
    rpc.getGenesisHash = async (): Promise<string> => {
      sent.push({ method: "getGenesisHash", params: [] });
      return (await genesis()) as string;
    };
  }
  return { rpc, sent };
}

function options(rpc: Rpc, extra: Partial<MetadataAuthorityReadOptions> = {}): MetadataAuthorityReadOptions {
  return { rpc, commitment: "finalized", env: {}, now: () => AT * 1000, ...extra };
}

async function readWith(answer: Reply, extra: Partial<MetadataAuthorityReadOptions> = {}): Promise<SourcedMetadataAuthority> {
  return readMetadataAuthority(USDC, options(spy(answer).rpc, extra));
}

function barkRead(slot: number | null, source = "Solana devnet RPC", commitment: "confirmed" | "finalized" = "finalized"): BarkReadSource {
  return { kind: "bark-read", source, observedAt: AT, slot, commitment };
}

const ACCOUNTS_READ: Sent = { method: "getMultipleAccounts", params: [[METADATA_PDA, USDC, CLOCK_SYSVAR], "finalized"] };
const GENESIS_READ: Sent = { method: "getGenesisHash", params: [] };
const fieldMissing = { status: "unknown", reason: "field-missing" } as const;
const SOURCE_ERROR = { status: "unavailable", reason: "source-error" } as const;
const MAINNET_OFF = { status: "unavailable", reason: "mainnet-read-off" } as const;
const immutable = { status: "observed", value: { present: false } } as const;
const mutableBy = (address: string) => ({ status: "observed", value: { present: true, address } }) as const;

function expected(
  fact: SourcedMetadataAuthority["metadataUpdateAuthority"],
  slot: number | null,
  source = "Solana devnet RPC",
): SourcedMetadataAuthority {
  return { mint: USDC, metadataAddress: METADATA_PDA, source: barkRead(slot, source), metadataUpdateAuthority: fact };
}

// ---------------------------------------------------------------- observed

test("an immutable metadata account is observed revoked at the read's slot", async () => {
  const { rpc, sent } = spy(reply({ metadata: metadataAccount({ isMutable: false }) }));
  const read = await readMetadataAuthority(USDC, options(rpc));
  assert.deepEqual(read, expected(immutable, SLOT));
  // One request only: the metadata PDA, the mint and the Clock, at the caller's commitment.
  assert.deepEqual(sent, [ACCOUNTS_READ]);
});

test("a mutable metadata account is present with its update authority", async () => {
  const read = await readWith(reply({ metadata: metadataAccount({ isMutable: true }) }));
  assert.deepEqual(read, expected(mutableBy(UPDATER), SLOT));
});

test("the commitment the caller asks for is sent and recorded", async () => {
  const { rpc, sent } = spy(reply({ metadata: metadataAccount({ isMutable: true }) }));
  const read = await readMetadataAuthority(USDC, options(rpc, { commitment: "confirmed" }));
  assert.deepEqual(sent[0]?.params[1], "confirmed");
  assert.deepEqual(read.source, barkRead(SLOT, "Solana devnet RPC", "confirmed"));
});

test("the metadata address is the Token Metadata PDA of the mint", async () => {
  const read = await readWith(reply());
  const program = new PublicKey(METADATA_PROGRAM);
  const derived = findProgramAddress(["metadata", program.toBytes(), new PublicKey(USDC).toBytes()], program);
  assert.equal(read.metadataAddress, derived.address.toBase58());
  assert.notEqual(read.metadataAddress, USDC);
});

// ---------------------------------------------------------------- unknown

test("no metadata account at the slot is unknown, never revoked", async () => {
  assert.deepEqual(await readWith(reply({ metadata: null })), expected(fieldMissing, SLOT));
});

test("no mint account at the slot is unknown", async () => {
  assert.deepEqual(await readWith(reply({ mint: null })), expected(fieldMissing, SLOT));
});

test("Token-2022 metadata stays unknown, immutable or mutable", async () => {
  // Derived: the recorded 82-byte base mint, owned by Token-2022 (a valid mint with no extensions).
  const mint = mintAccount({ owner: TOKEN_2022 });
  for (const isMutable of [false, true]) {
    const read = await readWith(reply({ mint, metadata: metadataAccount({ isMutable }) }));
    assert.deepEqual(read, expected(fieldMissing, SLOT), "isMutable " + String(isMutable));
  }
});

test("a mint the classic token program does not hold is unknown", async () => {
  const cases: Array<[string, RpcAccountInfo]> = [
    ["system-owned", mintAccount({ owner: SYSTEM_PROGRAM })],
    ["executable", mintAccount({ executable: true })],
    // Derived: a 165-byte token account in place of the mint.
    ["token account", mintAccount({ bytes: new Uint8Array(165) })],
    // Derived: the recorded mint with its initialized byte (offset 45) cleared.
    ["uninitialized", mintAccount({ bytes: Uint8Array.from(bytesOf(USDC_HEX), (byte, index) => (index === 45 ? 0 : byte)) })],
  ];
  for (const [name, mint] of cases) {
    assert.deepEqual(await readWith(reply({ mint, metadata: metadataAccount({ isMutable: false }) })), expected(fieldMissing, SLOT), name);
  }
});

test("metadata bytes the program could not have written are unknown", async () => {
  const full = metadataBytes({ isMutable: false });
  const cases: Array<[string, RpcAccountInfo]> = [
    ["system-owned lamports only", account({ owner: SYSTEM_PROGRAM, bytes: new Uint8Array(0) })],
    ["another program", metadataAccount({}, { owner: TOKEN_PROGRAM })],
    ["executable", metadataAccount({}, { executable: true })],
    ["edition key", metadataAccount({ key: 6 })],
    ["uninitialized key", metadataAccount({ key: 0 })],
    ["truncated before is_mutable", metadataAccount({}, { bytes: full.slice(0, 1 + 32 + 32 + 36 + 14 + 204 + 2 + 1 + 1) })],
    ["invalid is_mutable byte", metadataAccount({ isMutable: 2 })],
    ["names another mint", metadataAccount({ mint: OTHER_MINT })],
  ];
  for (const [name, metadata] of cases) {
    assert.deepEqual(await readWith(reply({ metadata })), expected(fieldMissing, SLOT), name);
  }
});

test("a mutable account naming another mint never reports its authority", async () => {
  const read = await readWith(reply({ metadata: metadataAccount({ isMutable: true, mint: OTHER_MINT }) }));
  assert.deepEqual(read.metadataUpdateAuthority, fieldMissing);
});

// ---------------------------------------------------------------- unavailable

test("a transport failure is unavailable with no slot", async () => {
  const failures: Array<() => Promise<Reply>> = [
    async () => Promise.reject(new RpcTransportError("transport failure", DEVNET_HOST)),
    async () => Promise.reject(new RpcError("RPC error", DEVNET_HOST, { code: -32_005 })),
  ];
  for (const failure of failures) {
    const { rpc, sent } = spy(failure);
    assert.deepEqual(await readMetadataAuthority(USDC, options(rpc)), expected(SOURCE_ERROR, null));
    assert.equal(sent.length, 1);
  }
});

test("an error that is not a read failure is rethrown", async () => {
  const { rpc } = spy(async () => Promise.reject(new TypeError("bug")));
  await assert.rejects(readMetadataAuthority(USDC, options(rpc)), TypeError);
});

test("a reply that contradicts itself is a source error", async () => {
  const cases: Array<[string, Reply]> = [
    ["clock missing", reply({ clock: null })],
    ["clock of another slot", { ...reply(), slot: SLOT + 1 }],
    ["clock with a foreign owner", reply({ clock: clockAccount({ owner: SYSTEM_PROGRAM }) })],
    ["clock executable", reply({ clock: clockAccount({ executable: true }) })],
    ["clock too short", reply({ clock: clockAccount({ bytes: bytesOf(CLOCK_HEX).slice(0, 39) }) })],
    ["metadata size contradicts payload", reply({ metadata: metadataAccount({ isMutable: true }, { space: 10 }) })],
    ["mint size contradicts payload", reply({ mint: mintAccount({ space: 165 }) })],
    ["two accounts instead of three", { slot: SLOT, value: [metadataAccount(), mintAccount()] }],
  ];
  for (const [name, answer] of cases) {
    assert.deepEqual(await readWith(answer), expected(SOURCE_ERROR, null), name);
  }
});

test("a reply without the size field is still read", async () => {
  const read = await readWith(reply({
    metadata: metadataAccount({ isMutable: true }, { space: null }),
    mint: mintAccount({ space: null }),
    clock: clockAccount({ space: null }),
  }));
  assert.deepEqual(read, expected(mutableBy(UPDATER), SLOT));
});

// ---------------------------------------------------------------- mainnet gate

test("with the mainnet gate off nothing is sent", async () => {
  for (const env of [{}, { BARK_MAINNET_READ: "0" }, { BARK_MAINNET_READ: "true" }, { BARK_MAINNET_READ: " 1" }]) {
    const { rpc, sent } = spy(reply({ metadata: metadataAccount({ isMutable: true }) }), MAINNET_HOST);
    const read = await readMetadataAuthority(USDC, options(rpc, { env }));
    assert.deepEqual(read, expected(MAINNET_OFF, null, "Solana mainnet RPC"), JSON.stringify(env));
    assert.deepEqual(sent, [], JSON.stringify(env));
  }
});

test("an unknown or unparsable host is gated like mainnet", async () => {
  for (const host of ["rpc.example.invalid", null]) {
    const { rpc, sent } = spy(reply(), host);
    assert.deepEqual(await readMetadataAuthority(USDC, options(rpc)), expected(MAINNET_OFF, null, "Solana RPC"));
    assert.deepEqual(sent, []);
  }
});

test("the exact opt-in reads mainnet through the injected client", async () => {
  // The spy answers from fixtures: nothing leaves the process.
  const { rpc, sent } = spy(reply({ metadata: metadataAccount({ isMutable: true }) }), MAINNET_HOST);
  const read = await readMetadataAuthority(USDC, options(rpc, { env: { BARK_MAINNET_READ: "1" } }));
  assert.deepEqual(read, expected(mutableBy(UPDATER), SLOT, "Solana mainnet RPC"));
  assert.deepEqual(sent, [ACCOUNTS_READ]);
});

test("a loopback endpoint is localnet only after its genesis check", async () => {
  const local = spy(reply({ metadata: metadataAccount({ isMutable: false }) }), LOOPBACK_HOST, async () => LOCAL_GENESIS);
  assert.deepEqual(await readMetadataAuthority(USDC, options(local.rpc)), expected(immutable, SLOT, "Solana localnet RPC"));
  assert.deepEqual(local.sent, [GENESIS_READ, ACCOUNTS_READ]);

  const devnet = spy(reply(), "localhost:8899", async () => DEVNET_GENESIS);
  assert.equal((await readMetadataAuthority(USDC, options(devnet.rpc))).source.source, "Solana devnet RPC");

  for (const [genesis, label] of [[MAINNET_GENESIS, "Solana mainnet RPC"], [TESTNET_GENESIS, "Solana RPC"]] as const) {
    const gated = spy(reply(), LOOPBACK_HOST, async () => genesis);
    assert.deepEqual(await readMetadataAuthority(USDC, options(gated.rpc)), expected(MAINNET_OFF, null, label), label);
    assert.deepEqual(gated.sent, [GENESIS_READ], label);
  }
});

test("a loopback genesis that cannot be trusted refuses the read", async () => {
  const answers: Array<() => Promise<unknown>> = [
    async () => Promise.reject(new RpcTransportError("transport failure", LOOPBACK_HOST)),
    async () => "not-a-hash",
    async () => 42,
  ];
  for (const genesis of answers) {
    const { rpc, sent } = spy(reply(), LOOPBACK_HOST, genesis);
    const read = await readMetadataAuthority(USDC, options(rpc, { env: { BARK_MAINNET_READ: "1" } }));
    assert.deepEqual(read, expected(SOURCE_ERROR, null, "Solana RPC"));
    assert.deepEqual(sent, [GENESIS_READ]);
  }
});

test("a loopback client without a genesis read is a caller error", async () => {
  const { rpc, sent } = spy(reply(), "[::1]:8899");
  await assert.rejects(readMetadataAuthority(USDC, options(rpc)), /getGenesisHash/);
  assert.deepEqual(sent, []);
});

test("the gate answers exactly as readMintFacts does on every endpoint", async () => {
  const endpoints: Array<[string | null, (() => Promise<unknown>) | undefined]> = [
    [DEVNET_HOST, undefined],
    ["devnet.helius-rpc.com", undefined],
    [MAINNET_HOST, undefined],
    ["mainnet.helius-rpc.com", undefined],
    ["rpc.example.invalid", undefined],
    [null, undefined],
    [LOOPBACK_HOST, async () => LOCAL_GENESIS],
    [LOOPBACK_HOST, async () => DEVNET_GENESIS],
    [LOOPBACK_HOST, async () => MAINNET_GENESIS],
    [LOOPBACK_HOST, async () => TESTNET_GENESIS],
    [LOOPBACK_HOST, async () => "bad"],
  ];
  for (const env of [{}, { BARK_MAINNET_READ: "1" }]) {
    for (const [host, genesis] of endpoints) {
      const ours = spy(reply(), host, genesis);
      const theirs = spy({ slot: SLOT, value: [mintAccount(), clockAccount()] }, host, genesis);
      const a = await readMetadataAuthority(USDC, options(ours.rpc, { env }));
      const b = await readMintFacts(USDC, options(theirs.rpc, { env }));
      const label = String(host) + " " + JSON.stringify(env);
      assert.equal(a.source.source, b.source.source, label);
      assert.deepEqual(ours.sent.map((entry) => entry.method), theirs.sent.map((entry) => entry.method), label);
    }
  }
});

// ---------------------------------------------------------------- caller errors

test("caller errors throw before anything is sent", async () => {
  const { rpc, sent } = spy(reply());
  await assert.rejects(readMetadataAuthority("not-a-mint", options(rpc)), TypeError);
  await assert.rejects(
    readMetadataAuthority(USDC, options(rpc, { commitment: "processed" as unknown as "finalized" })),
    RangeError,
  );
  await assert.rejects(
    readMetadataAuthority(USDC, options(rpc, { env: null as unknown as Record<string, string> })),
    TypeError,
  );
  assert.deepEqual(sent, []);
  await assert.rejects(readMetadataAuthority(USDC, options(rpc, { now: () => Number.NaN })), RangeError);
});

// ---------------------------------------------------------------- flags

function metadataFlag(reads: Parameters<typeof assessAuthorityFlags>[1]): AuthorityFlag {
  const found = assessAuthorityFlags(USDC, reads).flags.find((entry) => entry.id === "metadata-authority");
  assert.ok(found);
  return found;
}

test("as authority facts, the metadata flag is observed with its scope", async () => {
  const mutable = toSourcedAuthorityFacts(await readWith(reply({ metadata: metadataAccount({ isMutable: true }) })));
  const report = assessAuthorityFlags(USDC, [mutable]);
  const flag = report.flags.find((entry) => entry.id === "metadata-authority");
  assert.equal(flag?.status, "observed-true");
  assert.deepEqual(flag?.addresses, [UPDATER]);
  assert.ok(flag?.text.includes("Bark read via Solana devnet RPC at slot " + SLOT + " (finalized, " + AT_TEXT + ")"), flag?.text);
  // The metadata read covers nothing else: every other flag stays not integrated.
  for (const other of report.flags.filter((entry) => entry.id !== "metadata-authority")) {
    assert.equal(other.status, "unavailable", other.id);
    assert.equal(other.reason, "not-integrated", other.id);
  }
  const revoked = toSourcedAuthorityFacts(await readWith(reply({ metadata: metadataAccount({ isMutable: false }) })));
  assert.equal(metadataFlag([revoked]).status, "observed-false");
  // Before this read, the mint read alone left the flag unavailable.
  const mintFacts = await readMintFacts(USDC, options(spy({ slot: SLOT, value: [mintAccount(), clockAccount()] }).rpc));
  assert.equal(metadataFlag([mintFacts]).reason, "not-integrated");
});

test("an unread metadata account never turns into a safe flag", async () => {
  for (const answer of [reply({ metadata: null }), reply({ clock: null })]) {
    const flag = metadataFlag([toSourcedAuthorityFacts(await readWith(answer))]);
    assert.notEqual(flag.status, "observed-false");
    assert.ok(flag.status === "unknown" || flag.status === "unavailable");
  }
  const off = toSourcedAuthorityFacts(await readMetadataAuthority(USDC, options(spy(reply(), MAINNET_HOST).rpc)));
  assert.equal(metadataFlag([off]).reason, "mainnet-read-off");
});
