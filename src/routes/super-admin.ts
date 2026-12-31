import { Router } from 'express';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  adminUsers,
  authAuditLogs,
  authSessions,
  configurationAuditLogs,
  configurationVersions,
  globalTemplates,
  integrationSettings,
  listings,
  paymentCallbacks,
  paymentOrders,
  systemLogs,
  systemSettings,
  telegramBots,
  tenantMemberships,
  tenants,
  tenantSettings,
  tenantSubscriptions,
  tenantUsers,
  webhookLogs,
} from '../db/schema.ts';
import {
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  hashPassword,
  maskAlwaysHidden,
  maskApiKey,
  maskBotToken,
  sha256Hex,
  slugify,
} from '../lib/crypto.ts';
import {
  bumpConfigVersion,
  checkDatabaseHealth,
  ensureSystemSettingsSeeded,
  getBootstrapState,
  getPublicBaseUrl,
  getRequestBaseUrl,
  getRuntimeConfig,
  getSettingDefinition,
  getTelegramApiBase,
  isPreviewOnlyHost,
  isValidDomainFormat,
  maskConfigValue,
  notifyConfigChanged,
  parseDecryptedCredentials,
  recordConfigAudit,
  SETTING_DEFINITIONS,
  type SettingValueType,
  validatePasswordByPolicy,
  validateSettingValue,
} from '../lib/config-store.ts';
import { getHamyonConfigStatus } from '../lib/payments.ts';
import {
  buildHamyonStatusSummaryFromConfig,
  formatCardNumber,
  getTenantHamyonConfig,
  HamyonApiClient,
  isPlaceholderCardHolder,
  isPlaceholderCardNumber,
  isValidCardNumber,
  maskCardNumber,
  normalizeCardHolder,
  normalizeCardNumber,
  PaymentOrchestrator,
  PaymentReconciliationService,
  safeCardHolderOrEmpty,
  safeCardNumberOrEmpty,
  validateHamyonBaseUrl,
} from '../lib/hamyon-engine.ts';
import {
  buildSystemInstruction,
  ensureAiIntegrationSeeded,
  generateAiResponse,
  getPublicAiSettings,
  reloadAiSettingsFromDb,
  sanitizeContextForRole,
  saveAiSettingsToDb,
} from '../lib/ai-assistant.ts';
import { createDefaultPricingTiers } from '../lib/seed.ts';
import {
  DEFAULT_MENU_BUTTON_TEXT,
  isValidBotTokenFormat,
  telegramDeleteWebhook,
  telegramGetMe,
  telegramGetWebhookInfo,
  telegramSetWebhook,
} from '../lib/telegram.ts';
import { TelegramMenuButtonService } from '../lib/telegram-menu-button.ts';
import { broadcastToSuperAdmin, broadcastToTenant } from '../lib/ws.ts';
import { getTenantListingImagesMetaMap } from '../lib/image-storage.ts';
import {
  buildExportJson,
  buildFullMarkdown,
  buildKnowledgeSnapshot,
  buildMarkdownCopyChunks,
} from '../lib/knowledge-center.ts';
import { type AuthedRequest, requireAdminAuth, requireRole } from '../middleware/auth.ts';

const router = Router();
router.use(requireAdminAuth, requireRole('SUPER_ADMIN'));

const createClientSchema = z.object({
  clientName: z.string().trim().min(2, 'Mijoz nomini kiriting').max(80),
  marketplaceName: z.string().trim().min(2, 'Marketplace nomini kiriting').max(80).optional(),
  login: z.string().trim().min(3, 'Login kamida 3 ta belgi bo‘lsin').max(40).regex(/^[a-zA-Z0-9._-]+$/, 'Login faqat lotin harflari, raqamlar va . _ - dan iborat bo‘lsin'),
  password: z.string().min(8, 'Parol kamida 8 ta belgi bo‘lsin').max(128),
  telegramAdminId: z.string().trim().min(4, 'Telegram Admin ID kiriting').max(30),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().email('Email noto‘g‘ri').optional().or(z.literal('')),
  botToken: z.string().trim().min(10, 'Bot tokenini kiriting'),
  plan: z.enum(['STARTER', 'PRO', 'ENTERPRISE']).default('PRO'),
  subscriptionStart: z.string().min(8),
  subscriptionEnd: z.string().min(8),
  notes: z.string().trim().max(500).optional(),
  mustChangePassword: z.boolean().default(true),
  skipLiveTelegramCheck: z.boolean().default(false),
});

const updateClientSchema = z.object({
  clientName: z.string().trim().min(2).max(80).optional(),
  tenantName: z.string().trim().min(2).max(80).optional(),
  telegramAdminId: z.string().trim().min(4).max(30).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().max(120).optional(),
  plan: z.enum(['STARTER', 'PRO', 'ENTERPRISE']).optional(),
  notes: z.string().trim().max(500).optional(),
  subscriptionEnd: z.string().optional(),
});

// ==================== SUPER ADMIN DASHBOARD ====================
router.get('/dashboard', async (_req, res) => {
  try {
    const allTenants = await db.select().from(tenants);
    const allBots = await db.select().from(telegramBots);
    const allSubs = await db.select().from(tenantSubscriptions);
    const allUsersCount = await db.select({ count: sql<number>`count(*)::int` }).from(tenantUsers);
    const allListings = await db.select().from(listings);
    const allPayments = await db.select().from(paymentOrders);

    const now = Date.now();
    const expiringSoon = allSubs.filter((s) => {
      const diff = s.endsAt.getTime() - now;
      return s.status === 'ACTIVE' && diff > 0 && diff <= 7 * 86400_000;
    }).length;

    const paidPayments = allPayments.filter((p) => p.status === 'PAID');
    const totalRevenueUzs = paidPayments.reduce((sum, p) => sum + p.uniqueAmountUzs, 0);

    // Build last 7 days chart
    const dailyMap = new Map<string, { date: string; revenue: number; listings: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now - i * 86400_000);
      const key = d.toISOString().slice(0, 10);
      dailyMap.set(key, { date: key.slice(5), revenue: 0, listings: 0 });
    }
    for (const p of paidPayments) {
      const key = (p.paidAt || p.createdAt).toISOString().slice(0, 10);
      const row = dailyMap.get(key);
      if (row) row.revenue += p.uniqueAmountUzs;
    }
    for (const l of allListings) {
      const key = l.createdAt.toISOString().slice(0, 10);
      const row = dailyMap.get(key);
      if (row) row.listings += 1;
    }

    const recentLogs = await db
      .select()
      .from(systemLogs)
      .orderBy(desc(systemLogs.createdAt))
      .limit(8);

    res.json({
      stats: {
        totalTenants: allTenants.length,
        activeBots: allBots.filter((b) => b.status === 'ACTIVE').length,
        suspendedBots: allBots.filter((b) => b.status === 'SUSPENDED' || b.status === 'BLOCKED').length,
        expiringSoon,
        totalUsers: allUsersCount[0]?.count ?? 0,
        totalListings: allListings.length,
        totalTransactions: paidPayments.length,
        totalRevenueUzs,
        webhooksActive: allBots.filter((b) => b.webhookActive).length,
      },
      health: {
        backend: 'OPERATIONAL',
        database: 'CONNECTED',
        paymentEngine: getHamyonConfigStatus(),
      },
      chart: Array.from(dailyMap.values()),
      recentLogs,
    });
  } catch (error) {
    console.error('Super admin dashboard error:', error);
    res.status(500).json({ error: 'Dashboard ma’lumotlarini yuklab bo‘lmadi.' });
  }
});

// ==================== ALL TENANTS LISTINGS (SELL & BUY) ====================
router.get('/listings', async (req, res) => {
  try {
    const typeFilter = String(req.query['type'] || 'ALL').toUpperCase();
    const statusFilter = String(req.query['status'] || 'ALL').toUpperCase();
    const tenantIdParam = req.query['tenantId'] ? Number(req.query['tenantId']) : null;
    const search = String(req.query['search'] || '').trim().toLowerCase();

    const conditions = [];
    if (typeFilter === 'SELL' || typeFilter === 'BUY') {
      conditions.push(eq(listings.type, typeFilter));
    }
    if (statusFilter && statusFilter !== 'ALL') {
      conditions.push(eq(listings.status, statusFilter));
    }
    if (tenantIdParam && Number.isInteger(tenantIdParam) && tenantIdParam > 0) {
      conditions.push(eq(listings.tenantId, tenantIdParam));
    }

    const rows =
      conditions.length > 0
        ? await db
            .select()
            .from(listings)
            .where(and(...conditions))
            .orderBy(desc(listings.createdAt))
            .limit(300)
        : await db.select().from(listings).orderBy(desc(listings.createdAt)).limit(300);

    const allTenants = await db
      .select({ id: tenants.id, name: tenants.name, slug: tenants.slug })
      .from(tenants);
    const tenantMap = new Map(allTenants.map((t) => [t.id, t]));

    const allUsers = await db
      .select({
        id: tenantUsers.id,
        firstName: tenantUsers.firstName,
        username: tenantUsers.username,
      })
      .from(tenantUsers);
    const userMap = new Map(allUsers.map((u) => [u.id, u]));

    const tenantIdsWithSell = Array.from(
      new Set(rows.filter((r) => r.type !== 'BUY').map((r) => r.tenantId)),
    );
    const imageMapByTenant = new Map<
      number,
      Awaited<ReturnType<typeof getTenantListingImagesMetaMap>>
    >();
    for (const tId of tenantIdsWithSell) {
      imageMapByTenant.set(tId, await getTenantListingImagesMetaMap(tId, true));
    }

    let enriched = rows.map((l) => {
      const tenant = tenantMap.get(l.tenantId);
      const owner = userMap.get(l.userId);
      const isBuy = l.type === 'BUY';
      const imgs = isBuy ? [] : imageMapByTenant.get(l.tenantId)?.get(l.id) || [];
      return {
        id: l.id,
        tenantId: l.tenantId,
        tenantName: tenant?.name || `Tenant #${l.tenantId}`,
        tenantSlug: tenant?.slug || '',
        listingCode: l.listingCode,
        type: isBuy ? 'BUY' : 'SELL',
        title: l.title,
        priceUzs: l.priceUzs,
        feeUzs: l.feeUzs,
        teamStrength: l.teamStrength,
        exchangeAllowed: l.exchangeAllowed,
        exchangeOnly: isBuy ? false : l.exchangeOnly,
        googleLinked: l.googleLinked,
        gameCenterLinked: l.gameCenterLinked,
        description: l.description,
        status: l.status,
        rejectReason: l.rejectReason,
        lastPublishError: l.lastPublishError,
        telegramMessageId: l.telegramMessageId,
        ownerName: owner?.firstName || 'Foydalanuvchi',
        ownerUsername: owner?.username || null,
        images: imgs.map((i) => i.url),
        imageItems: imgs.map((i) => ({
          id: i.id,
          url: i.url,
          mimeType: i.mimeType,
          fileName: i.fileName,
          fileSize: i.fileSize,
          sortOrder: i.sortOrder,
          isBinary: i.hasBinary,
        })),
        createdAt: l.createdAt,
      };
    });

    if (search) {
      enriched = enriched.filter(
        (l) =>
          l.title.toLowerCase().includes(search) ||
          l.listingCode.toLowerCase().includes(search) ||
          l.description.toLowerCase().includes(search) ||
          l.tenantName.toLowerCase().includes(search) ||
          (l.ownerUsername || '').toLowerCase().includes(search),
      );
    }

    res.json({
      listings: enriched,
      tenants: allTenants,
      counts: {
        total: enriched.length,
        sell: enriched.filter((l) => l.type === 'SELL').length,
        buy: enriched.filter((l) => l.type === 'BUY').length,
      },
    });
  } catch (error) {
    console.error('Super admin listings error:', error);
    res.status(500).json({ error: 'E’lonlar ro‘yxatini yuklab bo‘lmadi.' });
  }
});

// ==================== CLIENTS & BOT CONSTRUCTOR ====================
router.get('/clients', async (_req, res) => {
  try {
    const allTenants = await db.select().from(tenants).orderBy(desc(tenants.createdAt));
    const allBots = await db.select().from(telegramBots);
    const allSubs = await db.select().from(tenantSubscriptions).orderBy(desc(tenantSubscriptions.endsAt));
    const allMemberships = await db.select().from(tenantMemberships);
    const allAdmins = await db
      .select({
        id: adminUsers.id,
        login: adminUsers.login,
        fullName: adminUsers.fullName,
        role: adminUsers.role,
        status: adminUsers.status,
        mustChangePassword: adminUsers.mustChangePassword,
        telegramAdminId: adminUsers.telegramAdminId,
        lastLoginAt: adminUsers.lastLoginAt,
      })
      .from(adminUsers);
    const userCounts = await db
      .select({ tenantId: tenantUsers.tenantId, count: sql<number>`count(*)::int` })
      .from(tenantUsers)
      .groupBy(tenantUsers.tenantId);
    const listingCounts = await db
      .select({ tenantId: listings.tenantId, count: sql<number>`count(*)::int` })
      .from(listings)
      .groupBy(listings.tenantId);
    const revenueSums = await db
      .select({
        tenantId: paymentOrders.tenantId,
        total: sql<number>`coalesce(sum(${paymentOrders.uniqueAmountUzs}), 0)::int`,
      })
      .from(paymentOrders)
      .where(eq(paymentOrders.status, 'PAID'))
      .groupBy(paymentOrders.tenantId);

    const rows = allTenants.map((tenant) => {
      const bot = allBots.find((b) => b.tenantId === tenant.id);
      const sub = allSubs.find((s) => s.tenantId === tenant.id);
      const membership = allMemberships.find((m) => m.tenantId === tenant.id && m.status === 'ACTIVE');
      const admin = membership ? allAdmins.find((a) => a.id === membership.userId) : null;
      return {
        tenant: {
          id: tenant.id,
          slug: tenant.slug,
          name: tenant.name,
          clientName: tenant.clientName,
          clientTelegramId: tenant.clientTelegramId,
          clientPhone: tenant.clientPhone,
          clientEmail: tenant.clientEmail,
          plan: tenant.plan,
          status: tenant.status,
          notes: tenant.notes,
          createdAt: tenant.createdAt,
        },
        bot: bot
          ? {
              id: bot.id,
              botName: bot.botName,
              botUsername: bot.botUsername,
              telegramBotId: bot.telegramBotId,
              tokenHint: bot.tokenHint,
              status: bot.status,
              webhookUrl: bot.webhookUrl,
              webhookActive: bot.webhookActive,
              isVerifiedLive: bot.isVerifiedLive,
              lastWebhookAt: bot.lastWebhookAt,
              lastError: bot.lastError,
            }
          : null,
        subscription: sub || null,
        admin: admin || null,
        metrics: {
          usersCount: userCounts.find((u) => u.tenantId === tenant.id)?.count ?? 0,
          listingsCount: listingCounts.find((l) => l.tenantId === tenant.id)?.count ?? 0,
          revenueUzs: revenueSums.find((r) => r.tenantId === tenant.id)?.total ?? 0,
        },
      };
    });

    res.json({ clients: rows });
  } catch (error) {
    console.error('List clients error:', error);
    res.status(500).json({ error: 'Clientlar ro‘yxatini yuklab bo‘lmadi.' });
  }
});

