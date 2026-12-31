import crypto from 'node:crypto';
import { and, desc, eq, gt, inArray, isNotNull, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  balanceLedger,
  balances,
  configurationAuditLogs,
  integrationSettings,
  listings,
  listingStatusHistory,
  paymentCallbacks,
  paymentOrders,
  paymentTransactions,
  systemLogs,
  telegramBots,
  tenantUsers,
} from '../db/schema.ts';
import { reloadConfigFromDb } from './config-store.ts';
import { decryptSecret, generateCode, sha256Hex } from './crypto.ts';
import { isValidBotTokenFormat, telegramSendMessage } from './telegram.ts';
import { broadcastToSuperAdmin, broadcastToTenant } from './ws.ts';

// Official Hamyon API specification (https://hamyon-api.uz/):
// - Base URL is DB-driven (default suggestion in UI: https://hamyon-api.uz)
// - POST /payment/create  (application/x-www-form-urlencoded): shop_id, shop_key, amount, order_id
// - GET  /payment/status?payment_id=...
// - POST /payment/cancel  (application/x-www-form-urlencoded): payment_id, shop_key
// - Callbacks prepare_url & complete_url (application/x-www-form-urlencoded)
// - Signature: md5(shop_id + payment_id + amount + shop_key)
// - Open payment timer: 5 minutes (auto cancel with reason=timeout)
// - Retries on non-2xx: 0s, 3s, 10s, 30s, 60s
// - Anti-collision rule: no two open payments with identical amount in one shop

export const HAMYON_OPEN_STATUSES = [
  'CREATED',
  'PENDING',
  'WAITING',
  'PREPARE',
  'VERIFYING',
  'CANCEL_REQUESTED',
] as const;

export const HAMYON_PAYMENT_WINDOW_MS = 5 * 60_000;
export const HAMYON_MAX_AMOUNT_ADJUSTMENT_UZS = 99;

export type HamyonFetchFn = (
  url: string,
  init?: RequestInit,
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text?: () => Promise<string>;
}>;

export type TenantHamyonConfigStatus =
  | 'CONFIGURED'
  | 'NOT_CONFIGURED'
  | 'DISABLED'
  | 'INVALID_CONFIGURATION'
  | 'DECRYPTION_FAILED';

export interface HamyonEffectiveConfig {
  integrationId: number | null;
  tenantId: number | null;
  scopeKey: string;
  baseUrl: string;
  shopId: string;
  shopKey: string;
  prepareUrl: string;
  completeUrl: string;
  cardNumber: string;
  cardHolder: string;
  isEnabled: boolean;
  configStatus: TenantHamyonConfigStatus;
  configError: string | null;
  connectionStatus: string;
  lastVerifiedAt: Date | null;
  lastError: string | null;
}

export interface TenantHamyonStatusSummary {
  configured: boolean;
  enabled: boolean;
  configStatus: TenantHamyonConfigStatus;
  endpointHost: string | null;
  mode: 'LIVE' | 'DISABLED' | 'AWAITING_CONFIG';
  connectionStatus: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
  cardConfigured: boolean;
  cardHolderSet: boolean;
}

// ==================== CARD REQUISITE HELPERS ====================
export function normalizeCardNumber(raw: string | null | undefined): string {
  return String(raw || '').replace(/\D+/g, '');
}

export function isPlaceholderCardNumber(raw: string | null | undefined): boolean {
  const digits = normalizeCardNumber(raw);
  if (!digits) return false;
  return (
    digits === '0000000000000000' ||
    digits === '8600000000000000' ||
    digits === '9860000000000000' ||
    /^(\d)\1{15}$/.test(digits)
  );
}

export function isValidCardNumber(raw: string | null | undefined): boolean {
  const digits = normalizeCardNumber(raw);
  return /^\d{16}$/.test(digits) && !isPlaceholderCardNumber(digits);
}

