import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  balanceLedger,
  balances,
  listingImages,
  listings,
  listingStatusHistory,
  notifications,
  paymentOrders,
  pricingTiers,
  telegramBots,
  telegramMediaGroupBuffer,
  telegramProcessedUpdates,
  tenantGuarantorAdmins,
  tenants,
  tenantSettings,
  tenantUsers,
  webhookLogs,
} from '../db/schema.ts';
import { decryptSecret, generateCode, normalizeUzsPrice } from './crypto.ts';
import { getRequestBaseUrl, getRuntimeSetting, isPreviewOnlyHost } from './config-store.ts';
import { formatUzs } from './format.ts';
import { PaymentOrchestrator } from './hamyon-engine.ts';
import {
  countListingImages,
  loadListingImageBinariesForTelegram,
  MAX_LISTING_IMAGES,
} from './image-storage.ts';
import { MediaService, MediaServiceError, type MediaTypeKind } from './media-service.ts';
import {
  buildChannelSoldInlineKeyboard,
  buildTelegramListingHtml,
  convertListingHtmlToSold,
  escapeHtml,
  isValidBotTokenFormat,
  pickLargestTelegramPhoto,
  stripLeadingAt,
  telegramAnswerCallbackQuery,
  telegramDeleteMessage,
  telegramEditMessageCaption,
  telegramEditMessageText,
  telegramSendMediaGroupBinary,
  telegramSendMessage,
  telegramSendPhotoBinary,
} from './telegram.ts';
import { loadListingCustomEmojiMap } from './listing-template-config.ts';
import { TelegramMenuButtonService } from './telegram-menu-button.ts';
import { broadcastToTenant } from './ws.ts';

export interface ReplyKeyboardButton {
  text: string;
  web_app?: { url: string };
}

export interface MainReplyKeyboardMarkup {
  keyboard: ReplyKeyboardButton[][];
  resize_keyboard: true;
  [key: string]: unknown;
}

/**
 * Fallback/default static Reply Keyboard (used when no valid HTTPS tenant WebApp URL is configured).
 */
export const MAIN_REPLY_KEYBOARD: MainReplyKeyboardMarkup = {
  keyboard: [
    [{ text: '➕ Elon berish' }, { text: '📁 Elonlarim' }],
    [{ text: '👮 Adminlar' }, { text: '💰 Balans' }],
    [{ text: '💰 Elon narxlari' }],
  ],
  resize_keyboard: true,
};

const NAV_BACK_TEXT = '🔙 Orqaga';
const NAV_CANCEL_TEXT = '❌ Bekor qilish';
const BTN_SELL = '🔺 Akkaunt sotish';
const BTN_BUY = '🔻 Akkaunt sotib olish';
const BTN_SELL_LEGACY = '🔺 Sotish eloni';
const BTN_BUY_LEGACY = '🔻 Olish eloni';
const BTN_YES = '✅';
const BTN_NO = '❌';
const BTN_PRICE_INPUT = '📝 Narxni kiritish';
const BTN_EXCHANGE_ONLY = '♻️ Faqat obmen';

const MY_LISTINGS_PAGE_SIZE = 5;
const MEDIA_GROUP_DEBOUNCE_MS = 1250;

export type BotFsmState =
  | 'LISTING_TYPE'
  | 'LISTING_PHOTOS'
  | 'LISTING_GOOGLE'
  | 'LISTING_GAME_CENTER'
  | 'LISTING_EXCHANGE'
  | 'LISTING_PRICE_CHOICE'
  | 'LISTING_PRICE_INPUT'
  | 'LISTING_DESCRIPTION'
  | 'BUY_BUDGET'
  | 'BUY_REQUIREMENTS'
  | 'BUY_EXTRAS'
  | 'LISTING_PREVIEW'
  | 'LISTING_PAYMENT'
  | 'TOPUP_AMOUNT';

export interface BotFsmData {
  draftListingId?: number;
  type?: 'SELL' | 'BUY';
  googleLinked?: boolean;
  gameCenterLinked?: boolean;
  exchangeAllowed?: boolean;
  exchangeOnly?: boolean;
  teamStrength?: number | null;
  priceUzs?: number;
  feeUzs?: number;
  description?: string;
  activeOrderId?: number;
  lastError?: string;
}

export interface TelegramUpdatePayload {
  update_id?: number;
  message?: {
    message_id?: number;
    chat?: { id: number; type?: string };
    from?: {
      id: number;
      first_name?: string;
      last_name?: string;
      username?: string;
      language_code?: string;
    };
    text?: string;
    caption?: string;
    media_group_id?: string;
    photo?: Array<{
      file_id: string;
      file_unique_id?: string;
      width?: number;
      height?: number;
      file_size?: number;
    }>;
    animation?: {
      file_id: string;
      file_unique_id?: string;
      width?: number;
      height?: number;
      duration?: number;
      file_name?: string;
      mime_type?: string;
      file_size?: number;
    };
    document?: {
      file_id: string;
      file_unique_id?: string;
      file_name?: string;
      mime_type?: string;
      file_size?: number;
    };
  };
  callback_query?: {
    id: string;
    data?: string;
    from?: {
      id: number;
      first_name?: string;
      last_name?: string;
      username?: string;
      language_code?: string;
    };
    message?: {
      message_id?: number;
      chat?: { id: number };
    };
  };
}

// Per-(tenantId, chatId, mediaGroupId) debounce timers + in-process locks (backed by persistent DB table!)
const mediaGroupTimers = new Map<string, NodeJS.Timeout>();
const mediaGroupFlushLocks = new Set<string>();
// Per-(tenantId, userId) photo processing serialization to preserve strict 8-image cap under parallel updates
const userPhotoQueues = new Map<string, Promise<unknown>>();

function withUserPhotoQueue<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = userPhotoQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  userPhotoQueues.set(
    key,
    next.finally(() => {
      if (userPhotoQueues.get(key) === next) {
        userPhotoQueues.delete(key);
      }
    }),
  );
  return next;
}

function fsmNavKeyboard(rows: Array<Array<{ text: string }>>) {
  return {
    keyboard: [...rows, [{ text: NAV_BACK_TEXT }, { text: NAV_CANCEL_TEXT }]],
    resize_keyboard: true,
  };
}

function formatPriceText(priceUzs: number, exchangeOnly = false): string {
  if (exchangeOnly) return 'Faqat obmen';
  return `${Math.max(0, Math.round(priceUzs)).toLocaleString('uz-UZ')} so‘m`;
}

export function parseTelegramNumericPrice(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Accept digits separated by dots, commas, or spaces (e.g. "299.000", "299 000", "299,000", "299000")
  if (!/^\d[\d.,\s]{0,18}$/.test(trimmed)) return null;
  const normalized = normalizeUzsPrice(trimmed);
  if (!Number.isSafeInteger(normalized) || normalized <= 0 || normalized > 500_000_000) {
    return null;
  }
  return normalized;
}

async function calcTenantFee(tenantId: number, priceUzs: number): Promise<number> {
  const tiers = await db
    .select()
    .from(pricingTiers)
    .where(and(eq(pricingTiers.tenantId, tenantId), eq(pricingTiers.isActive, true)))
    .orderBy(asc(pricingTiers.minPriceUzs));
  if (tiers.length === 0) return 3000;
  const matched = tiers.find((t) => priceUzs >= t.minPriceUzs && priceUzs <= t.maxPriceUzs);
  return matched ? matched.feeUzs : (tiers[tiers.length - 1]?.feeUzs ?? 3000);
}

async function upsertUser(
  tenantId: number,
  from: { id: number; first_name?: string; last_name?: string; username?: string; language_code?: string },
) {
  const now = new Date();
  const [user] = await db
    .insert(tenantUsers)
    .values({
      tenantId,
      telegramId: String(from.id),
      username: from.username || null,
      firstName: from.first_name || 'Foydalanuvchi',
      lastName: from.last_name || null,
      languageCode: from.language_code || null,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: [tenantUsers.tenantId, tenantUsers.telegramId],
      set: {
        firstName: from.first_name || 'Foydalanuvchi',
        lastName: from.last_name || null,
        username: from.username || null,
        languageCode: from.language_code || null,
        lastSeenAt: now,
        updatedAt: now,
      },
    })
    .returning();
  return user || null;
}

async function setUserFsm(
  tenantId: number,
  userId: number,
  state: BotFsmState | null,
  data: BotFsmData | null,
) {
  await db
    .update(tenantUsers)
    .set({
      fsmState: state,
      fsmData: data,
      updatedAt: new Date(),
    })
    .where(and(eq(tenantUsers.id, userId), eq(tenantUsers.tenantId, tenantId)));
}

function readFsmData(user: typeof tenantUsers.$inferSelect): BotFsmData {
  if (user.fsmData && typeof user.fsmData === 'object') {
    return user.fsmData as BotFsmData;
  }
  return {};
}

async function registerProcessedUpdate(
  tenantId: number,
  botId: number,
  updateId: number | undefined,
  eventType: string,
): Promise<boolean> {
  if (typeof updateId !== 'number' || !Number.isFinite(updateId)) return true;
  try {
    const inserted = await db
      .insert(telegramProcessedUpdates)
      .values({ tenantId, botId, updateId, eventType })
      .onConflictDoNothing({
        target: [telegramProcessedUpdates.botId, telegramProcessedUpdates.updateId],
      })
      .returning({ id: telegramProcessedUpdates.id });
    return inserted.length > 0;
  } catch {
    // Graceful compatibility if migration hasn't been executed yet on an older DB
    return true;
  }
}

async function ensureDraftListing(
  tenantId: number,
  userId: number,
  data: BotFsmData,
): Promise<{ listing: typeof listings.$inferSelect; data: BotFsmData }> {
  if (data.draftListingId) {
    const [existing] = await db
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.id, data.draftListingId),
          eq(listings.tenantId, tenantId),
          eq(listings.userId, userId),
          inArray(listings.status, ['DRAFT', 'PENDING_PAYMENT', 'READY_TO_SUBMIT']),
        ),
      )
      .limit(1);
    if (existing) return { listing: existing, data };
  }

  const listingCode = generateCode('EF');
  const isBuy = data.type === 'BUY';
  const title = isBuy ? 'Akkaunt sotib olish' : 'eFootball akkaunt';
  const [created] = await db
    .insert(listings)
    .values({
      tenantId,
      userId,
      listingCode,
      type: data.type || 'SELL',
      title,
      priceUzs: isBuy ? (data.priceUzs ?? 0) : data.exchangeOnly ? 0 : (data.priceUzs ?? 0),
      exchangeAllowed: Boolean(data.exchangeAllowed),
      exchangeOnly: isBuy ? false : Boolean(data.exchangeOnly),
      googleLinked: Boolean(data.googleLinked),
      gameCenterLinked: Boolean(data.gameCenterLinked),
      teamStrength: data.teamStrength ?? null,
      description: data.description || '',
      feeUzs: data.feeUzs ?? 0,
      status: 'DRAFT',
    })
    .returning();

  const nextData: BotFsmData = { ...data, draftListingId: created!.id };
  return { listing: created!, data: nextData };
}

async function deleteDraftIfExists(tenantId: number, userId: number, data: BotFsmData) {
  if (!data.draftListingId) return;
  try {
    await db
      .delete(listings)
      .where(
        and(
          eq(listings.id, data.draftListingId),
          eq(listings.tenantId, tenantId),
          eq(listings.userId, userId),
          eq(listings.status, 'DRAFT'),
        ),
      );
  } catch {
    // ignore cleanup failure
  }
}

function photoCountReplyMarkup(canContinue: boolean) {
  if (!canContinue) return undefined;
  return {
    inline_keyboard: [[{ text: '➡️ Davom etish', callback_data: 'fsm:photos_done' }]],
  };
}

function buildBuyExtrasMarkup(data: BotFsmData) {
  return {
    inline_keyboard: [
      [
        {
          text: data.googleLinked ? 'Google: Kerak ✅' : 'Google: Farqi yo‘q',
          callback_data: 'buy:toggle:google',
        },
        {
          text: data.gameCenterLinked ? 'Game Center: Kerak ✅' : 'Game Center: Farqi yo‘q',
          callback_data: 'buy:toggle:gc',
        },
      ],
      [
        {
          text: data.exchangeAllowed ? 'Obmen: Qabul qilinadi ✅' : 'Faqat sotib olish',
          callback_data: 'buy:toggle:exchange',
        },
      ],
      [{ text: '➡️ Davom etish', callback_data: 'buy:extras_done' }],
      [
        { text: '🔙 Orqaga', callback_data: 'fsm:back' },
        { text: '❌ Bekor qilish', callback_data: 'fsm:cancel' },
      ],
    ],
  };
}

function buildBuyExtrasPromptText(data: BotFsmData): string {
  const ovrLine = data.teamStrength
    ? `\n• OVR / Team strength: <b>${data.teamStrength}+</b>`
    : '\n• OVR / Team strength: <i>farqi yo‘q</i>';
  return (
    `<b>3/4 · Qo‘shimcha talablar (ixtiyoriy):</b>\n\n` +
    `Quyidagi parametrlarni tanlashingiz yoki hech narsa belgilamasdan davom etishingiz mumkin:\n` +
    ovrLine +
    `\n• Google: <b>${data.googleLinked ? 'kerak' : 'farqi yo‘q'}</b>` +
    `\n• Game Center: <b>${data.gameCenterLinked ? 'kerak' : 'farqi yo‘q'}</b>` +
    `\n• Obmen: <b>${data.exchangeAllowed ? 'qabul qilinadi' : 'faqat sotib olish'}</b>\n\n` +
    `<i>OVR/strength talabi bo‘lsa, shunchaki son yuboring (masalan: <code>3100</code>). Aloqa uchun Telegram username’ingiz avtomatik olinadi.</i>`
  );
}

async function promptForStep(
  token: string,
  chatId: string,
  tenantId: number,
  user: typeof tenantUsers.$inferSelect,
  step: BotFsmState,
  data: BotFsmData,
  bot: typeof telegramBots.$inferSelect,
  settings: typeof tenantSettings.$inferSelect | null,
) {
  switch (step) {
    case 'LISTING_TYPE':
      await telegramSendMessage(
        token,
        chatId,
        '<b>E’lon turini tanlang:</b>\n\n• <b>Akkaunt sotish</b> — akkaunt rasmlari va sotuv ma’lumotlari bilan (7 bosqich).\n• <b>Akkaunt sotib olish</b> — faqat budjet va talablar bilan, rasmsiz (4 bosqich).',
        fsmNavKeyboard([[{ text: BTN_SELL }, { text: BTN_BUY }]]),
      );
      return;

    case 'LISTING_PHOTOS': {
      const count = data.draftListingId ? await countListingImages(tenantId, data.draftListingId) : 0;
      const msg =
        count > 0
          ? `<b>2/7 · Rasmlar (${count}/${MAX_LISTING_IMAGES}):</b>\n\nYana rasm yuborishingiz (bittalab yoki albom qilib) yoki davom etishingiz mumkin.`
          : `<b>2/7 · Rasmlarni yuboring (1–${MAX_LISTING_IMAGES} ta):</b>\n\nAkkaunt screenshotlarini bittalab yoki albom (bir nechta rasm birdan) qilib yuboring.\n\n<i>Minimal 1 ta, maksimal ${MAX_LISTING_IMAGES} ta haqiqiy rasm qabul qilinadi.</i>`;
      await telegramSendMessage(token, chatId, msg, fsmNavKeyboard([]));
      if (count > 0) {
        await telegramSendMessage(
          token,
          chatId,
          `📸 ${count}/${MAX_LISTING_IMAGES} rasm qabul qilindi. Yana rasm yuborishingiz yoki davom etishingiz mumkin`,
          photoCountReplyMarkup(true),
        );
      }
      return;
    }

    case 'LISTING_GOOGLE':
      await telegramSendMessage(
        token,
        chatId,
        '<b>3/7 · Google ulanganmi?</b>',
        fsmNavKeyboard([[{ text: BTN_YES }, { text: BTN_NO }]]),
      );
      return;

    case 'LISTING_GAME_CENTER':
      await telegramSendMessage(
        token,
        chatId,
        '<b>4/7 · Game Center ulanganmi?</b>',
        fsmNavKeyboard([[{ text: BTN_YES }, { text: BTN_NO }]]),
      );
      return;

    case 'LISTING_EXCHANGE':
      await telegramSendMessage(
        token,
        chatId,
        '<b>5/7 · Obmen (almashtirish) bormi?</b>',
        fsmNavKeyboard([[{ text: BTN_YES }, { text: BTN_NO }]]),
      );
      return;

    case 'LISTING_PRICE_CHOICE':
      await telegramSendMessage(
        token,
        chatId,
        '<b>6/7 · Narxni tanlang:</b>',
        fsmNavKeyboard([[{ text: BTN_PRICE_INPUT }, { text: BTN_EXCHANGE_ONLY }]]),
      );
      return;

    case 'LISTING_PRICE_INPUT':
      await telegramSendMessage(
        token,
        chatId,
        '<b>6/7 · Narxni kiriting (UZS):</b>\n\nFaqat raqam kiriting. Masalan: <code>299.000</code> yoki <code>299000</code>',
        fsmNavKeyboard([]),
      );
      return;

    case 'LISTING_DESCRIPTION':
      await telegramSendMessage(
        token,
        chatId,
        '<b>7/7 · Qo‘shimcha izoh yozing:</b>\n\nJamoa kuchi, asosiy o‘yinchilar, Konami ID holati haqida qisqa ma’lumot yuboring.',
        fsmNavKeyboard([]),
      );
      return;

    case 'BUY_BUDGET':
      await telegramSendMessage(
        token,
        chatId,
        '<b>1/4 · 💵 Akkaunt uchun budjetingizni kiriting:</b>\n\nMasalan: <code>500.000</code>',
        fsmNavKeyboard([]),
      );
      return;

    case 'BUY_REQUIREMENTS':
      await telegramSendMessage(
        token,
        chatId,
        '<b>2/4 · 📝 Qanday akkaunt kerakligini to‘liq yozing:</b>\n\nMasalan: <i>Yaxshi tarkibli, kuchli futbolchilari bor, kamida 3100 strength, Google bog‘langan akkaunt kerak.</i>',
        fsmNavKeyboard([]),
      );
      return;

    case 'BUY_EXTRAS':
      await telegramSendMessage(
        token,
        chatId,
        buildBuyExtrasPromptText(data),
        buildBuyExtrasMarkup(data),
      );
      return;

    case 'LISTING_PREVIEW': {
      await sendListingPreview(token, chatId, tenantId, user, data, bot, settings);
      return;
    }

    case 'TOPUP_AMOUNT':
      await telegramSendMessage(
        token,
        chatId,
        '<b>💰 Balansni to‘ldirish</b>\n\nQancha summaga to‘ldirmoqchisiz? Tugmadan tanlang yoki summani yozing (min: 3 000 so‘m).',
        fsmNavKeyboard([
          [{ text: '10 000' }, { text: '25 000' }],
          [{ text: '50 000' }, { text: '100 000' }],
        ]),
      );
      return;

    default:
      return;
  }
}

