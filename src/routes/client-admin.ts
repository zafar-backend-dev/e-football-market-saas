import { Router } from 'express';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  balanceLedger,
  balances,
  broadcastCampaigns,
  broadcastMessages,
  listingImages,
  listings,
  listingStatusHistory,
  paymentOrders,
  paymentTransactions,
  pricingTiers,
  systemLogs,
  telegramBots,
  telegramChannels,
  tenantGuarantorAdmins,
  tenantSettings,
  tenantUsers,
  webhookLogs,
} from '../db/schema.ts';
import { decryptSecret, isSafeUrl } from '../lib/crypto.ts';
import { validateExchangeInput } from '../lib/exchange.ts';
import { getTenantHamyonStatus } from '../lib/payments.ts';
import {
  getTenantListingImagesMetaMap,
  loadListingImageBinariesForTelegram,
} from '../lib/image-storage.ts';
import {
  buildChannelListingInlineKeyboard,
  buildTelegramListingHtml,
  buildTelegramProfileUrl,
  escapeHtml,
  isValidBotTokenFormat,
  isValidChannelIdFormat,
  normalizeChannelUsername,
  normalizeTelegramUsername,
  stripLeadingAt,
  telegramCheckChannelPermission,
  telegramSendMediaGroupBinary,
  telegramSendMessage,
  telegramSendPhoto,
  telegramSendPhotoBinary,
  telegramVisibleLength,
} from '../lib/telegram.ts';
import { loadListingCustomEmojiMap } from '../lib/listing-template-config.ts';
import { markChannelListingAsSold } from '../lib/telegram-bot-engine.ts';
import { broadcastToTenant } from '../lib/ws.ts';
import { type AuthedRequest, requireAdminAuth, requireClientTenant } from '../middleware/auth.ts';

const router = Router();
router.use(requireAdminAuth, requireClientTenant);

// Server-authoritative listing fee calculator
export async function calculateTenantListingFee(tenantId: number, priceUzs: number): Promise<number> {
  const tiers = await db
    .select()
    .from(pricingTiers)
    .where(and(eq(pricingTiers.tenantId, tenantId), eq(pricingTiers.isActive, true)))
    .orderBy(asc(pricingTiers.minPriceUzs));
  if (tiers.length === 0) return 3000;
  const matched = tiers.find((t) => priceUzs >= t.minPriceUzs && priceUzs <= t.maxPriceUzs);
  return matched ? matched.feeUzs : (tiers[tiers.length - 1]?.feeUzs ?? 3000);
}

// ==================== CLIENT ADMIN DASHBOARD ====================
router.get('/dashboard', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const days = Math.min(Math.max(Number(req.query['days'] || 14), 7), 90);

  try {
    const allUsers = await db.select().from(tenantUsers).where(eq(tenantUsers.tenantId, tenantId));
    const allListings = await db.select().from(listings).where(eq(listings.tenantId, tenantId));
    const allOrders = await db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.tenantId, tenantId))
      .orderBy(desc(paymentOrders.createdAt));

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const paidOrders = allOrders.filter((o) => o.status === 'PAID');
    const todayRevenue = paidOrders
      .filter((o) => (o.paidAt || o.createdAt) >= startOfToday)
      .reduce((s, o) => s + o.uniqueAmountUzs, 0);
    const monthlyRevenue = paidOrders
      .filter((o) => (o.paidAt || o.createdAt) >= startOfMonth)
      .reduce((s, o) => s + o.uniqueAmountUzs, 0);
    const totalTopups = paidOrders
      .filter((o) => o.paymentType === 'BALANCE_TOPUP')
      .reduce((s, o) => s + o.uniqueAmountUzs, 0);
    const listingPaymentsTotal = paidOrders
      .filter((o) => o.paymentType === 'LISTING_PAYMENT')
      .reduce((s, o) => s + o.uniqueAmountUzs, 0);

    // Build daily series
    const chartMap = new Map<string, { date: string; revenue: number; listings: number; users: number }>();
    const now = Date.now();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now - i * 86400_000);
      const key = d.toISOString().slice(0, 10);
      chartMap.set(key, { date: key.slice(5), revenue: 0, listings: 0, users: 0 });
    }
    for (const o of paidOrders) {
      const row = chartMap.get((o.paidAt || o.createdAt).toISOString().slice(0, 10));
      if (row) row.revenue += o.uniqueAmountUzs;
    }
    for (const l of allListings) {
      const row = chartMap.get(l.createdAt.toISOString().slice(0, 10));
      if (row) row.listings += 1;
    }
    for (const u of allUsers) {
      const row = chartMap.get(u.createdAt.toISOString().slice(0, 10));
      if (row) row.users += 1;
    }

    const sellCount = allListings.filter((l) => l.type === 'SELL').length;
    const buyCount = allListings.filter((l) => l.type === 'BUY').length;

    const userListingCount = new Map<number, number>();
    for (const l of allListings) {
      userListingCount.set(l.userId, (userListingCount.get(l.userId) ?? 0) + 1);
    }
    const topUsers = [...allUsers]
      .sort((a, b) => (userListingCount.get(b.id) ?? 0) - (userListingCount.get(a.id) ?? 0))
      .slice(0, 5)
      .map((u) => ({
        id: u.id,
        firstName: u.firstName,
        username: u.username,
        listingsCount: userListingCount.get(u.id) ?? 0,
      }));

    res.json({
      stats: {
        totalUsers: allUsers.length,
        todayNewUsers: allUsers.filter((u) => u.createdAt >= startOfToday).length,
        activeListings: allListings.filter((l) => l.status === 'ACTIVE').length,
        pendingModeration: allListings.filter((l) => l.status === 'PENDING_MODERATION').length,
        rejectedListings: allListings.filter((l) => l.status === 'REJECTED').length,
        completedListings: allListings.filter((l) => l.status === 'SOLD' || l.status === 'EXCHANGED').length,
        todayListings: allListings.filter((l) => l.createdAt >= startOfToday).length,
        todayRevenueUzs: todayRevenue,
        monthlyRevenueUzs: monthlyRevenue,
        totalTopupsUzs: totalTopups,
        listingPaymentsUzs: listingPaymentsTotal,
        reviewRequiredOrders: allOrders.filter((o) => o.status === 'REVIEW_REQUIRED').length,
      },
      ratio: [
        { name: 'Sotish', value: sellCount },
        { name: 'Olish', value: buyCount },
      ],
      chart: Array.from(chartMap.values()),
      topUsers,
      recentOrders: allOrders.slice(0, 6).map((o) => {
        const u = allUsers.find((usr) => usr.id === o.userId);
        return {
          ...o,
          userLabel: u ? `${u.firstName}${u.username ? ` (@${u.username})` : ''}` : `#${o.userId}`,
        };
      }),
    });
  } catch (error) {
    console.error('Client dashboard error:', error);
    res.status(500).json({ error: 'Dashboard ma’lumotlarini yuklab bo‘lmadi.' });
  }
});

// ==================== LISTINGS MANAGEMENT ====================
router.get('/listings', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const statusFilter = typeof req.query['status'] === 'string' ? req.query['status'] : '';
  const typeFilter = typeof req.query['type'] === 'string' ? req.query['type'].toUpperCase() : '';
  const search = typeof req.query['search'] === 'string' ? req.query['search'].trim().toLowerCase() : '';

  try {
    const conditions = [eq(listings.tenantId, tenantId)];
    if (statusFilter && statusFilter !== 'ALL') {
      conditions.push(eq(listings.status, statusFilter));
    }
    if (typeFilter === 'SELL' || typeFilter === 'BUY') {
      conditions.push(eq(listings.type, typeFilter));
    }

    const rows = await db
      .select()
      .from(listings)
      .where(and(...conditions))
      .orderBy(desc(listings.createdAt));

    const imageMap = await getTenantListingImagesMetaMap(tenantId, true);
    const users = await db.select().from(tenantUsers).where(eq(tenantUsers.tenantId, tenantId));

    const enriched = rows
      .map((l) => {
        const owner = users.find((u) => u.id === l.userId);
        const imageItems = imageMap.get(l.id) || [];
        return {
          ...l,
          ownerName: owner ? `${owner.firstName} ${owner.lastName || ''}`.trim() : 'Noma’lum',
          ownerUsername: owner?.username || null,
          ownerTelegramId: owner?.telegramId || null,
          images: imageItems.map((im) => im.url),
          imageItems,
        };
      })
      .filter((l) => {
        if (!search) return true;
        return (
          l.listingCode.toLowerCase().includes(search) ||
          l.title.toLowerCase().includes(search) ||
          l.ownerName.toLowerCase().includes(search) ||
          (l.ownerUsername || '').toLowerCase().includes(search)
        );
      });

    res.json({ listings: enriched });
  } catch (error) {
    console.error('List listings error:', error);
    res.status(500).json({ error: 'E’lonlarni yuklab bo‘lmadi.' });
  }
});

