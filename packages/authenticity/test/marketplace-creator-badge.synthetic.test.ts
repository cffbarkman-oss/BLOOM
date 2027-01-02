/**
 * The creator badge of a marketplace row. Synthetic: fixed test seeds, no real wallet, mint or RPC.
 * The public genesis hashes are constants. Nothing here connects to a cluster.
 *
 * Every refusal is pinned to its exact state and reason, next to a control that is verified.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { keypairFromSeed } from "@bark/txbuilder";
import {
  matchCreatorProof, networkClaimMessage, signClaim,
  type CreatorClaim, type NetworkClaim, type RecordedLaunch,
} from "../src/index.js";
import {
  marketplaceCreatorBadge, type MarketplaceCreatorBadge, type MarketplaceCreatorReason,
} from "../src/marketplace-creator-badge.js";

type Signer = ReturnType<typeof keypairFromSeed>;
type State = MarketplaceCreatorBadge["state"];

const NOW = 1_700_000_000;
const DAY = 86_400;
const SIGNED_AT = NOW - 100;
const EXPIRES_AT = NOW + 30 * DAY;

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

function base58(bytes: Uint8Array): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let out = "";
  for (let num = BigInt("0x" + Buffer.from(bytes).toString("hex")); num > 0n; num /= 58n) {
    out = ALPHABET[Number(num % 58n)] + out;
  }
  return out;
}

const CREATOR_BYTES = new Uint8Array(32).fill(81);
const SIGNER = keypairFromSeed(CREATOR_BYTES);
const STRANGER = keypairFromSeed(new Uint8Array(32).fill(82));
const CREATOR = base58(SIGNER.publicKey);
const OTHER_CREATOR = base58(STRANGER.publicKey);
const MINT = base58(new Uint8Array(32).fill(83));
const OTHER_MINT = base58(new Uint8Array(32).fill(84));
const LOCAL = base58(new Uint8Array(32).fill(85));
const OTHER_LOCAL = base58(new Uint8Array(32).fill(86));

const TOKEN = Object.freeze({ network: "solana-devnet", genesisHash: DEVNET, mint: MINT });
const LAUNCH: Readonly<RecordedLaunch> = Object.freeze({ ...TOKEN, network: "solana-devnet", creator: CREATOR });
const NETWORKS = [
  { network: "solana-devnet", genesisHash: DEVNET },
  { network: "solana-localnet", genesisHash: LOCAL },
  { network: "solana-localnet", genesisHash: OTHER_LOCAL },
] as const;
const GAPS = ["partial", "stale", "unknown", "unavailable"] as const;

/** Signs any fields with any key, as a creator's wallet or a forger can. */
function sign(change: Record<string, unknown> = {}, signer: Signer = SIGNER): NetworkClaim {
  const unsigned = {
    version: 2, ...LAUNCH, name: "Synthetic Hound", symbol: "HOUND", website: "https://example.invalid/hound",
    signedAt: SIGNED_AT, expiresAt: EXPIRES_AT, ...change,
  } as Omit<NetworkClaim, "signature">;
  return { ...unsigned, signature: Buffer.from(signer.sign(networkClaimMessage(unsigned))).toString("base64") };
}
const PROOF = sign();

/** A genuine version 1 claim, made with the package's own signer. */
function signOld(change: Partial<CreatorClaim> = {}): CreatorClaim {
  return signClaim({
    version: 1, mint: MINT, creator: CREATOR, name: "Synthetic Hound", symbol: "HOUND", signedAt: SIGNED_AT, ...change,
  }, CREATOR_BYTES);
}

const observed = (value: unknown): unknown => ({ state: "observed", value });

interface Inputs { token?: unknown; proof?: unknown; launch?: unknown; now?: unknown }

/** Typed for honest callers, so the casts let a test pass what a hostile one could. */
function badge(change: Inputs = {}): MarketplaceCreatorBadge {
  const { token, proof, launch, now } = {
    token: TOKEN, proof: observed(PROOF), launch: observed(LAUNCH), now: NOW, ...change,
  } as Required<Inputs>;
  return marketplaceCreatorBadge(token as never, proof as never, launch as never, now as number);
}
/** The badge of the standard row with another proof on record. */
const withProof = (proof: unknown, change: Inputs = {}): MarketplaceCreatorBadge => badge({ proof: observed(proof), ...change });