router.get('/clients/:clientId', async (req, res) => {
  const clientId = Number(req.params['clientId']);
  if (!Number.isInteger(clientId) || clientId <= 0) {
    res.status(400).json({ error: 'Client ID noto‘g‘ri.' });
    return;
  }
  try {
    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, clientId)).limit(1);
    if (!tenant) {
      res.status(404).json({ error: 'Tenant topilmadi.' });
      return;
    }
    const [bot] = await db
      .select({
        id: telegramBots.id,
        botName: telegramBots.botName,
        botUsername: telegramBots.botUsername,
        telegramBotId: telegramBots.telegramBotId,
        tokenHint: telegramBots.tokenHint,
        status: telegramBots.status,
        webhookUrl: telegramBots.webhookUrl,
        webhookActive: telegramBots.webhookActive,
        isVerifiedLive: telegramBots.isVerifiedLive,
      })
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenant.id))
      .limit(1);
    const [sub] = await db
      .select()
      .from(tenantSubscriptions)
      .where(eq(tenantSubscriptions.tenantId, tenant.id))
      .orderBy(desc(tenantSubscriptions.endsAt))
      .limit(1);
    const [membership] = await db
      .select()
      .from(tenantMemberships)
      .where(eq(tenantMemberships.tenantId, tenant.id))
      .limit(1);
    const [admin] = membership
      ? await db
          .select({
            id: adminUsers.id,
            login: adminUsers.login,
            fullName: adminUsers.fullName,
            status: adminUsers.status,
            mustChangePassword: adminUsers.mustChangePassword,
            lastLoginAt: adminUsers.lastLoginAt,
          })
          .from(adminUsers)
          .where(eq(adminUsers.id, membership.userId))
          .limit(1)
      : [null];

    res.json({ tenant, bot: bot || null, subscription: sub || null, admin: admin || null });
  } catch (error) {
    console.error('Get client error:', error);
    res.status(500).json({ error: 'Ma’lumotlarni yuklab bo‘lmadi.' });
  }
});

// Bot Constructor: Create Tenant + Telegram Bot + Default Tiers + Client Admin
router.post('/clients', async (req: AuthedRequest, res) => {
  const parsed = createClientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Forma ma’lumotlari noto‘g‘ri.' });
    return;
  }

  const data = parsed.data;
  const normalizedLogin = data.login.toLowerCase();

  try {
    // 1. Validate unique login
    const existingAdmin = await db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(eq(adminUsers.login, normalizedLogin))
      .limit(1);
    if (existingAdmin.length > 0) {
      res.status(409).json({ error: 'Ushbu login allaqachon band. Boshqa login tanlang.' });
      return;
    }

    // 2. Validate bot token format & optional live getMe verification
    let telegramBotId = '';
    let botUsername = '';
    let botName = '';
    let isVerifiedLive = false;
    let webhookActive = false;
    let lastError: string | null = null;

    if (!data.skipLiveTelegramCheck) {
      if (!isValidBotTokenFormat(data.botToken)) {
        res.status(400).json({
          error:
            'Bot token formati noto‘g‘ri (namuna: 123456789:AAH...). Agar sinov rejimida yaratmoqchi bo‘lsangiz, tekshiruvni o‘tkazib yuborish opsiyasini belgilang.',
        });
        return;
      }
      const me = await telegramGetMe(data.botToken);
      if (!me.ok || !me.id || !me.username) {
        res.status(400).json({
          error: `Telegram getMe xatosi: ${me.error || 'Bot tokeni yaroqsiz.'}`,
        });
        return;
      }
      telegramBotId = me.id;
      botUsername = me.username;
      botName = me.firstName || data.marketplaceName || `${data.clientName} Market`;
      isVerifiedLive = true;
    } else {
      const idPart = data.botToken.split(':')[0] || `${Date.now().toString().slice(-9)}`;
      telegramBotId = `sim_${idPart}_${Date.now().toString().slice(-4)}`;
      botUsername = `${slugify(data.marketplaceName || data.clientName).replace(/-/g, '_')}_${Date.now().toString().slice(-3)}_bot`;
      botName = data.marketplaceName || `${data.clientName} Market Bot`;
      lastError = 'Jonli Telegram getMe tekshiruvi o‘tkazib yuborildi (SETUP_PENDING).';
    }

    // 3. Ensure unique bot ID & username
    const dupBot = await db
      .select({ id: telegramBots.id })
      .from(telegramBots)
      .where(eq(telegramBots.telegramBotId, telegramBotId))
      .limit(1);
    if (dupBot.length > 0) {
      res.status(409).json({ error: 'Bu Telegram bot allaqachon tizimga ulangan.' });
      return;
    }

    const baseAppUrl = getPublicBaseUrl(getRequestBaseUrl(req));

    const rawSlug = slugify(data.marketplaceName || data.clientName) || `tenant-${Date.now()}`;
    const slugExists = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, rawSlug))
      .limit(1);
    const finalSlug = slugExists.length > 0 ? `${rawSlug}-${Date.now().toString(36).slice(-4)}` : rawSlug;

    const webhookSecret = generateOpaqueToken(20);
    const passwordHash = hashPassword(data.password);

    // 4. Transactional creation (tenant + bot + sub + settings + client admin + membership)
    const created = await db.transaction(async (tx) => {
      const [tenant] = await tx
        .insert(tenants)
        .values({
          slug: finalSlug,
          name: data.marketplaceName || `${data.clientName} Market`,
          clientName: data.clientName,
          clientTelegramId: data.telegramAdminId,
          clientPhone: data.phone || null,
          clientEmail: data.email || null,
          plan: data.plan,
          status: isVerifiedLive ? 'ACTIVE' : 'SETUP_PENDING',
          notes: data.notes || null,
        })
        .returning();

      if (!tenant) throw new Error('Tenant yaratilmadi');

      await tx.insert(tenantSubscriptions).values({
        tenantId: tenant.id,
        plan: data.plan,
        startsAt: new Date(data.subscriptionStart),
        endsAt: new Date(data.subscriptionEnd),
        priceUzs: data.plan === 'ENTERPRISE' ? 600000 : data.plan === 'PRO' ? 350000 : 180000,
        status: 'ACTIVE',
      });

      const webhookUrl = `${baseAppUrl}/api/v1/webhooks/telegram/${tenant.id}`;
      const [bot] = await tx
        .insert(telegramBots)
        .values({
          tenantId: tenant.id,
          telegramBotId,
          botUsername,
          botName,
          encryptedToken: encryptSecret(data.botToken),
          tokenHint: maskBotToken(data.botToken),
          status: isVerifiedLive ? 'ACTIVE' : 'SETUP_PENDING',
          webhookUrl,
          encryptedWebhookSecret: encryptSecret(webhookSecret),
          webhookSecretHash: sha256Hex(webhookSecret),
          webhookActive: false,
          isVerifiedLive,
          lastError,
        })
        .returning();

      await tx.insert(tenantSettings).values({
        tenantId: tenant.id,
        marketplaceTitle: tenant.name,
        ownerName: data.clientName,
        ownerUsername: data.login,
        ownerContactUrl: `https://t.me/${botUsername}`,
      });

      const [adminUser] = await tx
        .insert(adminUsers)
        .values({
          login: normalizedLogin,
          fullName: data.clientName,
          passwordHash,
          role: 'CLIENT_ADMIN',
          status: 'ACTIVE',
          mustChangePassword: data.mustChangePassword,
          email: data.email || null,
          phone: data.phone || null,
          telegramAdminId: data.telegramAdminId,
          notes: data.notes || null,
        })
        .returning();

      if (!adminUser) throw new Error('Client Admin yaratilmadi');

      await tx.insert(tenantMemberships).values({
        userId: adminUser.id,
        tenantId: tenant.id,
        role: 'CLIENT_ADMIN',
        status: 'ACTIVE',
      });

      return { tenant, bot, adminUser, webhookUrl };
    });

    await createDefaultPricingTiers(created.tenant.id);

    // 5. Register live webhook if bot verified via Telegram API
    if (isVerifiedLive && created.bot) {
      const previewOnly = isPreviewOnlyHost(created.webhookUrl);
      const wh = await telegramSetWebhook(data.botToken, created.webhookUrl, webhookSecret);
      const previewWarning = previewOnly
        ? 'Diqqat: webhook preview (ais-dev/http) manziliga ulandi. Telegram bu manzilga 302 redirect sababli kira olmaydi — ilovani Publish qiling va published domendan webhookni qayta ulang.'
        : null;
      webhookActive = Boolean(wh.ok && !previewOnly);
      lastError = wh.error || previewWarning;
      await db
        .update(telegramBots)
        .set({ webhookActive, lastError, updatedAt: new Date() })
        .where(eq(telegramBots.id, created.bot.id));

      // Sync Telegram Menu Button ("Ilovani ochish") → tenant User WebApp (independent of webhook result)
      const menuResult = await TelegramMenuButtonService.syncMenuButton(created.bot.id, {
        reqBase: getRequestBaseUrl(req),
        writeLog: true,
      });

      await db.insert(webhookLogs).values({
        tenantId: created.tenant.id,
        botId: created.bot.id,
        eventType: 'setWebhook',
        statusCode: wh.ok && !previewOnly ? 200 : previewOnly ? 422 : 502,
        payloadSummary: wh.ok
          ? previewWarning || `Webhook ulandi: @${botUsername} → ${created.webhookUrl}`
          : `Webhook ulanmadi: ${wh.error}`,
        error: lastError,
      });
    }

    await db.insert(authAuditLogs).values({
      userId: req.auth!.userId,
      tenantId: created.tenant.id,
      loginAttempted: normalizedLogin,
      action: 'CLIENT_CREATED',
      details: `Yangi tenant va bot (@${botUsername}) yaratildi.`,
    });

    broadcastToSuperAdmin('tenant:updated', { action: 'created', tenantId: created.tenant.id });

    res.status(201).json({
      tenant: created.tenant,
      bot: created.bot
        ? {
            id: created.bot.id,
            botName: created.bot.botName,
            botUsername: created.bot.botUsername,
            tokenHint: created.bot.tokenHint,
            webhookUrl: created.webhookUrl,
            webhookActive,
            isVerifiedLive,
            status: created.bot.status,
            lastError,
          }
        : null,
      admin: {
        id: created.adminUser.id,
        login: created.adminUser.login,
        fullName: created.adminUser.fullName,
        mustChangePassword: created.adminUser.mustChangePassword,
      },
    });
  } catch (error) {
    console.error('Create client error:', error);
    res.status(500).json({ error: 'Yangi tenant va botni yaratishda xatolik yuz berdi.' });
  }
});

// Edit tenant/client
router.put('/clients/:clientId', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['clientId']);
  const parsed = updateClientSchema.safeParse(req.body);
  if (!Number.isInteger(tenantId) || !parsed.success) {
    res.status(400).json({ error: 'Ma’lumotlar noto‘g‘ri.' });
    return;
  }
  const d = parsed.data;
  try {
    const [existing] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Tenant topilmadi.' });
      return;
    }
    const [updated] = await db
      .update(tenants)
      .set({
        clientName: d.clientName ?? existing.clientName,
        name: d.tenantName ?? existing.name,
        clientTelegramId: d.telegramAdminId ?? existing.clientTelegramId,
        clientPhone: d.phone !== undefined ? d.phone : existing.clientPhone,
        clientEmail: d.email !== undefined ? d.email : existing.clientEmail,
        plan: d.plan ?? existing.plan,
        notes: d.notes !== undefined ? d.notes : existing.notes,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenantId))
      .returning();

    if (d.subscriptionEnd) {
      const [sub] = await db
        .select()
        .from(tenantSubscriptions)
        .where(eq(tenantSubscriptions.tenantId, tenantId))
        .orderBy(desc(tenantSubscriptions.endsAt))
        .limit(1);
      if (sub) {
        await db
          .update(tenantSubscriptions)
          .set({ endsAt: new Date(d.subscriptionEnd), plan: d.plan ?? sub.plan, status: 'ACTIVE' })
          .where(eq(tenantSubscriptions.id, sub.id));
      }
    }

    broadcastToSuperAdmin('tenant:updated', { action: 'updated', tenantId });
    res.json({ tenant: updated });
  } catch (error) {
    console.error('Update client error:', error);
    res.status(500).json({ error: 'Tenantni yangilab bo‘lmadi.' });
  }
});

// Reset Client Admin password (revokes all old sessions)
router.post('/clients/:clientId/reset-password', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['clientId']);
  const schema = z.object({
    newPassword: z.string().min(8, 'Parol kamida 8 ta belgi bo‘lsin').max(128),
    mustChangePassword: z.boolean().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(tenantId) || !parsed.success) {
    res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Parol noto‘g‘ri.' });
    return;
  }

  const pwdCheck = validatePasswordByPolicy(parsed.data.newPassword);
  if (!pwdCheck.ok) {
    res.status(400).json({ error: pwdCheck.error });
    return;
  }

  try {
    const [membership] = await db
      .select()
      .from(tenantMemberships)
      .where(eq(tenantMemberships.tenantId, tenantId))
      .limit(1);
    if (!membership) {
      res.status(404).json({ error: 'Ushbu tenantga biriktirilgan Client Admin topilmadi.' });
      return;
    }

    const newHash = hashPassword(parsed.data.newPassword);
    await db
      .update(adminUsers)
      .set({
        passwordHash: newHash,
        mustChangePassword: parsed.data.mustChangePassword,
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(adminUsers.id, membership.userId));

    // Revoke all active sessions for that Client Admin
    await db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(eq(authSessions.userId, membership.userId));

    await db.insert(authAuditLogs).values({
      userId: req.auth!.userId,
      tenantId,
      action: 'PASSWORD_RESET_BY_SUPER_ADMIN',
      details: `Client Admin (user_id=${membership.userId}) paroli reset qilindi va barcha sessiyalar yopildi.`,
    });

    res.json({ ok: true, message: 'Parol yangilandi va barcha eski sessiyalar bekor qilindi.' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ error: 'Parolni reset qilishda xatolik.' });
  }
});

// Block / Unblock Client Admin independently from tenant bot
router.post('/clients/:clientId/block', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['clientId']);
  try {
    const [membership] = await db
      .select()
      .from(tenantMemberships)
      .where(eq(tenantMemberships.tenantId, tenantId))
      .limit(1);
    if (!membership) {
      res.status(404).json({ error: 'Client Admin topilmadi.' });
      return;
    }
    await db
      .update(adminUsers)
      .set({ status: 'BLOCKED', updatedAt: new Date() })
      .where(eq(adminUsers.id, membership.userId));
    await db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(eq(authSessions.userId, membership.userId));
    await db.insert(authAuditLogs).values({
      userId: req.auth!.userId,
      tenantId,
      action: 'CLIENT_ADMIN_BLOCKED',
      details: 'Client Admin akkaunti bloklandi (bot tokeni saqlanib qoldi).',
    });
    res.json({ ok: true });
  } catch (error) {
    console.error('Block client error:', error);
    res.status(500).json({ error: 'Akkauntni bloklab bo‘lmadi.' });
  }
});

