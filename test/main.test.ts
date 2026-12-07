import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";
import * as main from "../src/main.ts";
import { install, configure, uninstall, RETIRED_MESSAGE } from "../src/main.ts";
import { CLEARBIT_ERROR_CODE } from "../src/errors.ts";

describe("clearbit-enrichment manifest", () => {
  test("slug", () => {
    expect(manifest.slug).toBe("clearbit-enrichment");
  });

  test("requires exactly three operator-endpoint http_basic roles, each with a purpose of at most 200 characters", () => {
    expect((manifest.requires ?? []).map((r) => [r.role, r.shape, (r as { issuer?: string }).issuer])).toEqual([
      ["clearbit-person", "http_basic", "operator-endpoint"],
      ["clearbit-company", "http_basic", "operator-endpoint"],
      ["clearbit-autocomplete", "http_basic", "operator-endpoint"],
    ]);
    for (const r of manifest.requires ?? []) {
      const purpose = (r as { purpose?: string }).purpose ?? "";
      expect(purpose.length).toBeGreaterThan(0);
      expect(purpose.length).toBeLessThanOrEqual(200);
      expect(Object.keys(r).sort()).toEqual(["issuer", "purpose", "role", "shape"]);
    }
  });

  test("permissions are pinned exactly: one authenticated_send per role, no other egress", () => {
    expect(manifest.permissions).toEqual([
      { domain: "egress", action: "authenticated_send", qualifier: ["clearbit-person"] },
      { domain: "egress", action: "authenticated_send", qualifier: ["clearbit-company"] },
      { domain: "egress", action: "authenticated_send", qualifier: ["clearbit-autocomplete"] },
      { domain: "tables", action: "read", qualifier: "_self" },
      { domain: "tables", action: "write", qualifier: "_self" },
    ]);
    const egress = manifest.permissions.filter((p) => p.domain === "egress");
    expect(egress).toHaveLength(3);
    expect(egress.every((p) => p.action === "authenticated_send")).toBe(true);
    expect(manifest.permissions.some((p) => p.domain === "webhooks")).toBe(false); // back with the ingress build
    expect(JSON.stringify(manifest)).not.toContain("destinationHosts");
  });

  test("declares no hooks and no webhook ingress", () => {
    const m = manifest as Record<string, unknown>;
    expect(m["hooks"]).toBeUndefined();
    expect(m["webhookIngress"]).toBeUndefined();
    expect(m["webhook_ingress"]).toBeUndefined();
  });
});

describe("retired entry points", () => {
  test("install and configure refuse with the typed code whatever they are given", async () => {
    for (const fn of [install, configure]) {
      for (const args of [[], [{ api_key: "sk_live_abc" }], [{}, {}]]) {
        let err: unknown;
        try {
          await fn(...args);
        } catch (e) {
          err = e;
        }
        expect((err as { code?: string }).code).toBe(CLEARBIT_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE);
        expect((err as Error).message).toBe(RETIRED_MESSAGE);
        expect((err as Error).message).not.toContain("sk_live_abc");
      }
    }
  });

  test("uninstall is a harmless no-op", () => {
    expect(uninstall()).toBeUndefined();
  });

  test("main re-exports the outbound seam", () => {
    for (const k of ["enrichPerson", "enrichCompany", "enrichCombined", "autocompleteCompanies", "refusingSender", "CLEARBIT_PERSON_ROLE", "CLEARBIT_COMPANY_ROLE", "CLEARBIT_AUTOCOMPLETE_ROLE"]) {
      expect((main as Record<string, unknown>)[k]).toBeDefined();
    }
  });
});

