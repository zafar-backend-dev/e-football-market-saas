import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  balanceLedger,
  balances,
  listingImages,
  listings,
  listingStatusHistory,
  mediaAssets,
  paymentOrders,
  pricingTiers,
  telegramBots,
  tenantGuarantorAdmins,
  tenants,
  tenantSettings,
  tenantUsers,
  webappSessions,
  webhookLogs,
} from '../db/schema.ts';
import {
  decryptSecret,
  generateCode,
  generateOpaqueToken,
  isSafeUrl,
  normalizeUzsPrice,
  safeEqualHex,
  sha256Hex,
  verifyTelegramInitData,
} from '../lib/crypto.ts';
import { getRequestBaseUrl } from '../lib/config-store.ts';
import { getTenantHamyonStatus } from '../lib/payments.ts';
import {
  getTenantHamyonConfig,
  PaymentOrchestrator,
  safeCardHolderOrEmpty,
  safeCardNumberOrEmpty,
} from '../lib/hamyon-engine.ts';
import {
  normalizeExchangeState,
  parseBooleanField,
  validateExchangeInput,
} from '../lib/exchange.ts';
import { validateListingTitle } from '../lib/listing-validation.ts';
import {
  type AllowedImageMime,
  getListingImagesMeta,
  getTenantListingImagesMetaMap,
  MAX_LISTING_IMAGE_BYTES,
  MAX_LISTING_IMAGES,
  validateImageBuffer,
} from '../lib/image-storage.ts';
import {
  buildPublicMediaUrl,
  isUuid,
  MediaService,
  MediaServiceError,
} from '../lib/media-service.ts';
import { readMultipartRequest } from '../lib/multipart.ts';
import {
  DEFAULT_MENU_BUTTON_TEXT,
  isValidBotTokenFormat,
  scrubBotToken,
} from '../lib/telegram.ts';
import {
  markChannelListingAsSold,
  notifyTenantAdminPendingModeration,
  processTelegramWebhookUpdate,
  type TelegramUpdatePayload,
} from '../lib/telegram-bot-engine.ts';
import { parseCookieHeader } from '../middleware/auth.ts';
import { broadcastToTenant } from '../lib/ws.ts';
import { calculateTenantListingFee } from './client-admin.ts';

const router = Router();

const WEBAPP_COOKIE_NAME = 'efm_webapp_sid';
const WEBAPP_SESSION_TTL_SECONDS = 7 * 86400; // 7 days

function setWebAppSessionCookie(res: Response, rawToken: string): void {
  res.cookie(WEBAPP_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: WEBAPP_SESSION_TTL_SECONDS * 1000,
    path: '/api/v1',
  });
}

function clearWebAppSessionCookie(res: Response): void {
  res.cookie(WEBAPP_COOKIE_NAME, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 0,
    path: '/api/v1',
  });
}

type TenantBotLookup =
  | {
      ok: true;
      tenant: typeof tenants.$inferSelect;
      bot: typeof telegramBots.$inferSelect | null;
    }
  | { ok: false; status: number; code: string; error: string };

async function resolveTenantAndBotBySlug(slug: string): Promise<TenantBotLookup> {
  const clean = slug.trim();
  if (!clean) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Marketplace topilmadi.' };
  }
  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, clean)).limit(1);
  if (!tenant) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Marketplace topilmadi.' };
  }
  const [bot] = await db
    .select()
    .from(telegramBots)
    .where(eq(telegramBots.tenantId, tenant.id))
    .limit(1);

  if (tenant.status === 'BLOCKED' || tenant.status === 'SUSPENDED' || tenant.status === 'EXPIRED') {
    return {
      ok: false,
      status: 403,
      code: 'TENANT_BLOCKED',
      error: 'Ushbu marketplace vaqtincha to‘xtatilgan yoki bloklangan.',
    };
  }
  if (bot && (bot.status === 'BLOCKED' || bot.status === 'SUSPENDED' || bot.status === 'EXPIRED')) {
    return {
      ok: false,
      status: 403,
      code: 'BOT_BLOCKED',
      error: 'Ushbu Telegram bot vaqtincha to‘xtatilgan yoki bloklangan.',
    };
  }
  return { ok: true, tenant, bot: bot || null };
}

async function upsertTelegramTenantUser(
  tenantId: number,
  verified: {
    id: string;
    first_name: string;
    last_name?: string;
    username?: string;
    language_code?: string;
  },
) {
  const now = new Date();
  const [user] = await db
    .insert(tenantUsers)
    .values({
      tenantId,
      telegramId: verified.id,
      username: verified.username || null,
      firstName: verified.first_name || 'Foydalanuvchi',
      lastName: verified.last_name || null,
      languageCode: verified.language_code || null,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: [tenantUsers.tenantId, tenantUsers.telegramId],
      set: {
        firstName: verified.first_name || 'Foydalanuvchi',
        lastName: verified.last_name || null,
        username: verified.username || null,
        languageCode: verified.language_code || null,
        lastSeenAt: now,
        updatedAt: now,
      },
    })
    .returning();
  return user || null;
}

async function issueWebAppSession(params: {
  tenantId: number;
  botId: number;
  userId: number;
}) {
  const sessionId = generateOpaqueToken(16);
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + WEBAPP_SESSION_TTL_SECONDS * 1000);

  const [session] = await db
    .insert(webappSessions)
    .values({
      id: sessionId,
      tenantId: params.tenantId,
      botId: params.botId,
      userId: params.userId,
      sessionTokenHash: tokenHash,
      expiresAt,
      lastActivityAt: new Date(),
    })
    .returning();

  return { session: session!, rawToken, expiresAt };
}

function readWebAppTokenFromRequest(req: Request): string {
  const headerToken = String(req.headers['x-webapp-session'] || '').trim();
  if (headerToken) return headerToken;
  const cookies = parseCookieHeader(req.headers.cookie);
  return (cookies[WEBAPP_COOKIE_NAME] || '').trim();
}

async function resolveAuthenticatedWebAppContext(
  tenant: typeof tenants.$inferSelect,
  bot: typeof telegramBots.$inferSelect | null,
  req: Request,
): Promise<{
  user: typeof tenantUsers.$inferSelect;
  sessionId: string | null;
  authSource: 'SESSION' | 'INIT_DATA';
} | null> {
  // 1. Check dedicated WebApp session (strictly bound to tenantId + botId!)
  const rawSessionToken = readWebAppTokenFromRequest(req);
  if (rawSessionToken && bot) {
    const tokenHash = sha256Hex(rawSessionToken);
    const [sess] = await db
      .select()
      .from(webappSessions)
      .where(
        and(
          eq(webappSessions.sessionTokenHash, tokenHash),
          eq(webappSessions.tenantId, tenant.id),
          eq(webappSessions.botId, bot.id),
          isNull(webappSessions.revokedAt),
          gte(webappSessions.expiresAt, new Date()),
        ),
      )
      .limit(1);
    if (sess) {
      const [user] = await db
        .select()
        .from(tenantUsers)
        .where(and(eq(tenantUsers.id, sess.userId), eq(tenantUsers.tenantId, tenant.id)))
        .limit(1);
      if (user && user.status !== 'BLOCKED') {
        void db
          .update(webappSessions)
          .set({ lastActivityAt: new Date() })
          .where(eq(webappSessions.id, sess.id));
        void db
          .update(tenantUsers)
          .set({ lastSeenAt: new Date() })
          .where(eq(tenantUsers.id, user.id));
        return { user, sessionId: sess.id, authSource: 'SESSION' };
      }
    }
  }

  // 2. Cryptographic Telegram initData verification (NEVER trusts initDataUnsafe or frontend user_id!)
  const initData = String(req.headers['x-telegram-init-data'] || '').trim();
  if (initData && bot?.encryptedToken) {
    let token = '';
    try {
      token = decryptSecret(bot.encryptedToken);
    } catch {
      return null;
    }
    if (!isValidBotTokenFormat(token)) return null;
    const verified = verifyTelegramInitData(initData, token);
    if (!verified) return null;
    const user = await upsertTelegramTenantUser(tenant.id, verified);
    if (!user || user.status === 'BLOCKED') return null;
    return { user, sessionId: null, authSource: 'INIT_DATA' };
  }

  // No unauthenticated fallback! Plain browser visitors only see public catalog.
  return null;
}

// ==================== PUBLIC TENANT DIRECTORY ====================
router.get('/webapp/tenants', async (_req, res) => {
  try {
    const allTenants = await db
      .select({
        id: tenants.id,
        slug: tenants.slug,
        name: tenants.name,
        status: tenants.status,
      })
      .from(tenants)
      .where(eq(tenants.status, 'ACTIVE'));
    const allBots = await db
      .select({
        tenantId: telegramBots.tenantId,
        botUsername: telegramBots.botUsername,
        botName: telegramBots.botName,
      })
      .from(telegramBots);
    res.json({
      tenants: allTenants.map((t) => ({
        ...t,
        botUsername: allBots.find((b) => b.tenantId === t.id)?.botUsername || null,
      })),
    });
  } catch (error) {
    console.error('List public tenants error:', error);
    res.status(500).json({ error: 'Marketplace ro‘yxatini yuklab bo‘lmadi.' });
  }
});

