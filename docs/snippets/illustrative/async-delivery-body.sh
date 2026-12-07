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
