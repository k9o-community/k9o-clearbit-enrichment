/**
 * The packaged sandbox function for clearbit-enrichment: one invoke server hosting the BFF routes (`k9o.bff.dispatch`).
 * `bun run build:function` bundles it to dist/function/background.js. The callback client is built per frame from the dispatch
 * context; the registry client is built from an inert boot context and does no I/O.
 *
 * Vendor calls go through a route sender bound to one role per operation (clearbit-person, clearbit-company, clearbit-autocomplete);
 * the sender posts a path to the platform's credential route and never names a host. The operator binds each role's origin.
 */
import { createExtensionClient, startInvokeServer } from "@k9o/extension-runtime";
import { registerRoutes } from "./main.ts";
import { createRouteSender } from "./route-sender.ts";

const EXTENSION_SLUG = "clearbit-enrichment";

const registry = createExtensionClient({
  context: { pluginToken: "boot-inert", baseUrl: "http://127.0.0.1:0", projectId: "boot", projectSlug: "boot" },
});

registerRoutes(
  registry.bff,
  (ctx) => createExtensionClient({ context: ctx.client }),
  (ctx, role) => {
    const { baseUrl, projectSlug, pluginToken, extensionSlug } = ctx.client;
    if (baseUrl === undefined || projectSlug === undefined || pluginToken === undefined) {
      throw new Error("dispatch context incomplete: the frame carries no baseUrl, projectSlug or pluginToken");
    }
    return createRouteSender({ baseUrl, projectSlug, extensionSlug: extensionSlug ?? EXTENSION_SLUG, pluginToken }, role);
  },
);

startInvokeServer(registry.functions, { bff: registry.bff, hooks: registry.hooks, webhookIngress: registry.webhookIngress });