router.post('/clients/:clientId/unblock', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['clientId']);
  try {
    const [membership] = await db
      .select()
      .from(tenantMemberships)
      .where(eq(tenantMemberships.tenantId, tenantId))
      .limit(1);
    if (!membership) {
      res.status(404).json({ error: 'Client Admin topilmadi.' });
      return;
    }
    await db
      .update(adminUsers)
      .set({ status: 'ACTIVE', failedLoginAttempts: 0, lockedUntil: null, updatedAt: new Date() })
      .where(eq(adminUsers.id, membership.userId));
    await db.insert(authAuditLogs).values({
      userId: req.auth!.userId,
      tenantId,
      action: 'CLIENT_ADMIN_UNBLOCKED',
      details: 'Client Admin akkaunti qayta faollashtirildi.',
    });
    res.json({ ok: true });
  } catch (error) {
    console.error('Unblock client error:', error);
    res.status(500).json({ error: 'Akkauntni faollashtirib bo‘lmadi.' });
  }
});

// Change tenant & bot status independently
router.post('/tenants/:tenantId/status', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['tenantId']);
  const schema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'BLOCKED', 'EXPIRED']) });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(tenantId) || !parsed.success) {
    res.status(400).json({ error: 'Holat noto‘g‘ri.' });
    return;
  }
  try {
    await db
      .update(tenants)
      .set({ status: parsed.data.status, updatedAt: new Date() })
      .where(eq(tenants.id, tenantId));
    await db
      .update(telegramBots)
      .set({ status: parsed.data.status, updatedAt: new Date() })
      .where(eq(telegramBots.tenantId, tenantId));
    broadcastToSuperAdmin('tenant:updated', { tenantId, status: parsed.data.status });
    broadcastToTenant(tenantId, 'tenant:status', { status: parsed.data.status });
    res.json({ ok: true });
  } catch (error) {
    console.error('Tenant status error:', error);
    res.status(500).json({ error: 'Tenant holatini yangilab bo‘lmadi.' });
  }
});

// Renew subscription
router.post('/tenants/:tenantId/renew', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['tenantId']);
  const schema = z.object({ days: z.number().int().min(1).max(365) });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(tenantId) || !parsed.success) {
    res.status(400).json({ error: 'Kunlar soni noto‘g‘ri.' });
    return;
  }
  try {
    const [latest] = await db
      .select()
      .from(tenantSubscriptions)
      .where(eq(tenantSubscriptions.tenantId, tenantId))
      .orderBy(desc(tenantSubscriptions.endsAt))
      .limit(1);
    const baseTime = latest && latest.endsAt.getTime() > Date.now() ? latest.endsAt.getTime() : Date.now();
    const nextEnd = new Date(baseTime + parsed.data.days * 86400_000);
    if (latest) {
      await db
        .update(tenantSubscriptions)
        .set({ endsAt: nextEnd, status: 'ACTIVE' })
        .where(eq(tenantSubscriptions.id, latest.id));
    } else {
      await db.insert(tenantSubscriptions).values({
        tenantId,
        plan: 'PRO',
        startsAt: new Date(),
        endsAt: nextEnd,
        status: 'ACTIVE',
      });
    }
    await db
      .update(tenants)
      .set({ status: 'ACTIVE', updatedAt: new Date() })
      .where(eq(tenants.id, tenantId));
    await db
      .update(telegramBots)
      .set({ status: 'ACTIVE', updatedAt: new Date() })
      .where(eq(telegramBots.tenantId, tenantId));
    res.json({ ok: true, endsAt: nextEnd });
  } catch (error) {
    console.error('Renew error:', error);
    res.status(500).json({ error: 'Obunani uzaytirib bo‘lmadi.' });
  }
});

// Reconnect Telegram webhook (also refreshes bot info & auto-upgrades stale preview URLs)
router.post('/tenants/:tenantId/reconnect-webhook', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['tenantId']);
  try {
    const [bot] = await db
      .select()
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenantId))
      .limit(1);
    if (!bot) {
      res.status(404).json({ error: 'Bot topilmadi.' });
      return;
    }
    const token = decryptSecret(bot.encryptedToken);
    if (!isValidBotTokenFormat(token)) {
      res.status(400).json({ error: 'Bu botda haqiqiy Telegram token kiritilmagan.' });
      return;
    }

    // 1. Re-verify bot identity (fixes stale username if bot was renamed in BotFather)
    const me = await telegramGetMe(token);
    if (!me.ok || !me.id || !me.username) {
      const errMsg = `Telegram getMe xatosi: ${me.error || 'Token yaroqsiz yoki bekor qilingan.'}`;
      await db
        .update(telegramBots)
        .set({ webhookActive: false, isVerifiedLive: false, lastError: errMsg, updatedAt: new Date() })
        .where(eq(telegramBots.id, bot.id));
      res.status(400).json({ ok: false, error: errMsg });
      return;
    }

    // 2. Pick canonical public HTTPS webhook URL instead of blindly reusing stale ais-dev preview URL
    const configuredBase = getPublicBaseUrl();
    const reqBase = getRequestBaseUrl(req);
    let targetUrl = bot.webhookUrl;
    if (configuredBase && !isPreviewOnlyHost(configuredBase)) {
      targetUrl = `${configuredBase}/api/v1/webhooks/telegram/${bot.tenantId}`;
    } else if (isPreviewOnlyHost(bot.webhookUrl) && reqBase && !isPreviewOnlyHost(reqBase)) {
      targetUrl = `${reqBase}/api/v1/webhooks/telegram/${bot.tenantId}`;
    } else if (!targetUrl && reqBase) {
      targetUrl = `${reqBase}/api/v1/webhooks/telegram/${bot.tenantId}`;
    }

    const previewOnly = isPreviewOnlyHost(targetUrl);
    const previewWarning = previewOnly
      ? 'Webhook preview (ais-dev/http) manziliga qaragan. Telegram 302 redirect sababli bu manzilga xabar yubora olmaydi. Tizim sozlamalarida haqiqiy HTTPS domenni kiriting yoki ilovani Publish qilib, published domendan qayta ulang.'
      : null;

    const secret = decryptSecret(bot.encryptedWebhookSecret);
    const result = await telegramSetWebhook(token, targetUrl, secret);
    const info = await telegramGetWebhookInfo(token);

    const lastError =
      result.error ||
      info.lastErrorMessage ||
      previewWarning ||
      null;
    const isActuallyActive = Boolean(result.ok && info.url && !info.lastErrorMessage && !previewOnly);

    await db
      .update(telegramBots)
      .set({
        telegramBotId: me.id,
        botUsername: me.username,
        botName: me.firstName || bot.botName,
        isVerifiedLive: true,
        lastVerifiedAt: new Date(),
        webhookUrl: targetUrl,
        webhookActive: isActuallyActive,
        lastError,
        updatedAt: new Date(),
      })
      .where(eq(telegramBots.id, bot.id));

    const menuResult = await TelegramMenuButtonService.syncMenuButton(bot.id, {
      reqBase,
      explicitText: bot.menuButtonText,
      writeLog: true,
    });

    await db.insert(webhookLogs).values({
      tenantId,
      botId: bot.id,
      eventType: 'reconnectWebhook',
      statusCode: isActuallyActive ? 200 : previewOnly ? 422 : 502,
      payloadSummary: isActuallyActive
        ? `Webhook qayta ulandi: @${me.username} → ${targetUrl}`
        : `Webhook muammosi: ${lastError || 'noma’lum'}`,
      error: lastError,
    });

    res.json({
      ok: isActuallyActive,
      webhookUrl: targetUrl,
      botUsername: me.username,
      pendingUpdateCount: info.pendingUpdateCount ?? 0,
      isPreviewHostWarning: previewOnly,
      menuButton: menuResult,
      error: lastError || undefined,
      info,
    });
  } catch (error) {
    console.error('Reconnect webhook error:', error);
    res.status(500).json({ error: 'Webhookni qayta ulab bo‘lmadi.' });
  }
});

// Delete tenant
router.delete('/tenants/:tenantId', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['tenantId']);
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    res.status(400).json({ error: 'Tenant ID noto‘g‘ri.' });
    return;
  }
  try {
    await db.delete(tenants).where(eq(tenants.id, tenantId));
    broadcastToSuperAdmin('tenant:updated', { action: 'deleted', tenantId });
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete tenant error:', error);
    res.status(500).json({ error: 'Tenantni o‘chirib bo‘lmadi.' });
  }
});

function reqIp(req: AuthedRequest): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string') return xff.split(',')[0]?.trim() || 'unknown';
  return req.socket.remoteAddress || 'unknown';
}

// ==================== SYSTEM SETTINGS (100% DB-DRIVEN) ====================
router.get('/settings', async (_req, res) => {
  try {
    await ensureSystemSettingsSeeded();
    const settingRows = await db.select().from(systemSettings).orderBy(systemSettings.category, systemSettings.settingKey);
    const botRows = await db.select().from(telegramBots).orderBy(desc(telegramBots.createdAt));
    const tenantRows = await db.select({ id: tenants.id, name: tenants.name, slug: tenants.slug, status: tenants.status }).from(tenants);
    const integrationRows = await db
      .select()
      .from(integrationSettings)
      .where(isNull(integrationSettings.tenantId))
      .orderBy(integrationSettings.id);
    const auditRows = await db
      .select()
      .from(configurationAuditLogs)
      .orderBy(desc(configurationAuditLogs.createdAt))
      .limit(50);
    const versionRows = await db
      .select()
      .from(configurationVersions)
      .orderBy(desc(configurationVersions.createdAt))
      .limit(30);
    const bootstrap = await getBootstrapState();
    const runtime = getRuntimeConfig();

    const formattedSettings = settingRows.map((r) => {
      const isStorageBotToken = r.settingKey === 'platform.media_storage_bot_token';
      const isSet = Boolean(r.settingValue);
      return {
        key: r.settingKey,
        category: r.category,
        valueType: r.valueType,
        isSensitive: r.isSensitive,
        description: r.description,
        value: isStorageBotToken
          ? ''
          : r.isSensitive
            ? maskConfigValue(r.settingKey, isSet ? 'configured' : '', true)
            : r.settingValue,
        isSet,
        configured: isSet,
        updatedAt: r.updatedAt,
      };
    });

    const formattedBots = botRows.map((b) => {
      const tenant = tenantRows.find((t) => t.id === b.tenantId);
      return {
        id: b.id,
        tenantId: b.tenantId,
        tenantName: tenant?.name || `Tenant #${b.tenantId}`,
        tenantSlug: tenant?.slug || '',
        tenantStatus: tenant?.status || 'UNKNOWN',
        telegramBotId: b.telegramBotId,
        botUsername: b.botUsername,
        botName: b.botName,
        tokenHint: b.tokenHint || maskBotToken('000000:XXXX'),
        status: b.status,
        webhookUrl: b.webhookUrl,
        webhookActive: b.webhookActive,
        isVerifiedLive: b.isVerifiedLive,
        webappUrl: b.webappUrl || '',
        menuButtonType: b.menuButtonType || 'web_app',
        menuButtonText: b.menuButtonText || DEFAULT_MENU_BUTTON_TEXT,
        menuButtonStatus: b.menuButtonStatus || 'NOT_CONFIGURED',
        menuButtonActive: b.menuButtonActive,
        menuButtonConfigVersion: b.menuButtonConfigVersion ?? 1,
        menuButtonSyncedAt: b.menuButtonSyncedAt,
        menuButtonError: b.menuButtonError,
        lastWebhookAt: b.lastWebhookAt,
        lastVerifiedAt: b.lastVerifiedAt,
        lastError: b.lastError,
        updatedAt: b.updatedAt,
      };
    });

    const formattedIntegrations = integrationRows.map((row) => {
      const creds = parseDecryptedCredentials(row.encryptedCredentials);
      const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as {
        merchantId?: string;
        callbackUrl?: string;
        verifyPath?: string;
      };
      return {
        id: row.id,
        integrationType: row.integrationType,
        baseUrl: row.baseUrl,
        apiKeyMasked: creds.apiKey ? maskApiKey(creds.apiKey) : '',
        apiKeySet: Boolean(creds.apiKey),
        apiSecretMasked: maskAlwaysHidden(Boolean(creds.apiSecret)),
        apiSecretSet: Boolean(creds.apiSecret),
        isConfigured: Boolean(row.baseUrl && creds.apiKey),
        merchantId: meta.merchantId || '',
        callbackUrl: meta.callbackUrl || '',
        verifyPath: meta.verifyPath || '/transactions/verify',
        isEnabled: row.isEnabled,
        connectionStatus: row.connectionStatus,
        lastVerifiedAt: row.lastVerifiedAt,
        lastError: row.lastError,
        updatedAt: row.updatedAt,
      };
    });

    res.json({
      settings: formattedSettings,
      definitions: SETTING_DEFINITIONS,
      bots: formattedBots,
      integrations: formattedIntegrations,
      auditLogs: auditRows,
      versions: versionRows,
      hamyonStatus: getHamyonConfigStatus(),
      publicBaseUrl: getPublicBaseUrl(),
      telegramApiBase: getTelegramApiBase(),
      runtimeVersion: runtime.version,
      runtimeLoadedAt: runtime.loadedAt,
      bootstrapStatus: bootstrap.setupStatus,
      sslStatus: 'ACTIVE',
    });
  } catch (error) {
    console.error('Super admin settings error:', error);
    res.status(500).json({ error: 'Tizim sozlamalarini yuklab bo‘lmadi.' });
  }
});

// Batch atomic settings update (blank sensitive values NEVER wipe existing secrets)
router.put('/settings', async (req: AuthedRequest, res) => {
  const batchSchema = z.object({
    settings: z
      .array(
        z.object({
          key: z.string().trim().min(2).max(80),
          value: z.string().max(1000),
        }),
      )
      .min(1)
      .max(50),
  });

  const parsed = batchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Konfiguratsiya qiymatlari noto‘g‘ri.' });
    return;
  }

  const ip = reqIp(req);

  try {
    await ensureSystemSettingsSeeded();

    // Validate all keys before opening DB transaction
    const validated: Array<{
      key: string;
      normalized: string;
      category: string;
      valueType: SettingValueType;
      isSensitive: boolean;
      description: string;
    }> = [];

    for (const item of parsed.data.settings) {
      const def = getSettingDefinition(item.key);
      if (!def) {
        res.status(400).json({ error: `Noma’lum sozlama kaliti: ${item.key}` });
        return;
      }
      if (item.key.endsWith('_domain') && item.value.trim() && !isValidDomainFormat(item.value)) {
        res.status(400).json({ error: `Domen formati noto‘g‘ri (${item.key}).` });
        return;
      }
      // Blank sensitive input never overwrites existing secret
      if (def.isSensitive && !item.value.trim()) {
        continue;
      }
      const check = validateSettingValue(def.valueType, item.value, def);
      if (!check.ok) {
        res.status(400).json({ error: `${def.description}: ${check.error}` });
        return;
      }
      validated.push({
        key: def.key,
        normalized: check.normalized,
        category: def.category,
        valueType: def.valueType,
        isSensitive: def.isSensitive,
        description: def.description,
      });
    }

    if (validated.length === 0) {
      res.json({ ok: true, updatedCount: 0, message: 'O‘zgarishlar aniqlanmadi.' });
      return;
    }

    const snapshotMasked: Record<string, string> = {};
    const changedKeys: string[] = [];

    await db.transaction(async (tx) => {
      for (const item of validated) {
        const [existing] = await tx
          .select()
          .from(systemSettings)
          .where(eq(systemSettings.settingKey, item.key))
          .limit(1);

        const prevVal = existing?.settingValue ?? '';
        const valueToStore = item.isSensitive ? encryptSecret(item.normalized) : item.normalized;
        const oldMasked = item.isSensitive
          ? maskConfigValue(item.key, prevVal ? 'configured' : '', true)
          : prevVal;
        const newMasked = item.isSensitive
          ? maskConfigValue(item.key, item.normalized, true)
          : item.normalized;

        snapshotMasked[item.key] = newMasked;

        await tx
          .insert(systemSettings)
          .values({
            settingKey: item.key,
            category: item.category,
            settingValue: valueToStore,
            valueType: item.valueType,
            isSensitive: item.isSensitive,
            description: item.description,
            updatedBy: req.auth!.userId,
          })
          .onConflictDoUpdate({
            target: systemSettings.settingKey,
            set: {
              settingValue: valueToStore,
              updatedBy: req.auth!.userId,
              updatedAt: new Date(),
            },
          });

        if (prevVal !== valueToStore) {
          changedKeys.push(item.key);
          await tx.insert(configurationAuditLogs).values({
            actorId: req.auth!.userId,
            settingKey: item.key,
            scopeType: 'GLOBAL',
            scopeId: 'global',
            action: 'SETTING_UPDATED',
            oldValueMasked: oldMasked,
            newValueMasked: newMasked,
            ipAddress: ip,
          });
        }
      }
    });

    const version = await bumpConfigVersion({
      scopeType: 'GLOBAL',
      scopeId: 'global',
      changedBy: req.auth!.userId,
      snapshotMasked,
    });
    await notifyConfigChanged('GLOBAL', 'global');
    broadcastToSuperAdmin('config:updated', { scopeType: 'GLOBAL', version, changedKeys });

    res.json({
      ok: true,
      updatedCount: changedKeys.length,
      changedKeys,
      version,
      message: 'Sozlamalar muvaffaqiyatli saqlandi va server restartisiz kuchga kirdi.',
    });
  } catch (error) {
    console.error('Save system settings error:', error);
    res.status(500).json({ error: 'Sozlamalarni saqlab bo‘lmadi.' });
  }
});

