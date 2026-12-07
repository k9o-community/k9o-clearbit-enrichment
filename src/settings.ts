/**
 * Effective install settings for clearbit-enrichment.
 *
 * The platform offers no install-settings reader to an extension yet, so the
 * spec default applies and no request value is read. A caller (request body)
 * never decides the install's configuration.
 *
 * Defaults: the documented feature-flag defaults.
 */

export interface ClearbitSettings {
  /** Opt-in audit emit for enrichment.completed and async.delivered. */
  readonly auditApiCallsEnabled: boolean;
  /** Handle 202 Accepted async enrichment delivery via webhook. */
  readonly asyncEnrichmentEnabled: boolean;
  /** Cache TTL for enrichment results in hours; 0 disables the cache. */
  readonly enrichmentCacheTtlHours: number;
}

export const DEFAULT_SETTINGS: ClearbitSettings = Object.freeze({
  auditApiCallsEnabled: false,
  asyncEnrichmentEnabled: true,
  enrichmentCacheTtlHours: 168,
});

export function effectiveSettings(): ClearbitSettings {
  return DEFAULT_SETTINGS;
}
