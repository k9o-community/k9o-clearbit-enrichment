import { describe, expect, test } from "bun:test";
import {
  enrichPerson,
  enrichCompany,
  enrichCombined,
  autocompleteCompanies,
  refusingSender,
  CLEARBIT_PERSON_ROLE,
  CLEARBIT_COMPANY_ROLE,
  CLEARBIT_AUTOCOMPLETE_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "../src/outbound.ts";
import { ClearbitExtensionError, CLEARBIT_ERROR_CODE } from "../src/errors.ts";

type Call = { role: string; request: SenderRequest };

function fakeSender(
  res: Partial<SenderResponse>,
): { sender: AuthenticatedSender; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    sender: {
      async send(role, request) {
        calls.push({ role, request });
        return { status: 200, headers: {}, body: "{}", ...res };
      },
    },
  };
}

async function fail(p: Promise<unknown>): Promise<ClearbitExtensionError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ClearbitExtensionError);
    return e as ClearbitExtensionError;
  }
  throw new Error("expected rejection");
}

const PERSON = JSON.stringify({ id: "p1", name: { fullName: "Alex" } });

function expectCredentialFree(r: SenderRequest) {
  expect(r.url.includes("://")).toBe(false);
  expect(r.url.startsWith("/")).toBe(true);
  expect(r.headers).toEqual({ Accept: "application/json" });
  const names = Object.keys(r.headers ?? {}).map((h) => h.toLowerCase());
  expect(names).not.toContain("authorization");
  expect(names.some((n) => n.includes("api-key") || n.includes("signature"))).toBe(false);
  expect(r.body).toBeUndefined();
}

describe("request shape", () => {
  test("role constants", () => {
    expect([CLEARBIT_PERSON_ROLE, CLEARBIT_COMPANY_ROLE, CLEARBIT_AUTOCOMPLETE_ROLE]).toEqual(["clearbit-person", "clearbit-company", "clearbit-autocomplete"]);
  });

  test("enrichPerson: GET /v2/people/find?email=, normalised + encoded", async () => {
    const { sender, calls } = fakeSender({ body: PERSON });
    const out = await enrichPerson("  Alex+T@ACME.com ", sender);
    expect(out).toEqual({ status: "completed", data: JSON.parse(PERSON) });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.role).toBe("clearbit-person");
    expect(calls[0]!.request.method).toBe("GET");
    expect(calls[0]!.request.url).toBe("/v2/people/find?email=alex%2Bt%40acme.com");
    expectCredentialFree(calls[0]!.request);
  });

  test("enrichCompany: GET /v2/companies/find?domain=", async () => {
    const { sender, calls } = fakeSender({ body: '{"name":"Acme"}' });
    await enrichCompany("WWW.Acme.com/about", sender);
    expect(calls[0]!.request.method).toBe("GET");
    expect(calls[0]!.role).toBe("clearbit-company");
    expect(calls[0]!.request.url).toBe("/v2/companies/find?domain=acme.com");
    expectCredentialFree(calls[0]!.request);
  });

  test("enrichCombined: GET /v2/combined/find?email=", async () => {
    const { sender, calls } = fakeSender({ body: '{"person":{},"company":{}}' });
    await enrichCombined("a@b.co", sender);
    expect(calls[0]!.request.method).toBe("GET");
    expect(calls[0]!.role).toBe("clearbit-person");
    expect(calls[0]!.request.url).toBe("/v2/combined/find?email=a%40b.co");
    expectCredentialFree(calls[0]!.request);
  });

  test("autocompleteCompanies: GET /v1/companies/suggest?name=", async () => {
    const { sender, calls } = fakeSender({ body: '[{"name":"Acme"}]' });
    const out = await autocompleteCompanies("  Ac me ", sender);
    expect(out).toEqual([{ name: "Acme" }]);
    expect(calls[0]!.request.method).toBe("GET");
    expect(calls[0]!.role).toBe("clearbit-autocomplete");
    expect(calls[0]!.request.url).toBe("/v1/companies/suggest?name=Ac%20me");
    expectCredentialFree(calls[0]!.request);
  });
});