router.get('/settings/:key', async (req, res) => {
  const key = req.params['key'] || '';
  try {
    const [row] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, key))
      .limit(1);
    if (!row) {
      res.status(404).json({ error: 'Sozlama topilmadi.' });
      return;
    }
    const isStorageBotToken = row.settingKey === 'platform.media_storage_bot_token';
    const isSet = Boolean(row.settingValue);
    res.json({
      setting: {
        key: row.settingKey,
        category: row.category,
        valueType: row.valueType,
        isSensitive: row.isSensitive,
        description: row.description,
        value: isStorageBotToken
          ? ''
          : row.isSensitive
            ? maskConfigValue(row.settingKey, isSet ? 'configured' : '', true)
            : row.settingValue,
        isSet,
        configured: isSet,
        updatedAt: row.updatedAt,
      },
    });
  } catch (error) {
    console.error('Get single setting error:', error);
    res.status(500).json({ error: 'Sozlamani yuklab bo‘lmadi.' });
  }
});

router.put('/settings/:key', async (req: AuthedRequest, res) => {
  const key = req.params['key'] || '';
  const parsed = z.object({ value: z.string().max(1000) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Qiymat noto‘g‘ri.' });
    return;
  }
  const def = getSettingDefinition(key);
  if (!def) {
    res.status(400).json({ error: `Noma’lum sozlama kaliti: ${key}` });
    return;
  }
  if (def.isSensitive && !parsed.data.value.trim()) {
    res.status(400).json({ error: 'Maxfiy qiymatni o‘zgartirish uchun yangi qiymat kiriting.' });
    return;
  }
  if (key.endsWith('_domain') && parsed.data.value.trim() && !isValidDomainFormat(parsed.data.value)) {
    res.status(400).json({ error: 'Domen formati noto‘g‘ri.' });
    return;
  }
  const check = validateSettingValue(def.valueType, parsed.data.value, def);
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }

  try {
    const [existing] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, key))
      .limit(1);
    const stored = def.isSensitive ? encryptSecret(check.normalized) : check.normalized;
    await db
      .insert(systemSettings)
      .values({
        settingKey: def.key,
        category: def.category,
        settingValue: stored,
        valueType: def.valueType,
        isSensitive: def.isSensitive,
        description: def.description,
        updatedBy: req.auth!.userId,
      })
      .onConflictDoUpdate({
        target: systemSettings.settingKey,
        set: { settingValue: stored, updatedBy: req.auth!.userId, updatedAt: new Date() },
      });

    await recordConfigAudit({
      actorId: req.auth!.userId,
      settingKey: def.key,
      scopeType: 'GLOBAL',
      scopeId: 'global',
      action: 'SETTING_UPDATED',
      oldValueMasked: def.isSensitive ? maskAlwaysHidden(Boolean(existing?.settingValue)) : (existing?.settingValue || ''),
      newValueMasked: def.isSensitive ? maskConfigValue(def.key, check.normalized, true) : check.normalized,
      ipAddress: reqIp(req),
    });
    const version = await bumpConfigVersion({
      scopeType: 'GLOBAL',
      scopeId: 'global',
      changedBy: req.auth!.userId,
      snapshotMasked: {
        [def.key]: def.isSensitive ? maskConfigValue(def.key, check.normalized, true) : check.normalized,
      },
    });
    await notifyConfigChanged('GLOBAL', 'global');
    res.json({ ok: true, key: def.key, version, configured: def.isSensitive ? true : undefined });
  } catch (error) {
    console.error('Update single setting error:', error);
    res.status(500).json({ error: 'Sozlamani saqlab bo‘lmadi.' });
  }
});

// Explicit Super Admin clear endpoint for clearable sensitive platform settings
router.delete('/settings/:key', async (req: AuthedRequest, res) => {
  const key = req.params['key'] || '';
  if (key !== 'platform.media_storage_bot_token') {
    res.status(400).json({ error: 'Ushbu sozlamani o‘chirishga ruxsat berilmagan.' });
    return;
  }
  const def = getSettingDefinition(key);
  if (!def) {
    res.status(404).json({ error: 'Sozlama topilmadi.' });
    return;
  }

  try {
    const [existing] = await db
      .select({ settingValue: systemSettings.settingValue })
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, def.key))
      .limit(1);

    await db
      .insert(systemSettings)
      .values({
        settingKey: def.key,
        category: def.category,
        settingValue: '',
        valueType: def.valueType,
        isSensitive: def.isSensitive,
        description: def.description,
        updatedBy: req.auth!.userId,
      })
      .onConflictDoUpdate({
        target: systemSettings.settingKey,
        set: { settingValue: '', updatedBy: req.auth!.userId, updatedAt: new Date() },
      });

    await recordConfigAudit({
      actorId: req.auth!.userId,
      settingKey: def.key,
      scopeType: 'GLOBAL',
      scopeId: 'global',
      action: 'SETTING_CLEARED',
      oldValueMasked: maskAlwaysHidden(Boolean(existing?.settingValue)),
      newValueMasked: '',
      ipAddress: reqIp(req),
    });
    const version = await bumpConfigVersion({
      scopeType: 'GLOBAL',
      scopeId: 'global',
      changedBy: req.auth!.userId,
      snapshotMasked: { [def.key]: '' },
    });
    await notifyConfigChanged('GLOBAL', 'global');
    broadcastToSuperAdmin('config:updated', { scopeType: 'GLOBAL', version, changedKeys: [def.key] });

    res.json({
      ok: true,
      key: def.key,
      version,
      configured: false,
      message: 'Media saqlash bot tokeni o‘chirildi. Endi tenant bot tokeni fallback sifatida ishlatiladi.',
    });
  } catch (error) {
    console.error('Clear sensitive setting error:', error);
    res.status(500).json({ error: 'Sozlamani o‘chirib bo‘lmadi.' });
  }
});

router.post('/settings/test-connection', async (req, res) => {
  const parsed = z.object({ target: z.enum(['database', 'telegram', 'hamyon']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Tekshiruv nishoni noto‘g‘ri.' });
    return;
  }
  const target = parsed.data.target;
  try {
    if (target === 'database') {
      const ok = await checkDatabaseHealth();
      res.json({
        ok,
        target,
        message: ok ? 'PostgreSQL ulanishi faol.' : 'Ma’lumotlar bazasi javob bermayapti.',
      });
      return;
    }
    if (target === 'hamyon') {
      res.json({
        ok: false,
        target,
        status: 'GLOBAL_DISABLED',
        message: 'Global Hamyon API faolsizlantirilgan. Har bir tenant sozlamasini alohida tekshiring.',
      });
      return;
    }
    // Telegram API base reachability check
    const apiBase = getTelegramApiBase();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(`${apiBase}/`, { method: 'GET', signal: controller.signal });
      res.json({
        ok: resp.status < 500,
        target,
        apiBase,
        message: `Telegram API (${apiBase}) bilan aloqa mavjud (HTTP ${resp.status}).`,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch {
    res.json({
      ok: false,
      target,
      message: `${target} bilan bog‘lanib bo‘lmadi.`,
    });
  }
});

// ==================== TELEGRAM BOT CONFIG (SINGLE SOURCE: telegram_bots) ====================
router.post('/bots/:botId/verify-token', async (req: AuthedRequest, res) => {
  const botId = Number(req.params['botId']);
  const optionalToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!Number.isInteger(botId) || botId <= 0) {
    res.status(400).json({ error: 'Bot ID noto‘g‘ri.' });
    return;
  }
  try {
    const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.id, botId)).limit(1);
    if (!bot) {
      res.status(404).json({ error: 'Bot topilmadi.' });
      return;
    }
    const token = optionalToken || decryptSecret(bot.encryptedToken);
    if (!isValidBotTokenFormat(token)) {
      res.status(400).json({ error: 'Bot token formati noto‘g‘ri (namuna: 123456789:AAH...).' });
      return;
    }
    const me = await telegramGetMe(token);
    if (!me.ok) {
      await db
        .update(telegramBots)
        .set({ lastError: me.error || 'Token tasdiqlanmadi.', updatedAt: new Date() })
        .where(eq(telegramBots.id, bot.id));
      res.status(400).json({ ok: false, error: me.error || 'Telegram tokeni yaroqsiz.' });
      return;
    }

    if (!optionalToken) {
      await db
        .update(telegramBots)
        .set({
          botUsername: me.username || bot.botUsername,
          botName: me.firstName || bot.botName,
          telegramBotId: me.id || bot.telegramBotId,
          isVerifiedLive: true,
          lastVerifiedAt: new Date(),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(telegramBots.id, bot.id));
    }

    res.json({
      ok: true,
      botInfo: { id: me.id, username: me.username, firstName: me.firstName },
      message: `Bot tasdiqlandi: @${me.username}`,
    });
  } catch (error) {
    console.error('Verify bot token error:', error);
    res.status(500).json({ error: 'Bot tokenini tekshirib bo‘lmadi.' });
  }
});

// Dedicated Replace Secret endpoint for bot token
router.put('/bots/:botId/token', async (req: AuthedRequest, res) => {
  const botId = Number(req.params['botId']);
  const parsed = z.object({ token: z.string().trim().min(10, 'Yangi bot tokenini kiriting.') }).safeParse(req.body);
  if (!Number.isInteger(botId) || botId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Token noto‘g‘ri.' });
    return;
  }
  if (!isValidBotTokenFormat(parsed.data.token)) {
    res.status(400).json({ error: 'Bot token formati noto‘g‘ri (namuna: 123456789:AAH...).' });
    return;
  }
  try {
    const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.id, botId)).limit(1);
    if (!bot) {
      res.status(404).json({ error: 'Bot topilmadi.' });
      return;
    }
    const me = await telegramGetMe(parsed.data.token);
    if (!me.ok || !me.id || !me.username) {
      res.status(400).json({ error: `Telegram getMe xatosi: ${me.error || 'Token yaroqsiz.'}` });
      return;
    }

    const oldHint = bot.tokenHint;
    const newHint = maskBotToken(parsed.data.token);
    const configuredBase = getPublicBaseUrl();
    const reqBase = getRequestBaseUrl(req);
    const targetUrl =
      configuredBase && !isPreviewOnlyHost(configuredBase)
        ? `${configuredBase}/api/v1/webhooks/telegram/${bot.tenantId}`
        : !isPreviewOnlyHost(bot.webhookUrl)
          ? bot.webhookUrl
          : reqBase
            ? `${reqBase}/api/v1/webhooks/telegram/${bot.tenantId}`
            : bot.webhookUrl;
    const secret = decryptSecret(bot.encryptedWebhookSecret);
    const wh = targetUrl ? await telegramSetWebhook(parsed.data.token, targetUrl, secret) : { ok: false, error: 'Webhook URL belgilanmagan.' };
    const previewOnly = isPreviewOnlyHost(targetUrl);
    const whError = wh.error || (previewOnly ? 'Diqqat: webhook preview (ais-dev/http) manziliga qaragan — ilovani Publish qiling.' : null);

    await db
      .update(telegramBots)
      .set({
        encryptedToken: encryptSecret(parsed.data.token),
        tokenHint: newHint,
        telegramBotId: me.id,
        botUsername: me.username,
        botName: me.firstName || bot.botName,
        webhookUrl: targetUrl,
        webhookActive: Boolean(wh.ok && !previewOnly),
        isVerifiedLive: true,
        lastVerifiedAt: new Date(),
        lastError: whError,
        updatedAt: new Date(),
      })
      .where(eq(telegramBots.id, bot.id));

    const menuResult = await TelegramMenuButtonService.syncMenuButton(bot.id, {
      reqBase,
      explicitText: bot.menuButtonText,
      writeLog: true,
    });

    await recordConfigAudit({
      actorId: req.auth!.userId,
      settingKey: 'telegram.bot_token',
      scopeType: 'BOT',
      scopeId: bot.id,
      action: 'BOT_TOKEN_REPLACED',
      oldValueMasked: oldHint,
      newValueMasked: newHint,
      ipAddress: reqIp(req),
    });
    await bumpConfigVersion({
      scopeType: 'BOT',
      scopeId: bot.id,
      changedBy: req.auth!.userId,
      snapshotMasked: { botUsername: me.username, tokenHint: newHint },
    });
    await notifyConfigChanged('BOT', bot.id);

    res.json({
      ok: true,
      botUsername: me.username,
      tokenHint: newHint,
      webhookUrl: targetUrl,
      webhookActive: Boolean(wh.ok && !previewOnly),
      webhookError: whError,
      menuButton: menuResult,
      message: whError
        ? `Token yangilandi (@${me.username}), lekin webhook ogohlantirishi bor: ${whError}`
        : `Bot tokeni yangilandi, webhook va Menu Button ulandi (@${me.username}).`,
    });
  } catch (error) {
    console.error('Replace bot token error:', error);
    res.status(500).json({ error: 'Bot tokenini almashtirib bo‘lmadi.' });
  }
});

router.put('/bots/:botId/webhook', async (req: AuthedRequest, res) => {
  const botId = Number(req.params['botId']);
  const parsed = z
    .object({
      action: z.enum(['set', 'delete']).default('set'),
      webhookUrl: z.string().trim().max(300).optional(),
    })
    .safeParse(req.body);
  if (!Number.isInteger(botId) || botId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'So‘rov ma’lumotlari noto‘g‘ri.' });
    return;
  }

  try {
    const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.id, botId)).limit(1);
    if (!bot) {
      res.status(404).json({ error: 'Bot topilmadi.' });
      return;
    }

    const token = decryptSecret(bot.encryptedToken);
    if (!isValidBotTokenFormat(token)) {
      res.status(400).json({ error: 'Bu botda haqiqiy Telegram token ulanmagan.' });
      return;
    }

    if (parsed.data.action === 'delete') {
      const del = await telegramDeleteWebhook(token);
      await db
        .update(telegramBots)
        .set({
          webhookActive: del.ok ? false : bot.webhookActive,
          lastError: del.error || null,
          updatedAt: new Date(),
        })
        .where(eq(telegramBots.id, bot.id));
      await recordConfigAudit({
        actorId: req.auth!.userId,
        settingKey: 'telegram.webhook_url',
        scopeType: 'BOT',
        scopeId: bot.id,
        action: 'WEBHOOK_DELETED',
        oldValueMasked: bot.webhookUrl,
        newValueMasked: '',
        ipAddress: reqIp(req),
      });
      res.json({
        ok: del.ok,
        message: del.ok ? 'Webhook o‘chirildi.' : del.error || 'Webhook o‘chirishda xatolik.',
      });
      return;
    }

    const reqBase = getRequestBaseUrl(req);
    const configuredBase = getPublicBaseUrl();
    const targetUrl = (
      parsed.data.webhookUrl ||
      (configuredBase && !isPreviewOnlyHost(configuredBase)
        ? `${configuredBase}/api/v1/webhooks/telegram/${bot.tenantId}`
        : '') ||
      (!isPreviewOnlyHost(bot.webhookUrl) ? bot.webhookUrl : '') ||
      (reqBase ? `${reqBase}/api/v1/webhooks/telegram/${bot.tenantId}` : bot.webhookUrl)
    ).trim();

    try {
      const u = new URL(targetUrl);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') {
        res.status(400).json({ error: 'Webhook URL faqat https:// yoki http:// bo‘lishi kerak.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Webhook URL formati noto‘g‘ri.' });
      return;
    }

    const previewOnly = isPreviewOnlyHost(targetUrl);
    const previewWarning = previewOnly
      ? 'Diqqat: preview (ais-dev/http) manziliga Telegram kira olmaydi. Published HTTPS domendan foydalaning.'
      : null;

    const secret = decryptSecret(bot.encryptedWebhookSecret);
    const wh = await telegramSetWebhook(token, targetUrl, secret);
    const info = await telegramGetWebhookInfo(token);
    const finalError = wh.error || info.lastErrorMessage || previewWarning || null;
    const isActuallyActive = Boolean(wh.ok && info.url && !info.lastErrorMessage && !previewOnly);

    await db
      .update(telegramBots)
      .set({
        webhookUrl: targetUrl,
        webhookActive: isActuallyActive,
        lastVerifiedAt: wh.ok ? new Date() : bot.lastVerifiedAt,
        lastError: finalError,
        updatedAt: new Date(),
      })
      .where(eq(telegramBots.id, bot.id));

    await db.insert(webhookLogs).values({
      tenantId: bot.tenantId,
      botId: bot.id,
      eventType: 'setWebhook',
      statusCode: isActuallyActive ? 200 : previewOnly ? 422 : 502,
      payloadSummary: isActuallyActive
        ? `Webhook o‘rnatildi: ${targetUrl}`
        : `Xatolik: ${finalError || 'noma’lum'}`,
      error: finalError,
    });
    await recordConfigAudit({
      actorId: req.auth!.userId,
      settingKey: 'telegram.webhook_url',
      scopeType: 'BOT',
      scopeId: bot.id,
      action: 'WEBHOOK_UPDATED',
      oldValueMasked: bot.webhookUrl,
      newValueMasked: targetUrl,
      ipAddress: reqIp(req),
    });

    // Sync Menu Button independently after webhook setup (webhook status stays separate)
    const menuResult = await TelegramMenuButtonService.syncMenuButton(bot.id, {
      reqBase,
      explicitText: bot.menuButtonText,
      writeLog: true,
    });

    res.json({
      ok: isActuallyActive,
      webhookUrl: targetUrl,
      menuButton: menuResult,
      error: finalError || undefined,
      message: isActuallyActive
        ? 'Webhook muvaffaqiyatli o‘rnatildi va faol.'
        : finalError || 'Webhook o‘rnatib bo‘lmadi.',
    });
  } catch (error) {
    console.error('Update bot webhook error:', error);
    res.status(500).json({ error: 'Webhookni yangilab bo‘lmadi.' });
  }
});

