import { Router, type Request, type Response } from 'express';
import { and, eq, gte, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  authSessions,
  listingImages,
  listings,
  mediaAssets,
  telegramBots,
  tenants,
  tenantUsers,
  webappSessions,
} from '../db/schema.ts';
import { decryptSecret, sha256Hex, verifyAccessToken, verifyTelegramInitData } from '../lib/crypto.ts';
import {
  countListingImages,
  deleteListingImageById,
  detectAnyImageMimeFromMagicBytes,
  getListingImagesMeta,
  inferImageMimeFromFileName,
  MAX_LISTING_IMAGE_BYTES,
  MAX_LISTING_IMAGES,
  reorderListingImages,
  saveListingImageBinary,
  validateImageBuffer,
  verifyImageAccessToken,
} from '../lib/image-storage.ts';
import { isUuid, MediaService } from '../lib/media-service.ts';
import { readMultipartRequest } from '../lib/multipart.ts';
import { isValidBotTokenFormat } from '../lib/telegram.ts';
import { parseCookieHeader } from '../middleware/auth.ts';
import { broadcastToTenant } from '../lib/ws.ts';

const router = Router();
const WEBAPP_COOKIE_NAME = 'efm_webapp_sid';

interface ResolvedCaller {
  kind: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'WEBAPP_USER';
  tenantId: number | null;
  userId: number;
}

