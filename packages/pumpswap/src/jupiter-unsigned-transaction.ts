/**
 * One devnet marketplace buy or sell through the Jupiter Router. It ends in a simulated unsigned transaction.
 * A step that fails or cannot answer ends the flow, without a transaction.
 *
 * The host injects everything that reaches a network. `gateTradeSimulation` from @bark/simulate fits
 * `simulate` as it is. It runs the exact bytes and compares every balance of the user with the approved trade.
 * This module checks that answer again, against its own copy of the terms.
 * It never signs, sends or keeps anything. Bark charges nothing. A simulation is no proof.
 */
import {
  applyBps, bytesEqual, PublicKey, readAddressLookupTableAccount, resolveMessageAccountKeys, type AddressLookupTable, type RpcAccountInfo,
} from "@bark/solana";
import { buildJupiterRouter, type JupiterRouterBuild, type JupiterRouterTransport } from "./jupiter-router-build.js";
import { checkJupiterRouterBuild, freezeSnapshot, instructionBytes, ROUTER, routerInstructions } from "./jupiter-router-build-check.js";

/** What the user approved, in base units. A `MarketBuyTicket` from @bark/orderentry fits without a mapping. */
export interface ApprovedJupiterTrade {
  readonly network: "devnet";
  readonly side: "buy" | "sell";
  readonly quoteMint: string;
  readonly tokenMint: string;
  /** Exact input. A buy spends quoteMint, a sell spends tokenMint. */
  readonly amount: bigint;
  /** The least the user accepts of the other mint. */
  readonly minOut: bigint;
  /** The most the trade may cost on top, in lamports: network fee and rent. */
  readonly totalLamports: bigint;
  readonly barkFeeBps: 0n;
  /** First Unix second at which the approval no longer holds. */
  readonly expiresAt: number;
}

export interface JupiterUnsignedTransactionInput {
  readonly trade: ApprovedJupiterTrade;
  /** Fee payer, only signer and owner of both token accounts. */
  readonly wallet: string;
  /** For the Router, 50 by default. Ask for less than the user approved, to leave room for the price. */
  readonly slippageBps?: number;
  /** Every Bark fee destination, token accounts included. None may take part. */
  readonly barkFeeAccounts: readonly string[];
  /** Venue fees the user reviewed. The simulator refuses an unlisted fee in the output asset. */
  readonly venueFees?: readonly { readonly account: string; readonly mint: string; readonly maxAmount: bigint }[];
  /** Reviewed pool accounts for the input asset. With this list, the simulator refuses any other recipient. */
  readonly inputPoolAccounts?: readonly string[];
  /** The host's clock, in whole Unix seconds. */
  readonly now: () => number;
}

/** A read-only devnet JSON-RPC endpoint. One attempt per call. It resolves with `result` and rejects on an error. */
export interface JupiterReadPort {
  request(call: { readonly method: "getGenesisHash" | "getMultipleAccounts" | "simulateTransaction"; readonly params: readonly unknown[] },
    signal: AbortSignal): Promise<unknown>;
}

/** What the simulator has to report, in base units. Anything else it reports comes back beside this. */
export interface JupiterSimulatedChanges {
  readonly spent: bigint;
  readonly received: bigint;
  readonly costs: { readonly total: bigint };
  readonly barkFeeBps: 0n;
}

interface Simulated<Changes> {
  readonly ok: true;
  readonly network: "devnet";
  readonly wallet: string;
  /** The slot the simulation ran at. */
  readonly slot: number;
  readonly changes: Changes;
  /** First Unix second at which this result no longer holds. */
  readonly expiresAt: number;
  /** Call it right before the wallet prompt and use only the bytes it returns. It refuses an expired result. */
  readonly release: (use: { readonly transaction: Uint8Array; readonly wallet: string; readonly genesisHash: string }) =>
    { readonly ok: true; readonly transaction: Uint8Array } | { readonly ok: false; readonly reason: string };
}

export interface JupiterUnsignedTransactionPorts<Changes extends JupiterSimulatedChanges> {
  readonly router: JupiterRouterTransport;
  readonly rpc: JupiterReadPort;
  readonly simulate: (
    input: Omit<JupiterUnsignedTransactionInput, "slippageBps"> & { readonly transaction: Uint8Array; readonly venuePrograms: readonly string[] },
    port: JupiterReadPort,
  ) => Promise<
    Simulated<Changes> & { readonly genesisHash: string } | { readonly ok: false; readonly status: "refused" | "unavailable"; readonly reason: string }>;
}

