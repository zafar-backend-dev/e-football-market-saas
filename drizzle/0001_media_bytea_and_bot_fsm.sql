-- Migration: 0001_media_bytea_and_bot_fsm.sql
-- Adds PostgreSQL BYTEA binary image storage to listing_images and
-- persistent Telegram update deduplication + media group album buffering.

ALTER TABLE listing_images
  ADD COLUMN IF NOT EXISTS bot_id integer REFERENCES telegram_bots(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS telegram_file_id text,
  ADD COLUMN IF NOT EXISTS mime_type text NOT NULL DEFAULT 'image/jpeg',
  ADD COLUMN IF NOT EXISTS file_name text NOT NULL DEFAULT 'image.jpg',
  ADD COLUMN IF NOT EXISTS file_size integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS image_data bytea;

ALTER TABLE listing_images
  ALTER COLUMN url SET DEFAULT '';

CREATE INDEX IF NOT EXISTS listing_images_tenant_listing_sort_idx
  ON listing_images (tenant_id, listing_id, sort_order);

CREATE TABLE IF NOT EXISTS telegram_processed_updates (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bot_id integer NOT NULL REFERENCES telegram_bots(id) ON DELETE CASCADE,
  update_id bigint NOT NULL,
  event_type text NOT NULL DEFAULT 'update',
  processed_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS tg_processed_updates_bot_update_uq
  ON telegram_processed_updates (bot_id, update_id);

CREATE INDEX IF NOT EXISTS tg_processed_updates_processed_idx
  ON telegram_processed_updates (processed_at);

CREATE TABLE IF NOT EXISTS telegram_media_group_buffer (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  bot_id integer NOT NULL REFERENCES telegram_bots(id) ON DELETE CASCADE,
  chat_id text NOT NULL,
  telegram_user_id text NOT NULL,
  media_group_id text NOT NULL,
  telegram_message_id bigint NOT NULL,
  telegram_file_id text NOT NULL,
  file_unique_id text NOT NULL DEFAULT '',
  file_size_hint integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'BUFFERED',
  created_at timestamp NOT NULL DEFAULT now(),
  flushed_at timestamp
);

CREATE UNIQUE INDEX IF NOT EXISTS tg_media_buf_msg_uq
  ON telegram_media_group_buffer (bot_id, chat_id, telegram_message_id);

CREATE INDEX IF NOT EXISTS tg_media_buf_group_status_idx
  ON telegram_media_group_buffer (tenant_id, chat_id, media_group_id, status);
