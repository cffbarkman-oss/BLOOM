import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

import { releaseTwoFixture } from "./release-two-fixture.js";

export function fixtureServer() {
  return preview();
}

export async function contractServer() {
  if (process.env.NODE_ENV === "production" || requireAssumption("ASSUME-Q13-NIGHT-ORCHARD-DARK").profile !== "test") requireDecision(requireAssumption("ASSUME-Q13-NIGHT-ORCHARD-DARK").question);
  const moduleUrl = new URL("../../../../scripts/dev-server.mjs", import.meta.url);
  const {createDevServer} = await import(moduleUrl.href);
  const upstream: ReturnType<typeof createServer> = createDevServer();
  await new Promise<void>((resolve,reject)=>{
    upstream.once("error",reject);
    upstream.listen(0,"127.0.0.1",resolve);
  });
  const address=upstream.address();
  if (!address || typeof address==="string") throw Error("Contract listener unavailable");
  try {
    const server=preview("http://127.0.0.1:"+address.port);
    server.once("close",()=>upstream.close());
    server.once("error",()=>upstream.close());
    return server;
  } catch (error) {
    upstream.close();
    throw error;
  }
}

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("base64url");
const tagged = (bytes: Buffer) => ({bytes, etag:'"'+digest(bytes)+'"'});

// Only a plain "gzip" or one with a positive quality counts. A malformed gzip entry gets the uncompressed file.
function acceptsGzip(header: string | string[] | undefined) {
  const [, ...parameters] = String(header ?? "").toLowerCase().split(",").map(part=>part.split(";").map(item=>item.trim()))
    .find(([coding])=>coding==="gzip") ?? ["", "q=0"];
  return parameters.length===0 || parameters.length===1 && /^q=(?:1(?:\.0{0,3})?|0\.\d{1,3})$/.test(parameters[0]) && Number(parameters[0].slice(2))>0;
}

const holds = (header: string | undefined, etag: string) =>
  (header ?? "").split(",").some(item=>item.trim()==="*" || item.trim().replace(/^W\//,"")===etag);

function preview(contract?: string) {
  if (process.env.NODE_ENV === "production") requireDecision(requireAssumption("ASSUME-Q13-NIGHT-ORCHARD-DARK").question);
  requireAssumption("ASSUME-Q13-NIGHT-ORCHARD-DARK");
  const readFixture = contract ? null : releaseTwoFixture();
  const files = new Map([
    ["/", ["text/html; charset=utf-8", readFileSync(new URL("../../index.html", import.meta.url))] as const],
    ["/ui.js", ["text/javascript", readFileSync(new URL(contract ? "../ui.js" : "../archive.synthetic.js", import.meta.url))] as const],
    ["/style.css", ["text/css", readFileSync(new URL("../../style.css", import.meta.url))] as const],
  ]);
  // The script and the stylesheet are the same for every visitor. The page names each one by its content, and only
  // that name may be kept. A browser does not ask again on Back, so a kept file must never go by a name that a later
  // build uses for other bytes. Any other name, the page itself and every read stay no-store. Compressed once.
  const assets = new Map((contract ? ["/ui.js","/style.css"] : []).map(path => {
    const plain = files.get(path)![1];
    return [path+"?v="+digest(plain), {plain:tagged(plain), gzip:tagged(gzipSync(plain))}] as const;
  }));
  let page = files.get("/")![1].toString();
  for (const name of assets.keys()) page = page.replace('"'+name.split("?")[0]+'"','"'+name+'"');
  files.set("/",[files.get("/")![0],Buffer.from(page)]);
  return createServer(async (req, res) => {
    const file = files.get(req.url?.split("?")[0] ?? "");
    if (req.method !== "GET" || !/^127\.0\.0\.1(?::\d+)?$/.test(req.headers.host ?? "")) {
      res.writeHead(404).end(); return;
    }
    if (!file) {
      if (contract) {
        try {
          const url=new URL(req.url ?? "/",contract);
          if (url.origin!==contract || !url.pathname.startsWith("/v1/views/")) { res.writeHead(404).end(); return; }
          const headers=new Headers();
          for (const name of ["x-bark-scenario","origin"]) {
            const value=req.headers[name];
            if (typeof value==="string") headers.set(name,value);
          }
          const response=await fetch(url,{headers,redirect:"error"});
          const body=Buffer.from(await response.arrayBuffer());
          const meta: Record<string,string> = {};
          for (const name of ["content-type","cache-control","x-request-id","x-bark-synthetic","x-bark-scenario","retry-after"]) {
            const value=response.headers.get(name);
            if (value!==null) meta[name]=value;
          }
          // Keep the OpenAPI wire body intact. Bind its exact bytes and request as in the A26 envelope.
          res.writeHead(response.status,{...meta,"x-bark-profile":"test","x-bark-view-id":url.pathname+url.search,
            "x-bark-content-sha256":createHash("sha256").update(body).digest("hex")}).end(body);
        } catch { res.writeHead(502).end(); }
        return;
      }
      try {
        const data = await readFixture!(new URL(req.url ?? "/", "http://127.0.0.1"));
        if (data === null) { res.writeHead(404).end(); return; }
        const body = JSON.stringify(data);
        res.writeHead(200,{"content-type":"application/json","cache-control":"no-store","referrer-policy":"no-referrer",
          "x-content-type-options":"nosniff","x-bark-synthetic":String(data.synthetic)}).end(body);
      } catch { res.writeHead(400).end(); }
      return;
    }
    const headers = {"Content-Type":file[0], "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff",
      "Content-Security-Policy":"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
    const asset = assets.get(req.url ?? "");
    if (!asset) { res.writeHead(200, headers).end(file[1]); return; }
    const zip = acceptsGzip(req.headers["accept-encoding"]);
    const {bytes, etag} = zip ? asset.gzip : asset.plain;
    const cached = {...headers, "Cache-Control":"no-cache", "ETag":etag, "Vary":"Accept-Encoding"};
    if (holds(req.headers["if-none-match"], etag)) { res.writeHead(304, cached).end(); return; }
    res.writeHead(200, zip ? {...cached, "Content-Encoding":"gzip"} : cached).end(bytes);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (await contractServer()).listen(4173, "127.0.0.1", () => console.log("Night Orchard fixture preview at http://127.0.0.1:4173"));
}