export function formatCardNumber(raw: string | null | undefined): string {
  const digits = normalizeCardNumber(raw);
  if (!digits) return '';
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export function maskCardNumber(raw: string | null | undefined): string {
  const digits = normalizeCardNumber(raw);
  if (digits.length < 8) return digits ? '****' : '';
  return `${digits.slice(0, 4)} **** **** ${digits.slice(-4)}`;
}

export function normalizeCardHolder(raw: string | null | undefined): string {
  return String(raw || '').trim().replace(/\s+/g, ' ');
}

export function isPlaceholderCardHolder(raw: string | null | undefined): boolean {
  const clean = normalizeCardHolder(raw).toUpperCase();
  return clean === 'KARTA EGASI' || clean === 'CARD HOLDER';
}

export function safeCardNumberOrEmpty(raw: string | null | undefined): string {
  const digits = normalizeCardNumber(raw);
  if (!digits || isPlaceholderCardNumber(digits)) return '';
  return digits;
}

export function safeCardHolderOrEmpty(raw: string | null | undefined): string {
  const clean = normalizeCardHolder(raw);
  if (!clean || isPlaceholderCardHolder(clean)) return '';
  return clean;
}

export interface HamyonCreateResponse {
  ok: boolean;
  timeout?: boolean;
  duplicateAmount?: boolean;
  httpStatus?: number;
  paymentId?: string;
  orderId?: string;
  amount?: number;
  card?: string;
  expiresIn?: number;
  expireAt?: number;
  message?: string;
  error?: string;
  safeMeta?: Record<string, unknown>;
}

export interface HamyonStatusResponse {
  ok: boolean;
  httpStatus?: number;
  paymentId?: string;
  orderId?: string;
  shopId?: string;
  amount?: number;
  status?: 'pending' | 'paid' | 'cancel';
  createdAt?: number;
  expireAt?: number;
  expiresIn?: number;
  error?: string;
}

export interface HamyonCancelResponse {
  ok: boolean;
  httpStatus?: number;
  paymentId?: string;
  status?: 'cancel' | 'paid';
  message?: string;
  error?: string;
}

export interface HamyonTestResult {
  ok: boolean;
  status: 'CONNECTED' | 'ERROR' | 'NOT_CONFIGURED';
  httpStatus?: number;
  message: string;
  note?: string;
}

export interface HamyonCallbackInput {
  payment_id?: unknown;
  order_id?: unknown;
  shop_id?: unknown;
  amount?: unknown;
  status?: unknown;
  paid_at?: unknown;
  reason?: unknown;
  sign?: unknown;
}

// ==================== 1. SIGNATURE VERIFIER ====================
export const HamyonSignatureVerifier = {
  /**
   * Exact official formula: md5(shop_id + payment_id + amount + shop_key)
   * Preserves exact raw string representations (e.g., "50000" !== "50000.00").
   */
  compute(params: {
    shopId: string;
    paymentId: string;
    amountRaw: string;
    shopKey: string;
  }): string {
    const raw = `${params.shopId}${params.paymentId}${params.amountRaw}${params.shopKey}`;
    return crypto.createHash('md5').update(raw, 'utf8').digest('hex').toLowerCase();
  },

  verify(params: {
    shopId: string;
    paymentId: string;
    amountRaw: string;
    shopKey: string;
    receivedSign: string;
  }): boolean {
    if (!params.shopKey || !params.receivedSign) return false;
    const expected = this.compute(params);
    const actual = params.receivedSign.trim().toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(actual)) return false;
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(actual, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  },
};

// ==================== 2. STRICT PER-TENANT CONFIGURATION SERVICE ====================
function emptyTenantConfig(
  tenantId: number | null,
  configStatus: TenantHamyonConfigStatus,
  configError: string | null,
): HamyonEffectiveConfig {
  return {
    integrationId: null,
    tenantId,
    scopeKey: tenantId ? `tenant:${tenantId}` : 'invalid',
    baseUrl: '',
    shopId: '',
    shopKey: '',
    prepareUrl: '',
    completeUrl: '',
    cardNumber: '',
    cardHolder: '',
    isEnabled: false,
    configStatus,
    configError,
    connectionStatus: configStatus,
    lastVerifiedAt: null,
    lastError: configError,
  };
}

function decryptHamyonShopKeyStrict(encryptedCredentials: string): {
  ok: boolean;
  shopKey: string;
  error?: string;
} {
  if (!encryptedCredentials) {
    return { ok: true, shopKey: '' };
  }
  try {
    const raw = decryptSecret(encryptedCredentials);
    if (!raw) return { ok: true, shopKey: '' };
    const parsed = JSON.parse(raw) as { apiKey?: unknown; apiSecret?: unknown; shopKey?: unknown };
    const shopKey = String(parsed.shopKey ?? parsed.apiKey ?? parsed.apiSecret ?? '').trim();
    return { ok: true, shopKey };
  } catch {
    return {
      ok: false,
      shopKey: '',
      error: 'Tenant Shop Key shifrdan chiqarilmadi (DECRYPTION_FAILED).',
    };
  }
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^127\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const m172 = /^172\.(\d{1,3})\./.exec(host);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function validateHamyonBaseUrl(rawUrl: string, requireHttps = true): {
  ok: boolean;
  url?: URL;
  error?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Hamyon API Base URL kiritilmagan.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Hamyon API Base URL formati noto‘g‘ri.' };
  }
  if (requireHttps && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Hamyon API Base URL faqat HTTPS protokolida bo‘lishi shart.' };
  }
  if (!requireHttps && parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Hamyon API Base URL faqat HTTPS/HTTP protokolida bo‘lishi kerak.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Base URL ichida login yoki parol bo‘lishi mumkin emas.' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'Base URL query parametrlarisiz ko‘rsatilishi kerak.' };
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return { ok: false, error: 'Ichki yoki mahalliy (localhost/private) manzillarga ruxsat berilmaydi.' };
  }
  return { ok: true, url: parsed };
}

function sanitizeBaseUrl(rawUrl: string): URL | null {
  const check = validateHamyonBaseUrl(rawUrl, true);
  return check.ok && check.url ? check.url : null;
}

function mapTenantHamyonRow(row: typeof integrationSettings.$inferSelect): HamyonEffectiveConfig {
  const tenantId = row.tenantId ?? null;
  const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as {
    shopId?: string;
    merchantId?: string;
    prepareUrl?: string;
    completeUrl?: string;
    callbackUrl?: string;
    cardNumber?: string;
    cardHolder?: string;
  };
  const shopId = (meta.shopId || meta.merchantId || '').trim();
  const baseUrl = (row.baseUrl || '').trim().replace(/\/+$/, '');
  const cardNumber = safeCardNumberOrEmpty(meta.cardNumber);
  const cardHolder = safeCardHolderOrEmpty(meta.cardHolder);
  const prepareUrl = (meta.prepareUrl || '').trim();
  const completeUrl = (meta.completeUrl || meta.callbackUrl || '').trim();
  const scopeKey = shopId ? `tenant:${tenantId}:shop:${shopId}` : `tenant:${tenantId}`;

  const dec = decryptHamyonShopKeyStrict(row.encryptedCredentials);
  if (!dec.ok) {
    return {
      integrationId: row.id,
      tenantId,
      scopeKey,
      baseUrl,
      shopId,
      shopKey: '',
      prepareUrl,
      completeUrl,
      cardNumber,
      cardHolder,
      isEnabled: Boolean(row.isEnabled),
      configStatus: 'DECRYPTION_FAILED',
      configError: dec.error || 'DECRYPTION_FAILED',
      connectionStatus: 'ERROR',
      lastVerifiedAt: row.lastVerifiedAt ?? null,
      lastError: dec.error || 'DECRYPTION_FAILED',
    };
  }

  const shopKey = dec.shopKey;
  if (!row.isEnabled) {
    return {
      integrationId: row.id,
      tenantId,
      scopeKey,
      baseUrl,
      shopId,
      shopKey,
      prepareUrl,
      completeUrl,
      cardNumber,
      cardHolder,
      isEnabled: false,
      configStatus: 'DISABLED',
      configError: 'Ushbu tenant uchun Hamyon API faolsizlantirilgan.',
      connectionStatus: row.connectionStatus || 'DISABLED',
      lastVerifiedAt: row.lastVerifiedAt ?? null,
      lastError: row.lastError ?? null,
    };
  }

  if (!baseUrl || !shopId || !shopKey) {
    return {
      integrationId: row.id,
      tenantId,
      scopeKey,
      baseUrl,
      shopId,
      shopKey,
      prepareUrl,
      completeUrl,
      cardNumber,
      cardHolder,
      isEnabled: true,
      configStatus: 'INVALID_CONFIGURATION',
      configError: 'Tenant Hamyon API sozlamalari to‘liq emas (Base URL, Shop ID yoki Shop Key yetishmayapti).',
      connectionStatus: row.connectionStatus || 'NOT_CONFIGURED',
      lastVerifiedAt: row.lastVerifiedAt ?? null,
      lastError: row.lastError ?? null,
    };
  }

  const urlCheck = validateHamyonBaseUrl(baseUrl, true);
  if (!urlCheck.ok) {
    return {
      integrationId: row.id,
      tenantId,
      scopeKey,
      baseUrl,
      shopId,
      shopKey,
      prepareUrl,
      completeUrl,
      cardNumber,
      cardHolder,
      isEnabled: true,
      configStatus: 'INVALID_CONFIGURATION',
      configError: urlCheck.error || 'Tenant Hamyon API Base URL noto‘g‘ri.',
      connectionStatus: 'ERROR',
      lastVerifiedAt: row.lastVerifiedAt ?? null,
      lastError: urlCheck.error || null,
    };
  }

  return {
    integrationId: row.id,
    tenantId,
    scopeKey,
    baseUrl,
    shopId,
    shopKey,
    prepareUrl,
    completeUrl,
    cardNumber,
    cardHolder,
    isEnabled: true,
    configStatus: 'CONFIGURED',
    configError: null,
    connectionStatus: row.connectionStatus || 'CONFIGURED',
    lastVerifiedAt: row.lastVerifiedAt ?? null,
    lastError: row.lastError ?? null,
  };
}

/**
 * Pure strict resolver used by both DB service and unit tests.
 * NEVER falls back to any global (tenant_id IS NULL) configuration.
 */
export function resolveTenantHamyonConfigFromRow(
  tenantId: number | null | undefined,
  row: typeof integrationSettings.$inferSelect | null | undefined,
): HamyonEffectiveConfig {
  if (!tenantId || !Number.isInteger(tenantId) || tenantId <= 0) {
    return emptyTenantConfig(
      null,
      'NOT_CONFIGURED',
      'Tenant identifikatori ko‘rsatilmagan. Global Hamyon API fallback taqiqlangan.',
    );
  }
  if (!row || row.tenantId !== tenantId || row.integrationType !== 'HAMYON_API') {
    return emptyTenantConfig(
      tenantId,
      'NOT_CONFIGURED',
      'Ushbu tenant uchun Hamyon API hali sozlanmagan.',
    );
  }
  return mapTenantHamyonRow(row);
}

/**
 * Strict Per-Tenant Hamyon API configuration loader.
 * Rules:
 *  - tenantId is mandatory (> 0 integer).
 *  - Queries ONLY integration_settings WHERE integration_type='HAMYON_API' AND tenant_id = tenantId.
 *  - NEVER falls back to global (tenant_id IS NULL) rows or runtime global snapshots.
 */
export async function getTenantHamyonConfig(
  tenantId: number | null | undefined,
): Promise<HamyonEffectiveConfig> {
  if (!tenantId || !Number.isInteger(tenantId) || tenantId <= 0) {
    return emptyTenantConfig(
      null,
      'NOT_CONFIGURED',
      'Tenant identifikatori ko‘rsatilmagan. Global Hamyon API fallback taqiqlangan.',
    );
  }

  const [tenantRow] = await db
    .select()
    .from(integrationSettings)
    .where(
      and(
        eq(integrationSettings.integrationType, 'HAMYON_API'),
        eq(integrationSettings.tenantId, tenantId),
      ),
    )
    .limit(1);

  return resolveTenantHamyonConfigFromRow(tenantId, tenantRow ?? null);
}

export function buildHamyonStatusSummaryFromConfig(
  cfg: HamyonEffectiveConfig,
): TenantHamyonStatusSummary {
  let host: string | null = null;
  if (cfg.baseUrl) {
    try {
      const parsed = new URL(cfg.baseUrl);
      if (parsed.protocol === 'https:') host = parsed.host;
    } catch {
      host = null;
    }
  }
  const hasCredentials = Boolean(host && cfg.shopId && cfg.shopKey);
  const mode: TenantHamyonStatusSummary['mode'] =
    cfg.configStatus === 'CONFIGURED'
      ? 'LIVE'
      : cfg.configStatus === 'DISABLED'
        ? 'DISABLED'
        : 'AWAITING_CONFIG';

  return {
    configured: hasCredentials && cfg.configStatus !== 'DECRYPTION_FAILED',
    enabled: cfg.configStatus === 'CONFIGURED',
    configStatus: cfg.configStatus,
    endpointHost: host,
    mode,
    connectionStatus: cfg.connectionStatus,
    lastVerifiedAt: cfg.lastVerifiedAt ? cfg.lastVerifiedAt.toISOString() : null,
    lastError: cfg.lastError,
    cardConfigured: Boolean(cfg.cardNumber),
    cardHolderSet: Boolean(cfg.cardHolder),
  };
}

export async function getTenantHamyonStatusSummary(
  tenantId: number | null | undefined,
): Promise<TenantHamyonStatusSummary> {
  const cfg = await getTenantHamyonConfig(tenantId);
  return buildHamyonStatusSummaryFromConfig(cfg);
}

export const HamyonConfigurationService = {
  /**
   * Strictly resolves configuration for the given tenant ONLY.
   * Global fallback (tenant_id IS NULL / runtime snapshot) has been completely removed.
   */
  async getForTenant(tenantId: number | null | undefined): Promise<HamyonEffectiveConfig> {
    return getTenantHamyonConfig(tenantId);
  },

  /**
   * Lists ONLY tenant-scoped HAMYON_API configurations (never returns global tenant_id IS NULL rows).
   */
  async findByShopId(shopId: string): Promise<HamyonEffectiveConfig[]> {
    const clean = shopId.trim();
    const rows = await db
      .select()
      .from(integrationSettings)
      .where(
        and(
          eq(integrationSettings.integrationType, 'HAMYON_API'),
          isNotNull(integrationSettings.tenantId),
        ),
      );
    const mapped = rows.map((r) => mapTenantHamyonRow(r));
    if (!clean) return mapped;
    return mapped.filter((m) => m.shopId === clean);
  },

  mapRow(row: typeof integrationSettings.$inferSelect): HamyonEffectiveConfig {
    return mapTenantHamyonRow(row);
  },

  async reload(): Promise<void> {
    await reloadConfigFromDb();
  },
};

function isDuplicateAmountError(msg?: string): boolean {
  const lower = (msg || '').toLowerCase();
  return (
    lower.includes('ochiq to') ||
    lower.includes('bu summada') ||
    lower.includes('bir xil summa') ||
    lower.includes('duplicate') ||
    lower.includes('already exists')
  );
}

// ==================== 3. OFFICIAL HAMYON API CLIENT ====================
export const HamyonApiClient = {
  /**
   * POST /payment/create (application/x-www-form-urlencoded)
   * Params: shop_id, shop_key, amount, order_id
   */
  async createPayment(
    params: {
      baseUrl: string;
      shopId: string;
      shopKey: string;
      amount: number;
      orderId: string;
    },
    fetchImpl?: HamyonFetchFn,
  ): Promise<HamyonCreateResponse> {
    const parsed = sanitizeBaseUrl(params.baseUrl);
    if (!parsed) {
      return { ok: false, error: 'Hamyon API Base URL noto‘g‘ri.' };
    }
    const url = new URL('/payment/create', parsed.origin).toString();
    const form = new URLSearchParams({
      shop_id: params.shopId,
      shop_key: params.shopKey,
      amount: String(params.amount),
      order_id: params.orderId,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const doFetch: HamyonFetchFn = fetchImpl || fetch;

    try {
      const resp = await doFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: controller.signal,
      });
      const data = (await resp.json().catch(() => ({}))) as {
        payment_id?: string | number;
        order_id?: string;
        amount?: number | string;
        card?: string;
        expires_in?: number;
        expire_at?: number;
        message?: string;
        error?: string;
        pay_url?: string;
        url?: string;
      };

      if (!resp.ok || data.error || !data.payment_id) {
        const errText = data.error || data.message || `Hamyon API xatosi (HTTP ${resp.status}).`;
        return {
          ok: false,
          httpStatus: resp.status,
          duplicateAmount: isDuplicateAmountError(errText),
          error: errText,
        };
      }

      const safeMeta: Record<string, unknown> = {
        payment_id: String(data.payment_id),
        order_id: data.order_id ? String(data.order_id) : params.orderId,
        amount: data.amount !== undefined ? Number(data.amount) : params.amount,
        card: data.card ? String(data.card) : null,
        expires_in: data.expires_in !== undefined ? Number(data.expires_in) : 300,
        expire_at: data.expire_at !== undefined ? Number(data.expire_at) : null,
        message: data.message ? String(data.message) : null,
        payment_url:
          typeof data.pay_url === 'string' && sanitizeBaseUrl(data.pay_url)
            ? data.pay_url
            : typeof data.url === 'string' && sanitizeBaseUrl(data.url)
              ? data.url
              : null,
      };

      return {
        ok: true,
        httpStatus: resp.status,
        paymentId: String(data.payment_id),
        orderId: data.order_id ? String(data.order_id) : params.orderId,
        amount: data.amount !== undefined ? Number(data.amount) : params.amount,
        card: data.card ? String(data.card) : '',
        expiresIn: data.expires_in !== undefined ? Number(data.expires_in) : 300,
        expireAt: data.expire_at !== undefined ? Number(data.expire_at) : undefined,
        message: data.message ? String(data.message) : undefined,
        safeMeta,
      };
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        timeout: isTimeout,
        error: isTimeout
          ? 'Hamyon API /payment/create javobi kechikdi (timeout). Buyurtma tekshiruvga o‘tkazildi.'
          : 'Hamyon API serveri bilan bog‘lanib bo‘lmadi.',
      };
    } finally {
      clearTimeout(timer);
    }
  },

  /**
   * GET /payment/status?payment_id=...
   * Official optional verification endpoint (requires no shop_key).
   */
  async getPaymentStatus(
    params: { baseUrl: string; paymentId: string },
    fetchImpl?: HamyonFetchFn,
  ): Promise<HamyonStatusResponse> {
    const parsed = sanitizeBaseUrl(params.baseUrl);
    if (!parsed) return { ok: false, error: 'Hamyon API Base URL noto‘g‘ri.' };
    const url = new URL('/payment/status', parsed.origin);
    url.searchParams.set('payment_id', params.paymentId);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const doFetch: HamyonFetchFn = fetchImpl || fetch;

    try {
      const resp = await doFetch(url.toString(), {
        method: 'GET',
        signal: controller.signal,
      });
      const data = (await resp.json().catch(() => ({}))) as {
        payment_id?: string | number;
        order_id?: string;
        shop_id?: string | number;
        amount?: number | string;
        status?: string;
        created_at?: number;
        expire_at?: number;
        expires_in?: number;
        error?: string;
      };
      if (!resp.ok || data.error) {
        return {
          ok: false,
          httpStatus: resp.status,
          error: data.error || `Hamyon API status xatosi (HTTP ${resp.status}).`,
        };
      }
      const normStatus = String(data.status || '').toLowerCase();
      const status =
        normStatus === 'paid' || normStatus === 'cancel' || normStatus === 'pending'
          ? (normStatus as 'pending' | 'paid' | 'cancel')
          : undefined;
      return {
        ok: true,
        httpStatus: resp.status,
        paymentId: data.payment_id !== undefined ? String(data.payment_id) : params.paymentId,
        orderId: data.order_id ? String(data.order_id) : undefined,
        shopId: data.shop_id !== undefined ? String(data.shop_id) : undefined,
        amount: data.amount !== undefined ? Number(data.amount) : undefined,
        status,
        createdAt: data.created_at,
        expireAt: data.expire_at,
        expiresIn: data.expires_in,
      };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error && error.name === 'AbortError'
            ? 'Hamyon API status so‘rovi vaqti tugadi (timeout).'
            : 'Hamyon API bilan bog‘lanishda xatolik.',
      };
    } finally {
      clearTimeout(timer);
    }
  },

  /**
   * POST /payment/cancel (application/x-www-form-urlencoded)
   * Params: payment_id, shop_key
   * CRITICAL: inspects `status` field even on HTTP 200 ("paid" means funds arrived in time!).
   */
  async cancelPayment(
    params: { baseUrl: string; paymentId: string; shopKey: string },
    fetchImpl?: HamyonFetchFn,
  ): Promise<HamyonCancelResponse> {
    const parsed = sanitizeBaseUrl(params.baseUrl);
    if (!parsed) return { ok: false, error: 'Hamyon API Base URL noto‘g‘ri.' };
    const url = new URL('/payment/cancel', parsed.origin).toString();
    const form = new URLSearchParams({
      payment_id: params.paymentId,
      shop_key: params.shopKey,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const doFetch: HamyonFetchFn = fetchImpl || fetch;

    try {
      const resp = await doFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: controller.signal,
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        payment_id?: string | number;
        status?: string;
        message?: string;
        error?: string;
      };
      if (!resp.ok || data.error) {
        return {
          ok: false,
          httpStatus: resp.status,
          error: data.error || data.message || `Hamyon cancel xatosi (HTTP ${resp.status}).`,
        };
      }
      const status = data.status === 'paid' ? 'paid' : data.status === 'cancel' ? 'cancel' : undefined;
      return {
        ok: true,
        httpStatus: resp.status,
        paymentId: data.payment_id !== undefined ? String(data.payment_id) : params.paymentId,
        status,
        message: data.message,
      };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error && error.name === 'AbortError'
            ? 'Hamyon API cancel so‘rovi vaqti tugadi (timeout).'
            : 'Hamyon API cancel so‘rovida tarmoq xatosi.',
      };
    } finally {
      clearTimeout(timer);
    }
  },

  /**
   * Non-destructive connectivity test using official read-only GET /payment/status.
   * Official Hamyon API docs do not expose a separate authenticated ping endpoint.
   * STRICT: NEVER falls back to global (tenant_id IS NULL) configuration.
   */
  async testConnection(
    params: { baseUrl?: string; shopId?: string; shopKey?: string },
    fetchImpl?: HamyonFetchFn,
  ): Promise<HamyonTestResult> {
    const baseUrl = (params?.baseUrl ?? '').trim();
    const shopId = (params?.shopId ?? '').trim();
    const shopKey = (params?.shopKey ?? '').trim();

    if (!baseUrl) {
      return {
        ok: false,
        status: 'NOT_CONFIGURED',
        message: 'Hamyon API Base URL kiritilmagan.',
      };
    }
    if (!shopId) {
      return {
        ok: false,
        status: 'NOT_CONFIGURED',
        message: 'Shop ID kiritilmagan.',
      };
    }
    if (!shopKey) {
      return {
        ok: false,
        status: 'NOT_CONFIGURED',
        message: 'Shop Key kiritilmagan.',
      };
    }
    const urlCheck = validateHamyonBaseUrl(baseUrl, true);
    if (!urlCheck.ok || !urlCheck.url) {
      return {
        ok: false,
        status: 'ERROR',
        message: urlCheck.error || 'Base URL noto‘g‘ri (https://hamyon-api.uz formatida bo‘lishi kerak).',
      };
    }

    const url = new URL('/payment/status', urlCheck.url.origin);
    url.searchParams.set('payment_id', '__connectivity_check__');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const doFetch: HamyonFetchFn = fetchImpl || fetch;

    try {
      const resp = await doFetch(url.toString(), { method: 'GET', signal: controller.signal });
      // Official /payment/status returns 404 or 400 JSON for unknown payment_id — proves host & endpoint are alive
      if (resp.status === 200 || resp.status === 400 || resp.status === 404) {
        return {
          ok: true,
          status: 'CONNECTED',
          httpStatus: resp.status,
          message: 'Hamyon API bilan ulanish muvaffaqiyatli tekshirildi.',
          note: 'Rasmiy Hamyon API hujjatida alohida auth-ping endpointi yo‘q; GET /payment/status orqali server mavjudligi tekshirildi. Shop ID va Shop Key haqiqiyligi birinchi /payment/create so‘rovida tasdiqlanadi.',
        };
      }
      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: false,
          status: 'ERROR',
          httpStatus: resp.status,
          message: `Hamyon API ruxsat xatosi (HTTP ${resp.status}). Shop ID yoki Shop Key ni tekshiring.`,
        };
      }
      return {
        ok: false,
        status: 'ERROR',
        httpStatus: resp.status,
        message: `Hamyon API kutilmagan javob qaytardi (HTTP ${resp.status}).`,
      };
    } catch (error) {
      return {
        ok: false,
        status: 'ERROR',
        message:
          error instanceof Error && error.name === 'AbortError'
            ? 'Hamyon API javob berish vaqti tugadi (timeout).'
            : 'Hamyon API javob bermadi yoki serverga ulanib bo‘lmadi.',
      };
    } finally {
      clearTimeout(timer);
    }
  },
};

