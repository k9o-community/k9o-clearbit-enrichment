# Clearbit Enrichment

Clearbit Enrichment exposes four routes that look up a person, a company, both together, or a company-name suggestion through the Clearbit API, caches each enrichment result per key in the project table `clearbit_enrichments`, and accepts a Clearbit asynchronous delivery on a fifth route. It connects to Clearbit only through the platform's authenticated sender, under the credential roles `clearbit-person`, `clearbit-company` and `clearbit-autocomplete`.

## Contents

1. [Quick start](#1-quick-start)
2. [What it does and does not do](#2-what-it-does-and-does-not-do)
3. [Requirements](#3-requirements)
4. [Install and configure](#4-install-and-configure)
5. [Troubleshooting](#5-troubleshooting)
6. [What it stores and where it sends data](#6-what-it-stores-and-where-it-sends-data)
7. [Limits](#7-limits)
8. [Placeholders](#8-placeholders)
9. [Where to go next](#9-where-to-go-next)

## 1. Quick start

Before you start, you need the extension installed, the three credential roles bound and a token the gateway accepts for its routes. There is no SDK method for these routes; call them over HTTP.

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment/enrich/person" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "email": "<person-email>"
}'
```

The longer example is [enrich-person.sh](snippets/illustrative/enrich-person.sh).

## 2. What it does and does not do

Clearbit Enrichment:

- Serves `POST /enrich/person` and `POST /enrich/combined`, which take an email, and `POST /enrich/company`, which takes a domain. Each validates and normalises its input, reads the cache, and on a miss builds a `GET` request for Clearbit and hands it to the platform's authenticated sender under the role `clearbit-person` (person and combined) or `clearbit-company` (company).
- Serves `POST /autocomplete`, which takes a company name and hands a `GET` request for Clearbit's company suggestions to the sender under the role `clearbit-autocomplete`. It has no cache.
- Stores a successful person, company or combined result in `clearbit_enrichments`, keyed `person:<email>`, `company:<domain>` or `combined:<email>`, for 168 hours.
- Stores a pending row when Clearbit answers a person or combined request with `202`, and returns `202` to the caller. A company `202` stores nothing.
- Serves `POST /webhook`, which takes an asynchronous result (`email`, with `person` and `company` objects) and completes a pending row for that email.
- Serves `POST /hooks/purge`, which writes one audit event and returns `{ "ok": true }`.

Clearbit Enrichment does not:

- Hold a Clearbit API key. The platform attaches the key bound to each role. `POST /hooks/enable` and `POST /hooks/configure` always return `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE`.
- Complete a Clearbit call when the platform's authenticated send does not complete. The call returns `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE`.
- Read settings from the install or from a request. The defaults in section 4 always apply, and no install can change them. A value such as `audit_api_calls_enabled` or `enrichment_cache_ttl_hours` in a request body is ignored.
- Write the events `extension.clearbit-enrichment.enrichment.completed` or `extension.clearbit-enrichment.async.delivered`. Both depend on a setting that is `false`.
- Verify a webhook signature. It declares no webhook ingress and holds no signing secret. `/webhook` is a route under the runtime API prefix, open to any caller the gateway admits to that API.
- Fire a workflow, start a trigger when an asynchronous result arrives, or react to a contact being created. The flag `auto_enrich_on_contact_create` is declared and no code reads it.
- Offer a Discovery (prospect search) route. No route, function or table exists for it.
- Write a CRM record, score a lead or call another extension.
- Show a Console page. It declares no Console surface.
- Reshape what Clearbit returns. A person, company or combined object is stored and returned as Clearbit sent it.

### Routes

The routes are served at `<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment<path>`. Every route is a `POST`. One sandbox function, `bff`, serves all of them.

| Route | What it does | Result |
|---|---|---|
| `/enrich/person` | Enriches a person by email | 200, from the cache or from Clearbit; 202 while pending |
| `/enrich/company` | Enriches a company by domain | 200, from the cache or from Clearbit |
| `/enrich/combined` | Enriches a person and company by email | 200, from the cache or from Clearbit; 202 while pending |
| `/autocomplete` | Suggests companies for a name | 200, or 400 for a short name |
| `/webhook` | Completes a pending row from an asynchronous result | 200, or 400 without an email |
| `/hooks/purge` | Writes the removal audit event | 200 |
| `/hooks/enable` | Always refuses | 503 |
| `/hooks/configure` | Always refuses | 503 |

The full request, response and error of each route is in the [API reference](api-reference.md).

## 3. Requirements

- A project with the extension installed (version 1.1.0) and consent given for the permissions in section 4.
- To call the routes: a token the gateway accepts for the extension's runtime API in the project.
- A Clearbit API key bound for each of the roles `clearbit-person`, `clearbit-company` and `clearbit-autocomplete`. The extension never reads it.

The extension declares three credential roles and no scope, Vault secret or plan feature of its own. The code does not state which role a route needs; the gateway applies its own rule for the runtime API.

## 4. Install and configure

Permissions the install asks you to consent to:

| Permission | Why |
|---|---|
| Authenticated send (`egress.authenticated_send`) for `clearbit-person`, `clearbit-company` and `clearbit-autocomplete` | Every Clearbit request is sent through the platform under one of these roles. |
| Read and write its own tables (`tables.read`, `tables.write`) | The extension uses the table in section 6. |

Credentials the manifest requires. Each is `http_basic` (API key as user name, empty password), issuer `operator-endpoint`; the operator binds the one Clearbit origin.

| Role | Use |
|---|---|
| `clearbit-person` | `/v2/people/find`, `/v2/combined/find` |
| `clearbit-company` | `/v2/companies/find` |
| `clearbit-autocomplete` | `/v1/companies/suggest` |

Settings. The extension reads no install setting, so the default below is the value in force. Setting a flag on the install, or sending a value in a request, changes nothing.

| Name | Type | Default | Effect of the default |
|---|---|---|---|
| `audit_api_calls_enabled` | boolean | `false` | No `enrichment.completed` and no `async.delivered` event is written. |
| `async_enrichment_enabled` | boolean | `true` | A Clearbit `202` for a person or combined request stores a pending row. |
| `auto_enrich_on_contact_create` | boolean | `false` | No code reads it. Nothing enriches on contact creation. |
| cache lifetime (not a manifest flag) | hours | `168` | A cached result is served for 168 hours (7 days). |

## 5. Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE` from an enrichment route or `/autocomplete` | The platform's authenticated send did not complete. No Clearbit response was received. | Check the binding of the role for that route, then retry. |
| `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE` from `/hooks/enable` or `/hooks/configure` | The routes always refuse. | Do not call them. |
| `400 CLEARBIT_INVALID_EMAIL` | The email is missing, not a string, or fails the pattern. | Send `email` as a string with the form `name@host.tld`. |
| `400 CLEARBIT_INVALID_DOMAIN` | The domain is missing or fails the pattern; a value with a scheme such as `https://` fails. | Send a bare host name. |
| `400 CLEARBIT_AUTOCOMPLETE_NAME_TOO_SHORT` | The name has fewer than 2 characters after trimming. | Send 2 or more characters. |
| `400` with `{ "error": "Webhook payload missing email field." }` from `/webhook` | The body has no non-empty string `email`, or is a string that is not JSON. | Send `email`. The error carries no code. |
| `/webhook` returns 200 and no row changes | No `pending` row exists for that email. | A pending row follows a Clearbit `202` for a person or combined request. |
| `404 CLEARBIT_PERSON_NOT_FOUND` or `404 CLEARBIT_DOMAIN_NOT_FOUND` | Clearbit had no record, or returned an empty object. | None; the key has no match. |
| `/enrich/combined` returns 200 with `{}` | Clearbit answered 404 and the combined route has no not-found error. The empty object is cached for 168 hours. | Treat `{}` as no match. |
| `/autocomplete` returns 200 whose `suggestions` is a Clearbit error body | The route returns any parsed JSON except for a 401. | Check the body before you use it. |
| `enrichment.completed` events are missing | The event is off and nothing turns it on. | None. |
| `401 CLEARBIT_API_KEY_INVALID` | Clearbit answered 401. | Replace the bound key. |
| `429 CLEARBIT_API_RATE_LIMITED` | Clearbit answered 429, or 401 with the type `rate_limit_exceeded`. | Retry after a pause. |
| `502 CLEARBIT_UPSTREAM_ERROR` | Clearbit answered with a body the extension cannot read. | Retry. |

## 6. What it stores and where it sends data

Tables, in the schema `k9o_<proj_id>_ext_clearbit_enrichment`:

**`clearbit_enrichments`**: one row per cache key. It holds the key, the lower-case email (null for a company row), the Clearbit result as JSON (null while pending), the status `completed` or `pending`, a correlation id, the time cached and the time it expires. A result can hold any personal data Clearbit returns. An expired row is not served and is not deleted; the next successful call for the same key replaces it. There is no retention job; rows stay until the table is dropped.

The extension's down migration drops the table.

Where it sends data: the extension hands the platform's authenticated send a `GET` under one of its three roles, with the header `Accept: application/json` and the lower-case email, domain or name URL-encoded in the query. The platform sends it to the Clearbit origin the operator bound.

Audit events the extension writes are in the [API reference](api-reference.md#6-events-the-extension-writes). A `/hooks/purge` call does not delete any row.

## 7. Limits

| Limit | Value |
|---|---|
| Cache lifetime | 168 hours (7 days), set when a result is stored |
| Autocomplete name | at least 2 characters after trimming; cut at 200 characters |
| Email | the pattern in the API reference; trimmed and stored lower case |
| Domain | the pattern in the API reference; a leading `www.` and everything from the first `/` are removed |
| Pending row | no expiry; replaced by the next request or by a delivery |
| Webhook body | an object (or a JSON string of one) with a non-empty string `email` |

The extension sets no rate limit, payload cap or page size of its own. A read of its tables returns what the platform's table API returns.

## 8. Placeholders

| Placeholder | Meaning |
|---|---|
| `<gateway-url>` | The base URL of the project's gateway. |
| `<project-slug>` | The project's slug. |
| `<project-id>` | The project's id. |
| `<operator-token>` | A token the gateway accepts for the extension's routes, read from the environment (`K9O_OPERATOR_TOKEN`). |
| `<person-email>` | The email address of the person to enrich. |
| `<company-domain>` | A company domain: a host name with no scheme and no path. |
| `<company-name>` | A company name to look up suggestions for. |
| `<company-field>` | The company object of an asynchronous delivery. |
| `<domain>` | The normalised company domain in a cache key. |
| `<email>` | The lower-case email in a cache key. |
| `<path>` | A route path from section 2. |
| `<person-field>` | The person object of an asynchronous delivery. |
| `<value>` | A value in a snippet or message. |

## 9. Where to go next

- [Usage guide](usage-guide.md): prepare the install, enrich, handle a pending result, read the rows, remove the extension.
- [API reference](api-reference.md): every route, table, setting, event and error.