function shows(actual: MarketplaceCreatorBadge, creator: string, label?: string, validUntil = EXPIRES_AT): void {
  assert.deepEqual(actual, { state: "verified", creator, validUntil, reason: null }, label);
}
/** The exact shape also shows that no creator and no end date leak out of a refusal. */
function hides(actual: MarketplaceCreatorBadge, state: State, reason: MarketplaceCreatorReason, label?: string): void {
  assert.deepEqual(actual, { state, creator: null, validUntil: null, reason }, label);
}

test("a verified proof for the mint shows a verified creator", () => {
  for (const at of NETWORKS) {
    const own = { token: { ...TOKEN, ...at }, launch: observed({ ...LAUNCH, ...at }) };
    const proof = sign(at);
    shows(withProof(proof, own), CREATOR, at.genesisHash);
    // Proofs and launch records are kept as JSON.
    shows(withProof(JSON.parse(JSON.stringify(proof)), own), CREATOR, "published, " + at.genesisHash);
  }
  // The badge names the wallet on record, whichever one it is, and the end date of its own proof.
  shows(withProof(sign({ creator: OTHER_CREATOR, expiresAt: NOW + DAY }, STRANGER), {
    launch: observed({ ...LAUNCH, creator: OTHER_CREATOR }),
  }), OTHER_CREATOR, "another launch wallet", NOW + DAY);
  // Extra fields of a row or a proof change nothing.
  shows(withProof({ ...PROOF, verified: false }, { token: { ...TOKEN, creator: OTHER_CREATOR } }), CREATOR, "extras");
  assert.ok(Object.isFrozen(badge()) && Object.isFrozen(withProof(null)));
});

test("a proof for another mint is not used, so the badge is unknown", async (t) => {
  await t.test("the creator's own good proof for another token", () => {
    const other = sign({ mint: OTHER_MINT });
    // It is good in its own row. Here the matcher calls it a replay, which is no fact about this token.
    shows(withProof(other, { token: { ...TOKEN, mint: OTHER_MINT }, launch: observed({ ...LAUNCH, mint: OTHER_MINT }) }), CREATOR);
    const matched = matchCreatorProof(
      { state: "observed", value: other }, { state: "observed", value: LAUNCH }, NOW,
    );
    assert.equal(matched.status, "rejected");
    hides(withProof(other), "unknown", "proof-not-for-this-mint");
    hides(withProof(signOld({ mint: OTHER_MINT })), "unknown", "proof-not-for-this-mint", "version 1");
  });

  await t.test("whatever else is wrong with it", () => {
    const OTHERS: Array<[label: string, proof: unknown]> = [
      ["another network", sign({ mint: OTHER_MINT, ...NETWORKS[1] })],
      ["a network that is not enabled", sign({ mint: OTHER_MINT, network: "solana-mainnet", genesisHash: MAINNET })],
      ["another creator", sign({ mint: OTHER_MINT, creator: OTHER_CREATOR }, STRANGER)],
      ["a forgery", sign({ mint: OTHER_MINT }, STRANGER)],
      ["a short signature", { ...sign({ mint: OTHER_MINT }), signature: "AAAA" }],
      ["an empty name", sign({ mint: OTHER_MINT, name: "" })],
      ["expired", sign({ mint: OTHER_MINT, expiresAt: NOW })],
      ["an unknown version", sign({ mint: OTHER_MINT, version: 3 })],
      ["this mint in other letters", { ...PROOF, mint: MINT.toLowerCase() }],
      ["this mint with a space", { ...PROOF, mint: MINT + " " }],
      ["this mint in a list", { ...PROOF, mint: [MINT] }],
      ["this mint as an object", { ...PROOF, mint: Object(MINT) }],
      ["no mint", { ...PROOF, mint: undefined }],
      ["no claim at all", 7],
    ];
    for (const [label, proof] of OTHERS) {
      hides(withProof(proof), "unknown", "proof-not-for-this-mint", label);
      // Without a launch on record, it still is no proof for this row.
      hides(withProof(proof, { launch: { state: "unavailable" } }), "unknown", "proof-not-for-this-mint", label + ", no launch");
    }
  });

  await t.test("a launch and proof that agree on another token", () => {
    const elsewhere = { launch: observed({ ...LAUNCH, mint: OTHER_MINT }) };
    hides(withProof(sign({ mint: OTHER_MINT }), elsewhere), "unknown", "launch-not-for-this-token");
    hides(withProof(PROOF, elsewhere), "unknown", "launch-not-for-this-token");
  });
});

