import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { Client } from 'pg';
import { db } from '../db/index.ts';
import {
  adminUsers,
  configurationAuditLogs,
  configurationVersions,
  integrationSettings,
  systemBootstrap,
  systemSettings,
} from '../db/schema.ts';
import { decryptSecret, maskAlwaysHidden, maskApiKey, maskSecret } from './crypto.ts';

export type SettingCategory = 'PLATFORM' | 'TELEGRAM' | 'INTEGRATION' | 'SECURITY' | 'BUSINESS';
export type SettingValueType = 'string' | 'number' | 'boolean' | 'json' | 'url' | 'secret';

export interface SettingDefinition {
  key: string;
  category: SettingCategory;
  valueType: SettingValueType;
  isSensitive: boolean;
  defaultValue: string;
  description: string;
  minNumber?: number;
  maxNumber?: number;
  allowedValues?: string[];
}

// Canonical catalog of DB-driven non-secret settings (ZERO secrets/tokens/keys hardcoded)
export const SETTING_DEFINITIONS: SettingDefinition[] = [
  // A. Platforma sozlamalari
  { key: 'platform.name', category: 'PLATFORM', valueType: 'string', isSensitive: false, defaultValue: 'eFootball Market SaaS', description: 'Platforma nomi' },
  { key: 'platform.main_domain', category: 'PLATFORM', valueType: 'string', isSensitive: false, defaultValue: '', description: 'Asosiy domen (masalan: market.example.uz)' },
  { key: 'platform.api_domain', category: 'PLATFORM', valueType: 'string', isSensitive: false, defaultValue: '', description: 'API domeni' },
  { key: 'platform.webapp_domain', category: 'PLATFORM', valueType: 'string', isSensitive: false, defaultValue: '', description: 'WebApp domeni' },
  { key: 'platform.backend_public_url', category: 'PLATFORM', valueType: 'url', isSensitive: false, defaultValue: '', description: 'Backend public URL' },
  { key: 'platform.frontend_public_url', category: 'PLATFORM', valueType: 'url', isSensitive: false, defaultValue: '', description: 'Frontend public URL' },
  { key: 'platform.webhook_base_url', category: 'PLATFORM', valueType: 'url', isSensitive: false, defaultValue: '', description: 'Webhook bazaviy URL' },
  { key: 'platform.timezone', category: 'PLATFORM', valueType: 'string', isSensitive: false, defaultValue: 'Asia/Tashkent', description: 'Platformaning vaqt zonasi' },
  { key: 'platform.default_language', category: 'PLATFORM', valueType: 'string', isSensitive: false, defaultValue: 'uz', description: 'Standart til', allowedValues: ['uz', 'ru', 'en'] },
  { key: 'platform.status', category: 'PLATFORM', valueType: 'string', isSensitive: false, defaultValue: 'ACTIVE', description: 'Platforma holati', allowedValues: ['ACTIVE', 'MAINTENANCE'] },
  { key: 'platform.media_storage_channel_id', category: 'PLATFORM', valueType: 'string', isSensitive: false, defaultValue: '', description: 'Media saqlash kanali ID (Private Channel)' },
  { key: 'platform.media_storage_bot_token', category: 'PLATFORM', valueType: 'secret', isSensitive: true, defaultValue: '', description: 'Media saqlash bot tokeni (Storage Bot Token)' },

  // B. Telegram global endpoint
  { key: 'telegram.api_base_url', category: 'TELEGRAM', valueType: 'url', isSensitive: false, defaultValue: 'https://api.telegram.org', description: 'Telegram Bot API bazaviy URL' },

  // D. Xavfsizlik sozlamalari
  { key: 'security.jwt_access_ttl_seconds', category: 'SECURITY', valueType: 'number', isSensitive: false, defaultValue: '900', description: 'JWT access token muddati (soniya)', minNumber: 300, maxNumber: 86400 },
  { key: 'security.refresh_token_ttl_days', category: 'SECURITY', valueType: 'number', isSensitive: false, defaultValue: '7', description: 'Refresh token muddati (kun)', minNumber: 1, maxNumber: 90 },
  { key: 'security.session_timeout_minutes', category: 'SECURITY', valueType: 'number', isSensitive: false, defaultValue: '10080', description: 'Sessiya timeout (daqiqa)', minNumber: 15, maxNumber: 129600 },
  { key: 'security.login_max_attempts', category: 'SECURITY', valueType: 'number', isSensitive: false, defaultValue: '5', description: 'Login urinishlari limiti', minNumber: 3, maxNumber: 20 },
  { key: 'security.account_lockout_minutes', category: 'SECURITY', valueType: 'number', isSensitive: false, defaultValue: '5', description: 'Akkaunt qulflanish muddati (daqiqa)', minNumber: 1, maxNumber: 120 },
  { key: 'security.password_min_length', category: 'SECURITY', valueType: 'number', isSensitive: false, defaultValue: '8', description: 'Parol minimal uzunligi', minNumber: 8, maxNumber: 64 },
  { key: 'security.password_require_complexity', category: 'SECURITY', valueType: 'boolean', isSensitive: false, defaultValue: 'true', description: 'Parolda katta/kichik harf va raqam talab qilish' },
  { key: 'security.mfa_mode', category: 'SECURITY', valueType: 'string', isSensitive: false, defaultValue: 'OPTIONAL', description: 'MFA siyosati', allowedValues: ['DISABLED', 'OPTIONAL', 'REQUIRED'] },
  { key: 'security.allowed_ips', category: 'SECURITY', valueType: 'string', isSensitive: false, defaultValue: '', description: 'Ruxsat etilgan IP manzillar (vergul bilan, bo‘sh = hammasi)' },

  // E. Umumiy biznes sozlamalari
  { key: 'business.default_listing_price_low', category: 'BUSINESS', valueType: 'number', isSensitive: false, defaultValue: '3000', description: 'Standart e’lon narxi (0–500 000 so‘m)', minNumber: 0, maxNumber: 10000000 },
  { key: 'business.default_listing_price_mid', category: 'BUSINESS', valueType: 'number', isSensitive: false, defaultValue: '4000', description: 'Standart e’lon narxi (500 001–999 999 so‘m)', minNumber: 0, maxNumber: 10000000 },
  { key: 'business.default_listing_price_high', category: 'BUSINESS', valueType: 'number', isSensitive: false, defaultValue: '5000', description: 'Standart e’lon narxi (1 000 000+ so‘m)', minNumber: 0, maxNumber: 10000000 },
  { key: 'business.moderation_policy', category: 'BUSINESS', valueType: 'string', isSensitive: false, defaultValue: 'REQUIRED', description: 'E’lon moderatsiya siyosati', allowedValues: ['REQUIRED', 'OPTIONAL'] },
  { key: 'business.payment_timeout_minutes', category: 'BUSINESS', valueType: 'number', isSensitive: false, defaultValue: '5', description: 'To‘lov muddati (daqiqa)', minNumber: 1, maxNumber: 60 },
  { key: 'business.max_listings_per_user_daily', category: 'BUSINESS', valueType: 'number', isSensitive: false, defaultValue: '10', description: 'Kunlik maksimal e’lon soni (bitta foydalanuvchi)', minNumber: 1, maxNumber: 200 },
  { key: 'business.notifications_enabled', category: 'BUSINESS', valueType: 'boolean', isSensitive: false, defaultValue: 'true', description: 'Platforma bildirishnomalari yoqilgan' },
];

