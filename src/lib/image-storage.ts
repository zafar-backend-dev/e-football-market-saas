import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { listingImages } from '../db/schema.ts';
import { safeEqualHex } from './crypto.ts';

export const MAX_LISTING_IMAGES = 8;
export const MAX_LISTING_IMAGE_BYTES = Math.max(
  256 * 1024,
  Math.min(10 * 1024 * 1024, Number(process.env['MAX_LISTING_IMAGE_BYTES'] || 5 * 1024 * 1024)),
);

const EPHEMERAL_MEDIA_SIGN_KEY = crypto.randomBytes(32).toString('hex');

function getMediaSignKey(): string {
  const configured = process.env['JWT_SECRET'];
  return configured && configured.length >= 16 ? configured : EPHEMERAL_MEDIA_SIGN_KEY;
}

export type AllowedImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

export interface ValidatedImageResult {
  ok: true;
  mimeType: AllowedImageMime;
  ext: string;
  fileName: string;
  fileSize: number;
  buffer: Buffer;
}

export interface ValidatedImageError {
  ok: false;
  code: 'EMPTY_FILE' | 'FILE_TOO_LARGE' | 'INVALID_IMAGE_SIGNATURE' | 'UNSUPPORTED_IMAGE_TYPE';
  error: string;
}

/**
 * Detects real image format purely from binary magic bytes (never trusts extension or client header).
 * Rejects SVG, HTML, scripts, PDFs, or corrupted files.
 */
export function detectImageMimeFromMagicBytes(buf: Buffer): AllowedImageMime | null {
  if (!buf || buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // GIF: GIF87a or GIF89a
  const gifHead = buf.subarray(0, 6).toString('ascii');
  if (gifHead === 'GIF87a' || gifHead === 'GIF89a') {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  const riff = buf.subarray(0, 4).toString('ascii');
  const webp = buf.subarray(8, 12).toString('ascii');
  if (riff === 'RIFF' && webp === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/**
 * Extended magic-bytes detection used for serving GET responses accurately.
 * Supports JPEG, PNG, GIF, WebP, AVIF, HEIC, and HEIF.
 * Never returns HTML, SVG, JS, or PDF.
 */
export function detectAnyImageMimeFromMagicBytes(buf: Buffer): string | null {
  const core = detectImageMimeFromMagicBytes(buf);
  if (core) return core;
  if (!buf || buf.length < 12) return null;

  // ISO BMFF containers (AVIF / HEIC / HEIF): bytes 4..8 == 'ftyp', brand at 8..12
  const ftyp = buf.subarray(4, 8).toString('ascii');
  if (ftyp === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand === 'avif' || brand === 'avis' || brand === 'avio') return 'image/avif';
    if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx') return 'image/heic';
    if (brand === 'heif' || brand === 'heim' || brand === 'heis' || brand === 'mif1' || brand === 'msf1') {
      return 'image/heif';
    }
  }
  return null;
}

export function inferImageMimeFromFileName(fileName: string | null | undefined): string | null {
  const lower = (fileName || '').trim().toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = lower.slice(dot + 1);
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'avif':
      return 'image/avif';
    case 'heic':
      return 'image/heic';
    case 'heif':
      return 'image/heif';
    default:
      return null;
  }
}

function extForMime(mime: AllowedImageMime): string {
  switch (mime) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    default:
      return 'jpg';
  }
}

export function sanitizeImageFileName(rawName: string | undefined, mime: AllowedImageMime): string {
  const ext = extForMime(mime);
  const base = (rawName || 'photo')
    .replace(/^.*[/\\]/, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/\.[^.]+$/, '')
    .slice(0, 60) || 'photo';
  return `${base}.${ext}`;
}

export function validateImageBuffer(
  buffer: Buffer,
  declaredMime?: string,
  rawFileName?: string,
  maxBytes = MAX_LISTING_IMAGE_BYTES,
): ValidatedImageResult | ValidatedImageError {
  if (!buffer || buffer.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_FILE',
      error: 'Bo‘sh fayl yuklab bo‘lmaydi.',
    };
  }
  if (buffer.length > maxBytes) {
    const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      error: `Rasm hajmi ${mb} MB dan oshmasligi kerak.`,
    };
  }

  const detected = detectImageMimeFromMagicBytes(buffer);
  if (!detected) {
    return {
      ok: false,
      code: 'INVALID_IMAGE_SIGNATURE',
      error: 'Fayl haqiqiy rasm emas. Faqat JPEG, PNG, WebP yoki GIF qabul qilinadi.',
    };
  }

  // If client explicitly declared a non-image MIME type (e.g. text/html or image/svg+xml), reject
  if (declaredMime) {
    const cleanDeclared = declaredMime.split(';')[0]?.trim().toLowerCase() || '';
    if (
      cleanDeclared &&
      cleanDeclared !== 'application/octet-stream' &&
      !['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'].includes(cleanDeclared)
    ) {
      return {
        ok: false,
        code: 'UNSUPPORTED_IMAGE_TYPE',
        error: 'Qo‘llab-quvvatlanmaydigan rasm formati. Faqat JPEG, PNG, WebP yoki GIF yuklang.',
      };
    }
  }

  const ext = extForMime(detected);
  return {
    ok: true,
    mimeType: detected,
    ext,
    fileName: sanitizeImageFileName(rawFileName, detected),
    fileSize: buffer.length,
    buffer,
  };
}

