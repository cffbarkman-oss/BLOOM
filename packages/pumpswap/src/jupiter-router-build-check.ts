/** Offline inspection of the instruction bundle returned by buildJupiterRouter. */
import {
  applyBps, ASSOCIATED_TOKEN_PROGRAM, ByteReader, COMPUTE_BUDGET_PROGRAM_ID, findAssociatedTokenAddress,
  isTokenProgram, NATIVE_SOL_MINT, PublicKey, SPL_TOKEN_PROGRAM, summarizeComputeBudget,
  SYSTEM_PROGRAM, toHex,
} from "@bark/solana";
import {
  snapshotRouterCheckInputs,
  type JupiterRouterBuild, type JupiterRouterBuildRequest, type JupiterRouterInstruction,
} from "./jupiter-router-build.js";

export interface JupiterRouterBuildPolicy {
  readonly cluster: "localnet" | "devnet";
  /** Intended message payer, supplied independently of the Router. */
  readonly payer: string;
  /** Complete host list of Bark fee destinations, including token accounts. */
  readonly barkFeeAccounts: readonly string[];
}

export type JupiterRouterBuildCheck =
  | { readonly ok: true; readonly payer: string; readonly enforcedMinimum: string; readonly build: JupiterRouterBuild }
  | { readonly ok: false; readonly reason: "invalid-build" | "bark-fee-account" | "invalid-swap" | "unexpected-instruction" };

// Jupiter Swap IDL. ExactIn V2 has fixed offsets before the variable route plan.
// Anchor discriminators are the first eight bytes of SHA-256("global:<name>").
export const ROUTER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const EVENT_AUTHORITY = "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf";
const ROUTE_V2 = "bb64facc31c4af14";
const SHARED_ACCOUNTS_ROUTE_V2 = "d19853937cfed8e9";
const TOKEN = SPL_TOKEN_PROGRAM.toBase58();
const SYSTEM = SYSTEM_PROGRAM.toBase58();
const ASSOCIATED_TOKEN = ASSOCIATED_TOKEN_PROGRAM.toBase58();

// Canonical base64 for single-byte instructions without arguments.
const CREATE_ATA = "AA==";
const CREATE_ATA_IDEMPOTENT = "AQ==";
const SYNC_NATIVE = "EQ==";
const CLOSE_ACCOUNT = "CQ==";

// Swap variants with no payload before RoutePlanStepV2's bps and indices.
// The review note links the interface version used for these ordinals.
const FIXED_SWAPS = [
  3, 30,                  // TokenSwap, TokenSwapV2
  7, 26, 40, 46, 105,     // Raydium, CLMM, CLMM V2, CP, Raydium V2
  19, 38, 77,             // Meteora, DLMM, DAMM V2
  72, 73, 92, 93, 99, 100, // PumpSwap buy/sell, V2 and V3
];

function checkRouteSteps(data: ByteReader): boolean {
  const count = data.u32();
  if (count === 0 || data.remaining !== count * 5) return false;
  const available = [0];
  let inputBps = 0;
  for (let i = 0; i < count; i++) {
    const tag = data.u8();
    const bps = data.u16();
    const from = data.u8();
    const to = data.u8();
    if (!FIXED_SWAPS.includes(tag) || bps === 0 || bps > 10_000 ||
        from === to || to === 0 || !available.includes(from) || to > count) return false;
    if (from === 0) inputBps += bps;
    available.push(to);
  }
  return inputBps === 10_000;
}

export function instructionBytes(ix: JupiterRouterInstruction): Uint8Array {
  return Uint8Array.from(atob(ix.data), char => char.charCodeAt(0));
}

function userTokenAccount(taker: string, mint: string, program: string): string {
  return findAssociatedTokenAddress(new PublicKey(taker), new PublicKey(mint), new PublicKey(program)).address.toBase58();
}

