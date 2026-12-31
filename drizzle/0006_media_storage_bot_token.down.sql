-- Rollback migration for drizzle/0006_media_storage_bot_token.sql
-- Removes platform.media_storage_bot_token from system_settings.

DELETE FROM system_settings WHERE setting_key = 'platform.media_storage_bot_token';