router.put('/listings/:id', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const listingId = Number(req.params['id']);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    res.status(400).json({ error: 'E’lon ID noto‘g‘ri.' });
    return;
  }

  const schema = z.object({
    title: z.string().trim().min(4, 'Sarlavha kamida 4 ta belgi bo‘lishi kerak.').max(120),
    type: z.enum(['SELL', 'BUY']),
    priceUzs: z.number().int().min(0).max(500_000_000),
    exchangeAllowed: z.boolean(),
    exchangeOnly: z.boolean(),
    googleLinked: z.boolean(),
    gameCenterLinked: z.boolean(),
    teamStrength: z.number().int().min(1000).max(4000).nullable().optional(),
    description: z.string().trim().max(1500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'E’lon ma’lumotlari noto‘g‘ri.' });
    return;
  }

  try {
    const [existing] = await db
      .select()
      .from(listings)
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'E’lon topilmadi.' });
      return;
    }

    const exchangeCheck = validateExchangeInput(
      {
        exchangeAllowed: parsed.data.exchangeAllowed,
        exchangeOnly: parsed.data.exchangeOnly,
      },
      parsed.data.type,
    );
    if (!exchangeCheck.ok) {
      res.status(400).json({ error: exchangeCheck.error });
      return;
    }

    const isBuy = parsed.data.type === 'BUY';
    if (isBuy && parsed.data.priceUzs <= 0) {
      res.status(400).json({ error: 'Xaridor budjeti musbat son bo‘lishi kerak.' });
      return;
    }
    if (!isBuy && !exchangeCheck.value.exchangeOnly && parsed.data.priceUzs <= 0) {
      res.status(400).json({ error: 'Akkaunt narxi musbat son bo‘lishi kerak.' });
      return;
    }
    if (isBuy && parsed.data.description.trim().length < 3) {
      res.status(400).json({ error: 'Qanday akkaunt kerakligini (talabni) kiriting.' });
      return;
    }

    const [updated] = await db
      .update(listings)
      .set({
        title: parsed.data.title,
        type: parsed.data.type,
        priceUzs: isBuy ? parsed.data.priceUzs : exchangeCheck.value.exchangeOnly ? 0 : parsed.data.priceUzs,
        exchangeAllowed: exchangeCheck.value.exchangeAllowed,
        exchangeOnly: exchangeCheck.value.exchangeOnly,
        googleLinked: parsed.data.googleLinked,
        gameCenterLinked: parsed.data.gameCenterLinked,
        teamStrength: parsed.data.teamStrength ?? null,
        description: parsed.data.description,
        updatedAt: new Date(),
      })
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .returning();

    broadcastToTenant(tenantId, 'listing:updated', { listingId, status: updated?.status }, true);
    res.json({ listing: updated });
  } catch (error) {
    console.error('Edit listing error:', error);
    res.status(500).json({ error: 'E’lonni tahrirlab bo‘lmadi.' });
  }
});

