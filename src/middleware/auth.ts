import type { NextFunction, Request, Response } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adminUsers,
  authSessions,
  tenantMemberships,
  tenants,
  tenantSubscriptions,
} from '../db/schema.ts';
import { verifyAccessToken } from '../lib/crypto.ts';

export interface AuthContext {
  userId: number;
  login: string;
  fullName: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN';
  tenantId: number | null;
  sessionId: string;
  mustChangePassword: boolean;
}

export interface AuthedRequest extends Request {
  auth?: AuthContext;
}

export const REFRESH_COOKIE_NAME = 'efm_refresh';

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

export function setRefreshCookie(res: Response, token: string, maxAgeSeconds = 7 * 86400): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: maxAgeSeconds * 1000,
    path: '/api/v1/auth',
  });
}

export function clearRefreshCookie(res: Response): void {
  res.cookie(REFRESH_COOKIE_NAME, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 0,
    path: '/api/v1/auth',
  });
}

export function checkSameOriginCsrf(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  const cleanHost = host.split(',')[0]?.trim().toLowerCase();
  try {
    const parsedOrigin = new URL(origin);
    return Boolean(cleanHost && parsedOrigin.host.toLowerCase() === cleanHost);
  } catch {
    return false;
  }
}

// Simple in-memory rate limiter for login attempts (brute-force protection)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt < now) {
    loginAttempts.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 15) return false;
  entry.count += 1;
  return true;
}

export async function requireAdminAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Avtorizatsiya talab qilinadi.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const claims = verifyAccessToken(token);
  if (!claims) {
    res.status(401).json({ error: 'Sessiya muddati tugagan yoki token yaroqsiz.' });
    return;
  }

  try {
    const [session] = await db
      .select()
      .from(authSessions)
      .where(and(eq(authSessions.id, claims.session_id), isNull(authSessions.revokedAt)))
      .limit(1);

    if (!session || session.userId !== claims.sub || session.expiresAt < new Date()) {
      res.status(401).json({ error: 'Sessiya bekor qilingan. Qaytadan kiring.' });
      return;
    }

    const [user] = await db
      .select({
        id: adminUsers.id,
        login: adminUsers.login,
        fullName: adminUsers.fullName,
        role: adminUsers.role,
        status: adminUsers.status,
        mustChangePassword: adminUsers.mustChangePassword,
      })
      .from(adminUsers)
      .where(eq(adminUsers.id, claims.sub))
      .limit(1);

    if (!user || user.status !== 'ACTIVE') {
      res.status(403).json({ error: 'Akkauntingiz bloklangan yoki faol emas.' });
      return;
    }

    if (user.role !== claims.role) {
      res.status(403).json({ error: 'Rol huquqlari o‘zgargan. Qaytadan kiring.' });
      return;
    }

    let resolvedTenantId: number | null = null;

    if (user.role === 'CLIENT_ADMIN') {
      const [membership] = await db
        .select()
        .from(tenantMemberships)
        .where(
          and(
            eq(tenantMemberships.userId, user.id),
            eq(tenantMemberships.status, 'ACTIVE'),
          ),
        )
        .limit(1);

      if (!membership) {
        res.status(403).json({ error: 'Sizga biriktirilgan faol tenant topilmadi.' });
        return;
      }

      if (claims.tenant_id !== membership.tenantId) {
        res.status(403).json({ error: 'Tenant konteksti mos kelmadi.' });
        return;
      }

      // Reject any client-supplied tenant_id spoofing attempts
      const suppliedTenant =
        (req.query['tenant_id'] as string | undefined) ||
        (req.query['tenantId'] as string | undefined) ||
        (req.headers['x-tenant-id'] as string | undefined) ||
        (req.body && typeof req.body === 'object'
          ? String((req.body as Record<string, unknown>)['tenant_id'] ?? (req.body as Record<string, unknown>)['tenantId'] ?? '')
          : '');

      if (suppliedTenant && suppliedTenant !== String(membership.tenantId)) {
        res.status(403).json({ error: 'Boshqa tenant ma’lumotlariga kirish taqiqlangan.' });
        return;
      }

      const [tenant] = await db
        .select({ id: tenants.id, status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, membership.tenantId))
        .limit(1);

      if (!tenant || tenant.status === 'BLOCKED') {
        res.status(403).json({ error: 'Ushbu tenant bloklangan. Super Admin bilan bog‘laning.' });
        return;
      }

      resolvedTenantId = membership.tenantId;
    }

    req.auth = {
      userId: user.id,
      login: user.login,
      fullName: user.fullName,
      role: user.role as 'SUPER_ADMIN' | 'CLIENT_ADMIN',
      tenantId: resolvedTenantId,
      sessionId: session.id,
      mustChangePassword: user.mustChangePassword,
    };
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    res.status(500).json({ error: 'Avtorizatsiyani tekshirishda server xatoligi.' });
  }
}

export function requireRole(role: 'SUPER_ADMIN' | 'CLIENT_ADMIN') {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Avtorizatsiya talab qilinadi.' });
      return;
    }
    if (req.auth.mustChangePassword && !req.path.includes('change-password')) {
      res.status(403).json({
        error: 'Davom etishdan oldin parolingizni almashtirishingiz shart.',
        code: 'MUST_CHANGE_PASSWORD',
      });
      return;
    }
    if (req.auth.role !== role) {
      res.status(403).json({ error: 'Ushbu bo‘limga kirish huquqingiz yo‘q.' });
      return;
    }
    next();
  };
}

export function requireClientTenant(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role !== 'CLIENT_ADMIN' || !req.auth.tenantId) {
    res.status(403).json({ error: 'Tenant boshqaruv huquqi talab qilinadi.' });
    return;
  }
  if (req.auth.mustChangePassword) {
    res.status(403).json({
      error: 'Davom etishdan oldin parolingizni almashtirishingiz shart.',
      code: 'MUST_CHANGE_PASSWORD',
    });
    return;
  }
  next();
}

export async function isTenantSubscriptionActive(tenantId: number): Promise<boolean> {
  const [latest] = await db
    .select()
    .from(tenantSubscriptions)
    .where(and(eq(tenantSubscriptions.tenantId, tenantId), eq(tenantSubscriptions.status, 'ACTIVE')))
    .limit(1);
  if (!latest) return false;
  return latest.endsAt.getTime() > Date.now();
}