test("the same mint on another network is another token", () => {
  for (const from of NETWORKS) {
    for (const to of NETWORKS) {
      if (from === to) continue;
      const label = from.genesisHash + " to " + to.genesisHash;
      const token = { ...TOKEN, ...to };
      // The proof and the launch agree with each other, but the row is on another network.
      hides(withProof(sign(from), { token, launch: observed({ ...LAUNCH, ...from }) }), "unknown", "launch-not-for-this-token", label);
      // With the right launch, the proof names this mint and was copied from elsewhere.
      hides(withProof(sign(from), { token, launch: observed({ ...LAUNCH, ...to }) }), "rejected", "wrong-network", label);
    }
  }
});

test("a missing proof is unknown", async (t) => {
  await t.test("none was published", () => hides(withProof(null), "unknown", "no-proof"));

  await t.test("it was not read in full, or not lately", () => {
    for (const state of GAPS) {
      hides(badge({ proof: { state } }), "unknown", `proof-${state}`);
      // A leftover value next to a gap is not used, and its mint is not either.
      for (const value of [PROOF, sign({ mint: OTHER_MINT })]) hides(badge({ proof: { state, value } }), "unknown", `proof-${state}`, "kept");
    }
  });

  await t.test("evidence without a meaning", () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const STRANGE = [
      undefined, null, 7, "observed", [], {}, PROOF, revoked.proxy, { state: "observed" }, { state: "Observed", value: PROOF },
      { state: true, value: PROOF }, { state: ["observed"], value: PROOF }, { state: "verified", value: PROOF },
      observed(revoked.proxy), observed({ ...PROOF, get signature(): string { throw new Error("unreadable"); } }),
    ];
    STRANGE.forEach((proof, at) => hides(badge({ proof }), "unknown", "proof-unknown", "proof " + at));
  });
});

test("an unverified or replayed proof never shows as verified", async (t) => {
  const PROOFS: Array<[label: string, proof: unknown, state: State, reason: MarketplaceCreatorReason]> = [
    ["another wallet's genuine proof for this mint", sign({ creator: OTHER_CREATOR }, STRANGER), "rejected", "wrong-creator"],
    ["a proof copied from another network", sign(NETWORKS[1]), "rejected", "wrong-network"],
    ["a mainnet proof", sign({ network: "solana-mainnet", genesisHash: MAINNET }), "rejected", "unsupported-network"],
    ["another token's proof, rewritten for this mint", { ...sign({ mint: OTHER_MINT }), mint: MINT }, "rejected", "bad-signature"],
    ["another network's proof, rewritten for this one", { ...sign(NETWORKS[1]), ...NETWORKS[0] }, "rejected", "bad-signature"],
    ["another token's signature", { ...PROOF, signature: sign({ mint: OTHER_MINT }).signature }, "rejected", "bad-signature"],
    ["signed by a stranger", sign({}, STRANGER), "rejected", "bad-signature"],
    ["a longer period than was signed", { ...PROOF, expiresAt: EXPIRES_AT + 1 }, "rejected", "bad-signature"],
    ["not signed", { ...PROOF, signature: undefined }, "rejected", "missing-field"],
    ["a claim that says it is verified", { ...PROOF, signature: "", valid: true, state: "verified" }, "rejected", "malformed-signature"],
    ["version 1, which names no network", signOld(), "unknown", "network-unbound"],
    ["version 1, relabelled", { ...signOld(), ...NETWORKS[0], version: 2, expiresAt: EXPIRES_AT }, "rejected", "bad-signature"],
    ["a version without a meaning", sign({ version: 3 }), "unknown", "unsupported-version"],
    ["past its end date", sign({ expiresAt: NOW }), "expired", "expired"],
    ["signed in the future", sign({ signedAt: NOW + 61 }), "unknown", "future-dated"],
  ];

  await t.test("each one has the state that the matcher gives it", () => {
    shows(withProof(PROOF), CREATOR, "control");
    for (const [label, proof, state, reason] of PROOFS) {
      hides(withProof(proof), state, reason, label);
      const matched = matchCreatorProof(
        { state: "observed", value: proof as NetworkClaim }, { state: "observed", value: LAUNCH }, NOW,
      );
      assert.equal(matched.status, state, label + ", matcher");
    }
  });

  await t.test("none of them passes at any time or without its launch", () => {
    for (const [label, proof] of PROOFS) {
      for (const state of GAPS) hides(withProof(proof, { launch: { state } }), "unknown", `launch-${state}`, label);
    }
    // Two of them are good proofs for a period without `NOW`. At no other time is any of the rest good.
    const never = PROOFS.filter(([, , , reason]) => reason !== "expired" && reason !== "future-dated");
    assert.equal(never.length, PROOFS.length - 2);
    for (const [label, proof, state, reason] of never) {
      for (const now of [0, SIGNED_AT, EXPIRES_AT - 1, EXPIRES_AT, Number.MAX_SAFE_INTEGER]) {
        hides(withProof(proof, { now }), state, reason, label + " at " + now);
      }
    }
  });
});

