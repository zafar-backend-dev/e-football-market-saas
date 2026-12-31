import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Maximize2,
  RotateCcw,
  Star,
  UploadCloud,
  X,
} from 'lucide-react';
import { ImageWithFallback } from './ui.tsx';
import { MediaLightbox } from './webapp/MediaLightbox.tsx';
import {
  detectMimeTypeFromFile,
  isGifMedia,
  isHeicHeifOrAvif,
  isPreviewSupportedImageFile,
  isSafeDataImageUrl,
  isServerAcceptedImageMime,
  normalizeMediaUrl,
} from '../lib/media-url.ts';

export interface ListingImageItem {
  id: number;
  url: string;
  mimeType: string;
  fileName: string | null;
  fileSize: number;
  sortOrder: number;
  hasBinary?: boolean;
  isBinary?: boolean;
}

export type MediaUploadStatus = 'local-preview' | 'uploading' | 'uploaded' | 'failed' | 'removing';
export type MediaPreviewStatus = 'loading' | 'ready' | 'failed';

export interface LocalMediaPreview {
  id: string;
  /** Uploadable File (real converted JPEG when HEIC/HEIF/AVIF conversion succeeded; otherwise original). */
  file: File;
  /** Original File selected by the user (used for stable signature mapping). */
  originalFile: File;
  /** Universal local Data URL preview (data:image/...;base64,...). */
  localPreview: string;
  /** Backward-compatible alias synced with localPreview. */
  localPreviewUrl: string;
  /** Optional server URL once uploaded (/api/v1/media/<uuid>). */
  url?: string;
  /** Backend media_assets UUID returned by /api/v1/webapp/:slug/media/upload. */
  serverMediaId?: string | null;
  /** Permanent backend media URL (/api/v1/media/<uuid>). */
  serverMediaUrl?: string | null;
  mimeType: string;
  filename: string;
  isGif: boolean;
  status: MediaUploadStatus;
  previewStatus: MediaPreviewStatus;
  previewError: string | null;
  uploadStatus: MediaUploadStatus;
  uploadError: string | null;
  retryCount: number;
  convertedToJpeg?: boolean;
  serverUploadSupported: boolean;
  canvasFallbackTried?: boolean;
}

interface PendingUploadEntry {
  id: string;
  file: File;
  localPreview: string;
  localPreviewUrl: string;
  mimeType: string;
  filename: string;
  isGif: boolean;
  previewStatus: MediaPreviewStatus;
  previewError: string | null;
  status: 'local-preview' | 'uploading' | 'uploaded' | 'failed';
  uploadStatus: 'local-preview' | 'uploading' | 'uploaded' | 'failed';
  error: string | null;
  uploadError: string | null;
  retryCount: number;
  serverId: number | null;
  serverUrl: string | null;
  convertedToJpeg?: boolean;
  canvasFallbackTried?: boolean;
}

interface InternalPreviewRecord {
  id: string;
  sig: string;
  originalFile: File;
  file: File;
  localPreview: string;
  mimeType: string;
  filename: string;
  isGif: boolean;
  previewStatus: MediaPreviewStatus;
  previewError: string | null;
  uploadStatus: MediaUploadStatus;
  uploadError: string | null;
  serverMediaId: string | null;
  serverMediaUrl: string | null;
  retryCount: number;
  convertedToJpeg: boolean;
  serverUploadSupported: boolean;
  canvasFallbackTried: boolean;
}

const MAX_IMAGES_DEFAULT = 8;
const MAX_BYTES_DEFAULT = 5 * 1024 * 1024;
const UNIVERSAL_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif';

function revokeIfBlobUrl(url: string | null | undefined): void {
  if (url && typeof url === 'string' && url.toLowerCase().startsWith('blob:')) {
    try {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    } catch {
      // ignore revoke errors
    }
  }
}

export function formatMediaUploadHttpError(
  status: number,
  serverError?: string | null,
  maxFileBytes = MAX_BYTES_DEFAULT,
): string {
  const cleaned = typeof serverError === 'string' ? serverError.trim() : '';
  if (cleaned) return cleaned;
  const maxMb = Math.round(maxFileBytes / (1024 * 1024));
  if (status === 413) {
    return `Fayl hajmi ${maxMb} MB dan katta.`;
  }
  if (status === 415) {
    return 'Faqat JPG, PNG, WebP yoki GIF formatdagi rasmlar qabul qilinadi.';
  }
  if (status === 503) {
    return 'Media saqlash kanali sozlanmagan yoki bot kanalda admin emas.';
  }
  if (status === 400) {
    return 'Yuborilgan fayl noto‘g‘ri yoki o‘qib bo‘lmadi. JPG, PNG, WebP yoki GIF tanlang.';
  }
  return 'Serverga yuklab bo‘lmadi. Qayta urinib ko‘ring.';
}

export function getFileSignature(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

function generateClientMediaId(prefix = 'media'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function isGifFile(file: { type?: string | null; name?: string | null }): boolean {
  const mime = detectMimeTypeFromFile(file);
  return mime === 'image/gif' || (file.name || '').trim().toLowerCase().endsWith('.gif');
}

function toJpegFileName(originalName: string): string {
  const clean = (originalName || 'image').trim();
  const withoutExt = clean.replace(/\.(heic|heif|avif|png|webp|jpeg|jpg)$/i, '');
  return `${withoutExt || 'image'}.jpg`;
}

/**
 * Inspects the first 16 magic bytes of a browser File to detect true image MIME type
 * when file.type is empty/octet-stream. Never spoofs HTML/SVG or unknown bytes as images.
 */
async function detectFileMagicMime(file: File): Promise<string | null> {
  try {
    const slice = await file.slice(0, 16).arrayBuffer();
    const bytes = new Uint8Array(slice);
    if (bytes.length < 4) return null;

    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return 'image/png';
    }
    // GIF: GIF87a / GIF89a
    if (
      bytes.length >= 6 &&
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) &&
      bytes[5] === 0x61
    ) {
      return 'image/gif';
    }
    // WebP: RIFF....WEBP
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    // ISO BMFF (ftyp box): AVIF / HEIC / HEIF
    if (
      bytes.length >= 12 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!).toLowerCase();
      if (brand === 'avif' || brand === 'avis') return 'image/avif';
      if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx') return 'image/heic';
      if (brand === 'heif' || brand === 'mif1' || brand === 'msf1') return 'image/heif';
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Ensures a Data URL produced by FileReader has a verified safe image MIME prefix.
 * If Android/WebView returned `data:application/octet-stream;base64,...` or `data:;base64,...`,
 * swaps the header ONLY using a magic-byte verified image MIME.
 */
function ensureVerifiedImageDataUrl(rawDataUrl: string, magicMime: string | null): string {
  if (!rawDataUrl || typeof rawDataUrl !== 'string') return '';
  if (isSafeDataImageUrl(rawDataUrl)) return rawDataUrl;
  const commaIdx = rawDataUrl.indexOf(',');
  if (commaIdx < 0) return '';
  const header = rawDataUrl.slice(0, commaIdx).toLowerCase();
  const payload = rawDataUrl.slice(commaIdx + 1);
  if (
    magicMime &&
    header.includes(';base64') &&
    (header.startsWith('data:application/octet-stream') || header.startsWith('data:;'))
  ) {
    const candidate = `data:${magicMime};base64,${payload}`;
    return isSafeDataImageUrl(candidate) ? candidate : '';
  }
  return '';
}

/**
 * Universal local image reader using FileReader.readAsDataURL(file).
 * Works reliably across Android, iOS, Desktop browsers, and Telegram WebView.
 */
export function readFileAsDataUrl(file: File, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('O‘qish bekor qilindi', 'AbortError'));
      return;
    }
    const reader = new FileReader();
    const onAbort = () => {
      try {
        reader.abort();
      } catch {
        // ignore abort errors
      }
      reject(new DOMException('O‘qish bekor qilindi', 'AbortError'));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    reader.onload = () => {
      cleanup();
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result || !result.startsWith('data:')) {
        reject(new Error('Fayldan rasm ma’lumotini o‘qib bo‘lmadi.'));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => {
      cleanup();
      reject(reader.error || new Error('Faylni o‘qishda xatolik yuz berdi.'));
    };
    reader.onabort = () => {
      cleanup();
      reject(new DOMException('O‘qish bekor qilindi', 'AbortError'));
    };
    try {
      reader.readAsDataURL(file);
    } catch (err) {
      cleanup();
      reject(err instanceof Error ? err : new Error('FileReader ishga tushmadi.'));
    }
  });
}

/**
 * Draws a non-GIF image Data URL onto an offscreen canvas and encodes a real JPEG preview
 * (plus a real JPEG Blob when supported). NEVER call this on GIF images.
 */
