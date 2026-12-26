// The preview's script and stylesheet may be kept by a browser; the page and every read may not. Synthetic fixtures only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { request, type IncomingHttpHeaders, type OutgoingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { gunzipSync } from "node:zlib";
import { readScreen } from "../src/contract-reads.js";
import { contractServer, fixtureServer } from "../src/preview.js";

const SECURITY = {
  "x-content-type-options":"nosniff",
  "content-security-policy":"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const disk = (path: string) => readFileSync(new URL(path, import.meta.url));
const named = (path: string, bytes: Buffer) => path+"?v="+createHash("sha256").update(bytes).digest("base64url");
const SCRIPT = named("/ui.js",disk("../ui.js")), STYLE = named("/style.css",disk("../../style.css"));

function testProfile(t: TestContext) {
  const previous = process.env.BARK_FRONTIER_PROFILE;
  process.env.BARK_FRONTIER_PROFILE = "test";
  t.after(() => { if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = previous; });
}
async function listen(t: TestContext, server: Server) {
  await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
  const {port} = server.address() as AddressInfo;
  return (path: string, headers: OutgoingHttpHeaders = {}, method = "GET") =>
    new Promise<{status: number; headers: IncomingHttpHeaders; body: Buffer}>((resolve, reject) => {
      const req = request({host:"127.0.0.1",port,path,method,headers}, res => {
        const parts: Buffer[] = [];
        res.on("data",part=>parts.push(part)).on("error",reject)
          .on("end",()=>resolve({status:res.statusCode!,headers:res.headers,body:Buffer.concat(parts)}));
      });
      req.on("error",reject).end();
    });
}
/** The headers the server chose, without the ones Node adds to every answer. */
function chosen({date:_date, connection:_connection, "keep-alive":_keep, "transfer-encoding":_transfer, "content-length":_length, ...rest}: IncomingHttpHeaders) { return rest; }

test("the page names each file by its content and stays no-store, uncompressed and untagged whatever the request says", async t => {
  testProfile(t);
  const source = disk("../../index.html").toString();
  const servers = [[fixtureServer(),source],[await contractServer(),source.replace('"/ui.js"','"'+SCRIPT+'"').replace('"/style.css"','"'+STYLE+'"')]] as const;
  assert.notEqual(servers[1][1],source);
  for (const [server,expected] of servers) {
    const get = await listen(t, server);
    for (const headers of [{}, {"accept-encoding":"gzip"}, {"if-none-match":"*"}]) {
      const page = await get("/?scenario=compliance-pending", headers);
      assert.equal(page.status,200);
      assert.deepEqual(chosen(page.headers),{"content-type":"text/html; charset=utf-8","cache-control":"no-store",...SECURITY});
      assert.equal(page.body.toString(),expected);
    }
  }
});

test("a file under any name but its own content is never kept", async t => {
  testProfile(t);
  const archive = await listen(t, fixtureServer()), contract = await listen(t, await contractServer());
  const ask = {"accept-encoding":"gzip","if-none-match":"*"};
  for (const [get,name,type,bytes] of [
    ...["/ui.js","/ui.js?","/ui.js?v=","/ui.js?v=older-build",SCRIPT+"x",SCRIPT.slice(0,-1),SCRIPT+"&x=1","/ui.js?x=1&"+SCRIPT.split("?")[1],"/ui.js?"+STYLE.split("?")[1]]
      .map(name => [contract,name,"text/javascript",disk("../ui.js")] as const),
    [contract,"/style.css","text/css",disk("../../style.css")] as const,
    [archive,SCRIPT,"text/javascript",disk("../archive.synthetic.js")] as const,
    [archive,"/style.css","text/css",disk("../../style.css")] as const,
  ]) {
    const answer = await get(name,ask);
    assert.equal(answer.status,200,name);
    assert.deepEqual(chosen(answer.headers),{"content-type":type,"cache-control":"no-store",...SECURITY},name);
    assert.ok(answer.body.equals(bytes),name);
  }
});

test("reads and refusals never gain a tag, a cache permission or compression", async t => {
  testProfile(t);
  const archive = await listen(t, fixtureServer()), contract = await listen(t, await contractServer());
  const ask = {"accept-encoding":"gzip","if-none-match":"*"};
  // Take the address the page itself asks for.
  let path = "";
  await assert.rejects(readScreen("register","http://127.0.0.1","fresh","synthetic-project",new AbortController().signal,async url => {
    path = new URL(String(url)).pathname+new URL(String(url)).search; throw Error("address only"); }));
  assert.match(path,/^\/v1\/views\//);
  const read = await contract(path,ask);
  assert.equal(read.headers["cache-control"],"no-store");
  assert.equal(read.status,200);
  assert.ok(read.body.length>0);
  for (const answer of [read, await archive("/v1/unknown",ask), await contract("/unknown",ask),
    await contract(SCRIPT,ask,"HEAD"), await contract(SCRIPT,ask,"POST"), await contract(SCRIPT,{...ask,host:"bark.invalid"})]) {
    for (const name of ["etag","vary","content-encoding"]) assert.equal(answer.headers[name],undefined);
    assert.ok(!/no-cache|max-age|public/.test(answer.headers["cache-control"] ?? ""));
  }
  assert.equal((await contract(SCRIPT,ask,"HEAD")).status,404);
  assert.equal((await contract(SCRIPT,ask,"POST")).status,404);
  assert.equal((await contract(SCRIPT,{...ask,host:"bark.invalid"})).status,404);
});

test("the script and stylesheet answer every negotiation like a plain reference", async t => {
  testProfile(t);
  const get = await listen(t, await contractServer());
  // Written as a table, not as a parser: what each spelling means.
  const encodings: [string | undefined, boolean][] = [[undefined,false],["",false],["identity",false],["br",false],["*",false],
    ["gzip",true],["GZIP",true],["gzip, deflate, br, zstd",true],["br;q=1.0, gzip;q=0.8, *;q=0.1",true],["deflate , gzip ; q=0.001",true],["gzip;q=1.000",true],
    ["gzip;q=0",false],["gzip;q=0.000, br",false],["gzip;q=2",false],["gzip;q=-1",false],["gzip;q=x",false],["gzip;q=",false],["gzip;q=1;x=1",false],
    ["xgzip",false],["gzip2, br",false],["not gzip",false]];
  const files = [[SCRIPT,"text/javascript",disk("../ui.js")],[STYLE,"text/css",disk("../../style.css")]] as const;
  const tags = new Map<string,string>();
  for (const [path] of files) for (const encoding of ["identity","gzip"]) tags.set(path+encoding,(await get(path,{"accept-encoding":encoding})).headers.etag!);
  assert.equal(new Set(tags.values()).size,4,"each file and each encoding has its own tag");
  for (const tag of tags.values()) assert.match(tag,/^"[\w-]{43}"$/);

  let seed = 20261226, unchanged = 0;
  const pick = <T>(items: readonly T[]) => { seed = (Math.imul(seed,1103515245)+12345)>>>0; return items[(seed>>>8)%items.length]; };
  for (let i = 0; i < 400; i++) {
    const [path,type,bytes] = pick(files), [encoding,zip] = pick(encodings);
    const own = tags.get(path+(zip ? "gzip" : "identity"))!;
    const others = [...tags.values()].filter(tag=>tag!==own);
    const [condition,same] = pick<[string | undefined, boolean]>([[undefined,false],["",false],["*",true],[own,true],["W/"+own,true],
      [others.join(", "),false],[others[0]+" , "+own,true],[own.slice(1,-1),false],[own.slice(0,-2)+'"',false],['"x"',false]]);
    const answer = await get(path,{...(encoding===undefined ? {} : {"accept-encoding":encoding}),...(condition===undefined ? {} : {"if-none-match":condition})});
    const label = JSON.stringify([path,encoding,condition]);
    assert.equal(answer.status,same ? 304 : 200,label);
    assert.deepEqual(chosen(answer.headers),{"content-type":type,"cache-control":"no-cache",etag:own,vary:"Accept-Encoding",...SECURITY,
      ...(zip && !same ? {"content-encoding":"gzip"} : {})},label);
    if (same) { unchanged++; assert.equal(answer.body.length,0,label); }
    else assert.ok((zip ? gunzipSync(answer.body) : answer.body).equals(bytes),label);
  }
  assert.ok(unchanged>50 && unchanged<350);
});

test("the starting text claims no data, evidence state or safety and gives way to the script", () => {
  const html = disk("../../index.html").toString();
  const root = html.slice(html.indexOf('<div id="root">'),html.indexOf("<noscript>"));
  const text = root.replace(/<[^>]*>|&nbsp;/g," ").replace(/\s+/g," ").trim();
  assert.equal(text,"✦ Bark Night Orchard Loading the workspace. This is taking longer than usual. If this text stays, reload the page.");
  assert.doesNotMatch(root,/aria-live|data-|<(?:h\d|table|a|button|input|script|style)\b|style=/);
});
