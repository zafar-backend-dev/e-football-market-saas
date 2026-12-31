import { getTelegramApiBase } from './config-store.ts';

export type TelegramFetchFn = (
  url: string,
  init?: RequestInit,
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface TelegramGetMeResult {
  ok: boolean;
  id?: string;
  username?: string;
  firstName?: string;
  error?: string;
}

export interface TelegramWebhookResult {
  ok: boolean;
  error?: string;
}

export interface TelegramPostResult {
  ok: boolean;
  messageId?: string;
  usedFallbackText?: boolean;
  error?: string;
  errorCode?:
    | 'TELEGRAM_API_ERROR'
    | 'BOT_NOT_IN_CHANNEL'
    | 'NO_POST_PERMISSION'
    | 'INVALID_CHANNEL_ID'
    | 'MESSAGE_NOT_MODIFIED'
    | 'MESSAGE_NOT_FOUND';
}

export type ChannelCheckErrorCode =
  | 'INVALID_CHANNEL_ID'
  | 'CHANNEL_NOT_FOUND'
  | 'BOT_NOT_IN_CHANNEL'
  | 'NO_POST_PERMISSION'
  | 'TELEGRAM_API_ERROR';

export interface TelegramChannelCheckResult {
  ok: boolean;
  canPost: boolean;
  title?: string;
  channelId?: string;
  channelUsername?: string | null;
  errorCode?: ChannelCheckErrorCode;
  error?: string;
}

export interface DynamicGuarantorItem {
  name: string;
  telegramUsername: string;
  profileUrl?: string | null;
}

export interface TelegramCustomEmojiMap {
  price?: string | null;
  exchange?: string | null;
  security?: string | null;
  contact?: string | null;
  description?: string | null;
  guarantorHeader?: string | null;
  guarantorItem?: string | null;
  botHeader?: string | null;
}

export interface DynamicListingPostInput {
  listingCode: string;
  type: string;
  title?: string;
  priceUzs: number;
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
  googleLinked: boolean;
  gameCenterLinked: boolean;
  teamStrength?: number | null;
  description?: string | null;
  footerText?: string | null;
  ownerUsername?: string | null;
  botUsername: string;
  guarantors: DynamicGuarantorItem[];
  customEmojiIds?: TelegramCustomEmojiMap | null;
  maxVisibleLength?: number;
}

const CUSTOM_EMOJI_ID_REGEX = /^\d{10,25}$/;
const TG_EMOJI_TAG_REGEX = /<tg-emoji\s+emoji-id="\d{10,25}">([\s\S]*?)<\/tg-emoji>/gi;

export function isValidBotTokenFormat(token: string): boolean {
  return /^\d{6,15}:[A-Za-z0-9_-]{30,50}$/.test(token.trim());
}

export function isValidChannelIdFormat(channelId: string): boolean {
  return /^-100\d{6,16}$/.test(channelId.trim());
}

export function isValidCustomEmojiId(id?: string | null): boolean {
  if (!id) return false;
  return CUSTOM_EMOJI_ID_REGEX.test(id.trim());
}

export function normalizeTelegramUsername(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(www\.)?t\.me\//i, '')
    .replace(/^@+/, '')
    .replace(/\/.*$/, '')
    .trim();
  if (!cleaned) return '';
  if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(cleaned)) return '';
  return `@${cleaned}`;
}

export function normalizeChannelUsername(raw: string): string {
  return normalizeTelegramUsername(raw);
}

export function stripLeadingAt(username: string): string {
  return username.trim().replace(/^@+/, '');
}