export interface HamyonRuntimeCredentials {
  integrationId: number | null;
  baseUrl: string;
  shopId: string;
  shopKey: string;
  prepareUrl: string;
  completeUrl: string;
  // Legacy compatibility fields mapped onto shopKey / shopId
  apiKey: string;
  apiSecret: string;
  merchantId: string;
  callbackUrl: string;
  verifyPath: string;
  isEnabled: boolean;
  connectionStatus: string;
  lastVerifiedAt: Date | null;
  lastError: string | null;
}

export interface RuntimeConfigSnapshot {
  loadedAt: Date;
  settings: Map<string, string>;
  hamyon: HamyonRuntimeCredentials;
  version: number;
}

const DEFAULT_SNAPSHOT: RuntimeConfigSnapshot = {
  loadedAt: new Date(0),
  settings: new Map(SETTING_DEFINITIONS.map((d) => [d.key, d.defaultValue])),
  hamyon: {
    integrationId: null,
    baseUrl: '',
    shopId: '',
    shopKey: '',
    prepareUrl: '',
    completeUrl: '',
    apiKey: '',
    apiSecret: '',
    merchantId: '',
    callbackUrl: '',
    verifyPath: '/payment/status',
    isEnabled: false,
    connectionStatus: 'NOT_CONFIGURED',
    lastVerifiedAt: null,
    lastError: null,
  },
  version: 0,
};

