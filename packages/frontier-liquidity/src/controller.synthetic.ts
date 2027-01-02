import { createHash } from "node:crypto";
import { NATIVE_SOL_MINT, PublicKey, decodeBase58, encodeBase58, findProgramAddress, isBase58 } from "@bark/solana";

import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test" || flagEnabled("F07")) requireDecision(requireAssumption("DECISION-Q01-FUNDED-LAUNCH").question);
requireAssumption("DECISION-Q01-FUNDED-LAUNCH");

const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
type Labels = { synthetic: true; profile: "test"; cluster: "localnet" };
export type Binding = Labels & {
  genesis: string; program: string; binaryHash: string; state: string; principalMint: string; feeMint: string;
  fees: string; intake: string; source: string; principal: bigint; accrued: bigint; initialFeeBalance: bigint;
};
export type Checkpoint = { position: string; claimed: bigint };
export type Account = { address: string; owner: string; executable: boolean; data: Uint8Array };
export type Prefix = Labels & { index: number; genesis: string; slot: number; accounts: readonly Account[] };

function check(condition: unknown): asserts condition {
  if (!condition) throw Error("Incomplete synthetic principal evidence");
}
function labels(value: Labels) {
  check(value.synthetic === true && value.profile === "test" && value.cluster === "localnet");
}
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const keyAt = (bytes: Buffer, offset: number) => encodeBase58(bytes.subarray(offset, offset + 32));
function addressBytes(value: string) {
  check(value.length <= 44 && isBase58(value));
  const bytes = decodeBase58(value);
  check(bytes.length === PublicKey.LENGTH);
  return bytes;
}
function pda(program: string, ...seeds: Uint8Array[]) {
  return findProgramAddress(seeds, new PublicKey(program));
}

function accountData(accounts: readonly Account[], address: string, owner: string, executable = false) {
  const rows = accounts.filter(a => a.address === address);
  check(rows.length === 1 && rows[0].owner === owner && rows[0].executable === executable);
  return Buffer.from(rows[0].data);
}

// Agave's loader-v3 ProgramData reserves 45 bytes even when authority is None.
export function verifySealedProgram(binding: Labels & { program: string; binaryHash: string }, accounts: readonly Account[]) {
  labels(binding);
  const programData = pda(loader, addressBytes(binding.program)).address.toString();
  const executable = accountData(accounts, binding.program, loader, true);
  const pd = accountData(accounts, programData, loader);
  check(executable.length === 36 && executable.readUInt32LE() === 2 && keyAt(executable, 4) === programData &&
    pd.length > 45 && pd.readUInt32LE() === 3 && pd[12] === 0);
  const deployedSha256 = hash(pd.subarray(45));
  check(deployedSha256 === binding.binaryHash);
  return deployedSha256;
}