describe("validation rejects before any call", () => {
  test("bad email / domain / name", async () => {
    const { sender, calls } = fakeSender({});
    expect((await fail(enrichPerson("nope", sender))).code).toBe(CLEARBIT_ERROR_CODE.INVALID_EMAIL);
    expect((await fail(enrichCombined("a@b.com&k=1", sender))).code).toBe(CLEARBIT_ERROR_CODE.INVALID_EMAIL);
    expect((await fail(enrichCompany("acme.com?d=1", sender))).code).toBe(CLEARBIT_ERROR_CODE.INVALID_DOMAIN);
    expect((await fail(autocompleteCompanies("a", sender))).code).toBe(
      CLEARBIT_ERROR_CODE.AUTOCOMPLETE_NAME_TOO_SHORT,
    );
    expect(calls).toHaveLength(0);
  });
});

describe("response mapping", () => {
  test("202 -> pending with x-clearbit-id (case-insensitive)", async () => {
    const { sender } = fakeSender({ status: 202, headers: { "X-Clearbit-Id": "cb_9" } });
    expect(await enrichPerson("a@b.co", sender)).toEqual({ status: "pending", correlationId: "cb_9" });
  });

  test("202 without id -> synthetic async- correlation id", async () => {
    const { sender } = fakeSender({ status: 202 });
    const out = await enrichCombined("a@b.co", sender);
    expect(out.status).toBe("pending");
    expect((out as { correlationId: string }).correlationId.startsWith("async-")).toBe(true);
  });

  test("401 -> key invalid; 401 rate_limit_exceeded -> rate limited; 401 non-JSON -> key invalid", async () => {
    expect(
      (await fail(enrichPerson("a@b.co", fakeSender({ status: 401, body: '{"error":{"type":"unauthorized"}}' }).sender))).code,
    ).toBe(CLEARBIT_ERROR_CODE.API_KEY_INVALID);
    expect(
      (await fail(enrichPerson("a@b.co", fakeSender({ status: 401, body: '{"error":{"type":"rate_limit_exceeded"}}' }).sender))).code,
    ).toBe(CLEARBIT_ERROR_CODE.API_RATE_LIMITED);
    expect((await fail(enrichPerson("a@b.co", fakeSender({ status: 401, body: "<html>" }).sender))).code).toBe(
      CLEARBIT_ERROR_CODE.API_KEY_INVALID,
    );
  });

  test("429 -> rate limited", async () => {
    expect((await fail(enrichCompany("acme.com", fakeSender({ status: 429 }).sender))).code).toBe(
      CLEARBIT_ERROR_CODE.API_RATE_LIMITED,
    );
  });

  test("404 -> completed with empty data", async () => {
    expect(
      await enrichPerson("a@b.co", fakeSender({ status: 404, body: '{"error":{"type":"unknown_record"}}' }).sender),
    ).toEqual({ status: "completed", data: {} });
    expect(await enrichCompany("acme.com", fakeSender({ status: 404, body: "" }).sender)).toEqual({
      status: "completed",
      data: {},
    });
  });

  test("non-JSON / non-object 2xx -> upstream error", async () => {
    for (const body of ["<html>", "", "[1]", "null"]) {
      const e = await fail(enrichPerson("a@b.co", fakeSender({ status: 200, body }).sender));
      expect(e.code).toBe(CLEARBIT_ERROR_CODE.UPSTREAM_ERROR);
    }
  });

  test("autocomplete: 401 -> key invalid; non-JSON -> upstream error", async () => {
    expect((await fail(autocompleteCompanies("ac", fakeSender({ status: 401 }).sender))).code).toBe(
      CLEARBIT_ERROR_CODE.API_KEY_INVALID,
    );
    expect((await fail(autocompleteCompanies("ac", fakeSender({ status: 200, body: "<x" }).sender))).code).toBe(
      CLEARBIT_ERROR_CODE.UPSTREAM_ERROR,
    );
  });
});

describe("refusingSender (production default)", () => {
  test("rejects with CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE and makes no fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const want = "CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE";
      expect(CLEARBIT_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE).toBe(want);
      const direct = await fail(refusingSender.send(CLEARBIT_PERSON_ROLE, { method: "GET", url: "/v2/people/find" }));
      expect(direct.code).toBe(want);
      expect(direct.message).toContain("authenticated-send");
      expect((await fail(enrichPerson("a@b.co", refusingSender))).code).toBe(want);
      // Default argument is the refusing sender too.
      expect((await fail(enrichPerson("a@b.co"))).code).toBe(want);
      expect((await fail(enrichCompany("acme.com"))).code).toBe(want);
      expect((await fail(enrichCombined("a@b.co"))).code).toBe(want);
      expect((await fail(autocompleteCompanies("acme"))).code).toBe(want);
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