test("the badge holds only while the proof and the launch do", async (t) => {
  await t.test("the edges of the signed period", () => {
    hides(badge({ now: SIGNED_AT - 61 }), "unknown", "future-dated");
    shows(badge({ now: SIGNED_AT - 60 }), CREATOR);
    const verified = badge({ now: EXPIRES_AT - 1 });
    shows(verified, CREATOR);
    // `validUntil` is exactly the second at which the badge stops.
    hides(badge({ now: verified.validUntil }), "expired", "expired");
  });

  await t.test("a clock that is not whole seconds", () => {
    for (const now of [undefined, null, NaN, Infinity, -1, NOW + 0.5, String(NOW), BigInt(NOW)]) {
      hides(badge({ now }), "unknown", "invalid-clock", String(now));
    }
  });

  await t.test("records that arrive late, get lost or are replaced", () => {
    // Each step is judged alone. A verified badge never outlives the launch it was based on.
    const rolledBack = observed({ ...LAUNCH, creator: OTHER_CREATOR });
    const STEPS: Array<[change: Inputs, state: State]> = [
      [{ launch: { state: "unknown" }, proof: { state: "unknown" } }, "unknown"],
      [{ launch: { state: "unknown" } }, "unknown"],
      [{ launch: { state: "partial", value: LAUNCH } }, "unknown"],
      [{}, "verified"],
      [{ launch: { state: "stale", value: LAUNCH } }, "unknown"],
      [{}, "verified"],
      [{ launch: rolledBack }, "rejected"],
      [{ proof: observed(null) }, "unknown"],
      [{ now: EXPIRES_AT }, "expired"],
      [{ proof: observed(sign({ signedAt: EXPIRES_AT, expiresAt: EXPIRES_AT + DAY })), now: EXPIRES_AT }, "verified"],
    ];
    assert.deepEqual(STEPS.map(([change]) => badge(change).state), STEPS.map(([, state]) => state));
  });
});

test("a row or launch that names no token is unknown", () => {
  const unreadable = { ...TOKEN, get mint(): string { throw new Error("unreadable"); } };
  const ROWS = [
    undefined, null, 7, MINT, {}, [], unreadable, { ...TOKEN, mint: undefined }, { ...TOKEN, mint: [MINT] },
    { ...TOKEN, mint: Object(MINT) }, { ...TOKEN, network: undefined }, { ...TOKEN, genesisHash: null },
  ];
  ROWS.forEach((token, at) => {
    hides(badge({ token }), "unknown", "token-unusable", "row " + at);
    // Two records that lack the same field never match.
    hides(badge({ token, launch: observed(token) }), "unknown", "token-unusable", "row and launch " + at);
  });

  for (const launch of [7, {}, { ...LAUNCH, mint: undefined }, { ...LAUNCH, mint: [MINT] }, { ...LAUNCH, network: undefined }]) {
    hides(badge({ launch: observed(launch) }), "unknown", "launch-not-for-this-token", JSON.stringify(launch));
  }
  hides(badge({ launch: observed(null) }), "unknown", "launch-unusable");
  hides(badge({ launch: observed({ ...LAUNCH, get creator(): string { throw new Error("unreadable"); } }) }), "unknown", "launch-unknown");

  // The row and its launch agree, but on something that is no token Bark can check.
  const mainnet = { network: "solana-mainnet", genesisHash: MAINNET };
  hides(withProof(sign(mainnet), { token: { ...TOKEN, ...mainnet }, launch: observed({ ...LAUNCH, ...mainnet }) }),
    "unknown", "launch-unsupported-network");
  for (const mint of ["", "not an address", MINT.slice(0, -2)]) {
    hides(withProof(sign({ mint }), { token: { ...TOKEN, mint }, launch: observed({ ...LAUNCH, mint }) }), "unknown", "launch-unusable", mint);
  }
});

