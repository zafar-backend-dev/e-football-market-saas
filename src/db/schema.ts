import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
  toDriver(value: Buffer): Buffer {
    return Buffer.isBuffer(value) ? value : Buffer.from(value);
  },
  fromDriver(value: Buffer): Buffer {
    return Buffer.isBuffer(value) ? value : Buffer.from(value);
  },
});

// ==================== AUTH & RBAC ====================

export const adminRoles = pgTable('admin_roles', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // SUPER_ADMIN | CLIENT_ADMIN | END_USER
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const adminPermissions = pgTable('admin_permissions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull(),
});

export const adminRolePermissions = pgTable(
  'admin_role_permissions',
  {
    id: serial('id').primaryKey(),
    roleId: integer('role_id')
      .references(() => adminRoles.id, { onDelete: 'cascade' })
      .notNull(),
    permissionId: integer('permission_id')
      .references(() => adminPermissions.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [uniqueIndex('admin_role_perm_unique').on(table.roleId, table.permissionId)],
);

export const adminUsers = pgTable(
  'admin_users',
  {
    id: serial('id').primaryKey(),
    login: text('login').notNull().unique(),
    fullName: text('full_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull().default('CLIENT_ADMIN'), // SUPER_ADMIN | CLIENT_ADMIN
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | SUSPENDED | BLOCKED
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    firebaseUid: text('firebase_uid').unique(),
    email: text('email'),
    phone: text('phone'),
    telegramAdminId: text('telegram_admin_id'),
    notes: text('notes'),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until'),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('admin_users_role_status_idx').on(table.role, table.status)],
);

// ==================== MULTI-TENANT CORE ====================

export const tenants = pgTable(
  'tenants',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    clientName: text('client_name').notNull(),
    clientTelegramId: text('client_telegram_id').notNull(),
    clientPhone: text('client_phone'),
    clientEmail: text('client_email'),
    plan: text('plan').notNull().default('PRO'), // STARTER | PRO | ENTERPRISE
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | SUSPENDED | BLOCKED | EXPIRED | SETUP_PENDING
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('tenants_status_idx').on(table.status)],
);

export const tenantMemberships = pgTable(
  'tenant_memberships',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => adminUsers.id, { onDelete: 'cascade' })
      .notNull(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('CLIENT_ADMIN'),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | DETACHED | BLOCKED
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('tenant_membership_user_tenant_uq').on(table.userId, table.tenantId),
    index('tenant_memberships_tenant_idx').on(table.tenantId),
  ],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .references(() => adminUsers.id, { onDelete: 'cascade' })
      .notNull(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    refreshTokenHash: text('refresh_token_hash').notNull(),
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('auth_sessions_user_idx').on(table.userId),
    index('auth_sessions_expires_idx').on(table.expiresAt),
  ],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: serial('id').primaryKey(),
    sessionId: text('session_id')
      .references(() => authSessions.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    replacedByHash: text('replaced_by_hash'),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('refresh_tokens_session_idx').on(table.sessionId)],
);

export const passwordHistory = pgTable(
  'password_history',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => adminUsers.id, { onDelete: 'cascade' })
      .notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('password_history_user_idx').on(table.userId)],
);

export const authAuditLogs = pgTable(
  'auth_audit_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    loginAttempted: text('login_attempted'),
    action: text('action').notNull(),
    ipAddress: text('ip_address'),
    details: text('details'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('auth_audit_logs_created_idx').on(table.createdAt),
    index('auth_audit_logs_tenant_idx').on(table.tenantId),
  ],
);

export const tenantSubscriptions = pgTable(
  'tenant_subscriptions',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    plan: text('plan').notNull().default('PRO'),
    startsAt: timestamp('starts_at').notNull(),
    endsAt: timestamp('ends_at').notNull(),
    priceUzs: integer('price_uzs').notNull().default(0),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | EXPIRED | CANCELLED
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('tenant_subs_tenant_idx').on(table.tenantId)],
);