export interface ListingPaymentWebAppUrlResult {
  ok: true;
  url: string;
  source: 'frontend_public_url' | 'webapp_domain';
}

export interface ListingPaymentWebAppUrlError {
  ok: false;
  reason: string;
}

const TENANT_SLUG_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$/;
const SCHEME_PREFIX_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function resolveValidatedWebAppBaseUrl(params: {
  frontendPublicUrl?: string | null;
  webappDomain?: string | null;
  tenantSlug?: string | null;
}):
  | { ok: true; origin: string; fullPath: string; source: 'frontend_public_url' | 'webapp_domain' }
  | ListingPaymentWebAppUrlError {
  const slug = (params.tenantSlug ?? '').trim();
  if (!slug || !TENANT_SLUG_REGEX.test(slug)) {
    return { ok: false, reason: 'TENANT_SLUG_INVALID' };
  }

  const rawFrontend = (params.frontendPublicUrl ?? '').trim();
  const rawDomain = (params.webappDomain ?? '').trim();

  let candidate = '';
  let source: 'frontend_public_url' | 'webapp_domain';
  if (rawFrontend) {
    candidate = rawFrontend;
    source = 'frontend_public_url';
  } else if (rawDomain) {
    candidate = SCHEME_PREFIX_REGEX.test(rawDomain) ? rawDomain : `https://${rawDomain}`;
    source = 'webapp_domain';
  } else {
    return { ok: false, reason: 'PLATFORM_WEBAPP_URL_MISSING' };
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, reason: 'PLATFORM_WEBAPP_URL_INVALID' };
  }

  if (parsed.protocol !== 'https:' || !parsed.hostname) {
    return { ok: false, reason: 'PLATFORM_WEBAPP_URL_NOT_HTTPS' };
  }
  if (isPreviewOnlyHost(parsed.toString())) {
    return { ok: false, reason: 'PLATFORM_WEBAPP_URL_PREVIEW_OR_LOCAL' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'PLATFORM_WEBAPP_URL_HAS_CREDENTIALS' };
  }

  const cleanBasePath = parsed.pathname.replace(/\/+$/, '');
  const fullPath = `${cleanBasePath}/webapp/${encodeURIComponent(slug)}`;

  return {
    ok: true,
    origin: parsed.origin,
    fullPath,
    source,
  };
}

/**
 * Builds a tenant-scoped User WebApp URL for any allowed tab (e.g. `my_listings`, `balance`, `payment`).
 * Strictly validates HTTPS, non-preview/local host, no URL credentials, and safe tenant slug.
 */
export function buildTenantWebAppTabUrl(params: {
  frontendPublicUrl?: string | null;
  webappDomain?: string | null;
  tenantSlug?: string | null;
  tab: string;
  listingId?: number | null;
  orderId?: number | null;
}): ListingPaymentWebAppUrlResult | ListingPaymentWebAppUrlError {
  const base = resolveValidatedWebAppBaseUrl(params);
  if (!base.ok) return base;

  const search = new URLSearchParams();
  search.set('tab', params.tab);
  if (typeof params.orderId === 'number' && Number.isInteger(params.orderId) && params.orderId > 0) {
    search.set('orderId', String(params.orderId));
  }
  if (typeof params.listingId === 'number' && Number.isInteger(params.listingId) && params.listingId > 0) {
    search.set('listingId', String(params.listingId));
  }

  return {
    ok: true,
    url: `${base.origin}${base.fullPath}?${search.toString()}`,
    source: base.source,
  };
}

/**
 * Builds the main Reply Keyboard where `📁 Elonlarim` opens the tenant's WebApp `?tab=my_listings`
 * directly when a valid HTTPS platform URL & tenant slug are available; falls back safely to plain text
 * otherwise so Telegram never rejects `sendMessage` with HTTP 400.
 */
export function buildMainReplyKeyboard(options?: {
  tenantSlug?: string | null;
  frontendPublicUrl?: string | null;
  webappDomain?: string | null;
}): MainReplyKeyboardMarkup {
  const urlResult = buildTenantWebAppTabUrl({
    frontendPublicUrl:
      options && 'frontendPublicUrl' in options
        ? options.frontendPublicUrl
        : getRuntimeSetting('platform.frontend_public_url'),
    webappDomain:
      options && 'webappDomain' in options
        ? options.webappDomain
        : getRuntimeSetting('platform.webapp_domain'),
    tenantSlug: options?.tenantSlug,
    tab: 'my_listings',
  });

  const myListingsBtn: ReplyKeyboardButton = urlResult.ok
    ? { text: '📁 Elonlarim', web_app: { url: urlResult.url } }
    : { text: '📁 Elonlarim' };

  return {
    keyboard: [
      [{ text: '➕ Elon berish' }, myListingsBtn],
      [{ text: '👮 Adminlar' }, { text: '💰 Balans' }],
      [{ text: '💰 Elon narxlari' }],
    ],
    resize_keyboard: true,
  };
}

async function getMainReplyKeyboardForTenant(
  tenantId: number,
  tenantSlug?: string | null,
): Promise<MainReplyKeyboardMarkup> {
  if (tenantSlug) {
    return buildMainReplyKeyboard({ tenantSlug });
  }
  const [tenantRow] = await db
    .select({ slug: tenants.slug })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return buildMainReplyKeyboard({ tenantSlug: tenantRow?.slug ?? null });
}

/**
 * Builds the tenant-scoped User WebApp payment URL strictly from DB platform settings.
 * Priority: 1) platform.frontend_public_url, 2) platform.webapp_domain (auto https:// when scheme absent).
 * Rejects empty, non-HTTPS, preview/local hosts, and invalid tenant slugs.
 */
export function buildListingPaymentWebAppUrl(params: {
  frontendPublicUrl?: string | null;
  webappDomain?: string | null;
  tenantSlug?: string | null;
  listingId?: number | null;
  orderId?: number | null;
}): ListingPaymentWebAppUrlResult | ListingPaymentWebAppUrlError {
  const validListingId =
    typeof params.listingId === 'number' &&
    Number.isInteger(params.listingId) &&
    params.listingId > 0
      ? params.listingId
      : null;
  const validOrderId =
    typeof params.orderId === 'number' &&
    Number.isInteger(params.orderId) &&
    params.orderId > 0
      ? params.orderId
      : null;

  return buildTenantWebAppTabUrl({
    frontendPublicUrl: params.frontendPublicUrl,
    webappDomain: params.webappDomain,
    tenantSlug: params.tenantSlug,
    tab: validListingId || validOrderId ? 'payment' : 'balance',
    orderId: validOrderId,
    listingId: validListingId,
  });
}

export function buildListingPreviewReplyMarkup(
  paymentWebAppUrl: string | null,
  opts?: {
    listingCode?: string;
    canPayFromBalance?: boolean;
    feeUzs?: number;
    isReadyToSubmit?: boolean;
  },
): Record<string, unknown> {
  if (opts?.isReadyToSubmit && opts.listingCode) {
    return buildReadyToSubmitReplyMarkup(opts.listingCode);
  }
  const navRow = [
    { text: '🔙 Orqaga', callback_data: 'fsm:back' },
    { text: '❌ Bekor qilish', callback_data: 'fsm:cancel' },
  ];
  const rows: Array<Array<Record<string, unknown>>> = [];
  if (typeof opts?.feeUzs === 'number' && opts.feeUzs <= 0 && opts.listingCode) {
    return buildReadyToSubmitReplyMarkup(opts.listingCode, { isFree: true });
  }
  if (opts?.canPayFromBalance && opts.listingCode) {
    rows.push([
      {
        text: `💳 Balansdan to‘lash (${formatUzs(opts.feeUzs ?? 0)})`,
        callback_data: `pay_listing_balance:${opts.listingCode}`,
      },
    ]);
    if (paymentWebAppUrl) {
      rows.push([{ text: '💳 Karta orqali to‘lash', web_app: { url: paymentWebAppUrl } }]);
    }
  } else if (paymentWebAppUrl) {
    rows.push([{ text: "💳 To'lov qilish", web_app: { url: paymentWebAppUrl } }]);
  }
  rows.push(navRow);
  return { inline_keyboard: rows };
}

export function buildBuyPreviewReplyMarkup(
  paymentWebAppUrl: string | null,
  opts?: {
    listingCode?: string;
    canPayFromBalance?: boolean;
    feeUzs?: number;
    isReadyToSubmit?: boolean;
  },
): Record<string, unknown> {
  if (opts?.isReadyToSubmit && opts.listingCode) {
    return buildReadyToSubmitReplyMarkup(opts.listingCode);
  }
  if (typeof opts?.feeUzs === 'number' && opts.feeUzs <= 0 && opts.listingCode) {
    return buildReadyToSubmitReplyMarkup(opts.listingCode, { isFree: true });
  }
  const actionRow = [
    { text: '✏️ Tahrirlash', callback_data: 'buy:edit' },
    { text: '❌ Bekor qilish', callback_data: 'fsm:cancel' },
  ];
  const rows: Array<Array<Record<string, unknown>>> = [];
  if (opts?.canPayFromBalance && opts.listingCode) {
    rows.push([
      {
        text: `💳 Balansdan to‘lash (${formatUzs(opts.feeUzs ?? 0)})`,
        callback_data: `pay_listing_balance:${opts.listingCode}`,
      },
    ]);
    if (paymentWebAppUrl) {
      rows.push([{ text: '💳 Karta orqali to‘lash', web_app: { url: paymentWebAppUrl } }]);
    }
  } else if (paymentWebAppUrl) {
    rows.push([{ text: '✅ E’lonni joylashtirish', web_app: { url: paymentWebAppUrl } }]);
  }
  rows.push(actionRow);
  if (!paymentWebAppUrl && !opts?.canPayFromBalance) {
    rows.push([{ text: '🔙 Orqaga', callback_data: 'fsm:back' }]);
  }
  return { inline_keyboard: rows };
}

export function buildReadyToSubmitReplyMarkup(
  listingCode: string,
  opts?: { isFree?: boolean },
): Record<string, unknown> {
  return {
    inline_keyboard: [
      [
        {
          text: opts?.isFree
            ? '🚀 Bepul joylashtirish (Tasdiqlash)'
            : '✅ Tasdiqlash (Moderatsiyaga yuborish)',
          callback_data: `confirm_submit_listing:${listingCode}`,
        },
      ],
      [
        { text: '✏️ Tahrirlash', callback_data: `edit_ready_listing:${listingCode}` },
        { text: '❌ Bekor qilish', callback_data: `cancel_ready_listing:${listingCode}` },
      ],
    ],
  };
}

export const LISTING_READY_PAYMENT_PROMPT =
  "To'lovni amalga oshirish uchun quyidagi «To'lov qilish» tugmasini bosing. To'lov tasdiqlangach e'loningiz ma'lumotlari va «Tasdiqlash» tugmasi yuboriladi.";

export const BUY_READY_PAYMENT_PROMPT =
  "To'lovni amalga oshirish uchun quyidagi «✅ E’lonni joylashtirish» tugmasini bosing. To'lov tasdiqlangach sotib olish e'loningiz ma'lumotlari va «Tasdiqlash» tugmasi yuboriladi.";

export const PAID_LISTING_CONFIRM_PROMPT =
  "✅ To‘lov tasdiqlandi! E’loningizni moderatsiyaga yuborish uchun ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.";

export const FREE_LISTING_CONFIRM_PROMPT =
  "🎁 E’lon joylash narxi: BEPUL! Hech qanday to‘lov talab qilinmaydi — darhol tasdiqlab moderatsiyaga yuboring.";

export async function notifyTenantAdminPendingModeration(params: {
  tenantId: number;
  listing: typeof listings.$inferSelect;
  user: { username?: string | null; firstName?: string | null; telegramId?: string | null };
}): Promise<void> {
  const { tenantId, listing, user } = params;
  try {
    const typeLabel = listing.type === 'BUY' ? 'Akkaunt sotib olish' : 'Akkaunt sotish';
    const priceText =
      listing.type === 'BUY'
        ? `Budjet: ${formatPriceText(listing.priceUzs)}`
        : formatPriceText(listing.priceUzs, listing.exchangeOnly);
    const author = user.username ? `@${stripLeadingAt(user.username)}` : user.firstName || 'Foydalanuvchi';

    // 1. In-app notification for Client Admin dashboard
    await db
      .insert(notifications)
      .values({
        tenantId,
        title: `Yangi e’lon moderatsiyada (#${listing.listingCode})`,
        body: `${typeLabel} · ${priceText} · ${author}`,
        isRead: false,
      })
      .catch(() => {});

    // 2. Telegram notification to tenant's clientTelegramId if numeric
    const [tenant] = await db
      .select({ clientTelegramId: tenants.clientTelegramId })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    const adminChatId = (tenant?.clientTelegramId || '').trim();
    if (!/^-?\d{5,20}$/.test(adminChatId)) return;

    const [bot] = await db
      .select()
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenantId))
      .limit(1);
    if (!bot || bot.status !== 'ACTIVE' || !bot.isVerifiedLive) return;
    const token = decryptSecret(bot.encryptedToken);
    if (!isValidBotTokenFormat(token)) return;

    const msgHtml =
      `🔔 <b>Yangi e’lon moderatsiyaga keldi!</b>\n\n` +
      `🆔 <b>Kod:</b> <code>#${escapeHtml(listing.listingCode)}</code>\n` +
      `📂 <b>Tur:</b> ${escapeHtml(typeLabel)}\n` +
      `📝 <b>Sarlavha:</b> ${escapeHtml(listing.title)}\n` +
      `💵 <b>Narx:</b> ${escapeHtml(priceText)}\n` +
      `👤 <b>Muallif:</b> ${escapeHtml(author)}\n\n` +
      `<i>Client Admin paneli → E’lonlar → Moderatsiya bo‘limida tekshirishingiz mumkin.</i>`;
    await telegramSendMessage(token, adminChatId, msgHtml);
  } catch {
    // Non-fatal: never block user confirmation flow if admin notification fails
  }
}

export async function sendPaidListingConfirmPreview(params: {
  tenantId: number;
  userId: number;
  listingId: number;
  orderCode?: string | null;
  paidAmountUzs?: number | null;
  remainingBalanceUzs?: number | null;
  fromBalance?: boolean;
  isFree?: boolean;
}): Promise<boolean> {
  const { tenantId, userId, listingId, orderCode, paidAmountUzs, remainingBalanceUzs, fromBalance, isFree } = params;
  try {
    const [bot] = await db
      .select()
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenantId))
      .limit(1);
    if (!bot || bot.status !== 'ACTIVE' || !bot.isVerifiedLive) return false;
    const token = decryptSecret(bot.encryptedToken);
    if (!isValidBotTokenFormat(token)) return false;

    const [user] = await db
      .select()
      .from(tenantUsers)
      .where(and(eq(tenantUsers.id, userId), eq(tenantUsers.tenantId, tenantId)))
      .limit(1);
    if (!user?.telegramId) return false;

    const [listing] = await db
      .select()
      .from(listings)
      .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId), eq(listings.userId, userId)))
      .limit(1);
    if (!listing) return false;

    const [settings] = await db
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);
    const guarantors = await db
      .select()
      .from(tenantGuarantorAdmins)
      .where(and(eq(tenantGuarantorAdmins.tenantId, tenantId), eq(tenantGuarantorAdmins.isActive, true)))
      .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));

    const isBuy = listing.type === 'BUY';
    const customEmojiIds = await loadListingCustomEmojiMap(tenantId);
    const postHtml = buildTelegramListingHtml({
      listingCode: listing.listingCode,
      type: isBuy ? 'BUY' : 'SELL',
      title: listing.title,
      priceUzs: listing.priceUzs,
      exchangeAllowed: listing.exchangeAllowed,
      exchangeOnly: listing.exchangeOnly,
      googleLinked: listing.googleLinked,
      gameCenterLinked: listing.gameCenterLinked,
      teamStrength: listing.teamStrength ?? null,
      description: listing.description || '',
      footerText: settings?.listingFooterText || '',
      botUsername: bot.botUsername,
      ownerUsername: user.username,
      guarantors: guarantors.map((g) => ({
        name: g.name,
        telegramUsername: g.telegramUsername,
        profileUrl: g.profileUrl,
      })),
      customEmojiIds,
      maxVisibleLength: isBuy ? 4096 : 1024,
    });

    if (isBuy) {
      await telegramSendMessage(token, user.telegramId, postHtml);
    } else {
      const images = await loadListingImageBinariesForTelegram(tenantId, listing.id);
      const binaryImages = images.filter((i) => i.buffer.length > 0);
      if (binaryImages.length === 1) {
        await telegramSendPhotoBinary(token, user.telegramId, binaryImages[0]!, postHtml);
      } else if (binaryImages.length >= 2) {
        await telegramSendMediaGroupBinary(token, user.telegramId, binaryImages, postHtml);
      } else {
        await telegramSendMessage(token, user.telegramId, postHtml);
      }
    }

    const lines: string[] = [
      `<b>${isFree ? FREE_LISTING_CONFIRM_PROMPT : PAID_LISTING_CONFIRM_PROMPT}</b>`,
      '',
      `🆔 <b>E’lon:</b> <code>#${escapeHtml(listing.listingCode)}</code>`,
    ];
    if (isFree) {
      lines.push(`✨ <b>Xizmat haqi:</b> <b>🎁 BEPUL</b>`);
    } else {
      if (orderCode) lines.push(`🧾 <b>Buyurtma:</b> <code>${escapeHtml(orderCode)}</code>`);
      if (typeof paidAmountUzs === 'number' && paidAmountUzs >= 0) {
        lines.push(
          fromBalance
            ? `💳 <b>Balansdan yechilgan summa:</b> <b>${escapeHtml(formatUzs(paidAmountUzs))}</b>`
            : `💵 <b>To‘langan summa:</b> <b>${escapeHtml(formatUzs(paidAmountUzs))}</b>`,
        );
      }
      if (typeof remainingBalanceUzs === 'number') {
        lines.push(`💰 <b>Qolgan balans:</b> <b>${escapeHtml(formatUzs(remainingBalanceUzs))}</b>`);
      }
    }
    lines.push('', '<i>Quyidagi tugmalardan birini tanlang:</i>');

    await telegramSendMessage(
      token,
      user.telegramId,
      lines.join('\n'),
      buildReadyToSubmitReplyMarkup(listing.listingCode, { isFree }),
    );
    return true;
  } catch (err) {
    console.error('[telegram-bot] sendPaidListingConfirmPreview error:', err instanceof Error ? err.message : err);
    return false;
  }
}

