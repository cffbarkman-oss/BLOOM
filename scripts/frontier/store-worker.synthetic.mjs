import { once } from "node:events";
import { transact } from "./store-durability.synthetic.mjs";

const [dir, id, size, crash] = process.argv.slice(2);
let first = true;
const result = await transact(dir, Number(id), Number(size), async phase => {
  if (phase === "read" && first) {
    first = false;
    const release = once(process, "message");
    process.send("ready");
    await release;
  }
  if (phase === crash) {
    process.send(phase);
    await once(process, "disconnect");
    throw Error("parent lost before injected crash");
  }
});
process.send(result);
process.disconnect();
