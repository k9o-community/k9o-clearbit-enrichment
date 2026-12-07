# Clearbit Enrichment usage guide

Tasks in the order you do them. For orientation, see the [README](README.md); for every field and error, see the [API reference](api-reference.md). Placeholders are listed in the README.

For: integrators and operators.

## Contents

1. [Prepare the install](#1-prepare-the-install)
2. [Enrich a person by email](#2-enrich-a-person-by-email)
3. [Enrich a company by domain](#3-enrich-a-company-by-domain)
4. [Enrich a person and company in one call](#4-enrich-a-person-and-company-in-one-call)
5. [Suggest companies for a name](#5-suggest-companies-for-a-name)
6. [Handle a pending result](#6-handle-a-pending-result)
7. [Read the stored enrichment rows](#7-read-the-stored-enrichment-rows)
8. [Check the audit events](#8-check-the-audit-events)
9. [Stop it and remove its data](#9-stop-it-and-remove-its-data)
10. [Follow the data end to end](#10-follow-the-data-end-to-end)

## 1. Prepare the install

**Goal**: Have a project in which a request to the extension reaches the extension's function.

**Before you start**: You are an operator of the project. No snippet belongs to this task, because the steps happen on the platform.

1. Install the extension in the project and consent to the permissions listed in the [README](README.md#4-install-and-configure).
2. Bind a Clearbit API key to each of the roles `clearbit-person`, `clearbit-company` and `clearbit-autocomplete`, with the one Clearbit origin that serves that role's routes. The platform holds the key and attaches it as `http_basic` (key as user name, empty password). The extension never reads it, and `POST /hooks/enable` and `POST /hooks/configure` refuse with `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE` whatever they are sent.
3. Get a token the gateway accepts for the extension's runtime API, and export it as `K9O_OPERATOR_TOKEN`.

**Check**: The extension is listed as installed in the project and your token is accepted by the gateway for its routes.

**When it goes wrong**:

- `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE` from `/hooks/enable` or `/hooks/configure`: the routes always refuse. Do not call them.
- A refusal from the gateway before the extension runs: the token is not accepted for this project's runtime API.

**Next**: enrich a person (task 2).

## 2. Enrich a person by email

**Goal**: Request the Clearbit person record for one email and see what the extension returns.

**Before you start**: Task 1 is done. A live `completed` row `person:<email>` in `clearbit_enrichments` answers the call; otherwise the extension sends the request under `clearbit-person`.

1. Send the request. The extension trims and lower-cases the email, checks it against the email pattern, and reads the cache.

`snippets/illustrative/enrich-person.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Enrich one person by email. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment/enrich/person" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "email": "<person-email>"
}'

# Status 200: The body is the Clearbit person object, unchanged.
# Status 202: Clearbit queued the lookup. A pending row is stored; the result arrives on /webhook.
# Code CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE: The platform's authenticated send did not complete. Check the binding of clearbit-person, then retry.
# Code CLEARBIT_PERSON_NOT_FOUND: No Clearbit person record for this email.
```

**Check**: The call returns the Clearbit object with status 200, from the cache or from Clearbit. A refusal returns the code and status in the API reference and writes no row.

**When it goes wrong**:

- `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE`: the platform's authenticated send did not complete. Check the binding of `clearbit-person`.
- `400 CLEARBIT_INVALID_EMAIL`: the email is missing or fails the pattern.
- `404 CLEARBIT_PERSON_NOT_FOUND`: Clearbit had no record; nothing is cached.

**Next**: enrich a company (task 3).

## 3. Enrich a company by domain

**Goal**: Request the Clearbit company record for one domain.

**Before you start**: As for task 2. The cache key is `company:<domain>`.

1. Send the request. The extension trims and lower-cases the domain, removes a leading `www.` and everything from the first `/`, and checks the result against the domain pattern. A value with a scheme, such as `https://example.com`, fails the pattern.

`snippets/illustrative/enrich-company.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Enrich one company by domain. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment/enrich/company" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "domain": "<company-domain>"
}'

# Status 200: The body is the Clearbit company object, unchanged.
# Status 202: Clearbit queued the lookup. No row is stored for a company.
# Code CLEARBIT_DOMAIN_NOT_FOUND: No Clearbit company record for this domain.
# Code CLEARBIT_INVALID_DOMAIN: The domain is not a bare host name, for example it carries a scheme.
```

**Check**: The call returns the company object with status 200, from the cache or from Clearbit.

**When it goes wrong**:

- `400 CLEARBIT_INVALID_DOMAIN`: send a bare host name.
- `202` for a company: the lookup is queued at Clearbit, and the extension stores no row and has no route that completes it. Call again later.

**Next**: enrich both at once (task 4).

## 4. Enrich a person and company in one call

**Goal**: Request the combined Clearbit record for one email.

**Before you start**: As for task 2. The cache key is `combined:<email>`.

1. Send the request.

`snippets/illustrative/enrich-combined.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Enrich a person and their company in one call. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment/enrich/combined" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "email": "<person-email>"
}'

# Status 200: The body is the Clearbit combined object, unchanged. An empty object means Clearbit had no match.
# Status 202: Clearbit queued the lookup. A pending row is stored; the result arrives on /webhook.
```

**Check**: The call returns the combined object with status 200, from the cache or from Clearbit. The combined route has no not-found error: a Clearbit 404 returns `200` with `{}`, and the extension caches that empty object for 168 hours.

**When it goes wrong**:

- `200` with `{}`: Clearbit had no match. Treat it as no match.
- `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE`: the platform's authenticated send did not complete. Check the binding of `clearbit-person`.

**Next**: suggest companies (task 5).

## 5. Suggest companies for a name

**Goal**: Get company suggestions for text a user typed.

**Before you start**: As for task 2. The route has no cache, so every call goes to Clearbit.

1. Send the name. The extension trims it, refuses fewer than 2 characters, and cuts it at 200 characters.

`snippets/illustrative/autocomplete-company.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Suggest companies for a name typed by a user. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment/autocomplete" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "name": "<company-name>"
}'

# Status 200: body.suggestions is the JSON Clearbit returned, unchanged.
# Code CLEARBIT_AUTOCOMPLETE_NAME_TOO_SHORT: Fewer than 2 characters after trimming. Nothing was sent.
```

**Check**: A 200 returns `{ "suggestions": <the JSON Clearbit returned> }`.

**When it goes wrong**:

- `400 CLEARBIT_AUTOCOMPLETE_NAME_TOO_SHORT`: send 2 or more characters.
- `503 CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE`: the platform's authenticated send did not complete. Check the binding of `clearbit-autocomplete`.

**Next**: handle a pending result (task 6).

## 6. Handle a pending result

**Goal**: Complete a pending person or combined row from an asynchronous Clearbit result.

**Before you start**: A person or combined request returned `202` and stored a pending row.

1. Send the result to `/webhook`. The body is an object with a non-empty string `email`, and optional objects `person` and `company`. A body sent as a JSON string is parsed first.

`snippets/illustrative/async-delivery-body.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# The body that POST /webhook accepts for an asynchronous result, and the call that sends it.
# Reads the access token from K9O_OPERATOR_TOKEN. The values stand for what Clearbit delivers.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment/webhook" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "email": "<person-email>",
  "person": {
    "<person-field>": "<value>"
  },
  "company": {
    "<company-field>": "<value>"
  }
}'

# Status 200: { ok: true } is returned whether or not a pending row existed for this email.
# Status 400: The body has no usable email. The error body is { error: string } and carries no code.
```

**Check**: If a `pending` combined row existed for the email, its `async_status` is `completed` and its `result` is `{ "person": ..., "company": ... }`. If a `pending` person row existed and the delivery has `person`, that row's `result` is the person object. Both rows expire after 168 hours.

**When it goes wrong**:

- `400` with `Webhook payload missing email field.`: send `email`.
- `200` and no change: no pending row existed for that email. The route writes nothing then.

**Next**: read the rows (task 7).

## 7. Read the stored enrichment rows

**Goal**: Read the rows stored for one email.

**Before you start**: You have a plugin token for the project with the extension's own tables granted.

1. Fill the placeholders and run the snippet. It queries `clearbit_enrichments` by `email` and prints each row's key, status and times.

`snippets/illustrative/read-enrichments.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Read the stored enrichment rows for one email with the extension client. Run it inside a function or script that
// holds a plugin token for the project, with the extension's own tables granted to it.

import { createExtensionClient } from "@k9o/extension-runtime";

const k9o = createExtensionClient({
  context: {
    pluginToken: process.env["K9O_PLUGIN_TOKEN"] ?? "",
    baseUrl: "<gateway-url>",
    projectId: "<project-id>",
    projectSlug: "<project-slug>",
  },
});

const { rows } = await k9o.tables.query("clearbit_enrichments", { email: "<person-email>" }, { limit: 50 });
for (const row of rows) {
  console.log(row["cache_key"], row["async_status"], row["cached_at"], row["expires_at"]);
}
```

**Check**: The output lists `person:<email>` and `combined:<email>` rows for that email. A company row has a null `email`, so it does not appear here; query by `cache_key` for it.

**When it goes wrong**:

- No rows: no enrichment for that email has been stored, or every call failed.
- A table access error: the token does not hold read access to the extension's tables.

**Next**: check the audit events (task 8).

## 8. Check the audit events

**Goal**: Know which audit events the extension writes.

**Before you start**: The extension is installed.

1. Call `POST /hooks/purge` only when you remove the extension (task 9). It writes `extension.clearbit-enrichment.install.removed`.
2. The events `extension.clearbit-enrichment.enrichment.completed` and `extension.clearbit-enrichment.async.delivered` are not written: `audit_api_calls_enabled` is `false`, and no install or request value changes it.

**Check**: The audit record shows no `enrichment.completed` or `async.delivered` event after an enrichment call or a delivery.

**When it goes wrong**: You expect an event after a call: the extension writes none. Read the stored rows instead (task 7).

**Next**: stop it (task 9).

## 9. Stop it and remove its data

**Goal**: Stop the extension and remove the stored data.

**Before you start**: You know whether you need the rows: removal drops them.

1. Call `POST /hooks/purge`.

`snippets/illustrative/purge-install.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Write the removal audit event before you uninstall. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment/hooks/purge" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'

# Status 200: { ok: true }. The route deletes no row; the down migration drops the table.
```

2. Remove the Clearbit keys bound for `clearbit-person`, `clearbit-company` and `clearbit-autocomplete`.
3. Uninstall the extension. The down migration drops `clearbit_enrichments`.

**Check**: The audit record shows the removal event, and the table is absent after uninstall.

**When it goes wrong**: Rows remain after `POST /hooks/purge`: the route does not delete rows; the down migration does.

**Next**: none.

## 10. Follow the data end to end

**Goal**: Know what arrives, where it is stored and what leaves.

**Arrives**:

- An enrichment request on `/enrich/person`, `/enrich/company`, `/enrich/combined` or `/autocomplete`, with an email, a domain or a name.
- An asynchronous result on `/webhook`: an email with optional `person` and `company` objects.

**Stored**:

- `clearbit_enrichments`: a Clearbit result object per key after a request returns 200, a pending row after a person or combined `202`, and a completed row after `/webhook` finds a pending row.

**Leaves**:

- A `GET` (`/v2/people/find`, `/v2/companies/find`, `/v2/combined/find` or `/v1/companies/suggest`) carrying the email, domain or name, sent by the platform to the Clearbit origin bound for the role.
- Audit events, as listed in the API reference.

**Check**: After an autocomplete call, no table changes. After `/webhook` with no pending row, no table changes.