let currentSnapshot: RuntimeConfigSnapshot = DEFAULT_SNAPSHOT;
let listenerClient: Client | null = null;
const NOTIFY_CHANNEL = 'saas_config_changed';
const extraReloadCallbacks: Array<() => Promise<unknown>> = [];

export function registerConfigReloadListener(fn: () => Promise<unknown>): void {
  if (!extraReloadCallbacks.includes(fn)) {
    extraReloadCallbacks.push(fn);
  }
}

export function getSettingDefinition(key: string): SettingDefinition | undefined {
  return SETTING_DEFINITIONS.find((d) => d.key === key);
}

export function validateSettingValue(
  valueType: SettingValueType,
  rawValue: string,
  def?: SettingDefinition,
): { ok: boolean; normalized: string; error?: string } {
  const value = rawValue.trim();

  if (valueType === 'number') {
    if (!/^-?\d+(\.\d+)?$/.test(value)) {
      return { ok: false, normalized: '', error: 'Raqamli qiymat kiritilishi shart.' };
    }
    const num = Number(value);
    if (!Number.isFinite(num)) return { ok: false, normalized: '', error: 'Raqam noto‘g‘ri.' };
    if (def?.minNumber !== undefined && num < def.minNumber) {
      return { ok: false, normalized: '', error: `Qiymat kamida ${def.minNumber} bo‘lishi kerak.` };
    }
    if (def?.maxNumber !== undefined && num > def.maxNumber) {
      return { ok: false, normalized: '', error: `Qiymat ko‘pi bilan ${def.maxNumber} bo‘lishi kerak.` };
    }
    return { ok: true, normalized: String(num) };
  }

  if (valueType === 'boolean') {
    if (value !== 'true' && value !== 'false') {
      return { ok: false, normalized: '', error: 'Qiymat true yoki false bo‘lishi kerak.' };
    }
    return { ok: true, normalized: value };
  }

  if (valueType === 'url') {
    if (!value) return { ok: true, normalized: '' };
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return { ok: false, normalized: '', error: 'URL faqat https:// yoki http:// bo‘lishi kerak.' };
      }
      return { ok: true, normalized: value.replace(/\/+$/, '') };
    } catch {
      return { ok: false, normalized: '', error: 'URL formati noto‘g‘ri.' };
    }
  }

  if (valueType === 'json') {
    if (!value) return { ok: true, normalized: '{}' };
    try {
      JSON.parse(value);
      return { ok: true, normalized: value };
    } catch {
      return { ok: false, normalized: '', error: 'JSON formati noto‘g‘ri.' };
    }
  }

  if (def?.allowedValues && !def.allowedValues.includes(value)) {
    return {
      ok: false,
      normalized: '',
      error: `Ruxsat etilgan qiymatlar: ${def.allowedValues.join(', ')}.`,
    };
  }

  if (def?.key === 'platform.media_storage_channel_id' && value) {
    if (!/^-100\d{6,16}$/.test(value)) {
      return {
        ok: false,
        normalized: '',
        error: 'Kanal ID -100 bilan boshlanuvchi raqamli Private Channel ID bo‘lishi kerak (masalan: -1001234567890).',
      };
    }
  }

  if (def?.key === 'platform.media_storage_bot_token' && value) {
    if (!/^\d{6,15}:[A-Za-z0-9_-]{30,}$/.test(value)) {
      return {
        ok: false,
        normalized: '',
        error: 'Bot tokeni formati noto‘g‘ri (masalan: 123456789:AAH...).',
      };
    }
  }

  return { ok: true, normalized: value };
}