async function sendListingPreview(
  token: string,
  chatId: string,
  tenantId: number,
  user: typeof tenantUsers.$inferSelect,
  data: BotFsmData,
  bot: typeof telegramBots.$inferSelect,
  settings: typeof tenantSettings.$inferSelect | null,
) {
  const isBuy = data.type === 'BUY';
  const ensured = await ensureDraftListing(tenantId, user.id, data);
  const listing = ensured.listing;
  // Save draftListingId back to user FSM so editing/back/cancel never duplicates drafts
  if (ensured.data.draftListingId !== data.draftListingId) {
    await setUserFsm(tenantId, user.id, 'LISTING_PREVIEW', ensured.data);
  }

  const priceUzs = isBuy ? (data.priceUzs ?? 0) : data.exchangeOnly ? 0 : (data.priceUzs ?? 0);
  const feeUzs = await calcTenantFee(tenantId, priceUzs);
  const guarantors = await db
    .select()
    .from(tenantGuarantorAdmins)
    .where(and(eq(tenantGuarantorAdmins.tenantId, tenantId), eq(tenantGuarantorAdmins.isActive, true)))
    .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));

  const title = buildAutoListingTitle(data);
  await db
    .update(listings)
    .set({
      type: isBuy ? 'BUY' : 'SELL',
      title,
      priceUzs,
      exchangeAllowed: isBuy ? Boolean(data.exchangeAllowed) : Boolean(data.exchangeAllowed || data.exchangeOnly),
      exchangeOnly: isBuy ? false : Boolean(data.exchangeOnly),
      googleLinked: Boolean(data.googleLinked),
      gameCenterLinked: Boolean(data.gameCenterLinked),
      teamStrength: data.teamStrength ?? null,
      description: data.description || '',
      feeUzs,
      updatedAt: new Date(),
    })
    .where(and(eq(listings.id, listing.id), eq(listings.tenantId, tenantId)));

  const customEmojiIds = await loadListingCustomEmojiMap(tenantId);
  const postHtml = buildTelegramListingHtml({
    listingCode: listing.listingCode,
    type: isBuy ? 'BUY' : 'SELL',
    title,
    priceUzs,
    exchangeAllowed: isBuy ? Boolean(data.exchangeAllowed) : Boolean(data.exchangeAllowed || data.exchangeOnly),
    exchangeOnly: isBuy ? false : Boolean(data.exchangeOnly),
    googleLinked: Boolean(data.googleLinked),
    gameCenterLinked: Boolean(data.gameCenterLinked),
    teamStrength: data.teamStrength ?? null,
    description: data.description || '',
    footerText: settings?.listingFooterText || '',
    botUsername: bot.botUsername,
    ownerUsername: user.username,
    guarantors: guarantors.map((g) => ({
      name: g.name,
      telegramUsername: g.telegramUsername,
      profileUrl: g.profileUrl,
    })),
    customEmojiIds,
    maxVisibleLength: isBuy ? 4096 : 1024,
  });

  // BUY listings NEVER attach or require images
  if (isBuy) {
    await telegramSendMessage(token, chatId, postHtml);
  } else {
    const images = await loadListingImageBinariesForTelegram(tenantId, listing.id);
    const binaryImages = images.filter((i) => i.buffer.length > 0);
    if (binaryImages.length === 1) {
      await telegramSendPhotoBinary(token, chatId, binaryImages[0]!, postHtml);
    } else if (binaryImages.length >= 2) {
      await telegramSendMediaGroupBinary(token, chatId, binaryImages, postHtml);
    } else {
      await telegramSendMessage(token, chatId, postHtml);
    }
  }

  const [bal] = await db
    .select()
    .from(balances)
    .where(and(eq(balances.tenantId, tenantId), eq(balances.userId, user.id)))
    .limit(1);
  const balanceUzs = bal?.amountUzs ?? 0;

  const [tenantRow] = await db
    .select({ slug: tenants.slug })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  const activeOrder = await PaymentOrchestrator.findActiveListingOrder({
    tenantId,
    userId: user.id,
    listingId: listing.id,
  }).catch(() => null);

  const urlResult = buildListingPaymentWebAppUrl({
    frontendPublicUrl: getRuntimeSetting('platform.frontend_public_url'),
    webappDomain: getRuntimeSetting('platform.webapp_domain'),
    tenantSlug: tenantRow?.slug,
    listingId: listing.id,
    orderId: activeOrder?.id ?? null,
  });

  const readyHeader = isBuy ? '<b>4/4 · 📋 Tasdiqlash — E’lon tayyor!</b>' : '<b>📋 E’lon tayyor!</b>';
  const replyMarkupBuilder = isBuy ? buildBuyPreviewReplyMarkup : buildListingPreviewReplyMarkup;

  // If user is editing an already-paid READY_TO_SUBMIT listing, show confirm button immediately (no re-payment!)
  if (listing.status === 'READY_TO_SUBMIT') {
    await telegramSendMessage(
      token,
      chatId,
      `<b>✏️ O‘zgarishlar saqlandi!</b>\n\n` +
        `🆔 <b>E’lon:</b> <code>#${escapeHtml(listing.listingCode)}</code>\n` +
        (feeUzs <= 0
          ? `E’lon joylash narxi: <b>🎁 BEPUL</b>. Moderatsiyaga yuborish uchun «Bepul joylashtirish» tugmasini bosing.`
          : `E’loningiz to‘lovi allaqachon tasdiqlangan. Moderatsiyaga yuborish uchun «Tasdiqlash» tugmasini bosing.`),
      buildReadyToSubmitReplyMarkup(listing.listingCode, { isFree: feeUzs <= 0 }),
    );
    return;
  }

  // FREE TIER (0 so‘m): promote straight to READY_TO_SUBMIT and NEVER show payment button
  if (feeUzs <= 0) {
    await db
      .update(listings)
      .set({ status: 'READY_TO_SUBMIT', feeUzs: 0, updatedAt: new Date() })
      .where(and(eq(listings.id, listing.id), eq(listings.tenantId, tenantId)));
    await db.insert(listingStatusHistory).values({
      tenantId,
      listingId: listing.id,
      fromStatus: listing.status,
      toStatus: 'READY_TO_SUBMIT',
      note: 'Bepul tarif (0 so‘m) — to‘lov oynasi ochilmadi.',
    });
    broadcastToTenant(tenantId, 'listing:updated', {
      listingId: listing.id,
      status: 'READY_TO_SUBMIT',
    });
    await telegramSendMessage(
      token,
      chatId,
      `${readyHeader}\n\n` +
        `✨ <b>Ajoyib xushxabar!</b>\n` +
        `E’lon joylash narxi: <b>🎁 BEPUL</b>\n` +
        `Hech qanday to‘lov talab qilinmaydi — balansdan pul yechilmaydi!\n\n` +
        `<i>Ma’lumotlarni tekshirib, darhol moderatsiyaga yuboring:</i>`,
      buildReadyToSubmitReplyMarkup(listing.listingCode, { isFree: true }),
    );
    return;
  }

  const canPayFromBalance = balanceUzs >= feeUzs;
  const missingUzs = Math.max(0, feeUzs - balanceUzs);
  const webAppUrl = urlResult.ok ? urlResult.url : null;

  if (!urlResult.ok && !canPayFromBalance) {
    const safeReason = urlResult.reason;
    console.error('[telegram-bot] listing payment WebApp URL unavailable', {
      tenantId,
      botId: bot.id,
      listingId: listing.id,
      reason: safeReason,
    });
    try {
      await db.insert(webhookLogs).values({
        tenantId,
        botId: bot.id,
        eventType: 'webapp_payment_url_missing',
        statusCode: 500,
        payloadSummary: `E'lon #${listing.id} uchun to'lov WebApp havolasi shakllantirilmadi (${safeReason}).`,
        error: safeReason,
      });
    } catch {
      // Do not break user notification if logging fails
    }

    await telegramSendMessage(
      token,
      chatId,
      `${readyHeader}\n\n` +
        `E’lon joylash to‘lovi: <b>${formatPriceText(feeUzs)}</b>\n` +
        `Joriy balansingiz: <b>${formatPriceText(balanceUzs)}</b>\n` +
        `Yetishmayotgan summa: <b>${formatPriceText(missingUzs)}</b>\n\n` +
        `⚠️ Hozircha to'lov sahifasi havolasi sozlanmaganligi sababli WebApp tugmasini ochib bo'lmadi. ` +
        `E'loningiz qoralama sifatida saqlandi — birozdan so'ng qayta urinib ko'ring yoki administratorga murojaat qiling.`,
      replyMarkupBuilder(null),
    );
    return;
  }

  if (canPayFromBalance) {
    await telegramSendMessage(
      token,
      chatId,
      `${readyHeader}\n\n` +
        `E’lon joylash to‘lovi: <b>${formatPriceText(feeUzs)}</b>\n` +
        `Joriy balansingiz: <b>${formatPriceText(balanceUzs)}</b> ✅\n\n` +
        `Balansingiz yetarli! «Balansdan to‘lash» tugmasini bosing. To‘lovdan so‘ng ma’lumotlarni yana bir bor tekshirib, moderatsiyaga yuborish uchun «Tasdiqlash» tugmasini bosasiz.`,
      replyMarkupBuilder(webAppUrl, {
        listingCode: listing.listingCode,
        canPayFromBalance: true,
        feeUzs,
      }),
    );
    return;
  }

  await telegramSendMessage(
    token,
    chatId,
    `${readyHeader}\n\n` +
      `E’lon joylash to‘lovi: <b>${formatPriceText(feeUzs)}</b>\n` +
      `Joriy balansingiz: <b>${formatPriceText(balanceUzs)}</b>\n` +
      `Yetishmayotgan summa: <b>${formatPriceText(missingUzs)}</b>\n\n` +
      (isBuy ? BUY_READY_PAYMENT_PROMPT : LISTING_READY_PAYMENT_PROMPT),
    replyMarkupBuilder(webAppUrl, {
      listingCode: listing.listingCode,
      canPayFromBalance: false,
      feeUzs,
    }),
  );
}

function buildAutoListingTitle(data: BotFsmData): string {
  const prefix = data.type === 'BUY' ? 'Akkaunt sotib olish' : 'eFootball akkaunt';
  const desc = (data.description || '').trim().split('\n')[0]?.trim() || '';
  if (desc.length >= 4) {
    return `${prefix} — ${desc.slice(0, 60)}`;
  }
  return prefix;
}

/**
 * Ingests a Telegram photo or GIF animation via unified MediaService into PostgreSQL media_assets + listing_images.
 */
async function downloadAndSaveTelegramPhoto(params: {
  token: string;
  tenantId: number;
  botId: number;
  uploaderUserId?: number | null;
  listingId: number;
  fileId: string;
  fileUniqueId?: string | null;
  width?: number | null;
  height?: number | null;
  mediaType?: MediaTypeKind;
  fileName?: string | null;
  sortOrder: number;
}): Promise<{ ok: boolean; error?: string; mediaAssetId?: string; url?: string }> {
  try {
    const asset = await MediaService.ingestFromTelegramFileId({
      tenantId: params.tenantId,
      botId: params.botId,
      token: params.token,
      uploaderUserId: params.uploaderUserId ?? null,
      fileId: params.fileId,
      fileUniqueId: params.fileUniqueId ?? null,
      width: params.width ?? null,
      height: params.height ?? null,
      mediaType: params.mediaType ?? 'photo',
      fileName: params.fileName ?? null,
    });

    const linked = await MediaService.linkMediaAssetToListing({
      tenantId: params.tenantId,
      botId: params.botId,
      listingId: params.listingId,
      mediaAssetId: asset.id,
      sortOrder: params.sortOrder,
    });

    if (!linked.ok) {
      return { ok: false, error: linked.error || 'Media e’longa bog‘lab bo‘lmadi.' };
    }
    return { ok: true, mediaAssetId: asset.id, url: linked.url };
  } catch (err) {
    if (err instanceof MediaServiceError) {
      return { ok: false, error: err.userMessage };
    }
    return { ok: false, error: 'Rasm faylini yuklab bo‘lmadi.' };
  }
}

/**
 * Flushes a buffered Telegram Media Group (album) strictly ordered by telegram_message_id.
 * Enforces atomic DB claim so parallel webhook updates or retries NEVER double-process or mix albums.
 */
async function flushMediaGroup(params: {
  tenantId: number;
  botId: number;
  chatId: string;
  telegramUserId: string;
  mediaGroupId: string;
  token: string;
}) {
  const key = `${params.tenantId}:${params.chatId}:${params.mediaGroupId}`;
  if (mediaGroupFlushLocks.has(key)) return;
  mediaGroupFlushLocks.add(key);

  try {
    await withUserPhotoQueue(`${params.tenantId}:${params.telegramUserId}`, async () => {
      // 1. Atomically claim all BUFFERED items for this tenant + chat + media_group_id
      let claimedRows: Array<{
        id: number;
        telegramMessageId: number;
        telegramFileId: string;
      }> = [];

      try {
        claimedRows = await db
          .update(telegramMediaGroupBuffer)
          .set({ status: 'PROCESSING' })
          .where(
            and(
              eq(telegramMediaGroupBuffer.tenantId, params.tenantId),
              eq(telegramMediaGroupBuffer.botId, params.botId),
              eq(telegramMediaGroupBuffer.chatId, params.chatId),
              eq(telegramMediaGroupBuffer.mediaGroupId, params.mediaGroupId),
              eq(telegramMediaGroupBuffer.status, 'BUFFERED'),
            ),
          )
          .returning({
            id: telegramMediaGroupBuffer.id,
            telegramMessageId: telegramMediaGroupBuffer.telegramMessageId,
            telegramFileId: telegramMediaGroupBuffer.telegramFileId,
          });
      } catch {
        return;
      }

      if (claimedRows.length === 0) return;

      // Sort strictly by Telegram message_id ascending so album order stays consistent
      claimedRows.sort((a, b) => a.telegramMessageId - b.telegramMessageId);

      // Deduplicate identical file_ids within the same album batch
      const seenFiles = new Set<string>();
      const uniqueRows = claimedRows.filter((r) => {
        if (seenFiles.has(r.telegramFileId)) return false;
        seenFiles.add(r.telegramFileId);
        return true;
      });

      const [user] = await db
        .select()
        .from(tenantUsers)
        .where(and(eq(tenantUsers.tenantId, params.tenantId), eq(tenantUsers.telegramId, params.telegramUserId)))
        .limit(1);

      if (!user || user.fsmState !== 'LISTING_PHOTOS') {
        await db
          .update(telegramMediaGroupBuffer)
          .set({ status: 'FAILED', flushedAt: new Date() })
          .where(inArray(telegramMediaGroupBuffer.id, claimedRows.map((r) => r.id)));
        return;
      }

      const currentData = readFsmData(user);
      const ensured = await ensureDraftListing(params.tenantId, user.id, currentData);
      if (ensured.data.draftListingId !== currentData.draftListingId) {
        await setUserFsm(params.tenantId, user.id, 'LISTING_PHOTOS', ensured.data);
      }

      const existingCount = await countListingImages(params.tenantId, ensured.listing.id);
      const remaining = Math.max(0, MAX_LISTING_IMAGES - existingCount);
      const toProcess = uniqueRows.slice(0, remaining);
      const droppedCount = uniqueRows.length - toProcess.length;

      let savedCount = 0;
      let failedCount = 0;
      for (let i = 0; i < toProcess.length; i++) {
        const item = toProcess[i]!;
        const dlRes = await downloadAndSaveTelegramPhoto({
          token: params.token,
          tenantId: params.tenantId,
          botId: params.botId,
          uploaderUserId: user.id,
          listingId: ensured.listing.id,
          fileId: item.telegramFileId,
          sortOrder: existingCount + savedCount,
        });
        if (dlRes.ok) {
          savedCount += 1;
        } else {
          failedCount += 1;
        }
      }

      await db
        .update(telegramMediaGroupBuffer)
        .set({ status: 'FLUSHED', flushedAt: new Date() })
        .where(inArray(telegramMediaGroupBuffer.id, claimedRows.map((r) => r.id)));

      const totalCount = existingCount + savedCount;
      const lines: string[] = [];

      if (totalCount >= MAX_LISTING_IMAGES) {
        lines.push(`📸 ${MAX_LISTING_IMAGES}/${MAX_LISTING_IMAGES} rasm qabul qilindi. Keyingi bosqichga o‘tishingiz mumkin.`);
      } else if (savedCount > 0) {
        lines.push(`📸 ${totalCount}/${MAX_LISTING_IMAGES} rasm qabul qilindi. Yana rasm yuborishingiz yoki davom etishingiz mumkin`);
      }

      if (droppedCount > 0) {
        lines.push(`⚠️ Maksimal ${MAX_LISTING_IMAGES} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`);
      }
      if (failedCount > 0) {
        lines.push(`⚠️ ${failedCount} ta rasmni yuklab bo‘lmadi yoki formati noto‘g‘ri.`);
      }
      if (lines.length === 0) {
        lines.push(`⚠️ Maksimal ${MAX_LISTING_IMAGES} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`);
      }

      await telegramSendMessage(
        params.token,
        params.chatId,
        lines.join('\n\n'),
        photoCountReplyMarkup(totalCount > 0),
      );
    });
  } finally {
    mediaGroupFlushLocks.delete(key);
    mediaGroupTimers.delete(key);
  }
}