export const tenantSettings = pgTable('tenant_settings', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  marketplaceTitle: text('marketplace_title').notNull(),
  botDescription: text('bot_description').notNull().default('eFootball akkauntlarni sotish, sotib olish va obmen qilish bozori.'),
  welcomeMessage: text('welcome_message').notNull().default('Assalomu alaykum! eFootball Market botiga xush kelibsiz.'),
  bannerUrl: text('banner_url').notNull().default('/src/assets/images/efootball_squad_hero_1798723394821.jpg'),
  accentColor: text('accent_color').notNull().default('#059669'),
  listingFooterText: text('listing_footer_text').notNull().default('Barcha savdolar faqat rasmiy garant adminlar orqali amalga oshiriladi.'),
  ownerName: text('owner_name').notNull().default(''),
  ownerUsername: text('owner_username').notNull().default(''),
  ownerContactUrl: text('owner_contact_url').notNull().default(''),
  targetChannelId: text('target_channel_id'),
  channelUsername: text('channel_username'),
  channelVerified: boolean('channel_verified').notNull().default(false),
  channelVerifiedAt: timestamp('channel_verified_at'),
  autoPublish: boolean('auto_publish').notNull().default(false),
  moderationRequired: boolean('moderation_required').notNull().default(true),
  cardNumber: text('card_number').notNull().default(''),
  cardHolder: text('card_holder').notNull().default(''),
  bankName: text('bank_name').notNull().default('Uzcard / Humo'),
  paymentInstructions: text('payment_instructions').notNull().default('Ko‘rsatilgan aniq summani 5 daqiqa ichida kartaga o‘tkazing.'),
  paymentNote: text('payment_note').notNull().default('To‘lovni tasdiqlash uchun “To‘lov qildim” tugmasini bosing.'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const tenantDomains = pgTable('tenant_domains', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  domain: text('domain').notNull().unique(),
  isPrimary: boolean('is_primary').notNull().default(true),
  sslStatus: text('ssl_status').notNull().default('ACTIVE'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const telegramBots = pgTable('telegram_bots', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  telegramBotId: text('telegram_bot_id').notNull().unique(),
  botUsername: text('bot_username').notNull().unique(),
  botName: text('bot_name').notNull(),
  encryptedToken: text('encrypted_token').notNull(),
  tokenHint: text('token_hint').notNull(), // masked display hint e.g. 7491...xA2
  status: text('status').notNull().default('ACTIVE'), // ACTIVE | SUSPENDED | BLOCKED | EXPIRED | SETUP_PENDING
  webhookUrl: text('webhook_url').notNull(),
  encryptedWebhookSecret: text('encrypted_webhook_secret').notNull(),
  webhookSecretHash: text('webhook_secret_hash').notNull(),
  webhookActive: boolean('webhook_active').notNull().default(false),
  isVerifiedLive: boolean('is_verified_live').notNull().default(false),
  webappUrl: text('webapp_url'),
  menuButtonType: text('menu_button_type').notNull().default('web_app'),
  menuButtonText: text('menu_button_text').notNull().default('Ilovani ochish'),
  menuButtonStatus: text('menu_button_status').notNull().default('NOT_CONFIGURED'), // NOT_CONFIGURED | CONFIGURED | OUTDATED | ERROR
  menuButtonActive: boolean('menu_button_active').notNull().default(false),
  menuButtonSyncedAt: timestamp('menu_button_synced_at'),
  menuButtonError: text('menu_button_error'),
  menuButtonConfigVersion: integer('menu_button_config_version').notNull().default(1),
  lastVerifiedAt: timestamp('last_verified_at'),
  lastWebhookAt: timestamp('last_webhook_at'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const telegramChannels = pgTable(
  'telegram_channels',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    channelUsername: text('channel_username').notNull(),
    channelId: text('channel_id').notNull(),
    title: text('title').notNull(),
    canPost: boolean('can_post').notNull().default(false),
    isPrimary: boolean('is_primary').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('telegram_channels_tenant_idx').on(table.tenantId)],
);

export const tenantGuarantorAdmins = pgTable(
  'tenant_guarantor_admins',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    telegramUsername: text('telegram_username').notNull(),
    telegramId: text('telegram_id'),
    profileUrl: text('profile_url').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('tenant_guarantor_admins_tenant_idx').on(table.tenantId),
    index('tenant_guarantor_admins_active_sort_idx').on(table.tenantId, table.isActive, table.sortOrder),
  ],
);

export const guarantorAdmins = pgTable(
  'guarantor_admins',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    displayName: text('display_name').notNull(),
    username: text('username').notNull(),
    telegramUrl: text('telegram_url').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('guarantor_admins_tenant_idx').on(table.tenantId)],
);

// ==================== MARKETPLACE & USERS ====================

export const tenantUsers = pgTable(
  'tenant_users',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    telegramId: text('telegram_id').notNull(),
    username: text('username'),
    firstName: text('first_name').notNull(),
    lastName: text('last_name'),
    languageCode: text('language_code'),
    phone: text('phone'),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | BLOCKED
    fsmState: text('fsm_state'),
    fsmData: jsonb('fsm_data'),
    lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('tenant_users_tenant_tg_uq').on(table.tenantId, table.telegramId),
    index('tenant_users_tenant_idx').on(table.tenantId),
  ],
);

export const webappSessions = pgTable(
  'webapp_sessions',
  {
    id: text('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    botId: integer('bot_id')
      .references(() => telegramBots.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => tenantUsers.id, { onDelete: 'cascade' })
      .notNull(),
    sessionTokenHash: text('session_token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    lastActivityAt: timestamp('last_activity_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('webapp_sessions_tenant_user_idx').on(table.tenantId, table.userId),
    index('webapp_sessions_expires_idx').on(table.expiresAt),
  ],
);

export const pricingTiers = pgTable(
  'pricing_tiers',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    minPriceUzs: integer('min_price_uzs').notNull(),
    maxPriceUzs: integer('max_price_uzs').notNull(),
    feeUzs: integer('fee_uzs').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('pricing_tiers_tenant_idx').on(table.tenantId)],
);

export const listings = pgTable(
  'listings',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => tenantUsers.id, { onDelete: 'cascade' })
      .notNull(),
    listingCode: text('listing_code').notNull().unique(),
    type: text('type').notNull().default('SELL'), // SELL | BUY
    title: text('title').notNull(),
    priceUzs: integer('price_uzs').notNull().default(0),
    exchangeAllowed: boolean('exchange_allowed').notNull().default(false),
    exchangeOnly: boolean('exchange_only').notNull().default(false),
    googleLinked: boolean('google_linked').notNull().default(false),
    gameCenterLinked: boolean('game_center_linked').notNull().default(false),
    teamStrength: integer('team_strength'),
    description: text('description').notNull().default(''),
    feeUzs: integer('fee_uzs').notNull().default(0),
    status: text('status').notNull().default('PENDING_MODERATION'), // DRAFT | PENDING_PAYMENT | READY_TO_SUBMIT | PAYMENT_CONFIRMED | PENDING_MODERATION | ACTIVE | REJECTED | SOLD | EXCHANGED | EXPIRED | DELETED
    rejectReason: text('reject_reason'),
    telegramChannelId: text('telegram_channel_id'),
    telegramMessageId: text('telegram_message_id'),
    publishLockedAt: timestamp('publish_locked_at'),
    lastPublishError: text('last_publish_error'),
    publishedAt: timestamp('published_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('listings_tenant_status_idx').on(table.tenantId, table.status),
    index('listings_tenant_type_status_idx').on(table.tenantId, table.type, table.status),
    index('listings_tenant_user_idx').on(table.tenantId, table.userId),
    index('listings_created_idx').on(table.createdAt),
  ],
);

export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    botId: integer('bot_id').references(() => telegramBots.id, { onDelete: 'set null' }),
    uploaderUserId: integer('uploader_user_id').references(() => tenantUsers.id, { onDelete: 'set null' }),
    telegramFileId: text('telegram_file_id'),
    telegramFileUniqueId: text('telegram_file_unique_id'),
    telegramStorageChannelId: text('telegram_storage_channel_id'),
    telegramMessageId: text('telegram_message_id'),
    mimeType: text('mime_type').notNull().default('image/jpeg'),
    fileName: text('file_name').notNull().default('media.jpg'),
    fileSize: integer('file_size').notNull().default(0),
    width: integer('width'),
    height: integer('height'),
    mediaType: text('media_type').notNull().default('photo'), // photo | animation | document
    sha256Hash: text('sha256_hash'),
    data: bytea('data'),
    source: text('source').notNull().default('webapp'), // bot | webapp | legacy_migration
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('media_assets_tenant_idx').on(table.tenantId),
    index('media_assets_bot_idx').on(table.botId),
    uniqueIndex('media_assets_tenant_unique_file_uq')
      .on(table.tenantId, table.telegramFileUniqueId)
      .where(sql`${table.telegramFileUniqueId} IS NOT NULL AND ${table.telegramFileUniqueId} <> ''`),
    uniqueIndex('media_assets_tenant_sha256_uq')
      .on(table.tenantId, table.sha256Hash)
      .where(sql`${table.sha256Hash} IS NOT NULL AND ${table.sha256Hash} <> ''`),
    index('media_assets_tg_file_id_idx')
      .on(table.telegramFileId)
      .where(sql`${table.telegramFileId} IS NOT NULL`),
  ],
);

