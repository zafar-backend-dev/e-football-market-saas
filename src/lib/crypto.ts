import crypto from 'node:crypto';

// Ephemeral fallbacks keep dev/preview functional before secrets are configured in env.
// In production, always set JWT_SECRET and ENCRYPTION_MASTER_KEY via environment variables.
const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_ENC_KEY = crypto.randomBytes(32);

function getJwtSecret(): string {
  const configured = process.env['JWT_SECRET'];
  return configured && configured.length >= 16 ? configured : EPHEMERAL_JWT_SECRET;
}

function getEncryptionKey(): Buffer {
  const configured = process.env['ENCRYPTION_MASTER_KEY'];
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return EPHEMERAL_ENC_KEY;
}

// ==================== PASSWORD HASHING (scrypt) ====================

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const derived = crypto.scryptSync(plain, salt, 64);
  const storedBuf = Buffer.from(hexHash, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

// ==================== AES-256-GCM SECRET ENCRYPTION ====================

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split('.');
  if (parts.length !== 3) throw new Error('Shifrlangan qiymat formati noto‘g‘ri.');
  const [ivHex, tagHex, dataHex] = parts;
  if (!ivHex || !tagHex || !dataHex) throw new Error('Shifrlangan qiymat to‘liq emas.');
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 8) return '********';
  return `${value.slice(0, 4)}****${value.slice(-4)}`;
}

export function maskBotToken(token: string): string {
  if (!token) return '';
  const colonIdx = token.indexOf(':');
  if (colonIdx > 0 && token.length > colonIdx + 6) {
    const idPrefix = token.slice(0, Math.min(colonIdx, 6));
    return `${idPrefix}****${token.slice(-4)}`;
  }
  return maskSecret(token);
}

export function maskApiKey(apiKey: string): string {
  if (!apiKey) return '';
  if (apiKey.length <= 12) return '****';
  if (apiKey.startsWith('sk_live_') || apiKey.startsWith('pk_live_') || apiKey.startsWith('sk_test_')) {
    return `${apiKey.slice(0, 8)}****${apiKey.slice(-4)}`;
  }
  return `${apiKey.slice(0, 4)}****${apiKey.slice(-4)}`;
}

export function maskAlwaysHidden(hasValue: boolean): string {
  return hasValue ? '********' : '';
}

// ==================== TOKEN HASHING & RANDOM IDS ====================

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// ==================== HMAC-SHA256 ACCESS JWT ====================

export interface AccessTokenPayload {
  sub: number;
  login: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN';
  tenant_id: number | null;
  session_id: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

export function signAccessToken(
  payload: Omit<AccessTokenPayload, 'iat' | 'exp'>,
  ttlSeconds = 900, // 15 minutes short-lived access token
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: AccessTokenPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  return `${headerB64}.${payloadB64}.${base64UrlEncode(sig)}`;
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', getJwtSecret()).update(`${headerB64}.${payloadB64}`).digest(),
  );
  if (!safeEqualHex(sigB64, expectedSig)) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(payloadB64)) as AccessTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.exp || parsed.exp < now) return null;
    if (!parsed.sub || !parsed.role || !parsed.session_id) return null;
    return parsed;
  } catch {
    return null;
  }
}

// ==================== TELEGRAM WEBAPP INITDATA VERIFICATION ====================

export interface VerifiedTelegramUser {
  id: string;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  auth_date: number;
}

export function verifyTelegramInitData(
  initData: string,
  botToken: string,
  maxAgeSeconds = 86400,
): VerifiedTelegramUser | null {
  if (!initData || !botToken) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return null;
    params.delete('hash');
    const entries: string[] = [];
    for (const [k, v] of Array.from(params.entries()).sort(([a], [b]) => a.localeCompare(b))) {
      entries.push(`${k}=${v}`);
    }
    const dataCheckString = entries.join('\n');
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const computedHash = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex');
    if (!safeEqualHex(computedHash, hash.toLowerCase())) return null;

    const authDate = Number(params.get('auth_date'));
    const nowSec = Math.floor(Date.now() / 1000);
    // Reject missing/invalid, stale, or unreasonably future-dated auth_date
    if (!Number.isFinite(authDate) || authDate <= 0) return null;
    if (nowSec - authDate > maxAgeSeconds) return null;
    if (authDate > nowSec + 60) return null;

    const userJson = params.get('user');
    if (!userJson) return null;
    const user = JSON.parse(userJson) as {
      id: number | string;
      first_name: string;
      last_name?: string;
      username?: string;
      language_code?: string;
    };
    const tgId = String(user.id || '').trim();
    if (!/^\d{4,20}$/.test(tgId)) return null;
    return {
      id: tgId,
      first_name: (user.first_name || 'Foydalanuvchi').slice(0, 120),
      last_name: user.last_name ? user.last_name.slice(0, 120) : undefined,
      username: user.username ? user.username.slice(0, 64) : undefined,
      language_code: user.language_code ? user.language_code.slice(0, 16) : undefined,
      auth_date: authDate,
    };
  } catch {
    return null;
  }
}

// ==================== INPUT SANITIZATION & NORMALIZATION ====================

export function normalizeUzsPrice(input: string | number): number {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= 0 ? Math.round(input) : 0;
  }
  const cleaned = input.replace(/[^\d]/g, '');
  if (!cleaned) return 0;
  const parsed = Number.parseInt(cleaned, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return 0;
  return parsed;
}

export function isSafeUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (trimmed.startsWith('/src/assets/') || trimmed.startsWith('/uploads/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function generateCode(prefix: string): string {
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const stamp = Date.now().toString(36).slice(-4).toUpperCase();
  return `${prefix}-${stamp}${suffix}`;
}
