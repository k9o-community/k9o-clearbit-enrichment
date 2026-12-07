/**
 * BFF handler logic, dependency-injected so it can be exercised without the
 * extension runtime. main.ts wires the real tables/audit clients and the
 * production (refusing) sender.
 *
 * Nothing here holds a vendor credential: Clearbit calls go through the
 * AuthenticatedSender seam (outbound.ts).
 */

import { ClearbitExtensionError, CLEARBIT_ERROR_CODE } from "./errors.ts";
import { validateEmail, normalisedEmail, validateDomain, enrichmentCacheKey } from "./validate.ts";
import {
  enrichPerson,
  enrichCompany,
  enrichCombined,
  autocompleteCompanies,
  refusingSender,
  type AuthenticatedSender,
  type ClearbitResult,
  type ClearbitRole,
  CLEARBIT_PERSON_ROLE,
  CLEARBIT_COMPANY_ROLE,
  CLEARBIT_AUTOCOMPLETE_ROLE,
} from "./outbound.ts";
import { normaliseAsyncDelivery } from "./webhook.ts";
import { effectiveSettings, type ClearbitSettings } from "./settings.ts";

export const ENRICHMENTS_TABLE = "clearbit_enrichments";

export type HandlerResponse = { status: number; body: unknown };

export interface HandlerDeps {
  tables: {
    query(
      table: string,
      where: Record<string, unknown>,
      opts?: { limit?: number },
    ): Promise<{ rows: Record<string, unknown>[] }>;
    upsert(
      table: string,
      row: Record<string, unknown>,
      opts: { conflictTarget: string[] },
    ): Promise<unknown>;
  };
  audit: { emit(event: string, payload: Record<string, unknown>): Promise<unknown> };
  sender?: AuthenticatedSender;
  /** Production: a sender bound to one credential role (src/route-sender.ts). Wins over `sender` when both are given. */
  senderFor?: (role: ClearbitRole) => AuthenticatedSender;
  /** Effective install settings; defaults to the spec defaults (src/settings.ts). */
  settings?: ClearbitSettings;
}

function senderOf(deps: HandlerDeps, role: ClearbitRole): AuthenticatedSender {
  return deps.senderFor?.(role) ?? deps.sender ?? refusingSender;
}

type Body = Record<string, unknown> | null | undefined;

function settingsOf(deps: HandlerDeps): ClearbitSettings {
  return deps.settings ?? effectiveSettings();
}

async function cacheGet(
  deps: HandlerDeps,
  cacheKey: string,
  ttlEnabled: boolean,
): Promise<Record<string, unknown> | null> {
  if (!ttlEnabled) return null;
  const { rows } = await deps.tables.query(ENRICHMENTS_TABLE, { cache_key: cacheKey }, { limit: 1 });
  const row = rows[0];
  if (!row) return null;
  const expiresAt = row["expires_at"] as string | undefined;
  if (expiresAt && new Date(expiresAt) < new Date()) return null;
  if ((row["async_status"] as string | undefined) === "pending") return null;
  const result = row["result"];
  if (typeof result === "string") return JSON.parse(result) as Record<string, unknown>;
  return result as Record<string, unknown>;
}

async function cacheSet(
  deps: HandlerDeps,
  cacheKey: string,
  email: string | undefined,
  result: Record<string, unknown>,
  ttlHours: number,
  status: "completed" | "pending" = "completed",
  correlationId?: string,
): Promise<void> {
  const expiresAt = status === "completed" ? new Date(Date.now() + ttlHours * 3_600_000).toISOString() : null;
  await deps.tables.upsert(
    ENRICHMENTS_TABLE,
    {
      cache_key: cacheKey,
      email: email === undefined ? null : normalisedEmail(email),
      result: status === "completed" ? JSON.stringify(result) : null,
      async_status: status,
      correlation_id: correlationId ?? null,
      cached_at: new Date().toISOString(),
      expires_at: expiresAt,
    },
    { conflictTarget: ["cache_key"] },
  );
}

const PENDING_MSG = "Enrichment queued — result will be delivered via webhook.";

export async function handleEnrichPerson(body: Body, deps: HandlerDeps): Promise<HandlerResponse> {
  const rawEmail = typeof body?.["email"] === "string" ? (body["email"] as string) : "";
  const settings = settingsOf(deps);
  const ttlHours = settings.enrichmentCacheTtlHours;
  const asyncEnabled = settings.asyncEnrichmentEnabled;
  const auditEnabled = settings.auditApiCallsEnabled;

  const email = validateEmail(rawEmail);
  const cacheKey = enrichmentCacheKey("person", email);
  const cached = await cacheGet(deps, cacheKey, ttlHours > 0);
  if (cached) return { status: 200, body: cached };

  const result: ClearbitResult = await enrichPerson(email, senderOf(deps, CLEARBIT_PERSON_ROLE));
  if (result.status === "pending") {
    if (asyncEnabled) await cacheSet(deps, cacheKey, email, {}, ttlHours, "pending", result.correlationId);
    return { status: 202, body: { status: "pending", email, message: PENDING_MSG } };
  }
  if (Object.keys(result.data).length === 0) {
    throw new ClearbitExtensionError(CLEARBIT_ERROR_CODE.PERSON_NOT_FOUND, "No Clearbit person record for email.");
  }
  if (ttlHours > 0) await cacheSet(deps, cacheKey, email, result.data, ttlHours);
  if (auditEnabled) {
    await deps.audit.emit("extension.clearbit-enrichment.enrichment.completed", { type: "person" });
  }
  return { status: 200, body: result.data };
}

