-- v2.28.0: Centralized Media Storage Bot Token (platform.media_storage_bot_token)
-- Idempotent migration: seeds an empty encrypted-secret row in system_settings.
-- The token is configured ONLY through the Super Admin Settings UI (AES-256-GCM at rest). Never in .env.

INSERT INTO system_settings (setting_key, category, setting_value, value_type, is_sensitive, description)
VALUES (
  'platform.media_storage_bot_token',
  'PLATFORM',
  '',
  'secret',
  true,
  'Media saqlash bot tokeni (Storage Bot Token)'
)
ON CONFLICT (setting_key) DO NOTHING;