test("every reason can occur and has its one state", () => {
  // A new reason compiles only once this table lists it.
  const CASES: Record<MarketplaceCreatorReason, [state: State, actual: MarketplaceCreatorBadge]> = {
    "token-unusable": ["unknown", badge({ token: null })],
    "launch-not-for-this-token": ["unknown", badge({ token: { ...TOKEN, mint: OTHER_MINT } })],
    "proof-not-for-this-mint": ["unknown", withProof(sign({ mint: OTHER_MINT }))],
    "launch-partial": ["unknown", badge({ launch: { state: "partial" } })],
    "launch-stale": ["unknown", badge({ launch: { state: "stale" } })],
    "launch-unknown": ["unknown", badge({ launch: { state: "unknown" } })],
    "launch-unavailable": ["unknown", badge({ launch: { state: "unavailable" } })],
    "launch-unsupported-network": ["unknown", badge({
      token: { ...TOKEN, genesisHash: LOCAL }, launch: observed({ ...LAUNCH, genesisHash: LOCAL }),
    })],
    "launch-unusable": ["unknown", badge({ launch: observed({ ...LAUNCH, creator: "" }) })],
    "proof-partial": ["unknown", badge({ proof: { state: "partial" } })],
    "proof-stale": ["unknown", badge({ proof: { state: "stale" } })],
    "proof-unknown": ["unknown", badge({ proof: { state: "unknown" } })],
    "proof-unavailable": ["unknown", badge({ proof: { state: "unavailable" } })],
    "no-proof": ["unknown", withProof(null)],
    "invalid-clock": ["unknown", badge({ now: NaN })],
    "unsupported-version": ["unknown", withProof(sign({ version: 3 }))],
    "network-unbound": ["unknown", withProof(signOld())],
    "future-dated": ["unknown", badge({ now: 0 })],
    expired: ["expired", badge({ now: EXPIRES_AT })],
    "wrong-network": ["rejected", withProof(sign(NETWORKS[1]))],
    "wrong-creator": ["rejected", withProof(sign({ creator: OTHER_CREATOR }, STRANGER))],
    "unsupported-network": ["rejected", withProof(sign({ network: "solana-mainnet", genesisHash: MAINNET }))],
    "bad-signature": ["rejected", withProof(sign({}, STRANGER))],
    "malformed-signature": ["rejected", withProof({ ...PROOF, signature: "AAAA" })],
    "missing-field": ["rejected", withProof(sign({ name: "" }))],
    "oversized-field": ["rejected", withProof(sign({ name: "x".repeat(129) }))],
    "invalid-window": ["rejected", withProof(sign({ expiresAt: SIGNED_AT }))],
  };
  for (const [reason, [state, actual]] of Object.entries(CASES)) hides(actual, state, reason as MarketplaceCreatorReason, reason);
});

test("each field is read once, so a value cannot change after its check", () => {
  /** Gives the honest value on the first read, then another one. */
  function shifting(honest: object, later: object, reads: string[]): object {
    const shift: object = {};
    for (const field of Object.keys(honest) as never[]) {
      let seen = 0;
      Object.defineProperty(shift, field, {
        enumerable: true,
        get: () => { reads.push(field); return (seen++ === 0 ? honest : later)[field]; },
      });
    }
    return shift;
  }
  const other = sign({ mint: OTHER_MINT, creator: OTHER_CREATOR, ...NETWORKS[1] }, STRANGER);
  const { mint, creator, network, genesisHash } = other;
  const reads: Record<"token" | "proof" | "launch" | "proofState" | "launchState", string[]> = {
    token: [], proof: [], launch: [], proofState: [], launchState: [],
  };
  shows(badge({
    token: shifting(TOKEN, { mint, network, genesisHash }, reads.token),
    proof: shifting({ state: "observed", value: shifting(PROOF, other, reads.proof) }, { state: "stale", value: other }, reads.proofState),
    launch: shifting(
      { state: "observed", value: shifting(LAUNCH, { mint, creator, network, genesisHash }, reads.launch) },
      { state: "stale", value: null }, reads.launchState,
    ),
  }), CREATOR);
  assert.deepEqual(reads.token.sort(), Object.keys(TOKEN).sort());
  assert.deepEqual(reads.proof.sort(), Object.keys(PROOF).sort());
  assert.deepEqual(reads.launch.sort(), Object.keys(LAUNCH).sort());
  assert.deepEqual([reads.proofState.sort(), reads.launchState.sort()], [["state", "value"], ["state", "value"]]);

  // The other way round, the first mint counts too. A later honest answer does not make it this token's.
  hides(withProof(shifting(sign({ mint: OTHER_MINT }), PROOF, [])), "unknown", "proof-not-for-this-mint");
});
