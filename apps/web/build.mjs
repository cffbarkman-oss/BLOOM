import { build } from "esbuild-wasm";
import { fileURLToPath } from "node:url";
await build({ absWorkingDir: fileURLToPath(new URL(".", import.meta.url)), entryPoints:{"ui":"src/client.tsx","archive.synthetic":"test/archive.synthetic.tsx"},
  outdir:"dist", bundle:true, format:"esm", minify:true, define:{"process.env.NODE_ENV":'"production"'} });
