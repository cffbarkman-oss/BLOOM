/**
 * Which wire format is this transaction in?
 *
 * Solana has three: legacy (no version byte), v0 (0x80 in the message, address lookup tables) and
 * v1 (0x81, signatures at the end, configuration in a header mask, inline addresses). The version
 * byte lives in the **message**, not at the start of the transaction: the transaction begins with a
 * compact-u16 signature count and the signatures.
 *
 * This exists because a decoder that assumes v0 silently mis-parses a v1 transaction rather than
 * refusing it, and "decoded garbage" is worse than "cannot decode this yet".
 */

export type TransactionVersion = "legacy" | 0 | 1;

export type VersionDetection =
  | { version: TransactionVersion; messageOffset: number }
  | { version: "unknown"; reason: string };

/** Reads a compact-u16 (Solana's variable-length integer). */
function readCompactU16(bytes: Uint8Array, offset: number): { value: number; next: number } | null {
  let value = 0;
  let shift = 0;
  let index = offset;
  for (;;) {
    if (index >= bytes.length) return null;
    const byte = bytes[index]!;
    value |= (byte & 0x7f) << shift;
    index += 1;
    if ((byte & 0x80) === 0) return { value, next: index };
    shift += 7;
    if (shift > 14) return null;
  }
}

/**
 * Locates the message and reports its version.
 *
 * Returns "unknown" with a reason for anything it cannot parse, including a truncated buffer. It
 * never guesses: the caller decides whether an unknown version is a skip or a hard failure.
 */
export function detectTransactionVersion(transaction: Uint8Array): VersionDetection {
  // v1 is the odd one out: it begins with the version byte itself, not a signature count, because
  // signatures move to the end. Reading it as a compact-u16 count yields 129 and a bogus offset -
  // which is exactly what the first live measurement showed.
  if (transaction.length > 0 && transaction[0] === 0x81) {
    return { version: 1, messageOffset: 0 };
  }
  const count = readCompactU16(transaction, 0);
  if (count === null) return { version: "unknown", reason: "signature count is not a compact-u16" };

  const messageOffset = count.next + count.value * 64;
  if (messageOffset >= transaction.length) {
    return { version: "unknown", reason: "transaction ends before its message begins" };
  }

  const first = transaction[messageOffset]!;
  if ((first & 0x80) === 0) {
    // a legacy message begins with num_required_signatures, which is always below 0x80
    return { version: "legacy", messageOffset };
  }
  const version = first & 0x7f;
  if (version === 0) return { version: 0, messageOffset };
  if (version === 1) return { version: 1, messageOffset };
  return { version: "unknown", reason: "unsupported message version " + version };
}

/** True when this transaction uses a format the decoder supports. */
export function isSupportedVersion(transaction: Uint8Array): boolean {
  const detected = detectTransactionVersion(transaction);
  return detected.version !== "unknown" && detected.version !== 1;
}
