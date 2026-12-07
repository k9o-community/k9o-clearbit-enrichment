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