async function resolveMediaCaller(req: Request, expectedTenantId?: number): Promise<ResolvedCaller | null> {
  // 1. Admin Bearer JWT (Super Admin or Client Admin)
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const claims = verifyAccessToken(token);
    if (claims) {
      const [sess] = await db
        .select({ id: authSessions.id })
        .from(authSessions)
        .where(and(eq(authSessions.id, claims.session_id), isNull(authSessions.revokedAt)))
        .limit(1);
      if (sess) {
        if (claims.role === 'SUPER_ADMIN') {
          return { kind: 'SUPER_ADMIN', tenantId: null, userId: claims.sub };
        }
        if (claims.role === 'CLIENT_ADMIN' && claims.tenant_id) {
          if (expectedTenantId && claims.tenant_id !== expectedTenantId) return null;
          return { kind: 'CLIENT_ADMIN', tenantId: claims.tenant_id, userId: claims.sub };
        }
      }
    }
  }

  // 2. WebApp session cookie or X-WebApp-Session header
  const cookies = parseCookieHeader(req.headers.cookie);
  const rawSessionToken = String(req.headers['x-webapp-session'] || cookies[WEBAPP_COOKIE_NAME] || '').trim();
  if (rawSessionToken) {
    const tokenHash = sha256Hex(rawSessionToken);
    const conds = [
      eq(webappSessions.sessionTokenHash, tokenHash),
      isNull(webappSessions.revokedAt),
      gte(webappSessions.expiresAt, new Date()),
    ];
    if (expectedTenantId) conds.push(eq(webappSessions.tenantId, expectedTenantId));
    const [sess] = await db
      .select()
      .from(webappSessions)
      .where(and(...conds))
      .limit(1);
    if (sess) {
      const [u] = await db
        .select({ id: tenantUsers.id, status: tenantUsers.status })
        .from(tenantUsers)
        .where(and(eq(tenantUsers.id, sess.userId), eq(tenantUsers.tenantId, sess.tenantId)))
        .limit(1);
      if (u && u.status !== 'BLOCKED') {
        return { kind: 'WEBAPP_USER', tenantId: sess.tenantId, userId: u.id };
      }
    }
  }

  // 3. Cryptographic Telegram initData header (when expectedTenantId is known)
  const initData = String(req.headers['x-telegram-init-data'] || '').trim();
  if (initData && expectedTenantId) {
    const [bot] = await db
      .select()
      .from(telegramBots)
      .where(eq(telegramBots.tenantId, expectedTenantId))
      .limit(1);
    if (bot?.encryptedToken) {
      try {
        const token = decryptSecret(bot.encryptedToken);
        if (isValidBotTokenFormat(token)) {
          const verified = verifyTelegramInitData(initData, token);
          if (verified) {
            const [u] = await db
              .select({ id: tenantUsers.id, status: tenantUsers.status })
              .from(tenantUsers)
              .where(and(eq(tenantUsers.tenantId, expectedTenantId), eq(tenantUsers.telegramId, verified.id)))
              .limit(1);
            if (u && u.status !== 'BLOCKED') {
              return { kind: 'WEBAPP_USER', tenantId: expectedTenantId, userId: u.id };
            }
          }
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

function canMutateListing(caller: ResolvedCaller, listing: typeof listings.$inferSelect): boolean {
  if (caller.kind === 'SUPER_ADMIN') return true;
  if (caller.kind === 'CLIENT_ADMIN') return caller.tenantId === listing.tenantId;
  if (caller.kind === 'WEBAPP_USER') {
    return (
      caller.tenantId === listing.tenantId &&
      caller.userId === listing.userId &&
      ['DRAFT', 'PENDING_PAYMENT', 'READY_TO_SUBMIT', 'PENDING_MODERATION', 'REJECTED'].includes(listing.status)
    );
  }
  return false;
}

function canViewPrivateListing(caller: ResolvedCaller, listing: typeof listings.$inferSelect): boolean {
  if (caller.kind === 'SUPER_ADMIN') return true;
  if (caller.kind === 'CLIENT_ADMIN') return caller.tenantId === listing.tenantId;
  if (caller.kind === 'WEBAPP_USER') {
    return caller.tenantId === listing.tenantId && caller.userId === listing.userId;
  }
  return false;
}

async function handleUploadListingImages(req: Request, res: Response, listingId: number) {
  const [listing] = await db
    .select()
    .from(listings)
    .where(eq(listings.id, listingId))
    .limit(1);
  if (!listing) {
    res.status(404).json({ error: 'E’lon topilmadi.' });
    return;
  }

  const caller = await resolveMediaCaller(req, listing.tenantId);
  if (!caller || !canMutateListing(caller, listing)) {
    res.status(403).json({ error: 'Bu e’longa rasm yuklash uchun ruxsat yo‘q.' });
    return;
  }

  const existingCount = await countListingImages(listing.tenantId, listing.id);
  const remainingSlots = MAX_LISTING_IMAGES - existingCount;
  if (remainingSlots <= 0) {
    res.status(400).json({
      error: `Maksimal ${MAX_LISTING_IMAGES} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`,
      code: 'MAX_IMAGES_REACHED',
    });
    return;
  }

  let filesToProcess: Array<{ buffer: Buffer; mimeType: string; fileName: string }> = [];
  const ct = String(req.headers['content-type'] || '').toLowerCase();

  try {
    if (ct.includes('multipart/form-data')) {
      const parsed = await readMultipartRequest(req, {
        maxFiles: MAX_LISTING_IMAGES,
        maxFileBytes: MAX_LISTING_IMAGE_BYTES,
        maxTotalBytes: MAX_LISTING_IMAGES * MAX_LISTING_IMAGE_BYTES + 2 * 1024 * 1024,
      });
      filesToProcess = parsed.files.map((f) => ({
        buffer: f.buffer,
        mimeType: f.mimeType,
        fileName: f.fileName,
      }));
    } else {
      res.status(400).json({
        error: 'Rasmlarni multipart/form-data formatida yuklang.',
      });
      return;
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'TOO_MANY_FILES') {
      res.status(400).json({
        error: `Maksimal ${MAX_LISTING_IMAGES} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`,
      });
      return;
    }
    if (code === 'FILE_TOO_LARGE' || code === 'PAYLOAD_TOO_LARGE') {
      res.status(413).json({
        error: `Rasm hajmi limitdan oshdi (har bir rasm maks ${Math.round(MAX_LISTING_IMAGE_BYTES / (1024 * 1024))} MB).`,
      });
      return;
    }
    res.status(400).json({ error: 'Rasm fayllarini o‘qib bo‘lmadi.' });
    return;
  }

  if (filesToProcess.length === 0) {
    res.status(400).json({ error: 'Kamida 1 ta rasm faylini tanlang.' });
    return;
  }

  const acceptedFiles = filesToProcess.slice(0, remainingSlots);
  const droppedCount = filesToProcess.length - acceptedFiles.length;
  const validated = [];
  const rejectedErrors: string[] = [];

  for (const f of acceptedFiles) {
    const check = validateImageBuffer(f.buffer, f.mimeType, f.fileName);
    if (!check.ok) {
      rejectedErrors.push(`${f.fileName}: ${check.error}`);
    } else {
      validated.push(check);
    }
  }

  if (validated.length === 0) {
    res.status(400).json({
      error: rejectedErrors[0] || 'Hech bir rasm validatsiyadan o‘tmadi.',
      rejectedErrors,
    });
    return;
  }

  const [bot] = await db
    .select({ id: telegramBots.id })
    .from(telegramBots)
    .where(eq(telegramBots.tenantId, listing.tenantId))
    .limit(1);

  const saved = [];
  for (let i = 0; i < validated.length; i++) {
    const img = validated[i]!;
    const meta = await saveListingImageBinary({
      tenantId: listing.tenantId,
      botId: bot?.id ?? null,
      listingId: listing.id,
      buffer: img.buffer,
      mimeType: img.mimeType,
      fileName: img.fileName,
      sortOrder: existingCount + i,
    });
    saved.push(meta);
  }

  const images = await getListingImagesMeta(listing.tenantId, listing.id, true);
  const uploaded = saved.map((meta) => {
    const matched = images.find((im) => im.id === meta.id);
    return {
      id: meta.id,
      url: matched?.url || `/api/v1/media/${meta.id}`,
      publicUrl: `/api/v1/media/${meta.id}`,
      mimeType: meta.mimeType,
      filename: meta.fileName,
      fileName: meta.fileName,
      size: meta.fileSize,
      fileSize: meta.fileSize,
    };
  });
  broadcastToTenant(listing.tenantId, 'listing:updated', { listingId: listing.id, status: listing.status }, true);

  res.status(201).json({
    ok: true,
    addedCount: saved.length,
    droppedCount,
    warning:
      droppedCount > 0
        ? `Maksimal ${MAX_LISTING_IMAGES} ta rasm qabul qilinadi. ${droppedCount} ta ortiqcha rasm qo‘shilmadi.`
        : rejectedErrors.length > 0
          ? rejectedErrors.join(' ')
          : null,
    images,
    uploaded,
    ...(uploaded[0]
      ? {
          id: uploaded[0].id,
          url: uploaded[0].url,
          mimeType: uploaded[0].mimeType,
          filename: uploaded[0].filename,
          size: uploaded[0].size,
        }
      : {}),
  });
}

// ==================== PUBLIC / UNIFIED IMAGE ENDPOINTS ====================

// Upload images (1–8 real image files -> PostgreSQL BYTEA)
router.post('/listings/:listingId/images', async (req, res) => {
  const listingId = Number(req.params['listingId']);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    res.status(400).json({ error: 'E’lon ID noto‘g‘ri.' });
    return;
  }
  await handleUploadListingImages(req, res, listingId);
});

// List image metadata for a listing (strict tenant & visibility check)
router.get('/listings/:listingId/images', async (req, res) => {
  const listingId = Number(req.params['listingId']);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    res.status(400).json({ error: 'E’lon ID noto‘g‘ri.' });
    return;
  }
  const [listing] = await db
    .select()
    .from(listings)
    .where(eq(listings.id, listingId))
    .limit(1);
  if (!listing) {
    res.status(404).json({ error: 'E’lon topilmadi.' });
    return;
  }

  const isPublicActive = listing.status === 'ACTIVE';
  const caller = await resolveMediaCaller(req, listing.tenantId);
  if (!isPublicActive && (!caller || !canViewPrivateListing(caller, listing))) {
    res.status(403).json({ error: 'Ushbu rasmlarni ko‘rish uchun ruxsat yo‘q.' });
    return;
  }

  const images = await getListingImagesMeta(listing.tenantId, listing.id, !isPublicActive);
  res.json({ images });
});

// Reorder images for a listing
router.put('/listings/:listingId/images/reorder', async (req, res) => {
  const listingId = Number(req.params['listingId']);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    res.status(400).json({ error: 'E’lon ID noto‘g‘ri.' });
    return;
  }
  const parsed = z
    .object({
      imageIds: z.array(z.number().int().positive()).min(1).max(MAX_LISTING_IMAGES).optional(),
      orderedIds: z.array(z.number().int().positive()).min(1).max(MAX_LISTING_IMAGES).optional(),
    })
    .refine((v) => (v.imageIds?.length ?? 0) > 0 || (v.orderedIds?.length ?? 0) > 0, {
      message: 'Rasmlar tartibi noto‘g‘ri.',
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Rasmlar tartibi noto‘g‘ri.' });
    return;
  }
  const nextImageIds = parsed.data.imageIds ?? parsed.data.orderedIds!;

  const [listing] = await db
    .select()
    .from(listings)
    .where(eq(listings.id, listingId))
    .limit(1);
  if (!listing) {
    res.status(404).json({ error: 'E’lon topilmadi.' });
    return;
  }

  const caller = await resolveMediaCaller(req, listing.tenantId);
  if (!caller || !canMutateListing(caller, listing)) {
    res.status(403).json({ error: 'Rasmlar tartibini o‘zgartirish uchun ruxsat yo‘q.' });
    return;
  }

  const out = await reorderListingImages(listing.tenantId, listing.id, nextImageIds);
  if (!out.ok) {
    res.status(400).json({ error: out.error || 'Tartibni saqlab bo‘lmadi.' });
    return;
  }
  broadcastToTenant(listing.tenantId, 'listing:updated', { listingId: listing.id, status: listing.status }, true);
  res.json({ ok: true, images: out.images });
});

function sendBinaryMediaResponse(params: {
  req: Request;
  res: Response;
  buf: Buffer;
  dbMimeType: string | null | undefined;
  fileName: string | null | undefined;
  etag: string;
  cacheControl: string;
}): void {
  const { req, res, buf, dbMimeType, fileName, etag, cacheControl } = params;
  // Strict MIME resolution order: 1. magic bytes -> 2. DB verified mimeType -> 3. filename extension
  const detectedMime = detectAnyImageMimeFromMagicBytes(buf);
  const dbMime =
    dbMimeType && /^image\/(?:jpeg|png|webp|gif|avif|heic|heif)$/i.test(dbMimeType.trim())
      ? dbMimeType.trim().toLowerCase()
      : null;
  const extMime = inferImageMimeFromFileName(fileName);
  const resolvedMime = detectedMime || dbMime || extMime || 'image/jpeg';

  if (req.headers['if-none-match'] === etag) {
    res.status(304).end();
    return;
  }

  res.setHeader('Content-Type', resolvedMime);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Content-Length', String(buf.length));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', cacheControl);

  if (req.method === 'HEAD') {
    res.status(200).end();
    return;
  }
  res.status(200).end(buf);
}

// Serve real binary image from PostgreSQL BYTEA (unified UUID media_assets + legacy integer listing_images)
// with GET/HEAD support, magic-bytes-first MIME detection, immutable caching & deduplicated self-healing.
async function handleServeMedia(req: Request, res: Response) {
  const rawId = String(req.params['imageId'] || '').trim();

  // Path 1: Unified UUID media_assets lookup (public, unguessable UUID)
  if (isUuid(rawId)) {
    const [asset] = await db
      .select({
        id: mediaAssets.id,
        tenantId: mediaAssets.tenantId,
        telegramFileId: mediaAssets.telegramFileId,
        mimeType: mediaAssets.mimeType,
        fileName: mediaAssets.fileName,
        fileSize: mediaAssets.fileSize,
        data: mediaAssets.data,
      })
      .from(mediaAssets)
      .where(eq(mediaAssets.id, rawId))
      .limit(1);

    if (!asset) {
      res.status(404).json({ error: 'Media topilmadi.' });
      return;
    }

    let buf: Buffer | null =
      asset.data && asset.data.length > 0
        ? Buffer.isBuffer(asset.data)
          ? asset.data
          : Buffer.from(asset.data)
        : null;

    // Deduplicated self-healing from Telegram file_id if DB binary is missing/empty
    if ((!buf || buf.length === 0) && asset.telegramFileId) {
      buf = await MediaService.healMediaAssetBinary(asset.id);
    }

    if (!buf || buf.length === 0) {
      res.status(404).json({ error: 'Media ma’lumoti topilmadi.' });
      return;
    }

    sendBinaryMediaResponse({
      req,
      res,
      buf,
      dbMimeType: asset.mimeType,
      fileName: asset.fileName,
      etag: `"media-${asset.id}-${buf.length}"`,
      cacheControl: 'public, max-age=31536000, immutable',
    });
    return;
  }

  // Path 2: Legacy positive integer listing_images lookup (preserves strict tenant/HMAC privacy checks)
  const imageId = Number(rawId);
  if (!Number.isInteger(imageId) || imageId <= 0) {
    res.status(400).json({ error: 'Rasm ID noto‘g‘ri.' });
    return;
  }

  const [row] = await db
    .select({
      id: listingImages.id,
      tenantId: listingImages.tenantId,
      listingId: listingImages.listingId,
      telegramFileId: listingImages.telegramFileId,
      mimeType: listingImages.mimeType,
      fileName: listingImages.fileName,
      fileSize: listingImages.fileSize,
      imageData: listingImages.imageData,
      url: listingImages.url,
    })
    .from(listingImages)
    .where(eq(listingImages.id, imageId))
    .limit(1);

  if (!row) {
    res.status(404).json({ error: 'Rasm topilmadi.' });
    return;
  }

  const [listing] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.id, row.listingId), eq(listings.tenantId, row.tenantId)))
    .limit(1);
  if (!listing) {
    res.status(404).json({ error: 'E’lon topilmadi.' });
    return;
  }

  const [tenant] = await db
    .select({ status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, row.tenantId))
    .limit(1);

  // Only ACTIVE listings under ACTIVE tenants are publicly readable by <img> without auth
  const isPublicActive = listing.status === 'ACTIVE' && tenant?.status === 'ACTIVE';
  if (!isPublicActive) {
    const expRaw = typeof req.query['exp'] === 'string' ? req.query['exp'] : undefined;
    const sigRaw = typeof req.query['sig'] === 'string' ? req.query['sig'] : undefined;
    const sigValid = verifyImageAccessToken(row.id, row.tenantId, expRaw, sigRaw);
    if (!sigValid) {
      const caller = await resolveMediaCaller(req, row.tenantId);
      if (!caller || !canViewPrivateListing(caller, listing)) {
        res.status(403).json({ error: 'Rasmni ko‘rish uchun ruxsat yo‘q.' });
        return;
      }
    }
  }

  let buf: Buffer | null =
    row.imageData && row.imageData.length > 0
      ? Buffer.isBuffer(row.imageData)
        ? row.imageData
        : Buffer.from(row.imageData)
      : null;

  // Deduplicated self-healing for legacy rows that have telegram_file_id but missing image_data
  if ((!buf || buf.length === 0) && row.telegramFileId) {
    buf = await MediaService.healLegacyListingImageBinary(row.id);
  }

  if (buf && buf.length > 0) {
    sendBinaryMediaResponse({
      req,
      res,
      buf,
      dbMimeType: row.mimeType,
      fileName: row.fileName,
      etag: `"img-${row.id}-${buf.length}"`,
      cacheControl: isPublicActive ? 'public, max-age=31536000, immutable' : 'private, max-age=600',
    });
    return;
  }

  // Legacy URL fallback for pre-migration rows only (never exposes Telegram file URLs)
  if (row.url && (row.url.startsWith('/src/assets/') || /^https?:\/\//i.test(row.url))) {
    if (!row.url.includes('api.telegram.org/file/')) {
      res.redirect(302, row.url);
      return;
    }
  }

  res.status(404).json({ error: 'Rasm ma’lumoti topilmadi.' });
}