export function buildTelegramProfileUrl(username: string, explicitUrl?: string | null): string {
  const trimmedExplicit = (explicitUrl || '').trim();
  if (/^https:\/\/t\.me\/[A-Za-z0-9_]{4,32}$/i.test(trimmedExplicit)) {
    return trimmedExplicit;
  }
  const clean = stripLeadingAt(normalizeTelegramUsername(username));
  return clean ? `https://t.me/${clean}` : '';
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isPublicHttpImageUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Formats integer UZS amounts deterministically with ASCII spaces (e.g. 390000 -> "390 000").
 */
export function formatPriceWithSpaces(amount: number): string {
  const safe = Math.max(0, Math.round(Number(amount) || 0));
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/**
 * Formats Google & Game Center account binding status accurately from booleans.
 */
export function formatGoogleGameCenterStatus(
  googleLinked: boolean,
  gameCenterLinked: boolean,
): string {
  if (!googleLinked && !gameCenterLinked) return 'Toza';
  if (googleLinked && gameCenterLinked) return 'Google va Game Center ulangan';
  if (googleLinked) return 'Google ulangan, Game Center toza';
  return 'Google toza, Game Center ulangan';
}

/**
 * Formats Telegram Custom Emoji tag safely with plain emoji fallback.
 * If emojiId is absent or invalid, returns plain escaped fallback emoji.
 */
export function renderTelegramEmoji(fallbackEmoji: string, customEmojiId?: string | null): string {
  const safeFallback = escapeHtml(fallbackEmoji);
  const cleanId = (customEmojiId || '').trim();
  if (isValidCustomEmojiId(cleanId)) {
    return `<tg-emoji emoji-id="${cleanId}">${safeFallback}</tg-emoji>`;
  }
  return safeFallback;
}

/**
 * Removes <tg-emoji ...> wrappers while keeping the plain fallback emoji and all other HTML intact.
 */
export function stripCustomEmojiTags(html: string): string {
  return html.replace(TG_EMOJI_TAG_REGEX, '$1');
}

/**
 * Parses a JSON string of optional custom emoji IDs from DB settings safely.
 * Silently rejects malformed JSON and invalid emoji IDs.
 */
export function parseCustomEmojiMap(rawJson?: string | null): TelegramCustomEmojiMap {
  if (!rawJson || !rawJson.trim()) return {};
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const keys: Array<keyof TelegramCustomEmojiMap> = [
      'price',
      'exchange',
      'security',
      'contact',
      'description',
      'guarantorHeader',
      'guarantorItem',
      'botHeader',
    ];
    const out: TelegramCustomEmojiMap = {};
    for (const k of keys) {
      const val = parsed[k];
      if (typeof val === 'string' && isValidCustomEmojiId(val)) {
        out[k] = val.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Computes rendered visible text length as Telegram Bot API measures captions/messages
 * (HTML tags excluded, HTML entities decoded).
 */
export function telegramVisibleLength(html: string): number {
  const noTags = html.replace(/<[^>]+>/g, '');
  const decoded = noTags
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  return decoded.length;
}

function normalizeListingHashtag(type: string): string {
  const upper = (type || 'SELL').trim().toUpperCase();
  if (upper === 'BUY') return '#SOTIB_OLINADI';
  if (upper === 'EXCHANGE') return '#OBMEN';
  if (upper === 'SELL') return '#SOTILADI';
  const cleaned = upper.replace(/[^A-Z0-9_]/g, '');
  return cleaned ? `#${cleaned}` : '#SOTILADI';
}

function assemblePremiumListingHtml(params: {
  hashtag: string;
  priceLine: string;
  exchangeLabel: string;
  securityStatus: string;
  contactLabel: string;
  description: string;
  guarantorLines: string[];
  botLabel: string;
  customEmojiIds: TelegramCustomEmojiMap;
}): string {
  const e = params.customEmojiIds;
  const lines: string[] = [
    `<b>${escapeHtml(params.hashtag)}</b>`,
    '',
    `${renderTelegramEmoji('💵', e.price)} <b>Narx:</b> ${escapeHtml(params.priceLine)}`,
    `${renderTelegramEmoji('🔄', e.exchange)} <b>Obmen ko‘rish:</b> ${escapeHtml(params.exchangeLabel)}`,
    `${renderTelegramEmoji('⚠️', e.security)} <b>Google &amp; Game Center:</b> ${escapeHtml(params.securityStatus)}`,
    `${renderTelegramEmoji('☎️', e.contact)} <b>Murojaat:</b> ${escapeHtml(params.contactLabel)}`,
  ];

  const desc = params.description.trim();
  if (desc) {
    lines.push(
      '',
      `${renderTelegramEmoji('📝', e.description)} <b>Qo‘shilgan ma’lumot:</b>`,
      `<blockquote>${escapeHtml(desc)}</blockquote>`,
    );
  }

  const footerBlock: string[] = [
    `${renderTelegramEmoji('♻️', e.guarantorHeader)} <b>OLDI SOTDI GARANT ADMINLAR</b>`,
    ...params.guarantorLines,
    '',
    `${renderTelegramEmoji('🔻', e.botHeader)} <b>ELON BERISH UCHUN BOTIMIZ</b>`,
    escapeHtml(params.botLabel),
  ];

  lines.push('', `<blockquote>${footerBlock.join('\n')}</blockquote>`);
  return lines.join('\n');
}

function assembleBuyListingHtml(params: {
  budgetLine: string;
  requirements: string;
  extraReqLine: string;
  contactLabel: string;
  guarantorLines: string[];
  botLabel: string;
  customEmojiIds: TelegramCustomEmojiMap;
}): string {
  const e = params.customEmojiIds;
  const lines: string[] = [
    `<b>${renderTelegramEmoji('🛒', e.description)} AKKAUNT SOTIB OLISH</b>`,
    '',
    `${renderTelegramEmoji('💵', e.price)} <b>BUDJET:</b> ${escapeHtml(params.budgetLine)}`,
  ];

  const reqText = params.requirements.trim();
  if (reqText) {
    lines.push(
      '',
      `${renderTelegramEmoji('📝', e.description)} <b>TALAB:</b>`,
      `<blockquote>${escapeHtml(reqText)}</blockquote>`,
    );
  }

  if (params.extraReqLine) {
    lines.push('', `📌 <b>Qo‘shimcha talablar:</b> ${escapeHtml(params.extraReqLine)}`);
  }

  lines.push(
    '',
    `${renderTelegramEmoji('📞', e.contact)} <b>MUROJAAT:</b> ${escapeHtml(params.contactLabel)}`,
  );

  const footerBlock: string[] = [
    `${renderTelegramEmoji('♻️', e.guarantorHeader)} <b>OLDI SOTDI GARANT ADMINLAR</b>`,
    ...params.guarantorLines,
    '',
    `${renderTelegramEmoji('🔻', e.botHeader)} <b>ELON BERISH UCHUN BOTIMIZ</b>`,
    escapeHtml(params.botLabel),
  ];

  lines.push('', `<blockquote>${footerBlock.join('\n')}</blockquote>`);
  return lines.join('\n');
}

/**
 * Single unified HTML builder for BOTH Telegram preview and channel publish.
 * - SELL: OLIGARCHBOI • SHOP premium HTML layout (#SOTILADI, Narx, Obmen, Google/GC, Murojaat, 2 blockquotes).
 * - BUY: Clean buyer request layout (🛒 AKKAUNT SOTIB OLISH, BUDJET, TALAB, optional extra reqs, MUROJAAT, guarantors/bot).
 */
export function buildTelegramListingHtml(input: DynamicListingPostInput): string {
  const upperType = (input.type || 'SELL').trim().toUpperCase();

  const normalizedOwner = normalizeTelegramUsername(input.ownerUsername || '');
  const contactLabel = normalizedOwner || 'Username mavjud emas';

  const normalizedBot = normalizeTelegramUsername(input.botUsername || '');
  const botLabel = normalizedBot || 'Bot biriktirilmagan';

  const customEmojiIds = input.customEmojiIds || {};
  const itemEmoji = renderTelegramEmoji('▪️', customEmojiIds.guarantorItem);

  const seenGuarantors = new Set<string>();
  const guarantorLines: string[] = [];
  for (const g of input.guarantors || []) {
    const handle = normalizeTelegramUsername(g.telegramUsername || '');
    if (!handle) continue;
    const key = handle.toLowerCase();
    if (seenGuarantors.has(key)) continue;
    seenGuarantors.add(key);
    guarantorLines.push(`${itemEmoji} ${escapeHtml(handle)}`);
  }
  if (guarantorLines.length === 0) {
    guarantorLines.push('<i>Garant adminlar biriktirilmagan.</i>');
  }

  // Dedicated BUY format (no images, no seller price/binding boilerplate)
  if (upperType === 'BUY') {
    const budgetLine = `${formatPriceWithSpaces(input.priceUzs)} so‘m`;
    const extraParts: string[] = [];
    if (input.teamStrength && input.teamStrength > 0) {
      extraParts.push(`OVR ${input.teamStrength}+`);
    }
    if (input.googleLinked) extraParts.push('Google kerak');
    if (input.gameCenterLinked) extraParts.push('Game Center kerak');
    if (input.exchangeAllowed) extraParts.push('Obmen qabul qilinadi');
    const extraReqLine = extraParts.join(' · ');

    const maxVisibleLen = input.maxVisibleLength ?? 4096;
    let requirements = (input.description || '').trim().replace(/\r\n/g, '\n');
    let html = assembleBuyListingHtml({
      budgetLine,
      requirements,
      extraReqLine,
      contactLabel,
      guarantorLines,
      botLabel,
      customEmojiIds,
    });

    if (requirements && telegramVisibleLength(html) > maxVisibleLen) {
      const withoutReq = assembleBuyListingHtml({
        budgetLine,
        requirements: '',
        extraReqLine,
        contactLabel,
        guarantorLines,
        botLabel,
        customEmojiIds,
      });
      const overhead = telegramVisibleLength(withoutReq);
      const labelLen = telegramVisibleLength(
        `\n\n${renderTelegramEmoji('📝', customEmojiIds.description)} <b>TALAB:</b>\n`,
      );
      const available = maxVisibleLen - overhead - labelLen;
      requirements = available >= 12 ? `${requirements.slice(0, available - 3).trimEnd()}...` : '';
      html = assembleBuyListingHtml({
        budgetLine,
        requirements,
        extraReqLine,
        contactLabel,
        guarantorLines,
        botLabel,
        customEmojiIds,
      });
    }
    return html;
  }

  // Preserved SELL format
  const hashtag = normalizeListingHashtag(input.type);
  const priceLine = input.exchangeOnly
    ? 'Faqat obmen'
    : `${formatPriceWithSpaces(input.priceUzs)} so‘m`;
  const exchangeLabel = input.exchangeAllowed || input.exchangeOnly ? 'Ha' : 'Yo‘q';
  const securityStatus = formatGoogleGameCenterStatus(
    Boolean(input.googleLinked),
    Boolean(input.gameCenterLinked),
  );

  const maxVisibleLen = input.maxVisibleLength ?? 1024;
  let description = (input.description || '').trim().replace(/\r\n/g, '\n');
  let html = assemblePremiumListingHtml({
    hashtag,
    priceLine,
    exchangeLabel,
    securityStatus,
    contactLabel,
    description,
    guarantorLines,
    botLabel,
    customEmojiIds,
  });

  if (description && telegramVisibleLength(html) > maxVisibleLen) {
    const htmlWithoutDesc = assemblePremiumListingHtml({
      hashtag,
      priceLine,
      exchangeLabel,
      securityStatus,
      contactLabel,
      description: '',
      guarantorLines,
      botLabel,
      customEmojiIds,
    });
    const overhead = telegramVisibleLength(htmlWithoutDesc);
    const headerLabelLen = telegramVisibleLength(
      `\n\n${renderTelegramEmoji('📝', customEmojiIds.description)} <b>Qo‘shilgan ma’lumot:</b>\n`,
    );
    const availableForDesc = maxVisibleLen - overhead - headerLabelLen;
    if (availableForDesc >= 12) {
      description = `${description.slice(0, availableForDesc - 3).trimEnd()}...`;
    } else {
      description = '';
    }
    html = assemblePremiumListingHtml({
      hashtag,
      priceLine,
      exchangeLabel,
      securityStatus,
      contactLabel,
      description,
      guarantorLines,
      botLabel,
      customEmojiIds,
    });
  }

  return html;
}

/**
 * Backward-compatible alias — delegates directly to buildTelegramListingHtml.
 */
export function buildDynamicListingPostHtml(
  input: DynamicListingPostInput & { ownerUsername?: string | null },
): string {
  return buildTelegramListingHtml(input);
}

function classifyTelegramError(description?: string): TelegramPostResult['errorCode'] {
  const lower = (description || '').toLowerCase();
  if (lower.includes('message is not modified')) {
    return 'MESSAGE_NOT_MODIFIED';
  }
  if (lower.includes('message to edit not found') || lower.includes('message identifier is not specified')) {
    return 'MESSAGE_NOT_FOUND';
  }
  if (lower.includes('not enough rights') || lower.includes('need administrator rights')) {
    return 'NO_POST_PERMISSION';
  }
  if (lower.includes('bot is not a member') || lower.includes('kicked') || lower.includes('forbidden')) {
    return 'BOT_NOT_IN_CHANNEL';
  }
  if (lower.includes('chat not found') || lower.includes('invalid chat_id')) {
    return 'INVALID_CHANNEL_ID';
  }
  return 'TELEGRAM_API_ERROR';
}

function mapPostErrorToUzbek(code: TelegramPostResult['errorCode'], raw?: string): string {
  switch (code) {
    case 'MESSAGE_NOT_MODIFIED':
      return 'Xabar o‘zgarmagan.';
    case 'MESSAGE_NOT_FOUND':
      return 'Tahrirlash uchun xabar topilmadi.';
    case 'NO_POST_PERMISSION':
      return 'Botda post joylash huquqi yo‘q.';
    case 'BOT_NOT_IN_CHANNEL':
      return 'Bot kanalga qo‘shilmagan.';
    case 'INVALID_CHANNEL_ID':
      return 'Kanal ID noto‘g‘ri.';
    default:
      return raw ? `Telegram API vaqtincha ishlamayapti (${raw}).` : 'Telegram API vaqtincha ishlamayapti.';
  }
}

async function telegramRequest<T>(
  botToken: string,
  method: string,
  payload?: Record<string, unknown>,
  fetchImpl?: TelegramFetchFn,
): Promise<{ ok: boolean; result?: T; description?: string; networkError?: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const doFetch: TelegramFetchFn = fetchImpl || fetch;
  const apiBase = getTelegramApiBase();
  try {
    const res = await doFetch(`${apiBase}/bot${botToken}/${method}`, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: controller.signal,
    });
    const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
    return data;
  } catch (error) {
    return {
      ok: false,
      networkError: true,
      description: error instanceof Error ? error.message : 'Telegram API vaqtincha ishlamayapti.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function telegramGetMe(
  botToken: string,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramGetMeResult> {
  if (!isValidBotTokenFormat(botToken)) {
    return { ok: false, error: 'Bot token formati noto‘g‘ri (namuna: 123456789:AAH...).' };
  }
  const resp = await telegramRequest<{ id: number; username?: string; first_name?: string }>(
    botToken,
    'getMe',
    undefined,
    fetchImpl,
  );
  if (!resp.ok || !resp.result) {
    return { ok: false, error: resp.description || 'Telegram botni tasdiqlab bo‘lmadi.' };
  }
  return {
    ok: true,
    id: String(resp.result.id),
    username: resp.result.username || '',
    firstName: resp.result.first_name || 'Telegram Bot',
  };
}

export async function telegramSetWebhook(
  botToken: string,
  webhookUrl: string,
  secretToken: string,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramWebhookResult> {
  const resp = await telegramRequest(
    botToken,
    'setWebhook',
    {
      url: webhookUrl,
      secret_token: secretToken,
      allowed_updates: ['message', 'callback_query'],
    },
    fetchImpl,
  );
  return {
    ok: Boolean(resp.ok),
    error: resp.ok ? undefined : resp.description || 'Webhook ulashda xatolik yuz berdi.',
  };
}

export async function telegramGetWebhookInfo(
  botToken: string,
  fetchImpl?: TelegramFetchFn,
): Promise<{ ok: boolean; url?: string; pendingUpdateCount?: number; lastErrorMessage?: string }> {
  const resp = await telegramRequest<{
    url?: string;
    pending_update_count?: number;
    last_error_message?: string;
  }>(botToken, 'getWebhookInfo', undefined, fetchImpl);
  if (!resp.ok || !resp.result) return { ok: false };
  return {
    ok: true,
    url: resp.result.url,
    pendingUpdateCount: resp.result.pending_update_count ?? 0,
    lastErrorMessage: resp.result.last_error_message,
  };
}

export async function telegramDeleteWebhook(
  botToken: string,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramWebhookResult> {
  const resp = await telegramRequest(
    botToken,
    'deleteWebhook',
    { drop_pending_updates: false },
    fetchImpl,
  );
  return {
    ok: Boolean(resp.ok),
    error: resp.ok ? undefined : resp.description || 'Webhookni o‘chirishda xatolik yuz berdi.',
  };
}

export const DEFAULT_MENU_BUTTON_TEXT = 'Ilovani ochish';

export interface TelegramMenuButtonResult {
  ok: boolean;
  type?: string;
  text?: string;
  webAppUrl?: string;
  error?: string;
}

export interface TelegramMenuButtonOptions {
  chatId?: string | number;
  fetchImpl?: TelegramFetchFn;
}

export async function telegramSetChatMenuButton(
  botToken: string,
  webAppUrl: string,
  text = DEFAULT_MENU_BUTTON_TEXT,
  fetchImplOrOptions?: TelegramFetchFn | TelegramMenuButtonOptions,
): Promise<TelegramMenuButtonResult> {
  const cleanUrl = webAppUrl.trim();
  if (!cleanUrl.startsWith('https://')) {
    return {
      ok: false,
      error: 'Telegram Menu Button WebApp URL faqat https:// bilan boshlanishi shart.',
    };
  }
  const cleanText = (text || DEFAULT_MENU_BUTTON_TEXT).trim().slice(0, 64) || DEFAULT_MENU_BUTTON_TEXT;
  const opts: TelegramMenuButtonOptions =
    typeof fetchImplOrOptions === 'function'
      ? { fetchImpl: fetchImplOrOptions }
      : fetchImplOrOptions || {};
  const payload: Record<string, unknown> = {
    menu_button: {
      type: 'web_app',
      text: cleanText,
      web_app: { url: cleanUrl },
    },
  };
  if (opts.chatId !== undefined && opts.chatId !== '') {
    payload['chat_id'] = opts.chatId;
  }
  const resp = await telegramRequest(
    botToken,
    'setChatMenuButton',
    payload,
    opts.fetchImpl,
  );
  if (!resp.ok) {
    return {
      ok: false,
      error: resp.description || 'Menu Button sozlab bo‘lmadi.',
    };
  }
  return {
    ok: true,
    type: 'web_app',
    text: cleanText,
    webAppUrl: cleanUrl,
  };
}

export async function telegramGetChatMenuButton(
  botToken: string,
  fetchImplOrOptions?: TelegramFetchFn | TelegramMenuButtonOptions,
): Promise<TelegramMenuButtonResult> {
  const opts: TelegramMenuButtonOptions =
    typeof fetchImplOrOptions === 'function'
      ? { fetchImpl: fetchImplOrOptions }
      : fetchImplOrOptions || {};
  const payload: Record<string, unknown> | undefined =
    opts.chatId !== undefined && opts.chatId !== ''
      ? { chat_id: opts.chatId }
      : undefined;
  const resp = await telegramRequest<{
    type?: string;
    text?: string;
    web_app?: { url?: string };
  }>(botToken, 'getChatMenuButton', payload, opts.fetchImpl);
  if (!resp.ok || !resp.result) {
    return {
      ok: false,
      error: resp.description || 'Menu Button holatini olib bo‘lmadi.',
    };
  }
  return {
    ok: true,
    type: resp.result.type,
    text: resp.result.text,
    webAppUrl: resp.result.web_app?.url,
  };
}

export async function telegramEditMessageReplyMarkup(
  botToken: string,
  chatId: string | number,
  messageId: number | string,
  replyMarkup?: Record<string, unknown> | null,
  fetchImpl?: TelegramFetchFn,
): Promise<{ ok: boolean; error?: string }> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: Number(messageId),
    reply_markup: replyMarkup ?? { inline_keyboard: [] },
  };
  const resp = await telegramRequest(botToken, 'editMessageReplyMarkup', payload, fetchImpl);
  return {
    ok: Boolean(resp.ok),
    error: resp.ok ? undefined : resp.description || 'editMessageReplyMarkup xatosi.',
  };
}

export async function telegramCheckChannelPermission(
  botToken: string,
  chatIdOrUsername: string,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramChannelCheckResult> {
  const target = chatIdOrUsername.trim();
  if (!target) {
    return {
      ok: false,
      canPost: false,
      errorCode: 'INVALID_CHANNEL_ID',
      error: 'Kanal sozlanmagan.',
    };
  }

  // If numeric ID format was entered (starts with - or digits), enforce Telegram supergroup/channel ID format
  if (/^-?\d+$/.test(target) && !isValidChannelIdFormat(target)) {
    return {
      ok: false,
      canPost: false,
      errorCode: 'INVALID_CHANNEL_ID',
      error: 'Kanal ID noto‘g‘ri.',
    };
  }

  const normalizedTarget = target.startsWith('-100') ? target : normalizeChannelUsername(target);
  if (!normalizedTarget) {
    return {
      ok: false,
      canPost: false,
      errorCode: 'INVALID_CHANNEL_ID',
      error: 'Kanal ID noto‘g‘ri.',
    };
  }

  const chatResp = await telegramRequest<{ id: number; type?: string; title?: string; username?: string }>(
    botToken,
    'getChat',
    { chat_id: normalizedTarget },
    fetchImpl,
  );
  if (!chatResp.ok || !chatResp.result) {
    if (chatResp.networkError) {
      return {
        ok: false,
        canPost: false,
        errorCode: 'TELEGRAM_API_ERROR',
        error: 'Telegram API vaqtincha ishlamayapti.',
      };
    }
    const lower = (chatResp.description || '').toLowerCase();
    if (lower.includes('not a member') || lower.includes('forbidden') || lower.includes('kicked')) {
      return {
        ok: false,
        canPost: false,
        errorCode: 'BOT_NOT_IN_CHANNEL',
        error: 'Bot kanalga qo‘shilmagan.',
      };
    }
    return {
      ok: false,
      canPost: false,
      errorCode: 'CHANNEL_NOT_FOUND',
      error: 'Kanal ID noto‘g‘ri.',
    };
  }

  const meResp = await telegramRequest<{ id: number }>(botToken, 'getMe', undefined, fetchImpl);
  if (!meResp.ok || !meResp.result) {
    return {
      ok: false,
      canPost: false,
      errorCode: 'TELEGRAM_API_ERROR',
      error: 'Telegram API vaqtincha ishlamayapti.',
    };
  }

  const memberResp = await telegramRequest<{ status?: string; can_post_messages?: boolean }>(
    botToken,
    'getChatMember',
    { chat_id: chatResp.result.id, user_id: meResp.result.id },
    fetchImpl,
  );
  if (!memberResp.ok || !memberResp.result) {
    if (memberResp.networkError) {
      return {
        ok: false,
        canPost: false,
        errorCode: 'TELEGRAM_API_ERROR',
        error: 'Telegram API vaqtincha ishlamayapti.',
      };
    }
    return {
      ok: false,
      canPost: false,
      title: chatResp.result.title || normalizedTarget,
      channelId: String(chatResp.result.id),
      channelUsername: chatResp.result.username ? `@${chatResp.result.username}` : null,
      errorCode: 'BOT_NOT_IN_CHANNEL',
      error: 'Bot kanalga qo‘shilmagan.',
    };
  }

  const status = memberResp.result.status;
  if (status === 'left' || status === 'kicked' || status === 'restricted' || status === 'member') {
    return {
      ok: false,
      canPost: false,
      title: chatResp.result.title || normalizedTarget,
      channelId: String(chatResp.result.id),
      channelUsername: chatResp.result.username ? `@${chatResp.result.username}` : null,
      errorCode: status === 'left' || status === 'kicked' ? 'BOT_NOT_IN_CHANNEL' : 'NO_POST_PERMISSION',
      error:
        status === 'left' || status === 'kicked'
          ? 'Bot kanalga qo‘shilmagan.'
          : 'Botda post joylash huquqi yo‘q.',
    };
  }

  const canPost =
    status === 'creator' ||
    (status === 'administrator' && memberResp.result.can_post_messages !== false);

  if (!canPost) {
    return {
      ok: false,
      canPost: false,
      title: chatResp.result.title || normalizedTarget,
      channelId: String(chatResp.result.id),
      channelUsername: chatResp.result.username ? `@${chatResp.result.username}` : null,
      errorCode: 'NO_POST_PERMISSION',
      error: 'Botda post joylash huquqi yo‘q.',
    };
  }

  return {
    ok: true,
    canPost: true,
    title: chatResp.result.title || normalizedTarget,
    channelId: String(chatResp.result.id),
    channelUsername: chatResp.result.username ? `@${chatResp.result.username}` : null,
  };
}

function isCustomEmojiOrEntityError(description?: string): boolean {
  const lower = (description || '').toLowerCase();
  return (
    lower.includes('custom_emoji') ||
    lower.includes('custom emoji') ||
    lower.includes('document_invalid') ||
    lower.includes("can't parse entities") ||
    lower.includes('cant parse entities')
  );
}

export async function telegramSendMessage(
  botToken: string,
  chatId: string,
  text: string,
  replyMarkup?: Record<string, unknown>,
  fetchImpl?: TelegramFetchFn,
  replyToMessageId?: number | string,
): Promise<TelegramPostResult> {
  const numericReplyId =
    replyToMessageId !== undefined && replyToMessageId !== null
      ? Number(replyToMessageId)
      : NaN;
  const sendOnce = async (msgText: string) => {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text: msgText,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    };
    if (replyMarkup) payload['reply_markup'] = replyMarkup;
    if (Number.isInteger(numericReplyId) && numericReplyId > 0) {
      payload['reply_to_message_id'] = numericReplyId;
      payload['allow_sending_without_reply'] = true;
    }
    return telegramRequest<{ message_id: number }>(
      botToken,
      'sendMessage',
      payload,
      fetchImpl,
    );
  };

  let resp = await sendOnce(text);
  if (!resp.ok && isCustomEmojiOrEntityError(resp.description) && /<tg-emoji/i.test(text)) {
    resp = await sendOnce(stripCustomEmojiTags(text));
  }
  if (!resp.ok || !resp.result) {
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    const safeDesc = scrubBotToken(resp.description || '', botToken);
    console.error('[telegram] sendMessage failed', { code, description: safeDesc });
    return {
      ok: false,
      errorCode: code,
      error: mapPostErrorToUzbek(code, safeDesc),
    };
  }
  return { ok: true, messageId: String(resp.result.message_id) };
}

export async function telegramSendPhoto(
  botToken: string,
  chatId: string,
  photoUrl: string | null | undefined,
  caption: string,
  replyMarkup?: Record<string, unknown>,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramPostResult> {
  // Only call sendPhoto when we have a public HTTP(S) photo URL and visible caption fits Telegram's 1024 limit.
  if (photoUrl && isPublicHttpImageUrl(photoUrl) && telegramVisibleLength(caption) <= 1024) {
    const sendOnce = async (cap: string) => {
      const payload: Record<string, unknown> = {
        chat_id: chatId,
        photo: photoUrl.trim(),
        caption: cap,
        parse_mode: 'HTML',
      };
      if (replyMarkup) payload['reply_markup'] = replyMarkup;
      return telegramRequest<{ message_id: number }>(
        botToken,
        'sendPhoto',
        payload,
        fetchImpl,
      );
    };

    let resp = await sendOnce(caption);
    if (!resp.ok && isCustomEmojiOrEntityError(resp.description) && /<tg-emoji/i.test(caption)) {
      resp = await sendOnce(stripCustomEmojiTags(caption));
    }
    if (resp.ok && resp.result) {
      return { ok: true, messageId: String(resp.result.message_id) };
    }
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    const safeDesc = scrubBotToken(resp.description || '', botToken);
    if (code === 'BOT_NOT_IN_CHANNEL' || code === 'NO_POST_PERMISSION' || code === 'INVALID_CHANNEL_ID') {
      console.error('[telegram] sendPhoto failed', { code, description: safeDesc });
      return {
        ok: false,
        errorCode: code,
        error: mapPostErrorToUzbek(code, safeDesc),
      };
    }
    const textFallback = await telegramSendMessage(botToken, chatId, caption, replyMarkup, fetchImpl);
    return { ...textFallback, usedFallbackText: true };
  }

  const textRes = await telegramSendMessage(botToken, chatId, caption, replyMarkup, fetchImpl);
  return { ...textRes, usedFallbackText: Boolean(photoUrl) };
}

export interface TelegramBinaryImageInput {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}

export interface TelegramGetFileResult {
  ok: boolean;
  filePath?: string;
  fileSize?: number;
  error?: string;
}

export interface TelegramDownloadFileResult {
  ok: boolean;
  buffer?: Buffer;
  error?: string;
}

export function scrubBotToken(text: string, botToken: string): string {
  if (!text) return '';
  let out = text;
  if (botToken) out = out.split(botToken).join('[REDACTED]');
  return out.replace(/\d{6,}:[A-Za-z0-9_-]{25,}/g, '[REDACTED]');
}

/**
 * Preserves HTML formatting (<b>, <blockquote>, <tg-emoji>) whenever visible text fits Telegram's limit.
 * Only falls back to safely escaped plain text if visible length exceeds maxLen.
 */
export function ensureSafeTelegramCaptionHtml(html: string, maxLen = 1024): string {
  if (telegramVisibleLength(html) <= maxLen) return html;
  const plain = html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  if (plain.length <= maxLen) return escapeHtml(plain);
  return `${escapeHtml(plain.slice(0, Math.max(0, maxLen - 3)).trimEnd())}...`;
}

export async function telegramAnswerCallbackQuery(
  botToken: string,
  callbackQueryId: string,
  text?: string,
  showAlert = false,
  fetchImpl?: TelegramFetchFn,
): Promise<{ ok: boolean; error?: string }> {
  const payload: Record<string, unknown> = {
    callback_query_id: callbackQueryId,
    show_alert: showAlert,
  };
  if (text) payload['text'] = text.slice(0, 190);
  const resp = await telegramRequest(botToken, 'answerCallbackQuery', payload, fetchImpl);
  return { ok: Boolean(resp.ok), error: resp.ok ? undefined : scrubBotToken(resp.description || '', botToken) };
}

export async function telegramEditMessageText(
  botToken: string,
  chatId: string | number,
  messageId: number | string,
  text: string,
  replyMarkup?: Record<string, unknown>,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramPostResult> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: Number(messageId),
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (replyMarkup) payload['reply_markup'] = replyMarkup;
  const resp = await telegramRequest<{ message_id: number }>(
    botToken,
    'editMessageText',
    payload,
    fetchImpl,
  );
  if (!resp.ok) {
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    return {
      ok: false,
      errorCode: code,
      error: scrubBotToken(mapPostErrorToUzbek(code, resp.description), botToken),
    };
  }
  return { ok: true, messageId: String(resp.result?.message_id ?? messageId) };
}

export async function telegramEditMessageCaption(
  botToken: string,
  chatId: string | number,
  messageId: number | string,
  caption: string,
  replyMarkup?: Record<string, unknown>,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramPostResult> {
  const sendOnce = async (cap: string) => {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      message_id: Number(messageId),
      caption: ensureSafeTelegramCaptionHtml(cap, 1024),
      parse_mode: 'HTML',
    };
    if (replyMarkup) payload['reply_markup'] = replyMarkup;
    return telegramRequest<{ message_id: number }>(
      botToken,
      'editMessageCaption',
      payload,
      fetchImpl,
    );
  };

  let resp = await sendOnce(caption);
  if (!resp.ok && isCustomEmojiOrEntityError(resp.description) && /<tg-emoji/i.test(caption)) {
    resp = await sendOnce(stripCustomEmojiTags(caption));
  }
  if (!resp.ok) {
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    return {
      ok: false,
      errorCode: code,
      error: scrubBotToken(mapPostErrorToUzbek(code, resp.description), botToken),
    };
  }
  return { ok: true, messageId: String(resp.result?.message_id ?? messageId) };
}

export async function telegramDeleteMessage(
  botToken: string,
  chatId: string | number,
  messageId: number | string,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramPostResult> {
  const resp = await telegramRequest<boolean>(
    botToken,
    'deleteMessage',
    {
      chat_id: chatId,
      message_id: Number(messageId),
    },
    fetchImpl,
  );
  if (!resp.ok) {
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    return {
      ok: false,
      errorCode: code,
      error: scrubBotToken(mapPostErrorToUzbek(code, resp.description), botToken),
    };
  }
  return { ok: true, messageId: String(messageId) };
}

export async function telegramGetFile(
  botToken: string,
  fileId: string,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramGetFileResult> {
  const cleanId = fileId.trim();
  if (!cleanId) return { ok: false, error: 'file_id bo‘sh.' };
  const resp = await telegramRequest<{ file_id: string; file_size?: number; file_path?: string }>(
    botToken,
    'getFile',
    { file_id: cleanId },
    fetchImpl,
  );
  if (!resp.ok || !resp.result?.file_path) {
    return {
      ok: false,
      error: scrubBotToken(resp.description || 'Telegram getFile xatosi.', botToken),
    };
  }
  return {
    ok: true,
    filePath: resp.result.file_path,
    fileSize: resp.result.file_size,
  };
}

/**
 * Downloads real binary bytes from Telegram File API with timeout, retry, and strict size guard.
 * Never logs or exposes BOT_TOKEN or file URL.
 */
export async function telegramDownloadFile(
  botToken: string,
  filePath: string,
  options: { maxBytes?: number; timeoutMs?: number; retries?: number; fetchImpl?: typeof fetch } = {},
): Promise<TelegramDownloadFileResult> {
  const cleanPath = filePath.trim().replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..')) {
    return { ok: false, error: 'Telegram file_path noto‘g‘ri.' };
  }
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const retries = options.retries ?? 2;
  const doFetch = options.fetchImpl || fetch;
  const apiBase = getTelegramApiBase();
  const url = `${apiBase}/file/bot${botToken}/${cleanPath}`;

  let lastError = 'Rasmni yuklab bo‘lmadi.';
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(url, { method: 'GET', signal: controller.signal });
      if (!res.ok) {
        lastError = `Telegram fayl yuklash xatosi (${res.status}).`;
        if (attempt < retries && res.status >= 500) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }
        return { ok: false, error: scrubBotToken(lastError, botToken) };
      }
      const declaredLen = Number(res.headers.get('content-length') || 0);
      if (declaredLen > maxBytes) {
        return { ok: false, error: 'Rasm hajmi ruxsat etilgan limitdan katta.' };
      }
      const ab = await res.arrayBuffer();
      const buffer = Buffer.from(ab);
      if (buffer.length === 0) {
        return { ok: false, error: 'Yuklangan fayl bo‘sh.' };
      }
      if (buffer.length > maxBytes) {
        return { ok: false, error: 'Rasm hajmi ruxsat etilgan limitdan katta.' };
      }
      return { ok: true, buffer };
    } catch (err) {
      lastError = scrubBotToken(err instanceof Error ? err.message : 'Tarmoq xatoligi', botToken);
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: scrubBotToken(lastError, botToken) };
}

async function telegramMultipartRequest<T>(
  botToken: string,
  method: string,
  formData: FormData,
  fetchImpl?: typeof fetch,
  timeoutMs = 20_000,
): Promise<{ ok: boolean; result?: T; description?: string; networkError?: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const doFetch = fetchImpl || fetch;
  const apiBase = getTelegramApiBase();
  try {
    const res = await doFetch(`${apiBase}/bot${botToken}/${method}`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
    const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
    return data;
  } catch (error) {
    return {
      ok: false,
      networkError: true,
      description: scrubBotToken(
        error instanceof Error ? error.message : 'Telegram API vaqtincha ishlamayapti.',
        botToken,
      ),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Uploads a single binary image directly to Telegram Bot API via multipart/form-data.
 * Respects 1024-char caption limit: if HTML caption exceeds 1024 chars, sends photo with short header
 * or safely truncates caption.
 */
export async function telegramSendPhotoBinary(
  botToken: string,
  chatId: string,
  image: TelegramBinaryImageInput,
  caption: string,
  replyMarkup?: Record<string, unknown>,
  fetchImpl?: typeof fetch,
): Promise<TelegramPostResult> {
  const sendOnce = async (cap: string) => {
    const safeCaption = ensureSafeTelegramCaptionHtml(cap, 1024);
    const fd = new FormData();
    fd.append('chat_id', chatId);
    fd.append('caption', safeCaption);
    fd.append('parse_mode', 'HTML');
    if (replyMarkup) {
      fd.append('reply_markup', JSON.stringify(replyMarkup));
    }
    const bytes = new Uint8Array(image.buffer);
    const blob = new Blob([bytes], { type: image.mimeType || 'image/jpeg' });
    fd.append('photo', blob, image.fileName || 'photo.jpg');
    return telegramMultipartRequest<{ message_id: number }>(
      botToken,
      'sendPhoto',
      fd,
      fetchImpl,
    );
  };

  let resp = await sendOnce(caption);
  if (!resp.ok && isCustomEmojiOrEntityError(resp.description) && /<tg-emoji/i.test(caption)) {
    resp = await sendOnce(stripCustomEmojiTags(caption));
  }
  if (!resp.ok || !resp.result) {
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    const safeDesc = scrubBotToken(resp.description || '', botToken);
    console.error('[telegram] sendPhotoBinary failed', { code, description: safeDesc });
    return {
      ok: false,
      errorCode: code,
      error: mapPostErrorToUzbek(code, safeDesc),
    };
  }
  return { ok: true, messageId: String(resp.result.message_id) };
}

/**
 * Uploads 2–8 binary images directly as a single Telegram Media Group (album) via multipart/form-data.
 * Per Telegram API spec, caption & parse_mode are attached ONLY to the first media item.
 */
export async function telegramSendMediaGroupBinary(
  botToken: string,
  chatId: string,
  images: TelegramBinaryImageInput[],
  caption: string,
  fetchImpl?: typeof fetch,
): Promise<TelegramPostResult & { messageIds?: string[] }> {
  if (images.length === 0) {
    return telegramSendMessage(botToken, chatId, caption);
  }
  if (images.length === 1) {
    return telegramSendPhotoBinary(botToken, chatId, images[0]!, caption, undefined, fetchImpl);
  }

  const bounded = images.slice(0, 8);
  const sendOnce = async (cap: string) => {
    const safeCaption = ensureSafeTelegramCaptionHtml(cap, 1024);
    const fd = new FormData();
    fd.append('chat_id', chatId);

    const media: Array<Record<string, unknown>> = [];
    for (let i = 0; i < bounded.length; i++) {
      const img = bounded[i]!;
      const attachName = `photo_${i}`;
      const bytes = new Uint8Array(img.buffer);
      const blob = new Blob([bytes], { type: img.mimeType || 'image/jpeg' });
      fd.append(attachName, blob, img.fileName || `photo_${i}.jpg`);

      const item: Record<string, unknown> = {
        type: 'photo',
        media: `attach://${attachName}`,
      };
      if (i === 0 && safeCaption) {
        item['caption'] = safeCaption;
        item['parse_mode'] = 'HTML';
      }
      media.push(item);
    }
    fd.append('media', JSON.stringify(media));
    return telegramMultipartRequest<Array<{ message_id: number }>>(
      botToken,
      'sendMediaGroup',
      fd,
      fetchImpl,
      25_000,
    );
  };

  let resp = await sendOnce(caption);
  if (!resp.ok && isCustomEmojiOrEntityError(resp.description) && /<tg-emoji/i.test(caption)) {
    resp = await sendOnce(stripCustomEmojiTags(caption));
  }
  if (!resp.ok || !Array.isArray(resp.result) || resp.result.length === 0) {
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    const safeDesc = scrubBotToken(resp.description || '', botToken);
    console.error('[telegram] sendMediaGroupBinary failed', { code, description: safeDesc });
    return {
      ok: false,
      errorCode: code,
      error: mapPostErrorToUzbek(code, safeDesc),
    };
  }
  const messageIds = resp.result.map((m) => String(m.message_id));
  return {
    ok: true,
    messageId: messageIds[0],
    messageIds,
  };
}

const CHANNEL_TG_USERNAME_RE = /^[a-zA-Z0-9_]{3,64}$/;

function sanitizeChannelTgUsername(raw: string | null | undefined): string | null {
  const cleaned = (raw || '').trim().replace(/^@+/, '');
  if (!cleaned || !CHANNEL_TG_USERNAME_RE.test(cleaned)) return null;
  return cleaned;
}

/**
 * Builds the URL-only inline keyboard attached beneath published Telegram channel listing posts.
 * Telegram Bot API forbids `web_app` buttons inside channels, so every button uses `url`.
 *
 * Row 1 (side-by-side): `💬 Sotuvchiga yozish` | `🛡 Garant orqali`
 * Row 2 (full-width):   `🛍 Boshqa e'lonlar` (`https://t.me/<bot>/<shortName>`, default `market`)
 * Row 3 (full-width):   `➕ E’lon berish`
 */
export function buildChannelListingInlineKeyboard(params: {
  listingCode: string;
  sellerUsername?: string | null;
  garantUsername?: string | null;
  botUsername?: string | null;
  miniAppShortName?: string | null;
}): Record<string, unknown> | undefined {
  const safeSeller = sanitizeChannelTgUsername((params.sellerUsername || '').replace(/^@/, ''));
  const safeGarant = sanitizeChannelTgUsername((params.garantUsername || '').replace(/^@/, ''));
  const safeBot = sanitizeChannelTgUsername((params.botUsername || '').replace(/^@/, ''));
  const shortName = sanitizeMiniAppShortName(params.miniAppShortName);
  const safeStartCode = (params.listingCode || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 48);

  const row1: Array<{ text: string; url: string }> = [];
  if (safeSeller) {
    row1.push({ text: '💬 Sotuvchiga yozish', url: `https://t.me/${safeSeller}` });
  } else if (safeBot && safeStartCode) {
    row1.push({
      text: '💬 Sotuvchiga yozish',
      url: `https://t.me/${safeBot}?start=listing_${safeStartCode}`,
    });
  }

  if (safeGarant) {
    row1.push({ text: '🛡 Garant orqali', url: `https://t.me/${safeGarant}` });
  } else if (safeBot && safeStartCode) {
    row1.push({
      text: '🛡 Garant orqali',
      url: `https://t.me/${safeBot}?start=garant_${safeStartCode}`,
    });
  }

  const inline_keyboard: Array<Array<{ text: string; url: string }>> = [];
  if (row1.length > 0) inline_keyboard.push(row1);
  if (safeBot) {
    inline_keyboard.push([
      { text: "🛍 Boshqa e'lonlar", url: `https://t.me/${safeBot}/${shortName}` },
    ]);
    inline_keyboard.push([
      { text: '➕ E’lon berish', url: `https://t.me/${safeBot}?start=new_listing` },
    ]);
  }

  return inline_keyboard.length > 0 ? { inline_keyboard } : undefined;
}

const MINI_APP_SHORT_NAME_RE = /^[a-zA-Z0-9_]{3,64}$/;

function sanitizeMiniAppShortName(raw: string | null | undefined): string {
  const cleaned = (raw || '').trim().replace(/^\/+/, '');
  if (!cleaned || !MINI_APP_SHORT_NAME_RE.test(cleaned)) return 'market';
  return cleaned;
}

/**
 * Builds the 2-row inline keyboard for SOLD channel posts:
 * - Row 1 (full-width): `🛍 Boshqa e'lonlar` -> Direct Link Mini App `https://t.me/<bot>/<shortName>`
 * - Row 2 (full-width): `➕ E’lon berish` -> `https://t.me/<bot>?start=new_listing`
 */
export function buildChannelSoldInlineKeyboard(
  botUsername?: string | null,
  miniAppShortName?: string | null,
): Record<string, unknown> {
  const safeBot = sanitizeChannelTgUsername((botUsername || '').replace(/^@/, ''));
  if (!safeBot) {
    return { inline_keyboard: [] };
  }
  const shortName = sanitizeMiniAppShortName(miniAppShortName);
  return {
    inline_keyboard: [
      [{ text: "🛍 Boshqa e'lonlar", url: `https://t.me/${safeBot}/${shortName}` }],
      [{ text: '➕ E’lon berish', url: `https://t.me/${safeBot}?start=new_listing` }],
    ],
  };
}

/**
 * Transforms a published listing HTML post into a SOLD post by replacing the header
 * with `✅ <b>#SOTILDI</b>` while preserving the rest of the listing body cleanly.
 */
export function convertListingHtmlToSold(html: string): string {
  const raw = (html || '').trim();
  if (!raw) return '✅ <b>#SOTILDI</b>';
  if (/✅\s*<b>\s*#SOTILDI\s*<\/b>/i.test(raw)) {
    return raw;
  }
  const sellReplaced = raw.replace(
    /<b>\s*#SOTILADI\s*<\/b>/i,
    '✅ <b>#SOTILDI</b>',
  );
  if (sellReplaced !== raw) {
    return sellReplaced;
  }
  const buyReplaced = raw.replace(
    /<b>\s*(?:<tg-emoji[^>]*>[^<]*<\/tg-emoji>|🛒)?\s*AKKAUNT\s+SOTIB\s+OLISH\s*<\/b>/i,
    '✅ <b>#SOTILDI</b>',
  );
  if (buyReplaced !== raw) {
    return buyReplaced;
  }
  return `✅ <b>#SOTILDI</b>\n\n${raw}`;
}

export interface TelegramPhotoSizeItem {
  file_id: string;
  file_unique_id?: string;
  width?: number;
  height?: number;
  file_size?: number;
}

/**
 * Selects the highest-quality Telegram photo variant by comparing pixel area (width * height),
 * file_size, and array position (Telegram usually orders largest last).
 */
export function pickLargestTelegramPhoto(photos: TelegramPhotoSizeItem[]): TelegramPhotoSizeItem | null {
  if (!Array.isArray(photos) || photos.length === 0) return null;
  let best = photos[photos.length - 1]!;
  let bestArea = (best.width || 0) * (best.height || 0);
  let bestSize = best.file_size || 0;

  for (const item of photos) {
    if (!item?.file_id) continue;
    const area = (item.width || 0) * (item.height || 0);
    const size = item.file_size || 0;
    if (area > bestArea || (area === bestArea && size > bestSize)) {
      best = item;
      bestArea = area;
      bestSize = size;
    }
  }
  return best.file_id ? best : null;
}

export type TelegramStorageErrorCode =
  | 'INVALID_CHANNEL_ID'
  | 'BOT_NOT_IN_CHANNEL'
  | 'NO_POST_PERMISSION'
  | 'INVALID_TOKEN'
  | 'MISSING_FILE_ID'
  | 'TELEGRAM_API_ERROR';

export interface TelegramStorageUploadResult {
  ok: boolean;
  messageId?: string;
  fileId?: string;
  fileUniqueId?: string;
  width?: number | null;
  height?: number | null;
  fileSize?: number;
  mimeType?: string;
  mediaType?: 'photo' | 'animation' | 'document';
  errorCode?: TelegramStorageErrorCode;
  internalError?: string;
}

function classifyStorageUploadError(description?: string, httpStatus?: number): TelegramStorageErrorCode {
  if (httpStatus === 401) return 'INVALID_TOKEN';
  const lower = (description || '').toLowerCase();
  if (lower.includes('unauthorized') || lower.includes('invalid token') || lower.includes('not found') && lower.includes('token')) {
    return 'INVALID_TOKEN';
  }
  if (lower.includes('not enough rights') || lower.includes('need administrator rights') || lower.includes('have no rights')) {
    return 'NO_POST_PERMISSION';
  }
  if (lower.includes('bot is not a member') || lower.includes('kicked') || lower.includes('forbidden') || lower.includes('bot was blocked')) {
    return 'BOT_NOT_IN_CHANNEL';
  }
  if (lower.includes('chat not found') || lower.includes('invalid chat_id') || lower.includes('peer_id_invalid')) {
    return 'INVALID_CHANNEL_ID';
  }
  return 'TELEGRAM_API_ERROR';
}

async function telegramMultipartRequestDetailed<T>(
  botToken: string,
  method: string,
  formData: FormData,
  fetchImpl?: typeof fetch,
  timeoutMs = 20_000,
): Promise<{ ok: boolean; status?: number; result?: T; description?: string; networkError?: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const doFetch = fetchImpl || fetch;
  const apiBase = getTelegramApiBase();
  try {
    const res = await doFetch(`${apiBase}/bot${botToken}/${method}`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }))) as {
      ok: boolean;
      result?: T;
      description?: string;
    };
    return { ...data, status: res.status };
  } catch (error) {
    return {
      ok: false,
      networkError: true,
      description: scrubBotToken(
        error instanceof Error ? error.message : 'Telegram API vaqtincha ishlamayapti.',
        botToken,
      ),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Uploads a photo to the private media storage channel via sendPhoto and extracts
 * the highest-resolution file_id / file_unique_id from message.photo.
 */
export async function telegramSendPhotoForStorage(
  botToken: string,
  channelId: string,
  file: TelegramBinaryImageInput,
  options: { caption?: string; disableNotification?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<TelegramStorageUploadResult> {
  const fd = new FormData();
  fd.append('chat_id', channelId);
  if (options.disableNotification !== false) {
    fd.append('disable_notification', 'true');
  }
  if (options.caption) {
    fd.append('caption', options.caption.slice(0, 1024));
  }
  const bytes = new Uint8Array(file.buffer);
  const blob = new Blob([bytes], { type: file.mimeType || 'image/jpeg' });
  fd.append('photo', blob, file.fileName || 'photo.jpg');

  const resp = await telegramMultipartRequestDetailed<{
    message_id?: number;
    photo?: TelegramPhotoSizeItem[];
    document?: { file_id?: string; file_unique_id?: string; file_size?: number; mime_type?: string };
  }>(botToken, 'sendPhoto', fd, options.fetchImpl);

  if (!resp.ok || !resp.result) {
    const code = resp.networkError
      ? 'TELEGRAM_API_ERROR'
      : classifyStorageUploadError(resp.description, resp.status);
    return {
      ok: false,
      errorCode: code,
      internalError: scrubBotToken(resp.description || 'sendPhoto xatosi', botToken),
    };
  }

  const best = pickLargestTelegramPhoto(resp.result.photo || []);
  if (best?.file_id) {
    return {
      ok: true,
      messageId: resp.result.message_id !== undefined ? String(resp.result.message_id) : undefined,
      fileId: best.file_id,
      fileUniqueId: best.file_unique_id || '',
      width: best.width ?? null,
      height: best.height ?? null,
      fileSize: best.file_size ?? file.buffer.length,
      mimeType: file.mimeType || 'image/jpeg',
      mediaType: 'photo',
    };
  }
  // Defensive fallback if Telegram returned a document field
  if (resp.result.document?.file_id) {
    return {
      ok: true,
      messageId: resp.result.message_id !== undefined ? String(resp.result.message_id) : undefined,
      fileId: resp.result.document.file_id,
      fileUniqueId: resp.result.document.file_unique_id || '',
      fileSize: resp.result.document.file_size ?? file.buffer.length,
      mimeType: resp.result.document.mime_type || file.mimeType || 'image/jpeg',
      mediaType: 'document',
    };
  }
  return {
    ok: false,
    errorCode: 'MISSING_FILE_ID',
    internalError: 'Telegram sendPhoto javobida file_id topilmadi.',
  };
}

/**
 * Uploads a GIF/animation to the private media storage channel via sendAnimation and extracts
 * file_id / file_unique_id strictly from message.animation.
 */
export async function telegramSendAnimationForStorage(
  botToken: string,
  channelId: string,
  file: TelegramBinaryImageInput,
  options: { caption?: string; disableNotification?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<TelegramStorageUploadResult> {
  const fd = new FormData();
  fd.append('chat_id', channelId);
  if (options.disableNotification !== false) {
    fd.append('disable_notification', 'true');
  }
  if (options.caption) {
    fd.append('caption', options.caption.slice(0, 1024));
  }
  const bytes = new Uint8Array(file.buffer);
  const blob = new Blob([bytes], { type: file.mimeType || 'image/gif' });
  fd.append('animation', blob, file.fileName || 'animation.gif');

  const resp = await telegramMultipartRequestDetailed<{
    message_id?: number;
    animation?: {
      file_id?: string;
      file_unique_id?: string;
      width?: number;
      height?: number;
      file_size?: number;
      mime_type?: string;
    };
    document?: { file_id?: string; file_unique_id?: string; file_size?: number; mime_type?: string };
  }>(botToken, 'sendAnimation', fd, options.fetchImpl);

  if (!resp.ok || !resp.result) {
    const code = resp.networkError
      ? 'TELEGRAM_API_ERROR'
      : classifyStorageUploadError(resp.description, resp.status);
    return {
      ok: false,
      errorCode: code,
      internalError: scrubBotToken(resp.description || 'sendAnimation xatosi', botToken),
    };
  }

  const anim = resp.result.animation;
  if (anim?.file_id) {
    return {
      ok: true,
      messageId: resp.result.message_id !== undefined ? String(resp.result.message_id) : undefined,
      fileId: anim.file_id,
      fileUniqueId: anim.file_unique_id || '',
      width: anim.width ?? null,
      height: anim.height ?? null,
      fileSize: anim.file_size ?? file.buffer.length,
      mimeType: anim.mime_type || file.mimeType || 'image/gif',
      mediaType: 'animation',
    };
  }
  // Telegram occasionally classifies small/static GIFs under document
  if (resp.result.document?.file_id) {
    return {
      ok: true,
      messageId: resp.result.message_id !== undefined ? String(resp.result.message_id) : undefined,
      fileId: resp.result.document.file_id,
      fileUniqueId: resp.result.document.file_unique_id || '',
      fileSize: resp.result.document.file_size ?? file.buffer.length,
      mimeType: resp.result.document.mime_type || file.mimeType || 'image/gif',
      mediaType: 'animation',
    };
  }
  return {
    ok: false,
    errorCode: 'MISSING_FILE_ID',
    internalError: 'Telegram sendAnimation javobida file_id topilmadi.',
  };
}

/**
 * Uploads an allowed binary media file (e.g. WebP fallback or document) via sendDocument and
 * extracts file_id / file_unique_id strictly from message.document.
 */
export async function telegramSendDocumentForStorage(
  botToken: string,
  channelId: string,
  file: TelegramBinaryImageInput,
  options: { caption?: string; disableNotification?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<TelegramStorageUploadResult> {
  const fd = new FormData();
  fd.append('chat_id', channelId);
  if (options.disableNotification !== false) {
    fd.append('disable_notification', 'true');
  }
  if (options.caption) {
    fd.append('caption', options.caption.slice(0, 1024));
  }
  const bytes = new Uint8Array(file.buffer);
  const blob = new Blob([bytes], { type: file.mimeType || 'application/octet-stream' });
  fd.append('document', blob, file.fileName || 'file.bin');

  const resp = await telegramMultipartRequestDetailed<{
    message_id?: number;
    document?: { file_id?: string; file_unique_id?: string; file_size?: number; mime_type?: string };
  }>(botToken, 'sendDocument', fd, options.fetchImpl);

  if (!resp.ok || !resp.result) {
    const code = resp.networkError
      ? 'TELEGRAM_API_ERROR'
      : classifyStorageUploadError(resp.description, resp.status);
    return {
      ok: false,
      errorCode: code,
      internalError: scrubBotToken(resp.description || 'sendDocument xatosi', botToken),
    };
  }

  const doc = resp.result.document;
  if (doc?.file_id) {
    return {
      ok: true,
      messageId: resp.result.message_id !== undefined ? String(resp.result.message_id) : undefined,
      fileId: doc.file_id,
      fileUniqueId: doc.file_unique_id || '',
      fileSize: doc.file_size ?? file.buffer.length,
      mimeType: doc.mime_type || file.mimeType || 'image/webp',
      mediaType: 'document',
    };
  }
  return {
    ok: false,
    errorCode: 'MISSING_FILE_ID',
    internalError: 'Telegram sendDocument javobida file_id topilmadi.',
  };
}