export const listingImages = pgTable(
  'listing_images',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    botId: integer('bot_id').references(() => telegramBots.id, { onDelete: 'set null' }),
    listingId: integer('listing_id')
      .references(() => listings.id, { onDelete: 'cascade' })
      .notNull(),
    mediaAssetId: uuid('media_asset_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
    url: text('url').notNull().default(''),
    telegramFileId: text('telegram_file_id'),
    telegramFileUniqueId: text('telegram_file_unique_id'),
    mimeType: text('mime_type').notNull().default('image/jpeg'),
    fileName: text('file_name').notNull().default('image.jpg'),
    fileSize: integer('file_size').notNull().default(0),
    width: integer('width'),
    height: integer('height'),
    mediaType: text('media_type').notNull().default('photo'),
    imageData: bytea('image_data'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('listing_images_listing_idx').on(table.listingId),
    index('listing_images_tenant_listing_sort_idx').on(table.tenantId, table.listingId, table.sortOrder),
    index('listing_images_media_asset_idx').on(table.mediaAssetId),
  ],
);

// ==================== TELEGRAM UPDATE DEDUP & MEDIA GROUP BUFFER ====================

export const telegramProcessedUpdates = pgTable(
  'telegram_processed_updates',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    botId: integer('bot_id')
      .references(() => telegramBots.id, { onDelete: 'cascade' })
      .notNull(),
    updateId: bigint('update_id', { mode: 'number' }).notNull(),
    eventType: text('event_type').notNull().default('update'),
    processedAt: timestamp('processed_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('tg_processed_updates_bot_update_uq').on(table.botId, table.updateId),
    index('tg_processed_updates_processed_idx').on(table.processedAt),
  ],
);

export const telegramMediaGroupBuffer = pgTable(
  'telegram_media_group_buffer',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    botId: integer('bot_id')
      .references(() => telegramBots.id, { onDelete: 'cascade' })
      .notNull(),
    chatId: text('chat_id').notNull(),
    telegramUserId: text('telegram_user_id').notNull(),
    mediaGroupId: text('media_group_id').notNull(),
    telegramMessageId: bigint('telegram_message_id', { mode: 'number' }).notNull(),
    telegramFileId: text('telegram_file_id').notNull(),
    fileUniqueId: text('file_unique_id').notNull().default(''),
    fileSizeHint: integer('file_size_hint').notNull().default(0),
    status: text('status').notNull().default('BUFFERED'), // BUFFERED | PROCESSING | FLUSHED | FAILED
    createdAt: timestamp('created_at').defaultNow().notNull(),
    flushedAt: timestamp('flushed_at'),
  },
  (table) => [
    uniqueIndex('tg_media_buf_msg_uq').on(table.botId, table.chatId, table.telegramMessageId),
    index('tg_media_buf_group_status_idx').on(table.tenantId, table.chatId, table.mediaGroupId, table.status),
  ],
);

