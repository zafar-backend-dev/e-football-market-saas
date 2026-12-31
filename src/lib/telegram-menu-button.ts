import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { telegramBots, tenants, webhookLogs } from '../db/schema.ts';
import { decryptSecret } from './crypto.ts';
import { getPublicBaseUrl, isPreviewOnlyHost } from './config-store.ts';
import {
  DEFAULT_MENU_BUTTON_TEXT,
  isValidBotTokenFormat,
  telegramGetChatMenuButton,
  telegramSetChatMenuButton,
  type TelegramFetchFn,
  type TelegramMenuButtonResult,
} from './telegram.ts';

export type MenuButtonStatus = 'NOT_CONFIGURED' | 'CONFIGURED' | 'OUTDATED' | 'ERROR';

export interface MenuButtonSyncResult {
  ok: boolean;
  botId: number;
  tenantId: number;
  status: MenuButtonStatus;
  type: 'web_app';
  text: string;
  webAppUrl: string;
  configVersion: number;
  error: string | null;
  skipped?: boolean;
}

export interface MenuButtonSyncOptions {
  explicitWebAppUrl?: string | null;
  explicitText?: string | null;
  reqBase?: string;
  chatId?: string | number;
  fetchImpl?: TelegramFetchFn;
  maxRetries?: number;
  writeLog?: boolean;
}

const MAX_DEFAULT_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 350;
const START_CHECK_COOLDOWN_MS = 60_000; // Per-bot cooldown to avoid Telegram API limit spikes on /start
const PER_BOT_MIN_GAP_MS = 1_500; // Lightweight per-bot rate limit guard

const lastStartCheckByBot = new Map<number, number>();
const lastApiCallByBot = new Map<number, number>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function scrubToken(message: string, token: string): string {
  if (!message) return '';
  let out = message;
  if (token) out = out.split(token).join('[TOKEN_YASHIRILDI]');
  out = out.replace(/\d{6,}:[A-Za-z0-9_-]{25,}/g, '[TOKEN_YASHIRILDI]');
  return out.slice(0, 500);
}

function isForbiddenAdminPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return (
    lower.startsWith('/super-admin') ||
    lower.startsWith('/admin') ||
    lower.startsWith('/login') ||
    lower.startsWith('/setup')
  );
}

function resolveTenantWebAppUrl(params: {
  tenantSlug: string;
  existingWebAppUrl?: string | null;
  explicitWebAppUrl?: string | null;
  reqBase?: string;
}): string {
  const explicit = params.explicitWebAppUrl?.trim() || '';
  if (explicit) return explicit;

  const existing = params.existingWebAppUrl?.trim() || '';
  if (existing) return existing;

  const configuredBase = getPublicBaseUrl();
  if (configuredBase && !isPreviewOnlyHost(configuredBase)) {
    return `${configuredBase.replace(/\/+$/, '')}/webapp/${params.tenantSlug}`;
  }
  if (params.reqBase && !isPreviewOnlyHost(params.reqBase)) {
    return `${params.reqBase.replace(/\/+$/, '')}/webapp/${params.tenantSlug}`;
  }
  return '';
}

function validateMenuButtonWebAppUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'User WebApp URL DB da belgilanmagan. Tizim sozlamalarida asosiy HTTPS domenni kiriting.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'WebApp URL formati noto‘g‘ri.' };
  }
  if (isForbiddenAdminPath(parsed.pathname)) {
    return {
      ok: false,
      error:
        'Xavfsizlik: Telegram Menu Button faqat User WebApp sahifasiga olib borishi kerak (admin panel URLlari taqiqlangan).',
    };
  }
  const normalized = parsed.toString().replace(/\/+$/, '');
  if (parsed.protocol !== 'https:' || isPreviewOnlyHost(normalized)) {
    return {
      ok: false,
      error:
        'Telegram Menu Button uchun haqiqiy HTTPS domen (ais-dev/localhost emas) kerak. Ilovani Publish qiling yoki public HTTPS domenni sozlang.',
    };
  }
  return { ok: true, url: normalized };
}

