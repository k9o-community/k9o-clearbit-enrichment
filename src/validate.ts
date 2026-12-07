/**
 * Input validation and sanitisation — anti-injection.
 * All user-supplied strings validated before interpolation into API URLs/query strings.
 */

import { ClearbitExtensionError, CLEARBIT_ERROR_CODE } from "./errors.ts";

const EMAIL_RE = /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function normalisedEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalisedDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^www\./, "").replace(/\/.*$/, "");
}

export function validateEmail(email: string): string {
  const norm = normalisedEmail(email);
  if (!EMAIL_RE.test(norm)) {
    throw new ClearbitExtensionError(CLEARBIT_ERROR_CODE.INVALID_EMAIL, `Invalid email address: "${norm}"`);
  }
  return norm;
}

export function validateDomain(domain: string): string {
  const norm = normalisedDomain(domain);
  if (!DOMAIN_RE.test(norm)) {
    throw new ClearbitExtensionError(CLEARBIT_ERROR_CODE.INVALID_DOMAIN, `Invalid domain format: "${norm}"`);
  }
  return norm;
}

export function validateAutocompleteName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 2) {
    throw new ClearbitExtensionError(
      CLEARBIT_ERROR_CODE.AUTOCOMPLETE_NAME_TOO_SHORT,
      "Autocomplete name must be at least 2 characters.",
    );
  }
  return trimmed.slice(0, 200);
}

export function enrichmentCacheKey(type: "person" | "company" | "combined", key: string): string {
  return `${type}:${key}`;
}