export const listingStatusHistory = pgTable(
  'listing_status_history',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    listingId: integer('listing_id')
      .references(() => listings.id, { onDelete: 'cascade' })
      .notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    changedByAdminId: integer('changed_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    note: text('note'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('listing_history_listing_idx').on(table.listingId)],
);

// ==================== LEDGER & PAYMENT ENGINE ====================

export const balances = pgTable(
  'balances',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => tenantUsers.id, { onDelete: 'cascade' })
      .notNull(),
    amountUzs: integer('amount_uzs').notNull().default(0),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('balances_tenant_user_uq').on(table.tenantId, table.userId)],
);

export const balanceLedger = pgTable(
  'balance_ledger',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => tenantUsers.id, { onDelete: 'cascade' })
      .notNull(),
    entryType: text('entry_type').notNull(), // TOPUP | LISTING_FEE | ADMIN_CREDIT | ADMIN_DEBIT | REFUND
    amountUzs: integer('amount_uzs').notNull(), // positive for credit, negative for debit
    balanceAfterUzs: integer('balance_after_uzs').notNull(),
    referenceId: text('reference_id'),
    reason: text('reason').notNull(),
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('balance_ledger_tenant_user_idx').on(table.tenantId, table.userId),
    index('balance_ledger_created_idx').on(table.createdAt),
  ],
);