/**
 * Generates a short-lived HMAC-signed URL token so authorized <img> tags can load
 * private/moderation listing images without putting JWTs in URLs or cookies.
 */
export function signImageAccessToken(imageId: number, tenantId: number, ttlSeconds = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${imageId}:${tenantId}:${exp}`;
  const sig = crypto.createHmac('sha256', getMediaSignKey()).update(payload).digest('hex');
  return `exp=${exp}&sig=${sig}`;
}

export function verifyImageAccessToken(
  imageId: number,
  tenantId: number,
  expRaw: string | undefined,
  sigRaw: string | undefined,
): boolean {
  if (!expRaw || !sigRaw || !/^\d+$/.test(expRaw) || !/^[0-9a-f]{64}$/i.test(sigRaw)) {
    return false;
  }
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const payload = `${imageId}:${tenantId}:${exp}`;
  const expected = crypto.createHmac('sha256', getMediaSignKey()).update(payload).digest('hex');
  return safeEqualHex(expected, sigRaw.toLowerCase());
}

export interface ListingImageMeta {
  id: number;
  listingId: number;
  tenantId: number;
  botId: number | null;
  mediaAssetId?: string | null;
  mimeType: string;
  fileName: string;
  fileSize: number;
  width?: number | null;
  height?: number | null;
  mediaType?: string;
  sortOrder: number;
  hasBinary: boolean;
  hasTelegramFileId: boolean;
  url: string;
  createdAt: Date;
}

export function buildImageServeUrl(
  row: { id: number; tenantId: number; url: string; mediaAssetId?: string | null; hasBinary?: boolean },
  signedForPrivate = false,
): string {
  // Unified UUID media asset URL works directly in <img> tags and supports self-healing
  if (row.mediaAssetId) {
    return `/api/v1/media/${row.mediaAssetId}`;
  }
  if (row.hasBinary) {
    const base = `/api/v1/media/${row.id}`;
    return signedForPrivate ? `${base}?${signImageAccessToken(row.id, row.tenantId)}` : base;
  }
  return row.url || `/api/v1/media/${row.id}`;
}

/**
 * Fetches ordered metadata for listing images WITHOUT loading BYTEA buffers into memory.
 */
export async function getListingImagesMeta(
  tenantId: number,
  listingId: number,
  signedForPrivate = false,
): Promise<ListingImageMeta[]> {
  const rows = await db
    .select({
      id: listingImages.id,
      listingId: listingImages.listingId,
      tenantId: listingImages.tenantId,
      botId: listingImages.botId,
      mediaAssetId: listingImages.mediaAssetId,
      url: listingImages.url,
      mimeType: listingImages.mimeType,
      fileName: listingImages.fileName,
      fileSize: listingImages.fileSize,
      width: listingImages.width,
      height: listingImages.height,
      mediaType: listingImages.mediaType,
      sortOrder: listingImages.sortOrder,
      telegramFileId: listingImages.telegramFileId,
      hasBinary: sql<boolean>`(${listingImages.imageData} IS NOT NULL AND octet_length(${listingImages.imageData}) > 0)`,
      createdAt: listingImages.createdAt,
    })
    .from(listingImages)
    .where(and(eq(listingImages.tenantId, tenantId), eq(listingImages.listingId, listingId)))
    .orderBy(asc(listingImages.sortOrder), asc(listingImages.id));

  return rows.map((r) => ({
    id: r.id,
    listingId: r.listingId,
    tenantId: r.tenantId,
    botId: r.botId,
    mediaAssetId: r.mediaAssetId,
    mimeType: r.mimeType || 'image/jpeg',
    fileName: r.fileName || 'image.jpg',
    fileSize: r.fileSize || 0,
    width: r.width,
    height: r.height,
    mediaType: r.mediaType || 'photo',
    sortOrder: r.sortOrder,
    hasBinary: Boolean(r.hasBinary),
    hasTelegramFileId: Boolean(r.telegramFileId),
    url: buildImageServeUrl(
      {
        id: r.id,
        tenantId: r.tenantId,
        url: r.url,
        mediaAssetId: r.mediaAssetId,
        hasBinary: Boolean(r.hasBinary),
      },
      signedForPrivate,
    ),
    createdAt: r.createdAt,
  }));
}

/**
 * Batch metadata fetch for all listings in a tenant (avoids loading BYTEA bytes in list APIs).
 */
export async function getTenantListingImagesMetaMap(
  tenantId: number,
  signedForPrivate = false,
): Promise<Map<number, ListingImageMeta[]>> {
  const rows = await db
    .select({
      id: listingImages.id,
      listingId: listingImages.listingId,
      tenantId: listingImages.tenantId,
      botId: listingImages.botId,
      mediaAssetId: listingImages.mediaAssetId,
      url: listingImages.url,
      mimeType: listingImages.mimeType,
      fileName: listingImages.fileName,
      fileSize: listingImages.fileSize,
      width: listingImages.width,
      height: listingImages.height,
      mediaType: listingImages.mediaType,
      sortOrder: listingImages.sortOrder,
      telegramFileId: listingImages.telegramFileId,
      hasBinary: sql<boolean>`(${listingImages.imageData} IS NOT NULL AND octet_length(${listingImages.imageData}) > 0)`,
      createdAt: listingImages.createdAt,
    })
    .from(listingImages)
    .where(eq(listingImages.tenantId, tenantId))
    .orderBy(asc(listingImages.sortOrder), asc(listingImages.id));

  const map = new Map<number, ListingImageMeta[]>();
  for (const r of rows) {
    const item: ListingImageMeta = {
      id: r.id,
      listingId: r.listingId,
      tenantId: r.tenantId,
      botId: r.botId,
      mediaAssetId: r.mediaAssetId,
      mimeType: r.mimeType || 'image/jpeg',
      fileName: r.fileName || 'image.jpg',
      fileSize: r.fileSize || 0,
      width: r.width,
      height: r.height,
      mediaType: r.mediaType || 'photo',
      sortOrder: r.sortOrder,
      hasBinary: Boolean(r.hasBinary),
      hasTelegramFileId: Boolean(r.telegramFileId),
      url: buildImageServeUrl(
        {
          id: r.id,
          tenantId: r.tenantId,
          url: r.url,
          mediaAssetId: r.mediaAssetId,
          hasBinary: Boolean(r.hasBinary),
        },
        signedForPrivate,
      ),
      createdAt: r.createdAt,
    };
    const arr = map.get(r.listingId) || [];
    arr.push(item);
    map.set(r.listingId, arr);
  }
  return map;
}

export async function saveListingImageBinary(params: {
  tenantId: number;
  botId?: number | null;
  listingId: number;
  mediaAssetId?: string | null;
  buffer: Buffer;
  mimeType: AllowedImageMime;
  fileName: string;
  telegramFileId?: string | null;
  telegramFileUniqueId?: string | null;
  width?: number | null;
  height?: number | null;
  mediaType?: string;
  sortOrder: number;
}): Promise<ListingImageMeta> {
  const [inserted] = await db
    .insert(listingImages)
    .values({
      tenantId: params.tenantId,
      botId: params.botId ?? null,
      listingId: params.listingId,
      mediaAssetId: params.mediaAssetId ?? null,
      url: '',
      telegramFileId: params.telegramFileId ?? null,
      telegramFileUniqueId: params.telegramFileUniqueId ?? null,
      mimeType: params.mimeType,
      fileName: params.fileName,
      fileSize: params.buffer.length,
      width: params.width ?? null,
      height: params.height ?? null,
      mediaType: params.mediaType || (params.mimeType === 'image/gif' ? 'animation' : 'photo'),
      imageData: params.buffer,
      sortOrder: params.sortOrder,
    })
    .returning({
      id: listingImages.id,
      listingId: listingImages.listingId,
      tenantId: listingImages.tenantId,
      botId: listingImages.botId,
      mediaAssetId: listingImages.mediaAssetId,
      mimeType: listingImages.mimeType,
      fileName: listingImages.fileName,
      fileSize: listingImages.fileSize,
      width: listingImages.width,
      height: listingImages.height,
      mediaType: listingImages.mediaType,
      sortOrder: listingImages.sortOrder,
      telegramFileId: listingImages.telegramFileId,
      createdAt: listingImages.createdAt,
    });

  const serveUrl = inserted!.mediaAssetId
    ? `/api/v1/media/${inserted!.mediaAssetId}`
    : `/api/v1/media/${inserted!.id}`;
  await db
    .update(listingImages)
    .set({ url: serveUrl })
    .where(eq(listingImages.id, inserted!.id));

  return {
    id: inserted!.id,
    listingId: inserted!.listingId,
    tenantId: inserted!.tenantId,
    botId: inserted!.botId,
    mediaAssetId: inserted!.mediaAssetId,
    mimeType: inserted!.mimeType,
    fileName: inserted!.fileName,
    fileSize: inserted!.fileSize,
    width: inserted!.width,
    height: inserted!.height,
    mediaType: inserted!.mediaType,
    sortOrder: inserted!.sortOrder,
    hasBinary: true,
    hasTelegramFileId: Boolean(inserted!.telegramFileId),
    url: serveUrl,
    createdAt: inserted!.createdAt,
  };
}

export async function normalizeListingImageOrder(tenantId: number, listingId: number): Promise<void> {
  const rows = await db
    .select({ id: listingImages.id })
    .from(listingImages)
    .where(and(eq(listingImages.tenantId, tenantId), eq(listingImages.listingId, listingId)))
    .orderBy(asc(listingImages.sortOrder), asc(listingImages.id));

  for (let i = 0; i < rows.length; i++) {
    await db
      .update(listingImages)
      .set({ sortOrder: i })
      .where(and(eq(listingImages.id, rows[i]!.id), eq(listingImages.tenantId, tenantId)));
  }
}

export async function reorderListingImages(
  tenantId: number,
  listingId: number,
  orderedIds: number[],
): Promise<{ ok: boolean; error?: string; images?: ListingImageMeta[] }> {
  const existing = await db
    .select({ id: listingImages.id })
    .from(listingImages)
    .where(and(eq(listingImages.tenantId, tenantId), eq(listingImages.listingId, listingId)));

  const existingSet = new Set(existing.map((e) => e.id));
  const uniqueIds = Array.from(new Set(orderedIds.filter((n) => Number.isInteger(n) && existingSet.has(n))));
  if (uniqueIds.length === 0) {
    return { ok: false, error: 'Tartiblash uchun mos rasmlar topilmadi.' };
  }

  // Append any omitted existing IDs at the end so none are orphaned
  for (const row of existing) {
    if (!uniqueIds.includes(row.id)) uniqueIds.push(row.id);
  }

  await db.transaction(async (tx) => {
    for (let i = 0; i < uniqueIds.length; i++) {
      await tx
        .update(listingImages)
        .set({ sortOrder: i })
        .where(
          and(
            eq(listingImages.id, uniqueIds[i]!),
            eq(listingImages.listingId, listingId),
            eq(listingImages.tenantId, tenantId),
          ),
        );
    }
  });

  const images = await getListingImagesMeta(tenantId, listingId, true);
  return { ok: true, images };
}

export async function deleteListingImageById(
  tenantId: number,
  imageId: number,
  expectedListingId?: number,
): Promise<{ ok: boolean; listingId?: number }> {
  const conds = [eq(listingImages.id, imageId), eq(listingImages.tenantId, tenantId)];
  if (expectedListingId !== undefined) {
    conds.push(eq(listingImages.listingId, expectedListingId));
  }
  const [deleted] = await db
    .delete(listingImages)
    .where(and(...conds))
    .returning({ id: listingImages.id, listingId: listingImages.listingId });

  if (!deleted) return { ok: false };
  await normalizeListingImageOrder(tenantId, deleted.listingId);
  return { ok: true, listingId: deleted.listingId };
}

/**
 * Loads binary images for Telegram publishing (sendPhoto / sendMediaGroup).
 * Falls back safely to bundled local assets under src/assets when migrating legacy rows.
 */
export async function loadListingImageBinariesForTelegram(
  tenantId: number,
  listingId: number,
): Promise<Array<{ id: number; buffer: Buffer; mimeType: string; fileName: string; legacyUrl?: string }>> {
  const rows = await db
    .select()
    .from(listingImages)
    .where(and(eq(listingImages.tenantId, tenantId), eq(listingImages.listingId, listingId)))
    .orderBy(asc(listingImages.sortOrder), asc(listingImages.id))
    .limit(MAX_LISTING_IMAGES);

  const assetsBase = path.resolve(process.cwd(), 'src', 'assets');
  const out: Array<{ id: number; buffer: Buffer; mimeType: string; fileName: string; legacyUrl?: string }> = [];

  for (const row of rows) {
    if (row.imageData && row.imageData.length > 0) {
      const buf = Buffer.isBuffer(row.imageData) ? row.imageData : Buffer.from(row.imageData);
      out.push({
        id: row.id,
        buffer: buf,
        mimeType: row.mimeType || 'image/jpeg',
        fileName: row.fileName || `photo_${row.id}.jpg`,
      });
      continue;
    }

    // Legacy local bundled asset fallback (strict path boundary check!)
    if (row.url && row.url.startsWith('/src/assets/')) {
      const rel = row.url.replace(/^\/src\/assets\//, '');
      const resolved = path.resolve(assetsBase, rel);
      if (resolved.startsWith(assetsBase + path.sep) && fs.existsSync(resolved)) {
        const buf = fs.readFileSync(resolved);
        const detected = detectImageMimeFromMagicBytes(buf);
        if (detected) {
          out.push({
            id: row.id,
            buffer: buf,
            mimeType: detected,
            fileName: sanitizeImageFileName(path.basename(resolved), detected),
          });
        }
      }
      continue;
    }

    if (row.url && /^https?:\/\//i.test(row.url)) {
      out.push({
        id: row.id,
        buffer: Buffer.alloc(0),
        mimeType: row.mimeType || 'image/jpeg',
        fileName: row.fileName || `photo_${row.id}.jpg`,
        legacyUrl: row.url,
      });
    }
  }

  return out;
}

/**
 * Ensures image rows for a listing are purged beyond MAX_LISTING_IMAGES if ever needed.
 */
export async function countListingImages(tenantId: number, listingId: number): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(listingImages)
    .where(and(eq(listingImages.tenantId, tenantId), eq(listingImages.listingId, listingId)));
  return rows[0]?.count ?? 0;
}

export async function deleteAllListingImagesByIds(tenantId: number, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .delete(listingImages)
    .where(and(eq(listingImages.tenantId, tenantId), inArray(listingImages.id, ids)));
}