// ==================== 4. NOTIFICATION SERVICE ====================
export const PaymentNotificationService = {
  async notifyUser(tenantId: number, userId: number, textHtml: string): Promise<void> {
    try {
      const [bot] = await db
        .select()
        .from(telegramBots)
        .where(eq(telegramBots.tenantId, tenantId))
        .limit(1);
      if (!bot || bot.status !== 'ACTIVE' || !bot.isVerifiedLive) return;
      const [user] = await db
        .select({ telegramId: tenantUsers.telegramId })
        .from(tenantUsers)
        .where(and(eq(tenantUsers.id, userId), eq(tenantUsers.tenantId, tenantId)))
        .limit(1);
      if (!user?.telegramId) return;
      const token = decryptSecret(bot.encryptedToken);
      if (!isValidBotTokenFormat(token)) return;
      await telegramSendMessage(token, user.telegramId, textHtml);
    } catch {
      // Never roll back committed payment transactions due to Telegram delivery hiccups
    }
  },
};

// ==================== 5. ATOMIC ANTI-COLLISION AMOUNT ALLOCATOR ====================
function advisoryLockKey(scopeKey: string): number {
  const digest = crypto.createHash('sha256').update(`hamyon:${scopeKey}`).digest();
  return digest.readInt32BE(0);
}

