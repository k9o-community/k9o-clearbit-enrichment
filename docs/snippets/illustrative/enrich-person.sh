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