export function createCanvasJpegPreview(
  dataUrl: string,
  maxDim = 1600,
  quality = 0.88,
): Promise<{ dataUrl: string; blob: Blob | null }> {
  return new Promise((resolve, reject) => {
    if (!dataUrl || dataUrl.toLowerCase().startsWith('data:image/gif;')) {
      reject(new Error('GIF fayllar Canvas orqali o‘girilmaydi.'));
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const rawW = img.naturalWidth || img.width;
        const rawH = img.naturalHeight || img.height;
        if (!rawW || !rawH) {
          reject(new Error('Rasm o‘lchamlarini aniqlab bo‘lmadi.'));
          return;
        }
        const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
        const width = Math.max(1, Math.round(rawW * scale));
        const height = Math.max(1, Math.round(rawH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas kontekstini ochib bo‘lmadi.'));
          return;
        }
        // Fill white backdrop so transparent PNG/WebP doesn't turn black in JPEG
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const jpegDataUrl = canvas.toDataURL('image/jpeg', quality);
        if (!isSafeDataImageUrl(jpegDataUrl)) {
          reject(new Error('Canvas JPEG yaratib bo‘lmadi.'));
          return;
        }
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob(
            (blob) => resolve({ dataUrl: jpegDataUrl, blob: blob && blob.size > 0 ? blob : null }),
            'image/jpeg',
            quality,
          );
        } else {
          resolve({ dataUrl: jpegDataUrl, blob: null });
        }
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Canvas konvertatsiya xatosi.'));
      }
    };
    img.onerror = () => {
      reject(new Error('Brauzer ushbu rasm formatini ochib bera olmadi.'));
    };
    img.src = dataUrl;
  });
}

async function prepareLocalPreviewData(
  file: File,
  signal: AbortSignal,
): Promise<{
  file: File;
  localPreview: string;
  mimeType: string;
  isGif: boolean;
  convertedToJpeg: boolean;
  serverUploadSupported: boolean;
  previewStatus: MediaPreviewStatus;
  previewError: string | null;
}> {
  let magicMime: string | null = null;
  try {
    magicMime = await detectFileMagicMime(file);
  } catch (err) {
    console.warn('[MediaPreview] arrayBuffer magic-byte inspection failed', {
      fileName: file.name || 'rasm',
      errorName: (err as { name?: string })?.name || 'Error',
      error: err instanceof Error ? err.message : String(err),
    });
    magicMime = null;
  }
  if (signal.aborted) throw new DOMException('Bekor qilindi', 'AbortError');

  const detectedMime = magicMime || detectMimeTypeFromFile(file);
  const gif = magicMime === 'image/gif' || (!magicMime && isGifFile(file));

  if (!magicMime && !isPreviewSupportedImageFile(file)) {
    return {
      file,
      localPreview: '',
      mimeType: detectedMime || file.type || 'application/octet-stream',
      isGif: false,
      convertedToJpeg: false,
      serverUploadSupported: false,
      previewStatus: 'failed',
      previewError: 'Faqat JPG, PNG, WebP yoki GIF rasmlari qabul qilinadi.',
    };
  }

  // If magic bytes were not readable/present and declared MIME is a non-image type, block strictly
  if (!magicMime && file.type && !isPreviewSupportedImageFile({ type: file.type, name: '' })) {
    return {
      file,
      localPreview: '',
      mimeType: file.type,
      isGif: false,
      convertedToJpeg: false,
      serverUploadSupported: false,
      previewStatus: 'failed',
      previewError: 'Fayl tarkibi haqiqiy rasm sifatida tasdiqlanmadi.',
    };
  }

  const serverAccepted = isServerAcceptedImageMime(detectedMime);
  const needsConversion = isHeicHeifOrAvif(detectedMime, file.name);

  let rawDataUrl = '';
  try {
    rawDataUrl = await readFileAsDataUrl(file, signal);
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError' || signal.aborted) {
      throw new DOMException('Bekor qilindi', 'AbortError');
    }
    const errName = (err as { name?: string })?.name || 'ReadError';
    console.warn('[MediaPreview] FileReader.readAsDataURL failed — keeping original File for upload', {
      fileName: file.name || 'rasm',
      mimeType: detectedMime || file.type || '',
      fileSize: file.size,
      errorName: errName,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      file,
      localPreview: '',
      mimeType: detectedMime || file.type || 'application/octet-stream',
      isGif: gif,
      convertedToJpeg: false,
      serverUploadSupported: serverAccepted,
      previewStatus: 'failed',
      previewError: needsConversion
        ? 'Bu qurilma HEIC/HEIF/AVIF faylini o‘qib bera olmadi. JPG, PNG, WebP yoki GIF tanlang.'
        : 'Rasmni ko‘rsatib bo‘lmadi',
    };
  }
  if (signal.aborted) throw new DOMException('Bekor qilindi', 'AbortError');

  const verifiedDataUrl = ensureVerifiedImageDataUrl(rawDataUrl, magicMime || detectedMime || null);
  if (!verifiedDataUrl) {
    return {
      file,
      localPreview: '',
      mimeType: detectedMime || file.type || 'application/octet-stream',
      isGif: gif,
      convertedToJpeg: false,
      serverUploadSupported: serverAccepted,
      previewStatus: 'failed',
      previewError: serverAccepted
        ? 'Rasmni ko‘rsatib bo‘lmadi'
        : 'Rasm ma’lumotlarini xavfsiz formatga o‘qib bo‘lmadi.',
    };
  }

  // GIF files: NEVER convert via Canvas so animation stays 100% intact
  if (gif) {
    return {
      file,
      localPreview: verifiedDataUrl,
      mimeType: 'image/gif',
      isGif: true,
      convertedToJpeg: false,
      serverUploadSupported: true,
      previewStatus: 'ready',
      previewError: null,
    };
  }

  // HEIC / HEIF / AVIF: try real Canvas JPEG conversion only if browser decoder supports it
  if (needsConversion) {
    try {
      const converted = await createCanvasJpegPreview(verifiedDataUrl, 1600, 0.88);
      if (signal.aborted) throw new DOMException('Bekor qilindi', 'AbortError');
      if (converted.blob) {
        const jpegFile = new File([converted.blob], toJpegFileName(file.name), {
          type: 'image/jpeg',
          lastModified: file.lastModified,
        });
        return {
          file: jpegFile,
          localPreview: converted.dataUrl,
          mimeType: 'image/jpeg',
          isGif: false,
          convertedToJpeg: true,
          serverUploadSupported: true,
          previewStatus: 'ready',
          previewError: null,
        };
      }
      // Preview decoded to real JPEG Data URL, though toBlob returned null
      return {
        file,
        localPreview: converted.dataUrl,
        mimeType: detectedMime || 'image/heic',
        isGif: false,
        convertedToJpeg: false,
        serverUploadSupported: false,
        previewStatus: 'ready',
        previewError: null,
      };
    } catch {
      return {
        file,
        localPreview: '',
        mimeType: detectedMime || 'image/heic',
        isGif: false,
        convertedToJpeg: false,
        serverUploadSupported: false,
        previewStatus: 'failed',
        previewError:
          'Bu qurilma HEIC/HEIF/AVIF formatini ochib bera olmadi. JPG, PNG, WebP yoki GIF formatini tanlang.',
      };
    }
  }

  return {
    file,
    localPreview: verifiedDataUrl,
    mimeType: detectedMime || 'image/jpeg',
    isGif: false,
    convertedToJpeg: false,
    serverUploadSupported: serverAccepted,
    previewStatus: 'ready',
    previewError: null,
  };
}

export interface LocalMediaPreviewOptions {
  /** Optional Private Channel Bridge endpoint (e.g. /api/v1/webapp/:slug/media/upload). */
  uploadEndpoint?: string | null;
  /** Returns auth headers (X-WebApp-Session / X-Telegram-Init-Data) for background uploads. */
  getUploadHeaders?: () => HeadersInit;
}

export interface LocalMediaPreviewController {
  items: LocalMediaPreview[];
  retryPreview: (id: string) => void;
  retryUpload: (id: string) => void;
  triggerCanvasFallback: (id: string) => void;
}

/**
 * Universal local media preview hook powered by FileReader.readAsDataURL(file).
 * Avoids URL.createObjectURL completely so Android, iOS, Desktop, and Telegram WebView
 * display previews reliably. Each file updates independently and cleans up on removal/unmount.
 */
export function useStableLocalMediaPreviews(files: File[]): LocalMediaPreview[] {
  const controller = useLocalMediaPreviewController(files);
  return controller.items;
}