const GAPS = ["clock-unusable", "router-unavailable", "rpc-unavailable", "simulation-unavailable", "timed-out"] as const;
/** The first five are gaps: no usable answer came, which is never a pass. The others are refusals. */
export type JupiterTransactionBlock = typeof GAPS[number]
  | "invalid-request" | "bark-fee" | "expired" | "wrong-network" | "router-refused" | "minimum-below-approved"
  | "lookup-table-unresolved" | "lookup-table-unexpected" | "unsupported-message" | "simulation-refused";

export type JupiterUnsignedTransactionResult<Changes> = {
  readonly ok: false;
  readonly status: "refused" | "unavailable";
  readonly reason: JupiterTransactionBlock;
  /** The reason code of the step that stopped, or the lookup table concerned. */
  readonly detail: string | null;
} | Simulated<Changes> & {
  readonly status: "unsigned";
  readonly evidence: "simulated, not proof";
  readonly barkFeeBps: 0;
  /** Wire bytes: one signature slot of zeros, then the v0 message. */
  readonly transaction: Uint8Array;
  /** The checked Router build: quote, minimum, last valid block height. */
  readonly build: JupiterRouterBuild;
};

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** For the whole flow. The Router has 1.5 s of it. The simulation gate stops itself after 10 s. */
const BUDGET_MS = 15_000;
/** Runtime limits. A used table takes 35 bytes or more, so a longer list cannot fit. */
const MAX = { bytes: 1232, accounts: 128, tables: 32 };

/** Ends the flow. It never leaves this module. */
class Stop extends Error {
  constructor(readonly reason: JupiterTransactionBlock, readonly detail: string | null = null) { super(reason); }
}

function need(condition: unknown, reason: JupiterTransactionBlock, detail: string | null = null): asserts condition {
  if (!condition) throw new Stop(reason, detail);
}

const isUnits = (value: unknown): value is bigint => typeof value === "bigint" && value >= 0n && value < 1n << 64n;

/** Reads every field once, into a private copy. Node 22 would read `now` twice without the spread. */
function readInput(input: JupiterUnsignedTransactionInput) {
  const { now, ...given } = { ...input };
  const { trade, wallet, slippageBps, barkFeeAccounts, venueFees, inputPoolAccounts } = structuredClone(given);
  const { network, side, quoteMint, tokenMint, amount, minOut, totalLamports, barkFeeBps, expiresAt } = trade;
  need(network === "devnet", "wrong-network");
  need(barkFeeBps === 0n, "bark-fee");
  need((side === "buy" || side === "sell") && isUnits(amount) && amount > 0n && isUnits(minOut) && minOut > 0n &&
    isUnits(totalLamports) && Number.isSafeInteger(expiresAt) && Array.isArray(barkFeeAccounts) && barkFeeAccounts.length > 0 &&
    (slippageBps === undefined || (Number.isInteger(slippageBps) && slippageBps >= 0 && slippageBps <= 10_000)) && quoteMint !== tokenMint &&
    [wallet, quoteMint, tokenMint, ...barkFeeAccounts].every(text => new PublicKey(text).toBase58() === text), "invalid-request");
  const [inputMint, outputMint] = side === "buy" ? [quoteMint, tokenMint] : [tokenMint, quoteMint];
  return {
    trade: { network, side, quoteMint, tokenMint, amount, minOut, totalLamports, barkFeeBps, expiresAt },
    request: { inputMint, outputMint, amount: amount.toString(), taker: wallet, slippageBps },
    terms: { wallet, barkFeeAccounts, venueFees, inputPoolAccounts, now },
  };
}

