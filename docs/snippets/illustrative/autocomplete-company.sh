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
