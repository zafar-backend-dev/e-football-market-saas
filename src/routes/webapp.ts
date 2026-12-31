import { Router, type Request, type Response } from 'express';
import { and, asc, desc, eq, gte, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  balanceLedger,
  balances,
  listingImages,
  listings,
  listingStatusHistory,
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
import { getHamyonConfigStatus } from '../lib/payments.ts';
import { PaymentOrchestrator } from '../lib/hamyon-engine.ts';
import {
  DEFAULT_MENU_BUTTON_TEXT,
  escapeHtml,
  isValidBotTokenFormat,
  telegramSendMessage,
} from '../lib/telegram.ts';
import { TelegramMenuButtonService } from '../lib/telegram-menu-button.ts';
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
    path: '/api/v1/webapp',
  });
}

function clearWebAppSessionCookie(res: Response): void {
  res.cookie(WEBAPP_COOKIE_NAME, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 0,
    path: '/api/v1/webapp',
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
      error: 'Telegram initData topilmadi. Ilovani Telegram botidagi “Ilovani ochish” tugmasi orqali oching.',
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
      hamyonStatus: getHamyonConfigStatus(),
    });
  } catch (error) {
    console.error('WebApp bootstrap error:', error);
    res.status(500).json({ error: 'Marketplace ma’lumotlarini yuklab bo‘lmadi.' });
  }
});

// Active listings feed with filters (public catalog)
router.get('/webapp/:slug/listings', async (req, res) => {
  const lookup = await resolveTenantAndBotBySlug(req.params['slug'] || '');
  if (!lookup.ok) {
    res.status(lookup.status).json({ error: lookup.error, code: lookup.code });
    return;
  }
  const { tenant } = lookup;

  const type = typeof req.query['type'] === 'string' ? req.query['type'] : 'ALL';
  const search = typeof req.query['search'] === 'string' ? req.query['search'].trim().toLowerCase() : '';
  const exchange = req.query['exchange'] === 'true';
  const google = typeof req.query['google'] === 'string' ? req.query['google'] : '';
  const gameCenter = typeof req.query['gameCenter'] === 'string' ? req.query['gameCenter'] : '';
  const minPrice = req.query['minPrice'] ? normalizeUzsPrice(String(req.query['minPrice'])) : 0;
  const maxPrice = req.query['maxPrice'] ? normalizeUzsPrice(String(req.query['maxPrice'])) : 0;
  const sort = typeof req.query['sort'] === 'string' ? req.query['sort'] : 'newest';

  try {
    const rows = await db
      .select()
      .from(listings)
      .where(and(eq(listings.tenantId, tenant.id), eq(listings.status, 'ACTIVE')))
      .orderBy(desc(listings.createdAt));

    const imgs = await db.select().from(listingImages).where(eq(listingImages.tenantId, tenant.id));
    const users = await db
      .select({
        id: tenantUsers.id,
        firstName: tenantUsers.firstName,
        username: tenantUsers.username,
      })
      .from(tenantUsers)
      .where(eq(tenantUsers.tenantId, tenant.id));

    let items = rows
      .map((l) => {
        const owner = users.find((u) => u.id === l.userId);
        return {
          ...l,
          ownerName: owner?.firstName || 'Sotuvchi',
          ownerUsername: owner?.username || null,
          images: imgs.filter((im) => im.listingId === l.id).map((im) => im.url),
        };
      })
      .filter((l) => {
        if (type !== 'ALL' && l.type !== type) return false;
        if (exchange && !l.exchangeAllowed && !l.exchangeOnly) return false;
        if (google === 'yes' && !l.googleLinked) return false;
        if (google === 'no' && l.googleLinked) return false;
        if (gameCenter === 'yes' && !l.gameCenterLinked) return false;
        if (gameCenter === 'no' && l.gameCenterLinked) return false;
        if (minPrice > 0 && l.priceUzs < minPrice) return false;
        if (maxPrice > 0 && l.priceUzs > maxPrice) return false;
        if (search) {
          const blob = `${l.listingCode} ${l.title} ${l.description}`.toLowerCase();
          if (!blob.includes(search)) return false;
        }
        return true;
      });

    if (sort === 'price_asc') items = items.sort((a, b) => a.priceUzs - b.priceUzs);
    if (sort === 'price_desc') items = items.sort((a, b) => b.priceUzs - a.priceUzs);

    res.json({ listings: items });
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
  const imgs = await db.select().from(listingImages).where(eq(listingImages.tenantId, tenant.id));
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
    listings: myListings.map((l) => ({
      ...l,
      images: imgs.filter((im) => im.listingId === l.id).map((im) => im.url),
    })),
    ledger,
    orders,
  });
});

