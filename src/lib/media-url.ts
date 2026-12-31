/**
 * Shared media URL normalization, MIME detection, and media type helpers (browser + Node safe).
 * Supports FileReader Data URLs (data:image/*;base64,...) for universal Telegram WebView /
 * Android / iOS / Desktop previews while strictly blocking dangerous schemes
 * (javascript:, vbscript:, file:, data:text/html, data:image/svg+xml).
 */

export interface NormalizeMediaUrlOptions {
  /** Optional explicit API / media origin base (e.g. from VITE_MEDIA_BASE_URL or VITE_API_BASE_URL). */
  baseUrl?: string;
  /** Optional current page origin (defaults to window.location.origin in browser). */
  pageOrigin?: string;
  /** Optional current page protocol (defaults to window.location.protocol in browser). */
  pageProtocol?: string;
}

const SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(?:jpeg|jpg|png|webp|gif|avif|heic|heif)(?:;charset=[^;,]+)?;base64,[a-z0-9+/=\s]+$/i;

const EXTENSION_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
};

export const SERVER_ACCEPTED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const PREVIEW_SUPPORTED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/avif',
]);

function getRuntimeEnvBaseUrl(): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    const candidate =
      metaEnv?.['VITE_MEDIA_BASE_URL'] ||
      metaEnv?.['VITE_API_BASE_URL'] ||
      '';
    return typeof candidate === 'string' ? candidate.trim() : '';
  } catch {
    return '';
  }
}

function cleanTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function isSafeDataImageUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  return SAFE_RASTER_DATA_URL_RE.test(url.trim());
}

/**
 * Truncates long Data URLs for safe diagnostic console logging.
 */
export function formatUrlForLog(url: string | null | undefined): string {
  if (!url) return '(empty)';
  if (url.toLowerCase().startsWith('data:')) {
    return `${url.slice(0, 64)}... (${url.length} chars)`;
  }
  return url;
}

/**
 * Detects normalized MIME type from a File-like object.
 * Falls back to filename extension when file.type is empty or application/octet-stream
 * (common in Android / Telegram WebView file pickers).
 */
export function detectMimeTypeFromFile(file: { type?: string | null; name?: string | null }): string {
  const rawType = (file.type || '').split(';')[0]?.trim().toLowerCase() || '';
  if (rawType && rawType !== 'application/octet-stream') {
    if (rawType === 'image/jpg' || rawType === 'image/pjpeg') return 'image/jpeg';
    if (rawType === 'image/x-png') return 'image/png';
    return rawType;
  }
  const name = (file.name || '').trim().toLowerCase();
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx >= 0 && dotIdx < name.length - 1) {
    const ext = name.slice(dotIdx + 1);
    return EXTENSION_MIME_MAP[ext] || '';
  }
  return '';
}

export function isServerAcceptedImageMime(mimeType: string | null | undefined): boolean {
  return Boolean(mimeType && SERVER_ACCEPTED_IMAGE_MIMES.has(mimeType.toLowerCase()));
}

export function isPreviewSupportedImageFile(file: { type?: string | null; name?: string | null }): boolean {
  const mime = detectMimeTypeFromFile(file);
  return Boolean(mime && PREVIEW_SUPPORTED_IMAGE_MIMES.has(mime));
}

export function isHeicHeifOrAvif(mimeType?: string | null, fileName?: string | null): boolean {
  const mime = (mimeType || '').split(';')[0]?.trim().toLowerCase() || '';
  if (mime === 'image/heic' || mime === 'image/heif' || mime === 'image/avif') return true;
  const lower = (fileName || '').trim().toLowerCase();
  return lower.endsWith('.heic') || lower.endsWith('.heif') || lower.endsWith('.avif');
}

/**
 * Normalizes a raw media URL into a safe, loadable URL.
 * Allows:
 *   - Safe raster Data URLs (data:image/(jpeg|jpg|png|webp|gif|avif|heic|heif);base64,...)
 *   - blob: URLs
 *   - http(s):// URLs (with same-host mixed-content upgrade on HTTPS pages)
 *   - Root-relative /api/... or relative uploads/... paths without double-prefixing
 * Rejects:
 *   - javascript:, vbscript:, file:, data:text/html, data:image/svg+xml, malformed URLs
 */
