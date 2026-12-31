/**
 * Creator proofs against a recorded launch. Synthetic: fixed test seeds, no real wallet, mint or RPC.
 * The public genesis hashes are constants. Nothing here connects to a cluster.
 *
 * Every refusal is pinned to its exact status and reason, next to a control that passes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { keypairFromSeed } from "@bark/txbuilder";
import {
  matchCreatorProof, networkClaimMessage, signClaim, verifyClaim,
  type CreatorClaim, type CreatorProofReason, type CreatorProofVerdict, type NetworkClaim, type RecordedLaunch,
} from "../src/index.js";

type Signer = ReturnType<typeof keypairFromSeed>;
type Status = CreatorProofVerdict["status"];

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

const CREATOR_BYTES = new Uint8Array(32).fill(71);
const OTHER_BYTES = new Uint8Array(32).fill(72);
const SIGNER = keypairFromSeed(CREATOR_BYTES);
const STRANGER = keypairFromSeed(OTHER_BYTES);
const CREATOR = base58(SIGNER.publicKey);
const OTHER_CREATOR = base58(STRANGER.publicKey);
const MINT = base58(new Uint8Array(32).fill(73));
const OTHER_MINT = base58(new Uint8Array(32).fill(74));
const LOCAL = base58(new Uint8Array(32).fill(75));
const OTHER_LOCAL = base58(new Uint8Array(32).fill(76));

const LAUNCH: Readonly<RecordedLaunch> = Object.freeze({
  network: "solana-devnet", genesisHash: DEVNET, mint: MINT, creator: CREATOR,
});
const NETWORKS = [
  { network: "solana-devnet", genesisHash: DEVNET },
  { network: "solana-localnet", genesisHash: LOCAL },
  { network: "solana-localnet", genesisHash: OTHER_LOCAL },
] as const;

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
function signOld(change: Partial<CreatorClaim> = {}, bytes = CREATOR_BYTES): CreatorClaim {
  return signClaim({
    version: 1, mint: MINT, creator: CREATOR, name: "Synthetic Hound", symbol: "HOUND", signedAt: SIGNED_AT, ...change,
  }, bytes);
}

const observed = (value: unknown): unknown => ({ state: "observed", value });

/** The function is typed for honest callers. These tests also hand it what a hostile one could. */
function match(proof: unknown, launch: unknown = LAUNCH, now: unknown = NOW): CreatorProofVerdict {
  return matchEvidence(observed(proof), observed(launch), now);
}
function matchEvidence(proof: unknown, launch: unknown, now: unknown = NOW): CreatorProofVerdict {
  return matchCreatorProof(proof as never, launch as never, now as number);
}
function accepts(verdict: CreatorProofVerdict, claim: NetworkClaim, label?: string): void {
  assert.deepEqual(verdict, { valid: true, status: "authentic", claim }, label);
}
function refuses(verdict: CreatorProofVerdict, status: Status, reason: CreatorProofReason, label?: string): void {
  // The exact shape also shows that a refusal names no creator.
  assert.deepEqual(verdict, { valid: false, status, reason }, label);
}

test("a proof that matches the recorded launch is authentic", () => {
  for (const at of NETWORKS) {
    const proof = sign(at);
    accepts(match(proof, { ...LAUNCH, ...at }), proof, at.genesisHash);
    // A proof is published as JSON, and showing it twice for its own launch is no replay.
    accepts(match(JSON.parse(JSON.stringify(proof)), { ...LAUNCH, ...at }), proof, "published, " + at.genesisHash);
  }
  const { website: _website, ...siteless } = sign({ website: undefined });
  accepts(match(siteless), siteless, "no website");

  // Only signed values come back, and nobody can change them afterwards.
  const verdict = match({ ...PROOF, verified: true });
  accepts(verdict, PROOF, "an unsigned extra");
  assert.ok(verdict.valid && Object.isFrozen(verdict) && Object.isFrozen(verdict.claim));
  assert.ok(Object.isFrozen(match(null)));
});