export function isValidDomainFormat(domain: string): boolean {
  if (!domain.trim()) return true;
  return /^(?=.{3,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/.test(
    domain.trim(),
  );
}

export function validatePasswordByPolicy(password: string): { ok: boolean; error?: string } {
  const minLen = getRuntimeNumber('security.password_min_length', 8);
  const requireComplex = getRuntimeBoolean('security.password_require_complexity', true);
  if (password.length < minLen) {
    return { ok: false, error: `Parol kamida ${minLen} ta belgidan iborat bo‘lishi kerak.` };
  }
  if (requireComplex) {
    if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
      return {
        ok: false,
        error: 'Parol kamida bitta katta harf, kichik harf va raqamni o‘z ichiga olishi kerak.',
      };
    }
  }
  return { ok: true };
}

export function maskConfigValue(key: string, value: string, isSensitive: boolean): string {
  if (!isSensitive) return value;
  if (!value) return '';
  if (
    key === 'platform.media_storage_bot_token' ||
    key.toLowerCase().includes('secret') ||
    key.toLowerCase().includes('password') ||
    key.toLowerCase().includes('bot_token')
  ) {
    return maskAlwaysHidden(Boolean(value));
  }
  if (key.toLowerCase().includes('api_key')) {
    return maskApiKey(value);
  }
  return maskSecret(value);
}

export function getRuntimeConfig(): RuntimeConfigSnapshot {
  return currentSnapshot;
}

export function getRuntimeSetting(key: string, fallback = ''): string {
  return currentSnapshot.settings.get(key) ?? fallback;
}

export function getRuntimeNumber(key: string, fallback: number): number {
  const raw = currentSnapshot.settings.get(key);
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function getRuntimeBoolean(key: string, fallback: boolean): boolean {
  const raw = currentSnapshot.settings.get(key);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return fallback;
}

export function getPublicBaseUrl(fallbackFromReq?: string): string {
  const fromDb =
    getRuntimeSetting('platform.backend_public_url') ||
    getRuntimeSetting('platform.webhook_base_url');
  if (fromDb) return fromDb.replace(/\/+$/, '');
  const mainDomain = getRuntimeSetting('platform.main_domain');
  if (mainDomain) return `https://${mainDomain}`.replace(/\/+$/, '');
  return (fallbackFromReq || '').replace(/\/+$/, '');
}

export function isPreviewOnlyHost(url?: string | null): boolean {
  if (!url) return true;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('ais-dev-') ||
      parsed.protocol !== 'https:'
    );
  } catch {
    return true;
  }
}

export function getRequestBaseUrl(req: {
  protocol?: string;
  headers: Record<string, string | string[] | undefined>;
}): string {
  const rawHost = req.headers['x-forwarded-host'] || req.headers['host'] || '';
  const host = (Array.isArray(rawHost) ? rawHost[0] : rawHost || '').split(',')[0]?.trim() || '';
  if (!host) return '';
  const rawProto = req.headers['x-forwarded-proto'];
  const protoHeader = (Array.isArray(rawProto) ? rawProto[0] : rawProto || '').split(',')[0]?.trim() || '';
  const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(host);
  const proto = isLocal ? protoHeader || req.protocol || 'http' : 'https';
  return `${proto}://${host}`.replace(/\/+$/, '');
}

export function getTelegramApiBase(): string {
  const fromDb = getRuntimeSetting('telegram.api_base_url', 'https://api.telegram.org').trim();
  return (fromDb || 'https://api.telegram.org').replace(/\/+$/, '');
}

/**
 * Returns the always-fresh platform.media_storage_channel_id strictly from PostgreSQL
 * (with snapshot fallback on transient failure). Never reads from .env.
 */
export async function getFreshMediaStorageChannelId(): Promise<string> {
  try {
    const [row] = await db
      .select({ settingValue: systemSettings.settingValue })
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, 'platform.media_storage_channel_id'))
      .limit(1);
    if (row) {
      return (row.settingValue || '').trim();
    }
  } catch {
    // Fallback to latest in-memory DB snapshot if transient query issue occurs
  }
  return getRuntimeSetting('platform.media_storage_channel_id', '').trim();
}

const STORAGE_BOT_TOKEN_RE = /^\d{6,15}:[A-Za-z0-9_-]{30,}$/;

