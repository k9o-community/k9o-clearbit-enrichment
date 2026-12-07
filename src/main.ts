/**
 * k9o-clearbit-enrichment — main entry point.
 *
 * Install is not handled here. No extension holds a
 * vendor credential, at install, at rest or at use. The Clearbit API key is
 * bound by the platform and attached to outbound calls inside the platform
 * boundary; that authenticated-send verb is not extension-callable yet. Until
 * it is, enable/configure refuse rather than store a secret, and the outbound
 * operations (outbound.ts) refuse for the same reason.
 *
 * BFF routes:
 *   POST /enrich/person | /enrich/company | /enrich/combined | /autocomplete
 *   POST /webhook          (gateway verifies the signature at runtime)
 *   POST /hooks/enable | /hooks/configure   -> refuse
 *   POST /hooks/purge                       -> harmless (nothing is held)
 */

import type { BffNamespace, DispatchContext, ExtensionClient } from "@k9o/extension-runtime";
import type { AuthenticatedSender, ClearbitRole as Role } from "./outbound.ts";
import { ClearbitExtensionError, CLEARBIT_ERROR_CODE } from "./errors.ts";
import {
  handleEnrichPerson,
  handleEnrichCompany,
  handleEnrichCombined,
  handleAutocomplete,
  handleWebhook,
  type HandlerDeps,
} from "./handlers.ts";

/** Why every credential-handling entry point refuses. */
export const RETIRED_MESSAGE =
  "Clearbit install is retired until the platform's credential service is available. An extension may not hold a vendor API key, so the key is bound and attached by the platform, which does not offer authenticated send to extensions yet (ruling 2026-10-10).";

export {
  enrichPerson,
  enrichCompany,
  enrichCombined,
  autocompleteCompanies,
  refusingSender,
  CLEARBIT_PERSON_ROLE,
  CLEARBIT_COMPANY_ROLE,
  CLEARBIT_AUTOCOMPLETE_ROLE,
  CLEARBIT_ROLES,
  type ClearbitRole,
  type ClearbitResult,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "./outbound.ts";
export { normaliseAsyncDelivery, type AsyncDelivery } from "./webhook.ts";

function retired(): ClearbitExtensionError {
  return new ClearbitExtensionError(CLEARBIT_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE, RETIRED_MESSAGE);
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function install(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function configure(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: nothing is held, so there is nothing to clear. */
export function uninstall(): void {}

type Req = { body?: unknown };
const bodyOf = (req: Req) => (req.body ?? null) as Record<string, unknown> | null;

/** The routes this package serves. */
export const ROUTE_PATHS = [
  "/hooks/enable",
  "/hooks/configure",
  "/hooks/purge",
  "/enrich/person",
  "/enrich/company",
  "/enrich/combined",
  "/autocomplete",
  "/webhook",
] as const;

/**
 * Register the BFF routes on a `bff` namespace. Importing this module creates no client and registers nothing; the callback
 * client is built from each request's dispatch context, because the plugin token rides each frame and a load-time client goes
 * stale in a warm sandbox.
 */
export function registerRoutes(
  bff: BffNamespace,
  clientFor: (ctx: DispatchContext) => Pick<ExtensionClient, "tables" | "audit">,
  senderFor?: (ctx: DispatchContext, role: Role) => AuthenticatedSender,
): void {
  const depsFor = (ctx: DispatchContext): HandlerDeps => {
    const k9o = clientFor(ctx);
    const deps: HandlerDeps = { tables: k9o.tables as unknown as HandlerDeps["tables"], audit: k9o.audit as unknown as HandlerDeps["audit"] };
    if (senderFor) deps.senderFor = (role) => senderFor(ctx, role);
    return deps;
  };

  bff.handle("/hooks/enable", async () => install());
  bff.handle("/hooks/configure", async () => configure());

  bff.handle("/hooks/purge", async (_req, ctx) => {
    await clientFor(ctx).audit.emit("extension.clearbit-enrichment.install.removed", {});
    return { status: 200, body: { ok: true } };
  });

  bff.handle("/enrich/person", async (req, ctx) => handleEnrichPerson(bodyOf(req), depsFor(ctx)));
  bff.handle("/enrich/company", async (req, ctx) => handleEnrichCompany(bodyOf(req), depsFor(ctx)));
  bff.handle("/enrich/combined", async (req, ctx) => handleEnrichCombined(bodyOf(req), depsFor(ctx)));
  bff.handle("/autocomplete", async (req, ctx) => handleAutocomplete(bodyOf(req), depsFor(ctx)));

  bff.handle("/webhook", async (req, ctx) => {
    const raw = req.body;
    let payload: unknown = raw;
    if (typeof raw === "string") {
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = null;
      }
    }
    return handleWebhook(payload, depsFor(ctx));
  });
}