// ==================== TELEGRAM INITDATA AUTH & SESSION ====================
router.post('/webapp/:slug/auth/telegram', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  if (!bot?.encryptedToken) {
    res.status(400).json({ error: 'Ushbu marketplace uchun Telegram bot ulanmagan.' });
    return;
  }

  const bodyInitData =
    req.body && typeof (req.body as { initData?: unknown }).initData === 'string'
      ? (req.body as { initData: string }).initData.trim()
      : '';
  const initData = bodyInitData || String(req.headers['x-telegram-init-data'] || '').trim();
  if (!initData) {
    res.status(401).json({
      error: 'Telegram initData topilmadi. WebApp ni Telegram bot ichidan qayta oching yoki bot chatidagi tugmalardan foydalaning.',
      code: 'INIT_DATA_MISSING',
    });
    return;
  }

  let botToken = '';
  try {
    botToken = decryptSecret(bot.encryptedToken);
  } catch {
    res.status(500).json({ error: 'Bot tokeni shifrdan chiqarilmadi.' });
    return;
  }
  if (!isValidBotTokenFormat(botToken)) {
    res.status(400).json({ error: 'Bot tokeni haqiqiy Telegram tokeni emas.' });
    return;
  }

  const verified = verifyTelegramInitData(initData, botToken);
  if (!verified) {
    res.status(401).json({
      error: 'Telegram identifikatsiyasi yaroqsiz yoki eskirgan. Ilovani botdan qayta oching.',
      code: 'INIT_DATA_INVALID',
    });
    return;
  }

  try {
    const user = await upsertTelegramTenantUser(tenant.id, verified);
    if (!user) {
      res.status(500).json({ error: 'Foydalanuvchi profilini yaratib bo‘lmadi.' });
      return;
    }
    if (user.status === 'BLOCKED') {
      res.status(403).json({
        error: 'Sizning akkauntingiz ushbu marketplace da bloklangan.',
        code: 'USER_BLOCKED',
      });
      return;
    }

    const { session, rawToken, expiresAt } = await issueWebAppSession({
      tenantId: tenant.id,
      botId: bot.id,
      userId: user.id,
    });
    setWebAppSessionCookie(res, rawToken);

    res.json({
      ok: true,
      sessionToken: rawToken, // Memory-only fallback for Telegram WebViews where cookies are restricted (never put in URL!)
      sessionId: session.id,
      expiresAt: expiresAt.toISOString(),
      tenantId: tenant.id,
      botId: bot.id,
      user: {
        id: user.id,
        telegramId: user.telegramId,
        firstName: user.firstName,
        lastName: user.lastName,
        username: user.username,
        languageCode: user.languageCode,
      },
    });
  } catch (error) {
    console.error('WebApp Telegram auth error:', error);
    res.status(500).json({ error: 'Telegram orqali kirishda xatolik yuz berdi.' });
  }
});

router.post('/webapp/:slug/auth/logout', async (req, res) => {
  const rawToken = readWebAppTokenFromRequest(req);
  if (rawToken) {
    await db
      .update(webappSessions)
      .set({ revokedAt: new Date() })
      .where(eq(webappSessions.sessionTokenHash, sha256Hex(rawToken)));
  }
  clearWebAppSessionCookie(res);
  res.json({ ok: true });
});

// ==================== STOREFRONT BOOTSTRAP (PUBLIC) ====================
router.get('/webapp/:slug/bootstrap', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  try {
    const [settings] = await db
      .select({
        marketplaceTitle: tenantSettings.marketplaceTitle,
        botDescription: tenantSettings.botDescription,
        welcomeMessage: tenantSettings.welcomeMessage,
        bannerUrl: tenantSettings.bannerUrl,
        accentColor: tenantSettings.accentColor,
        listingFooterText: tenantSettings.listingFooterText,
        ownerName: tenantSettings.ownerName,
        ownerUsername: tenantSettings.ownerUsername,
        ownerContactUrl: tenantSettings.ownerContactUrl,
        channelUsername: tenantSettings.channelUsername,
        targetChannelId: tenantSettings.targetChannelId,
        channelVerified: tenantSettings.channelVerified,
        cardNumber: tenantSettings.cardNumber,
        cardHolder: tenantSettings.cardHolder,
        bankName: tenantSettings.bankName,
        paymentInstructions: tenantSettings.paymentInstructions,
      })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenant.id))
      .limit(1);

    const tiers = await db
      .select()
      .from(pricingTiers)
      .where(and(eq(pricingTiers.tenantId, tenant.id), eq(pricingTiers.isActive, true)))
      .orderBy(asc(pricingTiers.minPriceUzs));

    const guarantors = await db
      .select({
        id: tenantGuarantorAdmins.id,
        name: tenantGuarantorAdmins.name,
        telegramUsername: tenantGuarantorAdmins.telegramUsername,
        profileUrl: tenantGuarantorAdmins.profileUrl,
        sortOrder: tenantGuarantorAdmins.sortOrder,
      })
      .from(tenantGuarantorAdmins)
      .where(and(eq(tenantGuarantorAdmins.tenantId, tenant.id), eq(tenantGuarantorAdmins.isActive, true)))
      .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));

    const channel = settings?.channelUsername || settings?.targetChannelId
      ? {
          channelUsername: settings.channelUsername,
          targetChannelId: settings.targetChannelId,
          channelVerified: settings.channelVerified,
        }
      : null;

    res.json({
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, status: tenant.status },
      bot: bot
        ? {
            id: bot.id,
            botName: bot.botName,
            botUsername: bot.botUsername,
            menuButtonText: bot.menuButtonText || DEFAULT_MENU_BUTTON_TEXT,
            menuButtonActive: bot.menuButtonActive,
          }
        : null,
      settings: settings || null,
      tiers,
      guarantors,
      channel,
      hamyonStatus: await getTenantHamyonStatus(tenant.id),
    });
  } catch (error) {
    console.error('WebApp bootstrap error:', error);
    res.status(500).json({ error: 'Marketplace ma’lumotlarini yuklab bo‘lmadi.' });
  }
});

// Active listings feed with DB-level filters & pagination (public catalog)
router.get('/webapp/:slug/listings', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant } = lookup;

  const rawType = typeof req.query['type'] === 'string' ? req.query['type'].trim().toUpperCase() : 'ALL';
  if (rawType !== 'ALL' && rawType !== 'SELL' && rawType !== 'BUY') {
    res.status(400).json({ error: 'E’lon turi filtri noto‘g‘ri.' });
    return;
  }
  const rawExchange = typeof req.query['exchange'] === 'string' ? req.query['exchange'].trim().toLowerCase() : '';
  const exchangeOnlyFilter = rawExchange === 'true' || rawExchange === '1';
  if (rawExchange && !['true', 'false', '1', '0'].includes(rawExchange)) {
    res.status(400).json({ error: 'Obmen filtri noto‘g‘ri.' });
    return;
  }

  const search = typeof req.query['search'] === 'string' ? req.query['search'].trim() : '';
  const google = typeof req.query['google'] === 'string' ? req.query['google'].trim().toLowerCase() : '';
  const gameCenter = typeof req.query['gameCenter'] === 'string' ? req.query['gameCenter'].trim().toLowerCase() : '';
  const minPrice = req.query['minPrice'] ? normalizeUzsPrice(String(req.query['minPrice'])) : 0;
  const maxPrice = req.query['maxPrice'] ? normalizeUzsPrice(String(req.query['maxPrice'])) : 0;
  const sort = typeof req.query['sort'] === 'string' ? req.query['sort'].trim().toLowerCase() : 'newest';

  const rawPage = Number(req.query['page'] ?? 1);
  const rawLimit = Number(req.query['limit'] ?? 24);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 60) : 24;
  const offset = (page - 1) * limit;

  try {
    const conditions: SQL[] = [
      eq(listings.tenantId, tenant.id),
      eq(listings.status, 'ACTIVE'),
    ];

    if (rawType !== 'ALL') {
      conditions.push(eq(listings.type, rawType));
    }
    if (exchangeOnlyFilter) {
      conditions.push(or(eq(listings.exchangeAllowed, true), eq(listings.exchangeOnly, true))!);
    }
    if (google === 'yes') conditions.push(eq(listings.googleLinked, true));
    if (google === 'no') conditions.push(eq(listings.googleLinked, false));
    if (gameCenter === 'yes') conditions.push(eq(listings.gameCenterLinked, true));
    if (gameCenter === 'no') conditions.push(eq(listings.gameCenterLinked, false));
    if (minPrice > 0) conditions.push(gte(listings.priceUzs, minPrice));
    if (maxPrice > 0) conditions.push(lte(listings.priceUzs, maxPrice));
    if (search) {
      const escapedSearch = search.replace(/[%_\\]/g, '\\$&');
      const pattern = `%${escapedSearch}%`;
      conditions.push(
        or(
          ilike(listings.listingCode, pattern),
          ilike(listings.title, pattern),
          ilike(listings.description, pattern),
        )!,
      );
    }

    const whereClause = and(...conditions);

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(listings)
      .where(whereClause);
    const total = Number(countRow?.count ?? 0);

    const orderExpr =
      sort === 'price_asc'
        ? [asc(listings.priceUzs), desc(listings.createdAt)]
        : sort === 'price_desc'
          ? [desc(listings.priceUzs), desc(listings.createdAt)]
          : [desc(listings.createdAt), desc(listings.id)];

    const rows = await db
      .select()
      .from(listings)
      .where(whereClause)
      .orderBy(...orderExpr)
      .limit(limit)
      .offset(offset);

    const imageMap = await getTenantListingImagesMetaMap(tenant.id, false);
    const users = await db
      .select({
        id: tenantUsers.id,
        firstName: tenantUsers.firstName,
        username: tenantUsers.username,
      })
      .from(tenantUsers)
      .where(eq(tenantUsers.tenantId, tenant.id));
    const userMap = new Map(users.map((u) => [u.id, u]));

    const items = rows.map((l) => {
      const owner = userMap.get(l.userId);
      const imageItems = imageMap.get(l.id) || [];
      const normalizedExchange = normalizeExchangeState(
        { exchangeAllowed: l.exchangeAllowed, exchangeOnly: l.exchangeOnly },
        l.type,
      );
      return {
        ...l,
        exchangeAllowed: normalizedExchange.exchangeAllowed,
        exchangeOnly: normalizedExchange.exchangeOnly,
        ownerName: owner?.firstName || 'Sotuvchi',
        ownerUsername: owner?.username || null,
        images: imageItems.map((im) => im.url),
        imageItems,
      };
    });

    res.json({
      listings: items,
      total,
      page,
      limit,
      hasMore: offset + items.length < total,
    });
  } catch (error) {
    console.error('WebApp listings error:', error);
    res.status(500).json({ error: 'E’lonlarni yuklab bo‘lmadi.' });
  }
});

// Server-side authoritative fee calculator
router.post('/webapp/:slug/calculate-fee', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const priceUzs = normalizeUzsPrice((req.body as { price?: string | number })?.price ?? 0);
  const feeUzs = await calculateTenantListingFee(lookup.tenant.id, priceUzs);
  res.json({ priceUzs, feeUzs });
});