router.post('/listings/:id/approve', async (req: AuthedRequest, res) => {
  // Strictly derive tenantId from server authentication context only — never trust frontend overrides
  const tenantId = req.auth!.tenantId!;
  const listingId = Number(req.params['id']);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    res.status(400).json({ error: 'E’lon ID noto‘g‘ri.' });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  if ('tenantId' in body || 'tenant_id' in body || 'channelId' in body || 'targetChannelId' in body || 'target_channel_id' in body || 'botUsername' in body || 'bot_username' in body) {
    res.status(400).json({ error: 'Tenant, kanal yoki bot parametrlarini client orqali yuborish taqiqlangan.' });
    return;
  }

  let lockAcquired = false;
  try {
    // Step 1: Verify listing belongs to authenticated tenant
    const [listing] = await db
      .select()
      .from(listings)
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .limit(1);
    if (!listing) {
      res.status(404).json({ error: 'E’lon topilmadi.' });
      return;
    }

    // Step 2: Enforce strict moderation status (prevent duplicate publishing)
    if (listing.status === 'ACTIVE' || listing.telegramMessageId) {
      res.status(409).json({ error: 'E’lon boshqa admin tomonidan allaqachon tasdiqlangan.' });
      return;
    }
    if (listing.status !== 'PENDING_MODERATION') {
      res.status(400).json({ error: 'Faqat moderatsiyadagi e’lonlarni tasdiqlash mumkin.' });
      return;
    }

    // Step 3: Load tenant channel settings strictly from database
    const [settings] = await db
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);
    const targetChannelId = (settings?.targetChannelId || '').trim();
    if (!targetChannelId) {
      res.status(400).json({ error: 'Kanal sozlanmagan.' });
      return;
    }
    if (!isValidChannelIdFormat(targetChannelId)) {
      res.status(400).json({ error: 'Kanal ID noto‘g‘ri.' });
      return;
    }
    if (!settings?.channelVerified) {
      res.status(400).json({ error: 'Botda post joylash huquqi yo‘q.' });
      return;
    }

    // Step 4: Load active guarantor admins strictly for this tenant ordered by sort_order
    const activeGuarantors = await db
      .select()
      .from(tenantGuarantorAdmins)
      .where(and(eq(tenantGuarantorAdmins.tenantId, tenantId), eq(tenantGuarantorAdmins.isActive, true)))
      .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));
    if (activeGuarantors.length === 0) {
      res.status(400).json({ error: 'Garant adminlar mavjud emas.' });
      return;
    }

    // Step 5: Load tenant's bot username & token (never hardcoded, never from frontend)
    const [bot] = await db
      .select()
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenantId))
      .limit(1);
    if (!bot || !bot.botUsername) {
      res.status(400).json({ error: 'Post joylashtirish muvaffaqiyatsiz: Tenant boti biriktirilmagan.' });
      return;
    }
    if (!bot.isVerifiedLive) {
      res.status(400).json({
        error: 'Post joylashtirish muvaffaqiyatsiz: Bot tokeni Telegram API orqali jonli tasdiqlanmagan.',
      });
      return;
    }
    const token = decryptSecret(bot.encryptedToken);
    if (!isValidBotTokenFormat(token)) {
      res.status(400).json({
        error: 'Post joylashtirish muvaffaqiyatsiz: Bot token formati noto‘g‘ri.',
      });
      return;
    }

    // Step 6: Acquire atomic idempotent publishing lock so concurrent admins cannot double-post
    const [locked] = await db
      .update(listings)
      .set({ publishLockedAt: new Date(), lastPublishError: null })
      .where(
        and(
          eq(listings.id, listingId),
          eq(listings.tenantId, tenantId),
          eq(listings.status, 'PENDING_MODERATION'),
          isNull(listings.publishLockedAt),
        ),
      )
      .returning();
    if (!locked) {
      res.status(409).json({ error: 'E’lon boshqa admin tomonidan allaqachon tasdiqlangan.' });
      return;
    }
    lockAcquired = true;

    // Step 7: Re-verify live bot posting permission right before publishing
    const permCheck = await telegramCheckChannelPermission(token, targetChannelId);
    if (!permCheck.ok || !permCheck.canPost) {
      const errMsg = permCheck.error || 'Botda post joylash huquqi yo‘q.';
      await db
        .update(listings)
        .set({ publishLockedAt: null, lastPublishError: errMsg, updatedAt: new Date() })
        .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)));
      lockAcquired = false;

      if (permCheck.errorCode === 'BOT_NOT_IN_CHANNEL' || permCheck.errorCode === 'NO_POST_PERMISSION') {
        await db
          .update(tenantSettings)
          .set({ channelVerified: false, updatedAt: new Date() })
          .where(eq(tenantSettings.tenantId, tenantId));
      }

      await db.insert(systemLogs).values({
        tenantId,
        level: 'ERROR',
        category: 'BOT_API',
        message: `Kanal huquqi tekshiruv xatosi (#${listing.listingCode}): ${errMsg}`,
        meta: { listingId, channelId: targetChannelId, errorCode: permCheck.errorCode },
      });
      res.status(400).json({ error: `Post joylashtirish muvaffaqiyatsiz: ${errMsg}` });
      return;
    }

    // Step 8: Fetch owner info & build dynamic HTML post from DB only (zero hardcoded usernames)
    const [ownerRow] = await db
      .select({
        telegramId: tenantUsers.telegramId,
        username: tenantUsers.username,
      })
      .from(tenantUsers)
      .where(and(eq(tenantUsers.id, listing.userId), eq(tenantUsers.tenantId, tenantId)))
      .limit(1);

    const isBuyListing = listing.type === 'BUY';
    const customEmojiIds = await loadListingCustomEmojiMap(tenantId);
    const postHtml = buildTelegramListingHtml({
      listingCode: listing.listingCode,
      type: listing.type,
      title: listing.title,
      priceUzs: listing.priceUzs,
      exchangeAllowed: listing.exchangeAllowed,
      exchangeOnly: isBuyListing ? false : listing.exchangeOnly,
      googleLinked: listing.googleLinked,
      gameCenterLinked: listing.gameCenterLinked,
      teamStrength: listing.teamStrength,
      description: listing.description,
      ownerUsername: ownerRow?.username || null,
      footerText: settings?.listingFooterText || '',
      botUsername: bot.botUsername,
      guarantors: activeGuarantors.map((g) => ({
        name: g.name,
        telegramUsername: g.telegramUsername,
        profileUrl: g.profileUrl,
      })),
      customEmojiIds,
      maxVisibleLength: isBuyListing ? 4096 : 1024,
    });

    // Step 9: Build URL-only channel inline buttons (Telegram channels forbid web_app buttons)
    const channelReplyMarkup = buildChannelListingInlineKeyboard({
      listingCode: listing.listingCode,
      sellerUsername: ownerRow?.username || null,
      garantUsername: activeGuarantors[0]?.telegramUsername || null,
      botUsername: bot.botUsername,
    });

    // BUY listings are strictly text-only (no images); SELL uses real BYTEA images
    let sent: { ok: boolean; messageId?: string; error?: string; errorCode?: string };
    if (isBuyListing) {
      sent = await telegramSendMessage(token, targetChannelId, postHtml, channelReplyMarkup);
    } else {
      const binaryImages = await loadListingImageBinariesForTelegram(tenantId, listingId);
      if (binaryImages.length === 1) {
        sent = await telegramSendPhotoBinary(
          token,
          targetChannelId,
          binaryImages[0]!,
          postHtml,
          channelReplyMarkup,
        );
      } else if (binaryImages.length >= 2) {
        sent = await telegramSendMediaGroupBinary(
          token,
          targetChannelId,
          binaryImages.slice(0, 8),
          postHtml,
        );
        // Telegram sendMediaGroup does not support reply_markup -> attach via reply_to_message_id follow-up
        if (sent.ok && sent.messageId && channelReplyMarkup) {
          const followUp = await telegramSendMessage(
            token,
            targetChannelId,
            '👇 Kerakli bo‘limni tanlang:',
            channelReplyMarkup,
            undefined,
            sent.messageId,
          );
          if (!followUp.ok) {
            console.error('[client-admin] channel media group button follow-up failed', {
              tenantId,
              listingId,
              errorCode: followUp.errorCode,
            });
          }
        }
      } else {
        const imgs = await db
          .select({ url: listingImages.url })
          .from(listingImages)
          .where(and(eq(listingImages.listingId, listingId), eq(listingImages.tenantId, tenantId)))
          .orderBy(asc(listingImages.sortOrder), asc(listingImages.id));
        sent = await telegramSendPhoto(
          token,
          targetChannelId,
          imgs[0]?.url,
          postHtml,
          channelReplyMarkup,
        );
      }
    }

    if (!sent.ok || !sent.messageId) {
      const errMsg = sent.error || 'Telegram API vaqtincha ishlamayapti.';
      await db
        .update(listings)
        .set({ publishLockedAt: null, lastPublishError: errMsg, updatedAt: new Date() })
        .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)));
      lockAcquired = false;

      await db.insert(systemLogs).values({
        tenantId,
        level: 'ERROR',
        category: 'BOT_API',
        message: `Post joylashtirish muvaffaqiyatsiz (#${listing.listingCode}): ${errMsg}`,
        meta: { listingId, channelId: targetChannelId, errorCode: sent.errorCode },
      });
      await db.insert(webhookLogs).values({
        tenantId,
        botId: bot.id,
        eventType: 'channel_publish_failed',
        statusCode: 502,
        payloadSummary: `E’lon #${listing.listingCode} → ${targetChannelId}`,
        error: errMsg,
      });

      res.status(502).json({
        error: `Post joylashtirish muvaffaqiyatsiz: ${errMsg}`,
      });
      return;
    }

    // Step 10: Persist ACTIVE status, channel_id, message_id, clear lock
    const [updated] = await db
      .update(listings)
      .set({
        status: 'ACTIVE',
        rejectReason: null,
        telegramChannelId: targetChannelId,
        telegramMessageId: sent.messageId,
        publishLockedAt: null,
        lastPublishError: null,
        publishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .returning();
    lockAcquired = false;

    const note = `Post joylashtirildi (message_id: ${sent.messageId}).`;
    await db.insert(listingStatusHistory).values({
      tenantId,
      listingId,
      fromStatus: listing.status,
      toStatus: 'ACTIVE',
      changedByAdminId: req.auth!.userId,
      note,
    });
    await db.insert(webhookLogs).values({
      tenantId,
      botId: bot.id,
      eventType: 'channel_published',
      statusCode: 200,
      payloadSummary: `E’lon #${listing.listingCode} kanalga joylandi (message_id: ${sent.messageId})`,
    });

    // Step 11: Best-effort owner notification
    if (ownerRow?.telegramId) {
      const chHandle = stripLeadingAt(settings?.channelUsername || '');
      const linkLine = chHandle
        ? `\nPost havolasi: https://t.me/${escapeHtml(chHandle)}/${escapeHtml(sent.messageId)}`
        : '';
      await telegramSendMessage(
        token,
        ownerRow.telegramId,
        `<b>Tabriklaymiz!</b> #${escapeHtml(listing.listingCode)} e’loningiz tasdiqlandi va kanalga joylashtirildi.${linkLine}`,
      ).catch(() => {});
    }

    broadcastToTenant(tenantId, 'listing:updated', { listingId, status: 'ACTIVE' }, true);
    res.json({
      listing: updated,
      note,
      messageId: sent.messageId,
      channelId: targetChannelId,
    });
  } catch (error) {
    if (lockAcquired) {
      await db
        .update(listings)
        .set({ publishLockedAt: null, lastPublishError: 'Telegram API vaqtincha ishlamayapti.' })
        .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
        .catch(() => {});
    }
    console.error('Approve listing error:', error);
    res.status(500).json({ error: 'Post joylashtirish muvaffaqiyatsiz: Telegram API vaqtincha ishlamayapti.' });
  }
});

router.get('/listings/:id/preview', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const listingId = Number(req.params['id']);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    res.status(400).json({ error: 'E’lon ID noto‘g‘ri.' });
    return;
  }
  try {
    const [listing] = await db
      .select()
      .from(listings)
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .limit(1);
    if (!listing) {
      res.status(404).json({ error: 'E’lon topilmadi.' });
      return;
    }

    const [ownerRow] = await db
      .select({ username: tenantUsers.username })
      .from(tenantUsers)
      .where(and(eq(tenantUsers.id, listing.userId), eq(tenantUsers.tenantId, tenantId)))
      .limit(1);

    const activeGuarantors = await db
      .select()
      .from(tenantGuarantorAdmins)
      .where(and(eq(tenantGuarantorAdmins.tenantId, tenantId), eq(tenantGuarantorAdmins.isActive, true)))
      .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));

    const [bot] = await db
      .select({ botUsername: telegramBots.botUsername })
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenantId))
      .limit(1);

    const [settings] = await db
      .select({ listingFooterText: tenantSettings.listingFooterText })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);

    const isBuyListing = listing.type === 'BUY';
    const customEmojiIds = await loadListingCustomEmojiMap(tenantId);
    const html = buildTelegramListingHtml({
      listingCode: listing.listingCode,
      type: listing.type,
      title: listing.title,
      priceUzs: listing.priceUzs,
      exchangeAllowed: listing.exchangeAllowed,
      exchangeOnly: isBuyListing ? false : listing.exchangeOnly,
      googleLinked: listing.googleLinked,
      gameCenterLinked: listing.gameCenterLinked,
      teamStrength: listing.teamStrength,
      description: listing.description,
      ownerUsername: ownerRow?.username || null,
      footerText: settings?.listingFooterText || '',
      botUsername: bot?.botUsername || '',
      guarantors: activeGuarantors.map((g) => ({
        name: g.name,
        telegramUsername: g.telegramUsername,
        profileUrl: g.profileUrl,
      })),
      customEmojiIds,
      maxVisibleLength: isBuyListing ? 4096 : 1024,
    });

    res.json({
      html,
      visibleLength: telegramVisibleLength(html),
    });
  } catch (error) {
    console.error('Preview listing error:', error);
    res.status(500).json({ error: 'E’lon ko‘rinishini shakllantirib bo‘lmadi.' });
  }
});