export const paymentOrders = pgTable(
  'payment_orders',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    botId: integer('bot_id').references(() => telegramBots.id, { onDelete: 'set null' }),
    userId: integer('user_id')
      .references(() => tenantUsers.id, { onDelete: 'cascade' })
      .notNull(),
    listingId: integer('listing_id').references(() => listings.id, { onDelete: 'set null' }),
    orderCode: text('order_code').notNull().unique(),
    paymentType: text('payment_type').notNull(), // LISTING_PAYMENT | BALANCE_TOPUP
    baseAmountUzs: integer('base_amount_uzs').notNull(),
    paymentAdjustmentUzs: integer('payment_adjustment_uzs').notNull().default(0),
    uniqueAmountUzs: integer('unique_amount_uzs').notNull(),
    currency: text('currency').notNull().default('UZS'),
    uniqueReference: text('unique_reference').notNull().unique(),
    status: text('status').notNull().default('CREATED'), // CREATED | PENDING | WAITING | PREPARE | PAID | CANCEL_REQUESTED | CANCELLED | EXPIRED | FAILED | RECONCILIATION_REQUIRED
    providerName: text('provider_name').notNull().default('HAMYON'),
    providerTxId: text('provider_tx_id'), // Hamyon payment_id
    providerStatus: text('provider_status'), // prepare | pending | paid | cancel
    cardNumber: text('card_number').notNull().default(''),
    cardHolder: text('card_holder').notNull().default(''),
    providerMetadata: jsonb('provider_metadata'), // safe non-secret fields from Hamyon API
    expiresAt: timestamp('expires_at').notNull(),
    paidAt: timestamp('paid_at'),
    cancelledAt: timestamp('cancelled_at'),
    cancelReason: text('cancel_reason'), // timeout | merchant | etc.
    lastError: text('last_error'),
    reconciliationNote: text('reconciliation_note'),
    reconciledByAdminId: integer('reconciled_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    reconciledAt: timestamp('reconciled_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('payment_orders_tenant_status_idx').on(table.tenantId, table.status),
    index('payment_orders_provider_tx_idx').on(table.providerTxId),
    index('payment_orders_created_idx').on(table.createdAt),
  ],
);

