import crypto from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { listingImages, mediaAssets, telegramBots } from '../db/schema.ts';
import { getFreshMediaStorageBotToken, getFreshMediaStorageChannelId } from './config-store.ts';
import { decryptSecret } from './crypto.ts';
import {
  type AllowedImageMime,
  MAX_LISTING_IMAGE_BYTES,
  validateImageBuffer,
} from './image-storage.ts';
import {
  isValidBotTokenFormat,
  isValidChannelIdFormat,
  scrubBotToken,
  telegramDownloadFile,
  telegramGetFile,
  telegramSendAnimationForStorage,
  telegramSendDocumentForStorage,
  telegramSendPhotoForStorage,
  type TelegramFetchFn,
  type TelegramStorageErrorCode,
} from './telegram.ts';

export const STORAGE_CHANNEL_USER_ERROR =
  'Media saqlash kanali sozlanmagan yoki bot kanalda admin emas';

export type MediaTypeKind = 'photo' | 'animation' | 'document';

export class MediaServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly userMessage: string;
  readonly internalReason: string;

  constructor(params: {
    statusCode: number;
    code: string;
    userMessage: string;
    internalReason?: string;
  }) {
    super(params.userMessage);
    this.name = 'MediaServiceError';
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.userMessage = params.userMessage;
    this.internalReason = params.internalReason || params.userMessage;
  }
}

export interface StoredMediaAssetResult {
  id: string;
  url: string;
  telegramFileId: string | null;
  telegramFileUniqueId: string | null;
  mimeType: AllowedImageMime;
  fileName: string;
  fileSize: number;
  width: number | null;
  height: number | null;
  mediaType: MediaTypeKind;
  deduplicated: boolean;
  buffer?: Buffer;
}

export interface MediaBridgeDependencies {
  getStorageChannelId?: () => Promise<string>;
  getStorageBotToken?: () => Promise<string>;
  getOwnerTenantBotToken?: () => Promise<string | null>;
  getFile?: typeof telegramGetFile;
  downloadFile?: typeof telegramDownloadFile;
  sendPhoto?: typeof telegramSendPhotoForStorage;
  sendAnimation?: typeof telegramSendAnimationForStorage;
  sendDocument?: typeof telegramSendDocumentForStorage;
  fetchImpl?: typeof fetch;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): boolean {
  return Boolean(value && UUID_RE.test(value.trim()));
}

export function buildPublicMediaUrl(mediaId: string): string {
  return `/api/v1/media/${mediaId}`;
}

function mapStorageErrorToServiceError(
  errorCode: TelegramStorageErrorCode | undefined,
  internalError: string | undefined,
  botToken: string,
): MediaServiceError {
  const safeReason = scrubBotToken(internalError || errorCode || 'Telegram upload error', botToken);
  if (
    errorCode === 'INVALID_CHANNEL_ID' ||
    errorCode === 'BOT_NOT_IN_CHANNEL' ||
    errorCode === 'NO_POST_PERMISSION'
  ) {
    return new MediaServiceError({
      statusCode: 503,
      code: errorCode,
      userMessage: STORAGE_CHANNEL_USER_ERROR,
      internalReason: safeReason,
    });
  }
  if (errorCode === 'INVALID_TOKEN') {
    return new MediaServiceError({
      statusCode: 502,
      code: 'BOT_TOKEN_INVALID',
      userMessage: 'Bot tokeni noto‘g‘ri yoki bekor qilingan.',
      internalReason: safeReason,
    });
  }
  if (errorCode === 'MISSING_FILE_ID') {
    return new MediaServiceError({
      statusCode: 502,
      code: 'MISSING_FILE_ID',
      userMessage: 'Telegram javobida fayl identifikatori qaytmadi.',
      internalReason: safeReason,
    });
  }
  return new MediaServiceError({
    statusCode: 502,
    code: 'TELEGRAM_API_ERROR',
    userMessage: 'Telegram API vaqtincha ishlamayapti. Birozdan so‘ng qayta urinib ko‘ring.',
    internalReason: safeReason,
  });
}

function mapValidationErrorToServiceError(check: {
  code: string;
  error: string;
}): MediaServiceError {
  if (check.code === 'FILE_TOO_LARGE') {
    return new MediaServiceError({
      statusCode: 413,
      code: check.code,
      userMessage: check.error,
      internalReason: check.error,
    });
  }
  return new MediaServiceError({
    statusCode: 400,
    code: check.code,
    userMessage: check.error,
    internalReason: check.error,
  });
}

function inferMediaTypeFromMime(mimeType: AllowedImageMime, preferred?: MediaTypeKind): MediaTypeKind {
  if (preferred) return preferred;
  if (mimeType === 'image/gif') return 'animation';
  return 'photo';
}