router.post('/listings/:id/reject', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const listingId = Number(req.params['id']);
  const schema = z.object({ reason: z.string().trim().min(3, 'Rad etish sababini kiriting').max(400) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Sabab kiriting.' });
    return;
  }

  try {
    const [listing] = await db
      .select()
      .from(listings)
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .limit(1);
    if (!listing) {
      res.status(404).json({ error: 'E’lon topilmadi.' });
      return;
    }

    const [updated] = await db
      .update(listings)
      .set({
        status: 'REJECTED',
        rejectReason: parsed.data.reason,
        updatedAt: new Date(),
      })
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .returning();

    await db.insert(listingStatusHistory).values({
      tenantId,
      listingId,
      fromStatus: listing.status,
      toStatus: 'REJECTED',
      changedByAdminId: req.auth!.userId,
      note: parsed.data.reason,
    });

    broadcastToTenant(tenantId, 'listing:updated', { listingId, status: 'REJECTED' }, true);
    res.json({ listing: updated });
  } catch (error) {
    console.error('Reject listing error:', error);
    res.status(500).json({ error: 'E’lonni rad etib bo‘lmadi.' });
  }
});

router.post('/listings/:id/status', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const listingId = Number(req.params['id']);
  const schema = z.object({
    status: z.enum(['ACTIVE', 'SOLD', 'EXCHANGED', 'EXPIRED', 'DELETED', 'PENDING_MODERATION']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Holat noto‘g‘ri.' });
    return;
  }
  try {
    const [listing] = await db
      .select()
      .from(listings)
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .limit(1);
    if (!listing) {
      res.status(404).json({ error: 'E’lon topilmadi.' });
      return;
    }
    const [updated] = await db
      .update(listings)
      .set({ status: parsed.data.status, updatedAt: new Date() })
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId)))
      .returning();
    await db.insert(listingStatusHistory).values({
      tenantId,
      listingId,
      fromStatus: listing.status,
      toStatus: parsed.data.status,
      changedByAdminId: req.auth!.userId,
      note: 'Holat admin tomonidan yangilandi',
    });
    let channelSync: { ok: boolean; action: string; reason?: string } | undefined;
    if (parsed.data.status === 'SOLD' && updated) {
      channelSync = await markChannelListingAsSold(updated, { id: tenantId });
    }
    broadcastToTenant(tenantId, 'listing:updated', { listingId, status: parsed.data.status }, true);
    res.json({ listing: updated, ...(channelSync ? { channelSync } : {}) });
  } catch (error) {
    console.error('Listing status error:', error);
    res.status(500).json({ error: 'Holatni yangilab bo‘lmadi.' });
  }
});

// ==================== PRICING TIERS ====================
const tierSchema = z.object({
  minPriceUzs: z.number().int().min(0),
  maxPriceUzs: z.number().int().min(1),
  feeUzs: z.number().int().min(0),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

router.get('/pricing-tiers', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  try {
    const rows = await db
      .select()
      .from(pricingTiers)
      .where(eq(pricingTiers.tenantId, tenantId))
      .orderBy(asc(pricingTiers.sortOrder), asc(pricingTiers.minPriceUzs));
    res.json({ tiers: rows });
  } catch (error) {
    console.error('Get pricing tiers error:', error);
    res.status(500).json({ error: 'Tariflarni yuklab bo‘lmadi.' });
  }
});

router.post('/pricing-tiers', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const parsed = tierSchema.safeParse(req.body);
  if (!parsed.success || parsed.data.minPriceUzs >= parsed.data.maxPriceUzs) {
    res.status(400).json({ error: 'Narx chegaralari noto‘g‘ri (min < max bo‘lishi shart).' });
    return;
  }

  try {
    const existing = await db.select().from(pricingTiers).where(eq(pricingTiers.tenantId, tenantId));
    const overlaps = existing.some(
      (t) =>
        t.isActive &&
        parsed.data.isActive &&
        parsed.data.minPriceUzs <= t.maxPriceUzs &&
        parsed.data.maxPriceUzs >= t.minPriceUzs,
    );
    if (overlaps) {
      res.status(409).json({
        error: 'Ushbu narx diapazoni mavjud faol tarif bilan kesishadi. Chegaralarni to‘g‘rilang.',
      });
      return;
    }

    const [created] = await db
      .insert(pricingTiers)
      .values({ tenantId, ...parsed.data })
      .returning();
    res.status(201).json({ tier: created });
  } catch (error) {
    console.error('Create tier error:', error);
    res.status(500).json({ error: 'Tarif yaratib bo‘lmadi.' });
  }
});

router.put('/pricing-tiers/:id', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const tierId = Number(req.params['id']);
  const parsed = tierSchema.safeParse(req.body);
  if (!Number.isInteger(tierId) || !parsed.success || parsed.data.minPriceUzs >= parsed.data.maxPriceUzs) {
    res.status(400).json({ error: 'Tarif ma’lumotlari noto‘g‘ri.' });
    return;
  }

  try {
    const others = await db
      .select()
      .from(pricingTiers)
      .where(and(eq(pricingTiers.tenantId, tenantId), ne(pricingTiers.id, tierId)));
    const overlaps = others.some(
      (t) =>
        t.isActive &&
        parsed.data.isActive &&
        parsed.data.minPriceUzs <= t.maxPriceUzs &&
        parsed.data.maxPriceUzs >= t.minPriceUzs,
    );
    if (overlaps) {
      res.status(409).json({ error: 'Bu diapazon boshqa faol tarif bilan kesishadi.' });
      return;
    }

    const [updated] = await db
      .update(pricingTiers)
      .set(parsed.data)
      .where(and(eq(pricingTiers.id, tierId), eq(pricingTiers.tenantId, tenantId)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Tarif topilmadi.' });
      return;
    }
    res.json({ tier: updated });
  } catch (error) {
    console.error('Update tier error:', error);
    res.status(500).json({ error: 'Tarifni yangilab bo‘lmadi.' });
  }
});

router.delete('/pricing-tiers/:id', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const tierId = Number(req.params['id']);
  try {
    await db
      .delete(pricingTiers)
      .where(and(eq(pricingTiers.id, tierId), eq(pricingTiers.tenantId, tenantId)));
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete tier error:', error);
    res.status(500).json({ error: 'Tarifni o‘chirib bo‘lmadi.' });
  }
});

// ==================== USERS & LEDGER BALANCES ====================
router.get('/users', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const search = typeof req.query['search'] === 'string' ? req.query['search'].trim().toLowerCase() : '';
  try {
    const users = await db
      .select()
      .from(tenantUsers)
      .where(eq(tenantUsers.tenantId, tenantId))
      .orderBy(desc(tenantUsers.createdAt));
    const bals = await db.select().from(balances).where(eq(balances.tenantId, tenantId));
    const listingCounts = await db
      .select({ userId: listings.userId, count: sql<number>`count(*)::int` })
      .from(listings)
      .where(eq(listings.tenantId, tenantId))
      .groupBy(listings.userId);

    const enriched = users
      .map((u) => ({
        ...u,
        balanceUzs: bals.find((b) => b.userId === u.id)?.amountUzs ?? 0,
        listingsCount: listingCounts.find((l) => l.userId === u.id)?.count ?? 0,
      }))
      .filter((u) => {
        if (!search) return true;
        return (
          u.telegramId.includes(search) ||
          (u.username || '').toLowerCase().includes(search) ||
          u.firstName.toLowerCase().includes(search) ||
          (u.lastName || '').toLowerCase().includes(search)
        );
      });

    res.json({ users: enriched });
  } catch (error) {
    console.error('List users error:', error);
    res.status(500).json({ error: 'Foydalanuvchilarni yuklab bo‘lmadi.' });
  }
});