/**
 * Returns the always-fresh decrypted platform.media_storage_bot_token strictly from PostgreSQL
 * (with snapshot fallback on transient DB failure). Never reads from .env and never logs the token.
 */
export async function getFreshMediaStorageBotToken(): Promise<string> {
  try {
    const [row] = await db
      .select({
        settingValue: systemSettings.settingValue,
        isSensitive: systemSettings.isSensitive,
      })
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, 'platform.media_storage_bot_token'))
      .limit(1);
    if (row) {
      const stored = (row.settingValue || '').trim();
      if (!stored) return '';
      let plaintext = '';
      if (row.isSensitive) {
        try {
          plaintext = decryptSecret(stored).trim();
        } catch {
          console.error('[ConfigStore] platform.media_storage_bot_token decrypt failed');
          return '';
        }
      } else {
        plaintext = stored;
      }
      return STORAGE_BOT_TOKEN_RE.test(plaintext) ? plaintext : '';
    }
  } catch {
    // Fallback to latest in-memory DB snapshot if transient query issue occurs
  }
  const fallback = getRuntimeSetting('platform.media_storage_bot_token', '').trim();
  return STORAGE_BOT_TOKEN_RE.test(fallback) ? fallback : '';
}

export function parseDecryptedCredentials(encrypted: string): {
  apiKey: string;
  apiSecret: string;
} {
  if (!encrypted) return { apiKey: '', apiSecret: '' };
  try {
    const raw = decryptSecret(encrypted);
    const parsed = JSON.parse(raw) as { apiKey?: string; apiSecret?: string };
    return {
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      apiSecret: typeof parsed.apiSecret === 'string' ? parsed.apiSecret : '',
    };
  } catch {
    return { apiKey: '', apiSecret: '' };
  }
}

export async function ensureSystemSettingsSeeded(): Promise<void> {
  // 1. Ensure singleton bootstrap record exists (respect existing Super Admin if already claimed)
  const existingSuper = await db
    .select({ id: adminUsers.id })
    .from(adminUsers)
    .where(eq(adminUsers.role, 'SUPER_ADMIN'))
    .limit(1);

  const existingBootstrap = await db
    .select()
    .from(systemBootstrap)
    .where(eq(systemBootstrap.id, 1))
    .limit(1);

  if (existingBootstrap.length === 0) {
    await db
      .insert(systemBootstrap)
      .values({
        id: 1,
        setupStatus: existingSuper.length > 0 ? 'COMPLETED' : 'NOT_CONFIGURED',
        initializedByUserId: existingSuper[0]?.id ?? null,
        completedAt: existingSuper.length > 0 ? new Date() : null,
      })
      .onConflictDoNothing();
  } else if (existingSuper.length > 0 && existingBootstrap[0]?.setupStatus !== 'COMPLETED') {
    await db
      .update(systemBootstrap)
      .set({
        setupStatus: 'COMPLETED',
        initializedByUserId: existingSuper[0]?.id ?? null,
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(systemBootstrap.id, 1));
  }

  // 2. Ensure default non-secret setting keys exist in system_settings
  for (const def of SETTING_DEFINITIONS) {
    await db
      .insert(systemSettings)
      .values({
        settingKey: def.key,
        category: def.category,
        settingValue: def.defaultValue,
        valueType: def.valueType,
        isSensitive: def.isSensitive,
        description: def.description,
      })
      .onConflictDoNothing({ target: systemSettings.settingKey });
  }

  // 3. Per-tenant HAMYON_API migration guard:
  //    Ensure global HAMYON_API row (tenant_id IS NULL) exists only as a disabled historical marker
  //    and NEVER re-enables or deletes it or its encrypted credentials.
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS integration_settings_tenant_type_uniq
      ON integration_settings (integration_type, tenant_id)
      WHERE tenant_id IS NOT NULL
  `).catch(() => {});
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS integration_settings_global_type_uniq
      ON integration_settings (integration_type)
      WHERE tenant_id IS NULL
  `).catch(() => {});

  const existingHamyon = await db
    .select({ id: integrationSettings.id, isEnabled: integrationSettings.isEnabled, connectionStatus: integrationSettings.connectionStatus })
    .from(integrationSettings)
    .where(and(eq(integrationSettings.integrationType, 'HAMYON_API'), isNull(integrationSettings.tenantId)))
    .limit(1);

  if (existingHamyon.length === 0) {
    await db.insert(integrationSettings).values({
      tenantId: null,
      integrationType: 'HAMYON_API',
      baseUrl: '',
      encryptedCredentials: '',
      metadata: {
        shopId: '',
        merchantId: '',
        prepareUrl: '',
        completeUrl: '',
        callbackUrl: '',
        verifyPath: '/payment/status',
        globalDisabled: true,
      },
      isEnabled: false,
      connectionStatus: 'DISABLED',
    });
  } else if (existingHamyon[0]!.isEnabled || existingHamyon[0]!.connectionStatus === 'CONNECTED') {
    await db
      .update(integrationSettings)
      .set({
        isEnabled: false,
        connectionStatus: existingHamyon[0]!.connectionStatus === 'CONNECTED' ? 'DISABLED' : existingHamyon[0]!.connectionStatus,
        updatedAt: new Date(),
      })
      .where(eq(integrationSettings.id, existingHamyon[0]!.id));
  }
}

