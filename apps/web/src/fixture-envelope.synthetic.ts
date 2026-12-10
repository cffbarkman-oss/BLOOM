type Profile = "test" | "localnet" | "devnet";

export interface FixtureEnvelope {
  synthetic: true;
  profile: Profile;
  fixtureId: string;
  contentHash: string;
  data: unknown;
}

export function fixtureId(url: URL): string {
  return "r2.synthetic" + url.pathname + url.search;
}

export async function fixtureEnvelope(url: URL, profile: Profile, value: unknown): Promise<FixtureEnvelope> {
  const json = JSON.stringify(value, (_, item: unknown) => typeof item === "bigint" ? item.toString() : item);
  return { synthetic: true, profile, fixtureId: fixtureId(url), contentHash: await digest(json), data: JSON.parse(json) };
}

async function digest(json: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function unwrapFixture(response: Response, url: URL, observed?: (body: FixtureEnvelope) => void) {
  if (!response.ok) return response;
  const body = await response.json();
  if (response.headers.get("x-bark-synthetic") !== "true" || body?.synthetic !== true ||
      !["test","localnet","devnet"].includes(body.profile) || body.fixtureId !== fixtureId(url) ||
      !Object.hasOwn(body, "data") || body.contentHash !== await digest(JSON.stringify(body.data))) {
    throw Error("Source qualification missing");
  }
  observed?.(body);
  return new Response(JSON.stringify(body.data), {status: response.status, headers: response.headers});
}