// Submit listing from WebApp (shared DB & business logic with chat bot)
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
      error: 'Telegram autentifikatsiyasi talab qilinadi. Ilovani botdagi “Ilovani ochish” tugmasidan oching.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }
  const user = ctx.user;

  const schema = z.object({
    type: z.enum(['SELL', 'BUY']),
    title: z.string().trim().min(4, 'Sarlavha kamida 4 ta belgi bo‘lsin').max(120),
    price: z.union([z.string(), z.number()]),
    exchangeAllowed: z.boolean().default(false),
    exchangeOnly: z.boolean().default(false),
    googleLinked: z.boolean().default(false),
    gameCenterLinked: z.boolean().default(false),
    teamStrength: z.number().int().min(1000).max(4000).optional(),
    description: z.string().trim().max(1500).default(''),
    imageUrl: z.string().trim().max(400).optional(),
    paymentMethod: z.enum(['BALANCE', 'HAMYON']),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'E’lon ma’lumotlari noto‘g‘ri.' });
    return;
  }

  const d = parsed.data;
  const priceUzs = d.exchangeOnly ? 0 : normalizeUzsPrice(d.price);
  if (!d.exchangeOnly && priceUzs <= 0) {
    res.status(400).json({ error: 'Akkaunt narxini to‘g‘ri kiriting.' });
    return;
  }
  if (d.imageUrl && !isSafeUrl(d.imageUrl)) {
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
      res.status(200).json({
        listing: recentDup,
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

    const out = await db.transaction(async (tx) => {
      const listingCode = generateCode('EF');

      if (d.paymentMethod === 'BALANCE') {
        const [bal] = await tx
          .select()
          .from(balances)
          .where(and(eq(balances.tenantId, tenant.id), eq(balances.userId, user.id)))
          .limit(1);
        const current = bal?.amountUzs ?? 0;
        if (current < serverFeeUzs) throw new Error('INSUFFICIENT_BALANCE');

        const nextBal = current - serverFeeUzs;
        await tx
          .update(balances)
          .set({ amountUzs: nextBal, updatedAt: new Date() })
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
            status: 'PENDING_MODERATION',
          })
          .returning();

        await tx.insert(listingImages).values({
          tenantId: tenant.id,
          listingId: listing!.id,
          url: d.imageUrl || '/src/assets/images/efootball_card_legend_1798723395465.jpg',
          sortOrder: 0,
        });

        await tx.insert(balanceLedger).values({
          tenantId: tenant.id,
          userId: user.id,
          entryType: 'LISTING_FEE',
          amountUzs: -serverFeeUzs,
          balanceAfterUzs: nextBal,
          referenceId: listingCode,
          reason: `E’lon joylash to‘lovi (${listingCode})`,
        });

        await tx.insert(listingStatusHistory).values({
          tenantId: tenant.id,
          listingId: listing!.id,
          fromStatus: 'DRAFT',
          toStatus: 'PENDING_MODERATION',
          note: 'WebApp orqali balansdan to‘landi, moderatsiyaga yuborildi.',
        });

        return { listing, paymentOrder: null, newBalanceUzs: nextBal };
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

      await tx.insert(listingImages).values({
        tenantId: tenant.id,
        listingId: listing!.id,
        url: d.imageUrl || '/src/assets/images/efootball_card_epic_1798723396641.jpg',
        sortOrder: 0,
      });

      return { listing, paymentOrder: null, newBalanceUzs: null };
    });

    if (d.paymentMethod === 'HAMYON' && out.listing) {
      const hamyonOut = await PaymentOrchestrator.createOrder({
        tenantId: tenant.id,
        userId: user.id,
        paymentType: 'LISTING_PAYMENT',
        baseAmountUzs: serverFeeUzs,
        listingId: out.listing.id,
        fallbackCardNumber: settings?.cardNumber || '',
        fallbackCardHolder: settings?.cardHolder || '',
        orderPrefix: 'ORD',
      });
      broadcastToTenant(tenant.id, 'listing:created', {
        listingId: out.listing.id,
        status: out.listing.status,
      });
      res.status(201).json({
        listing: out.listing,
        paymentOrder: hamyonOut.order,
        newBalanceUzs: null,
        paymentMessage: hamyonOut.message,
        providerMode: hamyonOut.providerMode,
      });
      return;
    }

    broadcastToTenant(tenant.id, 'listing:created', {
      listingId: out.listing?.id,
      status: out.listing?.status,
    });
    res.status(201).json(out);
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
    title: z.string().trim().min(4).max(120).optional(),
    price: z.union([z.string(), z.number()]).optional(),
    description: z.string().trim().max(1500).optional(),
    exchangeAllowed: z.boolean().optional(),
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
  if (!['DRAFT', 'PENDING_PAYMENT', 'PENDING_MODERATION', 'REJECTED'].includes(existing.status)) {
    res.status(400).json({ error: 'Bu holatdagi e’lonni tahrirlab bo‘lmaydi.' });
    return;
  }
  const d = parsed.data;
  const nextPrice = d.price !== undefined && !existing.exchangeOnly ? normalizeUzsPrice(d.price) : existing.priceUzs;
  const [updated] = await db
    .update(listings)
    .set({
      title: d.title ?? existing.title,
      priceUzs: nextPrice,
      description: d.description ?? existing.description,
      exchangeAllowed: d.exchangeAllowed ?? existing.exchangeAllowed,
      googleLinked: d.googleLinked ?? existing.googleLinked,
      gameCenterLinked: d.gameCenterLinked ?? existing.gameCenterLinked,
      updatedAt: new Date(),
    })
    .where(eq(listings.id, existing.id))
    .returning();
  res.json({ listing: updated });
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
      error: 'Telegram autentifikatsiyasi talab qilinadi. Ilovani botdagi “Ilovani ochish” tugmasidan oching.',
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
      fallbackCardNumber: settings?.cardNumber || '',
      fallbackCardHolder: settings?.cardHolder || '',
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

// "To‘lov qildim" — authenticated & owner-scoped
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
  res.json({
    order: out.order,
    verified: out.verified,
    message: out.message,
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
  res.json({
    ok: out.ok,
    status: out.status,
    order: out.order,
    message: out.message,
  });
});

// ==================== TELEGRAM BOT WEBHOOK ENGINE ====================
// Runs side-by-side with the User WebApp on the exact same DB & business logic.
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

    const update = req.body as {
      message?: {
        chat?: { id: number };
        from?: {
          id: number;
          first_name?: string;
          last_name?: string;
          username?: string;
          language_code?: string;
        };
        text?: string;
      };
    };

    const msg = update?.message;
    await db.insert(webhookLogs).values({
      tenantId,
      botId: bot.id,
      eventType: msg?.text ? 'message' : 'update',
      statusCode: 200,
      payloadSummary: msg?.text ? `Matn: ${msg.text.slice(0, 60)}` : 'Telegram update qabul qilindi',
    });

    if (msg?.from && msg.chat) {
      if (bot.status !== 'ACTIVE') {
        await db.insert(webhookLogs).values({
          tenantId,
          botId: bot.id,
          eventType: 'bot_inactive',
          statusCode: 200,
          payloadSummary: `Bot holati ${bot.status} — javob yuborilmadi.`,
        });
        res.json({ ok: true });
        return;
      }

      const token = decryptSecret(bot.encryptedToken);
      if (!isValidBotTokenFormat(token)) {
        const errMsg = 'Bot tokeni shifrdan chiqmadi yoki formati noto‘g‘ri.';
        await db
          .update(telegramBots)
          .set({ lastError: errMsg, updatedAt: new Date() })
          .where(eq(telegramBots.id, bot.id));
        await db.insert(webhookLogs).values({
          tenantId,
          botId: bot.id,
          eventType: 'token_error',
          statusCode: 500,
          payloadSummary: errMsg,
          error: errMsg,
        });
        res.json({ ok: true });
        return;
      }

      if (!bot.isVerifiedLive) {
        await db
          .update(telegramBots)
          .set({ isVerifiedLive: true, lastVerifiedAt: new Date(), updatedAt: new Date() })
          .where(eq(telegramBots.id, bot.id));
      }

      const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
      const [settings] = await db
        .select()
        .from(tenantSettings)
        .where(eq(tenantSettings.tenantId, tenantId))
        .limit(1);

      if (!tenant || tenant.status === 'BLOCKED' || tenant.status === 'SUSPENDED') {
        res.json({ ok: true });
        return;
      }

      const text = (msg.text || '').trim();
      const firstToken = text.split(/\s+/)[0] || '';
      const cmd = firstToken.toLowerCase().replace(/@[a-z0-9_]+$/i, '');
      const menuBtnText = bot.menuButtonText || DEFAULT_MENU_BUTTON_TEXT;
      const chatId = String(msg.chat.id);

      const tgUser = await upsertTelegramTenantUser(tenantId, {
        id: String(msg.from.id),
        first_name: msg.from.first_name || 'Foydalanuvchi',
        last_name: msg.from.last_name,
        username: msg.from.username,
        language_code: msg.from.language_code,
      });

      // Exact preserved Reply Keyboard (chat bot continues working seamlessly alongside WebApp!)
      const mainKeyboard = {
        keyboard: [
          [{ text: '➕ Elon berish' }, { text: '📁 Elonlarim' }],
          [{ text: '👮 Adminlar' }, { text: '💰 Balans' }],
          [{ text: '💰 Elon narxlari' }],
        ],
        resize_keyboard: true,
      };

      const sendWithLog = async (
        body: string,
        markup?: Record<string, unknown>,
        fallbackPlainText?: string,
      ) => {
        let sendRes = await telegramSendMessage(token, chatId, body, markup);
        if (!sendRes.ok) {
          const safeText = escapeHtml(fallbackPlainText || body.replace(/<[^>]+>/g, ''));
          sendRes = await telegramSendMessage(token, chatId, safeText, mainKeyboard);
        }
        if (!sendRes.ok) {
          const errMsg = sendRes.error || 'Telegram sendMessage xatosi';
          await db
            .update(telegramBots)
            .set({ lastError: errMsg, updatedAt: new Date() })
            .where(eq(telegramBots.id, bot.id));
          await db.insert(webhookLogs).values({
            tenantId,
            botId: bot.id,
            eventType: 'send_error',
            statusCode: 502,
            payloadSummary: `Javob yuborilmadi (${chatId}): ${errMsg}`,
            error: errMsg,
          });
        } else if (bot.lastError) {
          await db
            .update(telegramBots)
            .set({ lastError: null, updatedAt: new Date() })
            .where(eq(telegramBots.id, bot.id));
        }
      };

      if (cmd === '/start' || cmd === '/help') {
        await TelegramMenuButtonService.ensureMenuButtonOnStart(bot.id, chatId, {
          reqBase: getRequestBaseUrl(req),
        }).catch((err) => {
          console.warn('[MenuButton] /start check warning:', err instanceof Error ? err.message : err);
        });
        const welcomeRaw =
          settings?.welcomeMessage ||
          'Assalomu alaykum! eFootball Market botiga xush kelibsiz.';
        const welcomeHtml =
          `${escapeHtml(welcomeRaw)}\n\n` +
          `<i>Tezkor katalog va boshqaruv uchun chap pastdagi <b>${escapeHtml(menuBtnText)}</b> tugmasidan foydalaning.</i>`;
        await sendWithLog(welcomeHtml, mainKeyboard, welcomeRaw);
      } else if (text === '👮 Adminlar') {
        const admins = await db
          .select()
          .from(tenantGuarantorAdmins)
          .where(and(eq(tenantGuarantorAdmins.tenantId, tenantId), eq(tenantGuarantorAdmins.isActive, true)))
          .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));
        const body =
          admins.length > 0
            ? admins
                .map(
                  (a) =>
                    `• <a href="${escapeHtml(a.profileUrl)}">${escapeHtml(a.name)}</a> (${escapeHtml(a.telegramUsername)})`,
                )
                .join('\n')
            : 'Garant adminlar mavjud emas.';
        await sendWithLog(`<b>Rasmiy garant adminlar:</b>\n${body}`, mainKeyboard);
      } else if (text === '💰 Elon narxlari') {
        const tiers = await db
          .select()
          .from(pricingTiers)
          .where(and(eq(pricingTiers.tenantId, tenantId), eq(pricingTiers.isActive, true)))
          .orderBy(asc(pricingTiers.minPriceUzs));
        const body =
          tiers.length > 0
            ? tiers
                .map(
                  (t) =>
                    `• ${t.minPriceUzs.toLocaleString('uz-UZ')} – ${t.maxPriceUzs.toLocaleString('uz-UZ')} so‘m → <b>${t.feeUzs.toLocaleString('uz-UZ')} so‘m</b>`,
                )
                .join('\n')
            : 'Tariflar hali belgilanmagan.';
        await sendWithLog(`<b>E’lon joylash tariflari:</b>\n${body}`, mainKeyboard);
      } else if (text === '📁 Elonlarim') {
        const myListings = tgUser
          ? await db
              .select()
              .from(listings)
              .where(and(eq(listings.tenantId, tenantId), eq(listings.userId, tgUser.id)))
              .orderBy(desc(listings.createdAt))
              .limit(8)
          : [];
        const body =
          myListings.length > 0
            ? myListings
                .map((l) => {
                  const priceLabel = l.exchangeOnly
                    ? 'Faqat obmen'
                    : `${l.priceUzs.toLocaleString('uz-UZ')} so‘m`;
                  return `• <b>${escapeHtml(l.listingCode)}</b> — ${escapeHtml(l.title)} (${escapeHtml(priceLabel)}) [${escapeHtml(l.status)}]`;
                })
                .join('\n')
            : 'Sizda hali e’lonlar mavjud emas.';
        await sendWithLog(
          `<b>Mening e’lonlarim:</b>\n${body}\n\n<i>Batafsil ko‘rish va boshqarish uchun chap pastdagi <b>${escapeHtml(menuBtnText)}</b> tugmasini bosing.</i>`,
          mainKeyboard,
        );
      } else if (text === '💰 Balans') {
        const [bal] = tgUser
          ? await db
              .select()
              .from(balances)
              .where(and(eq(balances.tenantId, tenantId), eq(balances.userId, tgUser.id)))
              .limit(1)
          : [];
        const recentTx = tgUser
          ? await db
              .select()
              .from(balanceLedger)
              .where(and(eq(balanceLedger.tenantId, tenantId), eq(balanceLedger.userId, tgUser.id)))
              .orderBy(desc(balanceLedger.createdAt))
              .limit(3)
          : [];
        const txText =
          recentTx.length > 0
            ? `\n\n<b>Oxirgi operatsiyalar:</b>\n` +
              recentTx
                .map(
                  (tx) =>
                    `• ${tx.amountUzs >= 0 ? '+' : ''}${tx.amountUzs.toLocaleString('uz-UZ')} so‘m — ${escapeHtml(tx.reason)}`,
                )
                .join('\n')
            : '';
        await sendWithLog(
          `<b>Joriy balansingiz:</b> ${(bal?.amountUzs ?? 0).toLocaleString('uz-UZ')} so‘m${txText}\n\n<i>Balansni to‘ldirish uchun chap pastdagi <b>${escapeHtml(menuBtnText)}</b> tugmasini bosing.</i>`,
          mainKeyboard,
        );
      } else if (text === '➕ Elon berish') {
        await sendWithLog(
          `Yangi e’lon joylash uchun chap pastdagi <b>${escapeHtml(menuBtnText)}</b> tugmasini bosing va ilovani oching.`,
          mainKeyboard,
        );
      }
    }

    res.json({ ok: true });
  } catch (error) {
    console.error('Telegram webhook error:', error);
    res.status(500).json({ error: 'Webhook error' });
  }
});

export default router;