// Compute real SHA-256 over raw binary bytes (never leaks contents)
function computeBinarySha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function resolveBotTokenForMedia(params: {
  tenantId: number;
  botId?: number | null;
}): Promise<{ botId: number; token: string } | null> {
  if (params.botId) {
    const [exactBot] = await db
      .select({ id: telegramBots.id, encryptedToken: telegramBots.encryptedToken, tenantId: telegramBots.tenantId })
      .from(telegramBots)
      .where(and(eq(telegramBots.id, params.botId), eq(telegramBots.tenantId, params.tenantId)))
      .limit(1);
    if (exactBot?.encryptedToken) {
      try {
        const token = decryptSecret(exactBot.encryptedToken);
        if (isValidBotTokenFormat(token)) return { botId: exactBot.id, token };
      } catch {
        // fall through
      }
    }
  }
  const [tenantBot] = await db
    .select({ id: telegramBots.id, encryptedToken: telegramBots.encryptedToken })
    .from(telegramBots)
    .where(eq(telegramBots.tenantId, params.tenantId))
    .limit(1);
  if (!tenantBot?.encryptedToken) return null;
  try {
    const token = decryptSecret(tenantBot.encryptedToken);
    if (isValidBotTokenFormat(token)) return { botId: tenantBot.id, token };
  } catch {
    return null;
  }
  return null;
}

/**
 * Centralized bot token resolution for media bridge uploads:
 * 1) platform.media_storage_bot_token (DB-stored, AES-256-GCM decrypted) if non-empty & valid format
 * 2) Current tenant's bot token fallback if valid format
 * 3) Throws safe MediaServiceError (no token leaked) if neither exists
 */
export async function getMediaStorageBotToken(
  tenantBotToken?: string | null,
  deps?: { getPlatformToken?: () => Promise<string> },
): Promise<{ token: string; source: 'platform' | 'tenant' }> {
  const getPlatformToken = deps?.getPlatformToken ?? getFreshMediaStorageBotToken;
  let platformToken = '';
  try {
    platformToken = (await getPlatformToken()).trim();
  } catch {
    platformToken = '';
  }

  if (platformToken && isValidBotTokenFormat(platformToken)) {
    return { token: platformToken, source: 'platform' };
  }

  const cleanTenantToken = (tenantBotToken || '').trim();
  if (cleanTenantToken && isValidBotTokenFormat(cleanTenantToken)) {
    return { token: cleanTenantToken, source: 'tenant' };
  }

  throw new MediaServiceError({
    statusCode: 503,
    code: 'BOT_TOKEN_NOT_CONFIGURED',
    userMessage: 'Media saqlash bot tokeni sozlanmagan yoki bot tokeni yaroqsiz.',
    internalReason: platformToken
      ? 'platform.media_storage_bot_token format invalid and tenant bot token missing/invalid'
      : 'Neither platform.media_storage_bot_token nor valid tenant bot token is available',
  });
}

/**
 * Pure injectable self-healing helper:
 * 1) Tries platform.media_storage_bot_token first (if configured & valid).
 * 2) If missing OR getFile/download/validation fails, falls back ONCE to the owning tenant's own bot token
 *    (strictly if distinct from platform token) for backward compatibility with pre-centralization media.
 * Never tries other tenants' tokens and scrubs every token from logs.
 */
export async function healMediaBinaryWithTokenFallback(params: {
  mediaLabel: string;
  telegramFileId: string;
  fileName: string;
  getPlatformToken: () => Promise<string>;
  getOwnerTenantToken: () => Promise<string | null>;
  deps?: Pick<MediaBridgeDependencies, 'getFile' | 'downloadFile' | 'fetchImpl'>;
}): Promise<{ buffer: Buffer; mimeType: AllowedImageMime; fileSize: number; usedSource: 'platform' | 'tenant' } | null> {
  const getFileFn = params.deps?.getFile ?? telegramGetFile;
  const downloadFileFn = params.deps?.downloadFile ?? telegramDownloadFile;
  const tgFetchImpl = params.deps?.fetchImpl as unknown as TelegramFetchFn | undefined;

  let platformToken = '';
  try {
    platformToken = (await params.getPlatformToken()).trim();
  } catch {
    platformToken = '';
  }

  const candidates: Array<{ token: string; source: 'platform' | 'tenant' }> = [];
  if (platformToken && isValidBotTokenFormat(platformToken)) {
    candidates.push({ token: platformToken, source: 'platform' });
  }

  const tryCandidate = async (candidate: {
    token: string;
    source: 'platform' | 'tenant';
  }): Promise<{ buffer: Buffer; mimeType: AllowedImageMime; fileSize: number; usedSource: 'platform' | 'tenant' } | null> => {
    try {
      const info = await getFileFn(candidate.token, params.telegramFileId, tgFetchImpl);
      if (!info.ok || !info.filePath) {
        console.error('[MediaService] Self-heal getFile failed', {
          media: params.mediaLabel,
          source: candidate.source,
          error: scrubBotToken(info.error || 'unknown', candidate.token),
        });
        return null;
      }

      const dl = await downloadFileFn(candidate.token, info.filePath, {
        maxBytes: MAX_LISTING_IMAGE_BYTES,
        fetchImpl: params.deps?.fetchImpl,
      });
      if (!dl.ok || !dl.buffer) {
        console.error('[MediaService] Self-heal download failed', {
          media: params.mediaLabel,
          source: candidate.source,
          error: scrubBotToken(dl.error || 'unknown', candidate.token),
        });
        return null;
      }

      const check = validateImageBuffer(dl.buffer, undefined, params.fileName, MAX_LISTING_IMAGE_BYTES);
      if (!check.ok) {
        console.error('[MediaService] Self-heal validation failed', {
          media: params.mediaLabel,
          source: candidate.source,
          error: check.error,
        });
        return null;
      }

      return {
        buffer: check.buffer,
        mimeType: check.mimeType,
        fileSize: check.fileSize,
        usedSource: candidate.source,
      };
    } catch (err) {
      console.error('[MediaService] Self-heal attempt exception', {
        media: params.mediaLabel,
        source: candidate.source,
        error: err instanceof Error ? scrubBotToken(err.message, candidate.token) : 'unknown error',
      });
      return null;
    }
  };

  if (candidates.length > 0) {
    const healed = await tryCandidate(candidates[0]!);
    if (healed) return healed;
  }

  let tenantToken = '';
  try {
    tenantToken = ((await params.getOwnerTenantToken()) || '').trim();
  } catch {
    tenantToken = '';
  }

  if (tenantToken && isValidBotTokenFormat(tenantToken) && tenantToken !== platformToken) {
    return tryCandidate({ token: tenantToken, source: 'tenant' });
  }

  if (candidates.length === 0) {
    console.error('[MediaService] Self-heal skipped: no valid storage or tenant bot token', {
      media: params.mediaLabel,
    });
  }
  return null;
}

