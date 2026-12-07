/**
 * k9o-clearbit-enrichment — outbound Clearbit REST operations behind the
 * credential seam.
 *
 * No code in this file reads, stores, decrypts or forwards a vendor
 * credential, and none builds a credential header. Every request is handed
 * to an injected `AuthenticatedSender` which mirrors the platform oracle verb
 * `authenticated_send(role, request)`: the extension builds the canonical
 * request (method, path-relative url, non-secret headers); the platform
 * attaches the `http_basic` credential (API key as username, empty password)
 * inside its own boundary, sends it to the destination the install binds
 * (never one the extension names) and returns only the downstream response.
 *
 * That verb is not extension-callable yet, so the production default
 * (`refusingSender`) refuses every call with
 * CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE. It performs no network I/O.
 *
 * Operations (all GET):
 *   enrichPerson          /v2/people/find?email=
 *   enrichCompany         /v2/companies/find?domain=
 *   enrichCombined        /v2/combined/find?email=
 *   autocompleteCompanies /v1/companies/suggest?name=
 *
 * Roles: person and combined send under clearbit-person, company under
 * clearbit-company, autocomplete under clearbit-autocomplete. The extension names
 * no host; the operator binds one origin per role (see the manifest header).
 */

import { ClearbitExtensionError, CLEARBIT_ERROR_CODE } from "./errors.ts";
import {
  validateEmail,
  validateDomain,
  validateAutocompleteName,
} from "./validate.ts";

// ---------------------------------------------------------------------------
// Seam
// ---------------------------------------------------------------------------

/**
 * Credential roles. Each is an `operator-endpoint` role: the operator binds exactly one origin per role, so Clearbit's three
 * hosts need three roles. The extension names no host; it sends a path under the role whose origin serves it.
 */
export const CLEARBIT_PERSON_ROLE = "clearbit-person"; // /v2/people/find, /v2/combined/find
export const CLEARBIT_COMPANY_ROLE = "clearbit-company"; // /v2/companies/find
export const CLEARBIT_AUTOCOMPLETE_ROLE = "clearbit-autocomplete"; // /v1/companies/suggest
export const CLEARBIT_ROLES = [CLEARBIT_PERSON_ROLE, CLEARBIT_COMPANY_ROLE, CLEARBIT_AUTOCOMPLETE_ROLE] as const;
export type ClearbitRole = (typeof CLEARBIT_ROLES)[number];

export type SenderRequest = {
  method: string;
  /**
   * Path-relative request target including query (e.g. `/v2/people/find?email=a%40b.co`).
   * The destination host is bound by the install; a sender must ignore any host.
   */
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type SenderResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/** Mirrors the oracle verb `authenticated_send(role, request)`. */
export interface AuthenticatedSender {
  send(role: string, request: SenderRequest): Promise<SenderResponse>;
}

/** Production default: refuses until the platform verb exists. */
export const refusingSender: AuthenticatedSender = {
  async send(): Promise<SenderResponse> {
    throw new ClearbitExtensionError(
      CLEARBIT_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE,
      "Clearbit calls require the platform's authenticated-send verb, which is not available yet. " +
        "No request was made.",
    );
  },
};

// ---------------------------------------------------------------------------
// Request + response mapping
// ---------------------------------------------------------------------------

export type ClearbitResult =
  | { status: "completed"; data: Record<string, unknown> }
  | { status: "pending"; correlationId: string };

function header(headers: Record<string, string> | undefined, name: string): string | undefined {
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (k.toLowerCase() === want) return v;
  }
  return undefined;
}

function parseJson(body: string | undefined): unknown {
  if (!body) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function rateLimited(): ClearbitExtensionError {
  return new ClearbitExtensionError(CLEARBIT_ERROR_CODE.API_RATE_LIMITED, "Clearbit API rate limit exceeded.");
}

function keyRejected(): ClearbitExtensionError {
  return new ClearbitExtensionError(CLEARBIT_ERROR_CODE.API_KEY_INVALID, "Clearbit API key rejected.");
}

async function clearbitGet(sender: AuthenticatedSender, role: ClearbitRole, path: string): Promise<SenderResponse> {
  return sender.send(role, {
    method: "GET",
    url: path,
    headers: { Accept: "application/json" },
  });
}

/** Shared mapping for the three enrichment endpoints. */
function mapEnrichment(res: SenderResponse): ClearbitResult {
  if (res.status === 202) {
    // Async enrichment — Clearbit will deliver via webhook.
    const correlationId = header(res.headers, "x-clearbit-id") ?? `async-${Date.now()}`;
    return { status: "pending", correlationId };
  }

  if (res.status === 401) {
    const body = parseJson(res.body) as Record<string, unknown> | undefined;
    const errorField = body?.["error"] as Record<string, unknown> | null | undefined;
    if (String(errorField?.["type"] ?? "") === "rate_limit_exceeded") throw rateLimited();
    throw keyRejected();
  }

  if (res.status === 404) return { status: "completed", data: {} };
  if (res.status === 429) throw rateLimited();

  const parsed = parseJson(res.body);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ClearbitExtensionError(
      CLEARBIT_ERROR_CODE.UPSTREAM_ERROR,
      `Clearbit returned an unexpected response (${res.status}).`,
    );
  }
  return { status: "completed", data: parsed as Record<string, unknown> };
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

/** GET /v2/people/find — person enrichment by email. */
export async function enrichPerson(
  email: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<ClearbitResult> {
  const valid = validateEmail(email);
  const res = await clearbitGet(sender, CLEARBIT_PERSON_ROLE, `/v2/people/find?email=${encodeURIComponent(valid)}`);
  return mapEnrichment(res);
}

/** GET /v2/companies/find — company enrichment by domain. */
export async function enrichCompany(
  domain: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<ClearbitResult> {
  const valid = validateDomain(domain);
  const res = await clearbitGet(sender, CLEARBIT_COMPANY_ROLE, `/v2/companies/find?domain=${encodeURIComponent(valid)}`);
  return mapEnrichment(res);
}

/** GET /v2/combined/find — person + company in one call. */
export async function enrichCombined(
  email: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<ClearbitResult> {
  const valid = validateEmail(email);
  const res = await clearbitGet(sender, CLEARBIT_PERSON_ROLE, `/v2/combined/find?email=${encodeURIComponent(valid)}`);
  return mapEnrichment(res);
}

/** GET /v1/companies/suggest — company-name autocomplete. */
export async function autocompleteCompanies(
  name: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<unknown> {
  const valid = validateAutocompleteName(name);
  const res = await clearbitGet(sender, CLEARBIT_AUTOCOMPLETE_ROLE, `/v1/companies/suggest?name=${encodeURIComponent(valid)}`);
  if (res.status === 401) throw keyRejected();
  const parsed = parseJson(res.body);
  if (parsed === undefined) {
    throw new ClearbitExtensionError(
      CLEARBIT_ERROR_CODE.UPSTREAM_ERROR,
      `Clearbit returned an unexpected response (${res.status}).`,
    );
  }
  return parsed;
}
