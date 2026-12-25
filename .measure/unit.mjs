import {globSync} from "node:fs"; import {spawnSync} from "node:child_process"; import {readFileSync} from "node:fs";
const words=JSON.parse(readFileSync("package.json","utf8")).scripts.test.split(/\s+/); const i=words.indexOf("node",2);
const files=[...new Set(words.slice(i+1).filter(w=>/\.m?js$/.test(w)).flatMap(p=>globSync(p)))];
const r=spawnSync("node",["scripts/with-tmpdir.mjs","node","--test","--test-reporter=./.measure/filetime.mjs","--test-reporter-destination=stdout","--test-concurrency=4","--test-shard="+process.argv[2],...files],{stdio:"inherit"}); process.exit(r.status??1);