// Deduplicated in-flight self-healing registry: prevents parallel Telegram downloads for the same ID
const inFlightHealMap = new Map<string, Promise<Buffer | null>>();

/**
 * Pure helper: validates, uploads to private channel (sendPhoto / sendAnimation / sendDocument),
 * fetches file_path via getFile, downloads real binary bytes, and validates downloaded bytes.
 * Kept injectable for pure Node unit tests without live Telegram credentials.
 */
export async function bridgeUploadThroughTelegramChannel(params: {
  botToken: string;
  storageChannelId: string;
  buffer: Buffer;
  declaredMime?: string;
  fileName?: string;
  deps?: MediaBridgeDependencies;
}): Promise<{
  buffer: Buffer;
  mimeType: AllowedImageMime;
  fileName: string;
  fileSize: number;
  width: number | null;
  height: number | null;
  mediaType: MediaTypeKind;
  telegramFileId: string;
  telegramFileUniqueId: string;
  telegramMessageId: string | null;
  sha256Hash: string;
}> {
  const { botToken, storageChannelId } = params;
  if (!isValidBotTokenFormat(botToken)) {
    throw new MediaServiceError({
      statusCode: 502,
      code: 'BOT_TOKEN_INVALID',
      userMessage: 'Bot tokeni noto‘g‘ri yoki bekor qilingan.',
      internalReason: 'Decrypted tenant bot token failed format check',
    });
  }
  if (!storageChannelId || !isValidChannelIdFormat(storageChannelId)) {
    throw new MediaServiceError({
      statusCode: 503,
      code: 'STORAGE_CHANNEL_NOT_CONFIGURED',
      userMessage: STORAGE_CHANNEL_USER_ERROR,
      internalReason: storageChannelId
        ? `Invalid platform.media_storage_channel_id format: ${storageChannelId}`
        : 'platform.media_storage_channel_id is empty',
    });
  }

  const preCheck = validateImageBuffer(params.buffer, params.declaredMime, params.fileName, MAX_LISTING_IMAGE_BYTES);
  if (!preCheck.ok) {
    throw mapValidationErrorToServiceError(preCheck);
  }

  const sendPhotoFn = params.deps?.sendPhoto ?? telegramSendPhotoForStorage;
  const sendAnimationFn = params.deps?.sendAnimation ?? telegramSendAnimationForStorage;
  const sendDocumentFn = params.deps?.sendDocument ?? telegramSendDocumentForStorage;
  const getFileFn = params.deps?.getFile ?? telegramGetFile;
  const downloadFileFn = params.deps?.downloadFile ?? telegramDownloadFile;
  const fetchImpl = params.deps?.fetchImpl;
  const tgFetchImpl = fetchImpl as unknown as TelegramFetchFn | undefined;

  const uploadFile = {
    buffer: preCheck.buffer,
    mimeType: preCheck.mimeType,
    fileName: preCheck.fileName,
  };

  let tgUpload;
  if (preCheck.mimeType === 'image/gif') {
    tgUpload = await sendAnimationFn(botToken, storageChannelId, uploadFile, {
      disableNotification: true,
      fetchImpl,
    });
  } else if (preCheck.mimeType === 'image/webp') {
    // Telegram sendPhoto accepts WebP on some clients and rejects on others -> safe sendDocument fallback
    tgUpload = await sendPhotoFn(botToken, storageChannelId, uploadFile, {
      disableNotification: true,
      fetchImpl,
    });
    if (!tgUpload.ok && tgUpload.errorCode === 'TELEGRAM_API_ERROR') {
      tgUpload = await sendDocumentFn(botToken, storageChannelId, uploadFile, {
        disableNotification: true,
        fetchImpl,
      });
    }
  } else {
    tgUpload = await sendPhotoFn(botToken, storageChannelId, uploadFile, {
      disableNotification: true,
      fetchImpl,
    });
  }

  if (!tgUpload.ok || !tgUpload.fileId) {
    throw mapStorageErrorToServiceError(tgUpload.errorCode, tgUpload.internalError, botToken);
  }

  const fileInfo = await getFileFn(botToken, tgUpload.fileId, tgFetchImpl);
  if (!fileInfo.ok || !fileInfo.filePath) {
    throw new MediaServiceError({
      statusCode: 502,
      code: 'TELEGRAM_GET_FILE_FAILED',
      userMessage: 'Telegramdan fayl ma’lumotini olib bo‘lmadi.',
      internalReason: scrubBotToken(fileInfo.error || 'getFile failed', botToken),
    });
  }

  const downloaded = await downloadFileFn(botToken, fileInfo.filePath, {
    maxBytes: MAX_LISTING_IMAGE_BYTES,
    fetchImpl,
  });
  if (!downloaded.ok || !downloaded.buffer) {
    throw new MediaServiceError({
      statusCode: 502,
      code: 'TELEGRAM_DOWNLOAD_FAILED',
      userMessage: 'Telegramdan rasm faylini yuklab bo‘lmadi.',
      internalReason: scrubBotToken(downloaded.error || 'file download failed', botToken),
    });
  }

  // Re-validate real binary bytes downloaded back from Telegram
  const postCheck = validateImageBuffer(
    downloaded.buffer,
    undefined,
    preCheck.fileName,
    MAX_LISTING_IMAGE_BYTES,
  );
  if (!postCheck.ok) {
    throw new MediaServiceError({
      statusCode: 502,
      code: 'TELEGRAM_DOWNLOAD_INVALID',
      userMessage: 'Telegramdan yuklab olingan fayl buzilgan yoki noto‘g‘ri formatda.',
      internalReason: postCheck.error,
    });
  }

  return {
    buffer: postCheck.buffer,
    mimeType: postCheck.mimeType,
    fileName: preCheck.fileName,
    fileSize: postCheck.buffer.length,
    width: tgUpload.width ?? null,
    height: tgUpload.height ?? null,
    mediaType: inferMediaTypeFromMime(postCheck.mimeType, tgUpload.mediaType),
    telegramFileId: tgUpload.fileId,
    telegramFileUniqueId: tgUpload.fileUniqueId || '',
    telegramMessageId: tgUpload.messageId ?? null,
    sha256Hash: computeBinarySha256(postCheck.buffer),
  };
}

