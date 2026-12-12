/** Pure parse-only dynamic import controls; never evaluates any module. */
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';import {join,resolve} from 'node:path';
const root=resolve(process.argv[2]),{moduleClosure}=await import(pathToFileURL(join(root,'engineering/ae-pilot/tasks/route-closure/closure.mjs')));
const failures=[];
for(const [name,commentEnd] of [['LF','\n'],['CR','\r'],['CRLF','\r\n'],['LS','\u2028'],['PS','\u2029']]){
 let rejected=false,result=null;
 try{result=await moduleClosure({origin:'http://127.0.0.1:12345',entries:['/app.js'],load:async path=>({status:200,type:'text/javascript',source:"import// synthetic comment"+commentEnd+"('./unserved.mjs')"})});}
 catch(e){assert.match(e.message,/DYNAMIC_IMPORT_UNSUPPORTED/);rejected=true;}
 console.log(JSON.stringify({name,rejected,moduleCount:result?.moduleCount??null,evaluated:result?.evaluated??false}));
 if(!rejected)failures.push(name+' dynamic import silently omitted');
}
console.log(JSON.stringify({scope:'PURE_PARSER_NO_REQUEST_NO_EVALUATION',failures}));
assert.deepEqual(failures,[]);
