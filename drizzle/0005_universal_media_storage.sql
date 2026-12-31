-- v2.27.0: Universal Telegram Media Storage (Private Channel Bridge + Bot API file_id + PostgreSQL BYTEA)
-- Idempotent migration: creates media_assets table with UUID PK and links listing_images safely.
-- Does NOT drop or mutate existing listing_images rows.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bot_id INTEGER REFERENCES telegram_bots(id) ON DELETE SET NULL,
  uploader_user_id INTEGER REFERENCES tenant_users(id) ON DELETE SET NULL,
  telegram_file_id TEXT,
  telegram_file_unique_id TEXT,
  telegram_storage_channel_id TEXT,
  telegram_message_id TEXT,
  mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
  file_name TEXT NOT NULL DEFAULT 'media.jpg',
  file_size INTEGER NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  media_type TEXT NOT NULL DEFAULT 'photo',
  sha256_hash TEXT,
  data BYTEA,
  source TEXT NOT NULL DEFAULT 'webapp',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS media_assets_tenant_idx
  ON media_assets (tenant_id);

CREATE INDEX IF NOT EXISTS media_assets_bot_idx
  ON media_assets (bot_id);

CREATE UNIQUE INDEX IF NOT EXISTS media_assets_tenant_unique_file_uq
  ON media_assets (tenant_id, telegram_file_unique_id)
  WHERE telegram_file_unique_id IS NOT NULL AND telegram_file_unique_id <> '';

CREATE UNIQUE INDEX IF NOT EXISTS media_assets_tenant_sha256_uq
  ON media_assets (tenant_id, sha256_hash)
  WHERE sha256_hash IS NOT NULL AND sha256_hash <> '';

CREATE INDEX IF NOT EXISTS media_assets_tg_file_id_idx
  ON media_assets (telegram_file_id)
  WHERE telegram_file_id IS NOT NULL;

ALTER TABLE listing_images
  ADD COLUMN IF NOT EXISTS media_asset_id UUID REFERENCES media_assets(id) ON DELETE SET NULL;

ALTER TABLE listing_images
  ADD COLUMN IF NOT EXISTS telegram_file_unique_id TEXT;

ALTER TABLE listing_images
  ADD COLUMN IF NOT EXISTS width INTEGER;

ALTER TABLE listing_images
  ADD COLUMN IF NOT EXISTS height INTEGER;

ALTER TABLE listing_images
  ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'photo';

CREATE INDEX IF NOT EXISTS listing_images_media_asset_idx
  ON listing_images (media_asset_id);

COMMENT ON TABLE media_assets IS
  'Universal tenant-isolated media storage: Telegram file_id transport + permanent PostgreSQL BYTEA data served via /api/v1/media/:id';

-- Seed platform.media_storage_channel_id in system_settings (empty default; configured strictly by Super Admin UI)
INSERT INTO system_settings (setting_key, category, setting_value, value_type, is_sensitive, description)
VALUES (
  'platform.media_storage_channel_id',
  'PLATFORM',
  '',
  'string',
  false,
  'Media saqlash kanali ID (Private Channel)'
)
ON CONFLICT (setting_key) DO NOTHING;