export async function reloadConfigFromDb(): Promise<{ ok: boolean; error?: string; version: number }> {
  try {
    const settingRows = await db.select().from(systemSettings);
    const nextSettings = new Map<string, string>();
    for (const def of SETTING_DEFINITIONS) {
      nextSettings.set(def.key, def.defaultValue);
    }

    for (const row of settingRows) {
      const def = getSettingDefinition(row.settingKey);
      let raw = row.settingValue;
      if (row.isSensitive && row.settingValue) {
        try {
          raw = decryptSecret(row.settingValue);
        } catch {
          if (row.settingKey === 'platform.media_storage_bot_token') {
            console.error('[ConfigStore] Failed to decrypt platform.media_storage_bot_token during reload; falling back to empty');
            nextSettings.set(row.settingKey, '');
            continue;
          }
          return {
            ok: false,
            error: `Konfiguratsiya shifrdan chiqarish xatosi (${row.settingKey})`,
            version: currentSnapshot.version,
          };
        }
      }
      const check = validateSettingValue(row.valueType as SettingValueType, raw, def);
      if (!check.ok) {
        if (row.settingKey === 'platform.media_storage_bot_token') {
          console.error('[ConfigStore] Invalid persisted platform.media_storage_bot_token format; falling back to empty');
          nextSettings.set(row.settingKey, '');
          continue;
        }
        // Keep last-known-good snapshot on invalid persisted configuration
        return {
          ok: false,
          error: `Konfiguratsiya validatsiya xatosi (${row.settingKey}): ${check.error}`,
          version: currentSnapshot.version,
        };
      }
      nextSettings.set(row.settingKey, check.normalized);
    }

    // Global HAMYON_API is permanently disabled; never hydrate global credentials into runtime snapshot.
    // All Hamyon operations resolve strictly per-tenant via getTenantHamyonConfig(tenantId).
    const nextHamyon: HamyonRuntimeCredentials = {
      integrationId: null,
      baseUrl: '',
      shopId: '',
      shopKey: '',
      prepareUrl: '',
      completeUrl: '',
      apiKey: '',
      apiSecret: '',
      merchantId: '',
      callbackUrl: '',
      verifyPath: '/payment/status',
      isEnabled: false,
      connectionStatus: 'DISABLED',
      lastVerifiedAt: null,
      lastError: 'Global Hamyon API faolsizlantirilgan. Har bir tenant alohida sozlanadi.',
    };

    const nextSnapshot: RuntimeConfigSnapshot = {
      loadedAt: new Date(),
      settings: nextSettings,
      hamyon: nextHamyon,
      version: currentSnapshot.version + 1,
    };

    // Atomic swap — never mutates in-flight snapshot
    currentSnapshot = nextSnapshot;
    return { ok: true, version: nextSnapshot.version };
  } catch (error) {
    // Preserve last-known-good configuration on transient DB errors
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Konfiguratsiyani DB dan yuklab bo‘lmadi.',
      version: currentSnapshot.version,
    };
  }
}

