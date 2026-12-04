import { parseBelieveCoinRecord, renderBelievePage } from "@bark/tokenpage";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type Args, fail } from "./shared.js";

async function commandBelieve(args: Args): Promise<void> {
    const outIndex = process.argv.indexOf("--out");
    const out = outIndex >= 0 ? (process.argv[outIndex + 1] ?? "") : "";
    if (args.target.length === 0) fail("believe: needs a record file", 2);
    if (!existsSync(args.target)) fail("believe: no such record: " + args.target, 2);
    let record;
    try {
      record = parseBelieveCoinRecord(JSON.parse(readFileSync(args.target, "utf8")));
    } catch (error) {
      fail("believe: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    if (args.json) {
      const printable = { ...record, totalSupply: record.totalSupply === null ? null : record.totalSupply.toString() };
      process.stdout.write(JSON.stringify(printable, null, 2) + String.fromCharCode(10));
      return;
    }
    const html = renderBelievePage(record);
    if (out.length > 0) {
      writeFileSync(out, html);
      process.stdout.write("wrote " + out + String.fromCharCode(10));
    } else {
      process.stdout.write(html + String.fromCharCode(10));
    }
    return;
  }

export { commandBelieve };