router.get('/users/:id', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const userId = Number(req.params['id']);
  try {
    const [user] = await db
      .select()
      .from(tenantUsers)
      .where(and(eq(tenantUsers.id, userId), eq(tenantUsers.tenantId, tenantId)))
      .limit(1);
    if (!user) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    const [bal] = await db
      .select()
      .from(balances)
      .where(and(eq(balances.tenantId, tenantId), eq(balances.userId, userId)))
      .limit(1);
    const ledger = await db
      .select()
      .from(balanceLedger)
      .where(and(eq(balanceLedger.tenantId, tenantId), eq(balanceLedger.userId, userId)))
      .orderBy(desc(balanceLedger.createdAt))
      .limit(40);
    const userListings = await db
      .select()
      .from(listings)
      .where(and(eq(listings.tenantId, tenantId), eq(listings.userId, userId)))
      .orderBy(desc(listings.createdAt));

    res.json({ user, balanceUzs: bal?.amountUzs ?? 0, ledger, listings: userListings });
  } catch (error) {
    console.error('User detail error:', error);
    res.status(500).json({ error: 'Profilni yuklab bo‘lmadi.' });
  }
});

router.post('/users/:id/block', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const userId = Number(req.params['id']);
  await db
    .update(tenantUsers)
    .set({ status: 'BLOCKED', updatedAt: new Date() })
    .where(and(eq(tenantUsers.id, userId), eq(tenantUsers.tenantId, tenantId)));
  res.json({ ok: true });
});

router.post('/users/:id/unblock', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const userId = Number(req.params['id']);
  await db
    .update(tenantUsers)
    .set({ status: 'ACTIVE', updatedAt: new Date() })
    .where(and(eq(tenantUsers.id, userId), eq(tenantUsers.tenantId, tenantId)));
  res.json({ ok: true });
});

router.post('/users/:id/adjust-balance', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const userId = Number(req.params['id']);
  const schema = z.object({
    amountUzs: z.number().int().refine((v) => v !== 0, 'Summa 0 bo‘lishi mumkin emas'),
    reason: z.string().trim().min(3, 'Sababni kiritish majburiy').max(300),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Ma’lumotlar noto‘g‘ri.' });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(tenantUsers)
        .where(and(eq(tenantUsers.id, userId), eq(tenantUsers.tenantId, tenantId)))
        .limit(1);
      if (!user) throw new Error('NOT_FOUND');

      const [existingBal] = await tx
        .select()
        .from(balances)
        .where(and(eq(balances.tenantId, tenantId), eq(balances.userId, userId)))
        .limit(1);

      const current = existingBal?.amountUzs ?? 0;
      const nextBal = current + parsed.data.amountUzs;
      if (nextBal < 0) throw new Error('INSUFFICIENT');

      if (existingBal) {
        await tx
          .update(balances)
          .set({ amountUzs: nextBal, updatedAt: new Date() })
          .where(eq(balances.id, existingBal.id));
      } else {
        await tx.insert(balances).values({ tenantId, userId, amountUzs: nextBal });
      }

      const [entry] = await tx
        .insert(balanceLedger)
        .values({
          tenantId,
          userId,
          entryType: parsed.data.amountUzs > 0 ? 'ADMIN_CREDIT' : 'ADMIN_DEBIT',
          amountUzs: parsed.data.amountUzs,
          balanceAfterUzs: nextBal,
          reason: parsed.data.reason,
          adminId: req.auth!.userId,
        })
        .returning();

      return { nextBal, entry };
    });

    broadcastToTenant(tenantId, 'balance:updated', { userId, balanceUzs: result.nextBal });
    res.json(result);
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    if (error instanceof Error && error.message === 'INSUFFICIENT') {
      res.status(400).json({ error: 'Balans manfiy qiymatga tushishi mumkin emas.' });
      return;
    }
    console.error('Adjust balance error:', error);
    res.status(500).json({ error: 'Balansni yangilab bo‘lmadi.' });
  }
});

// ==================== PAYMENTS & RECONCILIATION ====================
router.get('/payments', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  try {
    const orders = await db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.tenantId, tenantId))
      .orderBy(desc(paymentOrders.createdAt));
    const users = await db.select().from(tenantUsers).where(eq(tenantUsers.tenantId, tenantId));

    res.json({
      hamyonStatus: await getTenantHamyonStatus(tenantId),
      orders: orders.map((o) => {
        const u = users.find((x) => x.id === o.userId);
        return {
          ...o,
          userLabel: u ? `${u.firstName}${u.username ? ` (@${u.username})` : ''}` : `#${o.userId}`,
        };
      }),
    });
  } catch (error) {
    console.error('Get payments error:', error);
    res.status(500).json({ error: 'To‘lovlarni yuklab bo‘lmadi.' });
  }
});

router.get('/payment-statistics', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  try {
    const orders = await db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.tenantId, tenantId));
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const paid = orders.filter((o) => o.status === 'PAID');
    const pending = orders.filter((o) =>
      ['CREATED', 'PENDING', 'WAITING', 'PREPARE', 'VERIFYING', 'CANCEL_REQUESTED'].includes(o.status),
    );
    const cancelled = orders.filter((o) => o.status === 'CANCELLED' || o.status === 'EXPIRED');
    const failed = orders.filter((o) =>
      ['FAILED', 'RECONCILIATION_REQUIRED', 'REVIEW_REQUIRED'].includes(o.status),
    );
    const totalRevenueUzs = paid.reduce((sum, o) => sum + o.baseAmountUzs, 0);
    const todayRevenueUzs = paid
      .filter((o) => o.paidAt && o.paidAt >= startOfDay)
      .reduce((sum, o) => sum + o.baseAmountUzs, 0);

    res.json({
      totalCount: orders.length,
      paidCount: paid.length,
      pendingCount: pending.length,
      cancelledCount: cancelled.length,
      failedCount: failed.length,
      totalRevenueUzs,
      todayRevenueUzs,
      hamyonStatus: await getTenantHamyonStatus(tenantId),
    });
  } catch (error) {
    console.error('Payment statistics error:', error);
    res.status(500).json({ error: 'To‘lov statistikasini yuklab bo‘lmadi.' });
  }
});

router.get('/payments/:paymentId', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const raw = String(req.params['paymentId'] || '').trim();
  const numericId = /^\d+$/.test(raw) ? Number(raw) : null;
  try {
    let order = null as typeof paymentOrders.$inferSelect | null;
    if (numericId) {
      const [byId] = await db
        .select()
        .from(paymentOrders)
        .where(and(eq(paymentOrders.id, numericId), eq(paymentOrders.tenantId, tenantId)))
        .limit(1);
      order = byId || null;
    }
    if (!order) {
      const [byTx] = await db
        .select()
        .from(paymentOrders)
        .where(and(eq(paymentOrders.providerTxId, raw), eq(paymentOrders.tenantId, tenantId)))
        .limit(1);
      order = byTx || null;
    }
    if (!order) {
      const [byCode] = await db
        .select()
        .from(paymentOrders)
        .where(and(eq(paymentOrders.orderCode, raw), eq(paymentOrders.tenantId, tenantId)))
        .limit(1);
      order = byCode || null;
    }
    if (!order) {
      res.status(404).json({ error: 'To‘lov topilmadi.' });
      return;
    }
    const [u] = await db
      .select({ id: tenantUsers.id, firstName: tenantUsers.firstName, username: tenantUsers.username, telegramId: tenantUsers.telegramId })
      .from(tenantUsers)
      .where(and(eq(tenantUsers.id, order.userId), eq(tenantUsers.tenantId, tenantId)))
      .limit(1);
    res.json({
      payment: order,
      user: u || null,
    });
  } catch (error) {
    console.error('Get client payment detail error:', error);
    res.status(500).json({ error: 'To‘lov tafsilotlarini yuklab bo‘lmadi.' });
  }
});

