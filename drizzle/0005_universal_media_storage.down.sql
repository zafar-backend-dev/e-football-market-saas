-- Rollback migration for drizzle/0005_universal_media_storage.sql
-- Removes only the new media_assets linkage columns and table; preserves existing listing_images rows and image_data.

DROP INDEX IF EXISTS listing_images_media_asset_idx;

ALTER TABLE listing_images
  DROP COLUMN IF EXISTS media_asset_id,
  DROP COLUMN IF EXISTS telegram_file_unique_id,
  DROP COLUMN IF EXISTS width,
  DROP COLUMN IF EXISTS height,
  DROP COLUMN IF EXISTS media_type;

DROP INDEX IF EXISTS media_assets_tg_file_id_idx;
DROP INDEX IF EXISTS media_assets_tenant_sha256_uq;
DROP INDEX IF EXISTS media_assets_tenant_unique_file_uq;
DROP INDEX IF EXISTS media_assets_bot_idx;
DROP INDEX IF EXISTS media_assets_tenant_idx;

DROP TABLE IF EXISTS media_assets;

DELETE FROM system_settings WHERE setting_key = 'platform.media_storage_channel_id';
