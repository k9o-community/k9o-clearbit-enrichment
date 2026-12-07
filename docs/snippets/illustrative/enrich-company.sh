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