export async function recordConfigAudit(params: {
  actorId: number | null;
  settingKey: string;
  scopeType: 'GLOBAL' | 'TENANT' | 'BOT' | 'INTEGRATION' | 'SETUP';
  scopeId?: string | number | null;
  action: string;
  oldValueMasked?: string;
  newValueMasked?: string;
  ipAddress?: string | null;
}): Promise<void> {
  await db.insert(configurationAuditLogs).values({
    actorId: params.actorId,
    settingKey: params.settingKey,
    scopeType: params.scopeType,
    scopeId: params.scopeId !== undefined && params.scopeId !== null ? String(params.scopeId) : null,
    action: params.action,
    oldValueMasked: params.oldValueMasked || '',
    newValueMasked: params.newValueMasked || '',
    ipAddress: params.ipAddress || null,
  });
}

export async function bumpConfigVersion(params: {
  scopeType: 'GLOBAL' | 'BOT' | 'INTEGRATION' | 'SETUP';
  scopeId?: string | number;
  changedBy: number | null;
  snapshotMasked?: Record<string, unknown>;
}): Promise<number> {
  const scopeId = params.scopeId !== undefined ? String(params.scopeId) : 'global';
  const latest = await db
    .select({ version: configurationVersions.version })
    .from(configurationVersions)
    .where(and(eq(configurationVersions.scopeType, params.scopeType), eq(configurationVersions.scopeId, scopeId)))
    .orderBy(desc(configurationVersions.version))
    .limit(1);
  const nextVersion = (latest[0]?.version ?? 0) + 1;
  await db.insert(configurationVersions).values({
    scopeType: params.scopeType,
    scopeId,
    version: nextVersion,
    changedBy: params.changedBy,
    snapshotMasked: params.snapshotMasked || null,
  });
  return nextVersion;
}

export async function notifyConfigChanged(
  scopeType: string,
  scopeId: string | number = 'global',
): Promise<void> {
  await reloadConfigFromDb();
  for (const fn of extraReloadCallbacks) {
    try {
      await fn();
    } catch {
      // Keep running even if an auxiliary listener fails
    }
  }
  try {
    const payload = JSON.stringify({ scopeType, scopeId: String(scopeId), ts: Date.now() });
    await db.execute(sql`SELECT pg_notify(${NOTIFY_CHANNEL}, ${payload})`);
  } catch {
    // Graceful fallback if DB pooler disallows pg_notify; local reload already succeeded
  }
}

export async function startConfigListener(): Promise<void> {
  if (listenerClient) return;
  try {
    const client = new Client({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      connectionTimeoutMillis: 8000,
    });
    client.on('notification', () => {
      void reloadConfigFromDb();
      for (const fn of extraReloadCallbacks) {
        void fn();
      }
    });
    client.on('error', () => {
      listenerClient = null;
    });
    await client.connect();
    await client.query(`LISTEN ${NOTIFY_CHANNEL}`);
    listenerClient = client;
  } catch {
    listenerClient = null;
  }
}

export async function checkDatabaseHealth(): Promise<boolean> {
  if (!process.env['SQL_HOST']) return false;
  try {
    await db.execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

export async function getBootstrapState(): Promise<{
  dbAvailable: boolean;
  setupRequired: boolean;
  setupStatus: 'NOT_CONFIGURED' | 'COMPLETED' | 'DB_UNAVAILABLE';
}> {
  if (!process.env['SQL_HOST']) {
    return {
      dbAvailable: false,
      setupRequired: false,
      setupStatus: 'DB_UNAVAILABLE',
    };
  }
  try {
    const [row] = await db
      .select()
      .from(systemBootstrap)
      .where(eq(systemBootstrap.id, 1))
      .limit(1);

    const existingSuper = await db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(eq(adminUsers.role, 'SUPER_ADMIN'))
      .limit(1);

    const completed = row?.setupStatus === 'COMPLETED' && existingSuper.length > 0;
    return {
      dbAvailable: true,
      setupRequired: !completed,
      setupStatus: completed ? 'COMPLETED' : 'NOT_CONFIGURED',
    };
  } catch {
    return {
      dbAvailable: false,
      setupRequired: false,
      setupStatus: 'DB_UNAVAILABLE',
    };
  }
}