export const paymentCallbacks = pgTable(
  'payment_callbacks',
  {
    id: serial('id').primaryKey(),
    paymentOrderId: integer('payment_order_id').references(() => paymentOrders.id, { onDelete: 'set null' }),
    providerPaymentId: text('provider_payment_id').notNull().default(''),
    orderCode: text('order_code').notNull().default(''),
    shopId: text('shop_id').notNull().default(''),
    callbackType: text('callback_type').notNull(), // PREPARE | COMPLETE
    providerStatus: text('provider_status').notNull().default(''), // prepare | paid | cancel
    amountRaw: text('amount_raw').notNull().default(''),
    signatureValid: boolean('signature_valid').notNull().default(false),
    dedupKey: text('dedup_key').notNull().unique(),
    payloadSafe: jsonb('payload_safe'),
    processingStatus: text('processing_status').notNull().default('RECEIVED'), // PROCESSED | IGNORED_DUPLICATE | REJECTED_SIGNATURE | REJECTED_MISMATCH | NOT_FOUND | RECONCILIATION_REQUIRED | ERROR
    errorMessage: text('error_message'),
    receivedAt: timestamp('received_at').defaultNow().notNull(),
    processedAt: timestamp('processed_at'),
  },
  (table) => [
    index('payment_callbacks_order_idx').on(table.paymentOrderId),
    index('payment_callbacks_provider_pid_idx').on(table.providerPaymentId),
    index('payment_callbacks_received_idx').on(table.receivedAt),
  ],
);

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => tenantUsers.id, { onDelete: 'set null' }),
    paymentOrderId: integer('payment_order_id')
      .references(() => paymentOrders.id, { onDelete: 'cascade' })
      .notNull(),
    providerTxId: text('provider_tx_id').notNull().unique(),
    transactionType: text('transaction_type').notNull().default('HAMYON_PAYMENT'),
    amountUzs: integer('amount_uzs').notNull(),
    balanceBeforeUzs: integer('balance_before_uzs'),
    balanceAfterUzs: integer('balance_after_uzs'),
    status: text('status').notNull(),
    reconciled: boolean('reconciled').notNull().default(false),
    rawMeta: jsonb('raw_meta'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('payment_tx_tenant_idx').on(table.tenantId)],
);

// ==================== DB-DRIVEN CONFIGURATION & BOOTSTRAP ====================