// The isolated run supplies an independent expected checkpoint for each admitted
// effect. Each account set is one bank read. Coverage is scoped to an SPL fixture.
// SPL credits into the custody accounts are permissionless and no controller instruction
// removes them, so each balance is a floor: a surplus is reported as quarantined units
// (never principal or earned fees, never netted against another account) and any
// shortfall is refused.
export function verifyPrefixes(b: Binding, expected: readonly Checkpoint[], prefixes: readonly Prefix[]) {
  labels(b);
  check(expected.length > 0 && prefixes.length === expected.length && b.principal > 0n &&
    b.accrued >= 0n && b.initialFeeBalance >= b.accrued && b.principalMint !== b.feeMint);
  check(expected[0].claimed === 0n && decodeBase58(b.genesis).length === 32);
  const bytes = addressBytes(b.state);
  const custody = pda(b.program, bytes);
  const receiver = pda(b.program, Buffer.from("intake"), bytes).address.toString();
  const programData = pda(loader, decodeBase58(b.program)).address.toString();
  const bindingDigest = hash(JSON.stringify([b.genesis,b.program,b.binaryHash,b.state,b.principalMint,b.feeMint,
    b.fees,b.intake,b.source,b.principal.toString(),b.accrued.toString(),b.initialFeeBalance.toString()]));
  const refs: string[] = [];
  let migrationTime: bigint | undefined;
  let refreshed = 0;
  const quarantinedSurplus: { position: bigint; feeReserve: bigint; intake: bigint; retired: bigint }[] = [];
  let previousClaim = 0n;
  const retired = new Set<string>();
  for (let i=0; i<expected.length; i++) {
    const prefix = prefixes[i], step = expected[i];
    labels(prefix);
    check(prefix.genesis === b.genesis && Number.isSafeInteger(prefix.slot) && prefix.slot >= 0 &&
      (i === 0 || prefix.slot >= prefixes[i-1].slot) && prefix.index === i && step.claimed >= previousClaim && step.claimed <= b.accrued);
    if (i > 0 && step.position !== expected[i-1].position) retired.add(expected[i-1].position);
    retired.delete(step.position);
    verifySealedProgram(b, prefix.accounts);
    const account = (address: string, owner: string) => accountData(prefix.accounts, address, owner);
    const state = account(b.state,b.program);
    check(state.length === 288 && state.readBigUInt64LE(280) === b.accrued && keyAt(state,220) === b.source && state[252] >= refreshed && state[252] <= 1 && state.readBigUInt64LE(256) === b.principal * 11n / 100n &&
      state.readBigUInt64LE(264) === 90_000n && state.readBigInt64LE(272) > 0n && state.readBigUInt64LE() === 1n && state.readBigUInt64LE(8) === b.accrued-step.claimed &&
      state.readBigUInt64LE(16) === b.principal && state[216] === custody.bump &&
      state[217] === 1 && state[218] === 1 && state[219] === 1 &&
      [step.position,b.principalMint,b.fees,b.feeMint,b.intake,receiver].every((v,k) => keyAt(state,24+32*k) === v));
    migrationTime ??= state.readBigInt64LE(272);
    check(state.readBigInt64LE(272) === migrationTime);
    refreshed = state[252];
    function mintSupply(address: string) {
      const m = account(address,token);
      check(m.length === 82 && m[45] === 1 && m.readUInt32LE() === 0 && m.readUInt32LE(46) === 0);
      return m.readBigUInt64LE(36);
    }
    const principalSupply = mintSupply(b.principalMint);
    const feeSupply = mintSupply(b.feeMint);
    function balance(address: string, mint: string, owner: string) {
      const a = account(address,token);
      check(a.length === 165 && keyAt(a,0) === mint && keyAt(a,32) === owner &&
        a[108] === 1 && [72,109,129].every(k => a.readUInt32LE(k) === 0));
      return a.readBigUInt64LE(64);
    }
    const owner = custody.address.toString();
    const positionBalance = balance(step.position,b.principalMint,owner);
    const reserveBalance = balance(b.fees,b.feeMint,owner);
    const intakeBalance = balance(b.intake,b.feeMint,receiver);
    const position = positionBalance - b.principal;
    const feeReserve = reserveBalance - (b.initialFeeBalance-step.claimed);
    const intake = intakeBalance - step.claimed;
    check(feeReserve >= 0n && intake >= 0n);
    // Replacement moves the whole balance, so units in a retired vault arrived afterwards.
    let stranded = 0n;
    for (const old of retired) stranded += balance(old,b.principalMint,owner);
    // Quarantined units still count against their mint's supply.
    check(positionBalance + stranded <= principalSupply && reserveBalance + intakeBalance <= feeSupply);
    // Last, so that a typed shortfall means the rest of this bank read verified.
    if (position < 0n) throw new PrincipalShortfall(i, positionBalance + stranded);
    quarantinedSurplus.push({ position, feeReserve, intake, retired: stranded });
    refs.push(hash(JSON.stringify([bindingDigest,i,prefix.slot,...prefix.accounts.map(a=>[a.address,a.owner,a.executable,hash(a.data)])])));
    previousClaim = step.claimed;
  }
  return { synthetic: true as const, profile, cluster: "localnet" as const, bindingDigest,
    pool: { chain: "synthetic-localnet", address: b.state }, coverage: "partial" as const,
    lots: {principal: "synthetic-principal", fees: "synthetic-fee-lot"} as const,
    principalCustodyRefs: refs, quarantinedSurplus, positionsOrLpRefs: expected.map(s=>s.position),
    authorityAndRestrictionsRefs: [b.binaryHash,programData,custody.address.toString()],
    permittedFeeOnlyRightsRefs: [b.fees,b.intake], controlSnapshotRef: refs[refs.length-1],
    evidenceSetRef: hash(refs.join("")), policyVersion: "f7-localnet-v2" };
}

// Candidate A SDK floor on the synthetic LP basis. The complement includes dust.
// Both compartments remain in restricted custody on either side of the cliff.
export function timerBuckets(units: bigint, secondsFromMigration: bigint) {
  check(typeof units === "bigint" && units > 0n && units < (1n << 128n));
  check(typeof secondsFromMigration === "bigint" && secondsFromMigration >= 0n);
  const timed = secondsFromMigration < 90_000n ? units * 11n / 100n : 0n;
  return { synthetic: true as const, profile, timed, controllerOnly: units-timed, restricted: units };
}

// The refusal of verifyPrefixes when the position holds less than the sealed principal. `index` is the
// checkpoint. `units` is what custody still holds of the principal mint, retired vaults included.
export class PrincipalShortfall extends Error {
  constructor(readonly index: number, readonly units: bigint) {
    super("Incomplete synthetic principal evidence");
  }
}

// Units in a pool's payout vault, from the same bank read as custody. The caller pins mint and owner.
// Only a wrapped SOL vault is a native account.
export function payoutUnits(prefix: Prefix, address: string, mint: string, owner: string) {
  const a = accountData(prefix.accounts, address, token);
  check(a.length === 165 && keyAt(a,0) === mint && keyAt(a,32) === owner && a[108] === 1 &&
    a.readUInt32LE(72) === 0 && a.readUInt32LE(109) === (mint === NATIVE_SOL_MINT ? 1 : 0) && a.readUInt32LE(129) === 0);
  return a.readBigUInt64LE(64);
}
