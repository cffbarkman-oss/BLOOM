/** Fixed transport errors only; never reflect injected provider or private record details. */
export class R2ReadError extends Error {
  override readonly name = "R2ReadError";
  constructor(readonly code: "not_found" | "not_implemented" | "unauthorized" | "bad_request" | "mode-mismatch") {
    super(code);
  }
}
