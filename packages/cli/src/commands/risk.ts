import { GoPlusVenue, securityFactors } from "@bark/venues";
import { renderRisk, transferReport } from "../providers.js";
import { type Args, fail, serializeJson } from "./shared.js";

async function runRisk(mint: string, json: boolean): Promise<void> {
  const venue = new GoPlusVenue();
  const security = await venue.tokenSecurity(mint);
  if (security === null) {
    fail("no security record for " + mint, 1);
  }
  const factors = securityFactors(security);
  if (json) {
    process.stdout.write(serializeJson({ security, factors, transfers: transferReport(security) }));
    return;
  }
  process.stdout.write(renderRisk(security, factors) + String.fromCharCode(10));
}

async function commandRisk(args: Args): Promise<void> {
      await runRisk(args.target, args.json);
      return;
    }

export { commandRisk };
