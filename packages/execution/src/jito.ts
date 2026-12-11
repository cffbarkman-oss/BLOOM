/**
 * Jito tips, as observed and as documented.
 *
 * A Jito bundle pays a tip with a plain System Program transfer to one of Jito's tip accounts. Four
 * of the eight documented accounts received tips in the sample that produced this file; only those
 * four are marked observed, the rest are documented and unverified here.
 */

export interface TipAccount {
  address: string;
  observed: boolean;
}

export const JITO_TIP_ACCOUNTS: TipAccount[] = [
  { address: "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5", observed: true },
  { address: "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe", observed: true },
  { address: "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY", observed: true },
  { address: "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49", observed: true },
  { address: "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh", observed: false },
  { address: "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt", observed: false },
  { address: "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL", observed: false },
  { address: "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT", observed: false },
];

const TIP_SET = new Set(JITO_TIP_ACCOUNTS.map((account) => account.address));

export function isJitoTipAccount(address: string): boolean {
  return TIP_SET.has(address);
}

export interface TipSummary {
  count: number;
  minLamports: number;
  medianLamports: number;
  maxLamports: number;
}

/** Median of an even-sized sample is the mean of the middle pair, stated rather than rounded silently. */
export function summarizeTips(lamports: number[]): TipSummary | null {
  const values = lamports.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (values.length === 0) return null;
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 === 1 ? (values[mid] as number) : ((values[mid - 1] as number) + (values[mid] as number)) / 2;
  return { count: values.length, minLamports: values[0] as number, medianLamports: median, maxLamports: values[values.length - 1] as number };
}
