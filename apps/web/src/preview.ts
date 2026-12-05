import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

import { releaseTwoFixture } from "./release-two-fixture.js";

export function fixtureServer() {
  if (process.env.NODE_ENV === "production") requireDecision("Q13");
  requireAssumption("ASSUME-Q13-NIGHT-ORCHARD-DARK");
  const readFixture = releaseTwoFixture();
  const files = new Map([
    ["/", ["text/html; charset=utf-8", readFileSync(new URL("../../index.html", import.meta.url))] as const],
    ["/ui.js", ["text/javascript", readFileSync(new URL("../ui.js", import.meta.url))] as const],
    ["/style.css", ["text/css", readFileSync(new URL("../../style.css", import.meta.url))] as const],
  ]);
  return createServer(async (req, res) => {
    const file = files.get(req.url ?? "");
    if (req.method !== "GET" || !/^127\.0\.0\.1(?::\d+)?$/.test(req.headers.host ?? "")) {
      res.writeHead(404).end(); return;
    }
    if (!file) {
      try {
        const data = await readFixture(new URL(req.url ?? "/", "http://127.0.0.1"));
        if (data === null) { res.writeHead(404).end(); return; }
        const body = JSON.stringify(data, (_,v:unknown)=>typeof v==="bigint" ? v.toString() : v);
        res.writeHead(200,{"content-type":"application/json","cache-control":"no-store","referrer-policy":"no-referrer",
          "x-content-type-options":"nosniff","x-bark-synthetic":"true"}).end(body);
      } catch { res.writeHead(400).end(); }
      return;
    }
    res.writeHead(200, {"Content-Type":file[0], "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff",
      "Content-Security-Policy":"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}).end(file[1]);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  fixtureServer().listen(4173, "127.0.0.1", () => console.log("Night Orchard fixture preview at http://127.0.0.1:4173"));
}
