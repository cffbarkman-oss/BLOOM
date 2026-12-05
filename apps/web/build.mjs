import { build } from "esbuild-wasm";
import { fileURLToPath } from "node:url";
await build({ absWorkingDir: fileURLToPath(new URL(".", import.meta.url)), entryPoints:["src/client.tsx"],
  outfile:"dist/ui.js", bundle:true, format:"esm", minify:true, define:{"process.env.NODE_ENV":'"production"'} });
