// Only loaded by the opt-in CLI snapshot run. All provider reads stay offline;
// live-only commands exercise explicit synthetic missing-data/error responses.
const fixture = {
  synthetic: true,
  rpc: { getTransaction: null, getAccountInfo: { value: null }, getSignaturesForAddress: [] },
  risk: { code: 1, result: {} },
  quote: { error: "synthetic quote unavailable" },
};
const RealDate = Date;
const fixed = RealDate.parse("2026-12-04T12:00:00.000Z");
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length === 0 ? [fixed] : args)); }
  static now() { return fixed; }
};
globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  if (url.hostname === "rpc.synthetic.invalid") {
    const request = JSON.parse(init.body);
    if (!Object.hasOwn(fixture.rpc, request.method)) throw new Error("unexpected synthetic RPC read");
    return Response.json({ synthetic: true, jsonrpc: "2.0", id: request.id, result: fixture.rpc[request.method] });
  }
  if (url.hostname === "api.gopluslabs.io") return Response.json(fixture.risk);
  if (url.hostname === "api.jup.ag") return Response.json(fixture.quote, { status: 400 });
  throw new Error("unexpected network read in synthetic CLI snapshot");
};
globalThis.WebSocket = class {
  send() {}
  close() {}
};

// Invoked as a launcher for each child (also usable as a clock preload in the
// harness parent). Pin only telemetry correlation context using its public
// scoping helper; leave the platform's cryptographic randomness untouched.
const { fileURLToPath, pathToFileURL } = await import("node:url");
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.argv.splice(1, 1);
  const { withRequestId } = await import("@bark/telemetry");
  await withRequestId("req-" + "0".repeat(24), () => import(pathToFileURL(process.argv[1]).href));
}