// Authenticated user profile, balance, listings, ledger & payment orders
router.get('/webapp/:slug/me', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.json({
      authenticated: false,
      isTelegramVerified: false,
      user: null,
      balanceUzs: 0,
      listings: [],
      ledger: [],
      orders: [],
    });
    return;
  }

  const { user, sessionId } = ctx;
  const [bal] = await db
    .select()
    .from(balances)
    .where(and(eq(balances.tenantId, tenant.id), eq(balances.userId, user.id)))
    .limit(1);
  const myListings = await db
    .select()
    .from(listings)
    .where(and(eq(listings.tenantId, tenant.id), eq(listings.userId, user.id)))
    .orderBy(desc(listings.createdAt));
  const imageMap = await getTenantListingImagesMetaMap(tenant.id, true);
  const ledger = await db
    .select()
    .from(balanceLedger)
    .where(and(eq(balanceLedger.tenantId, tenant.id), eq(balanceLedger.userId, user.id)))
    .orderBy(desc(balanceLedger.createdAt))
    .limit(30);
  const orders = await db
    .select()
    .from(paymentOrders)
    .where(and(eq(paymentOrders.tenantId, tenant.id), eq(paymentOrders.userId, user.id)))
    .orderBy(desc(paymentOrders.createdAt))
    .limit(30);

  res.json({
    authenticated: true,
    isTelegramVerified: true,
    sessionId,
    user: {
      id: user.id,
      telegramId: user.telegramId,
      firstName: user.firstName,
      lastName: user.lastName,
      username: user.username,
      languageCode: user.languageCode,
    },
    balanceUzs: bal?.amountUzs ?? 0,
    listings: myListings.map((l) => {
      const imageItems = imageMap.get(l.id) || [];
      return {
        ...l,
        images: imageItems.map((im) => im.url),
        imageItems,
      };
    }),
    ledger,
    orders,
  });
});

// In-memory sliding-window rate limiter for WebApp media uploads (max 20 req / 60s per tenant+user)
const MEDIA_UPLOAD_WINDOW_MS = 60_000;
const MEDIA_UPLOAD_MAX_PER_WINDOW = 20;
const mediaUploadRateBuckets = new Map<string, number[]>();

function checkMediaUploadRateLimit(key: string): boolean {
  const now = Date.now();
  const cutoff = now - MEDIA_UPLOAD_WINDOW_MS;
  const prev = mediaUploadRateBuckets.get(key) || [];
  const fresh = prev.filter((ts) => ts > cutoff);
  if (fresh.length >= MEDIA_UPLOAD_MAX_PER_WINDOW) {
    mediaUploadRateBuckets.set(key, fresh);
    return false;
  }
  fresh.push(now);
  mediaUploadRateBuckets.set(key, fresh);
  if (mediaUploadRateBuckets.size > 5000) {
    for (const [k, list] of mediaUploadRateBuckets.entries()) {
      const alive = list.filter((ts) => ts > cutoff);
      if (alive.length === 0) mediaUploadRateBuckets.delete(k);
      else mediaUploadRateBuckets.set(k, alive);
    }
  }
  return true;
}

