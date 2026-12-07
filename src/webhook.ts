/**
 * Clearbit async enrichment delivery — pure normaliser.
 *
 * Holds no secret. Signature verification is the gateway's job at runtime; this
 * module only shapes an already-verified payload.
 */

export type AsyncDelivery = {
  email: string;
  person?: Record<string, unknown>;
  company?: Record<string, unknown>;
};

/** Returns null when the payload carries no usable email. */
export function normaliseAsyncDelivery(payload: unknown): AsyncDelivery | null {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  const email = typeof p["email"] === "string" ? p["email"].trim().toLowerCase() : "";
  if (!email) return null;
  const out: AsyncDelivery = { email };
  const person = p["person"];
  const company = p["company"];
  if (person && typeof person === "object" && !Array.isArray(person)) {
    out.person = person as Record<string, unknown>;
  }
  if (company && typeof company === "object" && !Array.isArray(company)) {
    out.company = company as Record<string, unknown>;
  }
  return out;
}
