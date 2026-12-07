import { describe, expect, test } from "bun:test";
import { createRouteSender } from "../src/route-sender.ts";
import {
  enrichPerson,
  enrichCombined,
  enrichCompany,
  autocompleteCompanies,
  CLEARBIT_PERSON_ROLE,
  CLEARBIT_COMPANY_ROLE,
  CLEARBIT_AUTOCOMPLETE_ROLE,
  type ClearbitRole,
} from "../src/outbound.ts";

const CTX = { baseUrl: "https://gw.example.test", projectSlug: "proj", extensionSlug: "clearbit-enrichment", pluginToken: "tok-plugin-abc" };

function fakeFetch(reply: { ok?: boolean; status?: number; body: unknown }) {
  const calls: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
  const f = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    calls.push({ url, init });
    return { ok: reply.ok ?? true, status: reply.status ?? 200, text: async () => (typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body)) };
  };
  return { f, calls };
}
const ok = (body: string) => ({ body: { data: { status: 200, headers: {}, body, bodyEncoding: "utf8" } } });

type Case = { role: ClearbitRole; run: (s: ReturnType<typeof createRouteSender>) => Promise<unknown>; path: string; reply: string };
const CASES: Case[] = [
  { role: CLEARBIT_PERSON_ROLE, run: (s) => enrichPerson("a@b.co", s), path: "/v2/people/find?email=a%40b.co", reply: '{"id":"p1"}' },
  { role: CLEARBIT_PERSON_ROLE, run: (s) => enrichCombined("a@b.co", s), path: "/v2/combined/find?email=a%40b.co", reply: '{"person":{}}' },
  { role: CLEARBIT_COMPANY_ROLE, run: (s) => enrichCompany("acme.com", s), path: "/v2/companies/find?domain=acme.com", reply: '{"name":"Acme"}' },
  { role: CLEARBIT_AUTOCOMPLETE_ROLE, run: (s) => autocompleteCompanies("acme", s), path: "/v1/companies/suggest?name=acme", reply: '[{"name":"Acme"}]' },
];

describe("createRouteSender, one sender per role", () => {
  test.each(CASES)("$role sends a path only to its own credential route ($path)", async ({ role, run, path, reply }) => {
    const { f, calls } = fakeFetch(ok(reply));
    await run(createRouteSender(CTX, role, f));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`https://gw.example.test/@proj/extensions/clearbit-enrichment/credentials/${role}/send`);
    expect(calls[0]!.init.headers.authorization).toBe("Bearer tok-plugin-abc");
    const sent = JSON.parse(calls[0]!.init.body);
    expect(sent.path).toBe(path);
    expect(sent.method).toBe("GET");
    expect(sent).not.toHaveProperty("url");
    expect(sent).not.toHaveProperty("host");
    expect(sent.path.includes("://")).toBe(false);
    expect(JSON.stringify(sent).toLowerCase()).not.toContain("clearbit.com");
    expect(JSON.stringify(sent.headers ?? {}).toLowerCase()).not.toContain("authorization");
  });

  test.each(["https://evil.test/v2/people/find", "//evil.test/x", "v2/people/find", "/a/../b", "/a/./b", "/a\\b", "/a\nb", ""])("refuses target %j before any call", async (target) => {
    const { f, calls } = fakeFetch({ body: {} });
    await expect(createRouteSender(CTX, CLEARBIT_PERSON_ROLE, f).send(CLEARBIT_PERSON_ROLE, { method: "GET", url: target })).rejects.toMatchObject({ code: "CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE" });
    expect(calls).toHaveLength(0);
  });

  test("a sender bound to one role refuses another role, so a route cannot reach another origin's credential", async () => {
    const { f, calls } = fakeFetch(ok("{}"));
    await expect(enrichCompany("acme.com", createRouteSender(CTX, CLEARBIT_PERSON_ROLE, f))).rejects.toMatchObject({ code: "CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE" });
    await expect(autocompleteCompanies("acme", createRouteSender(CTX, CLEARBIT_COMPANY_ROLE, f))).rejects.toMatchObject({ code: "CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE" });
    expect(calls).toHaveLength(0);
  });

  test("an unknown bound role is refused at construction", () => {
    expect(() => createRouteSender(CTX, "clearbit-api" as never)).toThrow();
  });

  test("a platform refusal carries its code only, not its message", async () => {
    const { f } = fakeFetch({ ok: false, status: 403, body: { error: { code: "K9O_DESTINATION_REFUSED", message: "leaks tok-plugin-abc" } } });
    const err = await createRouteSender(CTX, CLEARBIT_PERSON_ROLE, f).send(CLEARBIT_PERSON_ROLE, { method: "GET", url: "/v2/people/find?email=x" }).catch((e) => e);
    expect(err.code).toBe("CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE");
    expect(err.message).toContain("K9O_DESTINATION_REFUSED");
    expect(err.message).not.toContain("tok-plugin-abc");
  });

  test("a base64 reply is decoded", async () => {
    const { f } = fakeFetch({ body: { data: { status: 200, headers: {}, body: Buffer.from('{"id":"p1"}').toString("base64"), bodyEncoding: "base64" } } });
    expect(await enrichPerson("a@b.co", createRouteSender(CTX, CLEARBIT_PERSON_ROLE, f))).toEqual({ status: "completed", data: { id: "p1" } });
  });
});