/**
 * Periodically sweeps any stale BUFFERED media groups left over after a process restart.
 */
export async function sweepStaleMediaGroupBuffers(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - MEDIA_GROUP_DEBOUNCE_MS * 2);
    const stale = await db
      .select({
        tenantId: telegramMediaGroupBuffer.tenantId,
        botId: telegramMediaGroupBuffer.botId,
        chatId: telegramMediaGroupBuffer.chatId,
        telegramUserId: telegramMediaGroupBuffer.telegramUserId,
        mediaGroupId: telegramMediaGroupBuffer.mediaGroupId,
      })
      .from(telegramMediaGroupBuffer)
      .where(and(eq(telegramMediaGroupBuffer.status, 'BUFFERED'), lt(telegramMediaGroupBuffer.createdAt, cutoff)))
      .limit(20);

    const uniqueKeys = new Set<string>();
    for (const row of stale) {
      const k = `${row.tenantId}:${row.chatId}:${row.mediaGroupId}`;
      if (uniqueKeys.has(k)) continue;
      uniqueKeys.add(k);
      const [bot] = await db
        .select()
        .from(telegramBots)
        .where(eq(telegramBots.id, row.botId))
        .limit(1);
      if (!bot || bot.status !== 'ACTIVE') continue;
      const token = decryptSecret(bot.encryptedToken);
      if (!isValidBotTokenFormat(token)) continue;
      void flushMediaGroup({ ...row, token });
    }
  } catch {
    // Ignore when DB/table is unavailable
  }
}

function scheduleMediaGroupFlush(params: {
  tenantId: number;
  botId: number;
  chatId: string;
  telegramUserId: string;
  mediaGroupId: string;
  token: string;
}) {
  const key = `${params.tenantId}:${params.chatId}:${params.mediaGroupId}`;
  const prev = mediaGroupTimers.get(key);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    void flushMediaGroup(params);
  }, MEDIA_GROUP_DEBOUNCE_MS);
  mediaGroupTimers.set(key, timer);
}

async function handleIncomingMedia(params: {
  tenantId: number;
  bot: typeof telegramBots.$inferSelect;
  token: string;
  chatId: string;
  user: typeof tenantUsers.$inferSelect;
  messageId: number;
  mediaGroupId?: string;
  fileId: string;
  fileUniqueId?: string;
  width?: number;
  height?: number;
  fileSize?: number;
  fileName?: string;
  mediaType: MediaTypeKind;
}) {
  const {
    tenantId,
    bot,
    token,
    chatId,
    user,
    messageId,
    mediaGroupId,
    fileId,
    fileUniqueId,
    width,
    height,
    fileSize,
    fileName,
    mediaType,
  } = params;
  if (!fileId) return;

  const fsmData = readFsmData(user);
  if (user.fsmState === 'BUY_BUDGET' || user.fsmState === 'BUY_REQUIREMENTS' || user.fsmState === 'BUY_EXTRAS' || fsmData.type === 'BUY') {
    await telegramSendMessage(
      token,
      chatId,
      'ℹ️ Akkaunt sotib olish e’lonida rasm yuklash talab qilinmaydi. Iltimos, joriy savolga matn yoki tugma orqali javob bering.',
    );
    return;
  }
  if (user.fsmState !== 'LISTING_PHOTOS') {
    await telegramSendMessage(
      token,
      chatId,
      'Rasm yuborish uchun avval «➕ Elon berish» bo‘limiga o‘ting va «🔺 Akkaunt sotish» turini tanlang.',
      await getMainReplyKeyboardForTenant(tenantId),
    );
    return;
  }

  // Case 1: Album / Media Group -> persist to DB buffer & reset debounce timer
  if (mediaGroupId) {
    try {
      await db
        .insert(telegramMediaGroupBuffer)
        .values({
          tenantId,
          botId: bot.id,
          chatId,
          telegramUserId: user.telegramId,
          mediaGroupId,
          telegramMessageId: messageId,
          telegramFileId: fileId,
          fileUniqueId: fileUniqueId || '',
          fileSizeHint: fileSize || 0,
          status: 'BUFFERED',
        })
        .onConflictDoNothing({
          target: [
            telegramMediaGroupBuffer.botId,
            telegramMediaGroupBuffer.chatId,
            telegramMediaGroupBuffer.telegramMessageId,
          ],
        });
    } catch {
      // Fallback: if migration isn't applied yet, process single media directly
      await handleSinglePhotoUpload({
        tenantId,
        bot,
        token,
        chatId,
        user,
        fileId,
        fileUniqueId,
        width,
        height,
        fileName,
        mediaType,
      });
      return;
    }

    scheduleMediaGroupFlush({
      tenantId,
      botId: bot.id,
      chatId,
      telegramUserId: user.telegramId,
      mediaGroupId,
      token,
    });
    return;
  }

  // Case 2: Single photo or GIF -> serialize per user so concurrent updates respect 8-limit
  await withUserPhotoQueue(`${tenantId}:${user.telegramId}`, () =>
    handleSinglePhotoUpload({
      tenantId,
      bot,
      token,
      chatId,
      user,
      fileId,
      fileUniqueId,
      width,
      height,
      fileName,
      mediaType,
    }),
  );
}

async function handleIncomingPhoto(params: {
  tenantId: number;
  bot: typeof telegramBots.$inferSelect;
  token: string;
  chatId: string;
  user: typeof tenantUsers.$inferSelect;
  messageId: number;
  mediaGroupId?: string;
  photos: NonNullable<NonNullable<TelegramUpdatePayload['message']>['photo']>;
}) {
  const highest = pickLargestTelegramPhoto(params.photos);
  if (!highest?.file_id) return;
  await handleIncomingMedia({
    tenantId: params.tenantId,
    bot: params.bot,
    token: params.token,
    chatId: params.chatId,
    user: params.user,
    messageId: params.messageId,
    mediaGroupId: params.mediaGroupId,
    fileId: highest.file_id,
    fileUniqueId: highest.file_unique_id,
    width: highest.width,
    height: highest.height,
    fileSize: highest.file_size,
    mediaType: 'photo',
  });
}

async function handleSinglePhotoUpload(params: {
  tenantId: number;
  bot: typeof telegramBots.$inferSelect;
  token: string;
  chatId: string;
  user: typeof tenantUsers.$inferSelect;
  fileId: string;
  fileUniqueId?: string;
  width?: number;
  height?: number;
  fileName?: string;
  mediaType?: MediaTypeKind;
}) {
  const { tenantId, bot, token, chatId } = params;
  // Re-read fresh FSM state inside queue lock
  const [freshUser] = await db
    .select()
    .from(tenantUsers)
    .where(and(eq(tenantUsers.id, params.user.id), eq(tenantUsers.tenantId, tenantId)))
    .limit(1);
  if (!freshUser || freshUser.fsmState !== 'LISTING_PHOTOS') return;

  const data = readFsmData(freshUser);
  const ensured = await ensureDraftListing(tenantId, freshUser.id, data);
  if (ensured.data.draftListingId !== data.draftListingId) {
    await setUserFsm(tenantId, freshUser.id, 'LISTING_PHOTOS', ensured.data);
  }

  const existingCount = await countListingImages(tenantId, ensured.listing.id);
  if (existingCount >= MAX_LISTING_IMAGES) {
    await telegramSendMessage(
      token,
      chatId,
      `⚠️ Maksimal ${MAX_LISTING_IMAGES} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.\n\n📸 ${MAX_LISTING_IMAGES}/${MAX_LISTING_IMAGES} rasm qabul qilindi. Keyingi bosqichga o‘tishingiz mumkin.`,
      photoCountReplyMarkup(true),
    );
    return;
  }

  const dl = await downloadAndSaveTelegramPhoto({
    token,
    tenantId,
    botId: bot.id,
    uploaderUserId: freshUser.id,
    listingId: ensured.listing.id,
    fileId: params.fileId,
    fileUniqueId: params.fileUniqueId ?? null,
    width: params.width ?? null,
    height: params.height ?? null,
    fileName: params.fileName ?? null,
    mediaType: params.mediaType ?? 'photo',
    sortOrder: existingCount,
  });

  if (!dl.ok) {
    await telegramSendMessage(
      token,
      chatId,
      `⚠️ ${params.mediaType === 'animation' ? 'GIF' : 'Rasm'} qabul qilinmadi: ${escapeHtml(dl.error || 'Format noto‘g‘ri.')}\n\n📸 Hozircha ${existingCount}/${MAX_LISTING_IMAGES} rasm mavjud.`,
      photoCountReplyMarkup(existingCount > 0),
    );
    return;
  }

  const totalCount = existingCount + 1;
  const label = params.mediaType === 'animation' ? 'GIF' : 'rasm';
  const text =
    totalCount >= MAX_LISTING_IMAGES
      ? `📸 ${MAX_LISTING_IMAGES}/${MAX_LISTING_IMAGES} ${label} qabul qilindi. Keyingi bosqichga o‘tishingiz mumkin.`
      : `📸 ${totalCount}/${MAX_LISTING_IMAGES} ${label} qabul qilindi. Yana rasm yoki GIF yuborishingiz yoki davom etishingiz mumkin`;

  await telegramSendMessage(token, chatId, text, photoCountReplyMarkup(true));
}

async function sendMyListingsMessage(params: {
  token: string;
  chatId: string;
  tenantId: number;
  userId: number;
  filter: 'ACTIVE' | 'PENDING' | 'DONE' | 'REJECTED';
  page: number;
  editMessageId?: number;
}) {
  const { token, chatId, tenantId, userId, filter, page, editMessageId } = params;
  const all = await db
    .select()
    .from(listings)
    .where(and(eq(listings.tenantId, tenantId), eq(listings.userId, userId)))
    .orderBy(desc(listings.createdAt));

  const counts = {
    ACTIVE: all.filter((l) => l.status === 'ACTIVE').length,
    PENDING: all.filter((l) => l.status === 'PENDING_MODERATION' || l.status === 'PENDING_PAYMENT' || l.status === 'READY_TO_SUBMIT').length,
    DONE: all.filter((l) => l.status === 'SOLD' || l.status === 'EXCHANGED').length,
    REJECTED: all.filter((l) => l.status === 'REJECTED').length,
  };

  const filtered = all.filter((l) => {
    if (filter === 'ACTIVE') return l.status === 'ACTIVE';
    if (filter === 'PENDING') {
      return l.status === 'PENDING_MODERATION' || l.status === 'PENDING_PAYMENT' || l.status === 'READY_TO_SUBMIT';
    }
    if (filter === 'DONE') return l.status === 'SOLD' || l.status === 'EXCHANGED';
    return l.status === 'REJECTED';
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / MY_LISTINGS_PAGE_SIZE));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = filtered.slice(safePage * MY_LISTINGS_PAGE_SIZE, (safePage + 1) * MY_LISTINGS_PAGE_SIZE);

  const labelMap: Record<typeof filter, string> = {
    ACTIVE: 'Aktiv e’lonlar',
    PENDING: 'Kutilayotgan / Moderatsiyada',
    DONE: 'Yakunlangan e’lonlar',
    REJECTED: 'Rad etilgan e’lonlar',
  };

  let body = '';
  if (filtered.length === 0) {
    body =
      filter === 'ACTIVE'
        ? '🤷‍♂️ Sizda aktiv elon topilmadi!'
        : `Ushbu bo‘limda e’lon topilmadi (${labelMap[filter]}).`;
  } else {
    body = slice
      .map((l) => {
        const isBuy = l.type === 'BUY';
        const price = isBuy
          ? `Budjet: ${formatPriceText(l.priceUzs)}`
          : formatPriceText(l.priceUzs, l.exchangeOnly);
        const typeTag = isBuy ? '🛒 Sotib olish' : '🔺 Sotish';
        const statusLabel =
          l.status === 'ACTIVE'
            ? 'Aktiv'
            : l.status === 'READY_TO_SUBMIT'
              ? 'Tasdiqlash kutilmoqda ✅'
              : l.status === 'PENDING_MODERATION'
                ? 'Moderatsiyada'
                : l.status === 'PENDING_PAYMENT'
                  ? 'To‘lov kutilmoqda'
                  : l.status === 'SOLD'
                    ? (isBuy ? 'Yakunlangan' : 'Sotilgan')
                    : l.status === 'EXCHANGED'
                      ? 'Obmen qilingan'
                      : l.status === 'REJECTED'
                        ? `Rad etilgan${l.rejectReason ? ` (${escapeHtml(l.rejectReason.slice(0, 50))})` : ''}`
                        : l.status;
        return `• <b>#${escapeHtml(l.listingCode)}</b> [${typeTag}] — ${escapeHtml(l.title)}\n  💵 ${escapeHtml(price)} · <i>${statusLabel}</i>`;
      })
      .join('\n\n');
  }

  const text = `<b>📁 Mening e’lonlarim — ${labelMap[filter]}</b>\n\n${body}${
    totalPages > 1 ? `\n\n<i>Sahifa: ${safePage + 1}/${totalPages}</i>` : ''
  }`;

  const inlineRows: Array<Array<{ text: string; callback_data: string }>> = [
    [
      { text: `${filter === 'ACTIVE' ? '• ' : ''}Aktiv (${counts.ACTIVE})`, callback_data: 'my:ACTIVE:0' },
      { text: `${filter === 'PENDING' ? '• ' : ''}Moder. (${counts.PENDING})`, callback_data: 'my:PENDING:0' },
    ],
    [
      { text: `${filter === 'DONE' ? '• ' : ''}Yakun. (${counts.DONE})`, callback_data: 'my:DONE:0' },
      { text: `${filter === 'REJECTED' ? '• ' : ''}Rad (${counts.REJECTED})`, callback_data: 'my:REJECTED:0' },
    ],
  ];

  if (totalPages > 1) {
    const pager: Array<{ text: string; callback_data: string }> = [];
    if (safePage > 0) pager.push({ text: '⬅️ Oldingi', callback_data: `my:${filter}:${safePage - 1}` });
    if (safePage < totalPages - 1) pager.push({ text: '➡️ Keyingi', callback_data: `my:${filter}:${safePage + 1}` });
    if (pager.length > 0) inlineRows.push(pager);
  }

  const readyItems = filter === 'PENDING' ? slice.filter((l) => l.status === 'READY_TO_SUBMIT') : [];
  for (const r of readyItems) {
    inlineRows.push([
      {
        text: `✅ Tasdiqlash (#${r.listingCode})`,
        callback_data: `confirm_submit_listing:${r.listingCode}`,
      },
    ]);
  }

  const replyMarkup = { inline_keyboard: inlineRows };
  if (editMessageId) {
    const edited = await telegramEditMessageText(token, chatId, editMessageId, text, replyMarkup);
    if (edited.ok) return;
  }
  await telegramSendMessage(token, chatId, text, replyMarkup);
}

async function sendBalanceMessage(
  token: string,
  chatId: string,
  tenantId: number,
  userId: number,
) {
  const [bal] = await db
    .select()
    .from(balances)
    .where(and(eq(balances.tenantId, tenantId), eq(balances.userId, userId)))
    .limit(1);
  const recentTx = await db
    .select()
    .from(balanceLedger)
    .where(and(eq(balanceLedger.tenantId, tenantId), eq(balanceLedger.userId, userId)))
    .orderBy(desc(balanceLedger.createdAt))
    .limit(3);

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

  await telegramSendMessage(
    token,
    chatId,
    `<b>💰 Joriy balansingiz:</b> ${(bal?.amountUzs ?? 0).toLocaleString('uz-UZ')} so‘m${txText}`,
    {
      inline_keyboard: [[{ text: '➕ Balansni to‘ldirish', callback_data: 'bal:topup' }]],
    },
  );
}

async function sendAdminsMessage(
  token: string,
  chatId: string,
  tenantId: number,
  settings: typeof tenantSettings.$inferSelect | null,
) {
  const admins = await db
    .select()
    .from(tenantGuarantorAdmins)
    .where(and(eq(tenantGuarantorAdmins.tenantId, tenantId), eq(tenantGuarantorAdmins.isActive, true)))
    .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));

  const lines: string[] = ['<b>👮 Rasmiy garant adminlar:</b>'];
  if (admins.length > 0) {
    for (const a of admins) {
      const handle = `@${stripLeadingAt(a.telegramUsername)}`;
      const url = a.profileUrl || `https://t.me/${stripLeadingAt(a.telegramUsername)}`;
      lines.push(`• <b>${escapeHtml(a.name)}</b> — <a href="${escapeHtml(url)}">${escapeHtml(handle)}</a>`);
    }
  } else {
    lines.push('Garant adminlar mavjud emas.');
  }

  if (settings?.ownerContactUrl || settings?.ownerUsername) {
    const ownerLabel = settings.ownerName || settings.ownerUsername || 'Bot egasi';
    const ownerUrl = settings.ownerContactUrl || (settings.ownerUsername ? `https://t.me/${stripLeadingAt(settings.ownerUsername)}` : '');
    if (ownerUrl) {
      lines.push('', `Qo‘shimcha aloqa: <a href="${escapeHtml(ownerUrl)}">${escapeHtml(ownerLabel)}</a>`);
    }
  }

  await telegramSendMessage(
    token,
    chatId,
    lines.join('\n'),
    await getMainReplyKeyboardForTenant(tenantId),
  );
}