export async function handleEnrichCompany(body: Body, deps: HandlerDeps): Promise<HandlerResponse> {
  const rawDomain = typeof body?.["domain"] === "string" ? (body["domain"] as string) : "";
  const settings = settingsOf(deps);
  const ttlHours = settings.enrichmentCacheTtlHours;
  const auditEnabled = settings.auditApiCallsEnabled;

  const domain = validateDomain(rawDomain);
  const cacheKey = enrichmentCacheKey("company", domain);
  const cached = await cacheGet(deps, cacheKey, ttlHours > 0);
  if (cached) return { status: 200, body: cached };

  const result = await enrichCompany(domain, senderOf(deps, CLEARBIT_COMPANY_ROLE));
  if (result.status === "pending") return { status: 202, body: { status: "pending", domain } };
  if (Object.keys(result.data).length === 0) {
    throw new ClearbitExtensionError(CLEARBIT_ERROR_CODE.DOMAIN_NOT_FOUND, "No Clearbit company record for domain.");
  }
  if (ttlHours > 0) await cacheSet(deps, cacheKey, undefined, result.data, ttlHours);
  if (auditEnabled) {
    await deps.audit.emit("extension.clearbit-enrichment.enrichment.completed", { type: "company" });
  }
  return { status: 200, body: result.data };
}

export async function handleEnrichCombined(body: Body, deps: HandlerDeps): Promise<HandlerResponse> {
  const rawEmail = typeof body?.["email"] === "string" ? (body["email"] as string) : "";
  const settings = settingsOf(deps);
  const ttlHours = settings.enrichmentCacheTtlHours;
  const asyncEnabled = settings.asyncEnrichmentEnabled;
  const auditEnabled = settings.auditApiCallsEnabled;

  const email = validateEmail(rawEmail);
  const cacheKey = enrichmentCacheKey("combined", email);
  const cached = await cacheGet(deps, cacheKey, ttlHours > 0);
  if (cached) return { status: 200, body: cached };

  const result = await enrichCombined(email, senderOf(deps, CLEARBIT_PERSON_ROLE));
  if (result.status === "pending") {
    if (asyncEnabled) await cacheSet(deps, cacheKey, email, {}, ttlHours, "pending", result.correlationId);
    return { status: 202, body: { status: "pending", email, message: PENDING_MSG } };
  }
  if (ttlHours > 0) await cacheSet(deps, cacheKey, email, result.data, ttlHours);
  if (auditEnabled) {
    await deps.audit.emit("extension.clearbit-enrichment.enrichment.completed", { type: "combined" });
  }
  return { status: 200, body: result.data };
}

export async function handleAutocomplete(body: Body, deps: HandlerDeps): Promise<HandlerResponse> {
  const rawName = typeof body?.["name"] === "string" ? (body["name"] as string) : "";
  const suggestions = await autocompleteCompanies(rawName, senderOf(deps, CLEARBIT_AUTOCOMPLETE_ROLE));
  return { status: 200, body: { suggestions } };
}

/**
 * Async enrichment delivery. The gateway verifies the signature at runtime;
 * this only correlates and stores the already-verified payload.
 */
export async function handleWebhook(payload: unknown, deps: HandlerDeps): Promise<HandlerResponse> {
  const delivery = normaliseAsyncDelivery(payload);
  if (!delivery) return { status: 400, body: { error: "Webhook payload missing email field." } };

  const settings = settingsOf(deps);
  const { email, person, company } = delivery;
  const combinedKey = enrichmentCacheKey("combined", email);
  const personKey = enrichmentCacheKey("person", email);

  const enriched: Record<string, unknown> = {};
  if (person) enriched["person"] = person;
  if (company) enriched["company"] = company;

  const { rows: pendingCombined } = await deps.tables.query(
    ENRICHMENTS_TABLE,
    { cache_key: combinedKey, async_status: "pending" },
    { limit: 1 },
  );
  if (pendingCombined.length > 0) {
    await cacheSet(deps, combinedKey, email, enriched, settings.enrichmentCacheTtlHours, "completed");
    if (settings.auditApiCallsEnabled) {
      await deps.audit.emit("extension.clearbit-enrichment.async.delivered", {
        type: "combined",
        has_person: Boolean(person),
        has_company: Boolean(company),
      });
    }
  }

  const { rows: pendingPerson } = await deps.tables.query(
    ENRICHMENTS_TABLE,
    { cache_key: personKey, async_status: "pending" },
    { limit: 1 },
  );
  if (pendingPerson.length > 0 && person) {
    await cacheSet(deps, personKey, email, person, settings.enrichmentCacheTtlHours, "completed");
  }

  return { status: 200, body: { ok: true } };
}
