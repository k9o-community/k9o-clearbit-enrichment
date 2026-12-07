import { describe, expect, test } from "bun:test";
import {
  handleEnrichPerson,
  handleEnrichCompany,
  handleEnrichCombined,
  handleAutocomplete,
  handleWebhook,
  type HandlerDeps,
} from "../src/handlers.ts";
import { normaliseAsyncDelivery } from "../src/webhook.ts";
import type { AuthenticatedSender, SenderRequest, SenderResponse } from "../src/outbound.ts";
import { CLEARBIT_ERROR_CODE } from "../src/errors.ts";
import { DEFAULT_SETTINGS, effectiveSettings } from "../src/settings.ts";

function harness(res: Partial<SenderResponse> = {}, rows: Record<string, unknown>[] = []) {
  const sent: SenderRequest[] = [];
  const upserts: Record<string, unknown>[] = [];
  const events: string[] = [];
  const sender: AuthenticatedSender = {
    async send(_role, request) {
      sent.push(request);
      return { status: 200, headers: {}, body: "{}", ...res };
    },
  };
  const deps: HandlerDeps = {
    sender,
    tables: {
      async query(_t, where) {
        return { rows: rows.filter((r) => Object.entries(where).every(([k, v]) => r[k] === v)) };
      },
      async upsert(_t, row) {
        upserts.push(row);
        return undefined;
      },
    },
    audit: {
      async emit(e) {
        events.push(e);
        return undefined;
      },
    },
  };
  return { deps, sent, upserts, events };
}

describe("enrich handlers", () => {
  test("person: fetches, caches and returns data; audit when enabled", async () => {
    const h = harness({ body: '{"id":"p1"}' });
    const out = await handleEnrichPerson({ email: "A@B.co" }, { ...h.deps, settings: { ...DEFAULT_SETTINGS, auditApiCallsEnabled: true } });
    expect(out).toEqual({ status: 200, body: { id: "p1" } });
    expect(h.sent[0]!.url).toBe("/v2/people/find?email=a%40b.co");
    expect(h.upserts[0]!["cache_key"]).toBe("person:a@b.co");
    expect(h.upserts[0]!["async_status"]).toBe("completed");
    expect(h.events).toEqual(["extension.clearbit-enrichment.enrichment.completed"]);
  });

  test("person: cache hit makes no call", async () => {
    const h = harness({}, [{ cache_key: "person:a@b.co", result: '{"cached":true}', async_status: "completed" }]);
    const out = await handleEnrichPerson({ email: "a@b.co" }, h.deps);
    expect(out).toEqual({ status: 200, body: { cached: true } });
    expect(h.sent).toHaveLength(0);
  });

  test("person: 202 stores pending row and returns 202", async () => {
    const h = harness({ status: 202, headers: { "x-clearbit-id": "c1" } });
    const out = await handleEnrichPerson({ email: "a@b.co" }, h.deps);
    expect(out.status).toBe(202);
    expect(h.upserts[0]!["async_status"]).toBe("pending");
    expect(h.upserts[0]!["correlation_id"]).toBe("c1");
  });

  test("person: 404 -> PERSON_NOT_FOUND; company 404 -> DOMAIN_NOT_FOUND", async () => {
    const h = harness({ status: 404 });
    await expect(handleEnrichPerson({ email: "a@b.co" }, h.deps)).rejects.toMatchObject({
      code: CLEARBIT_ERROR_CODE.PERSON_NOT_FOUND,
    });
    await expect(handleEnrichCompany({ domain: "acme.com" }, h.deps)).rejects.toMatchObject({
      code: CLEARBIT_ERROR_CODE.DOMAIN_NOT_FOUND,
    });
  });

  test("company and combined paths", async () => {
    const h = harness({ body: '{"x":1}' });
    expect((await handleEnrichCompany({ domain: "acme.com" }, h.deps)).status).toBe(200);
    expect((await handleEnrichCombined({ email: "a@b.co" }, h.deps)).status).toBe(200);
    expect(h.sent.map((r) => r.url)).toEqual([
      "/v2/companies/find?domain=acme.com",
      "/v2/combined/find?email=a%40b.co",
    ]);
  });

  test("autocomplete wraps suggestions", async () => {
    const h = harness({ body: '[{"name":"Acme"}]' });
    expect(await handleAutocomplete({ name: "ac" }, h.deps)).toEqual({
      status: 200,
      body: { suggestions: [{ name: "Acme" }] },
    });
  });

  test("without an injected sender the handlers refuse (no credential, no I/O)", async () => {
    const h = harness();
    const deps = { tables: h.deps.tables, audit: h.deps.audit };
    const calls: (() => Promise<unknown>)[] = [
      () => handleEnrichPerson({ email: "a@b.co" }, deps),
      () => handleEnrichCompany({ domain: "acme.com" }, deps),
      () => handleEnrichCombined({ email: "a@b.co" }, deps),
      () => handleAutocomplete({ name: "acme" }, deps),
    ];
    for (const call of calls) {
      await expect(call()).rejects.toMatchObject({ code: "CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE" });
    }
  });
});

