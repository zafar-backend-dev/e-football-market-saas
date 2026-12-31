-- Idempotent migration for v2.14.0: BUY / SELL listing separation index
-- Existing listings rows and columns are fully preserved (backward-compatible).
-- SELL uses price_uzs + listing_images (1-8 mandatory).
-- BUY uses price_uzs as budget_uzs + description as buyer requirements (0 images).

CREATE INDEX IF NOT EXISTS listings_tenant_type_status_idx
  ON listings (tenant_id, type, status);

-- Ensure legacy NULL or empty listing types default safely to SELL
UPDATE listings
SET type = 'SELL'
WHERE type IS NULL OR BTRIM(type) = '';