test("a replayed proof for another mint, creator or network is rejected", async (t) => {
  await t.test("another mint of the same creator", () => {
    const other = sign({ mint: OTHER_MINT });
    accepts(match(other, { ...LAUNCH, mint: OTHER_MINT }), other);
    refuses(match(other), "rejected", "wrong-subject");
    refuses(match(PROOF, { ...LAUNCH, mint: OTHER_MINT }), "rejected", "wrong-subject");
  });

  await t.test("another creator's genuine proof about this mint", () => {
    const other = sign({ creator: OTHER_CREATOR }, STRANGER);
    accepts(match(other, { ...LAUNCH, creator: OTHER_CREATOR }), other);
    refuses(match(other), "rejected", "wrong-creator");
    refuses(match(PROOF, { ...LAUNCH, creator: OTHER_CREATOR }), "rejected", "wrong-creator");
  });

  await t.test("every other network, with the same mint and creator", () => {
    for (const from of NETWORKS) {
      for (const to of NETWORKS) {
        if (from === to) continue;
        refuses(match(sign(from), { ...LAUNCH, ...to }), "rejected", "wrong-network", from.genesisHash + " to " + to.genesisHash);
      }
    }
    const mainnet = sign({ network: "solana-mainnet", genesisHash: MAINNET });
    refuses(match(mainnet), "rejected", "unsupported-network");
  });

  await t.test("a replay rewritten to fit the launch", () => {
    // Each one now names the launch. Only the signature still tells.
    refuses(match({ ...sign({ mint: OTHER_MINT }), mint: MINT }), "rejected", "bad-signature");
    refuses(match({ ...sign({ creator: OTHER_CREATOR }, STRANGER), creator: CREATOR }), "rejected", "bad-signature");
    refuses(match({ ...sign(NETWORKS[1]), ...NETWORKS[0] }), "rejected", "bad-signature");
    refuses(match({ ...PROOF, signature: sign({ mint: OTHER_MINT }).signature }), "rejected", "bad-signature");
    refuses(match(sign({}, STRANGER)), "rejected", "bad-signature");
  });

  await t.test("an old replay is rejected, not merely expired", () => {
    refuses(match(sign({ mint: OTHER_MINT }), LAUNCH, EXPIRES_AT), "rejected", "wrong-subject");
    refuses(match(sign({}, STRANGER), LAUNCH, EXPIRES_AT), "rejected", "bad-signature");
    refuses(match(sign({}, STRANGER), LAUNCH, 0), "rejected", "bad-signature");
  });
});

test("a version 1 claim is never authentic", async (t) => {
  await t.test("a replay for another mint passes verifyClaim but is rejected here", () => {
    const other = signOld({ mint: OTHER_MINT });
    assert.deepEqual(verifyClaim(other, { expectedCreator: CREATOR, now: NOW }), { valid: true });
    for (const now of [0, NOW, SIGNED_AT + 366 * DAY]) refuses(match(other, LAUNCH, now), "rejected", "wrong-subject", "at " + now);
  });

  await t.test("a claim that fits stays unknown on every network", () => {
    const old = signOld();
    assert.deepEqual(verifyClaim(old, { expectedCreator: CREATOR, now: NOW }), { valid: true });
    for (const at of NETWORKS) {
      const launch = { ...LAUNCH, ...at };
      // The claim is from the future, then in date, then expired. None of that names a network.
      for (const now of [0, NOW, SIGNED_AT + 366 * DAY]) refuses(match(old, launch, now), "unknown", "network-unbound", "at " + now);
      refuses(match({ ...old, ...at }, launch), "unknown", "network-unbound", "a network added without a signature");
      refuses(match({ ...old, ...at, version: 2, expiresAt: EXPIRES_AT }, launch), "rejected", "bad-signature", "relabelled");
    }
  });

  await t.test("another creator's claim and a forged one are rejected", () => {
    refuses(match(signOld({ creator: OTHER_CREATOR }, OTHER_BYTES)), "rejected", "wrong-creator");
    refuses(match({ ...signOld({ creator: OTHER_CREATOR }, OTHER_BYTES), creator: CREATOR }), "rejected", "bad-signature");
    refuses(match({ ...signOld({ mint: OTHER_MINT }), mint: MINT }), "rejected", "bad-signature");
    refuses(match({ ...signOld(), signature: "AAAA" }), "rejected", "malformed-signature");
    refuses(match({ ...signOld(), name: "" }), "rejected", "missing-field");
  });
});