function checkSwap(build: JupiterRouterBuild) {
  const { swapInstruction: swap, taker, inputMint, outputMint } = build;
  if (swap.programId !== ROUTER) return;
  const data = new ByteReader(instructionBytes(swap));
  const discriminator = toHex(data.bytes(8));
  const shared = discriminator === SHARED_ACCOUNTS_ROUTE_V2;
  if (!shared && discriminator !== ROUTE_V2) return;
  if (shared) data.skip(1); // shared authority id
  const inAmount = data.u64();
  const quotedOut = data.u64();
  const slippageBps = data.u16();
  const platformFeeBps = data.u16();
  const positiveSlippageBps = data.u16();
  if (inAmount.toString() !== build.inAmount || quotedOut.toString() !== build.outAmount ||
      slippageBps !== build.slippageBps || platformFeeBps !== 0 || positiveSlippageBps !== 0 ||
      !checkRouteSteps(data)) return;
  // The instruction encodes the quote and slippage only. It rounds down.
  const enforced = applyBps(quotedOut, 10_000 - slippageBps, "floor");
  if (enforced === 0n && slippageBps !== 10_000) return;

  const { accounts } = swap;
  const mintIndex = shared ? 6 : 3;
  const eventIndex = shared ? 10 : 8;
  if (accounts.length <= eventIndex + 2) return; // missing venue accounts
  const authority = accounts[shared ? 1 : 0]!;
  const source = accounts[shared ? 2 : 1]!;
  const destination = accounts[shared ? 5 : 2]!;
  if (authority.pubkey !== taker || !authority.isSigner || !source.isWritable || !destination.isWritable ||
      accounts[mintIndex]!.pubkey !== inputMint || accounts[mintIndex + 1]!.pubkey !== outputMint ||
      accounts[eventIndex]!.pubkey !== EVENT_AUTHORITY || accounts[eventIndex + 1]!.pubkey !== ROUTER) return;
  // No third-party output override. Anchor represents an absent account with the program id.
  if (!shared && accounts[7]!.pubkey !== ROUTER) return;
  const inputProgram = accounts[mintIndex + 2]!.pubkey;
  const outputProgram = accounts[mintIndex + 3]!.pubkey;
  if (!isTokenProgram(inputProgram) || !isTokenProgram(outputProgram) ||
      source.pubkey !== userTokenAccount(taker, inputMint, inputProgram) ||
      destination.pubkey !== userTokenAccount(taker, outputMint, outputProgram)) return;
  return {
    enforcedMinimum: enforced.toString(),
    input: { mint: inputMint, address: source.pubkey, program: inputProgram },
    output: { mint: outputMint, address: destination.pubkey, program: outputProgram },
  };
}

type SwapAccounts = NonNullable<ReturnType<typeof checkSwap>>;

function checkSetup(build: JupiterRouterBuild, { input, output }: SwapAccounts): boolean {
  const { taker, setupInstructions: setup } = build;
  let funded = false;
  for (let i = 0; i < setup.length; i++) {
    const ix = setup[i]!;
    const a = ix.accounts;
    if (ix.programId === ASSOCIATED_TOKEN) {
      // Create or CreateIdempotent for one of the user's two token accounts.
      if ((ix.data !== "" && ix.data !== CREATE_ATA && ix.data !== CREATE_ATA_IDEMPOTENT) ||
          a.length !== 6 || a[0]!.pubkey !== taker || !a[0]!.isSigner || !a[0]!.isWritable ||
          !a[1]!.isWritable || a[2]!.pubkey !== taker || a[4]!.pubkey !== SYSTEM ||
          ![input, output].some(side => a[1]!.pubkey === side.address &&
            a[3]!.pubkey === side.mint && a[5]!.pubkey === side.program)) return false;
      continue;
    }
    // Permit one SOL transfer to fund the taker's wrapped input.
    if (funded || input.mint !== NATIVE_SOL_MINT || input.program !== TOKEN || ix.programId !== SYSTEM ||
        a.length !== 2 || a[0]!.pubkey !== taker || !a[0]!.isSigner || !a[0]!.isWritable ||
        a[1]!.pubkey !== input.address || !a[1]!.isWritable) return false;
    const transfer = new ByteReader(instructionBytes(ix));
    if (transfer.u32() !== 2 || transfer.u64().toString() !== build.inAmount || transfer.remaining !== 0) return false;
    const sync = setup[++i];
    if (sync?.programId !== TOKEN || sync.data !== SYNC_NATIVE || sync.accounts.length !== 1 ||
        sync.accounts[0]!.pubkey !== input.address || !sync.accounts[0]!.isWritable) return false;
    funded = true;
  }
  const close = build.cleanupInstruction;
  if (!close) return true;
  const a = close.accounts;
  return close.programId === TOKEN && close.data === CLOSE_ACCOUNT && a.length === 3 &&
    [input, output].some(side => side.mint === NATIVE_SOL_MINT && side.program === TOKEN && side.address === a[0]!.pubkey) &&
    a[0]!.isWritable && a[1]!.pubkey === taker && a[1]!.isWritable && a[2]!.pubkey === taker && a[2]!.isSigner;
}

