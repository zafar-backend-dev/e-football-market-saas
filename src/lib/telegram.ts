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
  errorCode?: 'TELEGRAM_API_ERROR' | 'BOT_NOT_IN_CHANNEL' | 'NO_POST_PERMISSION' | 'INVALID_CHANNEL_ID';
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

export interface DynamicListingPostInput {
  listingCode: string;
  type: string;
  title: string;
  priceUzs: number;
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
  googleLinked: boolean;
  gameCenterLinked: boolean;
  teamStrength?: number | null;
  description?: string | null;
  footerText?: string | null;
  botUsername: string;
  guarantors: DynamicGuarantorItem[];
}

export function isValidBotTokenFormat(token: string): boolean {
  return /^\d{6,15}:[A-Za-z0-9_-]{30,50}$/.test(token.trim());
}

export function isValidChannelIdFormat(channelId: string): boolean {
  return /^-100\d{6,16}$/.test(channelId.trim());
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

export function buildDynamicListingPostHtml(input: DynamicListingPostInput & { ownerUsername?: string | null }): string {
  const headerType = input.type === 'BUY' ? 'SOTIB OLINADI' : 'SOTILADI';
  const priceLine = input.exchangeOnly
    ? 'Faqat obmen'
    : `${Math.max(0, Number(input.priceUzs) || 0).toLocaleString('uz-UZ')} so‘m`;
  const cleanBot = stripLeadingAt(input.botUsername || '');
  const cleanOwner = stripLeadingAt(input.ownerUsername || '');

  const lines: string[] = [
    `<b>${headerType} · #${escapeHtml(input.listingCode)}</b>`,
    `<b>${escapeHtml(input.title)}</b>`,
    '',
    `<b>Narxi:</b> ${escapeHtml(priceLine)}`,
    `<b>Google:</b> ${input.googleLinked ? 'Ulangan' : 'Ulanmagan'}`,
    `<b>Game Center:</b> ${input.gameCenterLinked ? 'Ulangan' : 'Ulanmagan'}`,
    `<b>Obmen:</b> ${input.exchangeAllowed || input.exchangeOnly ? 'Mavjud' : 'Yo‘q'}`,
  ];

  if (input.teamStrength && input.teamStrength > 0) {
    lines.push(`<b>Jamoa kuchi:</b> ${escapeHtml(String(input.teamStrength))}`);
  }

  const desc = (input.description || '').trim();
  if (desc) {
    lines.push('', escapeHtml(desc.slice(0, 380)));
  }

  if (cleanOwner) {
    lines.push('', `<b>E’lon egasi:</b> <a href="https://t.me/${escapeHtml(cleanOwner)}">@${escapeHtml(cleanOwner)}</a>`);
  }

  const activeGuarantors = input.guarantors.filter((g) => Boolean(stripLeadingAt(g.telegramUsername)));
  if (activeGuarantors.length > 0) {
    lines.push('', '<b>Rasmiy garant adminlar:</b>');
    for (const g of activeGuarantors) {
      const handle = `@${stripLeadingAt(g.telegramUsername)}`;
      const url = buildTelegramProfileUrl(handle, g.profileUrl);
      const label = escapeHtml(g.name.trim() || handle);
      if (url) {
        lines.push(`• <a href="${escapeHtml(url)}">${label}</a> (${escapeHtml(handle)})`);
      } else {
        lines.push(`• ${label} (${escapeHtml(handle)})`);
      }
    }
  } else {
    lines.push('', '<i>Garant adminlar mavjud emas.</i>');
  }

  const footer = (input.footerText || '').trim();
  if (footer) {
    lines.push('', `<i>${escapeHtml(footer)}</i>`);
  }

  if (cleanBot) {
    lines.push('', `E’lon joylash: <a href="https://t.me/${escapeHtml(cleanBot)}">@${escapeHtml(cleanBot)}</a>`);
  }

  return lines.join('\n');
}

function classifyTelegramError(description?: string): TelegramPostResult['errorCode'] {
  const lower = (description || '').toLowerCase();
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

export async function telegramSendMessage(
  botToken: string,
  chatId: string,
  text: string,
  replyMarkup?: Record<string, unknown>,
  fetchImpl?: TelegramFetchFn,
): Promise<TelegramPostResult> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (replyMarkup) payload['reply_markup'] = replyMarkup;
  const resp = await telegramRequest<{ message_id: number }>(
    botToken,
    'sendMessage',
    payload,
    fetchImpl,
  );
  if (!resp.ok || !resp.result) {
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    return {
      ok: false,
      errorCode: code,
      error: mapPostErrorToUzbek(code, resp.description),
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
  // Only call sendPhoto when we have a public HTTP(S) photo URL; otherwise send formatted HTML text.
  if (photoUrl && isPublicHttpImageUrl(photoUrl) && caption.length <= 1024) {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      photo: photoUrl.trim(),
      caption,
      parse_mode: 'HTML',
    };
    if (replyMarkup) payload['reply_markup'] = replyMarkup;
    const resp = await telegramRequest<{ message_id: number }>(
      botToken,
      'sendPhoto',
      payload,
      fetchImpl,
    );
    if (resp.ok && resp.result) {
      return { ok: true, messageId: String(resp.result.message_id) };
    }
    // If photo download/format failed on Telegram side (not auth/rights), fall back to sendMessage
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    if (code === 'BOT_NOT_IN_CHANNEL' || code === 'NO_POST_PERMISSION' || code === 'INVALID_CHANNEL_ID') {
      return {
        ok: false,
        errorCode: code,
        error: mapPostErrorToUzbek(code, resp.description),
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

function scrubBotToken(text: string, botToken: string): string {
  if (!text) return '';
  let out = text;
  if (botToken) out = out.split(botToken).join('[REDACTED]');
  return out.replace(/\d{6,}:[A-Za-z0-9_-]{25,}/g, '[REDACTED]');
}

function truncateTelegramCaptionHtml(html: string, maxLen = 1024): string {
  if (html.length <= maxLen) return html;
  const plain = html.replace(/<[^>]+>/g, '');
  if (plain.length <= maxLen - 3) return escapeHtml(plain).slice(0, maxLen);
  return `${escapeHtml(plain.slice(0, maxLen - 20))}...`;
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
  const safeCaption = truncateTelegramCaptionHtml(caption, 1024);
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

  const resp = await telegramMultipartRequest<{ message_id: number }>(
    botToken,
    'sendPhoto',
    fd,
    fetchImpl,
  );
  if (!resp.ok || !resp.result) {
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    return {
      ok: false,
      errorCode: code,
      error: scrubBotToken(mapPostErrorToUzbek(code, resp.description), botToken),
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
  const safeCaption = truncateTelegramCaptionHtml(caption, 1024);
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

  const resp = await telegramMultipartRequest<Array<{ message_id: number }>>(
    botToken,
    'sendMediaGroup',
    fd,
    fetchImpl,
    25_000,
  );
  if (!resp.ok || !Array.isArray(resp.result) || resp.result.length === 0) {
    const code = resp.networkError ? 'TELEGRAM_API_ERROR' : classifyTelegramError(resp.description);
    return {
      ok: false,
      errorCode: code,
      error: scrubBotToken(mapPostErrorToUzbek(code, resp.description), botToken),
    };
  }
  const messageIds = resp.result.map((m) => String(m.message_id));
  return {
    ok: true,
    messageId: messageIds[0],
    messageIds,
  };
}
