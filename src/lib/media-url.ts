/**
 * Shared media URL normalization & media type helpers (browser + Node safe).
 * Prevents broken relative URLs, double-prefixing, mixed-content http:// on HTTPS,
 * and unsafe schemes (javascript:, vbscript:, data:).
 */

export interface NormalizeMediaUrlOptions {
  /** Optional explicit API / media origin base (e.g. from VITE_MEDIA_BASE_URL or VITE_API_BASE_URL). */
  baseUrl?: string;
  /** Optional current page origin (defaults to window.location.origin in browser). */
  pageOrigin?: string;
  /** Optional current page protocol (defaults to window.location.protocol in browser). */
  pageProtocol?: string;
}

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

/**
 * Normalizes a raw media URL into a safe, loadable URL.
 * Returns empty string for empty or unsafe URLs (javascript:, vbscript:, data:).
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
    lower.startsWith('data:') ||
    lower.startsWith('file:')
  ) {
    return '';
  }

  // Local immediate preview object URLs must never be prefixed or altered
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

  // Determine the base origin to resolve relative paths against
  const targetBase = configuredBase || (pageOrigin && pageOrigin !== 'null' ? cleanTrailingSlash(pageOrigin) : '');

  // Root-relative path (/api/v1/listing-images/12, /uploads/foo.jpg)
  if (trimmed.startsWith('/')) {
    if (!targetBase) return trimmed;
    // Prevent accidental double-prefixing if base already ends with a path segment repeated by trimmed
    try {
      const baseParsed = new URL(targetBase);
      if (baseParsed.pathname && baseParsed.pathname !== '/' && trimmed.startsWith(`${baseParsed.pathname}/`)) {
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
    if (baseParsed.pathname && baseParsed.pathname !== '/' && withSlash.startsWith(`${baseParsed.pathname}/`)) {
      return `${baseParsed.origin}${withSlash}`;
    }
    return `${cleanTrailingSlash(targetBase)}${withSlash}`;
  } catch {
    return `${targetBase}${withSlash}`;
  }
}

/**
 * Safely appends a retry cache-bust parameter without corrupting existing query parameters
 * (such as HMAC signed URL params `?exp=...&sig=...`). Never alters blob: URLs.
 */
export function buildRetryMediaUrl(url: string, attempt: number): string {
  if (!url || attempt <= 0 || url.toLowerCase().startsWith('blob:')) return url;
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

export function isGifMedia(url: string, mimeType?: string | null): boolean {
  if (mimeType && mimeType.toLowerCase() === 'image/gif') return true;
  const clean = (url || '').toLowerCase().split('?')[0]!.split('#')[0]!;
  return clean.endsWith('.gif');
}

export function isVideoMedia(url: string, mimeType?: string | null): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('video/')) return true;
  const clean = (url || '').toLowerCase().split('?')[0]!.split('#')[0]!;
  return clean.endsWith('.mp4') || clean.endsWith('.webm') || clean.endsWith('.mov');
}