// Universal WebApp Media Upload (Private Channel Bridge -> Telegram file_id -> PostgreSQL media_assets BYTEA)
router.post('/webapp/:slug/media/upload', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({
      error: 'Telegram autentifikatsiyasi yaroqsiz yoki eskirgan. WebApp ni Telegram ichidan qayta oching.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }

  if (!checkMediaUploadRateLimit(`${tenant.id}:${ctx.user.id}`)) {
    res.status(429).json({
      error: 'Juda ko‘p fayl yuklanmoqda. Bir daqiqadan so‘ng qayta urinib ko‘ring.',
      code: 'RATE_LIMITED',
    });
    return;
  }

  // Decrypt tenant bot token softly: centralized platform.media_storage_bot_token takes priority inside MediaService.
  let botToken = '';
  if (bot?.encryptedToken) {
    try {
      const candidate = decryptSecret(bot.encryptedToken).trim();
      if (isValidBotTokenFormat(candidate)) {
        botToken = candidate;
      }
    } catch {
      botToken = '';
    }
  }

  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (!ct.includes('multipart/form-data')) {
    res.status(400).json({
      error: 'Faylni multipart/form-data formatida yuklang.',
      code: 'INVALID_CONTENT_TYPE',
    });
    return;
  }

  let parsedForm: Awaited<ReturnType<typeof readMultipartRequest>>;
  try {
    parsedForm = await readMultipartRequest(req, {
      maxFiles: 1,
      maxFileBytes: MAX_LISTING_IMAGE_BYTES,
      maxTotalBytes: MAX_LISTING_IMAGE_BYTES + 1024 * 1024,
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : 'MULTIPART_PARSE_ERROR';
    if (code === 'TOO_MANY_FILES') {
      res.status(400).json({
        error: 'Har bir so‘rovda faqat 1 ta media fayl yuklash mumkin.',
        code,
      });
      return;
    }
    if (code === 'FILE_TOO_LARGE' || code === 'PAYLOAD_TOO_LARGE') {
      const mb = Math.round(MAX_LISTING_IMAGE_BYTES / (1024 * 1024));
      res.status(413).json({
        error: `Rasm hajmi maksimal ${mb} MB bo‘lishi mumkin.`,
        code,
      });
      return;
    }
    res.status(400).json({
      error: 'Yuborilgan fayl ma’lumotlarini o‘qib bo‘lmadi.',
      code: 'MULTIPART_PARSE_ERROR',
    });
    return;
  }

  const file = parsedForm.files[0];
  if (!file) {
    res.status(400).json({
      error: 'Kamida 1 ta rasm yoki GIF faylini tanlang.',
      code: 'EMPTY_FILE',
    });
    return;
  }

  try {
    const stored = await MediaService.uploadViaPrivateChannelBridge({
      tenantId: tenant.id,
      botId: bot?.id ?? null,
      botToken,
      uploaderUserId: ctx.user.id,
      buffer: file.buffer,
      declaredMime: file.mimeType,
      fileName: file.fileName,
    });

    res.status(201).json({
      id: stored.id,
      url: stored.url,
      telegramFileId: stored.telegramFileId,
      mimeType: stored.mimeType,
    });
  } catch (err) {
    if (err instanceof MediaServiceError) {
      console.error('[WebApp MediaUpload] failed', {
        tenantId: tenant.id,
        userId: ctx.user.id,
        code: err.code,
        reason: scrubBotToken(err.internalReason, botToken),
      });
      res.status(err.statusCode).json({
        error: err.userMessage,
        code: err.code,
      });
      return;
    }
    console.error('[WebApp MediaUpload] unexpected error', {
      tenantId: tenant.id,
      userId: ctx.user.id,
      error: err instanceof Error ? scrubBotToken(err.message, botToken) : 'unknown',
    });
    res.status(500).json({
      error: 'Media faylni saqlashda kutilmagan xatolik yuz berdi.',
      code: 'MEDIA_UPLOAD_FAILED',
    });
  }
});

// Submit listing from WebApp (supports pre-uploaded mediaIds JSON OR multipart/form-data fallback)
router.post('/webapp/:slug/listings', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({
      error: 'Telegram autentifikatsiyasi yaroqsiz yoki eskirgan. WebApp ni Telegram ichidan qayta oching.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }
  const user = ctx.user;

  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  const isMultipart = contentType.includes('multipart/form-data');

  let rawPayload: Record<string, unknown> = {};
  const validatedImages: Array<{
    buffer: Buffer;
    mimeType: AllowedImageMime;
    fileName: string;
    fileSize: number;
  }> = [];

  if (isMultipart) {
    let parsedForm: Awaited<ReturnType<typeof readMultipartRequest>>;
    try {
      parsedForm = await readMultipartRequest(req, {
        maxFiles: MAX_LISTING_IMAGES,
        maxFileBytes: MAX_LISTING_IMAGE_BYTES,
        maxTotalBytes: MAX_LISTING_IMAGES * MAX_LISTING_IMAGE_BYTES + 2 * 1024 * 1024,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MULTIPART_PARSE_ERROR';
      if (msg === 'TOO_MANY_FILES') {
        res.status(400).json({ error: `Maksimal ${MAX_LISTING_IMAGES} ta rasm yuklash mumkin.` });
        return;
      }
      if (msg === 'FILE_TOO_LARGE' || msg === 'PAYLOAD_TOO_LARGE') {
        const mb = Math.round(MAX_LISTING_IMAGE_BYTES / (1024 * 1024));
        res.status(413).json({ error: `Har bir rasm hajmi maksimal ${mb} MB bo‘lishi mumkin.` });
        return;
      }
      res.status(400).json({ error: 'Yuborilgan fayl ma’lumotlari noto‘g‘ri.' });
      return;
    }

    const rawType = (parsedForm.fields['type'] || 'SELL').trim().toUpperCase();
    const isBuyMultipart = rawType === 'BUY';

    const rawMediaIdsField = parsedForm.fields['mediaIds']?.trim();
    let parsedMediaIds: string[] | undefined;
    if (rawMediaIdsField) {
      try {
        const arr = JSON.parse(rawMediaIdsField);
        if (Array.isArray(arr)) parsedMediaIds = arr.map((v) => String(v).trim()).filter(Boolean);
      } catch {
        parsedMediaIds = rawMediaIdsField.split(',').map((v) => v.trim()).filter(Boolean);
      }
    }

    if (!isBuyMultipart && parsedForm.files.length === 0 && (!parsedMediaIds || parsedMediaIds.length === 0)) {
      res.status(400).json({ error: 'Kamida 1 ta haqiqiy rasm yuklash shart (maksimal 8 ta).' });
      return;
    }

    if (!isBuyMultipart) {
      for (const file of parsedForm.files) {
        const check = validateImageBuffer(file.buffer, file.mimeType, file.fileName);
        if (!check.ok) {
          res.status(400).json({ error: check.error });
          return;
        }
        validatedImages.push({
          buffer: file.buffer,
          mimeType: check.mimeType,
          fileName: check.fileName,
          fileSize: check.fileSize,
        });
      }
    }

    const rawStrength = parsedForm.fields['teamStrength']?.trim();
    const parsedExchangeAllowed = parseBooleanField(parsedForm.fields['exchangeAllowed']);
    const parsedExchangeOnly = parseBooleanField(parsedForm.fields['exchangeOnly']);
    rawPayload = {
      type: isBuyMultipart ? 'BUY' : 'SELL',
      title: parsedForm.fields['title'] || '',
      price: parsedForm.fields['price'] || '0',
      exchangeAllowed: parsedExchangeAllowed ?? false,
      exchangeOnly: isBuyMultipart ? false : (parsedExchangeOnly ?? false),
      googleLinked: parseBooleanField(parsedForm.fields['googleLinked']) ?? false,
      gameCenterLinked: parseBooleanField(parsedForm.fields['gameCenterLinked']) ?? false,
      teamStrength: rawStrength ? Number(rawStrength) : undefined,
      description: parsedForm.fields['description'] || '',
      mediaIds: parsedMediaIds,
      paymentMethod: parsedForm.fields['paymentMethod'] || 'BALANCE',
    };
  } else {
    rawPayload = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  }

  const schema = z.object({
    type: z.enum(['SELL', 'BUY']),
    title: z.string().trim().max(120).default(''),
    price: z.union([z.string(), z.number()]),
    exchangeAllowed: z.boolean().default(false),
    exchangeOnly: z.boolean().default(false),
    googleLinked: z.boolean().default(false),
    gameCenterLinked: z.boolean().default(false),
    teamStrength: z.number().int().min(1000).max(4000).optional(),
    description: z.string().trim().max(1500).default(''),
    imageUrl: z.string().trim().max(400).optional(),
    mediaIds: z.array(z.string().trim()).max(MAX_LISTING_IMAGES).optional(),
    paymentMethod: z.enum(['BALANCE', 'HAMYON']),
  });

  const parsed = schema.safeParse(rawPayload);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'E’lon ma’lumotlari noto‘g‘ri.' });
    return;
  }

  const d = parsed.data;
  const isBuy = d.type === 'BUY';
  const exchangeCheck = validateExchangeInput(
    { exchangeAllowed: d.exchangeAllowed, exchangeOnly: d.exchangeOnly },
    d.type,
  );
  if (!exchangeCheck.ok) {
    res.status(400).json({ error: exchangeCheck.error });
    return;
  }
  d.exchangeAllowed = exchangeCheck.value.exchangeAllowed;
  d.exchangeOnly = exchangeCheck.value.exchangeOnly;

  if (isBuy) {
    const descCheck = validateListingTitle(d.description, {
      required: true,
      minLength: 4,
      maxLength: 1500,
      fieldLabel: 'Qidirilayotgan akkaunt tavsifi',
      allowNewlines: true,
    });
    if (!descCheck.ok) {
      res.status(400).json({ error: descCheck.error });
      return;
    }
    d.description = descCheck.value;
    if (d.title.trim().length > 0) {
      const titleCheck = validateListingTitle(d.title, {
        required: false,
        minLength: 4,
        maxLength: 120,
      });
      if (!titleCheck.ok) {
        res.status(400).json({ error: titleCheck.error });
        return;
      }
      d.title = titleCheck.value;
    } else {
      const firstLine = d.description.split('\n')[0]?.trim() || '';
      d.title = firstLine.length >= 4 ? `Akkaunt sotib olish — ${firstLine.slice(0, 60)}` : 'Akkaunt sotib olish';
    }
  } else {
    const titleCheck = validateListingTitle(d.title, {
      required: true,
      minLength: 4,
      maxLength: 120,
    });
    if (!titleCheck.ok) {
      res.status(400).json({ error: titleCheck.error });
      return;
    }
    d.title = titleCheck.value;
  }

  const priceUzs = !isBuy && d.exchangeOnly ? 0 : normalizeUzsPrice(d.price);
  if ((isBuy || !d.exchangeOnly) && priceUzs <= 0) {
    res.status(400).json({
      error: isBuy ? 'Budjetni to‘g‘ri kiriting (faqat musbat son).' : 'Akkaunt narxini to‘g‘ri kiriting.',
    });
    return;
  }
  if (!isBuy && !isMultipart && d.imageUrl && !isSafeUrl(d.imageUrl)) {
    res.status(400).json({ error: 'Rasm havolasi noto‘g‘ri.' });
    return;
  }

  try {
    // Duplicate submission protection within 20 seconds (same user + title + price + type)
    const twentySecAgo = new Date(Date.now() - 20_000);
    const [recentDup] = await db
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.tenantId, tenant.id),
          eq(listings.userId, user.id),
          eq(listings.title, d.title),
          eq(listings.priceUzs, priceUzs),
          eq(listings.type, d.type),
          gte(listings.createdAt, twentySecAgo),
        ),
      )
      .limit(1);
    if (recentDup) {
      const [existingOrder] = await db
        .select()
        .from(paymentOrders)
        .where(and(eq(paymentOrders.tenantId, tenant.id), eq(paymentOrders.listingId, recentDup.id)))
        .orderBy(desc(paymentOrders.createdAt))
        .limit(1);
      const dupImages = await getListingImagesMeta(tenant.id, recentDup.id, true);
      res.status(200).json({
        listing: {
          ...recentDup,
          images: dupImages.map((im) => im.url),
          imageItems: dupImages,
        },
        paymentOrder: existingOrder || null,
        duplicate: true,
        newBalanceUzs: null,
      });
      return;
    }

    const serverFeeUzs = await calculateTenantListingFee(tenant.id, priceUzs);
    const [settings] = await db
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenant.id))
      .limit(1);

    // Validate pre-uploaded mediaIds BEFORE charging balance or creating listing (strict tenant + uploader check)
    const uniqueMediaIds = !isBuy && d.mediaIds?.length
      ? Array.from(new Set(d.mediaIds.map((id) => id.trim()).filter(Boolean)))
      : [];
    let resolvedMediaAssets: Array<typeof mediaAssets.$inferSelect> = [];
    if (uniqueMediaIds.length > 0) {
      if (uniqueMediaIds.some((id) => !isUuid(id))) {
        res.status(400).json({ error: 'Media ID formati noto‘g‘ri.' });
        return;
      }
      const ownedRows = await db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.tenantId, tenant.id),
            eq(mediaAssets.uploaderUserId, user.id),
            inArray(mediaAssets.id, uniqueMediaIds),
          ),
        );
      const ownedMap = new Map(ownedRows.map((row) => [row.id, row]));
      const missingId = uniqueMediaIds.find((id) => !ownedMap.has(id));
      if (missingId) {
        res.status(403).json({
          error: 'Yuklangan media fayllardan biri topilmadi yoki sizga tegishli emas.',
          code: 'MEDIA_OWNERSHIP_INVALID',
        });
        return;
      }
      resolvedMediaAssets = uniqueMediaIds.map((id) => ownedMap.get(id)!);
    }

    const out = await db.transaction(async (tx) => {
      const listingCode = generateCode('EF');

      const persistImagesForListing = async (listingId: number) => {
        if (isBuy) return;
        let sortCursor = 0;

        // 1. Pre-uploaded universal media_assets (canonical /api/v1/media/<uuid>)
        if (resolvedMediaAssets.length > 0) {
          for (const asset of resolvedMediaAssets) {
            await tx.insert(listingImages).values({
              tenantId: tenant.id,
              botId: bot?.id ?? asset.botId ?? null,
              listingId,
              mediaAssetId: asset.id,
              url: buildPublicMediaUrl(asset.id),
              telegramFileId: asset.telegramFileId,
              telegramFileUniqueId: asset.telegramFileUniqueId,
              mimeType: asset.mimeType,
              fileName: asset.fileName,
              fileSize: asset.fileSize,
              width: asset.width,
              height: asset.height,
              mediaType: asset.mediaType,
              imageData: asset.data,
              sortOrder: sortCursor++,
            });
          }
        }

        // 2. Direct multipart fallback -> save into media_assets + link to listing_images with UUID URL
        if (validatedImages.length > 0) {
          for (const img of validatedImages) {
            if (sortCursor >= MAX_LISTING_IMAGES) break;
            const sha = crypto.createHash('sha256').update(img.buffer).digest('hex');
            const [existingAsset] = await tx
              .select()
              .from(mediaAssets)
              .where(and(eq(mediaAssets.tenantId, tenant.id), eq(mediaAssets.sha256Hash, sha)))
              .limit(1);

            let assetId: string;
            let telegramFileId: string | null = null;
            let telegramFileUniqueId: string | null = null;
            if (existingAsset) {
              assetId = existingAsset.id;
              telegramFileId = existingAsset.telegramFileId;
              telegramFileUniqueId = existingAsset.telegramFileUniqueId;
              if (!existingAsset.data || existingAsset.data.length === 0) {
                await tx
                  .update(mediaAssets)
                  .set({ data: img.buffer, fileSize: img.fileSize, updatedAt: new Date() })
                  .where(eq(mediaAssets.id, existingAsset.id));
              }
            } else {
              const [createdAsset] = await tx
                .insert(mediaAssets)
                .values({
                  tenantId: tenant.id,
                  botId: bot?.id ?? null,
                  uploaderUserId: user.id,
                  mimeType: img.mimeType,
                  fileName: img.fileName,
                  fileSize: img.fileSize,
                  mediaType: img.mimeType === 'image/gif' ? 'animation' : 'photo',
                  sha256Hash: sha,
                  data: img.buffer,
                  source: 'webapp',
                })
                .returning({ id: mediaAssets.id });
              assetId = createdAsset!.id;
            }

            await tx.insert(listingImages).values({
              tenantId: tenant.id,
              botId: bot?.id ?? null,
              listingId,
              mediaAssetId: assetId,
              url: buildPublicMediaUrl(assetId),
              telegramFileId,
              telegramFileUniqueId,
              mimeType: img.mimeType,
              fileName: img.fileName,
              fileSize: img.fileSize,
              mediaType: img.mimeType === 'image/gif' ? 'animation' : 'photo',
              imageData: img.buffer,
              sortOrder: sortCursor++,
            });
          }
        } else if (resolvedMediaAssets.length === 0 && d.imageUrl) {
          await tx.insert(listingImages).values({
            tenantId: tenant.id,
            botId: bot?.id ?? null,
            listingId,
            url: d.imageUrl,
            sortOrder: 0,
          });
        }
      };

      // FREE TIER (0 so‘m): never create a payment order, touch balance, or log a ledger entry
      if (serverFeeUzs <= 0) {
        const now = new Date();
        const [listing] = await tx
          .insert(listings)
          .values({
            tenantId: tenant.id,
            userId: user.id,
            listingCode,
            type: d.type,
            title: d.title,
            priceUzs,
            exchangeAllowed: d.exchangeAllowed,
            exchangeOnly: d.exchangeOnly,
            googleLinked: d.googleLinked,
            gameCenterLinked: d.gameCenterLinked,
            teamStrength: d.teamStrength ?? null,
            description: d.description,
            feeUzs: 0,
            status: 'READY_TO_SUBMIT',
          })
          .returning();

        await persistImagesForListing(listing!.id);

        await tx.insert(listingStatusHistory).values({
          tenantId: tenant.id,
          listingId: listing!.id,
          fromStatus: 'DRAFT',
          toStatus: 'READY_TO_SUBMIT',
          note: `Bepul tarif (0 so‘m) — to‘lov talab qilinmadi (${now.toISOString()}). Foydalanuvchi tasdig‘i kutilmoqda.`,
        });

        return {
          listing,
          paymentOrder: null,
          newBalanceUzs: null,
          readyToSubmit: true,
          isFree: true,
        };
      }

      if (d.paymentMethod === 'BALANCE') {
        await tx
          .insert(balances)
          .values({ tenantId: tenant.id, userId: user.id, amountUzs: 0 })
          .onConflictDoNothing();
        await tx.execute(
          sql`SELECT id FROM balances WHERE tenant_id = ${tenant.id} AND user_id = ${user.id} FOR UPDATE`,
        );
        const [bal] = await tx
          .select()
          .from(balances)
          .where(and(eq(balances.tenantId, tenant.id), eq(balances.userId, user.id)))
          .limit(1);
        const current = bal?.amountUzs ?? 0;
        if (current < serverFeeUzs) throw new Error('INSUFFICIENT_BALANCE');

        const now = new Date();
        const nextBal = current - serverFeeUzs;
        await tx
          .update(balances)
          .set({ amountUzs: nextBal, updatedAt: now })
          .where(eq(balances.id, bal!.id));

        const [listing] = await tx
          .insert(listings)
          .values({
            tenantId: tenant.id,
            userId: user.id,
            listingCode,
            type: d.type,
            title: d.title,
            priceUzs,
            exchangeAllowed: d.exchangeAllowed,
            exchangeOnly: d.exchangeOnly,
            googleLinked: d.googleLinked,
            gameCenterLinked: d.gameCenterLinked,
            teamStrength: d.teamStrength ?? null,
            description: d.description,
            feeUzs: serverFeeUzs,
            status: 'READY_TO_SUBMIT',
          })
          .returning();

        await persistImagesForListing(listing!.id);

        const orderCode = generateCode('BAL');
        const [paidOrder] = await tx
          .insert(paymentOrders)
          .values({
            tenantId: tenant.id,
            botId: bot?.id ?? null,
            userId: user.id,
            listingId: listing!.id,
            orderCode,
            paymentType: 'LISTING_PAYMENT',
            baseAmountUzs: serverFeeUzs,
            paymentAdjustmentUzs: 0,
            uniqueAmountUzs: serverFeeUzs,
            currency: 'UZS',
            uniqueReference: `BAL-${orderCode}-${listing!.id}`,
            status: 'PAID',
            providerName: 'BALANCE',
            providerStatus: 'paid',
            expiresAt: now,
            paidAt: now,
            updatedAt: now,
          })
          .returning();

        await tx.insert(balanceLedger).values({
          tenantId: tenant.id,
          userId: user.id,
          entryType: 'LISTING_FEE',
          amountUzs: -serverFeeUzs,
          balanceAfterUzs: nextBal,
          referenceId: listingCode,
          reason: `E’lon joylash to‘lovi (${listingCode} · ${orderCode})`,
        });

        await tx.insert(listingStatusHistory).values({
          tenantId: tenant.id,
          listingId: listing!.id,
          fromStatus: 'DRAFT',
          toStatus: 'READY_TO_SUBMIT',
          note: `WebApp orqali balansdan to‘landi (${orderCode}). Foydalanuvchi tasdig‘i kutilmoqda.`,
        });

        return { listing, paymentOrder: paidOrder ?? null, newBalanceUzs: nextBal, readyToSubmit: true };
      }

      const [listing] = await tx
        .insert(listings)
        .values({
          tenantId: tenant.id,
          userId: user.id,
          listingCode,
          type: d.type,
          title: d.title,
          priceUzs,
          exchangeAllowed: d.exchangeAllowed,
          exchangeOnly: d.exchangeOnly,
          googleLinked: d.googleLinked,
          gameCenterLinked: d.gameCenterLinked,
          teamStrength: d.teamStrength ?? null,
          description: d.description,
          feeUzs: serverFeeUzs,
          status: 'PENDING_PAYMENT',
        })
        .returning();

      await persistImagesForListing(listing!.id);

      return { listing, paymentOrder: null, newBalanceUzs: null };
    });

    const hydratedImages = out.listing
      ? await getListingImagesMeta(tenant.id, out.listing.id, true)
      : [];
    const hydratedListing = out.listing
      ? {
          ...out.listing,
          images: hydratedImages.map((im) => im.url),
          imageItems: hydratedImages,
        }
      : null;

    if (serverFeeUzs > 0 && d.paymentMethod === 'HAMYON' && hydratedListing) {
      const hamyonOut = await PaymentOrchestrator.createOrder({
        tenantId: tenant.id,
        userId: user.id,
        paymentType: 'LISTING_PAYMENT',
        baseAmountUzs: serverFeeUzs,
        listingId: hydratedListing.id,
        orderPrefix: 'ORD',
      });
      broadcastToTenant(tenant.id, 'listing:created', {
        listingId: hydratedListing.id,
        status: hydratedListing.status,
      });
      res.status(201).json({
        listing: hydratedListing,
        paymentOrder: hamyonOut.order,
        newBalanceUzs: null,
        paymentMessage: hamyonOut.message,
        providerMode: hamyonOut.providerMode,
      });
      return;
    }

    broadcastToTenant(tenant.id, 'listing:created', {
      listingId: hydratedListing?.id,
      status: hydratedListing?.status,
    });
    res.status(201).json({
      ...out,
      listing: hydratedListing,
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'INSUFFICIENT_BALANCE') {
      res.status(400).json({ error: 'Balansingizda yetarli mablag‘ yo‘q.' });
      return;
    }
    console.error('Create WebApp listing error:', error);
    res.status(500).json({ error: 'E’lon yaratishda xatolik yuz berdi.' });
  }
});

