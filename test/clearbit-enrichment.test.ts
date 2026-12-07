import { describe, expect, test } from "bun:test";
import {
  validateEmail,
  validateDomain,
  validateAutocompleteName,
  enrichmentCacheKey,
  normalisedEmail,
  normalisedDomain,
} from "../src/validate.ts";
import { ClearbitExtensionError, CLEARBIT_ERROR_CODE } from "../src/errors.ts";

describe("validateEmail", () => {
  test("accepts valid email and normalises to lowercase", () => {
    expect(validateEmail("ALEX@ACME.COM")).toBe("alex@acme.com");
  });

  test("trims surrounding whitespace", () => {
    expect(validateEmail("  user@example.com  ")).toBe("user@example.com");
  });

  test("throws INVALID_EMAIL for missing @ symbol", () => {
    let err: ClearbitExtensionError | null = null;
    try { validateEmail("notanemail"); } catch (e) { err = e as ClearbitExtensionError; }
    expect(err?.code).toBe(CLEARBIT_ERROR_CODE.INVALID_EMAIL);
  });

  test("throws INVALID_EMAIL for injection attempt", () => {
    let err: ClearbitExtensionError | null = null;
    try { validateEmail("a@b.com&api_key=stolen"); } catch (e) { err = e as ClearbitExtensionError; }
    expect(err?.code).toBe(CLEARBIT_ERROR_CODE.INVALID_EMAIL);
  });
});

describe("validateDomain", () => {
  test("strips www prefix and lowercases", () => {
    expect(validateDomain("WWW.ACME.COM")).toBe("acme.com");
  });

  test("strips path suffixes", () => {
    expect(validateDomain("acme.com/about")).toBe("acme.com");
  });

  test("throws INVALID_DOMAIN for empty string", () => {
    let err: ClearbitExtensionError | null = null;
    try { validateDomain(""); } catch (e) { err = e as ClearbitExtensionError; }
    expect(err?.code).toBe(CLEARBIT_ERROR_CODE.INVALID_DOMAIN);
  });

  test("throws INVALID_DOMAIN for injection attempt", () => {
    let err: ClearbitExtensionError | null = null;
    try { validateDomain("acme.com?domain=evil"); } catch (e) { err = e as ClearbitExtensionError; }
    expect(err?.code).toBe(CLEARBIT_ERROR_CODE.INVALID_DOMAIN);
  });
});

describe("validateAutocompleteName", () => {
  test("accepts 2+ character name", () => {
    expect(validateAutocompleteName("Ac")).toBe("Ac");
  });

  test("trims whitespace", () => {
    expect(validateAutocompleteName("  Acme  ")).toBe("Acme");
  });

  test("throws AUTOCOMPLETE_NAME_TOO_SHORT for single character", () => {
    let err: ClearbitExtensionError | null = null;
    try { validateAutocompleteName("A"); } catch (e) { err = e as ClearbitExtensionError; }
    expect(err?.code).toBe(CLEARBIT_ERROR_CODE.AUTOCOMPLETE_NAME_TOO_SHORT);
  });

  test("throws for empty string", () => {
    let err: ClearbitExtensionError | null = null;
    try { validateAutocompleteName(""); } catch (e) { err = e as ClearbitExtensionError; }
    expect(err?.code).toBe(CLEARBIT_ERROR_CODE.AUTOCOMPLETE_NAME_TOO_SHORT);
  });
});

describe("enrichmentCacheKey", () => {
  test("prefixes key with type", () => {
    expect(enrichmentCacheKey("person", "user@example.com")).toBe("person:user@example.com");
    expect(enrichmentCacheKey("company", "acme.com")).toBe("company:acme.com");
    expect(enrichmentCacheKey("combined", "user@example.com")).toBe("combined:user@example.com");
  });

  test("different types produce different keys for same value", () => {
    const email = "user@example.com";
    expect(enrichmentCacheKey("person", email)).not.toBe(enrichmentCacheKey("combined", email));
  });
});

describe("normalisedEmail", () => {
  test("lowercases and trims", () => {
    expect(normalisedEmail("  ALEX@ACME.COM  ")).toBe("alex@acme.com");
  });
});

describe("normalisedDomain", () => {
  test("strips www and lowercases", () => {
    expect(normalisedDomain("WWW.ACME.COM")).toBe("acme.com");
  });
});