router.post('/bots/:botId/webhook/verify', async (req: AuthedRequest, res) => {
  const botId = Number(req.params['botId']);
  if (!Number.isInteger(botId) || botId <= 0) {
    res.status(400).json({ error: 'Bot ID noto‘g‘ri.' });
    return;
  }
  try {
    const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.id, botId)).limit(1);
    if (!bot) {
      res.status(404).json({ error: 'Bot topilmadi.' });
      return;
    }
    const token = decryptSecret(bot.encryptedToken);
    if (!isValidBotTokenFormat(token)) {
      res.status(400).json({ error: 'Haqiqiy Telegram token ulanmagan.' });
      return;
    }
    const info = await telegramGetWebhookInfo(token);
    await db
      .update(telegramBots)
      .set({
        webhookActive: Boolean(info.ok && info.url),
        lastVerifiedAt: new Date(),
        lastError: info.lastErrorMessage || null,
        updatedAt: new Date(),
      })
      .where(eq(telegramBots.id, bot.id));
    res.json({
      ok: info.ok,
      info,
      message: info.ok
        ? info.url
          ? `Webhook faol: ${info.url}`
          : 'Webhook o‘rnatilmagan.'
        : 'Webhook holatini tekshirib bo‘lmadi.',
    });
  } catch (error) {
    console.error('Verify webhook error:', error);
    res.status(500).json({ error: 'Webhook holatini tekshirib bo‘lmadi.' });
  }
});

router.put('/bots/:botId/menu-button', async (req: AuthedRequest, res) => {
  const botId = Number(req.params['botId']);
  const parsed = z
    .object({
      webappUrl: z.string().trim().min(1, 'User WebApp URL kiriting').max(400),
      text: z.string().trim().min(1).max(64).default(DEFAULT_MENU_BUTTON_TEXT),
    })
    .safeParse(req.body);
  if (!Number.isInteger(botId) || botId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.error?.issues[0]?.message || 'So‘rov ma’lumotlari noto‘g‘ri.' });
    return;
  }

  try {
    const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.id, botId)).limit(1);
    if (!bot) {
      res.status(404).json({ error: 'Bot topilmadi.' });
      return;
    }

    const result = await TelegramMenuButtonService.syncMenuButton(bot.id, {
      reqBase: getRequestBaseUrl(req),
      explicitWebAppUrl: parsed.data.webappUrl,
      explicitText: parsed.data.text,
      writeLog: true,
    });

    await recordConfigAudit({
      actorId: req.auth!.userId,
      settingKey: 'telegram.menu_button',
      scopeType: 'BOT',
      scopeId: bot.id,
      action: result.ok ? 'MENU_BUTTON_UPDATED' : 'MENU_BUTTON_FAILED',
      oldValueMasked: bot.webappUrl || '',
      newValueMasked: `${result.text} → ${result.webAppUrl}`,
      ipAddress: reqIp(req),
    });

    res.status(result.ok ? 200 : 422).json({
      ok: result.ok,
      status: result.status,
      configVersion: result.configVersion,
      webAppUrl: result.webAppUrl,
      text: result.text,
      error: result.error || undefined,
      message: result.ok
        ? `Menu Button («${result.text}») muvaffaqiyatli ulandi.`
        : result.error || 'Menu Button o‘rnatib bo‘lmadi.',
    });
  } catch (error) {
    console.error('Update menu button error:', error);
    res.status(500).json({ error: 'Menu Button sozlab bo‘lmadi.' });
  }
});

router.post('/bots/:botId/menu-button/verify', async (req: AuthedRequest, res) => {
  const botId = Number(req.params['botId']);
  if (!Number.isInteger(botId) || botId <= 0) {
    res.status(400).json({ error: 'Bot ID noto‘g‘ri.' });
    return;
  }
  try {
    const result = await TelegramMenuButtonService.verifyMenuButton(botId);
    res.json(result);
  } catch (error) {
    console.error('Verify menu button error:', error);
    res.status(500).json({ error: 'Menu Button holatini tekshirib bo‘lmadi.' });
  }
});

router.post('/bots/:botId/status', async (req: AuthedRequest, res) => {
  const botId = Number(req.params['botId']);
  const parsed = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'BLOCKED']) }).safeParse(req.body);
  if (!Number.isInteger(botId) || botId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Holat noto‘g‘ri.' });
    return;
  }
  try {
    const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.id, botId)).limit(1);
    if (!bot) {
      res.status(404).json({ error: 'Bot topilmadi.' });
      return;
    }
    await db
      .update(telegramBots)
      .set({ status: parsed.data.status, updatedAt: new Date() })
      .where(eq(telegramBots.id, bot.id));
    await recordConfigAudit({
      actorId: req.auth!.userId,
      settingKey: 'telegram.bot_status',
      scopeType: 'BOT',
      scopeId: bot.id,
      action: 'BOT_STATUS_CHANGED',
      oldValueMasked: bot.status,
      newValueMasked: parsed.data.status,
      ipAddress: reqIp(req),
    });
    broadcastToSuperAdmin('tenant:updated', { tenantId: bot.tenantId, botStatus: parsed.data.status });
    broadcastToTenant(bot.tenantId, 'tenant:status', { status: parsed.data.status });
    res.json({ ok: true, status: parsed.data.status });
  } catch (error) {
    console.error('Bot status error:', error);
    res.status(500).json({ error: 'Bot holatini yangilab bo‘lmadi.' });
  }
});

// ==================== INTEGRATIONS (HAMYON API — ENCRYPTED DB STORAGE) ====================
router.get('/integrations', async (_req, res) => {
  try {
    await ensureSystemSettingsSeeded();
    const rows = await db
      .select()
      .from(integrationSettings)
      .where(isNull(integrationSettings.tenantId))
      .orderBy(integrationSettings.id);
    const items = rows.map((row) => {
      const creds = parseDecryptedCredentials(row.encryptedCredentials);
      const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as {
        merchantId?: string;
        callbackUrl?: string;
        verifyPath?: string;
      };
      return {
        id: row.id,
        integrationType: row.integrationType,
        baseUrl: row.baseUrl,
        apiKeyMasked: creds.apiKey ? maskApiKey(creds.apiKey) : '',
        apiKeySet: Boolean(creds.apiKey),
        apiSecretMasked: maskAlwaysHidden(Boolean(creds.apiSecret)),
        apiSecretSet: Boolean(creds.apiSecret),
        isConfigured: Boolean(row.baseUrl && creds.apiKey),
        merchantId: meta.merchantId || '',
        callbackUrl: meta.callbackUrl || '',
        verifyPath: meta.verifyPath || '/transactions/verify',
        isEnabled: row.isEnabled,
        connectionStatus: row.connectionStatus,
        lastVerifiedAt: row.lastVerifiedAt,
        lastError: row.lastError,
        updatedAt: row.updatedAt,
      };
    });
    res.json({ integrations: items });
  } catch (error) {
    console.error('List integrations error:', error);
    res.status(500).json({ error: 'Integratsiyalarni yuklab bo‘lmadi.' });
  }
});

router.put('/integrations/:integrationId', async (req: AuthedRequest, res) => {
  const integrationId = Number(req.params['integrationId']);
  const schema = z.object({
    baseUrl: z.string().trim().max(300).optional(),
    merchantId: z.string().trim().max(120).optional(),
    callbackUrl: z.string().trim().max(300).optional(),
    verifyPath: z.string().trim().max(120).optional(),
    isEnabled: z.boolean().optional(),
    newApiKey: z.string().trim().max(300).optional(),
    newApiSecret: z.string().trim().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(integrationId) || integrationId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Integratsiya ma’lumotlari noto‘g‘ri.' });
    return;
  }

  try {
    const [existing] = await db
      .select()
      .from(integrationSettings)
      .where(eq(integrationSettings.id, integrationId))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Integratsiya topilmadi.' });
      return;
    }
    if (existing.integrationType === 'HAMYON_API' && existing.tenantId === null) {
      res.status(410).json({
        error: 'Global Hamyon API faolsizlantirilgan. Tenant sozlamalarini alohida boshqaring.',
      });
      return;
    }

    const d = parsed.data;
    const nextBaseUrl = d.baseUrl !== undefined ? d.baseUrl.replace(/\/+$/, '') : existing.baseUrl;
    if (nextBaseUrl) {
      try {
        const u = new URL(nextBaseUrl);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') {
          res.status(400).json({ error: 'API Base URL faqat https:// yoki http:// bo‘lishi kerak.' });
          return;
        }
      } catch {
        res.status(400).json({ error: 'API Base URL formati noto‘g‘ri.' });
        return;
      }
    }

    if (d.callbackUrl) {
      try {
        const cb = new URL(d.callbackUrl);
        if (cb.protocol !== 'https:' && cb.protocol !== 'http:') {
          res.status(400).json({ error: 'Callback URL faqat https:// yoki http:// bo‘lishi kerak.' });
          return;
        }
      } catch {
        res.status(400).json({ error: 'Callback URL formati noto‘g‘ri.' });
        return;
      }
    }

    const currentCreds = parseDecryptedCredentials(existing.encryptedCredentials);
    // CRITICAL: blank secret inputs NEVER overwrite existing encrypted credentials
    const nextApiKey = d.newApiKey ? d.newApiKey : currentCreds.apiKey;
    const nextApiSecret = d.newApiSecret ? d.newApiSecret : currentCreds.apiSecret;
    const nextEncrypted =
      nextApiKey || nextApiSecret
        ? encryptSecret(JSON.stringify({ apiKey: nextApiKey, apiSecret: nextApiSecret }))
        : '';

    const currentMeta = (existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}) as {
      merchantId?: string;
      callbackUrl?: string;
      verifyPath?: string;
    };
    const nextMeta = {
      merchantId: d.merchantId !== undefined ? d.merchantId : (currentMeta.merchantId || ''),
      callbackUrl: d.callbackUrl !== undefined ? d.callbackUrl : (currentMeta.callbackUrl || ''),
      verifyPath:
        d.verifyPath !== undefined && d.verifyPath.trim()
          ? (d.verifyPath.startsWith('/') ? d.verifyPath : `/${d.verifyPath}`)
          : (currentMeta.verifyPath || '/transactions/verify'),
    };

    const nextEnabled = d.isEnabled !== undefined ? d.isEnabled : existing.isEnabled;
    const nextStatus = nextBaseUrl && nextApiKey ? existing.connectionStatus : 'NOT_CONFIGURED';

    await db
      .update(integrationSettings)
      .set({
        baseUrl: nextBaseUrl,
        encryptedCredentials: nextEncrypted,
        metadata: nextMeta,
        isEnabled: nextEnabled,
        connectionStatus: nextStatus === 'NOT_CONFIGURED' && nextBaseUrl && nextApiKey ? 'CONFIGURED' : nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(integrationSettings.id, existing.id));

    await recordConfigAudit({
      actorId: req.auth!.userId,
      settingKey: `integration.${existing.integrationType.toLowerCase()}`,
      scopeType: 'INTEGRATION',
      scopeId: existing.id,
      action: d.newApiKey || d.newApiSecret ? 'INTEGRATION_SECRET_UPDATED' : 'INTEGRATION_UPDATED',
      oldValueMasked: currentCreds.apiKey ? maskApiKey(currentCreds.apiKey) : 'NOT_CONFIGURED',
      newValueMasked: `${nextBaseUrl || '—'} · ${nextApiKey ? maskApiKey(nextApiKey) : 'NO_KEY'} · ${nextEnabled ? 'ON' : 'OFF'}`,
      ipAddress: reqIp(req),
    });
    await bumpConfigVersion({
      scopeType: 'INTEGRATION',
      scopeId: existing.id,
      changedBy: req.auth!.userId,
      snapshotMasked: {
        baseUrl: nextBaseUrl,
        merchantId: nextMeta.merchantId,
        apiKeyMasked: nextApiKey ? maskApiKey(nextApiKey) : '',
        apiSecretSet: Boolean(nextApiSecret),
        isEnabled: nextEnabled,
      },
    });
    await notifyConfigChanged('INTEGRATION', existing.id);

    res.json({
      ok: true,
      apiKeyMasked: nextApiKey ? maskApiKey(nextApiKey) : '',
      apiSecretSet: Boolean(nextApiSecret),
      isEnabled: nextEnabled,
      message: 'Integratsiya sozlamalari saqlandi.',
    });
  } catch (error) {
    console.error('Update integration error:', error);
    res.status(500).json({ error: 'Integratsiya sozlamalarini saqlab bo‘lmadi.' });
  }
});