// Edit owner listing (allowed only before publication / after rejection)
router.put('/webapp/:slug/listings/:listingId', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({ error: 'Telegram autentifikatsiyasi talab qilinadi.' });
    return;
  }
  const listingId = Number(req.params['listingId']);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    res.status(400).json({ error: 'E’lon ID noto‘g‘ri.' });
    return;
  }
  const schema = z.object({
    title: z.string().trim().max(120).optional(),
    price: z.union([z.string(), z.number()]).optional(),
    description: z.string().trim().max(1500).optional(),
    exchangeAllowed: z.boolean().optional(),
    exchangeOnly: z.boolean().optional(),
    googleLinked: z.boolean().optional(),
    gameCenterLinked: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Tahrirlash ma’lumotlari noto‘g‘ri.' });
    return;
  }
  const [existing] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenant.id), eq(listings.userId, ctx.user.id)))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: 'E’lon topilmadi.' });
    return;
  }
  if (!['DRAFT', 'PENDING_PAYMENT', 'READY_TO_SUBMIT', 'PENDING_MODERATION', 'REJECTED'].includes(existing.status)) {
    res.status(400).json({ error: 'Bu holatdagi e’lonni tahrirlab bo‘lmaydi.' });
    return;
  }
  const d = parsed.data;
  const isBuy = existing.type === 'BUY';
  if (d.title !== undefined) {
    const titleCheck = validateListingTitle(d.title, {
      required: !isBuy,
      minLength: 4,
      maxLength: 120,
    });
    if (!titleCheck.ok) {
      res.status(400).json({ error: titleCheck.error });
      return;
    }
    d.title = titleCheck.value;
  }
  if (isBuy && d.description !== undefined) {
    const descCheck = validateListingTitle(d.description, {
      required: true,
      minLength: 4,
      maxLength: 1500,
      fieldLabel: 'Qidirilayotgan akkaunt tavsifi',
      allowNewlines: true,
    });
    if (!descCheck.ok) {
      res.status(400).json({ error: descCheck.error });
      return;
    }
    d.description = descCheck.value;
  }

  const candidateExchangeAllowed = d.exchangeAllowed ?? existing.exchangeAllowed;
  const candidateExchangeOnly =
    d.exchangeOnly !== undefined
      ? d.exchangeOnly
      : d.exchangeAllowed === false
        ? false
        : existing.exchangeOnly;
  const exchangeCheck = validateExchangeInput(
    {
      exchangeAllowed: candidateExchangeAllowed,
      exchangeOnly: candidateExchangeOnly,
    },
    existing.type,
  );
  if (!exchangeCheck.ok) {
    res.status(400).json({ error: exchangeCheck.error });
    return;
  }

  const nextExchange = exchangeCheck.value;
  const nextPrice =
    !isBuy && nextExchange.exchangeOnly
      ? 0
      : d.price !== undefined
        ? normalizeUzsPrice(d.price)
        : existing.priceUzs;
  if ((isBuy || !nextExchange.exchangeOnly) && nextPrice <= 0) {
    res.status(400).json({
      error: isBuy ? 'Budjet musbat son bo‘lishi kerak.' : 'Akkaunt narxi musbat son bo‘lishi kerak.',
    });
    return;
  }
  const [updated] = await db
    .update(listings)
    .set({
      title: d.title ?? existing.title,
      priceUzs: nextPrice,
      description: d.description ?? existing.description,
      exchangeOnly: nextExchange.exchangeOnly,
      exchangeAllowed: nextExchange.exchangeAllowed,
      googleLinked: d.googleLinked ?? existing.googleLinked,
      gameCenterLinked: d.gameCenterLinked ?? existing.gameCenterLinked,
      updatedAt: new Date(),
    })
    .where(and(eq(listings.id, existing.id), eq(listings.tenantId, tenant.id), eq(listings.userId, ctx.user.id)))
    .returning();
  const updatedImages = updated ? await getListingImagesMeta(tenant.id, updated.id, true) : [];
  res.json({
    listing: updated
      ? {
          ...updated,
          images: updatedImages.map((im) => im.url),
          imageItems: updatedImages,
        }
      : null,
  });
});

