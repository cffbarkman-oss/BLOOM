/** A data log and its active runtime invocation, if the supplied trace establishes one. */
export interface ProgramDataLine {
  encoded: string;
  programId: string | null;
}

const DATA_PREFIX = "Program data: ";
const INVOKE = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) invoke \[([1-9]\d*)\]$/;
const EXIT = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) (?:success|failed: .*)$/;
const CONTROL = /^Program (?!log: |data: |return: )\S+ (?:invoke|success|failed)\b/;

/**
 * False only for a line that none of the three patterns can match, so most log
 * lines skip them. All three need "Program " and a name without a space. After
 * that name comes " invoke", " success" or " failed", so the name ends at the
 * first space. Without a space the search starts at 0 and finds none of the words.
 */
function mayBeControl(line: string): boolean {
  if (!line.startsWith("Program ")) return false;
  const word = line.indexOf(" ", "Program ".length) + 1;
  return line.startsWith("invoke", word) || line.startsWith("success", word) || line.startsWith("failed", word);
}

/**
 * Track the active program, not every ancestor (including a caller into another
 * program). Missing/mismatched frames lose context until the next root invocation.
 *
 * This establishes contextual attribution within the supplied runtime trace;
 * it is not verification of the RPC provider or transaction authenticity.
 */
export function* programDataLines(logs: readonly string[]): IterableIterator<ProgramDataLine> {
  const stack: string[] = [];
  for (const line of logs) {
    if (line.startsWith(DATA_PREFIX)) {
      yield { encoded: line.slice(DATA_PREFIX.length), programId: stack.at(-1) ?? null };
      continue;
    }
    if (!mayBeControl(line) && line !== "Log truncated") continue;
    const enter = INVOKE.exec(line);
    if (enter !== null) {
      const program = enter[1]!;
      const depth = Number(enter[2]);
      if (depth === 1) {
        // A new root is an independent context, including after an incomplete trace.
        stack.length = 0;
        stack.push(program);
      } else if (depth === stack.length + 1) {
        stack.push(program);
      } else {
        stack.length = 0;
      }
      continue;
    }
    const exit = EXIT.exec(line);
    if (exit !== null) {
      if (stack.at(-1) === exit[1]) stack.pop();
      else stack.length = 0;
      continue;
    }
    if (CONTROL.test(line) || line === "Log truncated") {
      // A malformed control line or explicit loss of trace is not evidence that
      // the previous program remains active.
      stack.length = 0;
    }
  }
}
