# Clearbit Enrichment API reference

Every function, route, table, setting, event and error of Clearbit Enrichment. For orientation, see the [README](README.md).

URL of every route: `<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment<path>`. Every route is a `POST` that takes a JSON body and `Authorization: Bearer <operator-token>`.

## Contents

1. [Functions](#1-functions)
2. [Routes and webhooks](#2-routes-and-webhooks)
3. [Tables](#3-tables)
4. [Schedules](#4-schedules)
5. [Settings](#5-settings)
6. [Events the extension writes](#6-events-the-extension-writes)
7. [Errors](#7-errors)

## 1. Functions

The extension runs one sandbox function, `bff` (runtime `bun`, tier `sandbox`, entry point `src/background.ts`), the function named as the runtime API function. It serves every route below. It has no schedule and no event subscription. The extension declares no webhook ingress and no hooks.

The extension declares three credential roles, `clearbit-person`, `clearbit-company` and `clearbit-autocomplete`, each of shape `http_basic`. The platform attaches the key bound to the role; the extension builds the request without it.

## 2. Routes and webhooks

### `POST /enrich/person`

Enriches one person by email: from the cache when a row is live, otherwise through the platform's authenticated send.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL; the extension names no role |
| Idempotent | no: a successful call replaces the cache row |
| Limits | cache lifetime 168 hours; no rate limit in the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `email` | string | yes | | Trimmed and lower-cased, then matched against `^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$`. A missing or non-string value is treated as empty and fails. |

Cache key: `person:<email>`. A row is served when it is `completed` and not expired. A `pending` row is never served.

The request the extension sends: `GET /v2/people/find?email=<url-encoded email>`, header `Accept: application/json`, role `clearbit-person`.

**Output**

| Field | Type | Notes |
|---|---|---|
| (the object) | object | The Clearbit response object, parsed and returned unchanged. A cache hit returns the stored object. |
| `status`, `email`, `message` | string | Returned instead, with status 202, when Clearbit answers 202. `status` is `pending`; `message` is `Enrichment queued — result will be delivered via webhook.` |

On a Clearbit 202 and `async_enrichment_enabled` true (the default), the extension upserts a row with `async_status` `pending`, the `x-clearbit-id` header as `correlation_id` (or `async-<milliseconds since the epoch>` when the header is absent), a null `result` and a null `expires_at`. A Clearbit 404, or an empty object, is `CLEARBIT_PERSON_NOT_FOUND`.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `CLEARBIT_INVALID_EMAIL` | 400 | The email is missing or fails the pattern. | Send a valid email. |
| `CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | No live cache row, and the platform's authenticated send did not complete. | Check the binding of the role, then retry. |
| `CLEARBIT_API_KEY_INVALID` | 401 | Clearbit returned 401. | Check the key bound to the route's role. |
| `CLEARBIT_API_RATE_LIMITED` | 429 | Clearbit returned 429, or 401 with a body whose `error.type` is `rate_limit_exceeded`. | Retry after a pause. |
| `CLEARBIT_PERSON_NOT_FOUND` | 404 | Clearbit returned 404, or an empty object. | None; the person has no match. |
| `CLEARBIT_UPSTREAM_ERROR` | 502 | Clearbit returned a body that is not a JSON object. | Retry. |

**Example**: `snippets/illustrative/enrich-person.sh`

### `POST /enrich/company`

Enriches one company by domain, with the same cache and sender path as `/enrich/person`.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL; the extension names no role |
| Idempotent | no: a successful call replaces the cache row |
| Limits | cache lifetime 168 hours |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `domain` | string | yes | | Trimmed, lower-cased, a leading `www.` removed, everything from the first `/` removed, then matched against `^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$` (case-insensitive). A missing or non-string value fails. |

Cache key: `company:<domain>`. The row has a null `email`.

Request (role `clearbit-company`): `GET /v2/companies/find?domain=<url-encoded domain>`, header `Accept: application/json`.

**Output**: the Clearbit company object unchanged. A Clearbit 202 returns status 202 with `{ "status": "pending", "domain": <domain> }` and stores nothing. A Clearbit 404, or an empty object, is `CLEARBIT_DOMAIN_NOT_FOUND`.

**Errors**: as for `/enrich/person`, with `CLEARBIT_INVALID_DOMAIN` (400) in place of `CLEARBIT_INVALID_EMAIL` and `CLEARBIT_DOMAIN_NOT_FOUND` (404) in place of `CLEARBIT_PERSON_NOT_FOUND`.

**Example**: `snippets/illustrative/enrich-company.sh`

### `POST /enrich/combined`

Enriches a person and their company by email in one Clearbit request.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL; the extension names no role |
| Idempotent | no: a successful call replaces the cache row |
| Limits | cache lifetime 168 hours |

**Input**: `email`, as for `/enrich/person`. Cache key: `combined:<email>`.

Request (role `clearbit-person`): `GET /v2/combined/find?email=<url-encoded email>`, header `Accept: application/json`.

**Output**: the Clearbit combined object unchanged, or the 202 body and pending row described for `/enrich/person`. A Clearbit 404 returns 200 with `{}`, and the extension caches the empty object for 168 hours; this route has no not-found error.

**Errors**: `CLEARBIT_INVALID_EMAIL` (400), `CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE` (503), `CLEARBIT_API_KEY_INVALID` (401), `CLEARBIT_API_RATE_LIMITED` (429) and `CLEARBIT_UPSTREAM_ERROR` (502), under the conditions given for `/enrich/person`.

**Example**: `snippets/illustrative/enrich-combined.sh`

### `POST /autocomplete`

Returns Clearbit's company suggestions for a name. It has no cache and writes no row.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL; the extension names no role |
| Idempotent | yes: it writes nothing |
| Limits | name cut at 200 characters |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `name` | string | yes | | Trimmed; fewer than 2 characters fails; cut at 200 characters. A missing or non-string value is treated as empty and fails. |

Request (role `clearbit-autocomplete`): `GET /v1/companies/suggest?name=<url-encoded name>`, header `Accept: application/json`.

**Output**

| Field | Type | Notes |
|---|---|---|
| `suggestions` | JSON value | The parsed Clearbit body, unchanged, whatever its status other than 401. |

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `CLEARBIT_AUTOCOMPLETE_NAME_TOO_SHORT` | 400 | Fewer than 2 characters after trimming. | Send more characters. |
| `CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | The platform's authenticated send did not complete. | Check the binding of `clearbit-autocomplete`, then retry. |
| `CLEARBIT_API_KEY_INVALID` | 401 | Clearbit returned 401. | Check the key bound to the route's role. |
| `CLEARBIT_UPSTREAM_ERROR` | 502 | The body is not JSON. | Retry. |

**Example**: `snippets/illustrative/autocomplete-company.sh`

### `POST /webhook`

Completes a pending person or combined row from an asynchronous Clearbit result.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL. The extension declares no webhook ingress, holds no signing secret and verifies no signature. |
| Idempotent | yes: a repeat finds no pending row and writes nothing |
| Limits | none |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `email` | string | yes | | Trimmed and lower-cased. An empty or non-string value fails. |
| `person` | object | no | | Ignored when it is not an object or is an array. |
| `company` | object | no | | Ignored when it is not an object or is an array. |

A body sent as a string is parsed as JSON first; a string that is not JSON is treated as having no email.

For the email, the route does two checks. If a `pending` row `combined:<email>` exists, it becomes `completed` with `result` `{ "person"?, "company"? }` (only the objects present) and expires in 168 hours. If a `pending` row `person:<email>` exists and the delivery has `person`, it becomes `completed` with `result` the person object, expiring in 168 hours. With no pending row, the route writes nothing.

**Output**

| Field | Type | Notes |
|---|---|---|
| `ok` | boolean | `true`, whether or not a row changed. |

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| none (body `{ "error": "Webhook payload missing email field." }`) | 400 | No usable email. | Send `email`. |

**Example**: `snippets/illustrative/async-delivery-body.sh`

### `POST /hooks/purge`

Writes the removal audit event.

| | |
|---|---|
| Called by | the platform on removal, or a caller the gateway admits |
| Needs | a token the gateway accepts for the project of the URL |
| Idempotent | no: each call writes one event |
| Limits | none |

**Input**: none read.

**Output**

| Field | Type | Notes |
|---|---|---|
| `ok` | boolean | `true`. |

The route writes `extension.clearbit-enrichment.install.removed` with an empty payload, regardless of any flag. It deletes no table row.

**Errors**: none from the extension.

**Example**: `snippets/illustrative/purge-install.sh`

### `POST /hooks/enable` and `POST /hooks/configure`

Each route ignores its input and always returns `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE`. An extension holds no vendor API key: the platform binds and attaches it.

## 3. Tables

It is created by migration `001_init` in the schema `k9o_<proj_id>_ext_clearbit_enrichment`. The extension's function reads and writes it; an operator with table access can read it. It has no retention job. The down migration `001_init.down` drops it. The extension sets no read page size; the platform's table API sets it.

### `clearbit_enrichments`

One row per cache key.

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `cache_key` | text | no | | Primary key: `person:<email>`, `company:<domain>` or `combined:<email>`. |
| `email` | text | yes | | The lower-case email; null for a company row. |
| `result` | jsonb | yes | | The result object, stored as a JSON string; null while pending. |
| `async_status` | text | no | `completed` | `completed` or `pending` (a check constraint). |
| `correlation_id` | text | yes | | The `x-clearbit-id` header of a Clearbit 202, or `async-<milliseconds>`. Null for a completed row written by a call. |
| `cached_at` | timestamptz | no | `now()` | Time of the write. |
| `expires_at` | timestamptz | yes | | `cached_at` plus 168 hours for a completed row; null for a pending row. A row past it is not served and is not deleted. |

Indexes: `idx_clearbit_enrichments_email` on `email`; `idx_clearbit_enrichments_pending` on `async_status` where it is `pending`; `idx_clearbit_enrichments_expires` on `expires_at`.

## 4. Schedules

None.

## 5. Settings

The manifest declares three feature flags, scope `project`. The platform offers an extension no install-settings reader, so the extension applies the defaults below, and a value in a request body or a delivery body changes nothing. No install can change them.

| Name | Type | Default | Range | Takes effect | Who changes it |
|---|---|---|---|---|---|
| `audit_api_calls_enabled` | boolean | `false` | `true`, `false` | The default is in force; no value is read. | nobody |
| `async_enrichment_enabled` | boolean | `true` | `true`, `false` | The default is in force; no value is read. It gates the pending row on `/enrich/person` and `/enrich/combined`; `/webhook` does not check it. | nobody |
| `auto_enrich_on_contact_create` | boolean | `false` | `true`, `false` | No code reads it. | nobody |

The cache lifetime is 168 hours. It is not a manifest flag, and an `enrichment_cache_ttl_hours` value in a request body is ignored.

## 6. Events the extension writes

| Event | When | Payload |
|---|---|---|
| `extension.clearbit-enrichment.enrichment.completed` | After a 200 from `/enrich/person`, `/enrich/company` or `/enrich/combined` that reached Clearbit, when `audit_api_calls_enabled` is true. It is `false`, so the event is not written. | `{ "type": "person" }`, `"company"` or `"combined"` |
| `extension.clearbit-enrichment.async.delivered` | When `/webhook` completes a pending combined row, if `audit_api_calls_enabled` is true. It is `false`, so the event is not written. | `{ "type": "combined", "has_person": boolean, "has_company": boolean }` |
| `extension.clearbit-enrichment.install.removed` | `POST /hooks/purge`, every call. | `{}` |

## 7. Errors

The extension raises the codes below with the status shown. The platform raises its own errors (for example `K9O_UNAUTHORIZED`, `K9O_FORBIDDEN`, `K9O_BFF_INTERNAL_ERROR`); the extension does not redeclare them.

| Code | Status | Where | Retry can succeed |
|---|---|---|---|
| `CLEARBIT_INVALID_EMAIL` | 400 | `/enrich/person`, `/enrich/combined` | after correction |
| `CLEARBIT_INVALID_DOMAIN` | 400 | `/enrich/company` | after correction |
| `CLEARBIT_AUTOCOMPLETE_NAME_TOO_SHORT` | 400 | `/autocomplete` | after correction |
| `CLEARBIT_API_KEY_INVALID` | 401 | enrichment and autocomplete: Clearbit returned 401 | after the key is fixed |
| `CLEARBIT_PERSON_NOT_FOUND` | 404 | `/enrich/person` | no |
| `CLEARBIT_DOMAIN_NOT_FOUND` | 404 | `/enrich/company` | no |
| `CLEARBIT_API_RATE_LIMITED` | 429 | enrichment: Clearbit returned 429, or 401 with `error.type` `rate_limit_exceeded` | yes |
| `CLEARBIT_UPSTREAM_ERROR` | 502 | enrichment: a body that is not a JSON object; autocomplete: a body that is not JSON | yes |
| `CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | uncached enrichment and `/autocomplete` when the send does not complete; `/hooks/enable` and `/hooks/configure` always | for the first two, after the binding is corrected |

The code defines one more code that no route of the extension returns: `CLEARBIT_WEBHOOK_SIGNATURE_INVALID` (401). An error carries no `reason` field. The `/webhook` refusal (400) carries a message and no code.

Enrichment treats a Clearbit status other than 202, 401, 404 and 429 as a success when the body is a JSON object, including a 4xx or 5xx status. Check the body for Clearbit's own error fields before you use it.

The error body shape on the wire is the gateway's; the snippets read `code` and `message` from it.
