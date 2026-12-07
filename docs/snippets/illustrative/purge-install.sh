# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Write the removal audit event before you uninstall. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/clearbit-enrichment/api/clearbit-enrichment/hooks/purge" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'

# Status 200: { ok: true }. The route deletes no row; the down migration drops the table.