export const systemBootstrap = pgTable('system_bootstrap', {
  id: integer('id').primaryKey(), // singleton row id = 1
  setupStatus: text('setup_status').notNull().default('NOT_CONFIGURED'), // NOT_CONFIGURED | COMPLETED
  initializedByUserId: integer('initialized_by_user_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  completedAt: timestamp('completed_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const systemSettings = pgTable(
  'system_settings',
  {
    id: serial('id').primaryKey(),
    settingKey: text('setting_key').notNull().unique(),
    category: text('category').notNull().default('PLATFORM'), // PLATFORM | TELEGRAM | INTEGRATION | SECURITY | BUSINESS
    settingValue: text('setting_value').notNull().default(''),
    valueType: text('value_type').notNull().default('string'), // string | number | boolean | json | url | secret
    isSensitive: boolean('is_sensitive').notNull().default(false),
    description: text('description').notNull().default(''),
    updatedBy: integer('updated_by').references(() => adminUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('system_settings_category_idx').on(table.category)],
);

export const integrationSettings = pgTable(
  'integration_settings',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }), // NULL = global
    integrationType: text('integration_type').notNull(), // HAMYON_API | etc.
    baseUrl: text('base_url').notNull().default(''),
    encryptedCredentials: text('encrypted_credentials').notNull().default(''),
    metadata: jsonb('metadata'), // non-sensitive config (e.g., merchantId, callbackUrl, verifyPath)
    isEnabled: boolean('is_enabled').notNull().default(false),
    connectionStatus: text('connection_status').notNull().default('NOT_CONFIGURED'), // NOT_CONFIGURED | CONNECTED | ERROR
    lastVerifiedAt: timestamp('last_verified_at'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('integration_settings_type_idx').on(table.integrationType, table.tenantId),
    uniqueIndex('integration_settings_tenant_type_uniq')
      .on(table.integrationType, table.tenantId)
      .where(sql`${table.tenantId} IS NOT NULL`),
    uniqueIndex('integration_settings_global_type_uniq')
      .on(table.integrationType)
      .where(sql`${table.tenantId} IS NULL`),
  ],
);

export const configurationAuditLogs = pgTable(
  'configuration_audit_logs',
  {
    id: serial('id').primaryKey(),
    actorId: integer('actor_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    settingKey: text('setting_key').notNull(),
    scopeType: text('scope_type').notNull(), // GLOBAL | TENANT | BOT | INTEGRATION | SETUP
    scopeId: text('scope_id'),
    action: text('action').notNull(),
    oldValueMasked: text('old_value_masked').notNull().default(''),
    newValueMasked: text('new_value_masked').notNull().default(''),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('config_audit_created_idx').on(table.createdAt),
    index('config_audit_scope_idx').on(table.scopeType, table.scopeId),
  ],
);

export const configurationVersions = pgTable(
  'configuration_versions',
  {
    id: serial('id').primaryKey(),
    scopeType: text('scope_type').notNull(), // GLOBAL | BOT | INTEGRATION | SETUP
    scopeId: text('scope_id').notNull().default('global'),
    version: integer('version').notNull(),
    changedBy: integer('changed_by').references(() => adminUsers.id, { onDelete: 'set null' }),
    snapshotMasked: jsonb('snapshot_masked'), // strictly non-sensitive or masked values only
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('config_versions_scope_ver_uq').on(table.scopeType, table.scopeId, table.version),
  ],
);

// ==================== GLOBAL CONFIG & TEMPLATES ====================

export const platformConfigs = pgTable('platform_configs', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  encryptedValue: text('encrypted_value').notNull(),
  isSecret: boolean('is_secret').notNull().default(true),
  description: text('description').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const globalTemplates = pgTable('global_templates', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  title: text('title').notNull(),
  content: text('content').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ==================== BROADCAST & MONITORING ====================

export const broadcastCampaigns = pgTable(
  'broadcast_campaigns',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    createdByAdminId: integer('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    messageText: text('message_text').notNull(),
    imageUrl: text('image_url'),
    buttonLabel: text('button_label'),
    buttonUrl: text('button_url'),
    status: text('status').notNull().default('DRAFT'), // DRAFT | RUNNING | COMPLETED | CANCELLED | FAILED
    totalCount: integer('total_count').notNull().default(0),
    sentCount: integer('sent_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    completedAt: timestamp('completed_at'),
  },
  (table) => [index('broadcast_campaigns_tenant_idx').on(table.tenantId)],
);

export const broadcastMessages = pgTable(
  'broadcast_messages',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    campaignId: integer('campaign_id')
      .references(() => broadcastCampaigns.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => tenantUsers.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull().default('PENDING'), // PENDING | SENT | FAILED
    error: text('error'),
    sentAt: timestamp('sent_at'),
  },
  (table) => [index('broadcast_messages_campaign_idx').on(table.campaignId)],
);

export const webhookLogs = pgTable(
  'webhook_logs',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    botId: integer('bot_id').references(() => telegramBots.id, { onDelete: 'set null' }),
    eventType: text('event_type').notNull(),
    statusCode: integer('status_code').notNull().default(200),
    payloadSummary: text('payload_summary').notNull(),
    error: text('error'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('webhook_logs_created_idx').on(table.createdAt)],
);

export const systemLogs = pgTable(
  'system_logs',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    level: text('level').notNull().default('INFO'), // INFO | WARN | ERROR
    category: text('category').notNull(), // BACKEND | BOT_API | PAYMENT | DATABASE | AUTH
    message: text('message').notNull(),
    meta: jsonb('meta'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('system_logs_created_idx').on(table.createdAt)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    adminId: integer('admin_id').references(() => adminUsers.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    body: text('body').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('notifications_tenant_idx').on(table.tenantId)],
);

// ==================== CONTEXT-AWARE AI ASSISTANT ====================

export const aiConversations = pgTable(
  'ai_conversations',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => adminUsers.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull(), // SUPER_ADMIN | CLIENT_ADMIN
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }), // NULL for SUPER_ADMIN
    currentPage: text('current_page').notNull().default(''),
    currentElement: text('current_element').notNull().default(''),
    contextMeta: jsonb('context_meta'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('ai_conversations_user_idx').on(table.userId, table.updatedAt),
    index('ai_conversations_tenant_idx').on(table.tenantId),
  ],
);

export const aiMessages = pgTable(
  'ai_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => aiConversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderType: text('sender_type').notNull(), // USER | ASSISTANT | SYSTEM
    message: text('message').notNull(),
    contextSnapshot: jsonb('context_snapshot'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('ai_messages_conv_created_idx').on(table.conversationId, table.createdAt)],
);