export function useLocalMediaPreviewController(
  files: File[],
  options?: LocalMediaPreviewOptions,
): LocalMediaPreviewController {
  const recordsRef = useRef<Map<string, InternalPreviewRecord>>(new Map());
  const abortRef = useRef<Map<string, AbortController>>(new Map());
  const uploadAbortRef = useRef<Map<string, AbortController>>(new Map());
  const uploadEndpointRef = useRef<string | null>(options?.uploadEndpoint ?? null);
  const getUploadHeadersRef = useRef<(() => HeadersInit) | undefined>(options?.getUploadHeaders);
  const mountedRef = useRef(true);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    uploadEndpointRef.current = options?.uploadEndpoint ?? null;
    getUploadHeadersRef.current = options?.getUploadHeaders;
  }, [options?.uploadEndpoint, options?.getUploadHeaders]);

  const bump = useCallback(() => {
    if (mountedRef.current) setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const aborts = abortRef.current;
    const uploadAborts = uploadAbortRef.current;
    const records = recordsRef.current;
    return () => {
      mountedRef.current = false;
      for (const ctrl of aborts.values()) ctrl.abort();
      aborts.clear();
      for (const ctrl of uploadAborts.values()) ctrl.abort();
      uploadAborts.clear();
      for (const rec of records.values()) revokeIfBlobUrl(rec.localPreview);
      records.clear();
    };
  }, []);

  const startBackgroundUpload = useCallback(
    (sig: string) => {
      const endpoint = uploadEndpointRef.current;
      if (!endpoint) return;
      const rec = recordsRef.current.get(sig);
      // Do NOT block upload when local preview failed (e.g. Android NotReadableError on content://)
      if (!rec || !rec.serverUploadSupported || rec.previewStatus === 'loading') return;
      if (rec.uploadStatus === 'uploading' || rec.serverMediaId) return;

      const prevUpload = uploadAbortRef.current.get(sig);
      if (prevUpload) prevUpload.abort();

      const ctrl = new AbortController();
      uploadAbortRef.current.set(sig, ctrl);

      recordsRef.current.set(sig, {
        ...rec,
        uploadStatus: 'uploading',
        uploadError: null,
      });
      bump();

      const formData = new FormData();
      formData.append('images', rec.file);
      const headers = getUploadHeadersRef.current ? getUploadHeadersRef.current() : undefined;

      void fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: formData,
        signal: ctrl.signal,
      })
        .then(async (res) => {
          const payload = (await res.json().catch(() => ({}))) as {
            id?: string;
            url?: string;
            telegramFileId?: string | null;
            mimeType?: string;
            error?: string;
          };
          if (!mountedRef.current || ctrl.signal.aborted) return;
          const latest = recordsRef.current.get(sig);
          if (!latest) return;

          if (!res.ok || !payload.id || !payload.url) {
            recordsRef.current.set(sig, {
              ...latest,
              uploadStatus: 'failed',
              uploadError: formatMediaUploadHttpError(res.status, payload.error),
              retryCount: latest.retryCount + 1,
            });
            bump();
            return;
          }

          // Keep localPreview intact; store canonical /api/v1/media/<uuid> URL & UUID
          recordsRef.current.set(sig, {
            ...latest,
            uploadStatus: 'uploaded',
            uploadError: null,
            serverMediaId: payload.id,
            serverMediaUrl: payload.url,
          });
          bump();
        })
        .catch((err) => {
          if ((err as { name?: string })?.name === 'AbortError') return;
          if (!mountedRef.current) return;
          const latest = recordsRef.current.get(sig);
          if (!latest) return;
          recordsRef.current.set(sig, {
            ...latest,
            uploadStatus: 'failed',
            uploadError: 'Internet aloqasi uzildi. Qayta urinib ko‘ring.',
            retryCount: latest.retryCount + 1,
          });
          bump();
        })
        .finally(() => {
          if (uploadAbortRef.current.get(sig) === ctrl) {
            uploadAbortRef.current.delete(sig);
          }
        });
    },
    [bump],
  );

  const loadRecord = useCallback(
    (sig: string, originalFile: File, isRetry = false) => {
      const prevAbort = abortRef.current.get(sig);
      if (prevAbort) prevAbort.abort();

      const existing = recordsRef.current.get(sig);
      // Preserve active/completed upload when retrying only the local preview
      const shouldPreserveUpload = Boolean(
        isRetry && existing && (existing.serverMediaId || existing.uploadStatus === 'uploading'),
      );
      if (!shouldPreserveUpload) {
        const prevUploadAbort = uploadAbortRef.current.get(sig);
        if (prevUploadAbort) {
          prevUploadAbort.abort();
          uploadAbortRef.current.delete(sig);
        }
      }

      const ctrl = new AbortController();
      abortRef.current.set(sig, ctrl);

      const id = existing?.id || generateClientMediaId('local');
      const detectedMime = detectMimeTypeFromFile(originalFile);
      const serverAccepted = isServerAcceptedImageMime(detectedMime);

      recordsRef.current.set(sig, {
        id,
        sig,
        originalFile,
        file: existing?.convertedToJpeg ? existing.file : originalFile,
        localPreview: existing?.localPreview || '',
        mimeType: detectedMime || originalFile.type || 'image/jpeg',
        filename: originalFile.name || 'rasm',
        isGif: isGifFile(originalFile),
        previewStatus: 'loading',
        previewError: null,
        uploadStatus: shouldPreserveUpload && existing ? existing.uploadStatus : 'local-preview',
        uploadError: shouldPreserveUpload && existing ? existing.uploadError : null,
        serverMediaId: shouldPreserveUpload && existing ? existing.serverMediaId : existing?.serverMediaId ?? null,
        serverMediaUrl: shouldPreserveUpload && existing ? existing.serverMediaUrl : existing?.serverMediaUrl ?? null,
        retryCount: isRetry ? (existing?.retryCount || 0) + 1 : existing?.retryCount || 0,
        convertedToJpeg: existing?.convertedToJpeg || false,
        serverUploadSupported: serverAccepted,
        canvasFallbackTried: isRetry ? false : existing?.canvasFallbackTried || false,
      });
      bump();

      void prepareLocalPreviewData(originalFile, ctrl.signal)
        .then((result) => {
          if (!mountedRef.current || ctrl.signal.aborted) return;
          const current = recordsRef.current.get(sig);
          if (!current) return;
          const nextUploadStatus: MediaUploadStatus =
            !result.serverUploadSupported && !current.serverMediaId
              ? 'failed'
              : current.uploadStatus;
          recordsRef.current.set(sig, {
            ...current,
            file: result.file,
            localPreview: result.localPreview || current.localPreview,
            mimeType: result.mimeType,
            isGif: result.isGif,
            previewStatus: result.previewStatus,
            previewError: result.previewError,
            uploadStatus: nextUploadStatus,
            uploadError:
              !result.serverUploadSupported && !current.serverMediaId
                ? result.previewError || 'Bu format serverga yuklash uchun mos emas.'
                : current.uploadError,
            convertedToJpeg: result.convertedToJpeg,
            serverUploadSupported: result.serverUploadSupported,
          });
          bump();
          // Always upload server-accepted Files even if local preview failed (NotReadableError)
          if (
            result.serverUploadSupported &&
            uploadEndpointRef.current &&
            !current.serverMediaId &&
            current.uploadStatus !== 'uploading'
          ) {
            startBackgroundUpload(sig);
          }
        })
        .catch((err) => {
          if ((err as { name?: string })?.name === 'AbortError') return;
          if (!mountedRef.current) return;
          const current = recordsRef.current.get(sig);
          if (!current) return;
          const fallbackMime = detectMimeTypeFromFile(current.originalFile);
          const canStillUpload = isServerAcceptedImageMime(fallbackMime);
          console.error('[MediaPreview] FileReader preview failed', {
            mediaId: current.id,
            fileName: current.filename,
            errorName: (err as { name?: string })?.name || 'Error',
            error: err instanceof Error ? err.message : String(err),
          });
          recordsRef.current.set(sig, {
            ...current,
            previewStatus: 'failed',
            previewError: 'Rasmni ko‘rsatib bo‘lmadi',
            serverUploadSupported: canStillUpload,
            uploadStatus: canStillUpload ? current.uploadStatus : 'failed',
            uploadError: canStillUpload
              ? current.uploadError
              : 'Faqat JPG, PNG, WebP yoki GIF formatdagi rasmlar qabul qilinadi.',
          });
          bump();
          if (
            canStillUpload &&
            uploadEndpointRef.current &&
            !current.serverMediaId &&
            current.uploadStatus !== 'uploading'
          ) {
            startBackgroundUpload(sig);
          }
        })
        .finally(() => {
          if (abortRef.current.get(sig) === ctrl) {
            abortRef.current.delete(sig);
          }
        });
    },
    [bump, startBackgroundUpload],
  );

  // Sync newly added files and clean up removed files
  useEffect(() => {
    const activeKeys = new Set<string>();
    for (const file of files) {
      const sig = getFileSignature(file);
      activeKeys.add(sig);
      if (!recordsRef.current.has(sig)) {
        loadRecord(sig, file, false);
      }
    }
    let removed = false;
    for (const sig of Array.from(recordsRef.current.keys())) {
      if (!activeKeys.has(sig)) {
        const ctrl = abortRef.current.get(sig);
        if (ctrl) {
          ctrl.abort();
          abortRef.current.delete(sig);
        }
        const upCtrl = uploadAbortRef.current.get(sig);
        if (upCtrl) {
          upCtrl.abort();
          uploadAbortRef.current.delete(sig);
        }
        const oldRec = recordsRef.current.get(sig);
        if (oldRec) revokeIfBlobUrl(oldRec.localPreview);
        recordsRef.current.delete(sig);
        removed = true;
      }
    }
    if (removed) bump();
  }, [files, loadRecord, bump]);

  const retryPreview = useCallback(
    (id: string) => {
      for (const rec of recordsRef.current.values()) {
        if (rec.id === id) {
          loadRecord(rec.sig, rec.originalFile, true);
          return;
        }
      }
    },
    [loadRecord],
  );

  const retryUpload = useCallback(
    (id: string) => {
      for (const rec of recordsRef.current.values()) {
        if (rec.id === id) {
          recordsRef.current.set(rec.sig, {
            ...rec,
            uploadStatus: 'local-preview',
            uploadError: null,
            serverMediaId: null,
            serverMediaUrl: null,
          });
          bump();
          startBackgroundUpload(rec.sig);
          return;
        }
      }
    },
    [bump, startBackgroundUpload],
  );

  const triggerCanvasFallback = useCallback(
    (id: string) => {
      for (const rec of recordsRef.current.values()) {
        if (rec.id !== id) continue;
        // NEVER convert GIFs with Canvas (must keep animation intact)
        if (rec.isGif || rec.canvasFallbackTried || !rec.localPreview) return;
        recordsRef.current.set(rec.sig, { ...rec, canvasFallbackTried: true });
        void createCanvasJpegPreview(rec.localPreview, 1600, 0.88)
          .then((converted) => {
            if (!mountedRef.current) return;
            const latest = recordsRef.current.get(rec.sig);
            if (!latest) return;
            recordsRef.current.set(rec.sig, {
              ...latest,
              localPreview: converted.dataUrl,
              mimeType: 'image/jpeg',
              previewStatus: 'ready',
              previewError: null,
              convertedToJpeg: Boolean(converted.blob),
              file: converted.blob
                ? new File([converted.blob], toJpegFileName(latest.filename), {
                    type: 'image/jpeg',
                    lastModified: latest.originalFile.lastModified,
                  })
                : latest.file,
            });
            bump();
          })
          .catch(() => {
            if (!mountedRef.current) return;
            const latest = recordsRef.current.get(rec.sig);
            if (!latest) return;
            recordsRef.current.set(rec.sig, {
              ...latest,
              previewStatus: 'failed',
              previewError: 'Rasmni brauzerda ko‘rsatib bo‘lmadi.',
            });
            bump();
          });
        return;
      }
    },
    [bump],
  );

  const items = useMemo<LocalMediaPreview[]>(() => {
    void version;
    return files.map((file) => {
      const sig = getFileSignature(file);
      const rec = recordsRef.current.get(sig);
      const detectedMime = detectMimeTypeFromFile(file);
      if (!rec) {
        return {
          id: `pending_${sig}`,
          file,
          originalFile: file,
          localPreview: '',
          localPreviewUrl: '',
          serverMediaId: null,
          serverMediaUrl: null,
          mimeType: detectedMime || file.type || 'image/jpeg',
          filename: file.name || 'rasm',
          isGif: isGifFile(file),
          status: 'local-preview',
          previewStatus: 'loading',
          previewError: null,
          uploadStatus: 'local-preview',
          uploadError: null,
          retryCount: 0,
          serverUploadSupported: isServerAcceptedImageMime(detectedMime),
        };
      }
      // Do NOT mask uploadStatus with preview failure when the server-accepted File can still upload
      const effectiveStatus: MediaUploadStatus =
        rec.serverMediaId
          ? 'uploaded'
          : !rec.serverUploadSupported
            ? 'failed'
            : rec.uploadStatus;
      return {
        id: rec.id,
        file: rec.file,
        originalFile: rec.originalFile,
        localPreview: rec.localPreview,
        localPreviewUrl: rec.localPreview,
        url: rec.serverMediaUrl || undefined,
        serverMediaId: rec.serverMediaId,
        serverMediaUrl: rec.serverMediaUrl,
        mimeType: rec.mimeType,
        filename: rec.filename,
        isGif: rec.isGif,
        status: effectiveStatus,
        previewStatus: rec.previewStatus,
        previewError: rec.previewError,
        uploadStatus: effectiveStatus,
        uploadError: rec.uploadError,
        retryCount: rec.retryCount,
        convertedToJpeg: rec.convertedToJpeg,
        serverUploadSupported: rec.serverUploadSupported,
        canvasFallbackTried: rec.canvasFallbackTried,
      };
    });
  }, [files, version]);

  return { items, retryPreview, retryUpload, triggerCanvasFallback };
}