async function sendPricingMessage(token: string, chatId: string, tenantId: number) {
  const tiers = await db
    .select()
    .from(pricingTiers)
    .where(and(eq(pricingTiers.tenantId, tenantId), eq(pricingTiers.isActive, true)))
    .orderBy(asc(pricingTiers.minPriceUzs));

  const allFree = tiers.length > 0 && tiers.every((t) => t.feeUzs <= 0);
  const body =
    tiers.length > 0
      ? tiers
          .map(
            (t) =>
              `• ${t.minPriceUzs.toLocaleString('uz-UZ')} – ${t.maxPriceUzs.toLocaleString('uz-UZ')} UZS → <b>${
                t.feeUzs <= 0 ? '🎁 BEPUL' : `${t.feeUzs.toLocaleString('uz-UZ')} UZS`
              }</b>`,
          )
          .join('\n')
      : 'Tariflar hali belgilanmagan.';

  const header = allFree
    ? `<b>💰 E’lon narxlari:</b>\n🎉 <i>Hozir barcha e’lonlarni joylash BEPUL! To‘lov talab qilinmaydi.</i>\n\n${body}`
    : `<b>💰 E’lon narxlari:</b>\n\n${body}`;

  await telegramSendMessage(
    token,
    chatId,
    header,
    await getMainReplyKeyboardForTenant(tenantId),
  );
}

export type StartDeepLink =
  | { kind: 'new_listing' }
  | { kind: 'listing'; code: string }
  | { kind: 'garant'; code: string }
  | { kind: 'none' };

export function parseStartDeepLink(rawText: string | null | undefined): StartDeepLink {
  const parts = (rawText || '').trim().split(/\s+/);
  const payload = (parts[1] || '').trim();
  if (!payload) return { kind: 'none' };
  if (payload === 'new_listing') return { kind: 'new_listing' };
  if (payload.startsWith('listing_')) {
    const code = payload.slice('listing_'.length).trim();
    if (code && /^[a-zA-Z0-9_-]{1,48}$/.test(code)) {
      return { kind: 'listing', code };
    }
  }
  if (payload.startsWith('garant_')) {
    const code = payload.slice('garant_'.length).trim();
    if (code && /^[a-zA-Z0-9_-]{1,48}$/.test(code)) {
      return { kind: 'garant', code };
    }
  }
  return { kind: 'none' };
}

async function sendDeepLinkListingInfo(params: {
  token: string;
  chatId: string;
  tenantId: number;
  tenantSlug: string;
  listingCode: string;
}) {
  const { token, chatId, tenantId, tenantSlug, listingCode } = params;
  const [found] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.tenantId, tenantId), eq(listings.listingCode, listingCode)))
    .limit(1);

  if (!found || found.status !== 'ACTIVE') {
    await telegramSendMessage(
      token,
      chatId,
      `ℹ️ <b>#${escapeHtml(listingCode)}</b> raqamli e’lon topilmadi yoki hozircha faol emas.`,
      buildMainReplyKeyboard({ tenantSlug }),
    );
    return;
  }

  const [owner] = await db
    .select({ username: tenantUsers.username })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.id, found.userId), eq(tenantUsers.tenantId, tenantId)))
    .limit(1);

  const guarantors = await db
    .select()
    .from(tenantGuarantorAdmins)
    .where(
      and(
        eq(tenantGuarantorAdmins.tenantId, tenantId),
        eq(tenantGuarantorAdmins.isActive, true),
      ),
    )
    .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id))
    .limit(1);

  const isBuy = found.type === 'BUY';
  const priceLine =
    !isBuy && found.exchangeOnly
      ? '♻️ Faqat obmen'
      : found.priceUzs > 0
        ? escapeHtml(formatUzs(found.priceUzs))
        : 'Kelishiladi';
  const excerpt = (found.description || '').trim().slice(0, 260);
  const lines = [
    isBuy
      ? `🛒 <b>Akkaunt sotib olish — #${escapeHtml(found.listingCode)}</b>`
      : `🎮 <b>Akkaunt sotiladi — #${escapeHtml(found.listingCode)}</b>`,
    '',
    isBuy ? `💵 <b>Budjet:</b> ${priceLine}` : `💵 <b>Narx:</b> ${priceLine}`,
  ];
  if (found.teamStrength) {
    lines.push(`⚡ <b>OVR:</b> ${escapeHtml(String(found.teamStrength))}`);
  }
  if (excerpt) {
    lines.push('', `<blockquote>${escapeHtml(excerpt)}</blockquote>`);
  }

  const webAppUrl = buildTenantWebAppTabUrl({
    frontendPublicUrl: getRuntimeSetting('platform.frontend_public_url'),
    webappDomain: getRuntimeSetting('platform.webapp_domain'),
    tenantSlug,
    tab: 'home',
    listingId: found.id,
  });

  const inline_keyboard: Array<Array<Record<string, unknown>>> = [];
  if (webAppUrl.ok) {
    inline_keyboard.push([{ text: '🌐 WebApp’da ko‘rish', web_app: { url: webAppUrl.url } }]);
  }
  const contactRow: Array<Record<string, unknown>> = [];
  const sellerHandle = stripLeadingAt(owner?.username || '');
  if (sellerHandle && /^[a-zA-Z0-9_]{3,64}$/.test(sellerHandle)) {
    contactRow.push({ text: '💬 Sotuvchiga yozish', url: `https://t.me/${sellerHandle}` });
  }
  const garantHandle = stripLeadingAt(guarantors[0]?.telegramUsername || '');
  if (garantHandle && /^[a-zA-Z0-9_]{3,64}$/.test(garantHandle)) {
    contactRow.push({ text: '🛡 Garant orqali', url: `https://t.me/${garantHandle}` });
  }
  if (contactRow.length > 0) inline_keyboard.push(contactRow);

  await telegramSendMessage(
    token,
    chatId,
    lines.join('\n'),
    inline_keyboard.length > 0 ? { inline_keyboard } : buildMainReplyKeyboard({ tenantSlug }),
  );
}

async function sendDeepLinkGarantInfo(params: {
  token: string;
  chatId: string;
  tenantId: number;
  tenantSlug: string;
  listingCode: string;
  settings: typeof tenantSettings.$inferSelect | null;
}) {
  const { token, chatId, tenantId, tenantSlug, listingCode, settings } = params;
  const admins = await db
    .select()
    .from(tenantGuarantorAdmins)
    .where(
      and(
        eq(tenantGuarantorAdmins.tenantId, tenantId),
        eq(tenantGuarantorAdmins.isActive, true),
      ),
    )
    .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));

  const lines = [
    `🛡 <b>Garant orqali xavfsiz savdo</b>`,
    '',
    `E’lon kodi: <code>#${escapeHtml(listingCode)}</code>`,
    `Savdoni xavfsiz yakunlash uchun faqat rasmiy garant adminlar orqali ishlang. To‘lov va akkaunt tekshiruvi garant ishtirokida amalga oshiriladi.`,
  ];

  const inline_keyboard: Array<Array<{ text: string; url: string }>> = [];
  if (admins.length > 0) {
    lines.push('', '<b>Faol garant adminlar:</b>');
    for (const a of admins) {
      const handle = stripLeadingAt(a.telegramUsername);
      const url = a.profileUrl || (handle ? `https://t.me/${handle}` : '');
      lines.push(`• <b>${escapeHtml(a.name)}</b>${handle ? ` — @${escapeHtml(handle)}` : ''}`);
      if (url && /^https?:\/\//i.test(url)) {
        inline_keyboard.push([{ text: `🛡 ${a.name}`, url }]);
      }
    }
  } else {
    lines.push('', 'Hozircha faol garant admin biriktirilmagan.');
  }

  if (settings?.ownerContactUrl || settings?.ownerUsername) {
    const ownerLabel = settings.ownerName || settings.ownerUsername || 'Bot egasi';
    const ownerHandle = stripLeadingAt(settings.ownerUsername || '');
    const ownerUrl = settings.ownerContactUrl || (ownerHandle ? `https://t.me/${ownerHandle}` : '');
    if (ownerUrl && /^https?:\/\//i.test(ownerUrl)) {
      inline_keyboard.push([{ text: `👤 ${ownerLabel}`, url: ownerUrl }]);
    }
  }

  await telegramSendMessage(
    token,
    chatId,
    lines.join('\n'),
    inline_keyboard.length > 0 ? { inline_keyboard } : buildMainReplyKeyboard({ tenantSlug }),
  );
}

const PAYMENT_ORDER_TECH_RE =
  /hamyon|provider|provayder|gateway|\bapi\b|anti[\s-]?collision|payment[\s_-]?id|providertxid|tx[\s_-]?id|reconciliation|webhook/i;

const PROCESSING_PAYMENT_STATUSES = new Set([
  'VERIFYING',
  'CANCEL_REQUESTED',
  'RECONCILIATION_REQUIRED',
  'PREPARE',
]);

const OPEN_CANCELABLE_STATUSES = new Set(['PENDING', 'CREATED', 'WAITING']);

export function sanitizeTelegramPaymentMessage(
  raw: string | null | undefined,
  fallback: string,
): string {
  const cleaned = (raw || '').trim();
  if (!cleaned || PAYMENT_ORDER_TECH_RE.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

export function formatPaymentExpiryTime(expiresAt: Date | string | null | undefined): string {
  if (!expiresAt) return '—';
  const date = typeof expiresAt === 'string' ? new Date(expiresAt) : expiresAt;
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('uz-UZ', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Tashkent',
  });
}

export function buildWhiteLabelPaymentOrderHtml(
  order: Pick<typeof paymentOrders.$inferSelect, 'orderCode' | 'uniqueAmountUzs' | 'expiresAt'>,
  options?: { webAppUnavailable?: boolean },
): string {
  const expiresTime = formatPaymentExpiryTime(order.expiresAt);
  const footer = options?.webAppUnavailable
    ? '⚠️ To‘lov sahifasi havolasi vaqtincha mavjud emas. Birozdan so‘ng qayta urinib ko‘ring yoki administratorga murojaat qiling.'
    : 'To‘lovni amalga oshirish uchun quyidagi <b>«To‘lov qilish»</b> tugmasini bosing.';

  return (
    `💳 <b>To‘lov buyurtmasi yaratildi</b>\n\n` +
    `🆔 <b>Buyurtma:</b> <code>${escapeHtml(order.orderCode)}</code>\n` +
    `💵 <b>Summa:</b> ${escapeHtml(formatUzs(order.uniqueAmountUzs))}\n` +
    `⏳ <b>Muddat:</b> ${escapeHtml(expiresTime)} gacha\n\n` +
    footer
  );
}

export function buildWhiteLabelPaymentOrderMarkup(
  orderId: number,
  paymentWebAppUrl: string | null,
): Record<string, unknown> {
  const cancelBtn = { text: '❌ Bekor qilish', callback_data: `pay:cancel:${orderId}` };
  if (!paymentWebAppUrl) {
    return { inline_keyboard: [[cancelBtn]] };
  }
  return {
    inline_keyboard: [
      [{ text: '💳 To‘lov qilish', web_app: { url: paymentWebAppUrl } }],
      [cancelBtn],
    ],
  };
}

async function editPaymentMessageSafe(
  token: string,
  chatId: string,
  messageId: number | undefined,
  textHtml: string,
  replyMarkup?: Record<string, unknown>,
): Promise<void> {
  if (messageId) {
    const edited = await telegramEditMessageText(
      token,
      chatId,
      messageId,
      textHtml,
      replyMarkup ?? { inline_keyboard: [] },
    );
    if (edited.ok || edited.errorCode === 'MESSAGE_NOT_MODIFIED') {
      return;
    }
  }
  await telegramSendMessage(
    token,
    chatId,
    textHtml,
    replyMarkup && Array.isArray((replyMarkup as { inline_keyboard?: unknown[] }).inline_keyboard) &&
      (replyMarkup as { inline_keyboard: unknown[] }).inline_keyboard.length > 0
      ? replyMarkup
      : undefined,
  );
}

async function sendWhiteLabelPaymentOrder(params: {
  token: string;
  chatId: string;
  tenantId: number;
  botId: number;
  order: typeof paymentOrders.$inferSelect;
}): Promise<void> {
  const { token, chatId, tenantId, botId, order } = params;
  const [tenantRow] = await db
    .select({ slug: tenants.slug })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  const urlResult = buildListingPaymentWebAppUrl({
    frontendPublicUrl: getRuntimeSetting('platform.frontend_public_url'),
    webappDomain: getRuntimeSetting('platform.webapp_domain'),
    tenantSlug: tenantRow?.slug,
    listingId: order.listingId ?? null,
    orderId: order.id,
  });

  if (!urlResult.ok) {
    console.error('[telegram-bot] payment order WebApp URL unavailable', {
      tenantId,
      botId,
      orderId: order.id,
      reason: urlResult.reason,
    });
    try {
      await db.insert(webhookLogs).values({
        tenantId,
        botId,
        eventType: 'webapp_payment_url_missing',
        statusCode: 500,
        payloadSummary: `Buyurtma #${order.id} uchun to'lov WebApp havolasi shakllantirilmadi (${urlResult.reason}).`,
        error: urlResult.reason,
      });
    } catch {
      // Do not break user notification if logging fails
    }
  }

  const text = buildWhiteLabelPaymentOrderHtml(order, {
    webAppUnavailable: !urlResult.ok,
  });
  const replyMarkup = buildWhiteLabelPaymentOrderMarkup(
    order.id,
    urlResult.ok ? urlResult.url : null,
  );

  await telegramSendMessage(token, chatId, text, replyMarkup);
}

async function createTopupOrderInChat(params: {
  tenantId: number;
  botId: number;
  userId: number;
  token: string;
  chatId: string;
  amount: number;
}) {
  const { tenantId, botId, userId, token, chatId, amount } = params;
  if (amount < 3000 || amount > 50_000_000) {
    await telegramSendMessage(
      token,
      chatId,
      '⚠️ Minimal to‘ldirish summasi 3 000 so‘m (maksimal 50 000 000 so‘m).',
      fsmNavKeyboard([
        [{ text: '10 000' }, { text: '25 000' }],
        [{ text: '50 000' }, { text: '100 000' }],
      ]),
    );
    return;
  }

  try {
    const out = await PaymentOrchestrator.createOrder({
      tenantId,
      userId,
      paymentType: 'BALANCE_TOPUP',
      baseAmountUzs: amount,
      orderPrefix: 'TOP',
    });
    await setUserFsm(tenantId, userId, null, null);
    await sendWhiteLabelPaymentOrder({
      token,
      chatId,
      tenantId,
      botId,
      order: out.order,
    });
  } catch (err) {
    const msg =
      err instanceof Error && err.message === 'AMOUNT_COLLISION_EXHAUSTED'
        ? 'Hozirda bir xil summadagi ochiq to‘lovlar juda ko‘p. Bir necha daqiqadan so‘ng qayta urinib ko‘ring.'
        : 'To‘lov buyurtmasini yaratib bo‘lmadi. Keyinroq qayta urinib ko‘ring.';
    await telegramSendMessage(
      token,
      chatId,
      `⚠️ ${msg}`,
      await getMainReplyKeyboardForTenant(tenantId),
    );
  }
}

async function payListingWithBalance(params: {
  tenantId: number;
  user: typeof tenantUsers.$inferSelect;
  listingId: number;
  token: string;
  chatId: string;
}) {
  const { tenantId, user, listingId, token, chatId } = params;

  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM listings WHERE id = ${listingId} AND tenant_id = ${tenantId} AND user_id = ${user.id} FOR UPDATE`,
      );
      const [listing] = await tx
        .select()
        .from(listings)
        .where(
          and(
            eq(listings.id, listingId),
            eq(listings.tenantId, tenantId),
            eq(listings.userId, user.id),
          ),
        )
        .limit(1);
      if (!listing) throw new Error('LISTING_NOT_FOUND');
      if (listing.status === 'READY_TO_SUBMIT') {
        throw new Error('ALREADY_PAID_READY');
      }
      if (listing.status !== 'DRAFT' && listing.status !== 'PENDING_PAYMENT') {
        throw new Error('ALREADY_SUBMITTED');
      }

      const [existingPaidOrder] = await tx
        .select({ id: paymentOrders.id })
        .from(paymentOrders)
        .where(
          and(
            eq(paymentOrders.tenantId, tenantId),
            eq(paymentOrders.listingId, listing.id),
            eq(paymentOrders.paymentType, 'LISTING_PAYMENT'),
            eq(paymentOrders.status, 'PAID'),
          ),
        )
        .limit(1);
      if (existingPaidOrder) {
        await tx
          .update(listings)
          .set({ status: 'READY_TO_SUBMIT', updatedAt: new Date() })
          .where(eq(listings.id, listing.id));
        throw new Error('ALREADY_PAID_READY');
      }

      const feeUzs = await calcTenantFee(tenantId, listing.exchangeOnly ? 0 : listing.priceUzs);
      // FREE TIER (0 so‘m): never touch balance, ledger, or paymentOrders
      if (feeUzs <= 0) {
        const now = new Date();
        const [updatedFree] = await tx
          .update(listings)
          .set({ feeUzs: 0, status: 'READY_TO_SUBMIT', updatedAt: now })
          .where(eq(listings.id, listing.id))
          .returning();
        await tx.insert(listingStatusHistory).values({
          tenantId,
          listingId: listing.id,
          fromStatus: listing.status,
          toStatus: 'READY_TO_SUBMIT',
          note: 'Bepul tarif (0 so‘m) — to‘lov talab qilinmadi.',
        });
        return { listing: updatedFree!, order: null, feeUzs: 0, nextBal: null, isFree: true };
      }

      await tx
        .insert(balances)
        .values({ tenantId, userId: user.id, amountUzs: 0 })
        .onConflictDoNothing();
      await tx.execute(
        sql`SELECT id FROM balances WHERE tenant_id = ${tenantId} AND user_id = ${user.id} FOR UPDATE`,
      );
      const [bal] = await tx
        .select()
        .from(balances)
        .where(and(eq(balances.tenantId, tenantId), eq(balances.userId, user.id)))
        .limit(1);
      const currentBal = bal?.amountUzs ?? 0;
      if (currentBal < feeUzs) throw new Error(`INSUFFICIENT:${feeUzs}:${currentBal}`);

      const nextBal = currentBal - feeUzs;
      await tx
        .update(balances)
        .set({ amountUzs: nextBal, updatedAt: new Date() })
        .where(eq(balances.id, bal!.id));

      const orderCode = generateCode('BAL');
      const now = new Date();
      const [paidOrder] = await tx
        .insert(paymentOrders)
        .values({
          tenantId,
          userId: user.id,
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
        .set({
          feeUzs,
          status: 'READY_TO_SUBMIT',
          updatedAt: now,
        })
        .where(eq(listings.id, listing.id))
        .returning();

      await tx.insert(balanceLedger).values({
        tenantId,
        userId: user.id,
        entryType: 'LISTING_FEE',
        amountUzs: -feeUzs,
        balanceAfterUzs: nextBal,
        referenceId: listing.listingCode,
        reason: `Telegram balansidan e’lon to‘lovi (${listing.listingCode} · ${orderCode})`,
      });

      await tx.insert(listingStatusHistory).values({
        tenantId,
        listingId: listing.id,
        fromStatus: listing.status,
        toStatus: 'READY_TO_SUBMIT',
        note: `Balansdan to‘landi (${orderCode}). Foydalanuvchi tasdig‘i kutilmoqda.`,
      });

      return { listing: updated!, order: paidOrder!, feeUzs, nextBal };
    });

    await setUserFsm(tenantId, user.id, null, null);
    broadcastToTenant(tenantId, 'listing:updated', {
      listingId: result.listing.id,
      status: 'READY_TO_SUBMIT',
    });

    const previewSent = await sendPaidListingConfirmPreview({
      tenantId,
      userId: user.id,
      listingId: result.listing.id,
      orderCode: result.order?.orderCode ?? null,
      paidAmountUzs: result.feeUzs,
      remainingBalanceUzs: result.nextBal,
      fromBalance: !('isFree' in result && result.isFree),
      isFree: 'isFree' in result && Boolean(result.isFree),
    });
    if (!previewSent) {
      const freeFlow = 'isFree' in result && Boolean(result.isFree);
      await telegramSendMessage(
        token,
        chatId,
        freeFlow
          ? `${FREE_LISTING_CONFIRM_PROMPT}\n\n` +
              `🆔 <b>E’lon:</b> <code>#${escapeHtml(result.listing.listingCode)}</code>\n` +
              `✨ <b>Xizmat haqi:</b> <b>🎁 BEPUL</b>`
          : `${PAID_LISTING_CONFIRM_PROMPT}\n\n` +
              `🆔 <b>E’lon:</b> <code>#${escapeHtml(result.listing.listingCode)}</code>\n` +
              `🧾 <b>Buyurtma:</b> <code>${escapeHtml(result.order?.orderCode || '')}</code>\n` +
              `💰 <b>Qolgan balans:</b> <b>${escapeHtml(formatUzs(result.nextBal ?? 0))}</b>`,
        buildReadyToSubmitReplyMarkup(result.listing.listingCode, { isFree: freeFlow }),
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'ALREADY_PAID_READY') {
      await sendPaidListingConfirmPreview({ tenantId, userId: user.id, listingId });
      return;
    }
    if (msg.startsWith('INSUFFICIENT:')) {
      const [, fee, bal] = msg.split(':');
      const missing = Math.max(0, Number(fee) - Number(bal));
      await telegramSendMessage(
        token,
        chatId,
        `⚠️ Balansingizda mablag‘ yetarli emas.\n` +
          `Kerak: <b>${Number(fee).toLocaleString('uz-UZ')} so‘m</b>\n` +
          `Mavjud: <b>${Number(bal).toLocaleString('uz-UZ')} so‘m</b>\n` +
          `Yetishmayotgan summa: <b>${missing.toLocaleString('uz-UZ')} so‘m</b>\n\n` +
          `Karta orqali to‘lashingiz yoki balansni to‘ldirishingiz mumkin.`,
        {
          inline_keyboard: [
            [{ text: '💳 To‘lov qilish', callback_data: `fsm:pay_hamyon:${listingId}` }],
            [{ text: '➕ Balansni to‘ldirish', callback_data: 'bal:topup' }],
          ],
        },
      );
      return;
    }
    if (msg === 'ALREADY_SUBMITTED') {
      await setUserFsm(tenantId, user.id, null, null);
      await telegramSendMessage(
        token,
        chatId,
        'Bu e’lon allaqachon yuborilgan.',
        await getMainReplyKeyboardForTenant(tenantId),
      );
      return;
    }
    await telegramSendMessage(
      token,
      chatId,
      'To‘lovni bajarishda xatolik yuz berdi.',
      await getMainReplyKeyboardForTenant(tenantId),
    );
  }
}

