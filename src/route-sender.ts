/**
 * The production AuthenticatedSender, bound to ONE role (clearbit-person, clearbit-company or clearbit-autocomplete): asks the platform to send a request with that role's credential.
 *
 *   POST {baseUrl}/@{project}/extensions/{slug}/credentials/{role}/send
 *   body  { method, path, headers?, body? }         path only: the operator binds the origin (`operator-endpoint` role, one origin per role)
 *   reply { data: { status, headers, body, bodyEncoding } }
 *
 * The extension never holds the credential: the platform attaches it inside its own boundary. This code holds only the
 * frame's plugin token, which it sends to the platform's own route and nowhere else. The destination host is the one the operator
 * bound; a request whose target names a host, a scheme or a dot segment is refused before any call.
 */
import { ClearbitExtensionError, CLEARBIT_ERROR_CODE } from "./errors.ts";
import { CLEARBIT_ROLES, type AuthenticatedSender, type ClearbitRole, type SenderRequest, type SenderResponse } from "./outbound.ts";

export type RouteSenderContext = {
  baseUrl: string;
  projectSlug: string;
  extensionSlug: string;
  pluginToken: string;
};

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

function refuse(reason: string): ClearbitExtensionError {
  return new ClearbitExtensionError(CLEARBIT_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE, `The platform's authenticated send did not complete (${reason}). No Clearbit response was received.`);
}

/** A path-relative target: starts with one `/`, no scheme or host, no dot segments, no backslash. */
function checkTarget(target: unknown): string {
  if (typeof target !== "string" || !/^\/(?!\/)/.test(target) || /[\\\u0000-\u001f]/.test(target) || /(^|\/)\.\.?(\/|\?|$)/.test(target.split("?")[0]! + "/")) {
    throw refuse("bad_target");
  }
  return target;
}

export function createRouteSender(ctx: RouteSenderContext, boundRole: ClearbitRole, fetchImpl: Fetch = fetch as unknown as Fetch): AuthenticatedSender {
  if (!(CLEARBIT_ROLES as readonly string[]).includes(boundRole)) throw refuse("unknown_role");
  return {
    async send(role: string, request: SenderRequest): Promise<SenderResponse> {
      // One sender per role: an operation that asks this sender for another role would reach another origin's credential.
      if (role !== boundRole) throw refuse("role_mismatch");
      const target = checkTarget(request.url);
      const payload: Record<string, unknown> = { method: request.method, path: target };
      if (request.headers !== undefined) payload.headers = request.headers;
      if (request.body !== undefined) payload.body = request.body;

      const res = await fetchImpl(`${ctx.baseUrl}/@${encodeURIComponent(ctx.projectSlug)}/extensions/${encodeURIComponent(ctx.extensionSlug)}/credentials/${encodeURIComponent(boundRole)}/send`, {
        method: "POST",
        headers: { authorization: `Bearer ${ctx.pluginToken}`, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* not JSON */
      }
      if (!res.ok) {
        // The platform's code only; never its message, which could echo a request value.
        const j = json as { error?: { code?: unknown }; code?: unknown } | null;
        const code = typeof j?.error?.code === "string" ? j.error.code : typeof j?.code === "string" ? j.code : null;
        throw refuse(`platform ${res.status}${code ? ` ${code}` : ""}`);
      }
      const data = (json as { data?: { status?: unknown; headers?: unknown; body?: unknown; bodyEncoding?: unknown } } | null)?.data;
      if (data === undefined || typeof data.status !== "number") throw refuse("unreadable_reply");
      const raw = typeof data.body === "string" ? data.body : "";
      return {
        status: data.status,
        headers: (typeof data.headers === "object" && data.headers !== null ? data.headers : {}) as Record<string, string>,
        body: data.bodyEncoding === "base64" ? Buffer.from(raw, "base64").toString("utf8") : raw,
      };
    },
  };
}
