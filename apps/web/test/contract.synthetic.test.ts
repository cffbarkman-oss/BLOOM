import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readScreen, type ContractPage } from "../src/contract-reads.js";
import { contractServer } from "../src/preview.js";
import { titles } from "../src/screens.js";

test("every release page uses its published GET and rejects changed responses or provenance", async t=>{
  const previous=process.env.BARK_FRONTIER_PROFILE;
  process.env.BARK_FRONTIER_PROFILE="test";
  t.after(()=>{if(previous===undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE=previous;});
  const server=await contractServer();
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const address=server.address();
  assert.ok(address && typeof address!=="string");
  const origin="http://127.0.0.1:"+address.port;
  const paths=JSON.parse(readFileSync(new URL("../../../../docs/openapi.json",import.meta.url),"utf8")).paths;
  const expected=["register","studio","project","review","activity","lifecycle","claims","account","community","support",
    "market","terminal","intelligence","watchlist","social","profile","moderation","paper","practice","listing","embed"] as const;
  assert.deepEqual(new Set(expected),new Set(Object.keys(titles).filter(key=>key!=="reference")));
  const seen=new Set<string>();
  for (const [i,page] of expected.entries()) {
    const id=(i<10 ? "R1-" : "R2-")+String(i<10 ? i+1 : i-9).padStart(2,"0");
    const run=(transport:typeof fetch)=>readScreen(page as ContractPage,origin,"fresh","synthetic-project",new AbortController().signal,transport);
    let successfulRead:Response;
    const view=await run(async (url,init)=>{
      assert.equal(init?.method,"GET");
      const path=new URL(String(url)).pathname.replace("synthetic-project","{projectId}").replace("synthetic-other","{principalId}");
      assert.ok(paths[path].get.operationId);
      seen.add(path);
      // The contract harness has an explicit fictional partner binding. The ordinary preview has none.
      const headers=new Headers(init.headers);
      if(page==="embed") headers.set("origin","https://synthetic-partner.invalid");
      successfulRead=await fetch(url,{...init,headers});
      return successfulRead;
    });
    assert.equal(view.screen,id);
    assert.equal(view.action,"blocked");
    assert.equal(view.synthetic,true);
    function withBody(body:unknown):typeof fetch {
      const bytes=JSON.stringify(body);
      const headers=new Headers(successfulRead.headers);
      headers.set("x-bark-content-sha256",createHash("sha256").update(bytes).digest("hex"));
      return async ()=>new Response(bytes,{headers});
    }
    assert.deepEqual(await run(withBody(view)),view);
    for(const changed of [{...view,action:"submit"},{...view,synthetic:false},{...view,data:{unexpected:true}}]) {
      await assert.rejects(run(withBody(changed)),{code:"invalid-response"});
    }
    const write=await fetch(successfulRead!.url,{method:"POST",body:"{}"});
    assert.equal(write.status,404);
    for (const [name,value] of [["x-bark-profile","devnet"],["x-bark-view-id","another-view"],
      ["x-bark-content-sha256","changed"],["x-bark-scenario","empty"],["x-bark-synthetic","false"]] as const) {
      await assert.rejects(run(async (url,init)=>{
        const response=await fetch(url,init);
        const headers=new Headers(response.headers);
        headers.set(name,value);
        return new Response(await response.arrayBuffer(),{status:response.status,headers});
      }),{code:"transport-failure"});
    }
  }
  assert.deepEqual(seen,new Set(Object.keys(paths).filter(path=>path.startsWith("/v1/views/r"))));
});

test("the contract preview refuses all non-test profiles before opening its listener",async ()=>{
  const {spawnSync}=await import("node:child_process");
  const entry=new URL("../src/preview.js",import.meta.url).href;
  for(const profile of ["localnet","devnet","production","unknown"]){
    const run=spawnSync(process.execPath,["--input-type=module","-e",
      'const {contractServer}=await import('+JSON.stringify(entry)+'); await contractServer();'],
      {env:{...process.env,BARK_FRONTIER_PROFILE:profile},encoding:"utf8"});
    assert.equal(run.status,1);
    assert.match(run.stderr,/OwnerDecisionPending/);
  }
});