router.post('/integrations/:integrationId/test', async (req: AuthedRequest, res) => {
  const integrationId = Number(req.params['integrationId']);
  if (!Number.isInteger(integrationId) || integrationId <= 0) {
    res.status(400).json({ error: 'Integratsiya ID noto‘g‘ri.' });
    return;
  }
  try {
    const [existing] = await db
      .select()
      .from(integrationSettings)
      .where(eq(integrationSettings.id, integrationId))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Integratsiya topilmadi.' });
      return;
    }
    if (existing.integrationType === 'HAMYON_API' && existing.tenantId === null) {
      res.status(410).json({
        error: 'Global Hamyon API faolsizlantirilgan. Tenant sozlamasini alohida tekshiring.',
      });
      return;
    }

    const creds = parseDecryptedCredentials(existing.encryptedCredentials);
    const meta = (existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}) as {
      merchantId?: string;
      shopId?: string;
    };

    const testResult = await HamyonApiClient.testConnection({
      baseUrl: existing.baseUrl,
      shopId: meta.shopId || meta.merchantId || '',
      shopKey: creds.apiKey || creds.apiSecret || '',
    });

    await db
      .update(integrationSettings)
      .set({
        connectionStatus: testResult.status,
        lastVerifiedAt: testResult.ok ? new Date() : existing.lastVerifiedAt,
        lastError: testResult.ok ? null : testResult.message,
        updatedAt: new Date(),
      })
      .where(eq(integrationSettings.id, existing.id));

    await notifyConfigChanged('INTEGRATION', existing.id);

    res.json({
      ok: testResult.ok,
      status: testResult.status,
      httpStatus: testResult.httpStatus,
      message: testResult.message,
    });
  } catch (error) {
    console.error('Test integration error:', error);
    res.status(500).json({ error: 'Integratsiya ulanishini tekshirib bo‘lmadi.' });
  }
});

// ==================== SUPER ADMIN HAMYON API — GLOBAL DISABLED & PER-TENANT ROUTES ====================
function getOfficialHamyonCallbackUrls(req: AuthedRequest) {
  const reqBase = getRequestBaseUrl(req);
  const publicBase = getPublicBaseUrl(reqBase);
  return {
    suggestedBaseUrl: 'https://hamyon-api.uz',
    prepareUrl: publicBase
      ? `${publicBase}/api/v1/webhooks/hamyon/prepare`
      : '/api/v1/webhooks/hamyon/prepare',
    completeUrl: publicBase
      ? `${publicBase}/api/v1/webhooks/hamyon/complete`
      : '/api/v1/webhooks/hamyon/complete',
  };
}

function buildTenantHamyonBadgeStatus(params: {
  rowExists: boolean;
  isEnabled: boolean;
  configStatus: string;
  connectionStatus: string;
}): 'UNCONFIGURED' | 'ACTIVE' | 'DISABLED' | 'ERROR' {
  if (!params.rowExists || params.configStatus === 'NOT_CONFIGURED') return 'UNCONFIGURED';
  if (!params.isEnabled || params.configStatus === 'DISABLED') return 'DISABLED';
  if (
    params.configStatus === 'DECRYPTION_FAILED' ||
    params.configStatus === 'INVALID_CONFIGURATION' ||
    params.connectionStatus === 'ERROR'
  ) {
    return 'ERROR';
  }
  return 'ACTIVE';
}

// Legacy global GET returns ONLY safe disabled status (NEVER exposes global shopKey or secrets)
router.get('/hamyon/settings', async (req: AuthedRequest, res) => {
  const urls = getOfficialHamyonCallbackUrls(req);
  res.json({
    globalDisabled: true,
    isEnabled: false,
    shopId: '',
    shopKeySet: false,
    shopKeyMasked: '',
    baseUrl: '',
    prepareUrl: urls.prepareUrl,
    completeUrl: urls.completeUrl,
    suggestedBaseUrl: urls.suggestedBaseUrl,
    suggestedPrepareUrl: urls.prepareUrl,
    suggestedCompleteUrl: urls.completeUrl,
    connectionStatus: 'GLOBAL_DISABLED',
    message:
      'Global Hamyon API faolsizlantirilgan. Endilikda har bir tenant uchun Hamyon API alohida sozlanadi.',
  });
});

router.put('/hamyon/settings', async (_req: AuthedRequest, res) => {
  res.status(410).json({
    error:
      'Global Hamyon API faolsizlantirilgan. Iltimos, tenant sozlamalarini /api/v1/super-admin/tenants/:tenantId/hamyon-settings orqali yangilang.',
  });
});

router.post('/hamyon/test-connection', async (_req: AuthedRequest, res) => {
  res.status(410).json({
    error:
      'Global Hamyon API faolsizlantirilgan. Ulanishni har bir tenant uchun alohida tekshiring.',
  });
});

// List all tenants with safe per-tenant Hamyon API status summaries (for Tenant Selector)
router.get('/tenants/hamyon-list', async (_req: AuthedRequest, res) => {
  try {
    const [allTenants, allBots, allMemberships, allAdmins, hamyonRows] = await Promise.all([
      db.select().from(tenants).orderBy(desc(tenants.createdAt)),
      db
        .select({
          tenantId: telegramBots.tenantId,
          botName: telegramBots.botName,
          botUsername: telegramBots.botUsername,
          status: telegramBots.status,
        })
        .from(telegramBots),
      db
        .select({
          tenantId: tenantMemberships.tenantId,
          userId: tenantMemberships.userId,
          status: tenantMemberships.status,
        })
        .from(tenantMemberships),
      db
        .select({
          id: adminUsers.id,
          fullName: adminUsers.fullName,
          login: adminUsers.login,
          status: adminUsers.status,
        })
        .from(adminUsers)
        .where(eq(adminUsers.role, 'CLIENT_ADMIN')),
      db
        .select()
        .from(integrationSettings)
        .where(eq(integrationSettings.integrationType, 'HAMYON_API')),
    ]);

    const items = allTenants.map((tenant) => {
      const bot = allBots.find((b) => b.tenantId === tenant.id) || null;
      const membership =
        allMemberships.find((m) => m.tenantId === tenant.id && m.status === 'ACTIVE') ||
        allMemberships.find((m) => m.tenantId === tenant.id) ||
        null;
      const admin = membership ? allAdmins.find((a) => a.id === membership.userId) || null : null;
      const row = hamyonRows.find((r) => r.tenantId === tenant.id) || null;
      const meta = (row?.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as {
        shopId?: string;
        merchantId?: string;
        cardNumber?: string;
        cardHolder?: string;
      };
      const shopKeyConfigured = Boolean(row?.encryptedCredentials);
      const badgeStatus = buildTenantHamyonBadgeStatus({
        rowExists: Boolean(row),
        isEnabled: Boolean(row?.isEnabled),
        configStatus: row
          ? !row.isEnabled
            ? 'DISABLED'
            : row.baseUrl && (meta.shopId || meta.merchantId) && shopKeyConfigured
              ? 'CONFIGURED'
              : 'INVALID_CONFIGURATION'
          : 'NOT_CONFIGURED',
        connectionStatus: row?.connectionStatus || 'NOT_CONFIGURED',
      });
      return {
        tenantId: tenant.id,
        tenantName: tenant.name,
        tenantSlug: tenant.slug,
        tenantStatus: tenant.status,
        clientName: tenant.clientName,
        botName: bot?.botName || '',
        botUsername: bot?.botUsername || '',
        adminName: admin?.fullName || tenant.clientName,
        adminLogin: admin?.login || '',
        isEnabled: Boolean(row?.isEnabled),
        shopId: (meta.shopId || meta.merchantId || '').trim(),
        shopKeyConfigured,
        cardConfigured: Boolean(safeCardNumberOrEmpty(meta.cardNumber)),
        cardMasked: maskCardNumber(safeCardNumberOrEmpty(meta.cardNumber)),
        badgeStatus,
        connectionStatus: row?.connectionStatus || 'NOT_CONFIGURED',
        lastVerifiedAt: row?.lastVerifiedAt ?? null,
      };
    });

    res.json({ tenants: items });
  } catch (error) {
    console.error('List tenant Hamyon configs error:', error);
    res.status(500).json({ error: 'Tenant Hamyon ro‘yxatini yuklab bo‘lmadi.' });
  }
});

// 1. GET /api/v1/super-admin/tenants/:tenantId/hamyon-settings
router.get('/tenants/:tenantId/hamyon-settings', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['tenantId']);
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    res.status(400).json({ error: 'Tenant ID noto‘g‘ri.' });
    return;
  }

  try {
    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!tenant) {
      res.status(404).json({ error: 'Tenant topilmadi.' });
      return;
    }

    const [[bot], [membership], [row]] = await Promise.all([
      db
        .select({
          botName: telegramBots.botName,
          botUsername: telegramBots.botUsername,
        })
        .from(telegramBots)
        .where(eq(telegramBots.tenantId, tenantId))
        .limit(1),
      db
        .select({
          userId: tenantMemberships.userId,
        })
        .from(tenantMemberships)
        .where(and(eq(tenantMemberships.tenantId, tenantId), eq(tenantMemberships.status, 'ACTIVE')))
        .limit(1),
      db
        .select()
        .from(integrationSettings)
        .where(
          and(
            eq(integrationSettings.integrationType, 'HAMYON_API'),
            eq(integrationSettings.tenantId, tenantId),
          ),
        )
        .limit(1),
    ]);
    const admin = membership
      ? (
          await db
            .select({
              fullName: adminUsers.fullName,
              login: adminUsers.login,
            })
            .from(adminUsers)
            .where(eq(adminUsers.id, membership.userId))
            .limit(1)
        )[0] || null
      : null;

    const urls = getOfficialHamyonCallbackUrls(req);
    const cfg = await getTenantHamyonConfig(tenantId);
    const meta = (row?.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as {
      shopId?: string;
      merchantId?: string;
      cardNumber?: string;
      cardHolder?: string;
    };
    const cardNumber = safeCardNumberOrEmpty(meta.cardNumber);
    const cardHolder = safeCardHolderOrEmpty(meta.cardHolder);
    const shopKeyConfigured = Boolean(cfg.shopKey) || Boolean(row?.encryptedCredentials);
    const badgeStatus = buildTenantHamyonBadgeStatus({
      rowExists: Boolean(row),
      isEnabled: Boolean(row?.isEnabled),
      configStatus: cfg.configStatus,
      connectionStatus: row?.connectionStatus || 'NOT_CONFIGURED',
    });

    // STRICT: NEVER return raw shopKey, encryptedCredentials, IV, or auth tag
    res.json({
      tenantId: tenant.id,
      tenantName: tenant.name,
      tenantSlug: tenant.slug,
      clientName: tenant.clientName,
      botName: bot?.botName || '',
      botUsername: bot?.botUsername || '',
      adminName: admin?.fullName || tenant.clientName,
      adminLogin: admin?.login || '',
      isEnabled: Boolean(row?.isEnabled),
      baseUrl: row?.baseUrl || '',
      shopId: (meta.shopId || meta.merchantId || '').trim(),
      cardNumber,
      cardNumberFormatted: formatCardNumber(cardNumber),
      cardHolder,
      prepareUrl: urls.prepareUrl,
      completeUrl: urls.completeUrl,
      suggestedBaseUrl: urls.suggestedBaseUrl,
      shopKeyConfigured,
      shopKeyMasked: cfg.shopKey ? maskApiKey(cfg.shopKey) : shopKeyConfigured ? '********' : '',
      configStatus: cfg.configStatus,
      badgeStatus,
      connectionStatus: row?.connectionStatus || 'NOT_CONFIGURED',
      lastVerifiedAt: row?.lastVerifiedAt ?? null,
      lastError: cfg.configStatus === 'DECRYPTION_FAILED' ? cfg.configError : row?.lastError ?? null,
      hamyonStatus: buildHamyonStatusSummaryFromConfig(cfg),
      createdAt: row?.createdAt ?? null,
      updatedAt: row?.updatedAt ?? null,
    });
  } catch (error) {
    console.error('Get tenant Hamyon settings error:', error);
    res.status(500).json({ error: 'Tenant Hamyon sozlamalarini yuklab bo‘lmadi.' });
  }
});

