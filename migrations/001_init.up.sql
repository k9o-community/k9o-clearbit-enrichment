-- clearbit-enrichment: initial schema
-- Schema: k9o_<proj_id>_ext_clearbit_enrichment

CREATE TABLE IF NOT EXISTS clearbit_enrichments (
  cache_key     TEXT        NOT NULL PRIMARY KEY,
  email         TEXT,
  result        JSONB,
  async_status  TEXT        NOT NULL DEFAULT 'completed' CHECK (async_status IN ('completed', 'pending')),
  correlation_id TEXT,
  cached_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_clearbit_enrichments_email ON clearbit_enrichments (email);
CREATE INDEX IF NOT EXISTS idx_clearbit_enrichments_pending ON clearbit_enrichments (async_status) WHERE async_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_clearbit_enrichments_expires ON clearbit_enrichments (expires_at);