async function payListingWithHamyon(params: {
  tenantId: number;
  botId: number;
  user: typeof tenantUsers.$inferSelect;
  listingId: number;
  token: string;
  chatId: string;
}) {
  const { tenantId, botId, user, listingId, token, chatId } = params;
  const [listing] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.id, listingId), eq(listings.tenantId, tenantId), eq(listings.userId, user.id)))
    .limit(1);
  if (!listing) {
    await telegramSendMessage(
      token,
      chatId,
      'E’lon topilmadi.',
      await getMainReplyKeyboardForTenant(tenantId),
    );
    return;
  }
  if (listing.status !== 'DRAFT' && listing.status !== 'PENDING_PAYMENT') {
    await setUserFsm(tenantId, user.id, null, null);
    await telegramSendMessage(
      token,
      chatId,
      'Bu e’lon allaqachon yuborilgan.',
      await getMainReplyKeyboardForTenant(tenantId),
    );
    return;
  }

  const feeUzs = await calcTenantFee(tenantId, listing.exchangeOnly ? 0 : listing.priceUzs);
  // FREE TIER (0 so‘m): NEVER create a Hamyon/payment order
  if (feeUzs <= 0) {
    await db
      .update(listings)
      .set({ status: 'READY_TO_SUBMIT', feeUzs: 0, updatedAt: new Date() })
      .where(eq(listings.id, listing.id));
    await db.insert(listingStatusHistory).values({
      tenantId,
      listingId: listing.id,
      fromStatus: listing.status,
      toStatus: 'READY_TO_SUBMIT',
      note: 'Bepul tarif (0 so‘m) — to‘lov oynasi ochilmadi.',
    });
    await setUserFsm(tenantId, user.id, null, null);
    broadcastToTenant(tenantId, 'listing:updated', {
      listingId: listing.id,
      status: 'READY_TO_SUBMIT',
    });
    const previewSent = await sendPaidListingConfirmPreview({
      tenantId,
      userId: user.id,
      listingId: listing.id,
      isFree: true,
    });
    if (!previewSent) {
      await telegramSendMessage(
        token,
        chatId,
        `${FREE_LISTING_CONFIRM_PROMPT}\n\n` +
          `🆔 <b>E’lon:</b> <code>#${escapeHtml(listing.listingCode)}</code>\n` +
          `✨ <b>Xizmat haqi:</b> <b>🎁 BEPUL</b>`,
        buildReadyToSubmitReplyMarkup(listing.listingCode, { isFree: true }),
      );
    }
    return;
  }

  await db
    .update(listings)
    .set({ status: 'PENDING_PAYMENT', feeUzs, updatedAt: new Date() })
    .where(eq(listings.id, listing.id));

  try {
    const out = await PaymentOrchestrator.createOrder({
      tenantId,
      userId: user.id,
      paymentType: 'LISTING_PAYMENT',
      baseAmountUzs: feeUzs,
      listingId: listing.id,
      orderPrefix: 'ORD',
    });
    await setUserFsm(tenantId, user.id, null, null);
    await sendWhiteLabelPaymentOrder({
      token,
      chatId,
      tenantId,
      botId,
      order: out.order,
    });
  } catch {
    await telegramSendMessage(
      token,
      chatId,
      '⚠️ To‘lov buyurtmasini yaratib bo‘lmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
      await getMainReplyKeyboardForTenant(tenantId),
    );
  }
}

async function handleStepBack(params: {
  token: string;
  chatId: string;
  tenantId: number;
  user: typeof tenantUsers.$inferSelect;
  bot: typeof telegramBots.$inferSelect;
  settings: typeof tenantSettings.$inferSelect | null;
}) {
  const { token, chatId, tenantId, user, bot, settings } = params;
  const current = user.fsmState as BotFsmState | null;
  const data = readFsmData(user);

  const isBuy = data.type === 'BUY';
  const prevMap: Partial<Record<BotFsmState, BotFsmState | null>> = {
    LISTING_TYPE: null,
    // SELL flow
    LISTING_PHOTOS: 'LISTING_TYPE',
    LISTING_GOOGLE: 'LISTING_PHOTOS',
    LISTING_GAME_CENTER: 'LISTING_GOOGLE',
    LISTING_EXCHANGE: 'LISTING_GAME_CENTER',
    LISTING_PRICE_CHOICE: 'LISTING_EXCHANGE',
    LISTING_PRICE_INPUT: 'LISTING_PRICE_CHOICE',
    LISTING_DESCRIPTION: data.exchangeOnly ? 'LISTING_PRICE_CHOICE' : 'LISTING_PRICE_INPUT',
    // BUY flow
    BUY_BUDGET: 'LISTING_TYPE',
    BUY_REQUIREMENTS: 'BUY_BUDGET',
    BUY_EXTRAS: 'BUY_REQUIREMENTS',
    // Shared terminal steps
    LISTING_PREVIEW: isBuy ? 'BUY_EXTRAS' : 'LISTING_DESCRIPTION',
    LISTING_PAYMENT: 'LISTING_PREVIEW',
    TOPUP_AMOUNT: null,
  };

  const prev = current ? (prevMap[current] ?? null) : null;
  if (!prev) {
    await deleteDraftIfExists(tenantId, user.id, data);
    await setUserFsm(tenantId, user.id, null, null);
    await telegramSendMessage(
      token,
      chatId,
      'Asosiy menyu.',
      await getMainReplyKeyboardForTenant(tenantId),
    );
    return;
  }

  await setUserFsm(tenantId, user.id, prev, data);
  await promptForStep(token, chatId, tenantId, user, prev, data, bot, settings);
}

async function handleCancelFsm(
  token: string,
  chatId: string,
  tenantId: number,
  user: typeof tenantUsers.$inferSelect,
) {
  const data = readFsmData(user);
  await deleteDraftIfExists(tenantId, user.id, data);
  await setUserFsm(tenantId, user.id, null, null);
  await telegramSendMessage(
    token,
    chatId,
    '❌ Jarayon bekor qilindi.',
    await getMainReplyKeyboardForTenant(tenantId),
  );
}

