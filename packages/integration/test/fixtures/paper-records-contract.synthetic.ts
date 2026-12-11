/** Isolated record journal for in-process HTTP contract tests, never a live account. */
import * as pnl from "@bark/pnl";
import { PaperRecords, exportPaperRecords, paperRecordsPerformance } from "@bark/paper";
import { InMemoryIdempotencyStore, type PaperRecordsOptions } from "@bark/server";

export const paperBinding = { creatorId: "synthetic-paper-creator", canWrite: true } as const;
export type PaperBinding = NonNullable<ReturnType<PaperRecordsOptions["bind"]>>;

export function paperRecordsFixture(now: number) {
  const records = new PaperRecords(42);
  const old = records.createAccount(paperBinding.creatorId, now * 1000 - 10_000);
  const order = records.createOrder({
    mode: "paper", simulator: "reference-naive", accountId: old.id,
    kind: "market", side: "buy", baseAssetId: "synthetic-paper-asset",
    baseUnits: 9007199254740993123n, quoteRequestId: "synthetic-paper-quote",
    createdAtMs: old.openedAtMs + 1, limitQuoteUnits: null,
  });
  records.simulate(old.id, order.id, { status: "observed", value: {
    mode: "paper", accountId: old.id, orderId: order.id,
    requestId: order.quoteRequestId, baseAssetId: order.baseAssetId,
    side: order.side, baseUnits: order.baseUnits,
    allInQuoteUnits: 123n, quotedAtMs: old.openedAtMs + 2,
  } });
  const { account } = records.reset(old.id, now * 1000 - 5000);
  const current = records.createOrder({
    mode: "paper", simulator: "reference-naive", accountId: account.id,
    kind: "limit", side: "buy", baseAssetId: "synthetic-paper-asset",
    baseUnits: 9007199254740993123n, quoteRequestId: "synthetic-paper-limit",
    createdAtMs: account.openedAtMs + 1, limitQuoteUnits: 321n,
  });
  return { synthetic: true as const, records, account, old, current,
    options(credentialId: string, binding: PaperBinding | null = paperBinding): PaperRecordsOptions {
      return { synthetic: true, records, bind: id => id === credentialId ? binding : null,
        idempotency: new InMemoryIdempotencyStore(),
        exportRecords: (accountId, format) => exportPaperRecords(records, accountId, format),
        report: accountId => {
          const snapshot = records.snapshot(accountId);
          return paperRecordsPerformance(records, accountId, {
            startsAtMs: snapshot.account.openedAtMs,
            endsAtMs: snapshot.status === "retired" ? snapshot.receipts.at(-1)!.atMs : now * 1000,
            marks: { status: "unknown" }, startingEquity: { status: "unknown" },
            endingEquity: { status: "unknown" }, externalFlows: { status: "unknown" },
          }, pnl);
        },
      };
    },
  };
}