async function allocateUniqueAmountInTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: { baseAmountUzs: number; scopeKey: string; minExtraOffset?: number },
): Promise<{ uniqueAmountUzs: number; adjustmentUzs: number } | null> {
  // Cluster-safe transaction advisory lock (works across multiple Node.js instances!)
  const lockId = advisoryLockKey(params.scopeKey);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${lockId})`);

  const openRows = await tx
    .select({ uniqueAmountUzs: paymentOrders.uniqueAmountUzs })
    .from(paymentOrders)
    .where(
      and(
        inArray(paymentOrders.status, [...HAMYON_OPEN_STATUSES]),
        gt(paymentOrders.expiresAt, new Date()),
      ),
    );

  const taken = new Set(openRows.map((r) => r.uniqueAmountUzs));
  const startOffset = Math.max(0, params.minExtraOffset ?? 0);
  for (let offset = startOffset; offset <= HAMYON_MAX_AMOUNT_ADJUSTMENT_UZS; offset++) {
    const candidate = params.baseAmountUzs + offset;
    if (!taken.has(candidate)) {
      return { uniqueAmountUzs: candidate, adjustmentUzs: offset };
    }
  }
  return null;
}

// ==================== 6. ATOMIC IDEMPOTENT FULFILLMENT ====================
export async function fulfillPaidOrderAtomic(params: {
  orderId: number;
  providerPaymentId: string;
  amountReceivedUzs: number;
  source: 'CALLBACK' | 'STATUS_CHECK' | 'CANCEL_RACE_PAID' | 'MANUAL_RECONCILE';
  meta?: Record<string, unknown>;
  adminId?: number | null;
  note?: string;
}): Promise<{
  outcome: 'PAID_NOW' | 'ALREADY_PAID' | 'RECONCILIATION_REQUIRED' | 'NOT_FOUND' | 'AMOUNT_MISMATCH';
  order: typeof paymentOrders.$inferSelect | null;
  balanceAfterUzs?: number;
}> {
  const result = await db.transaction(async (tx) => {
    const locked = await tx.execute(
      sql`SELECT * FROM payment_orders WHERE id = ${params.orderId} FOR UPDATE`,
    );
    const row = locked.rows[0] as { id: number } | undefined;
    if (!row) return { outcome: 'NOT_FOUND' as const, order: null };

    const [order] = await tx
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.id, params.orderId))
      .limit(1);
    if (!order) return { outcome: 'NOT_FOUND' as const, order: null };

    // Idempotency guard: already PAID
    if (order.status === 'PAID') {
      return { outcome: 'ALREADY_PAID' as const, order };
    }

    // Strict exact amount check
    if (params.source !== 'MANUAL_RECONCILE' && params.amountReceivedUzs !== order.uniqueAmountUzs) {
      const errMsg = `Summa mos kelmadi: kutilgan ${order.uniqueAmountUzs}, kelgan ${params.amountReceivedUzs}.`;
      const [flagged] = await tx
        .update(paymentOrders)
        .set({
          status: 'RECONCILIATION_REQUIRED',
          lastError: errMsg,
          providerTxId: order.providerTxId || params.providerPaymentId,
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, order.id))
        .returning();
      return { outcome: 'AMOUNT_MISMATCH' as const, order: flagged || order };
    }

    // Late PAID arriving after CANCELLED / EXPIRED must NEVER be silently discarded
    if (
      params.source !== 'MANUAL_RECONCILE' &&
      (order.status === 'CANCELLED' || order.status === 'EXPIRED')
    ) {
      const errMsg = `To‘lov ${order.status} holatidan keyin PAID bo‘lib keldi (${params.providerPaymentId}). Qo‘lda tekshiruv kerak.`;
      const [flagged] = await tx
        .update(paymentOrders)
        .set({
          status: 'RECONCILIATION_REQUIRED',
          providerStatus: 'paid',
          providerTxId: order.providerTxId || params.providerPaymentId,
          lastError: errMsg,
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, order.id))
        .returning();
      return { outcome: 'RECONCILIATION_REQUIRED' as const, order: flagged || order };
    }

    const txKey = params.providerPaymentId || order.providerTxId || order.uniqueReference;

    // Insert unique payment_transactions record (DB unique constraint guarantees once-only delivery!)
    const existingTx = await tx
      .select({ id: paymentTransactions.id })
      .from(paymentTransactions)
      .where(eq(paymentTransactions.providerTxId, txKey))
      .limit(1);
    if (existingTx.length > 0 && order.status !== 'RECONCILIATION_REQUIRED') {
      return { outcome: 'ALREADY_PAID' as const, order };
    }

    let balanceBeforeUzs: number | null = null;
    let balanceAfterUzs: number | null = null;

    if (order.paymentType === 'BALANCE_TOPUP') {
      await tx
        .insert(balances)
        .values({ tenantId: order.tenantId, userId: order.userId, amountUzs: 0 })
        .onConflictDoNothing();

      await tx.execute(
        sql`SELECT id FROM balances WHERE tenant_id = ${order.tenantId} AND user_id = ${order.userId} FOR UPDATE`,
      );
      const [bal] = await tx
        .select()
        .from(balances)
        .where(and(eq(balances.tenantId, order.tenantId), eq(balances.userId, order.userId)))
        .limit(1);

      balanceBeforeUzs = bal?.amountUzs ?? 0;
      // Credit baseAmountUzs (never silently hide or inflate balance with collision offset)
      const creditAmount = order.baseAmountUzs;
      balanceAfterUzs = balanceBeforeUzs + creditAmount;

      await tx
        .update(balances)
        .set({ amountUzs: balanceAfterUzs, updatedAt: new Date() })
        .where(eq(balances.id, bal!.id));

      await tx.insert(balanceLedger).values({
        tenantId: order.tenantId,
        userId: order.userId,
        entryType: 'TOPUP',
        amountUzs: creditAmount,
        balanceAfterUzs,
        referenceId: order.orderCode,
        reason:
          params.source === 'MANUAL_RECONCILE'
            ? `Qo‘lda tasdiqlangan Hamyon to‘ldirish (${order.orderCode})`
            : `Hamyon API orqali balans to‘ldirildi (${order.orderCode})`,
        adminId: params.adminId ?? null,
      });
    } else if (order.paymentType === 'LISTING_PAYMENT' && order.listingId) {
      const [listing] = await tx
        .select()
        .from(listings)
        .where(and(eq(listings.id, order.listingId), eq(listings.tenantId, order.tenantId)))
        .limit(1);
      if (listing && (listing.status === 'PENDING_PAYMENT' || listing.status === 'DRAFT')) {
        await tx
          .update(listings)
          .set({ status: 'READY_TO_SUBMIT', updatedAt: new Date() })
          .where(eq(listings.id, listing.id));
        await tx.insert(listingStatusHistory).values({
          tenantId: order.tenantId,
          listingId: listing.id,
          fromStatus: listing.status,
          toStatus: 'READY_TO_SUBMIT',
          changedByAdminId: params.adminId ?? null,
          note:
            params.source === 'MANUAL_RECONCILE'
              ? `Qo‘lda tasdiqlangan to‘lov (${params.note || 'reconcile'}). Foydalanuvchi tasdig‘i kutilmoqda.`
              : `To‘lov tasdiqlandi (${txKey}). Foydalanuvchi tasdig‘i kutilmoqda.`,
        });
      }
    }

    if (existingTx.length === 0) {
      await tx.insert(paymentTransactions).values({
        tenantId: order.tenantId,
        userId: order.userId,
        paymentOrderId: order.id,
        providerTxId: txKey,
        transactionType: order.paymentType,
        amountUzs: order.uniqueAmountUzs,
        balanceBeforeUzs,
        balanceAfterUzs,
        status: 'PAID',
        reconciled: params.source === 'MANUAL_RECONCILE',
        rawMeta: { source: params.source, ...(params.meta || {}) },
      });
    }

    const now = new Date();
    const [updated] = await tx
      .update(paymentOrders)
      .set({
        status: 'PAID',
        providerStatus: 'paid',
        providerTxId: txKey,
        paidAt: order.paidAt || now,
        lastError: null,
        reconciliationNote: params.note || order.reconciliationNote,
        reconciledByAdminId: params.adminId ?? order.reconciledByAdminId,
        reconciledAt: params.source === 'MANUAL_RECONCILE' ? now : order.reconciledAt,
        updatedAt: now,
      })
      .where(eq(paymentOrders.id, order.id))
      .returning();

    return {
      outcome: 'PAID_NOW' as const,
      order: updated || order,
      balanceAfterUzs: balanceAfterUzs ?? undefined,
    };
  });

  if (result.outcome === 'PAID_NOW' && result.order) {
    broadcastToTenant(result.order.tenantId, 'payment:updated', {
      orderId: result.order.id,
      status: 'PAID',
    });
    broadcastToSuperAdmin('payment:updated', {
      orderId: result.order.id,
      tenantId: result.order.tenantId,
      status: 'PAID',
    });
    if (result.order.paymentType === 'BALANCE_TOPUP') {
      const text = `✅ <b>To‘lov tasdiqlandi!</b>\nBuyurtma: <code>${result.order.orderCode}</code>\nBalansingizga <b>${result.order.baseAmountUzs.toLocaleString('uz-UZ')} so‘m</b> qo‘shildi.`;
      void PaymentNotificationService.notifyUser(result.order.tenantId, result.order.userId, text);
    } else if (result.order.listingId) {
      broadcastToTenant(result.order.tenantId, 'listing:updated', {
        listingId: result.order.listingId,
        status: 'READY_TO_SUBMIT',
      });
      const paidOrder = result.order;
      void import('./telegram-bot-engine.ts')
        .then((mod) =>
          mod.sendPaidListingConfirmPreview({
            tenantId: paidOrder.tenantId,
            userId: paidOrder.userId,
            listingId: paidOrder.listingId!,
            orderCode: paidOrder.orderCode,
            paidAmountUzs: paidOrder.uniqueAmountUzs,
            fromBalance: false,
          }),
        )
        .then((sent) => {
          if (!sent) {
            const fallbackText =
              `✅ <b>To‘lov tasdiqlandi!</b>\nBuyurtma: <code>${paidOrder.orderCode}</code>\n` +
              `E’loningizni moderatsiyaga yuborish uchun ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.`;
            return PaymentNotificationService.notifyUser(paidOrder.tenantId, paidOrder.userId, fallbackText);
          }
        })
        .catch(() => {
          const fallbackText =
            `✅ <b>To‘lov tasdiqlandi!</b>\nBuyurtma: <code>${paidOrder.orderCode}</code>\n` +
            `E’loningizni moderatsiyaga yuborish uchun ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.`;
          void PaymentNotificationService.notifyUser(paidOrder.tenantId, paidOrder.userId, fallbackText);
        });
    } else {
      const text =
        `✅ <b>To‘lov tasdiqlandi!</b>\nBuyurtma: <code>${result.order.orderCode}</code>\n` +
        `E’loningizni moderatsiyaga yuborish uchun ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.`;
      void PaymentNotificationService.notifyUser(result.order.tenantId, result.order.userId, text);
    }
  } else if (result.outcome === 'RECONCILIATION_REQUIRED' || result.outcome === 'AMOUNT_MISMATCH') {
    broadcastToSuperAdmin('payment:updated', {
      orderId: result.order?.id,
      status: 'RECONCILIATION_REQUIRED',
    });
  }

  return result;
}

// ==================== 7. PAYMENT ORCHESTRATOR ====================
export const PaymentOrchestrator = {
  async createOrder(
    params: {
      tenantId: number;
      userId: number;
      paymentType: 'LISTING_PAYMENT' | 'BALANCE_TOPUP';
      baseAmountUzs: number;
      listingId?: number | null;
      fallbackCardNumber?: string;
      fallbackCardHolder?: string;
      orderPrefix?: string;
      fetchImpl?: HamyonFetchFn;
    },
  ): Promise<{
    ok: boolean;
    order: typeof paymentOrders.$inferSelect;
    adjustmentUzs: number;
    providerMode: 'LIVE' | 'AWAITING_CONFIG' | 'DISABLED' | 'ERROR' | 'RECONCILIATION_REQUIRED';
    message: string;
  }> {
    const cfg = await getTenantHamyonConfig(params.tenantId);
    const [bot] = await db
      .select({ id: telegramBots.id })
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, params.tenantId))
      .limit(1);

    const orderCode = generateCode(params.orderPrefix || (params.paymentType === 'BALANCE_TOPUP' ? 'TOP' : 'ORD'));
    const expiresAt = new Date(Date.now() + HAMYON_PAYMENT_WINDOW_MS);

    // Single source of truth for Hamyon card details: ONLY this tenant's HAMYON_API configuration.
    // Never uses placeholder card numbers, global config, or another tenant's card.
    const tenantCardNumber = cfg.cardNumber || '';
    const tenantCardHolder = cfg.cardHolder || '';

    // Step 1: Allocate atomic unique payable amount inside DB transaction
    const created = await db.transaction(async (tx) => {
      const alloc = await allocateUniqueAmountInTx(tx, {
        baseAmountUzs: params.baseAmountUzs,
        scopeKey: cfg.scopeKey,
      });
      if (!alloc) {
        return null;
      }
      const [order] = await tx
        .insert(paymentOrders)
        .values({
          tenantId: params.tenantId,
          botId: bot?.id ?? null,
          userId: params.userId,
          listingId: params.listingId ?? null,
          orderCode,
          paymentType: params.paymentType,
          baseAmountUzs: params.baseAmountUzs,
          paymentAdjustmentUzs: alloc.adjustmentUzs,
          uniqueAmountUzs: alloc.uniqueAmountUzs,
          currency: 'UZS',
          uniqueReference: generateCode('REF'),
          status: 'CREATED',
          providerName: 'HAMYON',
          cardNumber: tenantCardNumber,
          cardHolder: tenantCardHolder,
          expiresAt,
        })
        .returning();
      return { order: order!, adjustmentUzs: alloc.adjustmentUzs };
    });

    if (!created) {
      throw new Error('AMOUNT_COLLISION_EXHAUSTED');
    }

    // If this tenant's Hamyon API is not configured, disabled, invalid, or decryption failed — NEVER fallback to global!
    if (cfg.configStatus !== 'CONFIGURED') {
      const reason =
        cfg.configError ||
        (cfg.configStatus === 'DISABLED'
          ? 'Ushbu tenant uchun Hamyon API faolsizlantirilgan.'
          : cfg.configStatus === 'DECRYPTION_FAILED'
            ? 'Tenant Hamyon API kalitini shifrdan chiqarib bo‘lmadi.'
            : cfg.configStatus === 'INVALID_CONFIGURATION'
              ? 'Tenant Hamyon API konfiguratsiyasi to‘liq yoki to‘g‘ri emas.'
              : 'Ushbu tenant uchun Hamyon API hali sozlanmagan.');
      const nextStatus =
        cfg.configStatus === 'DECRYPTION_FAILED' || cfg.configStatus === 'INVALID_CONFIGURATION'
          ? 'RECONCILIATION_REQUIRED'
          : 'PENDING';
      const [updated] = await db
        .update(paymentOrders)
        .set({ status: nextStatus, lastError: reason, updatedAt: new Date() })
        .where(eq(paymentOrders.id, created.order.id))
        .returning();
      return {
        ok: false,
        order: updated || created.order,
        adjustmentUzs: created.adjustmentUzs,
        providerMode:
          cfg.configStatus === 'DISABLED'
            ? 'DISABLED'
            : cfg.configStatus === 'NOT_CONFIGURED'
              ? 'AWAITING_CONFIG'
              : 'RECONCILIATION_REQUIRED',
        message: reason,
      };
    }

    // Step 2: Call official POST /payment/create (up to 3 attempts ONLY if provider reports duplicate open amount)
    let currentAmount = created.order.uniqueAmountUzs;
    let currentAdj = created.adjustmentUzs;
    let createRes: HamyonCreateResponse | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      createRes = await HamyonApiClient.createPayment(
        {
          baseUrl: cfg.baseUrl,
          shopId: cfg.shopId,
          shopKey: cfg.shopKey,
          amount: currentAmount,
          orderId: created.order.orderCode,
        },
        params.fetchImpl,
      );
      if (createRes.ok) break;
      if (createRes.timeout) break; // CRITICAL: never blindly retry on timeout!
      if (!createRes.duplicateAmount) break;

      // Provider reported duplicate open amount -> allocate next free +1 so‘m offset atomically
      const nextAlloc = await db.transaction((tx) =>
        allocateUniqueAmountInTx(tx, {
          baseAmountUzs: params.baseAmountUzs,
          scopeKey: cfg.scopeKey,
          minExtraOffset: currentAdj + 1,
        }),
      );
      if (!nextAlloc) break;
      currentAmount = nextAlloc.uniqueAmountUzs;
      currentAdj = nextAlloc.adjustmentUzs;
      await db
        .update(paymentOrders)
        .set({
          uniqueAmountUzs: currentAmount,
          paymentAdjustmentUzs: currentAdj,
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, created.order.id));
    }

    if (createRes?.ok && createRes.paymentId) {
      const nextExpiresAt = createRes.expireAt
        ? new Date(createRes.expireAt * 1000)
        : new Date(Date.now() + (createRes.expiresIn ?? 300) * 1000);
      const resolvedCard = safeCardNumberOrEmpty(createRes.card) || tenantCardNumber;
      const [updated] = await db
        .update(paymentOrders)
        .set({
          status: 'PENDING',
          providerStatus: 'pending',
          providerTxId: createRes.paymentId,
          cardNumber: resolvedCard,
          cardHolder: tenantCardHolder,
          expiresAt: nextExpiresAt,
          providerMetadata: createRes.safeMeta || null,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, created.order.id))
        .returning();
      broadcastToTenant(params.tenantId, 'payment:updated', {
        orderId: created.order.id,
        status: 'PENDING',
      });
      return {
        ok: true,
        order: updated || created.order,
        adjustmentUzs: currentAdj,
        providerMode: 'LIVE',
        message: 'To‘lov yaratildi. Ko‘rsatilgan kartaga aniq summani 5 daqiqa ichida o‘tkazing.',
      };
    }

    if (createRes?.timeout) {
      const [flagged] = await db
        .update(paymentOrders)
        .set({
          status: 'RECONCILIATION_REQUIRED',
          lastError: createRes.error || 'Timeout on /payment/create',
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, created.order.id))
        .returning();
      return {
        ok: false,
        order: flagged || created.order,
        adjustmentUzs: currentAdj,
        providerMode: 'RECONCILIATION_REQUIRED',
        message: createRes.error || 'To‘lov yaratishda timeout yuz berdi. Qo‘lda tekshiriladi.',
      };
    }

    const errMsg = createRes?.error || 'Hamyon API orqali to‘lov yaratib bo‘lmadi.';
    const [failed] = await db
      .update(paymentOrders)
      .set({
        status: 'FAILED',
        lastError: errMsg,
        updatedAt: new Date(),
      })
      .where(eq(paymentOrders.id, created.order.id))
      .returning();
    return {
      ok: false,
      order: failed || created.order,
      adjustmentUzs: currentAdj,
      providerMode: 'ERROR',
      message: errMsg,
    };
  },

  async findOrderByIdentifier(identifier: string, tenantId?: number) {
    const clean = identifier.trim();
    const numericId = /^\d+$/.test(clean) ? Number(clean) : null;

    if (numericId) {
      const conds = [eq(paymentOrders.id, numericId)];
      if (tenantId) conds.push(eq(paymentOrders.tenantId, tenantId));
      const [byId] = await db.select().from(paymentOrders).where(and(...conds)).limit(1);
      if (byId) return byId;
    }

    const txConds = [eq(paymentOrders.providerTxId, clean)];
    if (tenantId) txConds.push(eq(paymentOrders.tenantId, tenantId));
    const [byTx] = await db.select().from(paymentOrders).where(and(...txConds)).limit(1);
    if (byTx) return byTx;

    const codeConds = [eq(paymentOrders.orderCode, clean)];
    if (tenantId) codeConds.push(eq(paymentOrders.tenantId, tenantId));
    const [byCode] = await db.select().from(paymentOrders).where(and(...codeConds)).limit(1);
    return byCode || null;
  },

  /**
   * Returns an open, unexpired LISTING_PAYMENT order belonging strictly to (tenantId, userId, listingId).
   * Used to prevent duplicate open orders when reopening payment from bot or WebApp.
   */
  async findActiveListingOrder(params: {
    tenantId: number;
    userId: number;
    listingId: number;
  }) {
    const [active] = await db
      .select()
      .from(paymentOrders)
      .where(
        and(
          eq(paymentOrders.tenantId, params.tenantId),
          eq(paymentOrders.userId, params.userId),
          eq(paymentOrders.listingId, params.listingId),
          eq(paymentOrders.paymentType, 'LISTING_PAYMENT'),
          inArray(paymentOrders.status, [...HAMYON_OPEN_STATUSES]),
          gt(paymentOrders.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(paymentOrders.createdAt))
      .limit(1);
    return active || null;
  },

  /**
   * Returns any order that MUST block creating a new payment attempt for the same listing:
   * - PAID (already fulfilled)
   * - RECONCILIATION_REQUIRED (ambiguous / late paid / amount mismatch)
   * - CANCEL_REQUESTED (cancel not yet confirmed by Hamyon)
   * - Active unexpired open order (CREATED/PENDING/WAITING/PREPARE/VERIFYING)
   */
  async findBlockingListingOrder(params: {
    tenantId: number;
    userId: number;
    listingId: number;
  }) {
    const rows = await db
      .select()
      .from(paymentOrders)
      .where(
        and(
          eq(paymentOrders.tenantId, params.tenantId),
          eq(paymentOrders.userId, params.userId),
          eq(paymentOrders.listingId, params.listingId),
          eq(paymentOrders.paymentType, 'LISTING_PAYMENT'),
        ),
      )
      .orderBy(desc(paymentOrders.createdAt))
      .limit(10);

    const nowMs = Date.now();
    const paid = rows.find((r) => r.status === 'PAID');
    if (paid) return { order: paid, reason: 'ALREADY_PAID' as const };

    const recon = rows.find((r) => r.status === 'RECONCILIATION_REQUIRED');
    if (recon) return { order: recon, reason: 'RECONCILIATION_REQUIRED' as const };

    const cancelReq = rows.find((r) => r.status === 'CANCEL_REQUESTED');
    if (cancelReq) return { order: cancelReq, reason: 'CANCEL_REQUESTED' as const };

    const active = rows.find(
      (r) =>
        (HAMYON_OPEN_STATUSES as readonly string[]).includes(r.status) &&
        r.expiresAt.getTime() > nowMs,
    );
    if (active) return { order: active, reason: 'ACTIVE_ORDER' as const };

    return null;
  },

  async checkOrderStatus(
    order: typeof paymentOrders.$inferSelect,
    fetchImpl?: HamyonFetchFn,
  ): Promise<{
    order: typeof paymentOrders.$inferSelect;
    verified: boolean;
    message: string;
  }> {
    if (order.status === 'PAID') {
      return { order, verified: true, message: 'To‘lov allaqachon tasdiqlangan.' };
    }
    if (order.status === 'CANCELLED') {
      return { order, verified: false, message: 'To‘lov bekor qilingan.' };
    }

    const cfg = await getTenantHamyonConfig(order.tenantId);

    // If tenant config is missing or undecryptable, never use global or another tenant's config.
    if (order.providerTxId && cfg.configStatus === 'DECRYPTION_FAILED') {
      return {
        order,
        verified: false,
        message: 'Tenant Hamyon API konfiguratsiyasini shifrdan chiqarib bo‘lmadi (reconciliation talab etiladi).',
      };
    }

    // If order has a live Hamyon payment_id, check official GET /payment/status strictly via this tenant's baseUrl
    if (order.providerTxId && cfg.baseUrl && cfg.configStatus !== 'NOT_CONFIGURED') {
      const statusRes = await HamyonApiClient.getPaymentStatus(
        { baseUrl: cfg.baseUrl, paymentId: order.providerTxId },
        fetchImpl,
      );
      if (statusRes.ok && statusRes.status === 'paid') {
        const fulfilled = await fulfillPaidOrderAtomic({
          orderId: order.id,
          providerPaymentId: statusRes.paymentId || order.providerTxId,
          amountReceivedUzs: statusRes.amount ?? order.uniqueAmountUzs,
          source: 'STATUS_CHECK',
          meta: { statusResponse: statusRes },
        });
        if (fulfilled.outcome === 'PAID_NOW' || fulfilled.outcome === 'ALREADY_PAID') {
          return {
            order: fulfilled.order || order,
            verified: true,
            message: 'To‘lov Hamyon API orqali tasdiqlandi!',
          };
        }
        return {
          order: fulfilled.order || order,
          verified: false,
          message: 'To‘lov qo‘shimcha tekshiruvga yuborildi (RECONCILIATION_REQUIRED).',
        };
      }
      if (statusRes.ok && statusRes.status === 'cancel') {
        const [cancelled] = await db
          .update(paymentOrders)
          .set({
            status: 'CANCELLED',
            providerStatus: 'cancel',
            cancelledAt: order.cancelledAt || new Date(),
            cancelReason: order.cancelReason || 'timeout',
            updatedAt: new Date(),
          })
          .where(eq(paymentOrders.id, order.id))
          .returning();
        broadcastToTenant(order.tenantId, 'payment:updated', {
          orderId: order.id,
          status: 'CANCELLED',
        });
        return {
          order: cancelled || order,
          verified: false,
          message: 'To‘lov Hamyon API tomonidan bekor qilingan.',
        };
      }
      if (!statusRes.ok) {
        return {
          order,
          verified: false,
          message: 'To‘lov holatini aniqlash imkoni bo‘lmadi. Bir ozdan so‘ng qayta tekshiring.',
        };
      }
    }

    // If 5-minute window expired and still not paid, reconcile/cancel on Hamyon side
    if (order.expiresAt.getTime() < Date.now()) {
      if (order.providerTxId && cfg.baseUrl && cfg.shopKey) {
        const cancelRes = await HamyonApiClient.cancelPayment(
          { baseUrl: cfg.baseUrl, paymentId: order.providerTxId, shopKey: cfg.shopKey },
          fetchImpl,
        );
        if (cancelRes.ok && cancelRes.status === 'paid') {
          const fulfilled = await fulfillPaidOrderAtomic({
            orderId: order.id,
            providerPaymentId: order.providerTxId,
            amountReceivedUzs: order.uniqueAmountUzs,
            source: 'CANCEL_RACE_PAID',
          });
          return {
            order: fulfilled.order || order,
            verified: fulfilled.outcome === 'PAID_NOW' || fulfilled.outcome === 'ALREADY_PAID',
            message: 'To‘lov muddati tugashidan oldin yetib kelgan — tasdiqlandi!',
          };
        }
        const [expired] = await db
          .update(paymentOrders)
          .set({
            status: cancelRes.ok ? 'CANCELLED' : 'EXPIRED',
            providerStatus: cancelRes.ok ? 'cancel' : order.providerStatus,
            cancelledAt: cancelRes.ok ? new Date() : order.cancelledAt,
            cancelReason: 'timeout',
            updatedAt: new Date(),
          })
          .where(eq(paymentOrders.id, order.id))
          .returning();
        return {
          order: expired || order,
          verified: false,
          message: '5 daqiqalik to‘lov muddati tugadi. Yangi to‘lov yarating.',
        };
      }
      const [expired] = await db
        .update(paymentOrders)
        .set({ status: 'EXPIRED', cancelReason: 'timeout', updatedAt: new Date() })
        .where(eq(paymentOrders.id, order.id))
        .returning();
      return {
        order: expired || order,
        verified: false,
        message: '5 daqiqalik to‘lov muddati tugadi. Yangi to‘lov yarating.',
      };
    }

    if (!order.providerTxId) {
      return {
        order,
        verified: false,
        message:
          'Hamyon API hali sozlanmagan yoki payment_id yaratilmagan. To‘lov qo‘lda tekshiriladi.',
      };
    }

    return {
      order,
      verified: false,
      message: 'To‘lov kutilmoqda. Pul tushganda avtomatik tasdiqlanadi.',
    };
  },

  async cancelOrder(
    order: typeof paymentOrders.$inferSelect,
    reason = 'merchant',
    fetchImpl?: HamyonFetchFn,
  ): Promise<{
    ok: boolean;
    order: typeof paymentOrders.$inferSelect;
    status: string;
    message: string;
  }> {
    if (order.status === 'PAID') {
      return {
        ok: false,
        order,
        status: 'PAID',
        message: 'Tasdiqlangan to‘lovni bekor qilib bo‘lmaydi.',
      };
    }
    if (order.status === 'CANCELLED') {
      return {
        ok: true,
        order,
        status: 'CANCELLED',
        message: 'To‘lov allaqachon bekor qilingan.',
      };
    }

    const cfg = await getTenantHamyonConfig(order.tenantId);
    if (order.providerTxId && cfg.configStatus !== 'CONFIGURED' && cfg.configStatus !== 'DISABLED') {
      const [pendingCancel] = await db
        .update(paymentOrders)
        .set({
          status: 'CANCEL_REQUESTED',
          cancelReason: reason,
          lastError: cfg.configError || 'Tenant Hamyon API konfiguratsiyasi mavjud emas.',
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, order.id))
        .returning();
      return {
        ok: false,
        order: pendingCancel || order,
        status: 'CANCEL_REQUESTED',
        message: cfg.configError || 'Tenant Hamyon API konfiguratsiyasi mavjud emas — reconciliation talab etiladi.',
      };
    }
    if (order.providerTxId && cfg.baseUrl && cfg.shopKey) {
      const cancelRes = await HamyonApiClient.cancelPayment(
        {
          baseUrl: cfg.baseUrl,
          paymentId: order.providerTxId,
          shopKey: cfg.shopKey,
        },
        fetchImpl,
      );

      // CRITICAL per official Hamyon docs: if cancel returns status=paid, fulfill instead of cancelling!
      if (cancelRes.ok && cancelRes.status === 'paid') {
        const fulfilled = await fulfillPaidOrderAtomic({
          orderId: order.id,
          providerPaymentId: order.providerTxId,
          amountReceivedUzs: order.uniqueAmountUzs,
          source: 'CANCEL_RACE_PAID',
          meta: { cancelResponse: cancelRes },
        });
        return {
          ok: false,
          order: fulfilled.order || order,
          status: 'PAID',
          message: 'To‘lov shu orada tushib ulgurgan — buyurtma tasdiqlandi!',
        };
      }

      if (!cancelRes.ok) {
        const [pendingCancel] = await db
          .update(paymentOrders)
          .set({
            status: 'CANCEL_REQUESTED',
            cancelReason: reason,
            lastError: cancelRes.error || 'Hamyon cancel javobi olinmadi.',
            updatedAt: new Date(),
          })
          .where(eq(paymentOrders.id, order.id))
          .returning();
        return {
          ok: false,
          order: pendingCancel || order,
          status: 'CANCEL_REQUESTED',
          message: cancelRes.error || 'Hamyon API dan bekor qilish tasdiqlanmadi — holat tekshiriladi.',
        };
      }
    }

    const [updated] = await db
      .update(paymentOrders)
      .set({
        status: 'CANCELLED',
        providerStatus: 'cancel',
        cancelledAt: new Date(),
        cancelReason: reason,
        updatedAt: new Date(),
      })
      .where(eq(paymentOrders.id, order.id))
      .returning();

    broadcastToTenant(order.tenantId, 'payment:updated', {
      orderId: order.id,
      status: 'CANCELLED',
    });
    broadcastToSuperAdmin('payment:updated', {
      orderId: order.id,
      tenantId: order.tenantId,
      status: 'CANCELLED',
    });
    void PaymentNotificationService.notifyUser(
      order.tenantId,
      order.userId,
      `🚫 <b>To‘lov bekor qilindi.</b>\nBuyurtma: <code>${order.orderCode}</code>\nXohlasangiz yangi to‘lov yaratishingiz mumkin.`,
    );

    return {
      ok: true,
      order: updated || order,
      status: 'CANCELLED',
      message: 'To‘lov bekor qilindi.',
    };
  },
};

// ==================== 8. CALLBACK SERVICE (PREPARE & COMPLETE) ====================
function safeStr(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

export const HamyonCallbackService = {
  async processCallback(
    callbackType: 'PREPARE' | 'COMPLETE',
    raw: HamyonCallbackInput,
  ): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
    const providerPaymentId = safeStr(raw.payment_id);
    const orderCode = safeStr(raw.order_id);
    const shopId = safeStr(raw.shop_id);
    const amountRaw = safeStr(raw.amount); // Preserve exact string for MD5!
    const providerStatus = safeStr(raw.status).toLowerCase() || (callbackType === 'PREPARE' ? 'prepare' : '');
    const reason = safeStr(raw.reason);
    const paidAtRaw = safeStr(raw.paid_at);
    const receivedSign = safeStr(raw.sign);

    // Strictly sanitized copy (never stores shop_key or sign raw secret)
    const payloadSafe: Record<string, unknown> = {
      payment_id: providerPaymentId,
      order_id: orderCode,
      shop_id: shopId,
      amount: amountRaw,
      status: providerStatus,
      reason: reason || undefined,
      paid_at: paidAtRaw || undefined,
      sign_present: Boolean(receivedSign),
    };

    const dedupKey = sha256Hex(
      `${callbackType}|${shopId}|${providerPaymentId}|${orderCode}|${providerStatus}|${amountRaw}|${reason}|${paidAtRaw}|${receivedSign ? 'signed' : 'nosign'}`,
    );

    if (!providerPaymentId || !shopId || !amountRaw || !receivedSign) {
      await this.recordCallbackLog({
        providerPaymentId,
        orderCode,
        shopId,
        callbackType,
        providerStatus,
        amountRaw,
        signatureValid: false,
        dedupKey: `${dedupKey}_${Date.now()}`,
        payloadSafe,
        processingStatus: 'REJECTED_MISMATCH',
        errorMessage: 'Majburiy callback parametrlari to‘liq emas.',
      });
      return { httpStatus: 400, body: { error: 'params' } };
    }

    // 1. Resolve order from DB (NEVER trust tenant_id from callback!)
    let order = null as typeof paymentOrders.$inferSelect | null;
    if (providerPaymentId) {
      const [byPid] = await db
        .select()
        .from(paymentOrders)
        .where(eq(paymentOrders.providerTxId, providerPaymentId))
        .limit(1);
      order = byPid || null;
    }
    if (!order && orderCode) {
      const [byCode] = await db
        .select()
        .from(paymentOrders)
        .where(eq(paymentOrders.orderCode, orderCode))
        .limit(1);
      order = byCode || null;
    }

    // 2. STRICT TENANT ISOLATION:
    //    - If order exists in DB, resolve Hamyon config ONLY for order.tenantId.
    //      NEVER fall back to global or another tenant's shop_key!
    //    - Only when order does not exist yet, match among tenant-scoped (tenant_id IS NOT NULL) rows.
    let cfg: HamyonEffectiveConfig | null = null;
    if (order) {
      const tenantCfg = await getTenantHamyonConfig(order.tenantId);
      if (
        tenantCfg.configStatus !== 'DECRYPTION_FAILED' &&
        tenantCfg.shopId === shopId &&
        tenantCfg.shopKey
      ) {
        cfg = tenantCfg;
      }
    } else {
      const matches = await HamyonConfigurationService.findByShopId(shopId);
      cfg = matches.find((m) => m.tenantId !== null && m.configStatus !== 'DECRYPTION_FAILED' && Boolean(m.shopKey)) || null;
    }

    // 3. Verify MD5 signature using exact official formula and constant-time comparison
    const signValid = Boolean(
      cfg?.shopKey &&
        HamyonSignatureVerifier.verify({
          shopId,
          paymentId: providerPaymentId,
          amountRaw,
          shopKey: cfg.shopKey,
          receivedSign,
        }),
    );

    if (!signValid) {
      await this.recordCallbackLog({
        paymentOrderId: order?.id ?? null,
        providerPaymentId,
        orderCode,
        shopId,
        callbackType,
        providerStatus,
        amountRaw,
        signatureValid: false,
        dedupKey: `${dedupKey}_badsig_${Date.now()}`,
        payloadSafe,
        processingStatus: 'REJECTED_SIGNATURE',
        errorMessage: 'Callback imzosi (MD5 sign) mos kelmadi.',
      });
      return { httpStatus: 403, body: { error: 'imzo' } };
    }

    // 4. Deduplication check for retries (0s, 3s, 10s, 30s, 60s)
    const [existingCb] = await db
      .select({ id: paymentCallbacks.id, processingStatus: paymentCallbacks.processingStatus })
      .from(paymentCallbacks)
      .where(eq(paymentCallbacks.dedupKey, dedupKey))
      .limit(1);
    if (existingCb && existingCb.processingStatus === 'PROCESSED') {
      return { httpStatus: 200, body: { result: 'ok', duplicate: true } };
    }

    if (!order) {
      await this.recordCallbackLog({
        providerPaymentId,
        orderCode,
        shopId,
        callbackType,
        providerStatus,
        amountRaw,
        signatureValid: true,
        dedupKey,
        payloadSafe,
        processingStatus: 'NOT_FOUND',
        errorMessage: 'Buyurtma bazada topilmadi.',
      });
      // Return 200 only if permanent unknown without order_id; otherwise 404 allows retry if prepare beat create insert
      return { httpStatus: 404, body: { error: 'not_found' } };
    }

    // Strict integer amount check
    const amountNum = Number(amountRaw);
    if (!Number.isFinite(amountNum) || Math.floor(amountNum) !== amountNum || amountNum !== order.uniqueAmountUzs) {
      await db
        .update(paymentOrders)
        .set({
          status: 'RECONCILIATION_REQUIRED',
          lastError: `Callback summasi mos kelmadi: kutilgan ${order.uniqueAmountUzs}, kelgan ${amountRaw}.`,
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, order.id));
      await this.recordCallbackLog({
        paymentOrderId: order.id,
        providerPaymentId,
        orderCode,
        shopId,
        callbackType,
        providerStatus,
        amountRaw,
        signatureValid: true,
        dedupKey,
        payloadSafe,
        processingStatus: 'REJECTED_MISMATCH',
        errorMessage: `Summa mos emas: ${amountRaw} !== ${order.uniqueAmountUzs}`,
      });
      broadcastToSuperAdmin('payment:updated', { orderId: order.id, status: 'RECONCILIATION_REQUIRED' });
      return { httpStatus: 200, body: { result: 'ok' } };
    }

    // 5. PREPARE callback — NEVER credit balance or activate listing!
    if (callbackType === 'PREPARE') {
      const canTransition =
        order.status === 'CREATED' || order.status === 'PENDING' || order.status === 'WAITING';
      await db
        .update(paymentOrders)
        .set({
          providerTxId: order.providerTxId || providerPaymentId,
          providerStatus: 'prepare',
          status: canTransition ? 'PREPARE' : order.status,
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, order.id));

      await this.recordCallbackLog({
        paymentOrderId: order.id,
        providerPaymentId,
        orderCode,
        shopId,
        callbackType,
        providerStatus: 'prepare',
        amountRaw,
        signatureValid: true,
        dedupKey,
        payloadSafe,
        processingStatus: 'PROCESSED',
      });
      broadcastToTenant(order.tenantId, 'payment:updated', {
        orderId: order.id,
        status: canTransition ? 'PREPARE' : order.status,
      });
      return { httpStatus: 200, body: { result: 'ok' } };
    }

    // 6. COMPLETE callback (`paid` | `cancel`)
    if (providerStatus === 'paid') {
      const fulfilled = await fulfillPaidOrderAtomic({
        orderId: order.id,
        providerPaymentId,
        amountReceivedUzs: amountNum,
        source: 'CALLBACK',
        meta: payloadSafe,
      });

      const cbStatus =
        fulfilled.outcome === 'PAID_NOW'
          ? 'PROCESSED'
          : fulfilled.outcome === 'ALREADY_PAID'
            ? 'IGNORED_DUPLICATE'
            : 'RECONCILIATION_REQUIRED';

      await this.recordCallbackLog({
        paymentOrderId: order.id,
        providerPaymentId,
        orderCode,
        shopId,
        callbackType,
        providerStatus: 'paid',
        amountRaw,
        signatureValid: true,
        dedupKey,
        payloadSafe,
        processingStatus: cbStatus,
        errorMessage:
          cbStatus === 'RECONCILIATION_REQUIRED'
            ? `Order holati ${order.status} dan keyin paid callback keldi.`
            : undefined,
      });
      return { httpStatus: 200, body: { result: 'ok' } };
    }

    if (providerStatus === 'cancel') {
      // CRITICAL: NEVER revert a PAID order back to CANCELLED!
      if (order.status === 'PAID') {
        await this.recordCallbackLog({
          paymentOrderId: order.id,
          providerPaymentId,
          orderCode,
          shopId,
          callbackType,
          providerStatus: 'cancel',
          amountRaw,
          signatureValid: true,
          dedupKey,
          payloadSafe,
          processingStatus: 'IGNORED_DUPLICATE',
          errorMessage: 'To‘lov allaqachon PAID — kechikkan cancel e’tiborsiz qoldirildi.',
        });
        return { httpStatus: 200, body: { result: 'ok' } };
      }

      if (order.status !== 'CANCELLED') {
        await db
          .update(paymentOrders)
          .set({
            status: 'CANCELLED',
            providerStatus: 'cancel',
            providerTxId: order.providerTxId || providerPaymentId,
            cancelledAt: new Date(),
            cancelReason: reason || 'timeout',
            updatedAt: new Date(),
          })
          .where(eq(paymentOrders.id, order.id));
        broadcastToTenant(order.tenantId, 'payment:updated', {
          orderId: order.id,
          status: 'CANCELLED',
        });
        broadcastToSuperAdmin('payment:updated', {
          orderId: order.id,
          tenantId: order.tenantId,
          status: 'CANCELLED',
        });
        void PaymentNotificationService.notifyUser(
          order.tenantId,
          order.userId,
          `🚫 <b>To‘lov bekor qilindi.</b>\nBuyurtma: <code>${order.orderCode}</code>\nSabab: ${reason === 'merchant' ? 'foydalanuvchi/admin tomonidan bekor qilindi' : 'to‘lov muddati (5 daqiqa) tugadi'}.`,
        );
      }

      await this.recordCallbackLog({
        paymentOrderId: order.id,
        providerPaymentId,
        orderCode,
        shopId,
        callbackType,
        providerStatus: 'cancel',
        amountRaw,
        signatureValid: true,
        dedupKey,
        payloadSafe,
        processingStatus: order.status === 'CANCELLED' ? 'IGNORED_DUPLICATE' : 'PROCESSED',
      });
      return { httpStatus: 200, body: { result: 'ok' } };
    }

    await this.recordCallbackLog({
      paymentOrderId: order.id,
      providerPaymentId,
      orderCode,
      shopId,
      callbackType,
      providerStatus,
      amountRaw,
      signatureValid: true,
      dedupKey,
      payloadSafe,
      processingStatus: 'REJECTED_MISMATCH',
      errorMessage: `Noma’lum complete status: ${providerStatus}`,
    });
    return { httpStatus: 400, body: { error: 'status' } };
  },

  async recordCallbackLog(params: {
    paymentOrderId?: number | null;
    providerPaymentId: string;
    orderCode: string;
    shopId: string;
    callbackType: 'PREPARE' | 'COMPLETE';
    providerStatus: string;
    amountRaw: string;
    signatureValid: boolean;
    dedupKey: string;
    payloadSafe: Record<string, unknown>;
    processingStatus: string;
    errorMessage?: string;
  }) {
    await db
      .insert(paymentCallbacks)
      .values({
        paymentOrderId: params.paymentOrderId ?? null,
        providerPaymentId: params.providerPaymentId,
        orderCode: params.orderCode,
        shopId: params.shopId,
        callbackType: params.callbackType,
        providerStatus: params.providerStatus,
        amountRaw: params.amountRaw,
        signatureValid: params.signatureValid,
        dedupKey: params.dedupKey,
        payloadSafe: params.payloadSafe,
        processingStatus: params.processingStatus,
        errorMessage: params.errorMessage ?? null,
        processedAt: new Date(),
      })
      .onConflictDoNothing({ target: paymentCallbacks.dedupKey });
  },
};

// ==================== 9. RECONCILIATION SERVICE ====================
export const PaymentReconciliationService = {
  async manualReconcile(params: {
    orderId: number;
    adminId: number;
    action: 'APPROVE_PAID' | 'MARK_CANCELLED';
    note: string;
    ipAddress?: string | null;
  }) {
    const [order] = await db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.id, params.orderId))
      .limit(1);
    if (!order) {
      return { ok: false, status: 404, error: 'To‘lov buyurtmasi topilmadi.' };
    }

    if (params.action === 'APPROVE_PAID') {
      const res = await fulfillPaidOrderAtomic({
        orderId: order.id,
        providerPaymentId: order.providerTxId || `MANUAL_${order.orderCode}`,
        amountReceivedUzs: order.uniqueAmountUzs,
        source: 'MANUAL_RECONCILE',
        adminId: params.adminId,
        note: params.note,
      });

      await db.insert(configurationAuditLogs).values({
        actorId: params.adminId,
        settingKey: 'hamyon.manual_reconcile',
        scopeType: 'PAYMENT',
        scopeId: String(order.id),
        action: 'APPROVE_PAID',
        oldValueMasked: order.status,
        newValueMasked: res.order?.status || 'PAID',
        ipAddress: params.ipAddress ?? null,
      });
      await db.insert(systemLogs).values({
        tenantId: order.tenantId,
        category: 'HAMYON_RECONCILE',
        level: 'WARN',
        message: `Super Admin #${params.adminId} buyurtmani (${order.orderCode}) qo‘lda PAID qildi: ${params.note}`,
      });

      return {
        ok: true,
        order: res.order,
        alreadyPaid: res.outcome === 'ALREADY_PAID',
        message:
          res.outcome === 'ALREADY_PAID'
            ? 'Ushbu buyurtma allaqachon tasdiqlangan (dublikat tranzaksiya yaratilmadi).'
            : 'Buyurtma qo‘lda tasdiqlandi va audit logga yozildi.',
      };
    }

    if (order.status === 'PAID') {
      return {
        ok: false,
        status: 400,
        error: 'Allaqachon PAID bo‘lgan to‘lovni bekor qilib bo‘lmaydi.',
      };
    }

    const [updated] = await db
      .update(paymentOrders)
      .set({
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelReason: 'merchant',
        reconciliationNote: params.note,
        reconciledByAdminId: params.adminId,
        reconciledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(paymentOrders.id, order.id))
      .returning();

    await db.insert(configurationAuditLogs).values({
      actorId: params.adminId,
      settingKey: 'hamyon.manual_reconcile',
      scopeType: 'PAYMENT',
      scopeId: String(order.id),
      action: 'MARK_CANCELLED',
      oldValueMasked: order.status,
      newValueMasked: 'CANCELLED',
      ipAddress: params.ipAddress ?? null,
    });

    broadcastToTenant(order.tenantId, 'payment:updated', { orderId: order.id, status: 'CANCELLED' });
    return {
      ok: true,
      order: updated,
      message: 'Buyurtma bekor qilingan deb belgilandi va audit logga yozildi.',
    };
  },

  async getRecentCallbacks(orderId: number) {
    return db
      .select()
      .from(paymentCallbacks)
      .where(eq(paymentCallbacks.paymentOrderId, orderId))
      .orderBy(desc(paymentCallbacks.receivedAt))
      .limit(25);
  },
};
