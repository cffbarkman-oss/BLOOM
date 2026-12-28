// Pure startup option parsing: no store, scheduler, credentials or server.
// Every refusal is a plain Error; the launcher prints its message and exits 2.
export function parseServeArgs(argv) {
  // An object, a number or a Set has no length, so the loop below would never run.
  // The caller would silently get the defaults.
  if (!Array.isArray(argv)) throw new Error("startup arguments must be an array of strings");
  const valueFlags = new Set(["--port", "--data", "--interval", "--fetcher"]);
  const values = new Map();
  let selfTest = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--venues" || flag === "--venues-max-age") {
      throw new Error("venue snapshots unsupported without page registrations; this launcher does not accept --venues or --venues-max-age");
    }
    if (flag === "--self-test") {
      if (selfTest) throw new Error("duplicate --self-test");
      selfTest = true;
      continue;
    }
    if (!valueFlags.has(flag)) throw new Error("unknown startup flag or unexpected positional argument");
    if (values.has(flag)) throw new Error("duplicate " + flag);
    const value = argv[i + 1];
    // A boxed string would pass every later check and be returned as an object.
    if (typeof value !== "string" || value.trim().length === 0 || value.startsWith("--")) {
      throw new Error(flag + " requires a value");
    }
    values.set(flag, value);
    i += 1;
  }
  const integer = (flag, fallback, min, max) => {
    const value = values.get(flag) ?? fallback;
    const parsed = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      throw new Error(flag + " must be an integer in " + min + ".." + max);
    }
    return parsed;
  };
  return {
    selfTest,
    // Port 0 explicitly requests the OS-assigned ephemeral port.
    port: integer("--port", "8080", 0, 65535),
    dataDir: values.get("--data") ?? ".bark-data",
    intervalMs: integer("--interval", "3000", 1, 2147483647),
    fetcherPath: values.get("--fetcher") ?? null,
  };
}