export const MediaService = {
  /**
   * WebApp Private Channel Bridge upload:
   * file -> validate -> Telegram private channel -> file_id -> getFile -> download -> PostgreSQL BYTEA.
   * Deduplicates identical uploads within the same tenant.
   */
  async uploadViaPrivateChannelBridge(params: {
    tenantId: number;
    botId: number | null;
    botToken?: string | null;
    uploaderUserId?: number | null;
    buffer: Buffer;
    declaredMime?: string;
    fileName?: string;
    deps?: MediaBridgeDependencies;
  }): Promise<StoredMediaAssetResult> {
    const getChannel = params.deps?.getStorageChannelId ?? getFreshMediaStorageChannelId;
    const storageChannelId = (await getChannel()).trim();

    if (!storageChannelId || !isValidChannelIdFormat(storageChannelId)) {
      console.error('[MediaService] Storage channel not configured or invalid', {
        tenantId: params.tenantId,
        hasValue: Boolean(storageChannelId),
      });
      throw new MediaServiceError({
        statusCode: 503,
        code: 'STORAGE_CHANNEL_NOT_CONFIGURED',
        userMessage: STORAGE_CHANNEL_USER_ERROR,
        internalReason: 'platform.media_storage_channel_id missing or invalid',
      });
    }

    // Fast pre-check before touching Telegram
    const preCheck = validateImageBuffer(params.buffer, params.declaredMime, params.fileName, MAX_LISTING_IMAGE_BYTES);
    if (!preCheck.ok) {
      throw mapValidationErrorToServiceError(preCheck);
    }

    // Check tenant-scoped duplicate by raw binary SHA-256 first (avoids unnecessary channel spam!)
    const rawSha = computeBinarySha256(preCheck.buffer);
    const [existingByHash] = await db
      .select({
        id: mediaAssets.id,
        telegramFileId: mediaAssets.telegramFileId,
        telegramFileUniqueId: mediaAssets.telegramFileUniqueId,
        mimeType: mediaAssets.mimeType,
        fileName: mediaAssets.fileName,
        fileSize: mediaAssets.fileSize,
        width: mediaAssets.width,
        height: mediaAssets.height,
        mediaType: mediaAssets.mediaType,
        hasData: sql<boolean>`(${mediaAssets.data} IS NOT NULL AND octet_length(${mediaAssets.data}) > 0)`,
      })
      .from(mediaAssets)
      .where(and(eq(mediaAssets.tenantId, params.tenantId), eq(mediaAssets.sha256Hash, rawSha)))
      .limit(1);

    if (existingByHash && existingByHash.hasData) {
      return {
        id: existingByHash.id,
        url: buildPublicMediaUrl(existingByHash.id),
        telegramFileId: existingByHash.telegramFileId,
        telegramFileUniqueId: existingByHash.telegramFileUniqueId,
        mimeType: (existingByHash.mimeType as AllowedImageMime) || preCheck.mimeType,
        fileName: existingByHash.fileName,
        fileSize: existingByHash.fileSize,
        width: existingByHash.width,
        height: existingByHash.height,
        mediaType: (existingByHash.mediaType as MediaTypeKind) || 'photo',
        deduplicated: true,
      };
    }

    // Resolve ONCE for the entire upload lifecycle: sendPhoto/sendAnimation/sendDocument, getFile, and downloadFile
    // strictly share this exact same bot token (never switch Storage Bot -> Tenant Bot mid-upload).
    const resolvedBot = await getMediaStorageBotToken(params.botToken, {
      getPlatformToken: params.deps?.getStorageBotToken,
    });

    const bridged = await bridgeUploadThroughTelegramChannel({
      botToken: resolvedBot.token,
      storageChannelId,
      buffer: preCheck.buffer,
      declaredMime: preCheck.mimeType,
      fileName: preCheck.fileName,
      deps: params.deps,
    });

    // Check tenant-scoped dedup by telegram_file_unique_id or downloaded SHA-256
    if (bridged.telegramFileUniqueId) {
      const [existingTg] = await db
        .select({
          id: mediaAssets.id,
          telegramFileId: mediaAssets.telegramFileId,
          telegramFileUniqueId: mediaAssets.telegramFileUniqueId,
          mimeType: mediaAssets.mimeType,
          fileName: mediaAssets.fileName,
          fileSize: mediaAssets.fileSize,
          width: mediaAssets.width,
          height: mediaAssets.height,
          mediaType: mediaAssets.mediaType,
          hasData: sql<boolean>`(${mediaAssets.data} IS NOT NULL AND octet_length(${mediaAssets.data}) > 0)`,
        })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.tenantId, params.tenantId),
            eq(mediaAssets.telegramFileUniqueId, bridged.telegramFileUniqueId),
          ),
        )
        .limit(1);

      if (existingTg) {
        if (!existingTg.hasData) {
          await db
            .update(mediaAssets)
            .set({
              data: bridged.buffer,
              fileSize: bridged.fileSize,
              telegramFileId: bridged.telegramFileId,
              updatedAt: new Date(),
            })
            .where(eq(mediaAssets.id, existingTg.id));
        }
        return {
          id: existingTg.id,
          url: buildPublicMediaUrl(existingTg.id),
          telegramFileId: existingTg.telegramFileId || bridged.telegramFileId,
          telegramFileUniqueId: existingTg.telegramFileUniqueId || bridged.telegramFileUniqueId,
          mimeType: (existingTg.mimeType as AllowedImageMime) || bridged.mimeType,
          fileName: existingTg.fileName || bridged.fileName,
          fileSize: bridged.fileSize,
          width: existingTg.width ?? bridged.width,
          height: existingTg.height ?? bridged.height,
          mediaType: (existingTg.mediaType as MediaTypeKind) || bridged.mediaType,
          deduplicated: true,
        };
      }
    }

    const [inserted] = await db
      .insert(mediaAssets)
      .values({
        tenantId: params.tenantId,
        botId: params.botId,
        uploaderUserId: params.uploaderUserId ?? null,
        telegramFileId: bridged.telegramFileId,
        telegramFileUniqueId: bridged.telegramFileUniqueId || null,
        telegramStorageChannelId: storageChannelId,
        telegramMessageId: bridged.telegramMessageId,
        mimeType: bridged.mimeType,
        fileName: bridged.fileName,
        fileSize: bridged.fileSize,
        width: bridged.width,
        height: bridged.height,
        mediaType: bridged.mediaType,
        sha256Hash: bridged.sha256Hash,
        data: bridged.buffer,
        source: 'webapp',
      })
      .returning({
        id: mediaAssets.id,
        telegramFileId: mediaAssets.telegramFileId,
        telegramFileUniqueId: mediaAssets.telegramFileUniqueId,
        mimeType: mediaAssets.mimeType,
        fileName: mediaAssets.fileName,
        fileSize: mediaAssets.fileSize,
        width: mediaAssets.width,
        height: mediaAssets.height,
        mediaType: mediaAssets.mediaType,
      });

    return {
      id: inserted!.id,
      url: buildPublicMediaUrl(inserted!.id),
      telegramFileId: inserted!.telegramFileId,
      telegramFileUniqueId: inserted!.telegramFileUniqueId,
      mimeType: inserted!.mimeType as AllowedImageMime,
      fileName: inserted!.fileName,
      fileSize: inserted!.fileSize,
      width: inserted!.width,
      height: inserted!.height,
      mediaType: inserted!.mediaType as MediaTypeKind,
      deduplicated: false,
    };
  },

  /**
   * Bot incoming photo/animation ingest:
   * telegram file_id -> getFile -> download -> validate magic bytes -> PostgreSQL media_assets.
   */
  async ingestFromTelegramFileId(params: {
    tenantId: number;
    botId: number | null;
    token: string;
    uploaderUserId?: number | null;
    fileId: string;
    fileUniqueId?: string | null;
    width?: number | null;
    height?: number | null;
    mediaType?: MediaTypeKind;
    fileName?: string | null;
    deps?: Pick<MediaBridgeDependencies, 'getFile' | 'downloadFile' | 'fetchImpl'>;
  }): Promise<StoredMediaAssetResult> {
    const cleanFileId = (params.fileId || '').trim();
    const cleanUniqueId = (params.fileUniqueId || '').trim();
    if (!cleanFileId) {
      throw new MediaServiceError({
        statusCode: 400,
        code: 'MISSING_FILE_ID',
        userMessage: 'Telegram file_id bo‘sh.',
      });
    }

    // Check existing tenant-scoped record by telegram_file_unique_id
    if (cleanUniqueId) {
      const [existing] = await db
        .select({
          id: mediaAssets.id,
          telegramFileId: mediaAssets.telegramFileId,
          telegramFileUniqueId: mediaAssets.telegramFileUniqueId,
          mimeType: mediaAssets.mimeType,
          fileName: mediaAssets.fileName,
          fileSize: mediaAssets.fileSize,
          width: mediaAssets.width,
          height: mediaAssets.height,
          mediaType: mediaAssets.mediaType,
          data: mediaAssets.data,
        })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.tenantId, params.tenantId),
            eq(mediaAssets.telegramFileUniqueId, cleanUniqueId),
          ),
        )
        .limit(1);

      if (existing && existing.data && existing.data.length > 0) {
        const buf = Buffer.isBuffer(existing.data) ? existing.data : Buffer.from(existing.data);
        return {
          id: existing.id,
          url: buildPublicMediaUrl(existing.id),
          telegramFileId: existing.telegramFileId || cleanFileId,
          telegramFileUniqueId: existing.telegramFileUniqueId,
          mimeType: (existing.mimeType as AllowedImageMime) || 'image/jpeg',
          fileName: existing.fileName,
          fileSize: buf.length,
          width: existing.width ?? params.width ?? null,
          height: existing.height ?? params.height ?? null,
          mediaType: (existing.mediaType as MediaTypeKind) || params.mediaType || 'photo',
          deduplicated: true,
          buffer: buf,
        };
      }
    }

    const getFileFn = params.deps?.getFile ?? telegramGetFile;
    const downloadFileFn = params.deps?.downloadFile ?? telegramDownloadFile;
    const info = await getFileFn(params.token, cleanFileId, params.deps?.fetchImpl as unknown as TelegramFetchFn | undefined);
    if (!info.ok || !info.filePath) {
      throw new MediaServiceError({
        statusCode: 502,
        code: 'TELEGRAM_GET_FILE_FAILED',
        userMessage: 'Telegramdan rasm ma’lumotini olib bo‘lmadi.',
        internalReason: scrubBotToken(info.error || 'getFile error', params.token),
      });
    }

    const dl = await downloadFileFn(params.token, info.filePath, {
      maxBytes: MAX_LISTING_IMAGE_BYTES,
      fetchImpl: params.deps?.fetchImpl,
    });
    if (!dl.ok || !dl.buffer) {
      throw new MediaServiceError({
        statusCode: 502,
        code: 'TELEGRAM_DOWNLOAD_FAILED',
        userMessage: 'Rasm faylini yuklab bo‘lmadi.',
        internalReason: scrubBotToken(dl.error || 'download error', params.token),
      });
    }

    const fallbackName = params.fileName || info.filePath.split('/').pop() || 'tg_media.jpg';
    const check = validateImageBuffer(dl.buffer, undefined, fallbackName, MAX_LISTING_IMAGE_BYTES);
    if (!check.ok) {
      throw mapValidationErrorToServiceError(check);
    }

    const sha = computeBinarySha256(check.buffer);
    const resolvedMediaType: MediaTypeKind =
      params.mediaType || (check.mimeType === 'image/gif' ? 'animation' : 'photo');

    // Also deduplicate by SHA-256 within the same tenant
    const [existingSha] = await db
      .select({
        id: mediaAssets.id,
        telegramFileId: mediaAssets.telegramFileId,
        telegramFileUniqueId: mediaAssets.telegramFileUniqueId,
        mimeType: mediaAssets.mimeType,
        fileName: mediaAssets.fileName,
        fileSize: mediaAssets.fileSize,
        width: mediaAssets.width,
        height: mediaAssets.height,
        mediaType: mediaAssets.mediaType,
      })
      .from(mediaAssets)
      .where(and(eq(mediaAssets.tenantId, params.tenantId), eq(mediaAssets.sha256Hash, sha)))
      .limit(1);

    if (existingSha) {
      await db
        .update(mediaAssets)
        .set({
          data: check.buffer,
          fileSize: check.fileSize,
          telegramFileId: existingSha.telegramFileId || cleanFileId,
          telegramFileUniqueId: existingSha.telegramFileUniqueId || cleanUniqueId || null,
          updatedAt: new Date(),
        })
        .where(eq(mediaAssets.id, existingSha.id));
      return {
        id: existingSha.id,
        url: buildPublicMediaUrl(existingSha.id),
        telegramFileId: existingSha.telegramFileId || cleanFileId,
        telegramFileUniqueId: existingSha.telegramFileUniqueId || cleanUniqueId || null,
        mimeType: check.mimeType,
        fileName: existingSha.fileName || check.fileName,
        fileSize: check.fileSize,
        width: existingSha.width ?? params.width ?? null,
        height: existingSha.height ?? params.height ?? null,
        mediaType: (existingSha.mediaType as MediaTypeKind) || resolvedMediaType,
        deduplicated: true,
        buffer: check.buffer,
      };
    }

    const [inserted] = await db
      .insert(mediaAssets)
      .values({
        tenantId: params.tenantId,
        botId: params.botId,
        uploaderUserId: params.uploaderUserId ?? null,
        telegramFileId: cleanFileId,
        telegramFileUniqueId: cleanUniqueId || null,
        mimeType: check.mimeType,
        fileName: check.fileName,
        fileSize: check.fileSize,
        width: params.width ?? null,
        height: params.height ?? null,
        mediaType: resolvedMediaType,
        sha256Hash: sha,
        data: check.buffer,
        source: 'bot',
      })
      .returning({
        id: mediaAssets.id,
        telegramFileId: mediaAssets.telegramFileId,
        telegramFileUniqueId: mediaAssets.telegramFileUniqueId,
        mimeType: mediaAssets.mimeType,
        fileName: mediaAssets.fileName,
        fileSize: mediaAssets.fileSize,
        width: mediaAssets.width,
        height: mediaAssets.height,
        mediaType: mediaAssets.mediaType,
      });

    return {
      id: inserted!.id,
      url: buildPublicMediaUrl(inserted!.id),
      telegramFileId: inserted!.telegramFileId,
      telegramFileUniqueId: inserted!.telegramFileUniqueId,
      mimeType: inserted!.mimeType as AllowedImageMime,
      fileName: inserted!.fileName,
      fileSize: inserted!.fileSize,
      width: inserted!.width,
      height: inserted!.height,
      mediaType: inserted!.mediaType as MediaTypeKind,
      deduplicated: false,
      buffer: check.buffer,
    };
  },

  /**
   * Links a tenant-owned media_assets record into listing_images with canonical /api/v1/media/<uuid> URL.
   * Strictly enforces tenant isolation and optional uploader ownership.
   */
  async linkMediaAssetToListing(params: {
    tenantId: number;
    botId?: number | null;
    listingId: number;
    mediaAssetId: string;
    expectedUploaderUserId?: number | null;
    sortOrder: number;
  }): Promise<{ ok: boolean; error?: string; imageId?: number; url?: string }> {
    if (!isUuid(params.mediaAssetId)) {
      return { ok: false, error: 'Media ID formati noto‘g‘ri.' };
    }

    const conds = [eq(mediaAssets.id, params.mediaAssetId), eq(mediaAssets.tenantId, params.tenantId)];
    if (params.expectedUploaderUserId !== undefined && params.expectedUploaderUserId !== null) {
      conds.push(eq(mediaAssets.uploaderUserId, params.expectedUploaderUserId));
    }

    const [asset] = await db
      .select()
      .from(mediaAssets)
      .where(and(...conds))
      .limit(1);

    if (!asset) {
      return { ok: false, error: 'Media fayl topilmadi yoki unga ruxsat yo‘q.' };
    }

    const canonicalUrl = buildPublicMediaUrl(asset.id);
    const [inserted] = await db
      .insert(listingImages)
      .values({
        tenantId: params.tenantId,
        botId: params.botId ?? asset.botId ?? null,
        listingId: params.listingId,
        mediaAssetId: asset.id,
        url: canonicalUrl,
        telegramFileId: asset.telegramFileId,
        telegramFileUniqueId: asset.telegramFileUniqueId,
        mimeType: asset.mimeType,
        fileName: asset.fileName,
        fileSize: asset.fileSize,
        width: asset.width,
        height: asset.height,
        mediaType: asset.mediaType,
        imageData: asset.data,
        sortOrder: params.sortOrder,
      })
      .returning({ id: listingImages.id });

    return { ok: true, imageId: inserted?.id, url: canonicalUrl };
  },

  /**
   * Deduplicated self-healing for media_assets rows where BYTEA data is empty but telegram_file_id exists.
   * Ensures concurrent GET /api/v1/media/:uuid requests trigger only a SINGLE Telegram download.
   */
  async healMediaAssetBinary(
    mediaId: string,
    deps?: Pick<
      MediaBridgeDependencies,
      'getStorageBotToken' | 'getOwnerTenantBotToken' | 'getFile' | 'downloadFile' | 'fetchImpl'
    >,
  ): Promise<Buffer | null> {
    const lockKey = `asset:${mediaId}`;
    const existingPromise = inFlightHealMap.get(lockKey);
    if (existingPromise) return existingPromise;

    const promise = (async (): Promise<Buffer | null> => {
      try {
        const [row] = await db
          .select({
            id: mediaAssets.id,
            tenantId: mediaAssets.tenantId,
            botId: mediaAssets.botId,
            telegramFileId: mediaAssets.telegramFileId,
            fileName: mediaAssets.fileName,
            data: mediaAssets.data,
          })
          .from(mediaAssets)
          .where(eq(mediaAssets.id, mediaId))
          .limit(1);

        if (!row) return null;
        if (row.data && row.data.length > 0) {
          return Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
        }
        if (!row.telegramFileId) return null;

        const healed = await healMediaBinaryWithTokenFallback({
          mediaLabel: `asset:${mediaId}`,
          telegramFileId: row.telegramFileId,
          fileName: row.fileName,
          getPlatformToken: deps?.getStorageBotToken ?? getFreshMediaStorageBotToken,
          getOwnerTenantToken:
            deps?.getOwnerTenantBotToken ??
            (async () => {
              const botCtx = await resolveBotTokenForMedia({ tenantId: row.tenantId, botId: row.botId });
              return botCtx?.token ?? null;
            }),
          deps,
        });
        if (!healed) return null;

        await db
          .update(mediaAssets)
          .set({
            data: healed.buffer,
            mimeType: healed.mimeType,
            fileSize: healed.fileSize,
            updatedAt: new Date(),
          })
          .where(eq(mediaAssets.id, mediaId));

        return healed.buffer;
      } catch (err) {
        console.error('[MediaService] Self-heal exception', {
          mediaId,
          error: err instanceof Error ? err.message : 'unknown error',
        });
        return null;
      } finally {
        inFlightHealMap.delete(lockKey);
      }
    })();

    inFlightHealMap.set(lockKey, promise);
    return promise;
  },

  /**
   * Deduplicated self-healing for legacy integer listing_images rows missing image_data.
   */
  async healLegacyListingImageBinary(
    imageId: number,
    deps?: Pick<
      MediaBridgeDependencies,
      'getStorageBotToken' | 'getOwnerTenantBotToken' | 'getFile' | 'downloadFile' | 'fetchImpl'
    >,
  ): Promise<Buffer | null> {
    const lockKey = `legacy:${imageId}`;
    const existingPromise = inFlightHealMap.get(lockKey);
    if (existingPromise) return existingPromise;

    const promise = (async (): Promise<Buffer | null> => {
      try {
        const [row] = await db
          .select({
            id: listingImages.id,
            tenantId: listingImages.tenantId,
            botId: listingImages.botId,
            telegramFileId: listingImages.telegramFileId,
            fileName: listingImages.fileName,
            imageData: listingImages.imageData,
          })
          .from(listingImages)
          .where(eq(listingImages.id, imageId))
          .limit(1);

        if (!row) return null;
        if (row.imageData && row.imageData.length > 0) {
          return Buffer.isBuffer(row.imageData) ? row.imageData : Buffer.from(row.imageData);
        }
        if (!row.telegramFileId) return null;

        const healed = await healMediaBinaryWithTokenFallback({
          mediaLabel: `legacy:${imageId}`,
          telegramFileId: row.telegramFileId,
          fileName: row.fileName,
          getPlatformToken: deps?.getStorageBotToken ?? getFreshMediaStorageBotToken,
          getOwnerTenantToken:
            deps?.getOwnerTenantBotToken ??
            (async () => {
              const botCtx = await resolveBotTokenForMedia({ tenantId: row.tenantId, botId: row.botId });
              return botCtx?.token ?? null;
            }),
          deps,
        });
        if (!healed) return null;

        await db
          .update(listingImages)
          .set({
            imageData: healed.buffer,
            mimeType: healed.mimeType,
            fileSize: healed.fileSize,
          })
          .where(eq(listingImages.id, imageId));

        return healed.buffer;
      } catch (err) {
        console.error('[MediaService] Legacy self-heal exception', {
          imageId,
          error: err instanceof Error ? err.message : 'unknown error',
        });
        return null;
      } finally {
        inFlightHealMap.delete(lockKey);
      }
    })();

    inFlightHealMap.set(lockKey, promise);
    return promise;
  },
};
