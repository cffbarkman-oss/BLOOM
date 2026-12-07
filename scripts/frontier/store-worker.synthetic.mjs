import { once } from "node:events";
import { acceptances, currentTerms } from "../../packages/frontier-fees/dist/test/fixtures.synthetic.js";
import { transact, recoverFees, feeTransaction } from "./store-durability.synthetic.mjs";

const [dir, id, size, crash] = process.argv.slice(2);
if (id === "fee-client") {
  const [args] = await once(process, "message");
  for (const grant of args.grants) {
    const terms = currentTerms(grant.review);
    acceptances.accept(grant.review.scope.account, terms, terms);
  }
  process.on("message", async ({ number, command, key, pause }) => {
    if (number === "release") { process.emit("fee-release"); return; }
    let paused = false;
    try {
      const result = command ? await feeTransaction(dir, args, command, async phase => {
        if (phase === pause && !paused) {
          paused = true;
          const release = once(process, "fee-release");
          process.send({ phase, number });
          await release;
        }
      }) : await (await recoverFees(dir, args)).store.replay(key);
      process.send({ number, result });
    } catch (error) {
      process.send({ number, refusal: error.message });
    }
  });
} else {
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
}
