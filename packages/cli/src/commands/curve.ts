import { SolanaRpc, readProgramAccountData, quoteDenomination } from "@bark/solana";
import { decodeBondingCurve, deriveBondingCurveAddress, matchesDiscriminator, DISCRIMINATORS, PUMP_PROGRAM_ID,
  BONDING_CURVE_V1_LENGTH, BONDING_CURVE_V2_LENGTH, BONDING_CURVE_CURRENT_LENGTH, type BondingCurveAccount } from "@bark/pumpfun";
import { renderCurve } from "../render.js";
import { existsSync, readFileSync } from "node:fs";
import { type Args, fail, flagLine, layoutFlag, readNetwork, serializeJson } from "./shared.js";

const curveContract = {
  program: PUMP_PROGRAM_ID.toBase58(),
  name: "bonding curve",
  discriminator: DISCRIMINATORS.bondingCurveAccount,
  size: (length: number) => length === BONDING_CURVE_V1_LENGTH || length === BONDING_CURVE_V2_LENGTH ||
    length >= BONDING_CURVE_CURRENT_LENGTH,
};

/** Reads a live curve. On the mainnet path the decoder refuses an unknown layout, so nothing is priced from it. */
async function loadCurve(
  rpc: SolanaRpc,
  argument: string,
  network: ReturnType<typeof readNetwork>,
): Promise<BondingCurveAccount> {
  const direct = await rpc.getAccountInfo(argument);
  if (direct !== null && direct.owner === curveContract.program) {
    return decodeBondingCurve(argument, readProgramAccountData(direct, curveContract), { network });
  }

  const derived = deriveBondingCurveAddress(argument);
  const account = await rpc.getAccountInfo(derived.address.toBase58());
  if (account === null) {
    fail(
      "no bonding curve found for " + argument +
        " (also tried derived address " + derived.address.toBase58() + ")",
      1,
    );
  }
  return decodeBondingCurve(derived.address.toBase58(), readProgramAccountData(account, curveContract), { network });
}

async function runCurve(rpc: SolanaRpc, target: string, json: boolean, accountPath: string, rpcUrl: string): Promise<void> {
  let curve;
  let flag: ReturnType<typeof layoutFlag> = {};
  if (accountPath.length > 0) {
    // Raw offline fixture inspection: bytes alone cannot establish owner provenance.
    // The fixture decoder is not a qualified RPC account observation. A file names no network, so
    // it is never refused or flagged here. An unknown layout still shows in the report's own layout field.
    if (!existsSync(accountPath)) fail("curve: no such account fixture: " + accountPath, 2);
    let fixture: { address?: string; data?: string };
    try {
      fixture = JSON.parse(readFileSync(accountPath, "utf8")) as { address?: string; data?: string };
    } catch (error) {
      fail("curve: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    if (typeof fixture.data !== "string" || fixture.data.length === 0) {
      fail("curve: fixture needs a base64 data field", 2);
    }
    const bytes = new Uint8Array(Buffer.from(fixture.data, "base64"));
    if (!matchesDiscriminator(bytes, DISCRIMINATORS.bondingCurveAccount)) {
      fail("curve: fixture is not a bonding curve account", 1);
    }
    curve = decodeBondingCurve(fixture.address ?? target, bytes);
  } else {
    curve = await loadCurve(rpc, target, readNetwork(rpcUrl, rpc.host));
    flag = layoutFlag(curve.layout);
  }
  if (json) {
    process.stdout.write(
      serializeJson(
        {
          address: curve.address.toBase58(),
          layout: curve.layout,
          ...flag,
          complete: curve.complete,
          virtualTokenReserves: curve.virtualTokenReserves,
          virtualQuoteReserves: curve.virtualQuoteReserves,
          realTokenReserves: curve.realTokenReserves,
          realQuoteReserves: curve.realQuoteReserves,
          tokenDenomination: quoteDenomination(undefined),
          quoteDenomination: quoteDenomination(curve.quoteMint?.toBase58()),
          creator: curve.creator === null ? null : curve.creator.toBase58(),
        },
      ),
    );
    return;
  }
  process.stdout.write(flagLine(flag) + renderCurve(curve) + String.fromCharCode(10));
}

async function commandCurve(args: Args, rpc: SolanaRpc, argv: readonly string[] = process.argv): Promise<void> {
      const accountAt = argv.indexOf("--account");
    await runCurve(rpc, args.target, args.json, accountAt >= 0 ? (argv[accountAt + 1] ?? "") : "", args.rpcUrl);
      return;
    }

export { commandCurve };