interface LocalImageUploaderProps {
  files: File[];
  onChange: (next: File[]) => void;
  /** Optional externally managed previews (avoids duplicating FileReader work in parent). */
  previews?: LocalMediaPreview[];
  onRetryPreview?: (id: string) => void;
  onRetryUpload?: (id: string) => void;
  onCanvasFallback?: (id: string) => void;
  maxImages?: number;
  maxFileBytes?: number;
  onWarning?: (msg: string) => void;
  disabled?: boolean;
}

export function LocalImageUploader({
  files,
  onChange,
  previews: externalPreviews,
  onRetryPreview,
  onRetryUpload,
  onCanvasFallback,
  maxImages = MAX_IMAGES_DEFAULT,
  maxFileBytes = MAX_BYTES_DEFAULT,
  onWarning,
  disabled = false,
}: LocalImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [localError, setLocalError] = useState<string>('');
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  // Only create internal FileReader previews if parent did not supply canonical previews
  const internalController = useLocalMediaPreviewController(externalPreviews ? [] : files);
  const previews = externalPreviews ?? internalController.items;
  const handleRetryPreview = onRetryPreview ?? internalController.retryPreview;
  const handleRetryUpload = onRetryUpload ?? internalController.retryUpload;
  const handleCanvasFallback = onCanvasFallback ?? internalController.triggerCanvasFallback;

  const notifyWarn = (msg: string) => {
    setLocalError(msg);
    onWarning?.(msg);
  };

  const processSelectedFiles = (selected: File[]) => {
    if (selected.length === 0 || disabled) return;

    setLocalError('');
    const maxMb = Math.round(maxFileBytes / (1024 * 1024));
    const existingKeys = new Set(files.map(getFileSignature));
    const accepted: File[] = [];
    let rejectedType = false;
    let rejectedSize = false;
    let skippedDuplicate = false;

    for (const file of selected) {
      if (!isPreviewSupportedImageFile(file)) {
        rejectedType = true;
        continue;
      }
      if (file.size <= 0 || file.size > maxFileBytes) {
        rejectedSize = true;
        continue;
      }
      const sig = getFileSignature(file);
      if (existingKeys.has(sig)) {
        skippedDuplicate = true;
        continue;
      }
      existingKeys.add(sig);
      accepted.push(file);
    }

    const remaining = Math.max(0, maxImages - files.length);
    const toAdd = accepted.slice(0, remaining);
    const overflowed = accepted.length > remaining;

    if (toAdd.length > 0) {
      onChange([...files, ...toAdd]);
    }

    if (overflowed) {
      notifyWarn(`Maksimal ${maxImages} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`);
    } else if (rejectedType) {
      notifyWarn('Faqat JPG, PNG, WebP, GIF, AVIF yoki HEIC/HEIF formatdagi rasmlarni yuklash mumkin.');
    } else if (rejectedSize) {
      notifyWarn(`Har bir rasm hajmi maksimal ${maxMb} MB bo‘lishi kerak.`);
    } else if (skippedDuplicate) {
      notifyWarn('Takroriy rasm o‘tkazib yuborildi.');
    }
  };

  const handleFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    processSelectedFiles(selected);
  };

  const handleDragOver = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled && files.length < maxImages) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer?.files || []);
    processSelectedFiles(dropped);
  };

  const moveById = (mediaId: string, dir: -1 | 1) => {
    const idx = previews.findIndex((p) => p.id === mediaId);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= files.length) return;
    const copy = [...files];
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    onChange(copy);
  };

  const setAsMainById = (mediaId: string) => {
    const idx = previews.findIndex((p) => p.id === mediaId);
    if (idx <= 0 || idx >= files.length) return;
    const picked = files[idx]!;
    const rest = files.filter((_, i) => i !== idx);
    onChange([picked, ...rest]);
  };

  const removeById = (mediaId: string) => {
    const idx = previews.findIndex((p) => p.id === mediaId);
    if (idx < 0) return;
    setLocalError('');
    setLightboxIdx((prev) => {
      if (prev === null) return null;
      const nextCount = files.length - 1;
      if (nextCount <= 0) return null;
      if (prev === idx) return Math.min(prev, nextCount - 1);
      if (prev > idx) return prev - 1;
      return prev;
    });
    onChange(files.filter((_, i) => i !== idx));
  };

  const maxMb = Math.round(maxFileBytes / (1024 * 1024));
  const atLimit = files.length >= maxImages;
  const pct = Math.min(100, Math.round((files.length / maxImages) * 100));

  const readyLightboxItems = previews
    .filter((p) => Boolean(p.localPreview || p.url))
    .map((p, i) => ({
      id: p.id,
      url: p.localPreview || p.url || '',
      fallbackUrl: p.localPreview && p.url ? p.url : null,
      alt: p.filename || `Rasm ${i + 1}`,
      fileName: p.filename,
      mimeType: p.mimeType,
      isGif: p.isGif,
    }));

  const openLightboxForItem = (itemId: string) => {
    const idx = readyLightboxItems.findIndex((r) => r.id === itemId);
    if (idx >= 0) setLightboxIdx(idx);
  };

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-500 dark:text-[#94A3B8]">
          Kamida 1 ta rasm · Birinchi rasm asosiy bo‘ladi
        </span>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
            atLimit
              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              : 'bg-emerald-500/12 text-emerald-700 dark:text-[#10B981]'
          }`}
        >
          {files.length}/{maxImages}
        </span>
      </div>

      {/* Subtle Progress Bar */}
      <div className="h-1 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-[#1E293B]">
        <div
          className={`h-full rounded-full transition-all duration-200 ${
            atLimit ? 'bg-amber-500' : 'bg-emerald-500'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={UNIVERSAL_IMAGE_ACCEPT}
        multiple
        disabled={disabled || atLimit}
        onChange={handleFiles}
        className="sr-only"
        aria-label="Rasm yoki GIF fayllarini tanlash"
      />

      {!atLimit ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`group relative w-full flex flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-50 ${
            isDragging
              ? 'border-emerald-500 bg-emerald-500/12 scale-[1.01]'
              : 'border-slate-300 dark:border-[#243249] bg-slate-50/80 dark:bg-[#111C30]/80 hover:border-emerald-500/75 hover:bg-emerald-500/5 dark:hover:bg-emerald-500/10'
          }`}
        >
          <span
            className={`absolute top-3 right-3 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
              isDragging
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-slate-200/80 text-slate-600 dark:bg-[#172338] dark:text-[#94A3B8]'
            }`}
          >
            {files.length}/{maxImages}
          </span>

          <span
            className={`flex h-12 w-12 items-center justify-center rounded-2xl transition-transform duration-150 ${
              isDragging
                ? 'bg-emerald-500 text-slate-950 scale-110'
                : 'bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/15 dark:text-[#10B981] group-hover:scale-105'
            }`}
          >
            {isDragging ? (
              <UploadCloud className="h-6 w-6" aria-hidden="true" />
            ) : (
              <ImagePlus className="h-6 w-6" aria-hidden="true" />
            )}
          </span>
          <div className="space-y-1">
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
              {isDragging
                ? 'Fayllarni shu yerga qo‘yib yuboring'
                : files.length === 0
                  ? 'Rasm yoki GIF yuklang'
                  : 'Yana rasm yoki GIF qo‘shish'}
            </p>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
              Fayllarni shu yerga tashlang yoki tanlash uchun bosing
            </p>
            <p className="text-[11px] text-slate-400 dark:text-[#64748B]">
              JPG, PNG, WebP, GIF · Maks. {maxMb} MB / fayl
            </p>
          </div>
        </button>
      ) : (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          Maksimal {maxImages} ta rasm chegarasiga yetdingiz. Yangi rasm qo‘shish uchun avval birortasini o‘chiring.
        </div>
      )}

      {previews.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {previews.map((item, idx) => {
            const displaySrc = item.localPreview || item.url || '';
            const fallbackSrc = item.localPreview && item.url ? item.url : null;
            const showPreviewFallback = !displaySrc && item.previewStatus === 'failed';
            return (
              <div
                key={item.id}
                className={`group relative aspect-square overflow-hidden rounded-xl border bg-slate-100 dark:bg-[#111C30] transition-all ${
                  item.uploadStatus === 'failed' || (item.previewStatus === 'failed' && !item.url)
                    ? 'border-rose-500/75 ring-1 ring-rose-500/30'
                    : idx === 0
                      ? 'border-emerald-500/70 ring-1 ring-emerald-500/30'
                      : 'border-slate-200 dark:border-[#1E293B]'
                }`}
              >
                {item.previewStatus === 'loading' && !displaySrc ? (
                  <div className="h-full w-full flex flex-col items-center justify-center gap-1.5 text-slate-500 dark:text-slate-400">
                    <Loader2 className="h-5 w-5 animate-spin text-emerald-500" aria-hidden="true" />
                    <span className="text-[9px] font-medium">Yuklanmoqda...</span>
                  </div>
                ) : showPreviewFallback ? (
                  <ImageWithFallback
                    src=""
                    alt={item.previewError || 'Rasmni ko‘rsatib bo‘lmadi'}
                    mediaId={item.id}
                    fileName={item.filename}
                    sourceKind="localPreview"
                    compact
                    onRetry={() => handleRetryPreview(item.id)}
                    className="h-full w-full"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => openLightboxForItem(item.id)}
                    aria-label={`${idx + 1}-rasmni katta ko‘rish`}
                    className="h-full w-full block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500"
                  >
                    <ImageWithFallback
                      src={displaySrc}
                      fallbackSrc={fallbackSrc}
                      alt={`Rasm ${idx + 1}`}
                      mediaId={item.id}
                      fileName={item.filename}
                      sourceKind={item.localPreview ? 'localPreview' : 'serverUrl'}
                      fallbackKind="serverUrl"
                      compact
                      onImageError={(info) => {
                        if (info.stage === 'primary' && !item.isGif && !item.canvasFallbackTried) {
                          handleCanvasFallback(item.id);
                        }
                      }}
                      onRetry={() => handleRetryPreview(item.id)}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  </button>
                )}

                {idx === 0 ? (
                  <span className="pointer-events-none absolute top-1.5 left-1.5 inline-flex items-center gap-0.5 rounded-full bg-emerald-600/95 px-2 py-0.5 text-[10px] font-semibold leading-none text-white shadow-sm">
                    ★ Asosiy
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => setAsMainById(item.id)}
                    aria-label={`${idx + 1}-rasmni asosiy qilish`}
                    title="Asosiy qilish"
                    className="absolute top-1.5 left-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-emerald-600 disabled:opacity-40"
                  >
                    <Star className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}

                {item.isGif && (
                  <span className="pointer-events-none absolute bottom-8 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none text-white backdrop-blur-sm">
                    GIF
                  </span>
                )}

                {!item.isGif && item.convertedToJpeg && (
                  <span className="pointer-events-none absolute bottom-8 left-1.5 rounded-md bg-sky-600/85 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none text-white backdrop-blur-sm">
                    JPG
                  </span>
                )}

                {item.uploadStatus === 'uploading' && (
                  <span
                    className="pointer-events-none absolute bottom-8 right-1.5 inline-flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-white backdrop-blur-sm"
                    title="Serverga yuklanmoqda"
                  >
                    <Loader2 className="h-2.5 w-2.5 animate-spin text-emerald-400" aria-hidden="true" />
                    ...
                  </span>
                )}

                {item.uploadStatus === 'uploaded' && item.serverMediaId && (
                  <span
                    className="pointer-events-none absolute bottom-8 right-1.5 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-black/60"
                    title="Serverda saqlandi"
                    aria-label="Serverda saqlandi"
                  />
                )}

                {item.uploadStatus === 'failed' && item.serverUploadSupported && item.uploadError && (
                  <button
                    type="button"
                    onClick={() => handleRetryUpload(item.id)}
                    title={item.uploadError}
                    className="absolute bottom-8 right-1.5 inline-flex items-center gap-0.5 rounded-md bg-rose-600/90 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-white shadow-sm hover:bg-rose-500"
                  >
                    <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                    Qayta
                  </button>
                )}

                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => removeById(item.id)}
                  aria-label={`${idx + 1}-rasmni o‘chirish`}
                  title="Rasmni o‘chirish"
                  className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40"
                >
                  <X className="h-3.5 w-3.5" />
                </button>

                {previews.length > 1 && (
                  <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pt-4 pb-1.5">
                    <button
                      type="button"
                      disabled={disabled || idx === 0}
                      onClick={() => moveById(item.id, -1)}
                      aria-label="Oldingi pozitsiyaga surish"
                      title="Chapga surish"
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-emerald-600 disabled:opacity-25"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="font-mono text-[10px] font-semibold tabular-nums text-white/95">
                      {idx + 1}
                    </span>
                    <button
                      type="button"
                      disabled={disabled || idx === previews.length - 1}
                      onClick={() => moveById(item.id, 1)}
                      aria-label="Keyingi pozitsiyaga surish"
                      title="O‘ngga surish"
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-emerald-600 disabled:opacity-25"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {previews.some((p) => p.uploadStatus === 'failed' && (p.uploadError || p.previewError)) && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-500" aria-hidden="true" />
          <span className="leading-snug">
            {previews.find((p) => p.uploadStatus === 'failed' && p.uploadError)?.uploadError ||
              previews.find((p) => p.uploadStatus === 'failed' && p.previewError)?.previewError}
          </span>
        </div>
      )}

      {localError && (
        <p
          role="alert"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
        >
          {localError}
        </p>
      )}

      <MediaLightbox
        open={lightboxIdx !== null && readyLightboxItems.length > 0}
        initialIndex={lightboxIdx ?? 0}
        onClose={() => setLightboxIdx(null)}
        title="Yuklangan media"
        items={readyLightboxItems}
      />
    </div>
  );
}

interface ServerImageUploaderProps {
  listingId: number;
  items: ListingImageItem[];
  onChange: (next: ListingImageItem[]) => void;
  getHeaders?: () => HeadersInit;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  maxImages?: number;
  maxFileBytes?: number;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
  disabled?: boolean;
}

export function ServerImageUploader({
  listingId,
  items,
  onChange,
  getHeaders,
  fetchFn,
  maxImages = MAX_IMAGES_DEFAULT,
  maxFileBytes = MAX_BYTES_DEFAULT,
  onNotify,
  disabled = false,
}: ServerImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [pendingEntries, setPendingEntries] = useState<PendingUploadEntry[]>([]);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [reordering, setReordering] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const deletedPendingIdsRef = useRef<Set<string>>(new Set());
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const inFlightIdsRef = useRef<Set<string>>(new Set());
  const itemsRef = useRef<ListingImageItem[]>(items);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const doFetch = fetchFn || fetch;

  // Cleanup all in-flight uploads / FileReaders on unmount
  useEffect(() => {
    mountedRef.current = true;
    const controllers = abortControllersRef.current;
    const inFlight = inFlightIdsRef.current;
    return () => {
      mountedRef.current = false;
      for (const ctrl of controllers.values()) ctrl.abort();
      controllers.clear();
      inFlight.clear();
    };
  }, []);

  const buildHeaders = (json = false): HeadersInit => {
    const base = (getHeaders ? getHeaders() : {}) as Record<string, string>;
    if (json) {
      return { ...base, 'Content-Type': 'application/json' };
    }
    return base;
  };

  const uploadSingleEntry = useCallback(
    async (entryId: string, uploadFile: File, alreadyServerId: number | null) => {
      if (
        deletedPendingIdsRef.current.has(entryId) ||
        alreadyServerId !== null ||
        inFlightIdsRef.current.has(entryId)
      ) {
        return;
      }

      inFlightIdsRef.current.add(entryId);
      const controller = new AbortController();
      abortControllersRef.current.set(entryId, controller);
      const knownIdsBefore = new Set(itemsRef.current.map((i) => i.id));

      setPendingEntries((prev) =>
        prev.map((p) =>
          p.id === entryId
            ? {
                ...p,
                status: 'uploading',
                uploadStatus: 'uploading',
                error: null,
                uploadError: null,
                retryCount: p.status === 'failed' ? p.retryCount + 1 : p.retryCount,
              }
            : p,
        ),
      );

      const formData = new FormData();
      formData.append('images', uploadFile);

      try {
        const res = await doFetch(`/api/v1/listings/${listingId}/images`, {
          method: 'POST',
          credentials: 'include',
          headers: buildHeaders(false),
          body: formData,
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as {
          images?: ListingImageItem[];
          uploaded?: ListingImageItem[];
          id?: number;
          url?: string;
          error?: string;
        };

        if (!mountedRef.current || deletedPendingIdsRef.current.has(entryId)) {
          return;
        }

        if (!res.ok) {
          const msg = formatMediaUploadHttpError(res.status, body.error, maxFileBytes);
          setPendingEntries((prev) =>
            prev.map((p) =>
              p.id === entryId
                ? { ...p, status: 'failed', uploadStatus: 'failed', error: msg, uploadError: msg }
                : p,
            ),
          );
          onNotify?.(msg, 'error');
          return;
        }

        const returnedImages = body.images || [];
        // Prefer exact uploaded array / id returned by server; fall back to diff against pre-upload IDs
        const matchedServer =
          body.uploaded?.[0] ||
          (body.id ? returnedImages.find((img) => img.id === body.id) : undefined) ||
          returnedImages.find((img) => !knownIdsBefore.has(img.id)) ||
          returnedImages[returnedImages.length - 1];

        if (returnedImages.length > 0) {
          onChange(returnedImages);
        }

        if (matchedServer) {
          // STRICT RULE: KEEP localPreview even AFTER server upload succeeds!
          // It is cleared ONLY on explicit delete or unmount.
          setPendingEntries((prev) =>
            prev.map((p) =>
              p.id === entryId
                ? {
                    ...p,
                    status: 'uploaded',
                    uploadStatus: 'uploaded',
                    error: null,
                    uploadError: null,
                    serverId: matchedServer.id,
                    serverUrl: normalizeMediaUrl(matchedServer.url),
                  }
                : p,
            ),
          );
          onNotify?.('Rasm yuklandi.', 'success');
        } else {
          const msg = 'Server rasm URL qaytarmadi.';
          setPendingEntries((prev) =>
            prev.map((p) =>
              p.id === entryId
                ? { ...p, status: 'failed', uploadStatus: 'failed', error: msg, uploadError: msg }
                : p,
            ),
          );
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (!mountedRef.current || deletedPendingIdsRef.current.has(entryId)) return;
        const msg = 'Tarmoq xatosi.';
        setPendingEntries((prev) =>
          prev.map((p) =>
            p.id === entryId
              ? { ...p, status: 'failed', uploadStatus: 'failed', error: msg, uploadError: msg }
              : p,
          ),
        );
        onNotify?.('Rasm yuklashda tarmoq xatosi yuz berdi.', 'error');
      } finally {
        inFlightIdsRef.current.delete(entryId);
        abortControllersRef.current.delete(entryId);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listingId, onChange, onNotify],
  );

  const enqueueFiles = (selected: File[]) => {
    if (selected.length === 0 || disabled) return;

    const maxMb = Math.round(maxFileBytes / (1024 * 1024));
    const activePendingCount = pendingEntries.filter((p) => p.status !== 'uploaded').length;
    const remaining = Math.max(0, maxImages - items.length - activePendingCount);
    if (remaining <= 0) {
      onNotify?.(`Maksimal ${maxImages} ta rasm qabul qilinadi.`, 'error');
      return;
    }

    const accepted: File[] = [];
    for (const file of selected) {
      if (!isPreviewSupportedImageFile(file)) {
        onNotify?.(
          'Faqat JPG, PNG, WebP, GIF, AVIF yoki HEIC/HEIF formatdagi rasmlarni yuklash mumkin.',
          'error',
        );
        continue;
      }
      if (file.size <= 0 || file.size > maxFileBytes) {
        onNotify?.(`Har bir rasm hajmi maksimal ${maxMb} MB bo‘lishi kerak.`, 'error');
        continue;
      }
      accepted.push(file);
    }

    const toAdd = accepted.slice(0, remaining);
    if (accepted.length > remaining) {
      onNotify?.(`Maksimal ${maxImages} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`, 'info');
    }
    if (toAdd.length === 0) return;

    for (const file of toAdd) {
      const id = generateClientMediaId('up');
      const ctrl = new AbortController();
      abortControllersRef.current.set(id, ctrl);
      const detectedMime = detectMimeTypeFromFile(file);

      const placeholder: PendingUploadEntry = {
        id,
        file,
        localPreview: '',
        localPreviewUrl: '',
        mimeType: detectedMime || file.type || 'image/jpeg',
        filename: file.name || 'rasm',
        isGif: isGifFile(file),
        previewStatus: 'loading',
        previewError: null,
        status: 'local-preview',
        uploadStatus: 'local-preview',
        error: null,
        uploadError: null,
        retryCount: 0,
        serverId: null,
        serverUrl: null,
      };
      setPendingEntries((prev) => [...prev, placeholder]);

      void prepareLocalPreviewData(file, ctrl.signal)
        .then((result) => {
          if (!mountedRef.current || deletedPendingIdsRef.current.has(id)) return;
          const canUpload = result.serverUploadSupported;
          setPendingEntries((prev) =>
            prev.map((p) =>
              p.id === id
                ? {
                    ...p,
                    file: result.file,
                    localPreview: result.localPreview,
                    localPreviewUrl: result.localPreview,
                    mimeType: result.mimeType,
                    isGif: result.isGif,
                    convertedToJpeg: result.convertedToJpeg,
                    previewStatus: result.previewStatus,
                    previewError: result.previewError,
                    status: canUpload ? 'local-preview' : 'failed',
                    uploadStatus: canUpload ? 'local-preview' : 'failed',
                    error: canUpload
                      ? null
                      : result.previewError || 'Bu format serverga yuklash uchun mos emas.',
                    uploadError: canUpload
                      ? null
                      : result.previewError || 'Bu format serverga yuklash uchun mos emas.',
                  }
                : p,
            ),
          );
          if (canUpload) {
            void uploadSingleEntry(id, result.file, null);
          } else {
            onNotify?.(
              result.previewError || 'Faqat JPG, PNG, WebP yoki GIF yuklash mumkin.',
              'error',
            );
          }
        })
        .catch((err) => {
          if ((err as { name?: string })?.name === 'AbortError') return;
          if (!mountedRef.current || deletedPendingIdsRef.current.has(id)) return;
          const fallbackMime = detectMimeTypeFromFile(file);
          const canUpload = isServerAcceptedImageMime(fallbackMime);
          console.error('[MediaPreview] ServerImageUploader preview failed', {
            mediaId: id,
            fileName: file.name || 'rasm',
            errorName: (err as { name?: string })?.name || 'Error',
            error: err instanceof Error ? err.message : String(err),
          });
          setPendingEntries((prev) =>
            prev.map((p) =>
              p.id === id
                ? {
                    ...p,
                    previewStatus: 'failed',
                    previewError: 'Rasmni ko‘rsatib bo‘lmadi',
                    status: canUpload ? 'local-preview' : 'failed',
                    uploadStatus: canUpload ? 'local-preview' : 'failed',
                    error: canUpload ? null : 'Faqat JPG, PNG, WebP yoki GIF yuklash mumkin.',
                    uploadError: canUpload ? null : 'Faqat JPG, PNG, WebP yoki GIF yuklash mumkin.',
                  }
                : p,
            ),
          );
          if (canUpload) {
            void uploadSingleEntry(id, file, null);
          } else {
            onNotify?.('Faqat JPG, PNG, WebP yoki GIF yuklash mumkin.', 'error');
          }
        });
    }
  };

  // STRICT PRIORITY: keep localPreview cached for matching uploaded serverId
  const getLocalPreviewForServerItem = (serverId: number): string | null => {
    const match = pendingEntries.find((p) => p.serverId === serverId && p.localPreview);
    return match ? match.localPreview : null;
  };

  const triggerPendingCanvasFallback = (entryId: string) => {
    const entry = pendingEntries.find((p) => p.id === entryId);
    if (!entry || entry.isGif || entry.canvasFallbackTried || !entry.localPreview) return;
    setPendingEntries((prev) =>
      prev.map((p) => (p.id === entryId ? { ...p, canvasFallbackTried: true } : p)),
    );
    void createCanvasJpegPreview(entry.localPreview, 1600, 0.88)
      .then((converted) => {
        if (!mountedRef.current || deletedPendingIdsRef.current.has(entryId)) return;
        setPendingEntries((prev) =>
          prev.map((p) =>
            p.id === entryId
              ? {
                  ...p,
                  localPreview: converted.dataUrl,
                  localPreviewUrl: converted.dataUrl,
                  mimeType: 'image/jpeg',
                  previewStatus: 'ready',
                  previewError: null,
                  convertedToJpeg: Boolean(converted.blob),
                }
              : p,
          ),
        );
      })
      .catch(() => {
        // leave error display handled by ImageWithFallback
      });
  };

  const removePendingEntry = (entryId: string) => {
    deletedPendingIdsRef.current.add(entryId);
    const ctrl = abortControllersRef.current.get(entryId);
    if (ctrl) {
      ctrl.abort();
      abortControllersRef.current.delete(entryId);
    }
    inFlightIdsRef.current.delete(entryId);
    setPendingEntries((prev) => {
      const target = prev.find((p) => p.id === entryId);
      if (target) revokeIfBlobUrl(target.localPreview);
      return prev.filter((p) => p.id !== entryId);
    });
  };

  const handleUploadInput = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    enqueueFiles(selected);
  };

  const handleDeleteServerImage = async (imageId: number) => {
    if (removingId !== null || reordering) return;
    setRemovingId(imageId);
    try {
      const res = await doFetch(`/api/v1/listing-images/${imageId}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: buildHeaders(false),
      });
      const body = (await res.json().catch(() => ({}))) as {
        images?: ListingImageItem[];
        error?: string;
      };
      if (!res.ok) {
        onNotify?.(body.error || 'Rasmni o‘chirib bo‘lmadi.', 'error');
        return;
      }
      // Clear matching localPreview ONLY upon explicit deletion
      setPendingEntries((prev) => prev.filter((p) => p.serverId !== imageId));
      setLightboxIdx(null);
      if (body.images) onChange(body.images);
      else onChange(items.filter((i) => i.id !== imageId));
      onNotify?.('Rasm o‘chirildi.', 'success');
    } catch {
      onNotify?.('Rasm o‘chirishda tarmoq xatosi.', 'error');
    } finally {
      setRemovingId(null);
    }
  };

  const persistOrder = async (copy: ListingImageItem[]) => {
    setReordering(true);
    try {
      const ids = copy.map((i) => i.id);
      const res = await doFetch(`/api/v1/listings/${listingId}/images/reorder`, {
        method: 'PUT',
        credentials: 'include',
        headers: buildHeaders(true),
        body: JSON.stringify({ imageIds: ids }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        images?: ListingImageItem[];
        error?: string;
      };
      if (!res.ok) {
        onNotify?.(body.error || 'Rasm tartibini yangilab bo‘lmadi.', 'error');
        return;
      }
      if (body.images) onChange(body.images);
      else onChange(copy);
    } catch {
      onNotify?.('Tartibni saqlashda tarmoq xatosi.', 'error');
    } finally {
      setReordering(false);
    }
  };

  const handleReorder = async (idx: number, dir: -1 | 1) => {
    if (reordering || removingId !== null) return;
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    await persistOrder(copy);
  };

  const handleSetMain = async (idx: number) => {
    if (reordering || removingId !== null || idx <= 0 || idx >= items.length) return;
    const picked = items[idx]!;
    const rest = items.filter((_, i) => i !== idx);
    await persistOrder([picked, ...rest]);
  };

  const visiblePending = pendingEntries.filter((p) => p.status !== 'uploaded');
  const totalCount = items.length + visiblePending.length;
  const anyUploading = visiblePending.some(
    (p) => p.status === 'uploading' || p.status === 'local-preview',
  );
  const busy = reordering || removingId !== null;

  const lightboxItems = [
    ...items.map((item, i) => {
      const localPreview = getLocalPreviewForServerItem(item.id);
      return {
        id: `srv_${item.id}`,
        // Strict priority: localPreview || server url
        url: localPreview || item.url,
        fallbackUrl: localPreview ? item.url : null,
        alt: item.fileName || `Rasm ${i + 1}`,
        fileName: item.fileName,
        mimeType: item.mimeType,
        isGif: isGifMedia(localPreview || item.url, item.mimeType, item.fileName),
      };
    }),
    ...visiblePending
      .filter((p) => Boolean(p.localPreview))
      .map((p, i) => ({
        id: p.id,
        url: p.localPreview,
        alt: p.filename || `Yuklanayotgan rasm ${i + 1}`,
        fileName: p.filename,
        mimeType: p.mimeType,
        isGif: p.isGif,
      })),
  ];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
          E’lon rasmlari
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
          {(busy || anyUploading) && <Loader2 className="h-3 w-3 animate-spin" />}
          {totalCount}/{maxImages}
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={UNIVERSAL_IMAGE_ACCEPT}
        multiple
        disabled={disabled || totalCount >= maxImages}
        onChange={handleUploadInput}
        className="sr-only"
      />

      {totalCount > 0 ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {items.map((item, idx) => {
            const isRemoving = removingId === item.id;
            const localPreview = getLocalPreviewForServerItem(item.id);
            const displayUrl = localPreview || item.url;
            const fallbackUrl = localPreview ? item.url : null;
            const isGif = isGifMedia(displayUrl, item.mimeType, item.fileName);
            return (
              <div
                key={`srv_${item.id}`}
                className={`group relative aspect-square overflow-hidden rounded-xl border bg-slate-100 dark:bg-[#111C30] transition-opacity ${
                  idx === 0
                    ? 'border-emerald-500/70 ring-1 ring-emerald-500/25'
                    : 'border-slate-200 dark:border-[#1E293B]'
                } ${isRemoving ? 'opacity-45' : 'opacity-100'}`}
              >
                <button
                  type="button"
                  onClick={() => setLightboxIdx(idx)}
                  aria-label={`${idx + 1}-rasmni katta ko‘rish`}
                  className="h-full w-full block"
                >
                  <ImageWithFallback
                    src={displayUrl}
                    fallbackSrc={fallbackUrl}
                    alt={item.fileName || `Rasm ${idx + 1}`}
                    mediaId={item.id}
                    fileName={item.fileName}
                    sourceKind={localPreview ? 'localPreview' : 'serverUrl'}
                    fallbackKind="serverUrl"
                    compact
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                </button>
                {idx === 0 ? (
                  <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-emerald-600/95 px-2 py-0.5 text-[10px] font-semibold leading-none text-white">
                    ★ Asosiy
                  </span>
                ) : (
                  !disabled && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSetMain(idx)}
                      aria-label="Asosiy qilish"
                      title="Asosiy qilish"
                      className="absolute top-1.5 left-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm hover:bg-emerald-600 disabled:opacity-40"
                    >
                      <Star className="h-3.5 w-3.5" />
                    </button>
                  )
                )}
                {isGif && (
                  <span className="pointer-events-none absolute bottom-8 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none text-white">
                    GIF
                  </span>
                )}
                {!disabled && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteServerImage(item.id)}
                      aria-label="Rasmni o‘chirish"
                      title="O‘chirish"
                      className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm hover:bg-rose-600 disabled:opacity-40"
                    >
                      {isRemoving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <X className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {items.length > 1 && (
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pt-4 pb-1.5">
                        <button
                          type="button"
                          disabled={busy || idx === 0}
                          onClick={() => void handleReorder(idx, -1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-emerald-600 disabled:opacity-25"
                          title="Chapga surish"
                          aria-label="Chapga surish"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy || idx === items.length - 1}
                          onClick={() => void handleReorder(idx, 1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-emerald-600 disabled:opacity-25"
                          title="O‘ngga surish"
                          aria-label="O‘ngga surish"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}

          {/* Pending / Uploading / Failed local previews (universal Data URL + ImageWithFallback!) */}
          {visiblePending.map((entry) => (
            <div
              key={entry.id}
              className={`group relative aspect-square overflow-hidden rounded-xl border bg-slate-100 dark:bg-[#111C30] ${
                entry.status === 'failed'
                  ? 'border-rose-500/80 ring-1 ring-rose-500/30'
                  : 'border-slate-200 dark:border-[#1E293B]'
              }`}
            >
              {entry.localPreview ? (
                <button
                  type="button"
                  onClick={() => {
                    const idx = lightboxItems.findIndex((x) => x.id === entry.id);
                    if (idx >= 0) setLightboxIdx(idx);
                  }}
                  className="h-full w-full block"
                  aria-label="Rasmni katta ko‘rish"
                >
                  <ImageWithFallback
                    src={entry.localPreview}
                    alt={entry.filename || 'Yuklanayotgan rasm'}
                    mediaId={entry.id}
                    fileName={entry.filename}
                    sourceKind="localPreview"
                    compact
                    onImageError={(info) => {
                      if (info.stage === 'primary' && !entry.isGif && !entry.canvasFallbackTried) {
                        triggerPendingCanvasFallback(entry.id);
                      }
                    }}
                    className="h-full w-full object-cover opacity-85"
                  />
                </button>
              ) : entry.previewStatus === 'failed' ? (
                <ImageWithFallback
                  src=""
                  alt={entry.previewError || 'Rasmni ko‘rsatib bo‘lmadi'}
                  mediaId={entry.id}
                  fileName={entry.filename}
                  sourceKind="localPreview"
                  compact
                  className="h-full w-full"
                />
              ) : (
                <div className="h-full w-full flex items-center justify-center">
                  <Loader2 className="h-5 w-5 animate-spin text-emerald-500" aria-hidden="true" />
                </div>
              )}

              {entry.status === 'uploading' || entry.status === 'local-preview' ? (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 backdrop-blur-[1px]">
                  <Loader2 className="h-5 w-5 animate-spin text-white" />
                </div>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/65 p-1.5 text-center text-white">
                  <AlertCircle className="h-4 w-4 text-rose-400" />
                  <span className="text-[9px] leading-tight line-clamp-2">
                    {entry.error || 'Yuklab bo‘lmadi'}
                  </span>
                  {isServerAcceptedImageMime(detectMimeTypeFromFile(entry.file)) && (
                    <button
                      type="button"
                      onClick={() => void uploadSingleEntry(entry.id, entry.file, entry.serverId)}
                      className="mt-0.5 inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-500"
                    >
                      <RotateCcw className="h-2.5 w-2.5" /> Qayta
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => removePendingEntry(entry.id)}
                aria-label="Rasmni o‘chirish"
                className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white backdrop-blur-sm hover:bg-rose-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-500">Hozircha rasm yuklanmagan.</p>
      )}

      {!disabled && totalCount < maxImages && (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            enqueueFiles(Array.from(e.dataTransfer?.files || []));
          }}
          className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-dashed px-3 py-2.5 text-xs font-semibold transition-colors ${
            isDragging
              ? 'border-emerald-500 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              : 'border-slate-300 dark:border-[#243249] bg-slate-50/70 dark:bg-[#111C30] text-slate-700 dark:text-slate-200 hover:border-emerald-500'
          }`}
        >
          {anyUploading ? (
            <Loader2 className="h-4 w-4 animate-spin text-emerald-600 dark:text-emerald-400" />
          ) : (
            <ImagePlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          )}
          {anyUploading
            ? `Yuklanmoqda (${totalCount}/${maxImages})`
            : `Rasm qo‘shish (${totalCount}/${maxImages})`}
        </button>
      )}

      <MediaLightbox
        open={lightboxIdx !== null && lightboxItems.length > 0}
        initialIndex={lightboxIdx ?? 0}
        onClose={() => setLightboxIdx(null)}
        title="E’lon rasmlari"
        items={lightboxItems}
      />
    </div>
  );
}

interface ListingImageGalleryProps {
  images: string[];
  alt: string;
  className?: string;
}

export function ListingImageGallery({
  images,
  alt,
  className = 'h-60',
}: ListingImageGalleryProps) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setActiveIdx(0);
  }, [images.length, alt]);

  if (images.length === 0) {
    return (
      <div
        className={`w-full rounded-2xl bg-slate-100 dark:bg-[#111C30] flex items-center justify-center text-xs text-slate-400 ${className}`}
      >
        Rasm mavjud emas
      </div>
    );
  }

  const safeIdx = Math.min(activeIdx, images.length - 1);
  const currentUrl = normalizeMediaUrl(images[safeIdx] || '');

  return (
    <div className="space-y-2.5">
      <div
        className={`group relative w-full overflow-hidden rounded-2xl bg-slate-100 dark:bg-[#111C30] ${className}`}
      >
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label="Rasmni to‘liq ekranda ko‘rish"
          className="h-full w-full block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500"
        >
          <ImageWithFallback
            src={currentUrl}
            alt={`${alt} (${safeIdx + 1}/${images.length})`}
            fileName={`${alt}-${safeIdx + 1}`}
            sourceKind="serverUrl"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        </button>

        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label="To‘liq ekran"
          title="To‘liq ekran"
          className="absolute top-2.5 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-colors hover:bg-black/80"
        >
          <Maximize2 className="h-4 w-4" />
        </button>

        {isGifMedia(currentUrl) && (
          <span className="pointer-events-none absolute top-2.5 left-2.5 rounded-md bg-black/65 px-2 py-0.5 font-mono text-[10px] font-bold text-white backdrop-blur-md">
            GIF
          </span>
        )}

        {images.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => setActiveIdx((prev) => (prev - 1 + images.length) % images.length)}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-colors hover:bg-black/80"
              aria-label="Oldingi rasm"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveIdx((prev) => (prev + 1) % images.length)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-colors hover:bg-black/80"
              aria-label="Keyingi rasm"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
            <span className="pointer-events-none absolute bottom-2.5 right-2.5 rounded-full bg-black/65 px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-white backdrop-blur-md">
              {safeIdx + 1}/{images.length}
            </span>
          </>
        )}
      </div>

      {images.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {images.map((url, idx) => (
            <button
              key={`${url.slice(0, 60)}-${idx}`}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`relative h-14 w-16 shrink-0 overflow-hidden rounded-xl border-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                idx === safeIdx
                  ? 'border-emerald-500 opacity-100'
                  : 'border-transparent opacity-60 hover:opacity-100'
              }`}
            >
              <ImageWithFallback
                src={url}
                alt={`${alt} miniatura ${idx + 1}`}
                fileName={`${alt}-${idx + 1}`}
                sourceKind="serverUrl"
                compact
                className="h-full w-full object-cover"
              />
            </button>
          ))}
        </div>
      )}

      <MediaLightbox
        open={lightboxOpen}
        initialIndex={safeIdx}
        onClose={() => setLightboxOpen(false)}
        title={alt}
        items={images.map((url, i) => ({
          id: `gal_${i}_${url.slice(0, 48)}`,
          url,
          alt: `${alt} (${i + 1}/${images.length})`,
          fileName: `${alt}-${i + 1}`,
          isGif: isGifMedia(url),
        }))}
      />
    </div>
  );
}