/** Checks every table the Router named. Only addresses that the live table confirms can be used. */
function matchTables(named: readonly (readonly [string, readonly string[]])[], reply: unknown): AddressLookupTable[] {
  const accounts = (reply as { value?: unknown } | null)?.value;
  need(Array.isArray(accounts) && accounts.length === named.length, "rpc-unavailable");
  return named.map(([address, listed], at) => {
    need(accounts[at] !== null, "lookup-table-unresolved", address);
    let table: AddressLookupTable;
    try { table = readAddressLookupTableAccount(address, accounts[at] as RpcAccountInfo); } catch { throw new Stop("lookup-table-unexpected", address); }
    // Tables only grow, so the Router's list has to be a prefix of the live one. A deactivated table may close.
    need(table.deactivationSlot === null && listed.every((key, index) => table.addresses[index]?.toBase58() === key),
      "lookup-table-unexpected", address);
    return { ...table, addresses: table.addresses.slice(0, listed.length) };
  });
}

/** Bytes behind their length, in Solana's compact-u16. Two bytes of it cover every length in one packet. */
const sized = (items: number, bytes: readonly number[]): number[] =>
  [...(items < 128 ? [items] : [(items & 127) | 128, items >> 7]), ...bytes];

/** Compiles the checked instructions. The build check allows no signer but the payer. */
function compileUnsigned(build: JupiterRouterBuild, payer: string, tables: readonly AddressLookupTable[]): Uint8Array {
  const instructions = routerInstructions(build);
  const programs = instructions.map(ix => ix.programId);
  const metas = instructions.flatMap(ix => ix.accounts);
  const mentioned = [...metas.map(meta => meta.pubkey), ...programs];
  const isWritable = (key: string): boolean => metas.some(meta => meta.pubkey === key && meta.isWritable);

  // The runtime takes programs from the static keys only. A table serves the rest, first table first.
  let open = mentioned.filter((key, at) => key !== payer && mentioned.indexOf(key) === at);
  const addressTableLookups = tables.flatMap(({ address, addresses }) => {
    const stored = addresses.map(key => key.toBase58());
    const found = open.filter(key => stored.includes(key) && !programs.includes(key));
    open = open.filter(key => !found.includes(key));
    const positions = (writable: boolean): number[] => found.filter(key => isWritable(key) === writable).map(key => stored.indexOf(key));
    return found.length === 0 ? [] : [{ accountKey: address, writableIndexes: positions(true), readonlyIndexes: positions(false) }];
  });
  const fixed = open.filter(key => !isWritable(key));
  const staticAccountKeys = [payer, ...open.filter(isWritable), ...fixed];

  // Positions come from the resolver that decoders use, applied to the live tables.
  const resolved = resolveMessageAccountKeys({ staticAccountKeys, addressTableLookups }, tables);
  need(resolved.status === "resolved" && resolved.accountKeys.length <= MAX.accounts, "unsupported-message", "too-many-accounts");
  const position = (key: string): number => resolved.accountKeys.indexOf(key);
  const bytes = Uint8Array.from([
    1, ...new Uint8Array(64), 0x80, 1, 0, fixed.length, // the empty signature, version 0, one signer
    ...sized(staticAccountKeys.length, staticAccountKeys.flatMap(key => [...new PublicKey(key).toBytes()])),
    ...build.blockhashWithMetadata.blockhash,
    ...sized(instructions.length, instructions.flatMap(ix => {
      const data = [...instructionBytes(ix)];
      return [position(ix.programId), ...sized(ix.accounts.length, ix.accounts.map(meta => position(meta.pubkey))), ...sized(data.length, data)];
    })),
    ...sized(addressTableLookups.length, addressTableLookups.flatMap(({ accountKey, writableIndexes, readonlyIndexes }) =>
      [...accountKey.toBytes(), ...sized(writableIndexes.length, writableIndexes), ...sized(readonlyIndexes.length, readonlyIndexes)])),
  ]);
  need(bytes.length <= MAX.bytes, "unsupported-message", "too-large");
  return bytes;
}

/**
 * Prepares one approved trade. It always resolves. Proceed only on `ok: true`, and sign only the bytes
 * that `release` returns. The user signs outside this module.
 */
