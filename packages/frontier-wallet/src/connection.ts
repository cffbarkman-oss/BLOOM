import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { WalletSession } from "./session.js";
import type { Wallet } from "./gate.js";

interface ExternalWallet extends Wallet {
  features: Wallet["features"] & {
    "standard:connect"?: { connect(): Promise<{ accounts: Wallet["accounts"] }> };
    "standard:disconnect"?: { disconnect(): Promise<void> };
    "standard:events"?: { on(event: "change", listener: () => void): () => void };
  };
}

export function embeddedWallet(): never { return requireDecision(requireAssumption("DECISION-Q02-WALLET-PILOT").question); }

// User chooses both wallet instance and account. Any host change poisons
// this connection, including a change while the connect prompt is open.
export async function connectExternal(wallet: ExternalWallet, address: string, session: WalletSession) {
  const epoch = session.beginConnection();
  const connect = wallet.features["standard:connect"];
  const disconnect = wallet.features["standard:disconnect"];
  const events = wallet.features["standard:events"];
  if (!connect || !disconnect || !events) throw Error("Wallet lifecycle unavailable");
  let active = true;
  const invalidate = () => { active = false; epoch.invalidate(); };
  const unsubscribe = events.on("change", invalidate);
  try {
    const { accounts } = await connect.connect();
    const matches = accounts.filter(account => account.address === address);
    const account = matches[0];
    if (!active || matches.length !== 1 || !wallet.accounts.includes(account))
      throw Error("Wallet selection changed");
    epoch.select(wallet, account);
    return {
      selected() {
        if (!active || !session.selected(wallet, account) || !wallet.accounts.includes(account)) throw Error("Connection revoked");
        return { account, wallet };
      },
      async close() {
        invalidate();
        unsubscribe();
        await disconnect.disconnect();
      },
    };
  } catch {
    invalidate();
    unsubscribe();
    throw Error("Connection unavailable");
  }
}