router.post('/payments/:orderId/reconcile', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const orderId = Number(req.params['orderId']);
  const schema = z.object({
    decision: z.enum(['APPROVE', 'REJECT']),
    providerTxId: z.string().trim().max(120).optional(),
    note: z.string().trim().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Qaror noto‘g‘ri.' });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(paymentOrders)
        .where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.tenantId, tenantId)))
        .limit(1);
      if (!order) throw new Error('NOT_FOUND');
      if (order.status === 'PAID') throw new Error('ALREADY_PAID');

      if (parsed.data.decision === 'REJECT') {
        const [updated] = await tx
          .update(paymentOrders)
          .set({ status: 'FAILED', updatedAt: new Date() })
          .where(eq(paymentOrders.id, order.id))
          .returning();
        return updated;
      }

      const txRef = parsed.data.providerTxId || `MANUAL-${req.auth!.userId}-${order.orderCode}`;
      const [updated] = await tx
        .update(paymentOrders)
        .set({
          status: 'PAID',
          providerTxId: txRef,
          paidAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, order.id))
        .returning();

      await tx
        .insert(paymentTransactions)
        .values({
          tenantId,
          paymentOrderId: order.id,
          providerTxId: txRef,
          amountUzs: order.uniqueAmountUzs,
          status: 'PAID',
          reconciled: true,
          rawMeta: { verifiedByAdminId: req.auth!.userId, note: parsed.data.note || 'Qo‘lda tasdiqlandi' },
        })
        .onConflictDoNothing();

      if (order.paymentType === 'BALANCE_TOPUP') {
        const [existingBal] = await tx
          .select()
          .from(balances)
          .where(and(eq(balances.tenantId, tenantId), eq(balances.userId, order.userId)))
          .limit(1);
        const nextBal = (existingBal?.amountUzs ?? 0) + order.baseAmountUzs;
        if (existingBal) {
          await tx
            .update(balances)
            .set({ amountUzs: nextBal, updatedAt: new Date() })
            .where(eq(balances.id, existingBal.id));
        } else {
          await tx.insert(balances).values({ tenantId, userId: order.userId, amountUzs: nextBal });
        }
        await tx.insert(balanceLedger).values({
          tenantId,
          userId: order.userId,
          entryType: 'TOPUP',
          amountUzs: order.baseAmountUzs,
          balanceAfterUzs: nextBal,
          referenceId: order.orderCode,
          reason: `Tasdiqlangan balans to‘ldirish (${order.orderCode})`,
          adminId: req.auth!.userId,
        });
      } else if (order.listingId) {
        const [settings] = await tx
          .select()
          .from(tenantSettings)
          .where(eq(tenantSettings.tenantId, tenantId))
          .limit(1);
        const nextStatus = settings?.moderationRequired === false ? 'ACTIVE' : 'PENDING_MODERATION';
        await tx
          .update(listings)
          .set({ status: nextStatus, updatedAt: new Date() })
          .where(and(eq(listings.id, order.listingId), eq(listings.tenantId, tenantId)));
      }
      return updated;
    });

    broadcastToTenant(tenantId, 'payment:updated', { orderId, status: result?.status }, true);
    res.json({ order: result });
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Buyurtma topilmadi.' });
      return;
    }
    if (error instanceof Error && error.message === 'ALREADY_PAID') {
      res.status(409).json({ error: 'Ushbu to‘lov allaqachon tasdiqlangan.' });
      return;
    }
    console.error('Reconcile payment error:', error);
    res.status(500).json({ error: 'To‘lovni qayta ishlashda xatolik.' });
  }
});

// ==================== SETTINGS, CHANNELS, GUARANTORS ====================
router.get('/settings', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  try {
    const [settings] = await db
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);
    const [bot] = await db
      .select({
        botName: telegramBots.botName,
        botUsername: telegramBots.botUsername,
        status: telegramBots.status,
      })
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenantId))
      .limit(1);
    // Explicitly exclude any secrets, tokens, webhook secrets, or Hamyon API keys
    res.json({ settings: settings || null, bot: bot || null });
  } catch (error) {
    console.error('Get client settings error:', error);
    res.status(500).json({ error: 'Sozlamalarni yuklab bo‘lmadi.' });
  }
});

router.put('/settings', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const schema = z.object({
    marketplaceTitle: z.string().trim().min(2).max(100),
    botDescription: z.string().trim().max(500).optional(),
    welcomeMessage: z.string().trim().max(1000).optional(),
    bannerUrl: z.string().trim().max(400).optional(),
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    listingFooterText: z.string().trim().max(500).optional(),
    ownerName: z.string().trim().max(100).optional(),
    ownerUsername: z.string().trim().max(100).optional(),
    ownerContactUrl: z.string().trim().max(300).optional(),
    moderationRequired: z.boolean().optional(),
    cardNumber: z.string().trim().min(12).max(30).optional(),
    cardHolder: z.string().trim().min(2).max(100).optional(),
    bankName: z.string().trim().max(100).optional(),
    paymentInstructions: z.string().trim().max(500).optional(),
    paymentNote: z.string().trim().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Sozlama qiymatlari noto‘g‘ri.' });
    return;
  }
  if (!isSafeUrl(parsed.data.bannerUrl) || !isSafeUrl(parsed.data.ownerContactUrl)) {
    res.status(400).json({ error: 'Havola formati xavfsiz emas.' });
    return;
  }
  try {
    const [updated] = await db
      .update(tenantSettings)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(tenantSettings.tenantId, tenantId))
      .returning();
    res.json({ settings: updated });
  } catch (error) {
    console.error('Update client settings error:', error);
    res.status(500).json({ error: 'Sozlamalarni saqlab bo‘lmadi.' });
  }
});

// ==================== DYNAMIC TELEGRAM SETTINGS & VERIFICATION ====================
router.get('/telegram-settings', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  try {
    const [settings] = await db
      .select({
        channelUsername: tenantSettings.channelUsername,
        targetChannelId: tenantSettings.targetChannelId,
        channelVerified: tenantSettings.channelVerified,
        channelVerifiedAt: tenantSettings.channelVerifiedAt,
        listingFooterText: tenantSettings.listingFooterText,
        updatedAt: tenantSettings.updatedAt,
      })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);

    const [bot] = await db
      .select({
        botName: telegramBots.botName,
        botUsername: telegramBots.botUsername,
        status: telegramBots.status,
        isVerifiedLive: telegramBots.isVerifiedLive,
        webhookActive: telegramBots.webhookActive,
      })
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenantId))
      .limit(1);

    const guarantors = await db
      .select()
      .from(tenantGuarantorAdmins)
      .where(eq(tenantGuarantorAdmins.tenantId, tenantId))
      .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));

    const activeGuarantors = guarantors.filter((g) => g.isActive);
    const customEmojiIds = await loadListingCustomEmojiMap(tenantId);
    const previewHtml = buildTelegramListingHtml({
      listingCode: 'PREVIEW',
      type: 'SELL',
      priceUzs: 390000,
      exchangeAllowed: false,
      exchangeOnly: false,
      googleLinked: false,
      gameCenterLinked: false,
      description: 'Akaunt haqida qo‘shimcha izoh shu yerda chiqadi...',
      ownerUsername: null,
      footerText: settings?.listingFooterText || '',
      botUsername: bot?.botUsername || '',
      guarantors: activeGuarantors.map((g) => ({
        name: g.name,
        telegramUsername: g.telegramUsername,
        profileUrl: g.profileUrl,
      })),
      customEmojiIds,
    });

    res.json({
      channel: settings || {
        channelUsername: null,
        targetChannelId: null,
        channelVerified: false,
        channelVerifiedAt: null,
        listingFooterText: '',
        updatedAt: null,
      },
      bot: bot || null,
      guarantors,
      previewHtml,
    });
  } catch (error) {
    console.error('Get telegram settings error:', error);
    res.status(500).json({ error: 'Telegram sozlamalarini yuklab bo‘lmadi.' });
  }
});