// Cancel owner listing (soft delete)
router.post('/webapp/:slug/listings/:listingId/cancel', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({ error: 'Telegram autentifikatsiyasi talab qilinadi.' });
    return;
  }
  const listingId = Number(req.params['listingId']);
  const [existing] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenant.id), eq(listings.userId, ctx.user.id)))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: 'E’lon topilmadi.' });
    return;
  }
  if (['SOLD', 'EXCHANGED', 'DELETED'].includes(existing.status)) {
    res.status(400).json({ error: 'Bu e’lon allaqachon yakunlangan.' });
    return;
  }
  const [updated] = await db
    .update(listings)
    .set({ status: 'DELETED', updatedAt: new Date() })
    .where(eq(listings.id, existing.id))
    .returning();
  await db.insert(listingStatusHistory).values({
    tenantId: tenant.id,
    listingId: existing.id,
    fromStatus: existing.status,
    toStatus: 'DELETED',
    note: 'Foydalanuvchi WebApp orqali bekor qildi.',
  });
  res.json({ ok: true, listing: updated });
});

// Pay listing placement fee from user balance (atomic SELECT ... FOR UPDATE -> READY_TO_SUBMIT)
router.post('/webapp/:slug/listings/:listingId/pay-balance', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({ error: 'Telegram autentifikatsiyasi talab qilinadi.' });
    return;
  }
  const listingId = Number(req.params['listingId']);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    res.status(400).json({ error: 'E’lon ID noto‘g‘ri.' });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM listings WHERE id = ${listingId} AND tenant_id = ${tenant.id} AND user_id = ${ctx.user.id} FOR UPDATE`,
      );
      const [listing] = await tx
        .select()
        .from(listings)
        .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenant.id), eq(listings.userId, ctx.user.id)))
        .limit(1);
      if (!listing) return { ok: false as const, status: 404, error: 'E’lon topilmadi.' };
      if (listing.status === 'READY_TO_SUBMIT') {
        return {
          ok: false as const,
          status: 409,
          error: 'Ushbu e’lon to‘lovi allaqachon tasdiqlangan. «Tasdiqlash» tugmasini bosing.',
          listing,
        };
      }
      if (listing.status !== 'DRAFT' && listing.status !== 'PENDING_PAYMENT') {
        return { ok: false as const, status: 409, error: 'Bu holatdagi e’lon uchun to‘lov qilib bo‘lmaydi.' };
      }

      const [existingPaidOrder] = await tx
        .select({ id: paymentOrders.id })
        .from(paymentOrders)
        .where(
          and(
            eq(paymentOrders.tenantId, tenant.id),
            eq(paymentOrders.listingId, listing.id),
            eq(paymentOrders.paymentType, 'LISTING_PAYMENT'),
            eq(paymentOrders.status, 'PAID'),
          ),
        )
        .limit(1);
      if (existingPaidOrder) {
        const [readyListing] = await tx
          .update(listings)
          .set({ status: 'READY_TO_SUBMIT', updatedAt: new Date() })
          .where(eq(listings.id, listing.id))
          .returning();
        return {
          ok: false as const,
          status: 409,
          error: 'Ushbu e’lon to‘lovi allaqachon tasdiqlangan. «Tasdiqlash» tugmasini bosing.',
          listing: readyListing ?? listing,
        };
      }

      const feeUzs = await calculateTenantListingFee(tenant.id, listing.exchangeOnly ? 0 : listing.priceUzs);
      // FREE TIER (0 so‘m): never deduct balance, write ledger, or create payment order
      if (feeUzs <= 0) {
        const now = new Date();
        const [updatedFree] = await tx
          .update(listings)
          .set({ feeUzs: 0, status: 'READY_TO_SUBMIT', updatedAt: now })
          .where(eq(listings.id, listing.id))
          .returning();

        await tx.insert(listingStatusHistory).values({
          tenantId: tenant.id,
          listingId: listing.id,
          fromStatus: listing.status,
          toStatus: 'READY_TO_SUBMIT',
          note: 'Bepul tarif (0 so‘m) — to‘lov talab qilinmadi. Foydalanuvchi tasdig‘i kutilmoqda.',
        });

        return {
          ok: true as const,
          isFree: true,
          listing: updatedFree!,
          order: null,
          feeUzs: 0,
          newBalanceUzs: null,
        };
      }

      await tx
        .insert(balances)
        .values({ tenantId: tenant.id, userId: ctx.user.id, amountUzs: 0 })
        .onConflictDoNothing();
      await tx.execute(
        sql`SELECT id FROM balances WHERE tenant_id = ${tenant.id} AND user_id = ${ctx.user.id} FOR UPDATE`,
      );
      const [bal] = await tx
        .select()
        .from(balances)
        .where(and(eq(balances.tenantId, tenant.id), eq(balances.userId, ctx.user.id)))
        .limit(1);
      const currentBal = bal?.amountUzs ?? 0;
      if (currentBal < feeUzs) {
        return {
          ok: false as const,
          status: 400,
          error: 'Balansingizda yetarli mablag‘ yo‘q.',
          feeUzs,
          balanceUzs: currentBal,
          missingUzs: feeUzs - currentBal,
        };
      }

      const now = new Date();
      const nextBal = currentBal - feeUzs;
      await tx
        .update(balances)
        .set({ amountUzs: nextBal, updatedAt: now })
        .where(eq(balances.id, bal!.id));

      const orderCode = generateCode('BAL');
      const [paidOrder] = await tx
        .insert(paymentOrders)
        .values({
          tenantId: tenant.id,
          botId: bot?.id ?? null,
          userId: ctx.user.id,
          listingId: listing.id,
          orderCode,
          paymentType: 'LISTING_PAYMENT',
          baseAmountUzs: feeUzs,
          paymentAdjustmentUzs: 0,
          uniqueAmountUzs: feeUzs,
          currency: 'UZS',
          uniqueReference: `BAL-${orderCode}-${listing.id}`,
          status: 'PAID',
          providerName: 'BALANCE',
          providerStatus: 'paid',
          expiresAt: now,
          paidAt: now,
          updatedAt: now,
        })
        .returning();

      const [updated] = await tx
        .update(listings)
        .set({ feeUzs, status: 'READY_TO_SUBMIT', updatedAt: now })
        .where(eq(listings.id, listing.id))
        .returning();

      await tx.insert(balanceLedger).values({
        tenantId: tenant.id,
        userId: ctx.user.id,
        entryType: 'LISTING_FEE',
        amountUzs: -feeUzs,
        balanceAfterUzs: nextBal,
        referenceId: listing.listingCode,
        reason: `WebApp balansidan e’lon to‘lovi (${listing.listingCode} · ${orderCode})`,
      });

      await tx.insert(listingStatusHistory).values({
        tenantId: tenant.id,
        listingId: listing.id,
        fromStatus: listing.status,
        toStatus: 'READY_TO_SUBMIT',
        note: `WebApp orqali balansdan to‘landi (${orderCode}). Foydalanuvchi tasdig‘i kutilmoqda.`,
      });

      return { ok: true as const, listing: updated!, order: paidOrder!, feeUzs, newBalanceUzs: nextBal };
    });

    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }

    broadcastToTenant(tenant.id, 'listing:updated', {
      listingId: result.listing.id,
      status: 'READY_TO_SUBMIT',
    });

    const paidImages = await getListingImagesMeta(tenant.id, result.listing.id, true);
    res.json({
      ok: true,
      isFree: 'isFree' in result && Boolean(result.isFree),
      listing: {
        ...result.listing,
        images: paidImages.map((im) => im.url),
        imageItems: paidImages,
      },
      paymentOrder: result.order,
      feeUzs: result.feeUzs,
      newBalanceUzs: result.newBalanceUzs,
      readyToSubmit: true,
      serverNow: new Date().toISOString(),
    });
  } catch (error) {
    console.error('WebApp pay-balance error:', error);
    res.status(500).json({ error: 'Balansdan to‘lashda xatolik yuz berdi.' });
  }
});

// Submit a paid READY_TO_SUBMIT listing to moderation (requires explicit user confirmation)
router.post('/webapp/:slug/listings/:listingId/submit', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({ error: 'Telegram autentifikatsiyasi talab qilinadi.' });
    return;
  }
  const listingId = Number(req.params['listingId']);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    res.status(400).json({ error: 'E’lon ID noto‘g‘ri.' });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM listings WHERE id = ${listingId} AND tenant_id = ${tenant.id} AND user_id = ${ctx.user.id} FOR UPDATE`,
      );
      const [listing] = await tx
        .select()
        .from(listings)
        .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenant.id), eq(listings.userId, ctx.user.id)))
        .limit(1);
      if (!listing) return { ok: false as const, status: 404, error: 'E’lon topilmadi.' };
      if (listing.status === 'PENDING_MODERATION' || listing.status === 'ACTIVE') {
        return {
          ok: false as const,
          status: 409,
          error: 'Bu e’lon allaqachon moderatsiyaga yuborilgan yoki faol.',
          listing,
        };
      }
      if (listing.status !== 'READY_TO_SUBMIT') {
        return {
          ok: false as const,
          status: 400,
          error: 'Moderatsiyaga yuborishdan oldin e’lon to‘lovi tasdiqlangan bo‘lishi kerak.',
          listing,
        };
      }

      let isPaid = listing.feeUzs <= 0;
      if (!isPaid) {
        const [paidOrder] = await tx
          .select({ id: paymentOrders.id })
          .from(paymentOrders)
          .where(
            and(
              eq(paymentOrders.tenantId, tenant.id),
              eq(paymentOrders.listingId, listing.id),
              eq(paymentOrders.paymentType, 'LISTING_PAYMENT'),
              eq(paymentOrders.status, 'PAID'),
            ),
          )
          .limit(1);
        if (paidOrder) isPaid = true;
      }
      if (!isPaid) {
        const [feeLedger] = await tx
          .select({ id: balanceLedger.id })
          .from(balanceLedger)
          .where(
            and(
              eq(balanceLedger.tenantId, tenant.id),
              eq(balanceLedger.userId, ctx.user.id),
              eq(balanceLedger.entryType, 'LISTING_FEE'),
              eq(balanceLedger.referenceId, listing.listingCode),
            ),
          )
          .limit(1);
        if (feeLedger) isPaid = true;
      }
      if (!isPaid) {
        return { ok: false as const, status: 400, error: 'Ushbu e’lon uchun to‘lov topilmadi.' };
      }

      const [updated] = await tx
        .update(listings)
        .set({ status: 'PENDING_MODERATION', updatedAt: new Date() })
        .where(eq(listings.id, listing.id))
        .returning();

      await tx.insert(listingStatusHistory).values({
        tenantId: tenant.id,
        listingId: listing.id,
        fromStatus: 'READY_TO_SUBMIT',
        toStatus: 'PENDING_MODERATION',
        note: 'Foydalanuvchi WebApp orqali tasdiqlab moderatsiyaga yubordi.',
      });

      return { ok: true as const, listing: updated! };
    });

    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }

    broadcastToTenant(tenant.id, 'listing:created', {
      listingId: result.listing.id,
      status: 'PENDING_MODERATION',
    });
    broadcastToTenant(tenant.id, 'listing:updated', {
      listingId: result.listing.id,
      status: 'PENDING_MODERATION',
    });
    void notifyTenantAdminPendingModeration({
      tenantId: tenant.id,
      listing: result.listing,
      user: ctx.user,
    });

    res.json({ ok: true, listing: result.listing });
  } catch (error) {
    console.error('WebApp submit listing error:', error);
    res.status(500).json({ error: 'E’lonni moderatsiyaga yuborishda xatolik yuz berdi.' });
  }
});