export function normalizeMediaUrl(
  rawUrl: string | null | undefined,
  options?: NormalizeMediaUrlOptions,
): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  const lower = trimmed.toLowerCase();

  // Immediately reject dangerous URL schemes
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return '';
  }

  // Strictly allow ONLY safe raster base64 Data URLs (blocks data:text/html, data:image/svg+xml, etc.)
  if (lower.startsWith('data:')) {
    return SAFE_RASTER_DATA_URL_RE.test(trimmed) ? trimmed : '';
  }

  // Local object URLs must never be prefixed or altered
  if (lower.startsWith('blob:')) {
    return trimmed;
  }

  const hasWindow = typeof window !== 'undefined' && Boolean(window.location);
  const pageOrigin = options?.pageOrigin ?? (hasWindow ? window.location.origin : '');
  const pageProtocol = options?.pageProtocol ?? (hasWindow ? window.location.protocol : '');
  const configuredBase = cleanTrailingSlash(options?.baseUrl ?? getRuntimeEnvBaseUrl());

  // Protocol-relative URLs (//cdn.example.com/...)
  if (trimmed.startsWith('//')) {
    const proto = pageProtocol === 'http:' ? 'http:' : 'https:';
    return `${proto}${trimmed}`;
  }

  // Already absolute http(s) URL
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      // Avoid accidental mixed content when an HTTPS page loads same-host http:// URLs
      if (pageProtocol === 'https:' && parsed.protocol === 'http:' && pageOrigin) {
        const pageParsed = new URL(pageOrigin);
        if (parsed.hostname === pageParsed.hostname) {
          parsed.protocol = 'https:';
          return parsed.toString();
        }
      }
      return parsed.toString();
    } catch {
      return '';
    }
  }

  // Determine the base origin to resolve relative paths against (never forces localhost!)
  const targetBase =
    configuredBase || (pageOrigin && pageOrigin !== 'null' ? cleanTrailingSlash(pageOrigin) : '');

  // Root-relative path (/api/v1/media/12, /api/v1/listing-images/12, /uploads/foo.jpg)
  if (trimmed.startsWith('/')) {
    if (!targetBase) return trimmed;
    try {
      const baseParsed = new URL(targetBase);
      if (
        baseParsed.pathname &&
        baseParsed.pathname !== '/' &&
        trimmed.startsWith(`${baseParsed.pathname}/`)
      ) {
        return `${baseParsed.origin}${trimmed}`;
      }
      return `${cleanTrailingSlash(targetBase)}${trimmed}`;
    } catch {
      return `${targetBase}${trimmed}`;
    }
  }

  // Bare relative path (uploads/image.jpg -> /uploads/image.jpg)
  const withSlash = `/${trimmed.replace(/^\.?\//, '')}`;
  if (!targetBase) return withSlash;
  try {
    const baseParsed = new URL(targetBase);
    if (
      baseParsed.pathname &&
      baseParsed.pathname !== '/' &&
      withSlash.startsWith(`${baseParsed.pathname}/`)
    ) {
      return `${baseParsed.origin}${withSlash}`;
    }
    return `${cleanTrailingSlash(targetBase)}${withSlash}`;
  } catch {
    return `${targetBase}${withSlash}`;
  }
}

/**
 * Safely appends a retry cache-bust parameter without corrupting existing query parameters
 * (such as HMAC signed URL params `?exp=...&sig=...`). Never alters data: or blob: URLs.
 */
export function buildRetryMediaUrl(url: string, attempt: number): string {
  if (!url || attempt <= 0) return url;
  const lower = url.toLowerCase();
  if (lower.startsWith('blob:') || lower.startsWith('data:')) return url;
  const hashIdx = url.indexOf('#');
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  // Replace previous _mr parameter if present to avoid param piling
  const cleaned = withoutHash.replace(/([?&])_mr=\d+(&?)/g, (_m, p1: string, p2: string) => {
    if (p1 === '?' && p2 === '&') return '?';
    if (p1 === '&' && p2 === '&') return '&';
    return '';
  });
  const finalSep = cleaned.includes('?') ? '&' : '?';
  return `${cleaned}${cleaned.endsWith('?') ? '' : finalSep}_mr=${attempt}${hash}`;
}

export function isGifMedia(url: string, mimeType?: string | null, fileName?: string | null): boolean {
  if (mimeType && mimeType.split(';')[0]?.trim().toLowerCase() === 'image/gif') return true;
  if (url && url.toLowerCase().startsWith('data:image/gif;')) return true;
  if (fileName && fileName.trim().toLowerCase().endsWith('.gif')) return true;
  const clean = (url || '').toLowerCase().split('?')[0]!.split('#')[0]!;
  return clean.endsWith('.gif');
}

export function isVideoMedia(url: string, mimeType?: string | null): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('video/')) return true;
  const clean = (url || '').toLowerCase().split('?')[0]!.split('#')[0]!;
  return clean.endsWith('.mp4') || clean.endsWith('.webm') || clean.endsWith('.mov');
}
