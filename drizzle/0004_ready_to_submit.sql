-- v2.23.0: Add READY_TO_SUBMIT listing confirmation step (idempotent)
-- listings.status is TEXT in PostgreSQL, so no enum type alteration is required.
-- Existing listings_tenant_status_idx covers READY_TO_SUBMIT queries efficiently.

CREATE INDEX IF NOT EXISTS listings_tenant_status_idx
  ON listings (tenant_id, status);

CREATE INDEX IF NOT EXISTS listings_tenant_type_status_idx
  ON listings (tenant_id, type, status);

COMMENT ON COLUMN listings.status IS
  'DRAFT | PENDING_PAYMENT | READY_TO_SUBMIT | PAYMENT_CONFIRMED | PENDING_MODERATION | ACTIVE | REJECTED | SOLD | EXCHANGED | EXPIRED | DELETED';