test("evidence that is not known stays unknown, whatever the rest says", async (t) => {
  const GAPS = ["partial", "stale", "unknown", "unavailable"] as const;
  const PROOFS: Array<[label: string, proof: unknown]> = [
    ["a matching proof", PROOF], ["a replay", sign({ mint: OTHER_MINT })], ["a forgery", sign({}, STRANGER)], ["no proof", null],
  ];

  await t.test("a launch that is not known", () => {
    for (const state of GAPS) {
      for (const [label, proof] of PROOFS) {
        refuses(matchEvidence(observed(proof), { state }), "unknown", `launch-${state}`, label);
        // A value next to a gap is a leftover and must not be used.
        refuses(matchEvidence(observed(proof), { state, value: LAUNCH }), "unknown", `launch-${state}`, label + ", kept launch");
      }
    }
  });

  await t.test("a proof that is not known", () => {
    for (const state of GAPS) {
      refuses(matchEvidence({ state }, observed(LAUNCH)), "unknown", `proof-${state}`);
      refuses(matchEvidence({ state, value: PROOF }, observed(LAUNCH)), "unknown", `proof-${state}`, "kept proof");
    }
    refuses(match(null), "unknown", "no-proof");
  });

  await t.test("a state that has no meaning, or observed without a value", () => {
    const throws = { get state(): string { throw new Error("unreadable"); } };
    const STRANGE = [
      undefined, null, 7, "observed", [], {}, throws, { state: "observed" }, { state: "live", value: PROOF },
      { state: "Observed", value: PROOF }, { state: true, value: PROOF }, { state: ["observed"], value: PROOF }, PROOF,
    ];
    STRANGE.forEach((evidence, at) => {
      refuses(matchEvidence(evidence, observed(LAUNCH)), "unknown", "proof-unknown", "proof " + at);
      refuses(matchEvidence(observed(PROOF), evidence), "unknown", "launch-unknown", "launch " + at);
    });
  });

  await t.test("a proof version without a meaning", () => {
    for (const version of [undefined, null, 0, 3, "1", "2", NaN]) {
      refuses(match(sign({ version })), "unknown", "unsupported-version", String(version));
    }
    for (const proof of [7, "proof", [], {}]) refuses(match(proof), "unknown", "unsupported-version", JSON.stringify(proof));
  });

  await t.test("the verdict follows the evidence and remembers nothing", () => {
    // The proof can arrive first, and a launch record can be lost again or be replaced.
    const steps: Array<[launch: unknown, status: Status]> = [
      [{ state: "unknown" }, "unknown"],
      [{ state: "partial" }, "unknown"],
      [observed(LAUNCH), "authentic"],
      [{ state: "stale" }, "unknown"],
      [observed({ ...LAUNCH, creator: OTHER_CREATOR }), "rejected"],
      [{ state: "unavailable" }, "unknown"],
      [observed(LAUNCH), "authentic"],
    ];
    assert.deepEqual(steps.map(([launch]) => matchEvidence(observed(PROOF), launch).status), steps.map(([, status]) => status));
  });
});

test("a launch that cannot be compared leaves the proof unknown", async (t) => {
  await t.test("a network that is not enabled, even when the proof names it too", () => {
    const UNSUPPORTED = [
      { network: "solana-mainnet", genesisHash: MAINNET },
      { network: "solana-devnet", genesisHash: MAINNET },
      { network: "solana-localnet", genesisHash: DEVNET },
      { network: "solana-devnet", genesisHash: LOCAL },
      { network: undefined, genesisHash: DEVNET },
      { network: "solana-localnet", genesisHash: undefined },
    ];
    for (const at of UNSUPPORTED) {
      const label = at.network + " " + at.genesisHash;
      refuses(match(sign(at), { ...LAUNCH, ...at }), "unknown", "launch-unsupported-network", label);
      refuses(match(PROOF, { ...LAUNCH, ...at }), "unknown", "launch-unsupported-network", label);
    }
  });

  await t.test("a mint or creator that is missing or is no address", () => {
    for (const field of ["mint", "creator"]) {
      for (const value of [undefined, null, "", "not an address", MINT.slice(0, -2), MINT + " ", 7, Object(LAUNCH.mint), [MINT]]) {
        const launch = { ...LAUNCH, [field]: value };
        refuses(match(sign({ [field]: value }), launch), "unknown", "launch-unusable", field + " " + JSON.stringify(value));
      }
    }
    refuses(match(PROOF, null), "unknown", "launch-unusable");

    // The launch is judged first. A bad record says nothing about the proof.
    const unusable = { ...LAUNCH, creator: "" };
    for (const proof of [signOld(), signOld({ mint: OTHER_MINT }), sign({}, STRANGER), null]) {
      refuses(match(proof, unusable), "unknown", "launch-unusable");
    }
    refuses(matchEvidence({ state: "stale" }, observed(unusable)), "unknown", "launch-unusable");
    refuses(match(PROOF, { ...LAUNCH, get creator(): string { throw new Error("unreadable"); } }), "unknown", "launch-unusable");
  });

  await t.test("a clock that is not whole seconds", () => {
    for (const now of [null, NaN, Infinity, -1, NOW + 0.5, String(NOW), BigInt(NOW)]) {
      refuses(match(PROOF, LAUNCH, now), "unknown", "invalid-clock", String(now));
      refuses(match(signOld(), LAUNCH, now), "unknown", "invalid-clock", "version 1, " + String(now));
    }
    // Called without the helper, whose default would fill in the time.
    const untimed = matchCreatorProof(
      { state: "observed", value: PROOF }, { state: "observed", value: LAUNCH }, undefined as never,
    );
    refuses(untimed, "unknown", "invalid-clock", "no time at all");
  });
});

