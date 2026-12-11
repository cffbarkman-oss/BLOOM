import { createHash } from "node:crypto";

/** Identity of unrecognised bytes after the complete decoded prefix. */
export interface UnknownTail {
  readonly length: number;
  readonly sha256: string;
}

export type LayoutEvidence<Known extends string> =
  | { layout: Known; unknownTail?: never }
  | { layout: "extended-unknown"; unknownTail: UnknownTail };

/** A suffix is raw evidence only; this establishes no fee or tax semantics. */
export function describeLayout<Known extends string>(known: Known, trailing: Uint8Array): LayoutEvidence<Known> {
  if (trailing.length === 0) return { layout: known };
  return {
    layout: "extended-unknown",
    unknownTail: {
      length: trailing.length,
      sha256: createHash("sha256").update(trailing).digest("hex"),
    },
  };
}
