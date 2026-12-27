/** Server-sent event framing. Pure: decoded text goes in and frames come out, with no timer or network.
 *
 * It keeps one unfinished frame in memory, never longer than the caller's limit. */

export interface SseFrame {
  readonly event: string;
  /** Undefined when the frame only moved the id, like a heartbeat. */
  readonly data: string | undefined;
  /** The last id seen on this connection; a frame without one repeats it. */
  readonly id: string | undefined;
}

export interface SseFramer {
  /** False: a frame is over the limit, so the caller must drop the connection and this framer. */
  push(text: string): boolean;
  /** The last valid `retry:` value, in milliseconds. */
  retryMs(): number | undefined;
}

/** `deliver` runs inside `push`, once per finished frame. The limit counts characters without line ends. */
export function createSseFramer(deliver: (frame: SseFrame) => void, maxFrameLength: number): SseFramer {
  let tail = "", afterCr = false, size = 0;
  let event = "", data: string | undefined, id: string | undefined, moved = false, retry: number | undefined;
  const line = (text: string): void => {
    if (text === "") {
      const frame = data !== undefined ? { event: event || "message", data, id }
        : moved ? { event: "", data: undefined, id } : undefined;
      event = ""; data = undefined; moved = false; size = 0;
      if (frame !== undefined) deliver(frame);
      return;
    }
    const colon = text.indexOf(":");
    if (colon === 0) return;                          // comment
    const field = colon === -1 ? text + ":" : text.slice(0, colon + 1);
    const raw = colon === -1 ? "" : text.slice(colon + 1);
    const value = raw.startsWith(" ") ? raw.slice(1) : raw;
    if (field === "data:") data = data === undefined ? value : data + "\n" + value;
    else if (field === "event:") event = value;
    else if (field === "id:" && !value.includes("\0")) { id = value; moved = true; }
    else if (field === "retry:" && /^[0-9]{1,9}$/.test(value)) retry = Number(value);
  };
  return {
    push(text) {
      if (text === "") return true;
      // A CR already ended its line; the LF of a split CRLF must not end another.
      const chunk = afterCr && text.startsWith("\n") ? text.slice(1) : text;
      afterCr = text.endsWith("\r");
      const lines = (tail + chunk).split(/\r\n|\n|\r/);
      tail = lines.pop()!;
      for (const one of lines) {
        size += one.length;
        if (size > maxFrameLength) return false;
        line(one);
      }
      return size + tail.length <= maxFrameLength;
    },
    retryMs: () => retry,
  };
}
