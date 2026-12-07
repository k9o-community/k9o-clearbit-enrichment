/**
 * CLEARBIT_* extension-typed-binding error codes per spec.
 * Rule 1: extension-emitted errors in extension namespace, not the platform's own error namespace.
 * Rule 2: CLEARBIT_* SCREAMING_SNAKE prefix.
 *
 * Platform errors (K9O_UNAUTHORIZED, K9O_FORBIDDEN, K9O_BFF_INTERNAL_ERROR)
 * are substrate-emitted and NOT redeclared here.
 */

export const CLEARBIT_ERROR_CODE = {
  /** Clearbit rejected the API key (HTTP 401). */
  API_KEY_INVALID: "CLEARBIT_API_KEY_INVALID",

  /** Clearbit API rate limit hit (HTTP 429, or 401 with rate-exceeded body). */
  API_RATE_LIMITED: "CLEARBIT_API_RATE_LIMITED",

  /** No person record found for the supplied email (HTTP 404). */
  PERSON_NOT_FOUND: "CLEARBIT_PERSON_NOT_FOUND",

  /** No company record found for the supplied domain (HTTP 404). */
  DOMAIN_NOT_FOUND: "CLEARBIT_DOMAIN_NOT_FOUND",

  /** Inbound async enrichment webhook signature verification failed (gateway-emitted). */
  WEBHOOK_SIGNATURE_INVALID: "CLEARBIT_WEBHOOK_SIGNATURE_INVALID",

  /** email parameter missing or invalid. */
  INVALID_EMAIL: "CLEARBIT_INVALID_EMAIL",

  /** domain parameter missing or invalid. */
  INVALID_DOMAIN: "CLEARBIT_INVALID_DOMAIN",

  /** Autocomplete name too short (min 2 characters). */
  AUTOCOMPLETE_NAME_TOO_SHORT: "CLEARBIT_AUTOCOMPLETE_NAME_TOO_SHORT",

  /** Clearbit answered with a body that is not the expected JSON. */
  UPSTREAM_ERROR: "CLEARBIT_UPSTREAM_ERROR",

  /**
   * The platform's authenticated-send verb is not extension-callable yet, so
   * every Clearbit call (and every credential-handling entry point) refuses.
   */
  CREDENTIAL_BROKER_UNAVAILABLE: "CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE",
} as const;

export type ClearbitErrorCode = (typeof CLEARBIT_ERROR_CODE)[keyof typeof CLEARBIT_ERROR_CODE];

export const CLEARBIT_ERROR_HTTP_STATUS: Record<ClearbitErrorCode, number> = {
  CLEARBIT_API_KEY_INVALID: 401,
  CLEARBIT_API_RATE_LIMITED: 429,
  CLEARBIT_PERSON_NOT_FOUND: 404,
  CLEARBIT_DOMAIN_NOT_FOUND: 404,
  CLEARBIT_WEBHOOK_SIGNATURE_INVALID: 401,
  CLEARBIT_INVALID_EMAIL: 400,
  CLEARBIT_INVALID_DOMAIN: 400,
  CLEARBIT_AUTOCOMPLETE_NAME_TOO_SHORT: 400,
  CLEARBIT_UPSTREAM_ERROR: 502,
  CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE: 503,
};

export class ClearbitExtensionError extends Error {
  readonly code: ClearbitErrorCode;
  readonly httpStatus: number;

  constructor(code: ClearbitErrorCode, message: string) {
    super(message);
    this.name = "ClearbitExtensionError";
    this.code = code;
    this.httpStatus = CLEARBIT_ERROR_HTTP_STATUS[code];
  }
}