describe("no vendor-credential custody in src", () => {
  const srcDir = join(import.meta.dir, "..", "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));

  test("src has files to check and no auth.ts", () => {
    expect(files).toContain("outbound.ts");
    expect(files).not.toContain("auth.ts");
  });

  test("no src file mentions kibo, client_secret, refresh_token, Authorization or process.env", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      for (const needle of [/kibo/i, /client_secret/i, /refresh_token/i, /authorization/i, /process\.env/]) {
        // route-sender.ts sends the frame's plugin token to the platform's own route as a Bearer header; that is not a vendor credential.
        if (f === "route-sender.ts" && needle.source === "authorization") continue;
        if (needle.test(text)) offenders.push(`${f}: ${needle}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("outbound.ts neither imports the extension client nor calls fetch", () => {
    const text = readFileSync(join(srcDir, "outbound.ts"), "utf8");
    expect(text).not.toContain("@k9o/extension-runtime");
    expect(/\bfetch\s*\(/.test(text)).toBe(false);
  });

  test("no src file names a vendor host", () => {
    for (const f of files) {
      // background.ts builds its registry client from an inert boot context; that loopback literal is the only URL allowed.
      const text = readFileSync(join(srcDir, f), "utf8").replace(f === "background.ts" ? /"http:\/\/127\.0\.0\.1:0"/g : /$^/, "");
      expect(text).not.toMatch(/https?:\/\//);
    }
  });
});

describe("no module-load client, and per-request wiring", () => {
  test("importing main.ts creates no client (it needs no K9O_PLUGIN_TOKEN)", () => {
    const src = readFileSync(join(import.meta.dir, "..", "src", "main.ts"), "utf8");
    expect(src).not.toMatch(/createExtensionClient\s*\(/);
  });

  test("registerRoutes registers every route and builds a client from each request's dispatch context", async () => {
    const registered = new Map<string, (req: { body?: unknown }, ctx: { client: { tag: string } }) => Promise<unknown>>();
    const bff = { handle: (p: string, h: never) => void registered.set(p, h) };
    const built: string[] = [];
    main.registerRoutes(bff as never, (ctx) => {
      built.push((ctx as unknown as { client: { tag: string } }).client.tag);
      return { tables: { query: async () => ({ rows: [] }), upsert: async () => {} }, audit: { emit: async () => {} } } as never;
    });
    expect([...registered.keys()]).toEqual([...main.ROUTE_PATHS]);
    await registered.get("/hooks/purge")!({}, { client: { tag: "frame-1" } });
    await registered.get("/hooks/purge")!({}, { client: { tag: "frame-2" } });
    expect(built).toEqual(["frame-1", "frame-2"]);
  });

  test("each route asks for the sender of its own role", async () => {
    const registered = new Map<string, (req: { body?: unknown }, ctx: unknown) => Promise<unknown>>();
    const bff = { handle: (p: string, h: never) => void registered.set(p, h) };
    const asked: string[] = [];
    main.registerRoutes(
      bff as never,
      () => ({ tables: { query: async () => ({ rows: [] }), upsert: async () => {} }, audit: { emit: async () => {} } }) as never,
      (_ctx, role) => ({ async send() { asked.push(role); return { status: 200, headers: {}, body: "[]" }; } }),
    );
    const call = async (path: string, body: unknown) => registered.get(path)!({ body }, {}).catch(() => undefined);
    await call("/enrich/person", { email: "a@b.co" });
    await call("/enrich/combined", { email: "a@b.co" });
    await call("/enrich/company", { domain: "acme.com" });
    await call("/autocomplete", { name: "acme" });
    expect(asked).toEqual(["clearbit-person", "clearbit-person", "clearbit-company", "clearbit-autocomplete"]);
  });

  test("the manifest names the host function and grants table read and write on its own tables", () => {
    const m = manifest as unknown as Record<string, any>;
    expect(m.surfaces.runtime_api.function).toBe("bff");
    expect(m.surfaces.background_logic.functions.map((f: { name: string; tier: string }) => [f.name, f.tier])).toEqual([["bff", "sandbox"]]);
    expect(m.permissions).toContainEqual({ domain: "tables", action: "read", qualifier: "_self" });
    expect(m.permissions).toContainEqual({ domain: "tables", action: "write", qualifier: "_self" });
  });
});