export async function prepareJupiterUnsignedTransaction<Changes extends JupiterSimulatedChanges>(
  input: JupiterUnsignedTransactionInput, ports: JupiterUnsignedTransactionPorts<Changes>,
): Promise<JupiterUnsignedTransactionResult<Changes>> {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // What an unforeseen error means at the current step.
  let step: JupiterTransactionBlock = "invalid-request";
  try {
    const { trade, request, terms } = readInput(input);
    const { wallet, barkFeeAccounts } = terms;
    const { router, rpc, simulate } = ports;
    need(router.cluster === "devnet", "wrong-network");
    const deadline = new Promise<void>(resolve => { timer = setTimeout(() => { resolve(); controller.abort(); }, BUDGET_MS); });
    // A port that ignores the signal must not hold up the flow either.
    const bounded = async <T>(work: Promise<T>): Promise<T> => {
      const answer = await Promise.race([work, deadline]);
      need(!signal.aborted, "timed-out");
      return answer as T;
    };
    const ask = async (method: "getGenesisHash" | "getMultipleAccounts", params: readonly unknown[]): Promise<unknown> =>
      structuredClone(await bounded(rpc.request({ method, params }, signal)));
    step = "clock-unusable";
    const seconds = terms.now();
    need(Number.isSafeInteger(seconds) && seconds >= 0, step);
    need(seconds < trade.expiresAt, "expired");
    // The network comes first. Otherwise the Router would learn the wallet for a trade that cannot run.
    step = "rpc-unavailable";
    need(await ask("getGenesisHash", []) === DEVNET_GENESIS, "wrong-network");
    step = "router-refused";
    const built = await buildJupiterRouter(request, { cluster: "devnet", request: call => router.request(call) });
    if (!built.ok) throw new Stop(built.reason === "invalid-response" ? step : "router-unavailable", built.reason);
    const checked = checkJupiterRouterBuild(request, built.build, { cluster: "devnet", payer: wallet, barkFeeAccounts });
    if (!checked.ok) throw new Stop(step, checked.reason);
    const { build } = checked;
    // The program enforces quote and slippage, not the minimum the Router states beside them.
    need(applyBps(BigInt(build.outAmount), 10_000 - build.slippageBps, "floor") >= trade.minOut, "minimum-below-approved");
    const minOut = BigInt(build.otherAmountThreshold);

    step = "rpc-unavailable";
    const named = Object.entries(build.addressesByLookupTableAddress ?? {});
    need(named.length <= MAX.tables, "lookup-table-unexpected");
    const tables = named.length === 0 ? [] : matchTables(named,
      await ask("getMultipleAccounts", [named.map(([address]) => address), { encoding: "base64", commitment: "confirmed" }]));
    const transaction = compileUnsigned(build, wallet, tables);

    step = "simulation-unavailable";
    const outcome = await bounded(simulate(
      { ...terms, trade: { ...trade, minOut }, transaction: transaction.slice(), venuePrograms: [ROUTER] }, rpc));
    if (outcome.ok !== true) throw new Stop(outcome.status === "refused" ? "simulation-refused" : step, outcome.reason);
    const { network, genesisHash, wallet: payer, slot, expiresAt, release } = outcome;
    const changes = structuredClone(outcome.changes);
    const { spent, received, costs, barkFeeBps } = changes;
    need(network === "devnet" && genesisHash === DEVNET_GENESIS, "wrong-network");
    need(payer === wallet && [slot, expiresAt].every(Number.isSafeInteger) && [spent, received, costs.total].every(isUnits), step, "partial-reply");
    need(barkFeeBps === 0n, "bark-fee");
    need(spent > 0n && spent <= trade.amount && costs.total <= trade.totalLamports, "simulation-refused", "unapproved-debit");
    need(received >= minOut, "simulation-refused", "insufficient-output");
    // Ties the answer to these exact bytes, and checks the time once more.
    const released = release({ transaction: transaction.slice(), wallet, genesisHash });
    if (released.ok !== true) throw new Stop("simulation-refused", released.reason);
    need(bytesEqual(released.transaction, transaction), "simulation-refused", "other-transaction");
    return Object.freeze({
      ok: true, status: "unsigned", evidence: "simulated, not proof", network, wallet, barkFeeBps: 0, transaction, build,
      changes: freezeSnapshot(changes), slot, expiresAt: Math.min(expiresAt, trade.expiresAt), release,
    });
  } catch (error) {
    const { reason, detail } = error instanceof Stop ? error : new Stop(signal.aborted ? "timed-out" : step);
    return Object.freeze({ ok: false, status: GAPS.some(gap => gap === reason) ? "unavailable" : "refused", reason, detail });
  } finally {
    clearTimeout(timer);
  }
}
