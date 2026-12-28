import { SolanaRpc } from "@bark/solana";
import { join } from "node:path";
import { findOriginPrograms, labelPrograms } from "@bark/market-intel";
import { type Args, fail, serializeJson } from "./shared.js";

async function commandOrigin(args: Args, rpc: SolanaRpc, argv: readonly string[] = process.argv): Promise<void> {
      const pagesAt = argv.indexOf("--pages");
      const pages = pagesAt >= 0 ? Number(argv[pagesAt + 1] ?? "3") : 3;
      if (!Number.isInteger(pages) || pages <= 0) fail("usage: bark-recon origin <address> [--pages 3] [--json]", 2);
      const result = await findOriginPrograms(rpc, args.target, pages);
      const labelled = labelPrograms(result.programs);
      if (args.json) {
        process.stdout.write(serializeJson({ ...result, labelledPrograms: labelled }));
      } else {
        process.stdout.write("address    " + result.address + String.fromCharCode(10));
        process.stdout.write("walked     " + result.signaturesWalked + " signatures over " + result.pages + " page(s), reached end: " + result.reachedEnd + String.fromCharCode(10));
        process.stdout.write("earliest   " + (result.earliestSignature ?? "none") + String.fromCharCode(10));
        process.stdout.write("programs   " + (labelled.length === 0 ? "none decoded" : labelled.map((entry) => (entry.known ? entry.label + " (" + entry.id + ")" : "unknown " + entry.id)).join(", ")) + String.fromCharCode(10));
        if (!result.reachedEnd) process.stdout.write("note       creation not reached; raise --pages or pick a younger address" + String.fromCharCode(10));
      }
      return;
    }

export { commandOrigin };