async function handleCallbackQuery(params: {
  tenantId: number;
  bot: typeof telegramBots.$inferSelect;
  token: string;
  settings: typeof tenantSettings.$inferSelect | null;
  callback: NonNullable<TelegramUpdatePayload['callback_query']>;
}) {
  const { tenantId, bot, token, settings, callback } = params;
  const cbId = callback.id;
  const cbData = (callback.data || '').trim();
  const chatId = callback.message?.chat?.id ? String(callback.message.chat.id) : '';
  const messageId = callback.message?.message_id;
  if (!callback.from || !chatId) {
    await telegramAnswerCallbackQuery(token, cbId);
    return;
  }

  const user = await upsertUser(tenantId, callback.from);
  if (!user || user.status === 'BLOCKED') {
    await telegramAnswerCallbackQuery(token, cbId, 'Akkauntingiz bloklangan.', true);
    return;
  }

  // Answer non-payment callbacks immediately; payment/confirm callbacks answer with status toast below
  const isDeferredCallback =
    cbData.startsWith('pay:cancel:') ||
    cbData.startsWith('pay:check:') ||
    cbData.startsWith('confirm_submit_listing:') ||
    cbData.startsWith('pay_listing_balance:') ||
    cbData.startsWith('cancel_ready_listing:');
  if (!isDeferredCallback) {
    await telegramAnswerCallbackQuery(token, cbId);
  }

  if (cbData === 'fsm:photos_done') {
    const fsmData = readFsmData(user);
    if (fsmData.type === 'BUY') {
      await setUserFsm(tenantId, user.id, 'BUY_BUDGET', fsmData);
      await promptForStep(token, chatId, tenantId, user, 'BUY_BUDGET', fsmData, bot, settings);
      return;
    }
    const count = fsmData.draftListingId ? await countListingImages(tenantId, fsmData.draftListingId) : 0;
    if (count < 1) {
      await telegramSendMessage(token, chatId, '⚠️ Davom etish uchun kamida 1 ta rasm yuboring.');
      return;
    }
    await setUserFsm(tenantId, user.id, 'LISTING_GOOGLE', fsmData);
    await promptForStep(token, chatId, tenantId, user, 'LISTING_GOOGLE', fsmData, bot, settings);
    return;
  }

  if (cbData.startsWith('buy:toggle:')) {
    const fsmData = readFsmData(user);
    if (user.fsmState !== 'BUY_EXTRAS' || fsmData.type !== 'BUY') return;
    const field = cbData.split(':')[2];
    const nextData: BotFsmData = { ...fsmData };
    if (field === 'google') nextData.googleLinked = !fsmData.googleLinked;
    if (field === 'gc') nextData.gameCenterLinked = !fsmData.gameCenterLinked;
    if (field === 'exchange') nextData.exchangeAllowed = !fsmData.exchangeAllowed;
    await setUserFsm(tenantId, user.id, 'BUY_EXTRAS', nextData);
    const nextText = buildBuyExtrasPromptText(nextData);
    const nextMarkup = buildBuyExtrasMarkup(nextData);
    if (messageId) {
      const edited = await telegramEditMessageText(token, chatId, messageId, nextText, nextMarkup);
      if (edited.ok) return;
    }
    await telegramSendMessage(token, chatId, nextText, nextMarkup);
    return;
  }

  if (cbData === 'buy:extras_done') {
    const fsmData = readFsmData(user);
    if (fsmData.type !== 'BUY') return;
    await setUserFsm(tenantId, user.id, 'LISTING_PREVIEW', fsmData);
    await promptForStep(token, chatId, tenantId, user, 'LISTING_PREVIEW', fsmData, bot, settings);
    return;
  }

  if (cbData === 'buy:edit') {
    const fsmData = readFsmData(user);
    if (fsmData.type !== 'BUY') return;
    await setUserFsm(tenantId, user.id, 'BUY_BUDGET', fsmData);
    await promptForStep(token, chatId, tenantId, user, 'BUY_BUDGET', fsmData, bot, settings);
    return;
  }

  if (cbData === 'fsm:back') {
    await handleStepBack({ token, chatId, tenantId, user, bot, settings });
    return;
  }

  if (cbData === 'fsm:cancel') {
    await handleCancelFsm(token, chatId, tenantId, user);
    return;
  }

  if (cbData.startsWith('fsm:pay_bal:')) {
    const listingId = Number(cbData.split(':')[2]);
    if (Number.isInteger(listingId) && listingId > 0) {
      await payListingWithBalance({ tenantId, user, listingId, token, chatId });
    }
    return;
  }

  if (cbData.startsWith('fsm:pay_hamyon:')) {
    const listingId = Number(cbData.split(':')[2]);
    if (Number.isInteger(listingId) && listingId > 0) {
      await payListingWithHamyon({ tenantId, botId: bot.id, user, listingId, token, chatId });
    }
    return;
  }

  if (cbData.startsWith('pay_listing_balance:')) {
    const listingCode = cbData.slice('pay_listing_balance:'.length).trim();
    if (!listingCode) {
      await telegramAnswerCallbackQuery(token, cbId, 'E’lon kodi noto‘g‘ri.', true);
      return;
    }
    const [listing] = await db
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.tenantId, tenantId),
          eq(listings.userId, user.id),
          eq(listings.listingCode, listingCode),
        ),
      )
      .limit(1);
    if (!listing) {
      await telegramAnswerCallbackQuery(token, cbId, 'E’lon topilmadi.', true);
      return;
    }
    await telegramAnswerCallbackQuery(token, cbId, 'Balansdan to‘lov amalga oshirilmoqda...');
    await payListingWithBalance({ tenantId, user, listingId: listing.id, token, chatId });
    return;
  }

  if (cbData.startsWith('confirm_submit_listing:')) {
    const listingCode = cbData.slice('confirm_submit_listing:'.length).trim();
    if (!listingCode) {
      await telegramAnswerCallbackQuery(token, cbId, 'E’lon kodi noto‘g‘ri.', true);
      return;
    }
    try {
      const submitted = await db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT id FROM listings WHERE tenant_id = ${tenantId} AND user_id = ${user.id} AND listing_code = ${listingCode} FOR UPDATE`,
        );
        const [listing] = await tx
          .select()
          .from(listings)
          .where(
            and(
              eq(listings.tenantId, tenantId),
              eq(listings.userId, user.id),
              eq(listings.listingCode, listingCode),
            ),
          )
          .limit(1);
        if (!listing) return { ok: false as const, code: 'NOT_FOUND' as const };
        if (listing.status === 'PENDING_MODERATION' || listing.status === 'ACTIVE') {
          return { ok: false as const, code: 'ALREADY_MODERATION' as const, listing };
        }
        if (listing.status !== 'READY_TO_SUBMIT') {
          return { ok: false as const, code: 'INVALID_STATUS' as const, listing };
        }

        // Verify payment exists (PAID order or LISTING_FEE ledger entry or zero fee)
        let isPaid = listing.feeUzs <= 0;
        if (!isPaid) {
          const [paidOrder] = await tx
            .select({ id: paymentOrders.id })
            .from(paymentOrders)
            .where(
              and(
                eq(paymentOrders.tenantId, tenantId),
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
                eq(balanceLedger.tenantId, tenantId),
                eq(balanceLedger.userId, user.id),
                eq(balanceLedger.entryType, 'LISTING_FEE'),
                eq(balanceLedger.referenceId, listing.listingCode),
              ),
            )
            .limit(1);
          if (feeLedger) isPaid = true;
        }
        if (!isPaid) {
          return { ok: false as const, code: 'UNPAID' as const, listing };
        }

        const [updated] = await tx
          .update(listings)
          .set({ status: 'PENDING_MODERATION', updatedAt: new Date() })
          .where(eq(listings.id, listing.id))
          .returning();

        await tx.insert(listingStatusHistory).values({
          tenantId,
          listingId: listing.id,
          fromStatus: 'READY_TO_SUBMIT',
          toStatus: 'PENDING_MODERATION',
          note: 'Foydalanuvchi Telegram bot orqali tasdiqlab moderatsiyaga yubordi.',
        });

        return { ok: true as const, listing: updated! };
      });

      if (!submitted.ok) {
        if (submitted.code === 'NOT_FOUND') {
          await telegramAnswerCallbackQuery(token, cbId, 'E’lon topilmadi.', true);
        } else if (submitted.code === 'ALREADY_MODERATION') {
          const isActive = submitted.listing.status === 'ACTIVE';
          await telegramAnswerCallbackQuery(
            token,
            cbId,
            isActive ? 'E’lon allaqachon kanalda faol.' : 'E’lon allaqachon moderatsiyaga yuborilgan.',
          );
          await editPaymentMessageSafe(
            token,
            chatId,
            messageId,
            isActive
              ? `✅ <b>E’lon allaqachon faol</b>\n\n🆔 <b>E’lon:</b> <code>#${escapeHtml(submitted.listing.listingCode)}</code>`
              : `✅ <b>E’lon moderatsiyaga yuborilgan</b>\n\n🆔 <b>E’lon:</b> <code>#${escapeHtml(submitted.listing.listingCode)}</code>`,
            { inline_keyboard: [] },
          );
        } else if (submitted.code === 'UNPAID') {
          await telegramAnswerCallbackQuery(token, cbId, 'Ushbu e’lon uchun to‘lov tasdiqlanmagan.', true);
        } else {
          await telegramAnswerCallbackQuery(token, cbId, 'Bu holatdagi e’lonni yuborib bo‘lmaydi.', true);
        }
        return;
      }

      await setUserFsm(tenantId, user.id, null, null);
      broadcastToTenant(tenantId, 'listing:created', {
        listingId: submitted.listing.id,
        status: 'PENDING_MODERATION',
      });
      broadcastToTenant(tenantId, 'listing:updated', {
        listingId: submitted.listing.id,
        status: 'PENDING_MODERATION',
      });
      void notifyTenantAdminPendingModeration({
        tenantId,
        listing: submitted.listing,
        user,
      });

      await telegramAnswerCallbackQuery(token, cbId, 'E’lon moderatsiyaga yuborildi!');
      await editPaymentMessageSafe(
        token,
        chatId,
        messageId,
        `✅ <b>E’loningiz moderatsiyaga yuborildi!</b>\n\n` +
          `🆔 <b>E’lon:</b> <code>#${escapeHtml(submitted.listing.listingCode)}</code>\n\n` +
          `Administrator tekshirib tasdiqlagach kanalga joylashtiriladi.`,
        { inline_keyboard: [] },
      );
      await telegramSendMessage(
        token,
        chatId,
        'Asosiy menyu:',
        await getMainReplyKeyboardForTenant(tenantId),
      );
    } catch (err) {
      console.error('[telegram-bot] confirm_submit_listing error:', err instanceof Error ? err.message : err);
      await telegramAnswerCallbackQuery(token, cbId, 'Tasdiqlashda xatolik yuz berdi.', true);
    }
    return;
  }

  if (cbData.startsWith('edit_ready_listing:')) {
    const listingCode = cbData.slice('edit_ready_listing:'.length).trim();
    const [listing] = await db
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.tenantId, tenantId),
          eq(listings.userId, user.id),
          eq(listings.listingCode, listingCode),
          eq(listings.status, 'READY_TO_SUBMIT'),
        ),
      )
      .limit(1);
    if (!listing) {
      await telegramAnswerCallbackQuery(token, cbId, 'Tahrirlash uchun e’lon topilmadi.', true);
      await telegramSendMessage(token, chatId, 'Tahrirlash uchun e’lon topilmadi.');
      return;
    }
    await telegramAnswerCallbackQuery(token, cbId, 'Tahrirlash boshlandi...');
    const isBuy = listing.type === 'BUY';
    const nextData: BotFsmData = {
      draftListingId: listing.id,
      type: isBuy ? 'BUY' : 'SELL',
      googleLinked: listing.googleLinked,
      gameCenterLinked: listing.gameCenterLinked,
      exchangeAllowed: listing.exchangeAllowed,
      exchangeOnly: listing.exchangeOnly,
      teamStrength: listing.teamStrength ?? null,
      priceUzs: listing.priceUzs,
      feeUzs: listing.feeUzs,
      description: listing.description || '',
    };
    const startStep: BotFsmState = isBuy ? 'BUY_BUDGET' : 'LISTING_DESCRIPTION';
    await setUserFsm(tenantId, user.id, startStep, nextData);
    await promptForStep(token, chatId, tenantId, user, startStep, nextData, bot, settings);
    return;
  }

  if (cbData.startsWith('cancel_ready_listing:')) {
    const listingCode = cbData.slice('cancel_ready_listing:'.length).trim();
    const [listing] = await db
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.tenantId, tenantId),
          eq(listings.userId, user.id),
          eq(listings.listingCode, listingCode),
        ),
      )
      .limit(1);
    if (!listing || listing.status !== 'READY_TO_SUBMIT') {
      await telegramAnswerCallbackQuery(token, cbId, 'Bu e’lonni bekor qilib bo‘lmaydi.', true);
      return;
    }
    await db
      .update(listings)
      .set({ status: 'DELETED', updatedAt: new Date() })
      .where(and(eq(listings.id, listing.id), eq(listings.tenantId, tenantId)));
    await db.insert(listingStatusHistory).values({
      tenantId,
      listingId: listing.id,
      fromStatus: 'READY_TO_SUBMIT',
      toStatus: 'DELETED',
      note: 'Foydalanuvchi tasdiqlash bosqichida e’lonni bekor qildi.',
    });
    await setUserFsm(tenantId, user.id, null, null);
    broadcastToTenant(tenantId, 'listing:updated', { listingId: listing.id, status: 'DELETED' });
    await telegramAnswerCallbackQuery(token, cbId, 'E’lon bekor qilindi.');
    await editPaymentMessageSafe(
      token,
      chatId,
      messageId,
      `❌ <b>E’lon bekor qilindi</b>\n\n🆔 <b>E’lon:</b> <code>#${escapeHtml(listing.listingCode)}</code>`,
      { inline_keyboard: [] },
    );
    return;
  }

  if (cbData === 'bal:topup') {
    await setUserFsm(tenantId, user.id, 'TOPUP_AMOUNT', {});
    await promptForStep(token, chatId, tenantId, user, 'TOPUP_AMOUNT', {}, bot, settings);
    return;
  }

  if (cbData.startsWith('my:')) {
    const [, rawFilter, rawPage] = cbData.split(':');
    const filter = (['ACTIVE', 'PENDING', 'DONE', 'REJECTED'].includes(rawFilter || '')
      ? rawFilter
      : 'ACTIVE') as 'ACTIVE' | 'PENDING' | 'DONE' | 'REJECTED';
    const page = Number(rawPage || '0') || 0;
    await sendMyListingsMessage({
      token,
      chatId,
      tenantId,
      userId: user.id,
      filter,
      page,
      editMessageId: messageId,
    });
    return;
  }

  if (cbData.startsWith('pay:check:')) {
    const orderId = (cbData.split(':')[2] || '').trim();
    const order = await PaymentOrchestrator.findOrderByIdentifier(orderId, tenantId);
    if (!order || order.tenantId !== tenantId || order.userId !== user.id) {
      await telegramAnswerCallbackQuery(token, cbId, 'To‘lov buyurtmasi topilmadi.', true);
      return;
    }
    const out = await PaymentOrchestrator.checkOrderStatus(order);
    const safeMsg = sanitizeTelegramPaymentMessage(
      out.message,
      out.verified ? 'To‘lov muvaffaqiyatli qabul qilindi.' : 'To‘lov hali tasdiqlanmagan.',
    );
    if (out.verified || out.order.status === 'PAID') {
      await telegramAnswerCallbackQuery(token, cbId, 'To‘lov tasdiqlandi!');
      const isListingPay = out.order.paymentType === 'LISTING_PAYMENT' && out.order.listingId;
      await editPaymentMessageSafe(
        token,
        chatId,
        messageId,
        isListingPay
          ? `✅ <b>To‘lov tasdiqlandi!</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(out.order.orderCode)}</code>\n💵 <b>Summa:</b> ${escapeHtml(formatUzs(out.order.uniqueAmountUzs))}\n\n<i>E’loningizni moderatsiyaga yuborish uchun pastdagi ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.</i>`
          : `✅ <b>To‘lov tasdiqlandi!</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(out.order.orderCode)}</code>\n💵 <b>Summa:</b> ${escapeHtml(formatUzs(out.order.uniqueAmountUzs))}`,
        { inline_keyboard: [] },
      );
      return;
    }
    if (out.order.status === 'CANCELLED') {
      await telegramAnswerCallbackQuery(token, cbId, 'To‘lov bekor qilingan.');
      await editPaymentMessageSafe(
        token,
        chatId,
        messageId,
        `❌ <b>To‘lov bekor qilindi</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(out.order.orderCode)}</code>`,
        { inline_keyboard: [] },
      );
      return;
    }
    if (out.order.status === 'EXPIRED') {
      await telegramAnswerCallbackQuery(token, cbId, 'Buyurtma muddati tugagan.', true);
      await editPaymentMessageSafe(
        token,
        chatId,
        messageId,
        `⏳ <b>To‘lov muddati tugagan</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(out.order.orderCode)}</code>`,
        { inline_keyboard: [] },
      );
      return;
    }
    await telegramAnswerCallbackQuery(token, cbId, safeMsg);
    return;
  }

  if (cbData.startsWith('pay:cancel:')) {
    const orderId = (cbData.split(':')[2] || '').trim();
    const order = await PaymentOrchestrator.findOrderByIdentifier(orderId, tenantId);
    if (!order || order.tenantId !== tenantId || order.userId !== user.id) {
      await telegramAnswerCallbackQuery(token, cbId, 'To‘lov buyurtmasi topilmadi.', true);
      return;
    }

    // 1. Terminal states — never mutate or re-cancel
    if (order.status === 'PAID') {
      await telegramAnswerCallbackQuery(token, cbId, 'Tasdiqlangan to‘lovni bekor qilib bo‘lmaydi.', true);
      await editPaymentMessageSafe(
        token,
        chatId,
        messageId,
        `✅ <b>To‘lov tasdiqlangan</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(order.orderCode)}</code>\n💵 <b>Summa:</b> ${escapeHtml(formatUzs(order.uniqueAmountUzs))}`,
        { inline_keyboard: [] },
      );
      return;
    }

    if (order.status === 'CANCELLED') {
      await telegramAnswerCallbackQuery(token, cbId, 'Buyurtma allaqachon bekor qilingan.');
      await editPaymentMessageSafe(
        token,
        chatId,
        messageId,
        `❌ <b>To‘lov bekor qilindi</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(order.orderCode)}</code>`,
        { inline_keyboard: [] },
      );
      return;
    }

    if (order.status === 'EXPIRED') {
      await telegramAnswerCallbackQuery(token, cbId, 'Buyurtma muddati tugagan.', true);
      await editPaymentMessageSafe(
        token,
        chatId,
        messageId,
        `⏳ <b>To‘lov muddati tugagan</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(order.orderCode)}</code>`,
        { inline_keyboard: [] },
      );
      return;
    }

    // 2. Processing / uncertain / expired-by-clock states — verify status before allowing cancellation
    const isExpiredByClock =
      order.expiresAt instanceof Date &&
      !Number.isNaN(order.expiresAt.getTime()) &&
      order.expiresAt.getTime() < Date.now();
    if (PROCESSING_PAYMENT_STATUSES.has(order.status) || isExpiredByClock) {
      const checked = await PaymentOrchestrator.checkOrderStatus(order);
      if (checked.verified || checked.order.status === 'PAID') {
        await telegramAnswerCallbackQuery(token, cbId, 'To‘lov tasdiqlangan — bekor qilib bo‘lmaydi.', true);
        await editPaymentMessageSafe(
          token,
          chatId,
          messageId,
          `✅ <b>To‘lov tasdiqlangan</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(checked.order.orderCode)}</code>\n💵 <b>Summa:</b> ${escapeHtml(formatUzs(checked.order.uniqueAmountUzs))}`,
          { inline_keyboard: [] },
        );
        return;
      }
      if (checked.order.status === 'CANCELLED') {
        await telegramAnswerCallbackQuery(token, cbId, 'To‘lov bekor qilingan.');
        await editPaymentMessageSafe(
          token,
          chatId,
          messageId,
          `❌ <b>To‘lov bekor qilindi</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(checked.order.orderCode)}</code>`,
          { inline_keyboard: [] },
        );
        return;
      }
      if (checked.order.status === 'EXPIRED') {
        await telegramAnswerCallbackQuery(token, cbId, 'Buyurtma muddati tugagan.', true);
        await editPaymentMessageSafe(
          token,
          chatId,
          messageId,
          `⏳ <b>To‘lov muddati tugagan</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(checked.order.orderCode)}</code>`,
          { inline_keyboard: [] },
        );
        return;
      }
      await telegramAnswerCallbackQuery(
        token,
        cbId,
        'To‘lov holati tekshirilmoqda. Hozircha bekor qilib bo‘lmaydi.',
        true,
      );
      return;
    }

    // 3. Open cancelable status (PENDING / CREATED / WAITING)
    if (!OPEN_CANCELABLE_STATUSES.has(order.status)) {
      await telegramAnswerCallbackQuery(
        token,
        cbId,
        'To‘lov holati tekshirilmoqda. Birozdan so‘ng qayta urinib ko‘ring.',
        true,
      );
      return;
    }

    const out = await PaymentOrchestrator.cancelOrder(order, 'merchant');
    if (out.status === 'PAID' || out.order.status === 'PAID') {
      await telegramAnswerCallbackQuery(token, cbId, 'To‘lov shu orada tasdiqlandi!', true);
      await editPaymentMessageSafe(
        token,
        chatId,
        messageId,
        `✅ <b>To‘lov tasdiqlangan</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(out.order.orderCode)}</code>\n💵 <b>Summa:</b> ${escapeHtml(formatUzs(out.order.uniqueAmountUzs))}`,
        { inline_keyboard: [] },
      );
      return;
    }
    if (out.order.status === 'CANCELLED') {
      await telegramAnswerCallbackQuery(token, cbId, 'To‘lov bekor qilindi.');
      await editPaymentMessageSafe(
        token,
        chatId,
        messageId,
        `❌ <b>To‘lov bekor qilindi</b>\n\n🆔 <b>Buyurtma:</b> <code>${escapeHtml(out.order.orderCode)}</code>`,
        { inline_keyboard: [] },
      );
      return;
    }
    await telegramAnswerCallbackQuery(
      token,
      cbId,
      'Bekor qilish tasdiqlanmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
      true,
    );
  }
}

