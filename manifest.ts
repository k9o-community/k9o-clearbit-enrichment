/**
 * k9o-clearbit-enrichment — B2B lead-intelligence Circuit connector.
 *
 * This package holds NO vendor credential. It
 * declares three `operator-endpoint` http_basic roles under `requires`
 * (API key as username, empty password): clearbit-person, clearbit-company and
 * clearbit-autocomplete. An operator-endpoint role binds exactly one origin and
 * refuses destinationHosts, and Clearbit serves these routes from three hosts,
 * so each host gets its own role and its own authenticated_send grant. The
 * platform binds the key, builds the Authorization header and attaches it.
 * Outbound calls (src/outbound.ts) build a path-relative request and hand it to
 * a route sender bound to one role (src/route-sender.ts); the handlers refuse
 * with CLEARBIT_CREDENTIAL_BROKER_UNAVAILABLE when no sender is supplied.
 * Install/configure are retired.
 *
 * No `hooks` and no webhook ingress declared (the old ingress declaration named a
 * stored webhook secret). The routes are served by the sandbox function `bff`
 * (src/background.ts), named as runtime_api.function.
 *
 * DESTINATION NOTE: the extension names no host. The operator binds, per role,
 * the origin that serves its routes: clearbit-person for /v2/people/find and
 * /v2/combined/find, clearbit-company for /v2/companies/find,
 * clearbit-autocomplete for /v1/companies/suggest.
 *
 * Operations: person, company and combined enrichment, company autocomplete.
 * The async-delivery /webhook handler keeps only a pure normaliser (no secret).
 *
 * Schema (k9o_<proj_id>_ext_clearbit_enrichment):
 *   - clearbit_enrichments: enrichment results + async delivery status
 */

import type { Manifest, Permission, FeatureFlagDeclaration } from "@k9o/extension-manifest";
import { MANIFEST_VERSION_V2_LAUNCH } from "@k9o/extension-manifest";

type SecretsPermission = {
  readonly resource: "secrets";
  readonly action: "read";
  readonly qualifier: string;
};

type ExtendedPermission = Permission | SecretsPermission;

type NumericFeatureFlag = {
  readonly key: string;
  readonly default: number;
  readonly description: string;
  readonly scope: "project" | "extension" | "runtime";
};

type AnyFeatureFlag = FeatureFlagDeclaration | NumericFeatureFlag;

type ClearbitManifest = Omit<Manifest, "permissions" | "feature_flags"> & {
  readonly permissions: readonly ExtendedPermission[];
  readonly feature_flags?: readonly AnyFeatureFlag[];
};

export const manifest: ClearbitManifest = {
  manifest_version: MANIFEST_VERSION_V2_LAUNCH,
  slug: "clearbit-enrichment",
  name: "Clearbit Enrichment",
  version: "1.1.0",

  publisher: {
    name: "Kilimanjaro",
    url: "https://kilimanjaro.dev"
  },

  description:
    "Clearbit Enrichment: enrich emails and domains with person and company intelligence — job title, seniority, company size, tech-stack, funding — with async webhook delivery for un-indexed contacts.",

  permissions: [
    { domain: "egress", action: "authenticated_send", qualifier: ["clearbit-person"] },
    { domain: "egress", action: "authenticated_send", qualifier: ["clearbit-company"] },
    { domain: "egress", action: "authenticated_send", qualifier: ["clearbit-autocomplete"] },
    { domain: "tables", action: "read", qualifier: "_self" },
    { domain: "tables", action: "write", qualifier: "_self" },
  ],

  requires: [
    {
      role: "clearbit-person",
      issuer: "operator-endpoint",
      shape: "http_basic",
      purpose: "Person and combined enrichment by email (/v2/people/find, /v2/combined/find). HTTP Basic, API key as username; the operator binds the one Clearbit origin.",
    },
    {
      role: "clearbit-company",
      issuer: "operator-endpoint",
      shape: "http_basic",
      purpose: "Company enrichment by domain (/v2/companies/find). HTTP Basic, API key as username; the operator binds the one Clearbit origin.",
    },
    {
      role: "clearbit-autocomplete",
      issuer: "operator-endpoint",
      shape: "http_basic",
      purpose: "Company name autocomplete (/v1/companies/suggest). HTTP Basic, API key as username; the operator binds the one Clearbit origin.",
    },
  ],

  surfaces: {
    console: null,
    runtime_api: { function: "bff" },
    background_logic: {
      runtime_tier: "wasm",
      functions: [
        {
          name: "bff",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Serves the person, company, combined and autocomplete routes, the webhook route and their cache table.",
        },
      ],
    },
  },

  schema: {
    tables: ["clearbit_enrichments"],
    migrations: "./migrations/",
  },

  // Non-boolean settings are install configuration, not feature flags (boolean defaults only).
  // They are read from the request body by the handlers, which carry the defaults:
  //   enrichment_cache_ttl_hours = 168
  feature_flags: [
    {
      key: "audit_api_calls_enabled",
      default: false,
      description: "Emit extension.clearbit-enrichment.enrichment.completed audit events per enrichment call.",
      scope: "project",
    },
    {
      key: "async_enrichment_enabled",
      default: true,
      description: "Handle 202 Accepted async enrichment delivery via webhook. Disabling silently drops async results.",
      scope: "project",
    },
    {
      key: "auto_enrich_on_contact_create",
      default: false,
      description: "Trigger combined enrichment automatically when a contact is created in a monitored collection.",
      scope: "project",
    },
  ] satisfies readonly AnyFeatureFlag[],

  // Caches keyed by email are contact on the email (person and combined rows); company rows carry email NULL.
  personal_data: [
    {
      table: "clearbit_enrichments",
      subject_kind: "contact",
      subject_column: "email",
      columns: [
        { name: "email", class: "contact" },
        { name: "cache_key", class: "content" },
        { name: "result", class: "content" },
      ],
    },
  ],
  attribution: {
    built_by: "kilimanjaro",
    function_category: "data-enrichment",
  },

};