async function callWithRetryAndRateLimit(
  botId: number,
  token: string,
  fn: () => Promise<TelegramMenuButtonResult>,
  maxRetries = MAX_DEFAULT_RETRIES,
): Promise<TelegramMenuButtonResult> {
  const now = Date.now();
  const prev = lastApiCallByBot.get(botId) || 0;
  const elapsed = now - prev;
  if (elapsed < PER_BOT_MIN_GAP_MS) {
    await sleep(PER_BOT_MIN_GAP_MS - elapsed);
  }

  let lastRes: TelegramMenuButtonResult = { ok: false, error: 'Telegram API chaqirilmadi.' };
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    lastApiCallByBot.set(botId, Date.now());
    try {
      lastRes = await fn();
    } catch (err) {
      lastRes = {
        ok: false,
        error: scrubToken(err instanceof Error ? err.message : 'Telegram API xatosi', token),
      };
    }
    if (lastRes.ok) return lastRes;

    const msgLower = (lastRes.error || '').toLowerCase();
    // Do not retry permanent validation/auth errors
    if (
      msgLower.includes('unauthorized') ||
      msgLower.includes('forbidden') ||
      msgLower.includes('bad request') ||
      msgLower.includes('https://')
    ) {
      return { ...lastRes, error: scrubToken(lastRes.error || '', token) };
    }
    if (attempt < maxRetries) {
      await sleep(RETRY_BASE_DELAY_MS * Math.pow(2, attempt));
    }
  }
  return { ...lastRes, error: scrubToken(lastRes.error || 'Menu Button xatosi', token) };
}

async function logMenuButtonEvent(params: {
  tenantId: number;
  botId: number;
  eventType: string;
  ok: boolean;
  summary: string;
  error?: string | null;
}) {
  try {
    await db.insert(webhookLogs).values({
      tenantId: params.tenantId,
      botId: params.botId,
      eventType: params.eventType,
      statusCode: params.ok ? 200 : 422,
      payloadSummary: params.summary.slice(0, 280),
      error: params.error ? params.error.slice(0, 400) : null,
    });
  } catch {
    // Non-fatal logging failure
  }
}

async function loadBotAndTenant(botId: number) {
  const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.id, botId)).limit(1);
  if (!bot) return null;
  const [tenant] = await db
    .select({ id: tenants.id, slug: tenants.slug, name: tenants.name, status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, bot.tenantId))
    .limit(1);
  if (!tenant) return null;
  return { bot, tenant };
}

