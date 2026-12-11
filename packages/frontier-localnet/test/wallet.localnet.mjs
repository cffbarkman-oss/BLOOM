// Test-only Wallet Standard features used by F9. The UI decision consumes
// a separately displayed request exactly once, even on denial.
import { signer } from "@bark/frontier-localnet/test";
import { decodeBase58 } from "@bark/solana";
import { digest } from "../../frontier-wallet/dist/src/proof.js";

export function scriptedWallet() {
  const key = signer();
  const chain = "solana:localnet";
  const account = Object.freeze({ address: key.publicKey, publicKey: decodeBase58(key.publicKey),
    chains: [chain], features: ["solana:signTransaction"] });
  let connected = false, pending, prompts = 0, signs = 0;
  const listeners = new Set();
  const wallet = {
    version: "1.0.0", name: "Bark localnet test wallet", icon: "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64"),
    chains: [chain], get accounts() { return connected ? [account] : []; },
    features: {
      "standard:connect": { version: "1.0.0", async connect() {
        connected = true;
        return { accounts: wallet.accounts };
      } },
      "standard:disconnect": { version: "1.0.0", async disconnect() {
        connected = false;
        pending = undefined;
        for (const listener of listeners) listener({ accounts: [] });
      } },
      "standard:events": { version: "1.0.0", on(event, listener) {
        if (event !== "change") throw Error("Unsupported event");
        listeners.add(listener);
        return () => listeners.delete(listener);
      } },
      "solana:signTransaction": { version: "1.0.0", supportedTransactionVersions: ["legacy"],
        async signTransaction(...inputs) {
          const review = pending;
          pending = undefined;
          prompts++;
          const [input] = inputs;
          if (!connected || inputs.length !== 1 || input.account !== account || input.chain !== chain
              || !review || review.choice !== "approve") throw Error("Approval unavailable");
          const wire = Buffer.from(input.transaction);
          const message = wire.subarray(65);
          if (wire[0] !== 1 || wire.subarray(1, 65).some(Boolean)
              || review.store.read().reviewHash !== digest(JSON.stringify(review.summary))
              || digest(message) !== review.summary.messageDigest) throw Error("Displayed message changed");
          key.sign(message).copy(wire, 1);
          signs++;
          return [{ signedTransaction: wire }];
        } },
    },
  };
  return { wallet, account, counts: () => ({ prompts, signs }),
    login(session, expiresAt) {
      const challenge = Buffer.from(session.connect(account.address, expiresAt));
      const domain = Buffer.from("Bark synthetic wallet login\n");
      if (!connected || !challenge.subarray(0, domain.length).equals(domain)) throw Error("Login proof refused");
      return session.complete(challenge, key.sign(challenge)).scope;
    },
    display(store, summary, choice) {
      pending = { store, summary: Object.freeze({ ...summary }), choice };
    },
  };
}
