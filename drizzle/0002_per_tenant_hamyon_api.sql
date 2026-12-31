-- Migration: 0002_per_tenant_hamyon_api.sql
-- Migrates Hamyon API integration from global (tenant_id IS NULL) to strict per-tenant configuration.
-- Idempotent and safe to re-run:
--   * Disables the global HAMYON_API row (never deletes it, never clears encrypted_credentials).
--   * Enforces unique (integration_type, tenant_id) for tenant rows and unique (integration_type) for global rows.
--   * Never alters payment_orders, payment_callbacks, payment_transactions, or existing tenant configurations.
--   * Never copies the global shop_key to any tenant.

BEGIN;

-- 1. Safely disable global HAMYON_API record without deleting history or credentials
UPDATE integration_settings
SET
  is_enabled = false,
  connection_status = CASE
    WHEN connection_status = 'CONNECTED' THEN 'DISABLED'
    ELSE connection_status
  END,
  updated_at = now()
WHERE integration_type = 'HAMYON_API'
  AND tenant_id IS NULL
  AND (is_enabled = true OR connection_status = 'CONNECTED');

-- 2. Partial unique indexes prevent duplicate provider rows even when tenant_id IS NULL
CREATE UNIQUE INDEX IF NOT EXISTS integration_settings_tenant_type_uniq
  ON integration_settings (integration_type, tenant_id)
  WHERE tenant_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS integration_settings_global_type_uniq
  ON integration_settings (integration_type)
  WHERE tenant_id IS NULL;

-- 3. Remove placeholder card defaults from tenant_settings schema (does not overwrite real tenant rows)
ALTER TABLE tenant_settings
  ALTER COLUMN card_number SET DEFAULT '',
  ALTER COLUMN card_holder SET DEFAULT '';

COMMIT;