// Mark owner listing as SOLD / COMPLETED and sync Telegram channel post
router.post('/webapp/:slug/listings/:listingId/sold', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({ error: 'Telegram autentifikatsiyasi talab qilinadi.' });
    return;
  }
  const listingId = Number(req.params['listingId']);
  const [existing] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenant.id), eq(listings.userId, ctx.user.id)))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: 'E’lon topilmadi.' });
    return;
  }
  if (['SOLD', 'EXCHANGED', 'DELETED'].includes(existing.status)) {
    res.status(400).json({ error: 'Bu e’lon allaqachon yakunlangan.' });
    return;
  }
  const [updated] = await db
    .update(listings)
    .set({ status: 'SOLD', updatedAt: new Date() })
    .where(and(eq(listings.id, existing.id), eq(listings.tenantId, tenant.id)))
    .returning();
  await db.insert(listingStatusHistory).values({
    tenantId: tenant.id,
    listingId: existing.id,
    fromStatus: existing.status,
    toStatus: 'SOLD',
    note: 'Foydalanuvchi WebApp orqali sotilgan/yakunlangan deb belgiladi.',
  });
  const channelSync = updated ? await markChannelListingAsSold(updated, { id: tenant.id }) : undefined;
  broadcastToTenant(tenant.id, 'listing:updated', { listingId: existing.id, status: 'SOLD' }, true);
  res.json({ ok: true, listing: updated, channelSync });
});

// Create Balance Top-up order (authenticated + duplicate guard)
router.post('/webapp/:slug/topup', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({
      error: 'Telegram autentifikatsiyasi yaroqsiz yoki eskirgan. WebApp ni Telegram ichidan qayta oching.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }
  const user = ctx.user;

  const amount = normalizeUzsPrice((req.body as { amount?: string | number })?.amount ?? 0);
  if (amount < 3000 || amount > 50_000_000) {
    res.status(400).json({ error: 'Minimal to‘ldirish summasi 3 000 so‘m.' });
    return;
  }

  // Prevent duplicate top-up order spam within 15 seconds for identical base amount
  const fifteenSecAgo = new Date(Date.now() - 15_000);
  const [recentOrder] = await db
    .select()
    .from(paymentOrders)
    .where(
      and(
        eq(paymentOrders.tenantId, tenant.id),
        eq(paymentOrders.userId, user.id),
        eq(paymentOrders.paymentType, 'BALANCE_TOPUP'),
        eq(paymentOrders.baseAmountUzs, amount),
        gte(paymentOrders.createdAt, fifteenSecAgo),
      ),
    )
    .orderBy(desc(paymentOrders.createdAt))
    .limit(1);
  if (recentOrder && ['CREATED', 'PENDING', 'WAITING', 'PREPARE'].includes(recentOrder.status)) {
    res.json({
      order: recentOrder,
      duplicate: true,
      message: 'Oxirgi yaratilgan to‘lov buyurtmasi ochildi.',
    });
    return;
  }

  const [settings] = await db
    .select()
    .from(tenantSettings)
    .where(eq(tenantSettings.tenantId, tenant.id))
    .limit(1);

  try {
    const out = await PaymentOrchestrator.createOrder({
      tenantId: tenant.id,
      userId: user.id,
      paymentType: 'BALANCE_TOPUP',
      baseAmountUzs: amount,
      orderPrefix: 'TOP',
    });
    res.status(out.ok ? 201 : 502).json({
      order: out.order,
      providerMode: out.providerMode,
      message: out.message,
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'AMOUNT_COLLISION_EXHAUSTED') {
      res.status(409).json({
        error: 'Hozirda bir xil summadagi ochiq to‘lovlar juda ko‘p. Bir necha daqiqadan so‘ng qayta urining.',
      });
      return;
    }
    console.error('WebApp topup error:', error);
    res.status(500).json({ error: 'To‘lov yaratishda xatolik yuz berdi.' });
  }
});

function serializeWebAppOrder(
  order: typeof paymentOrders.$inferSelect,
  tenantCard?: { cardNumber: string; cardHolder: string } | null,
) {
  // Strictly scoped to this order's tenant — never exposes shopKey, IV, auth tag, or placeholder cards.
  const orderCardNumber = safeCardNumberOrEmpty(order.cardNumber);
  const orderCardHolder = safeCardHolderOrEmpty(order.cardHolder);
  const resolvedCardNumber = orderCardNumber || safeCardNumberOrEmpty(tenantCard?.cardNumber);
  const resolvedCardHolder = orderCardHolder || safeCardHolderOrEmpty(tenantCard?.cardHolder);
  return {
    id: order.id,
    listingId: order.listingId ?? null,
    orderCode: order.orderCode,
    paymentType: order.paymentType,
    paymentId: order.providerTxId || null,
    providerTxId: order.providerTxId || null,
    providerName: order.providerName || 'HAMYON',
    baseAmountUzs: order.baseAmountUzs,
    paymentAdjustmentUzs: order.paymentAdjustmentUzs || 0,
    uniqueAmountUzs: order.uniqueAmountUzs,
    currency: order.currency || 'UZS',
    cardNumber: resolvedCardNumber,
    cardHolder: resolvedCardHolder,
    status: order.status,
    providerStatus: order.providerStatus || null,
    cancelReason: order.cancelReason || null,
    lastError: order.lastError || null,
    expiresAt: order.expiresAt,
    paidAt: order.paidAt ?? null,
    cancelledAt: order.cancelledAt ?? null,
    createdAt: order.createdAt,
  };
}

async function loadListingSummaryForOrder(
  tenantId: number,
  userId: number,
  listingId: number | null | undefined,
) {
  if (!listingId || !Number.isInteger(listingId) || listingId <= 0) return null;
  const [row] = await db
    .select({
      id: listings.id,
      listingCode: listings.listingCode,
      title: listings.title,
      status: listings.status,
      priceUzs: listings.priceUzs,
      exchangeOnly: listings.exchangeOnly,
      feeUzs: listings.feeUzs,
    })
    .from(listings)
    .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId), eq(listings.userId, userId)))
    .limit(1);
  return row || null;
}

// Single-flight guard to prevent concurrent double-taps from issuing duplicate /payment/create calls
const inFlightListingOrders = new Map<string, Promise<{
  status: number;
  body: Record<string, unknown>;
}>>();