describe("email column is stored trimmed and lower-cased (value reaching the upsert)", () => {
  const PADDED = "  Mixed.Case@Example.COM \t";
  const STORED = "mixed.case@example.com";

  test("person: completed row", async () => {
    const h = harness({ body: '{"id":"p1"}' });
    await handleEnrichPerson({ email: PADDED }, h.deps);
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0]!["email"]).toBe(STORED);
  });

  test("person: pending (202) row", async () => {
    const h = harness({ status: 202, headers: { "x-clearbit-id": "c1" } });
    await handleEnrichPerson({ email: PADDED }, h.deps);
    expect(h.upserts[0]!["async_status"]).toBe("pending");
    expect(h.upserts[0]!["email"]).toBe(STORED);
  });

  test("combined: completed and pending rows", async () => {
    const done = harness({ body: '{"person":{"id":"p1"},"company":{"id":"c1"}}' });
    await handleEnrichCombined({ email: PADDED }, done.deps);
    expect(done.upserts[0]!["email"]).toBe(STORED);
    const pending = harness({ status: 202, headers: { "x-clearbit-id": "c2" } });
    await handleEnrichCombined({ email: PADDED }, pending.deps);
    expect(pending.upserts[0]!["async_status"]).toBe("pending");
    expect(pending.upserts[0]!["email"]).toBe(STORED);
  });

  test("webhook path (skips validateEmail): completed rows carry the normalised email", async () => {
    const h = harness({}, [
      { cache_key: `combined:${STORED}`, async_status: "pending" },
      { cache_key: `person:${STORED}`, async_status: "pending" },
    ]);
    await handleWebhook({ email: PADDED, person: { id: 1 }, company: { id: 2 } }, h.deps);
    expect(h.upserts).toHaveLength(2);
    for (const u of h.upserts) expect(u["email"]).toBe(STORED);
  });

  test("company rows carry no email", async () => {
    const h = harness({ body: '{"id":"c1"}' });
    await handleEnrichCompany({ domain: "acme.com" }, h.deps);
    expect(h.upserts[0]!["email"]).toBeNull();
  });
});

describe("async delivery", () => {
  test("normaliser", () => {
    expect(normaliseAsyncDelivery({ email: " A@B.co ", person: { a: 1 }, company: [1] })).toEqual({
      email: "a@b.co",
      person: { a: 1 },
    });
    expect(normaliseAsyncDelivery({})).toBeNull();
    expect(normaliseAsyncDelivery(null)).toBeNull();
    expect(normaliseAsyncDelivery("x")).toBeNull();
  });

  test("webhook completes pending combined + person rows", async () => {
    const h = harness({}, [
      { cache_key: "combined:a@b.co", async_status: "pending" },
      { cache_key: "person:a@b.co", async_status: "pending" },
    ]);
    const out = await handleWebhook({ email: "A@b.co", person: { id: 1 }, company: { id: 2 } }, h.deps);
    expect(out).toEqual({ status: 200, body: { ok: true } });
    expect(h.upserts.map((u) => u["cache_key"])).toEqual(["combined:a@b.co", "person:a@b.co"]);
    expect(h.events).toEqual([]);
    const audited = harness({}, [{ cache_key: "combined:a@b.co", async_status: "pending" }]);
    await handleWebhook({ email: "a@b.co", person: { id: 1 } }, {
      ...audited.deps,
      settings: { ...DEFAULT_SETTINGS, auditApiCallsEnabled: true },
    });
    expect(audited.events).toEqual(["extension.clearbit-enrichment.async.delivered"]);
  });

  test("webhook without email -> 400, nothing written", async () => {
    const h = harness();
    expect((await handleWebhook({ person: {} }, h.deps)).status).toBe(400);
    expect(h.upserts).toHaveLength(0);
  });
});

describe("install settings are never read from the request body", () => {
  // Documented feature-flag defaults.
  test("effective defaults equal the spec defaults", () => {
    expect(effectiveSettings()).toEqual({
      auditApiCallsEnabled: false,
      asyncEnrichmentEnabled: true,
      enrichmentCacheTtlHours: 168,
    });
  });

  test("audit_api_calls_enabled: true in the body does not enable audit", async () => {
    const h = harness({ body: '{"id":"p1"}' });
    await handleEnrichPerson({ email: "a@b.co", audit_api_calls_enabled: true }, h.deps);
    await handleEnrichCompany({ domain: "acme.com", audit_api_calls_enabled: true }, h.deps);
    await handleEnrichCombined({ email: "a@b.co", audit_api_calls_enabled: true }, h.deps);
    expect(h.events).toEqual([]);
  });

  test("async_enrichment_enabled: false in the body does not disable async", async () => {
    for (const fn of [handleEnrichPerson, handleEnrichCombined]) {
      const h = harness({ status: 202, headers: { "x-clearbit-id": "c1" } });
      await fn({ email: "a@b.co", async_enrichment_enabled: false }, h.deps);
      expect(h.upserts[0]!["async_status"]).toBe("pending");
    }
  });

  test("injected asyncEnrichmentEnabled=false stores no pending row", async () => {
    const h = harness({ status: 202, headers: { "x-clearbit-id": "c1" } });
    const out = await handleEnrichPerson({ email: "a@b.co" }, { ...h.deps, settings: { ...DEFAULT_SETTINGS, asyncEnrichmentEnabled: false } });
    expect(out.status).toBe(202);
    expect(h.upserts).toHaveLength(0);
  });

  test("enrichment_cache_ttl_hours: 0 in the body does not disable the cache", async () => {
    const h = harness({ body: '{"id":"p1"}' });
    await handleEnrichPerson({ email: "a@b.co", enrichment_cache_ttl_hours: 0 }, h.deps);
    expect(h.upserts).toHaveLength(1);
    const expires = new Date(h.upserts[0]!["expires_at"] as string).getTime() - Date.now();
    expect(Math.abs(expires - 168 * 3_600_000)).toBeLessThan(60_000);
  });

  test("injected enrichmentCacheTtlHours=0 disables the cache", async () => {
    const h = harness({ body: '{"id":"p1"}' });
    await handleEnrichCompany({ domain: "acme.com", enrichment_cache_ttl_hours: 5 }, { ...h.deps, settings: { ...DEFAULT_SETTINGS, enrichmentCacheTtlHours: 0 } });
    expect(h.upserts).toHaveLength(0);
  });
});