// 2. PUT /api/v1/super-admin/tenants/:tenantId/hamyon-settings
router.put('/tenants/:tenantId/hamyon-settings', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['tenantId']);
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    res.status(400).json({ error: 'Tenant ID noto‘g‘ri.' });
    return;
  }

  const schema = z.object({
    isEnabled: z.boolean().optional(),
    baseUrl: z.string().trim().max(300).optional(),
    shopId: z.string().trim().max(120).optional(),
    shopKey: z.string().trim().max(300).optional(),
    clearShopKey: z.boolean().optional(),
    cardNumber: z.string().trim().max(40).optional(),
    cardHolder: z.string().trim().max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Hamyon sozlamalari formati noto‘g‘ri.' });
    return;
  }

  try {
    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!tenant) {
      res.status(404).json({ error: 'Tenant topilmadi.' });
      return;
    }

    const d = parsed.data;
    const [existing] = await db
      .select()
      .from(integrationSettings)
      .where(
        and(
          eq(integrationSettings.integrationType, 'HAMYON_API'),
          eq(integrationSettings.tenantId, tenantId),
        ),
      )
      .limit(1);

    const currentMeta = (existing?.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}) as {
      shopId?: string;
      merchantId?: string;
      cardNumber?: string;
      cardHolder?: string;
    };

    const nextBaseUrl =
      d.baseUrl !== undefined ? d.baseUrl.replace(/\/+$/, '') : (existing?.baseUrl || '').replace(/\/+$/, '');
    if (nextBaseUrl) {
      const urlCheck = validateHamyonBaseUrl(nextBaseUrl, true);
      if (!urlCheck.ok) {
        res.status(400).json({ error: urlCheck.error || 'Base URL noto‘g‘ri.' });
        return;
      }
    }

    const nextShopId =
      d.shopId !== undefined ? d.shopId.trim() : (currentMeta.shopId || currentMeta.merchantId || '').trim();
    if (nextShopId && !/^[a-zA-Z0-9_-]{1,120}$/.test(nextShopId)) {
      res.status(400).json({ error: 'Shop ID formati noto‘g‘ri (faqat raqam/harf, tire yoki pastki chiziq).' });
      return;
    }

    let nextCardNumber = safeCardNumberOrEmpty(currentMeta.cardNumber);
    if (d.cardNumber !== undefined) {
      const rawCard = d.cardNumber.trim();
      if (!rawCard) {
        nextCardNumber = '';
      } else {
        const digits = normalizeCardNumber(rawCard);
        if (isPlaceholderCardNumber(digits)) {
          res.status(400).json({ error: 'Namuna/soxta karta raqamini saqlab bo‘lmaydi.' });
          return;
        }
        if (!isValidCardNumber(digits)) {
          res.status(400).json({ error: 'Karta raqami aynan 16 ta raqamdan iborat bo‘lishi shart.' });
          return;
        }
        nextCardNumber = digits;
      }
    }

    let nextCardHolder = safeCardHolderOrEmpty(currentMeta.cardHolder);
    if (d.cardHolder !== undefined) {
      const cleaned = normalizeCardHolder(d.cardHolder);
      if (!cleaned) {
        nextCardHolder = '';
      } else {
        if (isPlaceholderCardHolder(cleaned)) {
          res.status(400).json({ error: 'Namuna karta egasi matnini saqlab bo‘lmaydi.' });
          return;
        }
        if (cleaned.length < 2 || cleaned.length > 100) {
          res.status(400).json({ error: 'Karta egasi ismi 2 dan 100 gacha belgi bo‘lishi kerak.' });
          return;
        }
        nextCardHolder = cleaned;
      }
    }

    // Shop Key: blank input NEVER overwrites or deletes the existing encrypted key.
    // Explicit clearShopKey=true is required to remove it.
    let nextEncryptedCredentials = existing?.encryptedCredentials || '';
    let hasKeyAfterSave = Boolean(nextEncryptedCredentials);
    let keyAction: 'UNCHANGED' | 'REPLACED' | 'CLEARED' = 'UNCHANGED';

    if (d.shopKey && d.shopKey.trim().length > 0) {
      const cleanKey = d.shopKey.trim();
      if (cleanKey.length < 4) {
        res.status(400).json({ error: 'Shop Key juda qisqa (kamida 4 belgi).' });
        return;
      }
      nextEncryptedCredentials = encryptSecret(
        JSON.stringify({ apiKey: cleanKey, apiSecret: '' }),
      );
      hasKeyAfterSave = true;
      keyAction = 'REPLACED';
    } else if (d.clearShopKey === true) {
      nextEncryptedCredentials = '';
      hasKeyAfterSave = false;
      keyAction = 'CLEARED';
    }

    const nextEnabled = d.isEnabled !== undefined ? d.isEnabled : Boolean(existing?.isEnabled);
    if (nextEnabled) {
      if (!nextBaseUrl) {
        res.status(400).json({ error: 'Hamyon API ni yoqish uchun HTTPS Base URL kiriting.' });
        return;
      }
      if (!nextShopId) {
        res.status(400).json({ error: 'Hamyon API ni yoqish uchun Shop ID kiriting.' });
        return;
      }
      if (!hasKeyAfterSave) {
        res.status(400).json({ error: 'Hamyon API ni yoqish uchun Shop Key kiriting.' });
        return;
      }
    }

    const urls = getOfficialHamyonCallbackUrls(req);
    const nextMeta = {
      shopId: nextShopId,
      merchantId: nextShopId,
      cardNumber: nextCardNumber,
      cardHolder: nextCardHolder,
      prepareUrl: urls.prepareUrl,
      completeUrl: urls.completeUrl,
      callbackUrl: urls.completeUrl,
      verifyPath: '/payment/status',
    };

    const configured = Boolean(nextBaseUrl && nextShopId && hasKeyAfterSave);
    const nextConnectionStatus = !nextEnabled
      ? configured
        ? 'DISABLED'
        : 'NOT_CONFIGURED'
      : configured
        ? existing?.connectionStatus === 'CONNECTED' && keyAction === 'UNCHANGED'
          ? 'CONNECTED'
          : 'CONFIGURED'
        : 'NOT_CONFIGURED';

    const savedRow = await db.transaction(async (tx) => {
      if (existing) {
        const [updated] = await tx
          .update(integrationSettings)
          .set({
            baseUrl: nextBaseUrl,
            encryptedCredentials: nextEncryptedCredentials,
            metadata: nextMeta,
            isEnabled: nextEnabled,
            connectionStatus: nextConnectionStatus,
            lastError: nextConnectionStatus === 'CONFIGURED' ? null : existing.lastError,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(integrationSettings.id, existing.id),
              eq(integrationSettings.tenantId, tenantId),
            ),
          )
          .returning();
        return updated!;
      }
      const [inserted] = await tx
        .insert(integrationSettings)
        .values({
          tenantId,
          integrationType: 'HAMYON_API',
          baseUrl: nextBaseUrl,
          encryptedCredentials: nextEncryptedCredentials,
          metadata: nextMeta,
          isEnabled: nextEnabled,
          connectionStatus: nextConnectionStatus,
        })
        .returning();
      return inserted!;
    });

    // Audit log NEVER stores raw shopKey or full cardNumber
    await recordConfigAudit({
      actorId: req.auth!.userId,
      settingKey: `tenant.${tenantId}.hamyon_api`,
      scopeType: 'INTEGRATION',
      scopeId: savedRow.id,
      action:
        keyAction === 'REPLACED'
          ? 'TENANT_HAMYON_SHOP_KEY_REPLACED'
          : keyAction === 'CLEARED'
            ? 'TENANT_HAMYON_SHOP_KEY_CLEARED'
            : 'TENANT_HAMYON_SETTINGS_UPDATED',
      oldValueMasked: `tenant:${tenantId} · card:${maskCardNumber(safeCardNumberOrEmpty(currentMeta.cardNumber)) || '—'}`,
      newValueMasked: `tenant:${tenantId} · shop:${nextShopId || '—'} · key:${hasKeyAfterSave ? 'SET' : 'EMPTY'} · card:${maskCardNumber(nextCardNumber) || '—'} · ${nextEnabled ? 'ON' : 'OFF'}`,
      ipAddress: reqIp(req),
    });

    await notifyConfigChanged('INTEGRATION', savedRow.id);

    const cfgAfter = await getTenantHamyonConfig(tenantId);
    res.json({
      ok: true,
      tenantId,
      isEnabled: savedRow.isEnabled,
      baseUrl: savedRow.baseUrl,
      shopId: nextShopId,
      cardNumber: nextCardNumber,
      cardNumberFormatted: formatCardNumber(nextCardNumber),
      cardHolder: nextCardHolder,
      prepareUrl: urls.prepareUrl,
      completeUrl: urls.completeUrl,
      shopKeyConfigured: hasKeyAfterSave,
      shopKeyMasked: cfgAfter.shopKey ? maskApiKey(cfgAfter.shopKey) : hasKeyAfterSave ? '********' : '',
      configStatus: cfgAfter.configStatus,
      connectionStatus: savedRow.connectionStatus,
      updatedAt: savedRow.updatedAt,
      message: 'Tenant Hamyon API sozlamalari xavfsiz saqlandi.',
    });
  } catch (error) {
    console.error('Update tenant Hamyon settings error:', error);
    res.status(500).json({ error: 'Tenant Hamyon sozlamalarini saqlab bo‘lmadi.' });
  }
});

// 3. POST /api/v1/super-admin/tenants/:tenantId/hamyon-settings/test
router.post('/tenants/:tenantId/hamyon-settings/test', async (req: AuthedRequest, res) => {
  const tenantId = Number(req.params['tenantId']);
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    res.status(400).json({ error: 'Tenant ID noto‘g‘ri.' });
    return;
  }

  try {
    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!tenant) {
      res.status(404).json({ error: 'Tenant topilmadi.' });
      return;
    }

    const [row] = await db
      .select()
      .from(integrationSettings)
      .where(
        and(
          eq(integrationSettings.integrationType, 'HAMYON_API'),
          eq(integrationSettings.tenantId, tenantId),
        ),
      )
      .limit(1);

    if (!row) {
      res.status(400).json({
        ok: false,
        status: 'NOT_CONFIGURED',
        message: 'Ushbu tenant uchun Hamyon API hali sozlanmagan.',
      });
      return;
    }

    const cfg = await getTenantHamyonConfig(tenantId);
    if (cfg.configStatus === 'DECRYPTION_FAILED') {
      res.status(500).json({
        ok: false,
        status: 'ERROR',
        code: 'DECRYPTION_FAILED',
        message: 'Shop Key shifrdan chiqarilmadi. Yangi Shop Key kiriting.',
      });
      return;
    }

    const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as {
      shopId?: string;
      merchantId?: string;
    };
    const testResult = await HamyonApiClient.testConnection({
      baseUrl: row.baseUrl,
      shopId: meta.shopId || meta.merchantId || '',
      shopKey: cfg.shopKey,
    });

    await db
      .update(integrationSettings)
      .set({
        connectionStatus: testResult.status,
        lastVerifiedAt: testResult.ok ? new Date() : row.lastVerifiedAt,
        lastError: testResult.ok ? null : testResult.message,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(integrationSettings.id, row.id),
          eq(integrationSettings.tenantId, tenantId),
        ),
      );
    await notifyConfigChanged('INTEGRATION', row.id);

    res.json({
      ...testResult,
      tenantId,
      isEnabled: row.isEnabled,
    });
  } catch (error) {
    console.error('Test tenant Hamyon connection error:', error);
    res.status(500).json({ error: 'Tenant Hamyon API ulanishini tekshirib bo‘lmadi.' });
  }
});

router.get('/hamyon/payments', async (req, res) => {
  const statusFilter = typeof req.query['status'] === 'string' ? req.query['status'].trim() : '';
  const tenantIdFilter = req.query['tenantId'] ? Number(req.query['tenantId']) : null;
  const search = typeof req.query['search'] === 'string' ? req.query['search'].trim().toLowerCase() : '';

  try {
    const [allOrders, allTenants, allBots, allUsers, allCallbacks] = await Promise.all([
      db.select().from(paymentOrders).orderBy(desc(paymentOrders.createdAt)).limit(500),
      db.select({ id: tenants.id, name: tenants.name, slug: tenants.slug }).from(tenants),
      db.select({ id: telegramBots.id, tenantId: telegramBots.tenantId, botUsername: telegramBots.botUsername }).from(telegramBots),
      db.select({ id: tenantUsers.id, firstName: tenantUsers.firstName, username: tenantUsers.username, telegramId: tenantUsers.telegramId }).from(tenantUsers),
      db.select().from(paymentCallbacks).orderBy(desc(paymentCallbacks.receivedAt)).limit(500),
    ]);

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const paidOrders = allOrders.filter((o) => o.status === 'PAID');
    const pendingOrders = allOrders.filter((o) =>
      ['CREATED', 'PENDING', 'WAITING', 'PREPARE', 'VERIFYING', 'CANCEL_REQUESTED'].includes(o.status),
    );
    const cancelledOrders = allOrders.filter((o) => o.status === 'CANCELLED' || o.status === 'EXPIRED');
    const errorOrders = allOrders.filter((o) =>
      ['FAILED', 'RECONCILIATION_REQUIRED', 'REVIEW_REQUIRED'].includes(o.status),
    );
    const duplicateCallbacksCount = allCallbacks.filter((c) => c.processingStatus === 'IGNORED_DUPLICATE').length;
    const lastCallbackAt = allCallbacks[0]?.receivedAt || null;

    const revenueByTenant = allTenants.map((t) => ({
      tenantId: t.id,
      tenantName: t.name,
      paidCount: paidOrders.filter((o) => o.tenantId === t.id).length,
      revenueUzs: paidOrders.filter((o) => o.tenantId === t.id).reduce((s, o) => s + o.baseAmountUzs, 0),
    }));

    const items = allOrders
      .filter((o) => (!statusFilter || statusFilter === 'ALL' ? true : o.status === statusFilter))
      .filter((o) => (!tenantIdFilter ? true : o.tenantId === tenantIdFilter))
      .map((o) => {
        const t = allTenants.find((x) => x.id === o.tenantId);
        const b = allBots.find((x) => x.tenantId === o.tenantId);
        const u = allUsers.find((x) => x.id === o.userId);
        const cbCount = allCallbacks.filter((c) => c.paymentOrderId === o.id).length;
        return {
          id: o.id,
          orderCode: o.orderCode,
          paymentId: o.providerTxId || null,
          tenantId: o.tenantId,
          tenantName: t?.name || `#${o.tenantId}`,
          botUsername: b?.botUsername || null,
          userLabel: u ? `${u.firstName}${u.username ? ` (@${u.username})` : ''}` : `#${o.userId}`,
          paymentType: o.paymentType,
          baseAmountUzs: o.baseAmountUzs,
          paymentAdjustmentUzs: o.paymentAdjustmentUzs,
          uniqueAmountUzs: o.uniqueAmountUzs,
          currency: o.currency,
          status: o.status,
          providerStatus: o.providerStatus,
          lastError: o.lastError,
          cancelReason: o.cancelReason,
          callbacksCount: cbCount,
          createdAt: o.createdAt,
          paidAt: o.paidAt,
          expiresAt: o.expiresAt,
        };
      })
      .filter((o) => {
        if (!search) return true;
        return (
          o.orderCode.toLowerCase().includes(search) ||
          (o.paymentId || '').toLowerCase().includes(search) ||
          o.tenantName.toLowerCase().includes(search) ||
          o.userLabel.toLowerCase().includes(search)
        );
      });

    res.json({
      hamyonStatus: getHamyonConfigStatus(),
      stats: {
        totalCount: allOrders.length,
        paidCount: paidOrders.length,
        pendingCount: pendingOrders.length,
        cancelledCount: cancelledOrders.length,
        errorCount: errorOrders.length,
        totalRevenueUzs: paidOrders.reduce((s, o) => s + o.baseAmountUzs, 0),
        todayRevenueUzs: paidOrders
          .filter((o) => o.paidAt && o.paidAt >= startOfDay)
          .reduce((s, o) => s + o.baseAmountUzs, 0),
        lastCallbackAt,
        callbacksTotal: allCallbacks.length,
        duplicateCallbacksCount,
      },
      revenueByTenant,
      payments: items,
    });
  } catch (error) {
    console.error('Super Admin Hamyon payments error:', error);
    res.status(500).json({ error: 'Hamyon to‘lovlarini yuklab bo‘lmadi.' });
  }
});