router.get('/listing-images/:imageId', handleServeMedia);
router.head('/listing-images/:imageId', handleServeMedia);
router.get('/media/:imageId', handleServeMedia);
router.head('/media/:imageId', handleServeMedia);

// Delete a single image
router.delete('/listing-images/:imageId', async (req, res) => {
  const imageId = Number(req.params['imageId']);
  if (!Number.isInteger(imageId) || imageId <= 0) {
    res.status(400).json({ error: 'Rasm ID noto‘g‘ri.' });
    return;
  }

  const [img] = await db
    .select({
      id: listingImages.id,
      tenantId: listingImages.tenantId,
      listingId: listingImages.listingId,
    })
    .from(listingImages)
    .where(eq(listingImages.id, imageId))
    .limit(1);
  if (!img) {
    res.status(404).json({ error: 'Rasm topilmadi.' });
    return;
  }

  const [listing] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.id, img.listingId), eq(listings.tenantId, img.tenantId)))
    .limit(1);
  if (!listing) {
    res.status(404).json({ error: 'E’lon topilmadi.' });
    return;
  }

  const caller = await resolveMediaCaller(req, img.tenantId);
  if (!caller || !canMutateListing(caller, listing)) {
    res.status(403).json({ error: 'Rasmni o‘chirish uchun ruxsat yo‘q.' });
    return;
  }

  const del = await deleteListingImageById(img.tenantId, img.id, listing.id);
  if (!del.ok) {
    res.status(404).json({ error: 'Rasm topilmadi.' });
    return;
  }

  const images = await getListingImagesMeta(img.tenantId, listing.id, true);
  broadcastToTenant(img.tenantId, 'listing:updated', { listingId: listing.id, status: listing.status }, true);
  res.json({ ok: true, images });
});

export default router;