export const TelegramMenuButtonService = {
  /**
   * Read-only non-secret status projection from DB.
   */
  async getMenuButtonStatus(botId: number) {
    const row = await loadBotAndTenant(botId);
    if (!row) return null;
    const { bot, tenant } = row;
    return {
      botId: bot.id,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      botUsername: bot.botUsername,
      webappUrl: bot.webappUrl || '',
      menuButtonType: bot.menuButtonType || 'web_app',
      menuButtonText: DEFAULT_MENU_BUTTON_TEXT,
      configuredText: bot.menuButtonText || DEFAULT_MENU_BUTTON_TEXT,
      menuButtonStatus: (bot.menuButtonStatus as MenuButtonStatus) || 'NOT_CONFIGURED',
      menuButtonActive: bot.menuButtonActive,
      menuButtonSyncedAt: bot.menuButtonSyncedAt,
      menuButtonError: bot.menuButtonError,
      menuButtonConfigVersion: bot.menuButtonConfigVersion ?? 1,
    };
  },

  /**
   * Mark a bot's Menu Button config as OUTDATED when webapp_url or text changes.
   */
  async markOutdatedIfChanged(botId: number, nextWebAppUrl: string, nextText = DEFAULT_MENU_BUTTON_TEXT): Promise<boolean> {
    const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.id, botId)).limit(1);
    if (!bot) return false;
    const cleanUrl = nextWebAppUrl.trim().replace(/\/+$/, '');
    const cleanText = (nextText || DEFAULT_MENU_BUTTON_TEXT).trim().slice(0, 64) || DEFAULT_MENU_BUTTON_TEXT;
    const changed = (bot.webappUrl || '').replace(/\/+$/, '') !== cleanUrl || (bot.menuButtonText || '') !== cleanText;
    if (!changed) return false;

    await db
      .update(telegramBots)
      .set({
        webappUrl: cleanUrl || bot.webappUrl,
        menuButtonText: cleanText,
        menuButtonStatus: 'OUTDATED',
        menuButtonActive: false,
        menuButtonConfigVersion: (bot.menuButtonConfigVersion ?? 1) + 1,
        updatedAt: new Date(),
      })
      .where(eq(telegramBots.id, bot.id));
    return true;
  },

  /**
   * Core synchronized setter for both global (default) and per-chat Menu Button.
   */
  async syncMenuButton(botId: number, options: MenuButtonSyncOptions = {}): Promise<MenuButtonSyncResult> {
    const pair = await loadBotAndTenant(botId);
    if (!pair) {
      return {
        ok: false,
        botId,
        tenantId: 0,
        status: 'ERROR',
        type: 'web_app',
        text: DEFAULT_MENU_BUTTON_TEXT,
        webAppUrl: '',
        configVersion: 1,
        error: 'Bot yoki tenant topilmadi.',
      };
    }

    const { bot, tenant } = pair;
    // Always enforce exact "Ilovani ochish" label per product specification
    const menuText = (options.explicitText || DEFAULT_MENU_BUTTON_TEXT).trim().slice(0, 64) || DEFAULT_MENU_BUTTON_TEXT;
    const candidateUrl = resolveTenantWebAppUrl({
      tenantSlug: tenant.slug,
      existingWebAppUrl: bot.webappUrl,
      explicitWebAppUrl: options.explicitWebAppUrl,
      reqBase: options.reqBase,
    });

    const isUrlChanged =
      Boolean(candidateUrl) &&
      candidateUrl.replace(/\/+$/, '') !== (bot.webappUrl || '').replace(/\/+$/, '');
    const nextConfigVersion = isUrlChanged
      ? (bot.menuButtonConfigVersion ?? 1) + 1
      : (bot.menuButtonConfigVersion ?? 1);

    const urlCheck = validateMenuButtonWebAppUrl(candidateUrl);
    if (!urlCheck.ok) {
      await db
        .update(telegramBots)
        .set({
          webappUrl: candidateUrl.startsWith('http') ? candidateUrl.replace(/\/+$/, '') : bot.webappUrl,
          menuButtonType: 'web_app',
          menuButtonText: menuText,
          menuButtonStatus: 'ERROR',
          menuButtonActive: false,
          menuButtonError: urlCheck.error,
          menuButtonConfigVersion: nextConfigVersion,
          updatedAt: new Date(),
        })
        .where(eq(telegramBots.id, bot.id));

      if (options.writeLog !== false) {
        await logMenuButtonEvent({
          tenantId: tenant.id,
          botId: bot.id,
          eventType: 'setChatMenuButton',
          ok: false,
          summary: `Menu Button o‘rnatilmadi (@${bot.botUsername}): ${urlCheck.error}`,
          error: urlCheck.error,
        });
      }

      return {
        ok: false,
        botId: bot.id,
        tenantId: tenant.id,
        status: 'ERROR',
        type: 'web_app',
        text: menuText,
        webAppUrl: candidateUrl,
        configVersion: nextConfigVersion,
        error: urlCheck.error,
      };
    }

    let token = '';
    try {
      token = decryptSecret(bot.encryptedToken);
    } catch {
      const errMsg = 'Bot tokeni shifrdan chiqarilmadi.';
      await db
        .update(telegramBots)
        .set({
          menuButtonStatus: 'ERROR',
          menuButtonActive: false,
          menuButtonError: errMsg,
          updatedAt: new Date(),
        })
        .where(eq(telegramBots.id, bot.id));
      return {
        ok: false,
        botId: bot.id,
        tenantId: tenant.id,
        status: 'ERROR',
        type: 'web_app',
        text: menuText,
        webAppUrl: urlCheck.url,
        configVersion: nextConfigVersion,
        error: errMsg,
      };
    }

    if (!isValidBotTokenFormat(token)) {
      const errMsg = 'Bot tokeni haqiqiy Telegram tokeni emas.';
      await db
        .update(telegramBots)
        .set({
          webappUrl: urlCheck.url,
          menuButtonType: 'web_app',
          menuButtonText: menuText,
          menuButtonStatus: 'ERROR',
          menuButtonActive: false,
          menuButtonError: errMsg,
          menuButtonConfigVersion: nextConfigVersion,
          updatedAt: new Date(),
        })
        .where(eq(telegramBots.id, bot.id));
      return {
        ok: false,
        botId: bot.id,
        tenantId: tenant.id,
        status: 'ERROR',
        type: 'web_app',
        text: menuText,
        webAppUrl: urlCheck.url,
        configVersion: nextConfigVersion,
        error: errMsg,
      };
    }

    // Strict tenant isolation safety check: reject URLs explicitly targeting a different tenant slug
    try {
      const u = new URL(urlCheck.url);
      const match = u.pathname.match(/^\/webapp\/([^/]+)/i);
      if (match && match[1] && match[1] !== tenant.slug) {
        const errMsg = 'Xavfsizlik: boshqa tenantning WebApp URL manzilini ushbu botga o‘rnatish taqiqlangan.';
        await db
          .update(telegramBots)
          .set({
            menuButtonStatus: 'ERROR',
            menuButtonActive: false,
            menuButtonError: errMsg,
            updatedAt: new Date(),
          })
          .where(eq(telegramBots.id, bot.id));
        return {
          ok: false,
          botId: bot.id,
          tenantId: tenant.id,
          status: 'ERROR',
          type: 'web_app',
          text: menuText,
          webAppUrl: urlCheck.url,
          configVersion: nextConfigVersion,
          error: errMsg,
        };
      }
    } catch {
      // Already validated above
    }

    const res = await callWithRetryAndRateLimit(
      bot.id,
      token,
      () =>
        telegramSetChatMenuButton(token, urlCheck.url, menuText, {
          chatId: options.chatId,
          fetchImpl: options.fetchImpl,
        }),
      options.maxRetries ?? MAX_DEFAULT_RETRIES,
    );

    const now = new Date();
    const safeError = res.ok ? null : scrubToken(res.error || 'setChatMenuButton xatosi', token);
    const nextStatus: MenuButtonStatus = res.ok ? 'CONFIGURED' : 'ERROR';

    await db
      .update(telegramBots)
      .set({
        webappUrl: urlCheck.url,
        menuButtonType: 'web_app',
        menuButtonText: menuText,
        menuButtonStatus: nextStatus,
        menuButtonActive: res.ok,
        menuButtonSyncedAt: res.ok ? now : bot.menuButtonSyncedAt,
        menuButtonError: safeError,
        menuButtonConfigVersion: nextConfigVersion,
        updatedAt: now,
      })
      .where(eq(telegramBots.id, bot.id));

    if (options.writeLog !== false) {
      const scope = options.chatId !== undefined && options.chatId !== '' ? `chat=${options.chatId}` : 'default';
      await logMenuButtonEvent({
        tenantId: tenant.id,
        botId: bot.id,
        eventType: 'setChatMenuButton',
        ok: res.ok,
        summary: res.ok
          ? `Menu Button o‘rnatildi (${scope}): "${menuText}" → ${urlCheck.url}`
          : `Menu Button xatosi (${scope}): ${safeError}`,
        error: safeError,
      });
    }

    return {
      ok: res.ok,
      botId: bot.id,
      tenantId: tenant.id,
      status: nextStatus,
      type: 'web_app',
      text: menuText,
      webAppUrl: urlCheck.url,
      configVersion: nextConfigVersion,
      error: safeError,
    };
  },

  /**
   * Sets global (default) Menu Button for all private chats of a bot (chat_id omitted).
   */
  async setDefaultMenuButton(botId: number, options: Omit<MenuButtonSyncOptions, 'chatId'> = {}) {
    return this.syncMenuButton(botId, { ...options, chatId: undefined });
  },

  /**
   * Sets chat-specific Menu Button override (e.g., healing a stale per-chat override).
   */
  async setChatMenuButton(
    botId: number,
    chatId: string | number,
    options: Omit<MenuButtonSyncOptions, 'chatId'> = {},
  ) {
    return this.syncMenuButton(botId, { ...options, chatId });
  },

  /**
   * Verifies live Telegram Menu Button via getChatMenuButton and compares with expected DB config.
   */
  async verifyMenuButton(botId: number, options: { chatId?: string | number; fetchImpl?: TelegramFetchFn } = {}) {
    const pair = await loadBotAndTenant(botId);
    if (!pair) {
      return {
        ok: false,
        inSync: false,
        menuButton: { ok: false, error: 'Bot topilmadi.' } as TelegramMenuButtonResult,
        message: 'Bot topilmadi.',
      };
    }
    const { bot, tenant } = pair;
    let token = '';
    try {
      token = decryptSecret(bot.encryptedToken);
    } catch {
      return {
        ok: false,
        inSync: false,
        menuButton: { ok: false, error: 'Bot tokeni shifrdan chiqarilmadi.' } as TelegramMenuButtonResult,
        message: 'Bot tokeni shifrdan chiqarilmadi.',
      };
    }
    if (!isValidBotTokenFormat(token)) {
      return {
        ok: false,
        inSync: false,
        menuButton: { ok: false, error: 'Haqiqiy Telegram token ulanmagan.' } as TelegramMenuButtonResult,
        message: 'Haqiqiy Telegram token ulanmagan.',
      };
    }

    const info = await callWithRetryAndRateLimit(
      bot.id,
      token,
      () =>
        telegramGetChatMenuButton(token, {
          chatId: options.chatId,
          fetchImpl: options.fetchImpl,
        }),
      1,
    );

    const expectedUrl = (
      bot.webappUrl ||
      resolveTenantWebAppUrl({ tenantSlug: tenant.slug })
    ).replace(/\/+$/, '');
    const expectedText = bot.menuButtonText || DEFAULT_MENU_BUTTON_TEXT;
    const actualUrl = (info.webAppUrl || '').replace(/\/+$/, '');
    const isWebApp = info.ok && info.type === 'web_app' && Boolean(actualUrl);
    const inSync =
      isWebApp &&
      info.text === expectedText &&
      (!expectedUrl || actualUrl === expectedUrl);

    const nextStatus: MenuButtonStatus = !info.ok
      ? 'ERROR'
      : inSync
        ? 'CONFIGURED'
        : isWebApp
          ? 'OUTDATED'
          : 'NOT_CONFIGURED';

    const errMsg = !info.ok
      ? scrubToken(info.error || 'getChatMenuButton xatosi', token)
      : inSync
        ? null
        : isWebApp
          ? `Telegram sozlamasi DB dan farq qiladi (kutilgan: «${expectedText}» → ${expectedUrl}, amalda: «${info.text}» → ${actualUrl}).`
          : 'Telegram da Web App Menu Button o‘rnatilmagan.';

    await db
      .update(telegramBots)
      .set({
        menuButtonStatus: nextStatus,
        menuButtonActive: inSync,
        menuButtonSyncedAt: inSync ? new Date() : bot.menuButtonSyncedAt,
        menuButtonError: errMsg,
        updatedAt: new Date(),
      })
      .where(eq(telegramBots.id, bot.id));

    return {
      ok: inSync,
      inSync,
      status: nextStatus,
      expected: { type: 'web_app', text: expectedText, webAppUrl: expectedUrl },
      menuButton: info,
      message: inSync
        ? `Faol va mos: «${info.text}» → ${actualUrl}`
        : errMsg || `Hozirgi turi: ${info.type || 'default'} (Web App o‘rnatilmagan).`,
    };
  },

  /**
   * Called safely on /start: checks DB status and avoids redundant Telegram API calls
   * via a lightweight per-bot cooldown. If missing/outdated/error, re-syncs default Menu Button.
   */
  async ensureMenuButtonOnStart(
    botId: number,
    chatId: string | number,
    options: { reqBase?: string; fetchImpl?: TelegramFetchFn; force?: boolean } = {},
  ): Promise<{ checked: boolean; synced: boolean; status: MenuButtonStatus; error: string | null }> {
    const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.id, botId)).limit(1);
    if (!bot) {
      return { checked: false, synced: false, status: 'ERROR', error: 'Bot topilmadi.' };
    }

    const now = Date.now();
    const lastCheck = lastStartCheckByBot.get(botId) || 0;
    const isHealthy = bot.menuButtonStatus === 'CONFIGURED' && bot.menuButtonActive && Boolean(bot.webappUrl);

    if (!options.force && isHealthy && now - lastCheck < START_CHECK_COOLDOWN_MS) {
      return { checked: true, synced: false, status: 'CONFIGURED', error: null };
    }
    lastStartCheckByBot.set(botId, now);

    // If DB says missing/outdated/error (or force), sync immediately
    if (!isHealthy || options.force) {
      const defRes = await this.setDefaultMenuButton(botId, {
        reqBase: options.reqBase,
        fetchImpl: options.fetchImpl,
      });
      if (defRes.ok && chatId !== undefined && chatId !== '') {
        // Also refresh chat-specific button to heal any stale override for this user
        await this.setChatMenuButton(botId, chatId, {
          reqBase: options.reqBase,
          fetchImpl: options.fetchImpl,
          writeLog: false,
        }).catch(() => {});
      }
      return { checked: true, synced: true, status: defRes.status, error: defRes.error };
    }

    // Periodic live drift check via getChatMenuButton
    const ver = await this.verifyMenuButton(botId, { fetchImpl: options.fetchImpl });
    if (!ver.inSync) {
      const defRes = await this.setDefaultMenuButton(botId, {
        reqBase: options.reqBase,
        fetchImpl: options.fetchImpl,
      });
      if (defRes.ok && chatId !== undefined && chatId !== '') {
        await this.setChatMenuButton(botId, chatId, {
          reqBase: options.reqBase,
          fetchImpl: options.fetchImpl,
          writeLog: false,
        }).catch(() => {});
      }
      return { checked: true, synced: true, status: defRes.status, error: defRes.error };
    }

    return { checked: true, synced: false, status: 'CONFIGURED', error: null };
  },

  /**
   * Startup sync: iterates all ACTIVE bots independently so a single bot error never blocks others.
   */
  async syncAllActiveBots(options: { fetchImpl?: TelegramFetchFn } = {}): Promise<{
    total: number;
    succeeded: number;
    failed: number;
    results: MenuButtonSyncResult[];
  }> {
    const activeBots = await db
      .select({ id: telegramBots.id, botUsername: telegramBots.botUsername })
      .from(telegramBots)
      .where(eq(telegramBots.status, 'ACTIVE'));

    const results: MenuButtonSyncResult[] = [];
    let succeeded = 0;
    let failed = 0;

    for (const bot of activeBots) {
      try {
        const res = await this.setDefaultMenuButton(bot.id, {
          fetchImpl: options.fetchImpl,
          maxRetries: 1,
        });
        results.push(res);
        if (res.ok) {
          succeeded++;
          console.log(`[MenuButton] Synced @${bot.botUsername} → ${res.webAppUrl}`);
        } else {
          failed++;
          console.warn(`[MenuButton] Skipped/failed @${bot.botUsername}: ${res.error}`);
        }
      } catch (err) {
        failed++;
        const msg = err instanceof Error ? err.message : 'Unknown error';
        console.warn(`[MenuButton] Isolated error for @${bot.botUsername}: ${msg}`);
        results.push({
          ok: false,
          botId: bot.id,
          tenantId: 0,
          status: 'ERROR',
          type: 'web_app',
          text: DEFAULT_MENU_BUTTON_TEXT,
          webAppUrl: '',
          configVersion: 1,
          error: msg,
        });
      }
    }

    return { total: activeBots.length, succeeded, failed, results };
  },
};
