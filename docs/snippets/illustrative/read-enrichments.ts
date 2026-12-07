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