test("the creator's own proof holds only for its period", () => {
  const EDGES: Array<[now: number, status: Status, reason?: CreatorProofReason]> = [
    [SIGNED_AT - 61, "unknown", "future-dated"],
    [SIGNED_AT - 60, "authentic"],
    [EXPIRES_AT - 1, "authentic"],
    [EXPIRES_AT, "expired", "expired"],
    [Number.MAX_SAFE_INTEGER, "expired", "expired"],
  ];
  for (const [now, status, reason] of EDGES) {
    const verdict = match(PROOF, LAUNCH, now);
    if (reason === undefined) accepts(verdict, PROOF, "at " + now);
    else refuses(verdict, status, reason, "at " + now);
  }
});

test("every reason can occur and gives its one status", () => {
  // A new reason compiles only once this table lists it.
  const CASES: Record<CreatorProofReason, [status: Status, verdict: CreatorProofVerdict]> = {
    "launch-partial": ["unknown", matchEvidence(observed(PROOF), { state: "partial" })],
    "launch-stale": ["unknown", matchEvidence(observed(PROOF), { state: "stale" })],
    "launch-unknown": ["unknown", matchEvidence(observed(PROOF), { state: "unknown" })],
    "launch-unavailable": ["unknown", matchEvidence(observed(PROOF), { state: "unavailable" })],
    "launch-unsupported-network": ["unknown", match(PROOF, { ...LAUNCH, network: "solana-mainnet" })],
    "launch-unusable": ["unknown", match(PROOF, { ...LAUNCH, creator: "" })],
    "proof-partial": ["unknown", matchEvidence({ state: "partial" }, observed(LAUNCH))],
    "proof-stale": ["unknown", matchEvidence({ state: "stale" }, observed(LAUNCH))],
    "proof-unknown": ["unknown", matchEvidence({ state: "unknown" }, observed(LAUNCH))],
    "proof-unavailable": ["unknown", matchEvidence({ state: "unavailable" }, observed(LAUNCH))],
    "no-proof": ["unknown", match(null)],
    "invalid-clock": ["unknown", match(PROOF, LAUNCH, NaN)],
    "unsupported-version": ["unknown", match(sign({ version: 3 }))],
    "network-unbound": ["unknown", match(signOld())],
    "future-dated": ["unknown", match(PROOF, LAUNCH, 0)],
    expired: ["expired", match(PROOF, LAUNCH, EXPIRES_AT)],
    "wrong-network": ["rejected", match(sign(NETWORKS[1]))],
    "wrong-subject": ["rejected", match(sign({ mint: OTHER_MINT }))],
    "wrong-creator": ["rejected", match(sign({ creator: OTHER_CREATOR }, STRANGER))],
    "unsupported-network": ["rejected", match(sign({ network: "solana-mainnet", genesisHash: MAINNET }))],
    "bad-signature": ["rejected", match(sign({}, STRANGER))],
    "malformed-signature": ["rejected", match({ ...PROOF, signature: "AAAA" })],
    "missing-field": ["rejected", match(sign({ name: "" }))],
    "oversized-field": ["rejected", match(sign({ name: "x".repeat(129) }))],
    "invalid-window": ["rejected", match(sign({ expiresAt: SIGNED_AT }))],
  };
  for (const [reason, [status, verdict]] of Object.entries(CASES)) refuses(verdict, status, reason as CreatorProofReason, reason);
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

  const proofReads: string[] = [];
  const launchReads: string[] = [];
  accepts(match(shifting(PROOF, other, proofReads), shifting(LAUNCH, { mint, creator, network, genesisHash }, launchReads)), PROOF);
  assert.deepEqual(proofReads.sort(), Object.keys(PROOF).sort());
  assert.deepEqual(launchReads.sort(), Object.keys(LAUNCH).sort());

  // Version 1 takes another path. There too, the first mint counts.
  const oldReads: string[] = [];
  const replay = signOld({ mint: OTHER_MINT, website: "" });
  refuses(match(shifting(replay, { ...replay, mint: MINT }, oldReads)), "rejected", "wrong-subject");
  assert.deepEqual(oldReads.sort(), Object.keys(replay).sort());

  const evidenceReads: string[] = [];
  const shiftingEvidence = shifting({ state: "observed", value: PROOF }, { state: "observed", value: other }, evidenceReads);
  accepts(matchEvidence(shiftingEvidence, observed(LAUNCH)), PROOF);
  assert.deepEqual(evidenceReads.sort(), ["state", "value"]);
});

test("a proof that throws when read is rejected and never passes", () => {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  refuses(match(revoked.proxy), "rejected", "missing-field");
  refuses(match({ ...PROOF, get signature(): string { throw new Error("unreadable"); } }), "rejected", "missing-field");
  refuses(match(PROOF, revoked.proxy), "unknown", "launch-unusable");
});