// Ensure (reuse active/blocking OR create new) listing payment order — strictly owner & tenant scoped
router.post('/webapp/:slug/payments/ensure-listing-order', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({
      error: 'Telegram autentifikatsiyasi talab qilinadi.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }

  const parsed = z
    .object({
      listingId: z.coerce.number().int().positive(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'E’lon identifikatori noto‘g‘ri.' });
    return;
  }

  const listingId = parsed.data.listingId;
  const flightKey = `${tenant.id}:${ctx.user.id}:${listingId}`;
  const existingFlight = inFlightListingOrders.get(flightKey);
  if (existingFlight) {
    const out = await existingFlight;
    res.status(out.status).json(out.body);
    return;
  }

  const work = (async (): Promise<{ status: number; body: Record<string, unknown> }> => {
    const [listing] = await db
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.id, listingId),
          eq(listings.tenantId, tenant.id),
          eq(listings.userId, ctx.user.id),
        ),
      )
      .limit(1);
    if (!listing) {
      return { status: 404, body: { error: 'E’lon topilmadi.' } };
    }

    const listingSummary = {
      id: listing.id,
      listingCode: listing.listingCode,
      title: listing.title,
      status: listing.status,
      priceUzs: listing.priceUzs,
      exchangeOnly: listing.exchangeOnly,
      feeUzs: listing.feeUzs,
    };

    // 1. Reuse existing PAID, RECONCILIATION_REQUIRED, CANCEL_REQUESTED, or active unexpired order
    const blocking = await PaymentOrchestrator.findBlockingListingOrder({
      tenantId: tenant.id,
      userId: ctx.user.id,
      listingId: listing.id,
    });
    if (blocking) {
      const msgMap: Record<typeof blocking.reason, string> = {
        ALREADY_PAID: 'Ushbu e’lon uchun to‘lov allaqachon tasdiqlangan.',
        RECONCILIATION_REQUIRED:
          'To‘lov holati qo‘shimcha tekshiruvga yuborilgan. Iltimos, qayta to‘lov qilmang.',
        CANCEL_REQUESTED:
          'Oldingi to‘lovni bekor qilish so‘rovi hali tasdiqlanmagan. Holatni tekshiring.',
        ACTIVE_ORDER: 'Faol to‘lov buyurtmasi ochildi.',
      };
      const tenantHamyon = await getTenantHamyonConfig(tenant.id);
      return {
        status: 200,
        body: {
          ok: true,
          reused: true,
          reuseReason: blocking.reason,
          order: serializeWebAppOrder(blocking.order, tenantHamyon),
          listing: listingSummary,
          message: msgMap[blocking.reason],
          serverNow: new Date().toISOString(),
        },
      };
    }

    // 2. Only allow creating a payment order while listing is DRAFT or PENDING_PAYMENT
    if (listing.status !== 'DRAFT' && listing.status !== 'PENDING_PAYMENT') {
      return {
        status: 409,
        body: {
          error:
            listing.status === 'READY_TO_SUBMIT'
              ? 'Ushbu e’lon to‘lovi allaqachon tasdiqlangan. Endi «Tasdiqlash» tugmasini bosing.'
              : listing.status === 'PENDING_MODERATION' || listing.status === 'ACTIVE'
                ? 'Bu e’lon uchun to‘lov talab qilinmaydi — u allaqachon moderatsiyada yoki faol.'
                : 'Bu holatdagi e’lon uchun to‘lov yaratib bo‘lmaydi.',
          listing: listingSummary,
          serverNow: new Date().toISOString(),
        },
      };
    }

    // 3. Recompute authoritative fee strictly on server (NEVER trust frontend amount!)
    const serverFeeUzs = await calculateTenantListingFee(
      tenant.id,
      listing.exchangeOnly ? 0 : listing.priceUzs,
    );

    // FREE TIER (0 so‘m): NEVER create a payment order — promote straight to READY_TO_SUBMIT
    if (serverFeeUzs <= 0) {
      const now = new Date();
      await db
        .update(listings)
        .set({
          status: 'READY_TO_SUBMIT',
          feeUzs: 0,
          updatedAt: now,
        })
        .where(and(eq(listings.id, listing.id), eq(listings.tenantId, tenant.id)));
      await db.insert(listingStatusHistory).values({
        tenantId: tenant.id,
        listingId: listing.id,
        fromStatus: listing.status,
        toStatus: 'READY_TO_SUBMIT',
        note: 'Bepul tarif (0 so‘m) — to‘lov oynasi ochilmadi. Foydalanuvchi tasdig‘i kutilmoqda.',
      });
      broadcastToTenant(tenant.id, 'listing:updated', {
        listingId: listing.id,
        status: 'READY_TO_SUBMIT',
      });
      listingSummary.status = 'READY_TO_SUBMIT';
      listingSummary.feeUzs = 0;
      return {
        status: 200,
        body: {
          ok: true,
          isFree: true,
          reused: false,
          order: null,
          listing: listingSummary,
          message: 'E’lon joylash bepul! To‘lov talab qilinmaydi.',
          serverNow: now.toISOString(),
        },
      };
    }

    if (listing.status === 'DRAFT' || listing.feeUzs !== serverFeeUzs) {
      await db
        .update(listings)
        .set({
          status: 'PENDING_PAYMENT',
          feeUzs: serverFeeUzs,
          updatedAt: new Date(),
        })
        .where(and(eq(listings.id, listing.id), eq(listings.tenantId, tenant.id)));
      listingSummary.status = 'PENDING_PAYMENT';
      listingSummary.feeUzs = serverFeeUzs;
    }

    const [settings] = await db
      .select({
        cardNumber: tenantSettings.cardNumber,
        cardHolder: tenantSettings.cardHolder,
      })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenant.id))
      .limit(1);

    try {
      const created = await PaymentOrchestrator.createOrder({
        tenantId: tenant.id,
        userId: ctx.user.id,
        paymentType: 'LISTING_PAYMENT',
        baseAmountUzs: serverFeeUzs,
        listingId: listing.id,
        orderPrefix: 'ORD',
      });
      const tenantHamyon = await getTenantHamyonConfig(tenant.id);
      return {
        status: created.ok ? 201 : 502,
        body: {
          ok: created.ok,
          reused: false,
          order: serializeWebAppOrder(created.order, tenantHamyon),
          listing: listingSummary,
          providerMode: created.providerMode,
          message: created.message,
          serverNow: new Date().toISOString(),
        },
      };
    } catch (error) {
      if (error instanceof Error && error.message === 'AMOUNT_COLLISION_EXHAUSTED') {
        return {
          status: 409,
          body: {
            error:
              'Hozirda bir xil summadagi ochiq to‘lovlar juda ko‘p. Bir necha daqiqadan so‘ng qayta urining.',
          },
        };
      }
      console.error('WebApp ensure-listing-order error:', error);
      return {
        status: 500,
        body: { error: 'To‘lov buyurtmasini yaratishda xatolik yuz berdi.' },
      };
    }
  })();

  inFlightListingOrders.set(flightKey, work);
  try {
    const out = await work;
    res.status(out.status).json(out.body);
  } finally {
    inFlightListingOrders.delete(flightKey);
  }
});

// Get single payment order — authenticated, tenant & owner scoped
router.get('/webapp/:slug/payments/:orderId', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({ error: 'Telegram autentifikatsiyasi talab qilinadi.' });
    return;
  }
  const order = await PaymentOrchestrator.findOrderByIdentifier(
    String(req.params['orderId'] || ''),
    tenant.id,
  );
  if (!order || order.userId !== ctx.user.id) {
    res.status(404).json({ error: 'Buyurtma topilmadi.' });
    return;
  }
  const [listing, tenantHamyon] = await Promise.all([
    loadListingSummaryForOrder(tenant.id, ctx.user.id, order.listingId),
    getTenantHamyonConfig(tenant.id),
  ]);
  res.json({
    order: serializeWebAppOrder(order, tenantHamyon),
    listing,
    serverNow: new Date().toISOString(),
  });
});

// "To‘lovni tekshirish" — authenticated & owner-scoped
router.post('/webapp/:slug/payments/:orderId/check', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({ error: 'Telegram autentifikatsiyasi talab qilinadi.' });
    return;
  }
  const order = await PaymentOrchestrator.findOrderByIdentifier(
    String(req.params['orderId'] || ''),
    tenant.id,
  );
  if (!order || order.userId !== ctx.user.id) {
    res.status(404).json({ error: 'Buyurtma topilmadi.' });
    return;
  }

  const out = await PaymentOrchestrator.checkOrderStatus(order);
  const [listing, tenantHamyon] = await Promise.all([
    loadListingSummaryForOrder(tenant.id, ctx.user.id, out.order.listingId),
    getTenantHamyonConfig(tenant.id),
  ]);
  res.json({
    order: serializeWebAppOrder(out.order, tenantHamyon),
    listing,
    verified: out.verified,
    message: out.message,
    serverNow: new Date().toISOString(),
  });
});

// Cancel open payment order — authenticated & owner-scoped
router.post('/webapp/:slug/payments/:orderId/cancel', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant, bot } = lookup;
  const ctx = await resolveAuthenticatedWebAppContext(tenant, bot, req);
  if (!ctx) {
    res.status(401).json({ error: 'Telegram autentifikatsiyasi talab qilinadi.' });
    return;
  }
  const order = await PaymentOrchestrator.findOrderByIdentifier(
    String(req.params['orderId'] || ''),
    tenant.id,
  );
  if (!order || order.userId !== ctx.user.id) {
    res.status(404).json({ error: 'Buyurtma topilmadi.' });
    return;
  }

  const out = await PaymentOrchestrator.cancelOrder(order, 'merchant');
  const [listing, tenantHamyon] = await Promise.all([
    loadListingSummaryForOrder(tenant.id, ctx.user.id, out.order.listingId),
    getTenantHamyonConfig(tenant.id),
  ]);
  res.json({
    ok: out.ok,
    status: out.status,
    order: serializeWebAppOrder(out.order, tenantHamyon),
    listing,
    message: out.message,
    serverNow: new Date().toISOString(),
  });
});

// ==================== TELEGRAM BOT WEBHOOK ENGINE ====================
// Chat-first FSM + Media Group buffering + BYTEA image storage + shared DB logic with WebApp.
router.post('/webhooks/telegram/:tenantId', async (req, res) => {
  const tenantId = Number(req.params['tenantId']);
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    res.status(400).json({ error: 'Invalid tenant' });
    return;
  }

  try {
    const [bot] = await db
      .select()
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenantId))
      .limit(1);
    if (!bot) {
      res.status(404).json({ error: 'Bot topilmadi' });
      return;
    }

    const secretHeader = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (!secretHeader || !safeEqualHex(sha256Hex(secretHeader), bot.webhookSecretHash)) {
      await db.insert(webhookLogs).values({
        tenantId,
        botId: bot.id,
        eventType: 'secret_mismatch',
        statusCode: 403,
        payloadSummary: 'Webhook secret mos kelmadi.',
      });
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    await db
      .update(telegramBots)
      .set({ lastWebhookAt: new Date(), webhookActive: true })
      .where(eq(telegramBots.id, bot.id));

    const update = (req.body && typeof req.body === 'object'
      ? req.body
      : {}) as TelegramUpdatePayload;
    const reqBase = getRequestBaseUrl(req);

    const msg = update.message;
    const summary = update.callback_query
      ? `Callback: ${String(update.callback_query.data || '').slice(0, 60)}`
      : msg?.media_group_id
        ? `Albom rasm (${String(msg.media_group_id).slice(0, 24)})`
        : msg?.photo
          ? `Rasm qabul qilindi (${msg.photo.length} o‘lcham)`
          : msg?.text
            ? `Matn: ${msg.text.slice(0, 60)}`
            : 'Telegram update qabul qilindi';

    await db.insert(webhookLogs).values({
      tenantId,
      botId: bot.id,
      eventType: update.callback_query
        ? 'callback_query'
        : msg?.media_group_id
          ? 'media_group_photo'
          : msg?.photo
            ? 'photo'
            : msg?.text
              ? 'message'
              : 'update',
      statusCode: 200,
      payloadSummary: summary,
    });

    // Fast ACK so Telegram never retries slow photo downloads or debounce timers
    res.json({ ok: true });

    void processTelegramWebhookUpdate({
      tenantId,
      bot,
      update,
      reqBase,
    }).catch(async (err) => {
      const errMsg = err instanceof Error ? err.message : 'Telegram update processing error';
      console.error('Async Telegram webhook processing error:', errMsg);
      await db
        .update(telegramBots)
        .set({ lastError: errMsg.slice(0, 240), updatedAt: new Date() })
        .where(eq(telegramBots.id, bot.id))
        .catch(() => {});
      await db
        .insert(webhookLogs)
        .values({
          tenantId,
          botId: bot.id,
          eventType: 'processing_error',
          statusCode: 500,
          payloadSummary: 'Update qayta ishlashda xatolik',
          error: errMsg.slice(0, 240),
        })
        .catch(() => {});
    });
  } catch (error) {
    console.error('Telegram webhook error:', error);
    res.status(500).json({ error: 'Webhook error' });
  }
});

export default router;