export async function processTelegramWebhookUpdate(params: {
  tenantId: number;
  bot: typeof telegramBots.$inferSelect;
  update: TelegramUpdatePayload;
  reqBase?: string;
}): Promise<void> {
  const { tenantId, bot, update, reqBase } = params;

  const isCallback = Boolean(update.callback_query);
  const msg = update.message;
  const eventType = isCallback
    ? 'callback_query'
    : msg?.media_group_id
      ? 'media_group_photo'
      : msg?.photo
        ? 'photo'
        : msg?.animation
          ? 'animation'
          : msg?.text
            ? 'message'
            : 'update';

  const accepted = await registerProcessedUpdate(tenantId, bot.id, update.update_id, eventType);
  if (!accepted) {
    // Duplicate Telegram update_id — safely ignore
    return;
  }

  if (bot.status !== 'ACTIVE') {
    await db.insert(webhookLogs).values({
      tenantId,
      botId: bot.id,
      eventType: 'bot_inactive',
      statusCode: 200,
      payloadSummary: `Bot holati ${bot.status} — javob yuborilmadi.`,
    });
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
    return;
  }

  if (!bot.isVerifiedLive) {
    await db
      .update(telegramBots)
      .set({ isVerifiedLive: true, lastVerifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(telegramBots.id, bot.id));
  }

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!tenant || tenant.status === 'BLOCKED' || tenant.status === 'SUSPENDED' || tenant.status === 'EXPIRED') {
    return;
  }

  const [settings] = await db
    .select()
    .from(tenantSettings)
    .where(eq(tenantSettings.tenantId, tenantId))
    .limit(1);

  if (update.callback_query) {
    await handleCallbackQuery({
      tenantId,
      bot,
      token,
      settings: settings || null,
      callback: update.callback_query,
    });
    return;
  }

  if (!msg?.from || !msg.chat) return;
  const chatId = String(msg.chat.id);
  const user = await upsertUser(tenantId, msg.from);
  if (!user || user.status === 'BLOCKED') return;

  // Handle incoming photo (single or album media_group_id)
  if (msg.photo && msg.photo.length > 0) {
    await handleIncomingPhoto({
      tenantId,
      bot,
      token,
      chatId,
      user,
      messageId: msg.message_id || Date.now(),
      mediaGroupId: msg.media_group_id,
      photos: msg.photo,
    });
    return;
  }

  // Handle incoming GIF / animation via unified MediaService
  if (msg.animation?.file_id) {
    await handleIncomingMedia({
      tenantId,
      bot,
      token,
      chatId,
      user,
      messageId: msg.message_id || Date.now(),
      mediaGroupId: msg.media_group_id,
      fileId: msg.animation.file_id,
      fileUniqueId: msg.animation.file_unique_id,
      width: msg.animation.width,
      height: msg.animation.height,
      fileSize: msg.animation.file_size,
      fileName: msg.animation.file_name || 'tg_animation.gif',
      mediaType: 'animation',
    });
    return;
  }

  const text = (msg.text || '').trim();
  const firstToken = text.split(/\s+/)[0] || '';
  const cmd = firstToken.toLowerCase().replace(/@[a-z0-9_]+$/i, '');

  // Global commands always work and reset FSM cleanly
  if (cmd === '/start' || cmd === '/help') {
    const data = readFsmData(user);
    await deleteDraftIfExists(tenantId, user.id, data);
    await setUserFsm(tenantId, user.id, null, null);
    await TelegramMenuButtonService.ensureMenuButtonOnStart(bot.id, chatId, { reqBase }).catch(() => {});

    if (cmd === '/start') {
      const deepLink = parseStartDeepLink(text);
      if (deepLink.kind === 'new_listing') {
        const nextData: BotFsmData = {};
        await setUserFsm(tenantId, user.id, 'LISTING_TYPE', nextData);
        await promptForStep(
          token,
          chatId,
          tenantId,
          user,
          'LISTING_TYPE',
          nextData,
          bot,
          settings || null,
        );
        return;
      }
      if (deepLink.kind === 'listing') {
        await sendDeepLinkListingInfo({
          token,
          chatId,
          tenantId,
          tenantSlug: tenant.slug,
          listingCode: deepLink.code,
        });
        return;
      }
      if (deepLink.kind === 'garant') {
        await sendDeepLinkGarantInfo({
          token,
          chatId,
          tenantId,
          tenantSlug: tenant.slug,
          listingCode: deepLink.code,
          settings: settings || null,
        });
        return;
      }
    }

    const welcomeRaw =
      settings?.welcomeMessage ||
      'Assalomu alaykum! eFootball Market botiga xush kelibsiz.';
    await telegramSendMessage(
      token,
      chatId,
      `${escapeHtml(welcomeRaw)}\n\nQuyidagi tugmalar orqali barcha xizmatlardan to‘g‘ridan-to‘g‘ri chat ichida foydalaning:`,
      buildMainReplyKeyboard({ tenantSlug: tenant.slug }),
    );
    return;
  }

  if (cmd === '/cancel' || text === NAV_CANCEL_TEXT) {
    await handleCancelFsm(token, chatId, tenantId, user);
    return;
  }

  if (text === NAV_BACK_TEXT && user.fsmState) {
    await handleStepBack({ token, chatId, tenantId, user, bot, settings: settings || null });
    return;
  }

  // Main Reply Keyboard actions (always reset any previous FSM cleanly)
  if (text === '➕ Elon berish') {
    const prev = readFsmData(user);
    await deleteDraftIfExists(tenantId, user.id, prev);
    const nextData: BotFsmData = {};
    await setUserFsm(tenantId, user.id, 'LISTING_TYPE', nextData);
    await promptForStep(token, chatId, tenantId, user, 'LISTING_TYPE', nextData, bot, settings || null);
    return;
  }

  if (text === '📁 Elonlarim') {
    await setUserFsm(tenantId, user.id, null, null);
    await sendMyListingsMessage({
      token,
      chatId,
      tenantId,
      userId: user.id,
      filter: 'ACTIVE',
      page: 0,
    });
    return;
  }

  if (text === '👮 Adminlar') {
    await sendAdminsMessage(token, chatId, tenantId, settings || null);
    return;
  }

  if (text === '💰 Elon narxlari') {
    await sendPricingMessage(token, chatId, tenantId);
    return;
  }

  if (text === '💰 Balans') {
    await setUserFsm(tenantId, user.id, null, null);
    await sendBalanceMessage(token, chatId, tenantId, user.id);
    return;
  }

  // Active FSM state machine transitions
  const state = user.fsmState as BotFsmState | null;
  const data = readFsmData(user);

  if (state === 'LISTING_TYPE') {
    const isSell = text === BTN_SELL || text === BTN_SELL_LEGACY;
    const isBuy = text === BTN_BUY || text === BTN_BUY_LEGACY;
    if (isSell) {
      if (data.type && data.type !== 'SELL') {
        await deleteDraftIfExists(tenantId, user.id, data);
      }
      const nextData: BotFsmData = {
        draftListingId: data.type === 'SELL' ? data.draftListingId : undefined,
        type: 'SELL',
        googleLinked: false,
        gameCenterLinked: false,
        exchangeAllowed: false,
        exchangeOnly: false,
        teamStrength: null,
        priceUzs: undefined,
        description: undefined,
      };
      await setUserFsm(tenantId, user.id, 'LISTING_PHOTOS', nextData);
      await promptForStep(token, chatId, tenantId, user, 'LISTING_PHOTOS', nextData, bot, settings || null);
      return;
    }
    if (isBuy) {
      if (data.type && data.type !== 'BUY') {
        await deleteDraftIfExists(tenantId, user.id, data);
      }
      const nextData: BotFsmData = {
        draftListingId: data.type === 'BUY' ? data.draftListingId : undefined,
        type: 'BUY',
        googleLinked: false,
        gameCenterLinked: false,
        exchangeAllowed: false,
        exchangeOnly: false,
        teamStrength: null,
        priceUzs: undefined,
        description: undefined,
      };
      await setUserFsm(tenantId, user.id, 'BUY_BUDGET', nextData);
      await promptForStep(token, chatId, tenantId, user, 'BUY_BUDGET', nextData, bot, settings || null);
      return;
    }
    await promptForStep(token, chatId, tenantId, user, 'LISTING_TYPE', data, bot, settings || null);
    return;
  }

  if (state === 'BUY_BUDGET') {
    const parsedBudget = parseTelegramNumericPrice(text);
    if (!parsedBudget) {
      await telegramSendMessage(
        token,
        chatId,
        '⚠️ Budjet formati noto‘g‘ri. Faqat musbat son kiriting.\n\nMasalan: <code>500.000</code> yoki <code>500 000</code>',
        fsmNavKeyboard([]),
      );
      return;
    }
    const feeUzs = await calcTenantFee(tenantId, parsedBudget);
    const nextData: BotFsmData = {
      ...data,
      type: 'BUY',
      exchangeOnly: false,
      priceUzs: parsedBudget,
      feeUzs,
    };
    await setUserFsm(tenantId, user.id, 'BUY_REQUIREMENTS', nextData);
    await promptForStep(token, chatId, tenantId, user, 'BUY_REQUIREMENTS', nextData, bot, settings || null);
    return;
  }

  if (state === 'BUY_REQUIREMENTS') {
    if (text.length < 3 || text.length > 1500) {
      await telegramSendMessage(
        token,
        chatId,
        '⚠️ Iltimos, qanday akkaunt kerakligini batafsil yozing (3–1500 belgi).',
        fsmNavKeyboard([]),
      );
      return;
    }
    const nextData: BotFsmData = { ...data, type: 'BUY', description: text };
    await setUserFsm(tenantId, user.id, 'BUY_EXTRAS', nextData);
    await promptForStep(token, chatId, tenantId, user, 'BUY_EXTRAS', nextData, bot, settings || null);
    return;
  }

  if (state === 'BUY_EXTRAS') {
    const cleanDigits = text.replace(/\D/g, '');
    const parsedOvr = cleanDigits ? Number(cleanDigits) : 0;
    if (Number.isInteger(parsedOvr) && parsedOvr >= 1000 && parsedOvr <= 4000) {
      const nextData: BotFsmData = { ...data, type: 'BUY', teamStrength: parsedOvr };
      await setUserFsm(tenantId, user.id, 'BUY_EXTRAS', nextData);
      await promptForStep(token, chatId, tenantId, user, 'BUY_EXTRAS', nextData, bot, settings || null);
      return;
    }
    await telegramSendMessage(
      token,
      chatId,
      'Ixtiyoriy OVR/strength talabi uchun 1000–4000 oralig‘ida son kiriting yoki «➡️ Davom etish» tugmasini bosing.',
      buildBuyExtrasMarkup(data),
    );
    return;
  }

  if (state === 'LISTING_PHOTOS') {
    const count = data.draftListingId ? await countListingImages(tenantId, data.draftListingId) : 0;
    await telegramSendMessage(
      token,
      chatId,
      count > 0
        ? `📸 Hozircha ${count}/${MAX_LISTING_IMAGES} rasm qabul qilindi. Yana rasm yuboring yoki «➡️ Davom etish» tugmasini bosing.`
        : `⚠️ Iltimos, kamida 1 ta rasm yuboring (1–${MAX_LISTING_IMAGES} ta).`,
      photoCountReplyMarkup(count > 0),
    );
    return;
  }

  if (state === 'LISTING_GOOGLE') {
    if (text === BTN_YES || text === BTN_NO) {
      const nextData: BotFsmData = { ...data, googleLinked: text === BTN_YES };
      await setUserFsm(tenantId, user.id, 'LISTING_GAME_CENTER', nextData);
      await promptForStep(token, chatId, tenantId, user, 'LISTING_GAME_CENTER', nextData, bot, settings || null);
      return;
    }
    await promptForStep(token, chatId, tenantId, user, 'LISTING_GOOGLE', data, bot, settings || null);
    return;
  }

  if (state === 'LISTING_GAME_CENTER') {
    if (text === BTN_YES || text === BTN_NO) {
      const nextData: BotFsmData = { ...data, gameCenterLinked: text === BTN_YES };
      await setUserFsm(tenantId, user.id, 'LISTING_EXCHANGE', nextData);
      await promptForStep(token, chatId, tenantId, user, 'LISTING_EXCHANGE', nextData, bot, settings || null);
      return;
    }
    await promptForStep(token, chatId, tenantId, user, 'LISTING_GAME_CENTER', data, bot, settings || null);
    return;
  }

  if (state === 'LISTING_EXCHANGE') {
    if (text === BTN_YES || text === BTN_NO) {
      const nextData: BotFsmData = { ...data, exchangeAllowed: text === BTN_YES };
      await setUserFsm(tenantId, user.id, 'LISTING_PRICE_CHOICE', nextData);
      await promptForStep(token, chatId, tenantId, user, 'LISTING_PRICE_CHOICE', nextData, bot, settings || null);
      return;
    }
    await promptForStep(token, chatId, tenantId, user, 'LISTING_EXCHANGE', data, bot, settings || null);
    return;
  }

  if (state === 'LISTING_PRICE_CHOICE') {
    if (text === BTN_PRICE_INPUT) {
      const nextData: BotFsmData = { ...data, exchangeOnly: false };
      await setUserFsm(tenantId, user.id, 'LISTING_PRICE_INPUT', nextData);
      await promptForStep(token, chatId, tenantId, user, 'LISTING_PRICE_INPUT', nextData, bot, settings || null);
      return;
    }
    if (text === BTN_EXCHANGE_ONLY) {
      const nextData: BotFsmData = { ...data, exchangeOnly: true, exchangeAllowed: true, priceUzs: 0 };
      await setUserFsm(tenantId, user.id, 'LISTING_DESCRIPTION', nextData);
      await promptForStep(token, chatId, tenantId, user, 'LISTING_DESCRIPTION', nextData, bot, settings || null);
      return;
    }
    await promptForStep(token, chatId, tenantId, user, 'LISTING_PRICE_CHOICE', data, bot, settings || null);
    return;
  }

  if (state === 'LISTING_PRICE_INPUT') {
    const parsedPrice = parseTelegramNumericPrice(text);
    if (!parsedPrice) {
      await telegramSendMessage(
        token,
        chatId,
        '⚠️ Narx formati noto‘g‘ri. Faqat musbat raqam kiriting. Masalan: <code>299.000</code> yoki <code>299000</code>',
        fsmNavKeyboard([]),
      );
      return;
    }
    const feeUzs = await calcTenantFee(tenantId, parsedPrice);
    const nextData: BotFsmData = { ...data, exchangeOnly: false, priceUzs: parsedPrice, feeUzs };
    await setUserFsm(tenantId, user.id, 'LISTING_DESCRIPTION', nextData);
    await promptForStep(token, chatId, tenantId, user, 'LISTING_DESCRIPTION', nextData, bot, settings || null);
    return;
  }

  if (state === 'LISTING_DESCRIPTION') {
    if (text.length < 3 || text.length > 1500) {
      await telegramSendMessage(
        token,
        chatId,
        '⚠️ Iltimos, qo‘shimcha izohni kiriting (3–1500 belgi).',
        fsmNavKeyboard([]),
      );
      return;
    }
    const nextData: BotFsmData = { ...data, description: text };
    await setUserFsm(tenantId, user.id, 'LISTING_PREVIEW', nextData);
    await promptForStep(token, chatId, tenantId, user, 'LISTING_PREVIEW', nextData, bot, settings || null);
    return;
  }

  if (state === 'TOPUP_AMOUNT') {
    const parsedAmount = parseTelegramNumericPrice(text);
    if (!parsedAmount) {
      await telegramSendMessage(
        token,
        chatId,
        '⚠️ Summa formati noto‘g‘ri. Masalan: <code>25000</code> yoki <code>50 000</code>.',
        fsmNavKeyboard([
          [{ text: '10 000' }, { text: '25 000' }],
          [{ text: '50 000' }, { text: '100 000' }],
        ]),
      );
      return;
    }
    await createTopupOrderInChat({
      tenantId,
      botId: bot.id,
      userId: user.id,
      token,
      chatId,
      amount: parsedAmount,
    });
    return;
  }

  // Fallback friendly guidance
  await telegramSendMessage(
    token,
    chatId,
    'Quyidagi menyudan kerakli bo‘limni tanlang:',
    buildMainReplyKeyboard({ tenantSlug: tenant.slug }),
  );
}

export interface MarkChannelListingAsSoldResult {
  ok: boolean;
  action: 'EDITED_CAPTION' | 'EDITED_TEXT' | 'DELETED' | 'SKIPPED' | 'FAILED';
  reason?: string;
}

/**
 * Syncs a SOLD / COMPLETED / ARCHIVED listing to its published Telegram channel post:
 * - Edits caption (`editMessageCaption`) for photo posts or text (`editMessageText`) for text-only posts
 * - Changes header to `✅ <b>#SOTILDI</b>`
 * - Removes `💬 Sotuvchiga yozish` & `🛡 Garant orqali`, keeping only `➕ E’lon berish`
 * - Optional fallback: if editing fails (e.g. album limitations) and `tenant.deleteSoldFromChannel` is true,
 *   deletes the channel message cleanly. Never throws so DB status updates remain intact.
 */
export async function markChannelListingAsSold(
  listing: typeof listings.$inferSelect,
  tenant: {
    id: number;
    deleteSoldFromChannel?: boolean | null;
    miniAppShortName?: string | null;
  },
  options?: {
    fetchImpl?: typeof fetch;
  },
): Promise<MarkChannelListingAsSoldResult> {
  try {
    const channelId = (listing.telegramChannelId || '').trim();
    const messageId = (listing.telegramMessageId || '').trim();
    if (!channelId || !messageId) {
      return { ok: true, action: 'SKIPPED', reason: 'NO_CHANNEL_POST' };
    }

    const [bot] = await db
      .select()
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, tenant.id))
      .orderBy(asc(telegramBots.id))
      .limit(1);
    if (!bot?.encryptedToken) {
      return { ok: false, action: 'SKIPPED', reason: 'BOT_NOT_CONFIGURED' };
    }

    let token: string;
    try {
      token = decryptSecret(bot.encryptedToken);
    } catch {
      console.error('[telegram-bot] markChannelListingAsSold token decrypt failed', {
        tenantId: tenant.id,
        listingId: listing.id,
      });
      return { ok: false, action: 'SKIPPED', reason: 'TOKEN_DECRYPT_FAILED' };
    }
    if (!isValidBotTokenFormat(token)) {
      return { ok: false, action: 'SKIPPED', reason: 'TOKEN_INVALID' };
    }

    const [ownerRow] = await db
      .select({ username: tenantUsers.username })
      .from(tenantUsers)
      .where(and(eq(tenantUsers.id, listing.userId), eq(tenantUsers.tenantId, tenant.id)))
      .limit(1);
    const [settings] = await db
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenant.id))
      .limit(1);
    const activeGuarantors = await db
      .select()
      .from(tenantGuarantorAdmins)
      .where(
        and(
          eq(tenantGuarantorAdmins.tenantId, tenant.id),
          eq(tenantGuarantorAdmins.isActive, true),
        ),
      )
      .orderBy(asc(tenantGuarantorAdmins.sortOrder), asc(tenantGuarantorAdmins.id));

    const isBuyListing = listing.type === 'BUY';
    const imageCount = isBuyListing ? 0 : await countListingImages(tenant.id, listing.id);
    const customEmojiIds = await loadListingCustomEmojiMap(tenant.id);

    const originalHtml = buildTelegramListingHtml({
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

    const soldHtml = convertListingHtmlToSold(originalHtml);
    const soldReplyMarkup = buildChannelSoldInlineKeyboard(
      bot.botUsername,
      tenant.miniAppShortName,
    );
    const isMediaPost = !isBuyListing && imageCount > 0;

    const editRes = isMediaPost
      ? await telegramEditMessageCaption(
          token,
          channelId,
          messageId,
          soldHtml,
          soldReplyMarkup,
          options?.fetchImpl,
        )
      : await telegramEditMessageText(
          token,
          channelId,
          messageId,
          soldHtml,
          soldReplyMarkup,
          options?.fetchImpl,
        );

    if (editRes.ok || editRes.errorCode === 'MESSAGE_NOT_MODIFIED') {
      return {
        ok: true,
        action: isMediaPost ? 'EDITED_CAPTION' : 'EDITED_TEXT',
      };
    }

    console.error('[telegram-bot] markChannelListingAsSold edit failed', {
      tenantId: tenant.id,
      listingId: listing.id,
      channelId,
      messageId,
      isMediaPost,
      errorCode: editRes.errorCode,
    });

    if (tenant.deleteSoldFromChannel) {
      const delRes = await telegramDeleteMessage(
        token,
        channelId,
        messageId,
        options?.fetchImpl,
      );
      if (delRes.ok) {
        return { ok: true, action: 'DELETED' };
      }
      console.error('[telegram-bot] markChannelListingAsSold fallback delete failed', {
        tenantId: tenant.id,
        listingId: listing.id,
        errorCode: delRes.errorCode,
      });
      return { ok: false, action: 'FAILED', reason: delRes.errorCode };
    }

    return { ok: false, action: 'FAILED', reason: editRes.errorCode };
  } catch (err) {
    console.error('[telegram-bot] markChannelListingAsSold unexpected error', {
      tenantId: tenant.id,
      listingId: listing.id,
      error: err instanceof Error ? err.message : 'UNKNOWN',
    });
    return { ok: false, action: 'FAILED', reason: 'UNEXPECTED_ERROR' };
  }
}