function checkBudget(instructions: readonly JupiterRouterInstruction[]): boolean {
  if (instructions.some(ix => ix.programId !== COMPUTE_BUDGET_PROGRAM_ID || ix.accounts.length !== 0)) return false;
  const budget = summarizeComputeBudget(instructions.map(ix => ({ programId: ix.programId, data: instructionBytes(ix) })));
  return budget.status === "ok" && budget.instructions.every(({ instruction }) => instruction.trailingBytes === 0);
}

// Only called on our private copy of the bounded, acyclic DTO.
export function freezeSnapshot<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}

/** In execution order. The compiler packs the list that was checked. */
export function routerInstructions(build: JupiterRouterBuild): readonly JupiterRouterInstruction[] {
  return [
    ...build.computeBudgetInstructions, ...build.setupInstructions, build.swapInstruction,
    ...build.otherInstructions, ...(build.cleanupInstruction ? [build.cleanupInstruction] : []),
  ];
}

/**
 * Pass the original request, adapter build and independent host policy.
 * Use enforcedMinimum for consent (output base units as decimal text).
 * Use only the returned snapshot. This checks Router fields and explicit accounts.
 * It cannot attest to a compiled message, live lookup tables or downstream CPI effects.
 */
export function checkJupiterRouterBuild(
  request: JupiterRouterBuildRequest,
  value: unknown,
  policy: JupiterRouterBuildPolicy,
): JupiterRouterBuildCheck {
  try {
    const { build, payer, barkFeeAccounts } = snapshotRouterCheckInputs(request, value, policy);
    // Privileges are merged across instructions. Refuse even a read-only reference.
    const instructions = routerInstructions(build);
    const blocked = (address: string) => barkFeeAccounts.includes(address);
    if (instructions.some(ix => blocked(ix.programId) || ix.accounts.some(a => blocked(a.pubkey))) ||
        Object.entries(build.addressesByLookupTableAddress ?? {}).some(([table, keys]) =>
          blocked(table) || keys.some(blocked))) {
      return { ok: false, reason: "bark-fee-account" };
    }
    const accounts = checkSwap(build);
    if (!accounts) return { ok: false, reason: "invalid-swap" };
    if (build.otherInstructions.length || !checkBudget(build.computeBudgetInstructions) || !checkSetup(build, accounts)) {
      return { ok: false, reason: "unexpected-instruction" };
    }
    // Trade review reads otherAmountThreshold from the checked build.
    const { enforcedMinimum } = accounts;
    return freezeSnapshot({
      ok: true, payer, enforcedMinimum, build: { ...build, otherAmountThreshold: enforcedMinimum },
    } as const);
  } catch {
    return { ok: false, reason: "invalid-build" };
  }
}
