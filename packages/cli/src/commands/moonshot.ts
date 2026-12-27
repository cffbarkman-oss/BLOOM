import { SolanaRpc, readProgramAccountData } from "@bark/solana";
import { existsSync, readFileSync } from "node:fs";
import { decodeMoonshotCurve, moonshotSold, MOONSHOT_PROGRAM_ID, MOONSHOT_CURVE_SIZE, MOONSHOT_CURVE_DISCRIMINATOR } from "@bark/venues";
import { type Args, fail, serializeJson } from "./shared.js";

async function runMoonshot(rpc: SolanaRpc, address: string, json: boolean, fixturePath = ""): Promise<void> {
  if (address.length === 0) fail("usage: bark-recon moonshot <curve> [--fixture <file>] [--json]", 2);
  let bytes: Uint8Array;
  if (fixturePath.length > 0) {
    // Offline layout inspection only: this raw fixture format does not establish program ownership.
    if (!existsSync(fixturePath)) fail("moonshot: no such fixture: " + fixturePath, 2);
    try {
      const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { dataBase64?: string };
      if (typeof fixture.dataBase64 !== "string") fail("moonshot: fixture needs dataBase64", 2);
      bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("moonshot:")) throw error;
      fail("moonshot: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  } else {
    const account = await rpc.getAccountInfo(address);
    if (account === null) fail("no account at " + address, 1);
    bytes = readProgramAccountData(account, {
      program: MOONSHOT_PROGRAM_ID, name: "Moonshot curve", size: MOONSHOT_CURVE_SIZE,
      discriminator: MOONSHOT_CURVE_DISCRIMINATOR,
    });
  }
  const curve = decodeMoonshotCurve(bytes);
  const sold = moonshotSold(curve);
  if (json) {
    process.stdout.write(serializeJson({
      curve: address,
      mint: curve.mint,
      decimals: curve.decimals,
      totalSupply: curve.totalSupply,
      curveAmount: curve.curveAmount,
      soldBps: sold.soldBps,
      soldPpm: sold.soldPpm,
      marketcapThreshold: curve.marketcapThreshold,
      marketcapCurrency: curve.marketcapCurrency,
      marketcapDenomination: { mint: "unknown", decimals: null },
      coefB: curve.coefB,
      migrationTarget: curve.migrationTarget,
    }));
    return;
  }
  process.stdout.write("curve      " + address + String.fromCharCode(10));
  process.stdout.write("mint       " + curve.mint + " (" + curve.decimals + " decimals)" + String.fromCharCode(10));
  process.stdout.write("supply     " + curve.totalSupply + String.fromCharCode(10));
  process.stdout.write("on curve   " + curve.curveAmount + String.fromCharCode(10));
  process.stdout.write("sold       " + (sold.soldPpm / 10_000).toFixed(3) + "% (" + sold.soldPpm + " ppm, " + sold.soldBps + " bps)" + String.fromCharCode(10));
  process.stdout.write("threshold  " + curve.marketcapThreshold + " (coefB " + curve.coefB + ", migration target " + curve.migrationTarget + ")" + String.fromCharCode(10));
}

async function commandMoonshot(args: Args, rpc: SolanaRpc, argv: readonly string[] = process.argv): Promise<void> {
      const fixtureAt = argv.indexOf("--fixture");
      await runMoonshot(rpc, args.target, args.json, fixtureAt >= 0 ? (argv[fixtureAt + 1] ?? "") : "");
      return;
    }

export { commandMoonshot };