router.put('/telegram-settings', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  if ('botUsername' in body || 'bot_username' in body || 'tenantId' in body || 'tenant_id' in body) {
    res.status(400).json({ error: 'Bot username faqat Super Admin tomonidan Telegram getMe orqali belgilanadi.' });
    return;
  }

  const schema = z.object({
    channelUsername: z.string().trim().max(120).optional().nullable(),
    targetChannelId: z.string().trim().max(40).optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Kanal ma’lumotlari noto‘g‘ri.' });
    return;
  }

  const rawUsername = (parsed.data.channelUsername || '').trim();
  const rawChannelId = (parsed.data.targetChannelId || '').trim();
  const normalizedUsername = rawUsername ? normalizeChannelUsername(rawUsername) : '';

  if (rawUsername && !normalizedUsername) {
    res.status(400).json({ error: 'Kanal username formati noto‘g‘ri (masalan: @mening_kanalim).' });
    return;
  }
  if (rawChannelId && !isValidChannelIdFormat(rawChannelId)) {
    res.status(400).json({ error: 'Kanal ID noto‘g‘ri (format: -100...).' });
    return;
  }
  if (!normalizedUsername && !rawChannelId) {
    res.status(400).json({ error: 'Kanal sozlanmagan. Kanal username yoki Kanal ID kiriting.' });
    return;
  }

  try {
    const [current] = await db
      .select({
        channelUsername: tenantSettings.channelUsername,
        targetChannelId: tenantSettings.targetChannelId,
        channelVerified: tenantSettings.channelVerified,
        channelVerifiedAt: tenantSettings.channelVerifiedAt,
      })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);

    const changed =
      (current?.channelUsername || '') !== normalizedUsername ||
      (current?.targetChannelId || '') !== rawChannelId;

    const [updated] = await db
      .update(tenantSettings)
      .set({
        channelUsername: normalizedUsername || null,
        targetChannelId: rawChannelId || null,
        channelVerified: changed ? false : Boolean(current?.channelVerified),
        channelVerifiedAt: changed ? null : (current?.channelVerifiedAt ?? null),
        updatedAt: new Date(),
      })
      .where(eq(tenantSettings.tenantId, tenantId))
      .returning({
        channelUsername: tenantSettings.channelUsername,
        targetChannelId: tenantSettings.targetChannelId,
        channelVerified: tenantSettings.channelVerified,
        channelVerifiedAt: tenantSettings.channelVerifiedAt,
        updatedAt: tenantSettings.updatedAt,
      });

    res.json({
      channel: updated,
      message: changed
        ? 'Kanal ma’lumotlari saqlandi. Endi «Kanalni tekshirish» tugmasi orqali bot huquqini tasdiqlang.'
        : 'Kanal ma’lumotlari o‘zgarmadi.',
    });
  } catch (error) {
    console.error('Update telegram settings error:', error);
    res.status(500).json({ error: 'Kanal sozlamalarini saqlab bo‘lmadi.' });
  }
});

router.post('/telegram-settings/verify', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  try {
    const [settings] = await db
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      channelUsername?: string;
      targetChannelId?: string;
    };
    const inputUsername = body.channelUsername ? normalizeChannelUsername(body.channelUsername) : '';
    const inputId = (body.targetChannelId || '').trim();
    const target = inputId || inputUsername || settings?.targetChannelId || settings?.channelUsername || '';

    if (!target) {
      res.status(400).json({ ok: false, canPost: false, error: 'Kanal sozlanmagan.' });
      return;
    }
    if (inputId && !isValidChannelIdFormat(inputId)) {
      res.status(400).json({ ok: false, canPost: false, error: 'Kanal ID noto‘g‘ri.' });
      return;
    }

    const [bot] = await db
      .select()
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenantId))
      .limit(1);
    if (!bot || !bot.isVerifiedLive) {
      res.status(400).json({
        ok: false,
        canPost: false,
        error: 'Bot kanalga qo‘shilmagan yoki jonli bot tokeni Super Admin tomonidan tasdiqlanmagan.',
      });
      return;
    }

    const token = decryptSecret(bot.encryptedToken);
    if (!isValidBotTokenFormat(token)) {
      res.status(400).json({
        ok: false,
        canPost: false,
        error: 'Bot tokeni noto‘g‘ri. Super Admin bilan bog‘laning.',
      });
      return;
    }

    const check = await telegramCheckChannelPermission(token, target);
    const verifiedAt = check.ok && check.canPost ? new Date() : null;
    const resolvedChannelId = check.channelId || inputId || settings?.targetChannelId || null;
    const resolvedUsername =
      check.channelUsername || inputUsername || settings?.channelUsername || null;

    await db
      .update(tenantSettings)
      .set({
        targetChannelId: resolvedChannelId,
        channelUsername: resolvedUsername,
        channelVerified: Boolean(check.ok && check.canPost),
        channelVerifiedAt: verifiedAt,
        updatedAt: new Date(),
      })
      .where(eq(tenantSettings.tenantId, tenantId));

    // Keep telegram_channels primary row in sync for compatibility
    if (check.ok && resolvedChannelId) {
      const [existingPrimary] = await db
        .select()
        .from(telegramChannels)
        .where(and(eq(telegramChannels.tenantId, tenantId), eq(telegramChannels.isPrimary, true)))
        .limit(1);
      if (existingPrimary) {
        await db
          .update(telegramChannels)
          .set({
            channelId: resolvedChannelId,
            channelUsername: resolvedUsername || existingPrimary.channelUsername,
            title: check.title || existingPrimary.title,
            canPost: Boolean(check.canPost),
          })
          .where(eq(telegramChannels.id, existingPrimary.id));
      } else {
        await db.insert(telegramChannels).values({
          tenantId,
          channelId: resolvedChannelId,
          channelUsername: resolvedUsername || resolvedChannelId,
          title: check.title || resolvedUsername || resolvedChannelId,
          canPost: Boolean(check.canPost),
          isPrimary: true,
        });
      }
    }

    if (!check.ok || !check.canPost) {
      res.status(400).json({
        ...check,
        channelVerified: false,
        channelVerifiedAt: null,
      });
      return;
    }

    res.json({
      ...check,
      channelVerified: true,
      channelVerifiedAt: verifiedAt,
      message: 'Kanal muvaffaqiyatli tekshirildi. Bot post joylash huquqiga ega.',
    });
  } catch (error) {
    console.error('Verify telegram channel error:', error);
    res.status(502).json({ ok: false, canPost: false, error: 'Telegram API vaqtincha ishlamayapti.' });
  }
});

// Legacy channels endpoints kept tenant-scoped & synced with tenant_settings
router.get('/channels', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows = await db
    .select()
    .from(telegramChannels)
    .where(eq(telegramChannels.tenantId, tenantId));
  res.json({ channels: rows });
});

// ==================== GUARANTOR ADMINS (tenant_guarantor_admins) ====================
const guarantorSchema = z.object({
  name: z.string().trim().min(2, 'Ism kamida 2 ta belgi bo‘lsin.').max(80),
  telegramUsername: z.string().trim().min(2, 'Telegram username kiriting.').max(80),
  telegramId: z
    .string()
    .trim()
    .regex(/^\d{5,20}$/, 'Telegram ID faqat raqamlardan iborat bo‘lishi kerak.')
    .optional()
    .nullable()
    .or(z.literal('')),
  profileUrl: z.string().trim().max(200).optional().nullable().or(z.literal('')),
  isActive: z.boolean().optional(),
});

router.get('/guarantors', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows = await db
    .select()
    .from(tenantGuarantorAdmins)
    .where(eq(tenantGuarantorAdmins.tenantId, tenantId))
    .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));
  res.json({ guarantors: rows });
});

router.post('/guarantors', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const parsed = guarantorSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Garant admin ma’lumotlari noto‘g‘ri.' });
    return;
  }
  const normalizedHandle = normalizeTelegramUsername(parsed.data.telegramUsername);
  if (!normalizedHandle) {
    res.status(400).json({ error: 'Telegram username formati noto‘g‘ri.' });
    return;
  }
  const safeProfileUrl = buildTelegramProfileUrl(normalizedHandle, parsed.data.profileUrl);
  if (!safeProfileUrl || !isSafeUrl(safeProfileUrl)) {
    res.status(400).json({ error: 'Profil havolasi noto‘g‘ri.' });
    return;
  }

  const existing = await db
    .select({ sortOrder: tenantGuarantorAdmins.sortOrder })
    .from(tenantGuarantorAdmins)
    .where(eq(tenantGuarantorAdmins.tenantId, tenantId));
  const nextOrder = existing.reduce((max, r) => Math.max(max, r.sortOrder), 0) + 1;

  const [created] = await db
    .insert(tenantGuarantorAdmins)
    .values({
      tenantId,
      name: parsed.data.name,
      telegramUsername: normalizedHandle,
      telegramId: parsed.data.telegramId || null,
      profileUrl: safeProfileUrl,
      isActive: parsed.data.isActive ?? true,
      sortOrder: nextOrder,
    })
    .returning();
  res.status(201).json({ guarantor: created });
});