router.get('/hamyon/payments/:paymentId', async (req, res) => {
  try {
    const order = await PaymentOrchestrator.findOrderByIdentifier(String(req.params['paymentId'] || ''));
    if (!order) {
      res.status(404).json({ error: 'To‘lov topilmadi.' });
      return;
    }
    const [tenant] = await db
      .select({ id: tenants.id, name: tenants.name, slug: tenants.slug })
      .from(tenants)
      .where(eq(tenants.id, order.tenantId))
      .limit(1);
    const [bot] = await db
      .select({ id: telegramBots.id, botUsername: telegramBots.botUsername })
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, order.tenantId))
      .limit(1);
    const [user] = await db
      .select({ id: tenantUsers.id, firstName: tenantUsers.firstName, username: tenantUsers.username, telegramId: tenantUsers.telegramId })
      .from(tenantUsers)
      .where(eq(tenantUsers.id, order.userId))
      .limit(1);
    const callbacks = await PaymentReconciliationService.getRecentCallbacks(order.id);
    res.json({
      payment: order,
      tenant: tenant || null,
      bot: bot || null,
      user: user || null,
      callbacks,
    });
  } catch (error) {
    console.error('Super Admin Hamyon payment detail error:', error);
    res.status(500).json({ error: 'To‘lov tafsilotini yuklab bo‘lmadi.' });
  }
});

router.post('/hamyon/payments/:paymentId/reconcile', async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      action: z.enum(['APPROVE_PAID', 'MARK_CANCELLED']),
      note: z.string().trim().min(5, 'Kamida 5 belgili asosli izoh kiriting.').max(400),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Ma’lumotlar noto‘g‘ri.' });
    return;
  }

  try {
    const order = await PaymentOrchestrator.findOrderByIdentifier(String(req.params['paymentId'] || ''));
    if (!order) {
      res.status(404).json({ error: 'To‘lov topilmadi.' });
      return;
    }
    const out = await PaymentReconciliationService.manualReconcile({
      orderId: order.id,
      adminId: req.auth!.userId,
      action: parsed.data.action,
      note: parsed.data.note,
      ipAddress: reqIp(req),
    });
    if (!out.ok) {
      res.status((out as { status?: number }).status || 400).json({ error: out.error });
      return;
    }
    res.json(out);
  } catch (error) {
    console.error('Super Admin Hamyon reconcile error:', error);
    res.status(500).json({ error: 'Qo‘lda muvofiqlashtirishda xatolik yuz berdi.' });
  }
});

// ==================== SUPER ADMIN AI ASSISTANT SETTINGS ====================
router.get('/ai/settings', async (_req, res) => {
  try {
    await ensureAiIntegrationSeeded();
    const aiCfg = await reloadAiSettingsFromDb();
    const promptVersions = await db
      .select()
      .from(configurationVersions)
      .where(eq(configurationVersions.scopeType, 'AI_PROMPT'))
      .orderBy(desc(configurationVersions.version))
      .limit(20);
    const aiLogs = await db
      .select()
      .from(systemLogs)
      .where(eq(systemLogs.category, 'AI_ASSISTANT'))
      .orderBy(desc(systemLogs.createdAt))
      .limit(20);

    res.json({
      settings: getPublicAiSettings(aiCfg),
      promptVersions,
      recentErrors: aiLogs,
    });
  } catch (error) {
    console.error('Get AI settings error:', error);
    res.status(500).json({ error: 'AI sozlamalarini yuklab bo‘lmadi.' });
  }
});

router.put('/ai/settings', async (req: AuthedRequest, res) => {
  const schema = z.object({
    provider: z.string().trim().min(2).max(40).optional(),
    baseUrl: z.string().trim().max(300).optional(),
    newApiKey: z.string().trim().max(300).optional(),
    modelName: z.string().trim().min(2).max(100).optional(),
    systemPrompt: z.string().trim().min(20, 'System Prompt kamida 20 ta belgi bo‘lsin.').max(8000).optional(),
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z.number().int().min(128).max(8192).optional(),
    timeoutMs: z.number().int().min(3000).max(60000).optional(),
    maxHistory: z.number().int().min(2).max(30).optional(),
    retentionDays: z.number().int().min(1).max(365).optional(),
    isEnabled: z.boolean().optional(),
    clientAdminEnabled: z.boolean().optional(),
    superAdminEnabled: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'AI sozlamalari noto‘g‘ri.' });
    return;
  }

  if (parsed.data.baseUrl) {
    try {
      const u = new URL(parsed.data.baseUrl);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') {
        res.status(400).json({ error: 'AI API Base URL faqat https:// yoki http:// bo‘lishi kerak.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'AI API Base URL formati noto‘g‘ri.' });
      return;
    }
  }

  try {
    const prev = await reloadAiSettingsFromDb();
    const updated = await saveAiSettingsToDb({
      actorId: req.auth!.userId,
      ...parsed.data,
    });

    await recordConfigAudit({
      actorId: req.auth!.userId,
      settingKey: 'integration.gemini_ai',
      scopeType: 'INTEGRATION',
      scopeId: updated.integrationId,
      action: parsed.data.newApiKey ? 'AI_API_KEY_UPDATED' : 'AI_SETTINGS_UPDATED',
      oldValueMasked: `${prev.modelName} · ${prev.apiKeySet ? prev.apiKeyMasked : 'NO_KEY'}`,
      newValueMasked: `${updated.modelName} · ${updated.apiKeySet ? updated.apiKeyMasked : 'NO_KEY'} · v${updated.promptVersion}`,
      ipAddress: reqIp(req),
    });
    await notifyConfigChanged('AI_SETTINGS', updated.integrationId || 'global');
    broadcastToSuperAdmin('config:updated', { scopeType: 'AI_SETTINGS', modelName: updated.modelName });

    res.json({
      ok: true,
      settings: getPublicAiSettings(updated),
      message: 'AI sozlamalari saqlandi va server restartisiz kuchga kirdi.',
    });
  } catch (error) {
    console.error('Save AI settings error:', error);
    res.status(500).json({ error: 'AI sozlamalarini saqlab bo‘lmadi.' });
  }
});

router.post('/ai/test-connection', async (_req, res) => {
  try {
    await ensureAiIntegrationSeeded();
    const aiCfg = await reloadAiSettingsFromDb();
    if (!aiCfg.apiKey) {
      res.status(400).json({
        ok: false,
        status: 'NOT_CONFIGURED',
        message: 'Gemini API kaliti kiritilmagan. Avval API kalitni saqlang.',
      });
      return;
    }

    const resp = await generateAiResponse({
      settings: aiCfg,
      systemInstruction: 'Siz ulanish tekshiruvchi yordamchisiz. Faqat qisqa "OK" deb javob bering.',
      history: [],
      userMessage: 'Aloqa testi: OK deb javob bering.',
    });

    if (aiCfg.integrationId) {
      await db
        .update(integrationSettings)
        .set({
          connectionStatus: resp.ok ? 'CONNECTED' : 'ERROR',
          lastVerifiedAt: resp.ok ? new Date() : aiCfg.lastVerifiedAt,
          lastError: resp.ok ? null : resp.error || 'Ulanish xatosi',
          updatedAt: new Date(),
        })
        .where(eq(integrationSettings.id, aiCfg.integrationId));
      await reloadAiSettingsFromDb();
    }

    res.json({
      ok: resp.ok,
      status: resp.ok ? 'CONNECTED' : 'ERROR',
      message: resp.ok
        ? `AI provider (${aiCfg.modelName}) bilan aloqa tasdiqlandi.`
        : resp.error || 'AI provider bilan aloqa o‘rnatib bo‘lmadi.',
    });
  } catch (error) {
    console.error('AI test connection error:', error);
    res.status(500).json({ ok: false, error: 'AI ulanishini tekshirib bo‘lmadi.' });
  }
});

router.post('/ai/test-prompt', async (req: AuthedRequest, res) => {
  const schema = z.object({
    prompt: z.string().trim().min(1).max(1500),
    contextKey: z.string().trim().max(100).optional(),
    role: z.enum(['SUPER_ADMIN', 'CLIENT_ADMIN']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Sinov savolini kiriting.' });
    return;
  }

  try {
    const aiCfg = await reloadAiSettingsFromDb();
    const targetRole = parsed.data.role || 'SUPER_ADMIN';
    const ctxRes = sanitizeContextForRole({ contextKey: parsed.data.contextKey || 'ca.pricing.max_amount' }, targetRole);
    const ctx = ctxRes.context || sanitizeContextForRole({ page: 'Test', field: 'Test elementi' }, targetRole).context!;
    const sys = buildSystemInstruction(aiCfg, targetRole, ctx, targetRole === 'CLIENT_ADMIN' ? 1 : null);
    const resp = await generateAiResponse({
      settings: aiCfg,
      systemInstruction: sys,
      history: [],
      userMessage: parsed.data.prompt,
    });
    if (!resp.ok) {
      res.status(502).json({ ok: false, error: resp.error || 'AI javob bermadi.' });
      return;
    }
    res.json({ ok: true, response: resp.text, modelName: aiCfg.modelName, context: ctx });
  } catch (error) {
    console.error('AI test prompt error:', error);
    res.status(500).json({ ok: false, error: 'Sinov so‘rovida xatolik.' });
  }
});

// ==================== CONFIGURATION AUDIT & VERSIONS ====================
router.get('/config-audit', async (_req, res) => {
  try {
    const audits = await db
      .select()
      .from(configurationAuditLogs)
      .orderBy(desc(configurationAuditLogs.createdAt))
      .limit(100);
    const versions = await db
      .select()
      .from(configurationVersions)
      .orderBy(desc(configurationVersions.createdAt))
      .limit(50);
    res.json({ auditLogs: audits, versions });
  } catch (error) {
    console.error('Config audit error:', error);
    res.status(500).json({ error: 'Konfiguratsiya tarixini yuklab bo‘lmadi.' });
  }
});

// ==================== GLOBAL TEMPLATES ====================
router.get('/templates', async (_req, res) => {
  try {
    const rows = await db.select().from(globalTemplates).orderBy(globalTemplates.id);
    res.json({ templates: rows });
  } catch (error) {
    console.error('Templates error:', error);
    res.status(500).json({ error: 'Shablonlarni yuklab bo‘lmadi.' });
  }
});

router.put('/templates/:key', async (req, res) => {
  const key = req.params['key'] || '';
  const schema = z.object({
    title: z.string().trim().min(2).max(120),
    content: z.string().trim().min(1).max(3000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Shablon matni noto‘g‘ri.' });
    return;
  }
  try {
    const [updated] = await db
      .update(globalTemplates)
      .set({
        title: parsed.data.title,
        content: parsed.data.content,
        updatedAt: new Date(),
      })
      .where(eq(globalTemplates.key, key))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Shablon topilmadi.' });
      return;
    }
    res.json({ template: updated });
  } catch (error) {
    console.error('Update template error:', error);
    res.status(500).json({ error: 'Shablonni saqlab bo‘lmadi.' });
  }
});

// ==================== MONITORING ====================
router.get('/monitoring', async (req, res) => {
  try {
    const tenantIdFilter = req.query['tenantId'] ? Number(req.query['tenantId']) : null;
    const wh = tenantIdFilter
      ? await db
          .select()
          .from(webhookLogs)
          .where(eq(webhookLogs.tenantId, tenantIdFilter))
          .orderBy(desc(webhookLogs.createdAt))
          .limit(50)
      : await db.select().from(webhookLogs).orderBy(desc(webhookLogs.createdAt)).limit(50);

    const audits = tenantIdFilter
      ? await db
          .select()
          .from(authAuditLogs)
          .where(eq(authAuditLogs.tenantId, tenantIdFilter))
          .orderBy(desc(authAuditLogs.createdAt))
          .limit(50)
      : await db.select().from(authAuditLogs).orderBy(desc(authAuditLogs.createdAt)).limit(50);

    const sys = tenantIdFilter
      ? await db
          .select()
          .from(systemLogs)
          .where(eq(systemLogs.tenantId, tenantIdFilter))
          .orderBy(desc(systemLogs.createdAt))
          .limit(50)
      : await db.select().from(systemLogs).orderBy(desc(systemLogs.createdAt)).limit(50);

    res.json({ webhookLogs: wh, authAuditLogs: audits, systemLogs: sys });
  } catch (error) {
    console.error('Monitoring error:', error);
    res.status(500).json({ error: 'Loglarni yuklab bo‘lmadi.' });
  }
});

// ==================== PROJECT KNOWLEDGE CENTER (STRICT SUPER_ADMIN ONLY) ====================
router.get('/knowledge', async (_req, res) => {
  try {
    const snapshot = await buildKnowledgeSnapshot(false);
    const fullMarkdown = buildFullMarkdown(snapshot);
    const copyChunks = buildMarkdownCopyChunks(snapshot);
    res.json({
      snapshot,
      fullMarkdown,
      copyChunks,
    });
  } catch (error) {
    console.error('Knowledge center load error:', error);
    res.status(500).json({ error: 'Loyiha xotirasini yuklab bo‘lmadi.' });
  }
});

router.post('/knowledge/refresh', async (req: AuthedRequest, res) => {
  try {
    const snapshot = await buildKnowledgeSnapshot(true);
    const fullMarkdown = buildFullMarkdown(snapshot);
    const copyChunks = buildMarkdownCopyChunks(snapshot);
    await db.insert(systemLogs).values({
      level: 'INFO',
      category: 'KNOWLEDGE_CENTER',
      message: `Loyiha xotirasi qayta sinxronizatsiya qilindi (${snapshot.version}, holat: ${snapshot.syncStatus}, endpointlar: ${snapshot.codeStats.endpointsCount}, jadvallar: ${snapshot.codeStats.dbTablesInSchema}).`,
      meta: {
        actorId: req.auth?.userId ?? null,
        syncStatus: snapshot.syncStatus,
        discrepanciesCount: snapshot.discrepancies.length,
        undocumentedEndpoints: snapshot.undocumentedItems.endpoints.length,
      },
    });
    res.json({
      snapshot,
      fullMarkdown,
      copyChunks,
    });
  } catch (error) {
    console.error('Knowledge center refresh error:', error);
    res.status(500).json({ error: 'Hujjatlarni qayta sinxronizatsiya qilib bo‘lmadi.' });
  }
});

router.get('/knowledge/sections/:sectionId', async (req, res) => {
  try {
    const sectionId = String(req.params['sectionId'] || '').trim();
    const snapshot = await buildKnowledgeSnapshot(false);
    const section = snapshot.sections.find((s) => s.id === sectionId);
    if (!section) {
      res.status(404).json({ error: 'Bo‘lim topilmadi.' });
      return;
    }
    res.json({ section });
  } catch (error) {
    console.error('Knowledge section error:', error);
    res.status(500).json({ error: 'Bo‘limni yuklab bo‘lmadi.' });
  }
});

router.get('/knowledge/export/markdown', async (_req, res) => {
  try {
    const snapshot = await buildKnowledgeSnapshot(false);
    const markdown = buildFullMarkdown(snapshot);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="efootball-market-saas-knowledge-${snapshot.version}.md"`);
    res.send(markdown);
  } catch (error) {
    console.error('Knowledge markdown export error:', error);
    res.status(500).json({ error: 'Markdown eksport qilib bo‘lmadi.' });
  }
});

router.get('/knowledge/export/json', async (_req, res) => {
  try {
    const snapshot = await buildKnowledgeSnapshot(false);
    const payload = buildExportJson(snapshot);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="efootball-market-saas-knowledge-${snapshot.version}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (error) {
    console.error('Knowledge json export error:', error);
    res.status(500).json({ error: 'JSON eksport qilib bo‘lmadi.' });
  }
});

export default router;
