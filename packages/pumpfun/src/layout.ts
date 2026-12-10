import { createHash } from "node:crypto";

/** Byte evidence only; does not establish ABI identity or economic meaning. */
export interface UnknownTail {
  readonly length: number;
  readonly sha256: string;
}

export function describeUnknownTail(data: Uint8Array): UnknownTail {
  return { length: data.length, sha256: createHash("sha256").update(data).digest("hex") };
}

/** Exact-prefix decodes retain their existing shape; unqualified extensions are explicit. */
export interface ExtendedLayout {
  readonly layout?: "extended-unknown";
  readonly unknownTail?: UnknownTail;
}

export function extensionMetadata(data: Uint8Array): ExtendedLayout {
  return data.length === 0 ? {} : {
    layout: "extended-unknown",
    unknownTail: describeUnknownTail(data),
  };
}