router.put('/guarantors/:id', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Garant ID noto‘g‘ri.' });
    return;
  }
  const parsed = guarantorSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Garant admin ma’lumotlari noto‘g‘ri.' });
    return;
  }
  const normalizedHandle = normalizeTelegramUsername(parsed.data.telegramUsername);
  if (!normalizedHandle) {
    res.status(400).json({ error: 'Telegram username formati noto‘g‘ri.' });
    return;
  }
  const safeProfileUrl = buildTelegramProfileUrl(normalizedHandle, parsed.data.profileUrl);
  if (!safeProfileUrl || !isSafeUrl(safeProfileUrl)) {
    res.status(400).json({ error: 'Profil havolasi noto‘g‘ri.' });
    return;
  }

  const [updated] = await db
    .update(tenantGuarantorAdmins)
    .set({
      name: parsed.data.name,
      telegramUsername: normalizedHandle,
      telegramId: parsed.data.telegramId || null,
      profileUrl: safeProfileUrl,
      ...(typeof parsed.data.isActive === 'boolean' ? { isActive: parsed.data.isActive } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(tenantGuarantorAdmins.id, id), eq(tenantGuarantorAdmins.tenantId, tenantId)))
    .returning();
  if (!updated) {
    res.status(404).json({ error: 'Garant admin topilmadi.' });
    return;
  }
  res.json({ guarantor: updated });
});

router.post('/guarantors/:id/toggle', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const id = Number(req.params['id']);
  const [existing] = await db
    .select()
    .from(tenantGuarantorAdmins)
    .where(and(eq(tenantGuarantorAdmins.id, id), eq(tenantGuarantorAdmins.tenantId, tenantId)))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Garant admin topilmadi.' });
    return;
  }
  const [updated] = await db
    .update(tenantGuarantorAdmins)
    .set({ isActive: !existing.isActive, updatedAt: new Date() })
    .where(and(eq(tenantGuarantorAdmins.id, id), eq(tenantGuarantorAdmins.tenantId, tenantId)))
    .returning();
  res.json({ guarantor: updated });
});

router.post('/guarantors/reorder', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const schema = z.object({ orderedIds: z.array(z.number().int().positive()).min(1).max(100) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Tartib ro‘yxati noto‘g‘ri.' });
    return;
  }

  try {
    const owned = await db
      .select({ id: tenantGuarantorAdmins.id })
      .from(tenantGuarantorAdmins)
      .where(eq(tenantGuarantorAdmins.tenantId, tenantId));
    const ownedSet = new Set(owned.map((r) => r.id));
    if (parsed.data.orderedIds.some((id) => !ownedSet.has(id))) {
      res.status(403).json({ error: 'Boshqa tenant garant adminini o‘zgartirib bo‘lmaydi.' });
      return;
    }

    await db.transaction(async (tx) => {
      for (let i = 0; i < parsed.data.orderedIds.length; i++) {
        const gid = parsed.data.orderedIds[i]!;
        await tx
          .update(tenantGuarantorAdmins)
          .set({ sortOrder: i + 1, updatedAt: new Date() })
          .where(and(eq(tenantGuarantorAdmins.id, gid), eq(tenantGuarantorAdmins.tenantId, tenantId)));
      }
    });

    const refreshed = await db
      .select()
      .from(tenantGuarantorAdmins)
      .where(eq(tenantGuarantorAdmins.tenantId, tenantId))
      .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));
    res.json({ guarantors: refreshed });
  } catch (error) {
    console.error('Reorder guarantors error:', error);
    res.status(500).json({ error: 'Tartibni saqlab bo‘lmadi.' });
  }
});

router.delete('/guarantors/:id', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const id = Number(req.params['id']);
  await db
    .delete(tenantGuarantorAdmins)
    .where(and(eq(tenantGuarantorAdmins.id, id), eq(tenantGuarantorAdmins.tenantId, tenantId)));
  res.json({ ok: true });
});

// ==================== BROADCASTS ====================
router.get('/broadcasts', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows = await db
    .select()
    .from(broadcastCampaigns)
    .where(eq(broadcastCampaigns.tenantId, tenantId))
    .orderBy(desc(broadcastCampaigns.createdAt));
  res.json({ campaigns: rows });
});

router.post('/broadcasts', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const schema = z.object({
    title: z.string().trim().min(2).max(120),
    messageText: z.string().trim().min(3).max(2000),
    imageUrl: z.string().trim().max(400).optional().or(z.literal('')),
    buttonLabel: z.string().trim().max(60).optional().or(z.literal('')),
    buttonUrl: z.string().trim().max(300).optional().or(z.literal('')),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Broadcast matnini kiriting.' });
    return;
  }
  if (!isSafeUrl(parsed.data.imageUrl) || !isSafeUrl(parsed.data.buttonUrl)) {
    res.status(400).json({ error: 'Havola xavfsiz emas.' });
    return;
  }

  try {
    const users = await db
      .select()
      .from(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.status, 'ACTIVE')));

    const [campaign] = await db
      .insert(broadcastCampaigns)
      .values({
        tenantId,
        createdByAdminId: req.auth!.userId,
        title: parsed.data.title,
        messageText: parsed.data.messageText,
        imageUrl: parsed.data.imageUrl || null,
        buttonLabel: parsed.data.buttonLabel || null,
        buttonUrl: parsed.data.buttonUrl || null,
        status: users.length > 0 ? 'RUNNING' : 'COMPLETED',
        totalCount: users.length,
        sentCount: 0,
        failedCount: 0,
        completedAt: users.length === 0 ? new Date() : null,
      })
      .returning();

    if (!campaign) {
      res.status(500).json({ error: 'Kampaniya yaratilmadi.' });
      return;
    }

    if (users.length > 0) {
      const [bot] = await db
        .select()
        .from(telegramBots)
        .where(eq(telegramBots.tenantId, tenantId))
        .limit(1);
      const token = bot && bot.isVerifiedLive ? decryptSecret(bot.encryptedToken) : null;

      let sentCount = 0;
      let failedCount = 0;

      // Process async with gentle pacing respecting Telegram rate limits
      void (async () => {
        for (const u of users) {
          const [check] = await db
            .select({ status: broadcastCampaigns.status })
            .from(broadcastCampaigns)
            .where(eq(broadcastCampaigns.id, campaign.id))
            .limit(1);
          if (check?.status === 'CANCELLED') break;

          let ok = false;
          let err: string | null = null;
          if (token && isValidBotTokenFormat(token)) {
            const replyMarkup =
              parsed.data.buttonLabel && parsed.data.buttonUrl
                ? { inline_keyboard: [[{ text: parsed.data.buttonLabel, url: parsed.data.buttonUrl }]] }
                : undefined;
            const sent = await telegramSendMessage(token, u.telegramId, parsed.data.messageText, replyMarkup);
            ok = sent.ok;
            err = sent.error || null;
          } else {
            ok = false;
            err = 'Jonli Telegram bot tokeni sozlanmagan (navbatda saqlandi).';
          }

          if (ok) sentCount += 1;
          else failedCount += 1;

          await db.insert(broadcastMessages).values({
            tenantId,
            campaignId: campaign.id,
            userId: u.id,
            status: ok ? 'SENT' : 'FAILED',
            error: err,
            sentAt: ok ? new Date() : null,
          });
          await db
            .update(broadcastCampaigns)
            .set({ sentCount, failedCount })
            .where(eq(broadcastCampaigns.id, campaign.id));
          broadcastToTenant(tenantId, 'broadcast:progress', {
            campaignId: campaign.id,
            totalCount: users.length,
            sentCount,
            failedCount,
            status: 'RUNNING',
          });
        }

        await db
          .update(broadcastCampaigns)
          .set({ status: 'COMPLETED', completedAt: new Date() })
          .where(and(eq(broadcastCampaigns.id, campaign.id), eq(broadcastCampaigns.status, 'RUNNING')));
        broadcastToTenant(tenantId, 'broadcast:progress', {
          campaignId: campaign.id,
          totalCount: users.length,
          sentCount,
          failedCount,
          status: 'COMPLETED',
        });
      })();
    }

    res.status(201).json({ campaign });
  } catch (error) {
    console.error('Create broadcast error:', error);
    res.status(500).json({ error: 'Broadcast yaratishda xatolik.' });
  }
});

router.post('/broadcasts/:id/cancel', async (req: AuthedRequest, res) => {
  const tenantId = req.auth!.tenantId!;
  const id = Number(req.params['id']);
  await db
    .update(broadcastCampaigns)
    .set({ status: 'CANCELLED', completedAt: new Date() })
    .where(and(eq(broadcastCampaigns.id, id), eq(broadcastCampaigns.tenantId, tenantId)));
  res.json({ ok: true });
});

export default router;
