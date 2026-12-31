import { Router } from 'express';
import { and, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  adminUsers,
  authAuditLogs,
  authSessions,
  passwordHistory,
  refreshTokens,
  systemBootstrap,
  telegramBots,
  tenantMemberships,
  tenants,
  tenantSubscriptions,
} from '../db/schema.ts';
import {
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  signAccessToken,
  verifyPassword,
} from '../lib/crypto.ts';
import {
  getBootstrapState,
  getPublicBaseUrl,
  getRuntimeNumber,
  validatePasswordByPolicy,
} from '../lib/config-store.ts';
import { seedInitialMarketplaceIfEmpty } from '../lib/seed.ts';
import {
  type AuthedRequest,
  checkLoginRateLimit,
  checkSameOriginCsrf,
  clearRefreshCookie,
  parseCookieHeader,
  REFRESH_COOKIE_NAME,
  requireAdminAuth,
  setRefreshCookie,
} from '../middleware/auth.ts';

const router = Router();

const claimSchema = z.object({
  login: z.string().trim().min(3, 'Login kamida 3 ta belgi bo‘lsin').max(40).regex(/^[a-zA-Z0-9._-]+$/, 'Login faqat lotin harflari, raqamlar va . _ - dan iborat bo‘lsin'),
  fullName: z.string().trim().min(2, 'Ismni kiriting').max(80),
  password: z.string().min(8, 'Parol kamida 8 ta belgi bo‘lsin').max(128),
});

const loginSchema = z.object({
  login: z.string().trim().min(1, 'Loginni kiriting').max(64),
  password: z.string().min(1, 'Parolni kiriting').max(128),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Joriy parolni kiriting'),
  newPassword: z.string().min(8, 'Yangi parol kamida 8 ta belgi bo‘lsin').max(128),
});

function clientIp(req: AuthedRequest): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string') return xff.split(',')[0]?.trim() || 'unknown';
  return req.socket.remoteAddress || 'unknown';
}

async function createAuthSession(
  userId: number,
  login: string,
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN',
  tenantId: number | null,
  req: AuthedRequest,
) {
  const sessionId = generateOpaqueToken(16);
  const rawRefreshToken = generateOpaqueToken(32);
  const refreshHash = sha256Hex(rawRefreshToken);
  const refreshDays = getRuntimeNumber('security.refresh_token_ttl_days', 7);
  const accessTtl = getRuntimeNumber('security.jwt_access_ttl_seconds', 900);
  const expiresAt = new Date(Date.now() + refreshDays * 86400 * 1000);

  await db.insert(authSessions).values({
    id: sessionId,
    userId,
    tenantId,
    refreshTokenHash: refreshHash,
    userAgent: (req.headers['user-agent'] || '').slice(0, 240),
    ipAddress: clientIp(req),
    expiresAt,
  });

  await db.insert(refreshTokens).values({
    sessionId,
    tokenHash: refreshHash,
    expiresAt,
  });

  const accessToken = signAccessToken(
    {
      sub: userId,
      login,
      role,
      tenant_id: tenantId,
      session_id: sessionId,
    },
    accessTtl,
  );

  return { sessionId, rawRefreshToken, accessToken };
}

// Check if initial Super Admin setup is required (DB-driven, zero env overrides)
router.get('/bootstrap-status', async (_req, res) => {
  const state = await getBootstrapState();
  if (!state.dbAvailable) {
    res.status(503).json({
      needsBootstrap: false,
      envOverrideActive: false,
      dbAvailable: false,
      setupStatus: 'DB_UNAVAILABLE',
      error: 'Ma’lumotlar bazasi bilan ulanish vaqtincha mavjud emas.',
    });
    return;
  }
  res.json({
    needsBootstrap: state.setupRequired,
    envOverrideActive: false,
    dbAvailable: true,
    setupStatus: state.setupStatus,
  });
});

// Legacy alias forwarding to first-run claim check (strictly DB-driven)
router.post('/claim-super-admin', async (req: AuthedRequest, res) => {
  const parsed = claimSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Ma’lumotlar noto‘g‘ri.' });
    return;
  }
  const pwdCheck = validatePasswordByPolicy(parsed.data.password);
  if (!pwdCheck.ok) {
    res.status(400).json({ error: pwdCheck.error });
    return;
  }

  try {
    const appUrl = getPublicBaseUrl(
      `${req.protocol}://${req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000'}`,
    );

    const passwordHash = hashPassword(parsed.data.password);
    const created = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(6026001)`);
      const existingSuper = await tx
        .select({ id: adminUsers.id })
        .from(adminUsers)
        .where(eq(adminUsers.role, 'SUPER_ADMIN'))
        .limit(1);
      if (existingSuper.length > 0) return null;

      const [user] = await tx
        .insert(adminUsers)
        .values({
          login: parsed.data.login.toLowerCase(),
          fullName: parsed.data.fullName,
          passwordHash,
          role: 'SUPER_ADMIN',
          status: 'ACTIVE',
          mustChangePassword: false,
          lastLoginAt: new Date(),
        })
        .returning();
      if (!user) return null;

      await tx.insert(passwordHistory).values({ userId: user.id, passwordHash });
      await tx
        .insert(systemBootstrap)
        .values({
          id: 1,
          setupStatus: 'COMPLETED',
          initializedByUserId: user.id,
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: systemBootstrap.id,
          set: {
            setupStatus: 'COMPLETED',
            initializedByUserId: user.id,
            completedAt: new Date(),
            updatedAt: new Date(),
          },
        });
      await tx.insert(authAuditLogs).values({
        userId: user.id,
        loginAttempted: user.login,
        action: 'SUPER_ADMIN_CLAIMED',
        ipAddress: clientIp(req),
        details: 'Birlamchi Super Admin akkaunti yaratildi.',
      });
      return user;
    });

    if (!created) {
      res.status(409).json({ error: 'Super Admin akkaunti allaqachon yaratilgan.' });
      return;
    }

    // Seed RBAC roles, global templates, and initial multi-tenant demo stores
    await seedInitialMarketplaceIfEmpty(appUrl);

    const { rawRefreshToken, accessToken } = await createAuthSession(
      created.id,
      created.login,
      'SUPER_ADMIN',
      null,
      req,
    );

    setRefreshCookie(res, rawRefreshToken);
    res.status(201).json({
      accessToken,
      user: {
        id: created.id,
        login: created.login,
        fullName: created.fullName,
        role: created.role,
        status: created.status,
        mustChangePassword: false,
        tenantId: null,
        redirectTo: '/super-admin/dashboard',
      },
    });
  } catch (error) {
    console.error('Claim super admin error:', error);
    res.status(500).json({ error: 'Super Admin akkauntini yaratib bo‘lmadi.' });
  }
});

// Unified Login endpoint (SUPER_ADMIN + CLIENT_ADMIN)
router.post('/login', async (req: AuthedRequest, res) => {
  const ip = clientIp(req);
  if (!checkLoginRateLimit(`login:${ip}`)) {
    res.status(429).json({ error: 'Juda ko‘p urinish. Bir daqiqadan so‘ng qayta urinib ko‘ring.' });
    return;
  }

  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Login va parolni kiriting.' });
    return;
  }

  const normalizedLogin = parsed.data.login.toLowerCase();

  try {
    const [user] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.login, normalizedLogin))
      .limit(1);

    if (!user) {
      await db.insert(authAuditLogs).values({
        loginAttempted: normalizedLogin,
        action: 'LOGIN_FAILED',
        ipAddress: ip,
        details: 'Login topilmadi.',
      });
      res.status(401).json({ error: 'Login yoki parol noto‘g‘ri.' });
      return;
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      res.status(423).json({
        error: 'Ko‘p marta noto‘g‘ri urinish sababli akkaunt vaqtincha qulflangan. Birozdan so‘ng urinib ko‘ring.',
      });
      return;
    }

    if (!verifyPassword(parsed.data.password, user.passwordHash)) {
      const maxAttempts = getRuntimeNumber('security.login_max_attempts', 5);
      const lockoutMinutes = getRuntimeNumber('security.account_lockout_minutes', 5);
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= maxAttempts;
      await db
        .update(adminUsers)
        .set({
          failedLoginAttempts: shouldLock ? 0 : nextAttempts,
          lockedUntil: shouldLock ? new Date(Date.now() + lockoutMinutes * 60_000) : null,
        })
        .where(eq(adminUsers.id, user.id));
      await db.insert(authAuditLogs).values({
        userId: user.id,
        loginAttempted: normalizedLogin,
        action: 'LOGIN_FAILED',
        ipAddress: ip,
        details: shouldLock
          ? `${maxAttempts} ta noto‘g‘ri urinishdan keyin ${lockoutMinutes} daqiqaga qulflandi.`
          : 'Noto‘g‘ri parol.',
      });
      res.status(401).json({ error: 'Login yoki parol noto‘g‘ri.' });
      return;
    }

    if (user.status !== 'ACTIVE') {
      await db.insert(authAuditLogs).values({
        userId: user.id,
        loginAttempted: normalizedLogin,
        action: 'LOGIN_BLOCKED',
        ipAddress: ip,
        details: `Akkaunt holati: ${user.status}`,
      });
      res.status(403).json({ error: 'Akkauntingiz bloklangan yoki to‘xtatilgan.' });
      return;
    }

    let attachedTenantId: number | null = null;
    let tenantStatus: string | null = null;
    let tenantName: string | null = null;

    if (user.role === 'CLIENT_ADMIN') {
      const [membership] = await db
        .select()
        .from(tenantMemberships)
        .where(and(eq(tenantMemberships.userId, user.id), eq(tenantMemberships.status, 'ACTIVE')))
        .limit(1);

      if (!membership) {
        res.status(403).json({ error: 'Sizga biriktirilgan faol bot/tenant mavjud emas.' });
        return;
      }

      const [tenant] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.id, membership.tenantId))
        .limit(1);

      if (!tenant || tenant.status === 'BLOCKED') {
        res.status(403).json({ error: 'Tenantingiz bloklangan. Super Admin bilan bog‘laning.' });
        return;
      }

      attachedTenantId = tenant.id;
      tenantStatus = tenant.status;
      tenantName = tenant.name;
    }

    await db
      .update(adminUsers)
      .set({ lastLoginAt: new Date(), failedLoginAttempts: 0, lockedUntil: null })
      .where(eq(adminUsers.id, user.id));

    const { rawRefreshToken, accessToken } = await createAuthSession(
      user.id,
      user.login,
      user.role as 'SUPER_ADMIN' | 'CLIENT_ADMIN',
      attachedTenantId,
      req,
    );

    await db.insert(authAuditLogs).values({
      userId: user.id,
      tenantId: attachedTenantId,
      loginAttempted: user.login,
      action: 'LOGIN_SUCCESS',
      ipAddress: ip,
      details: `Rol: ${user.role}`,
    });

    setRefreshCookie(res, rawRefreshToken);
    res.json({
      accessToken,
      user: {
        id: user.id,
        login: user.login,
        fullName: user.fullName,
        role: user.role,
        status: user.status,
        mustChangePassword: user.mustChangePassword,
        tenantId: attachedTenantId,
        tenantName,
        tenantStatus,
        redirectTo:
          user.role === 'SUPER_ADMIN' ? '/super-admin/dashboard' : '/admin/dashboard',
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Tizimga kirishda server xatoligi yuz berdi.' });
  }
});

// Refresh token rotation
router.post('/refresh', async (req: AuthedRequest, res) => {
  if (!checkSameOriginCsrf(req)) {
    res.status(403).json({ error: 'Ruxsat etilmagan manba (CSRF himoyasi).' });
    return;
  }

  const cookies = parseCookieHeader(req.headers.cookie);
  const rawToken = cookies[REFRESH_COOKIE_NAME];
  if (!rawToken) {
    res.status(401).json({ error: 'Refresh token topilmadi.' });
    return;
  }

  if (!process.env['SQL_HOST']) {
    res.status(503).json({
      dbAvailable: false,
      setupStatus: 'DB_UNAVAILABLE',
      error: 'Ma’lumotlar bazasi bilan ulanish mavjud emas.',
    });
    return;
  }

  const tokenHash = sha256Hex(rawToken);
  try {
    const [existingToken] = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);

    if (!existingToken || existingToken.revokedAt || existingToken.expiresAt < new Date()) {
      clearRefreshCookie(res);
      res.status(401).json({ error: 'Sessiya muddati tugagan.' });
      return;
    }

    const [session] = await db
      .select()
      .from(authSessions)
      .where(and(eq(authSessions.id, existingToken.sessionId), isNull(authSessions.revokedAt)))
      .limit(1);

    if (!session || session.expiresAt < new Date()) {
      clearRefreshCookie(res);
      res.status(401).json({ error: 'Sessiya bekor qilingan.' });
      return;
    }

    const [user] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.id, session.userId))
      .limit(1);

    if (!user || user.status !== 'ACTIVE') {
      clearRefreshCookie(res);
      res.status(403).json({ error: 'Akkaunt faol emas.' });
      return;
    }

    let tenantId: number | null = session.tenantId;
    if (user.role === 'CLIENT_ADMIN') {
      const [membership] = await db
        .select()
        .from(tenantMemberships)
        .where(and(eq(tenantMemberships.userId, user.id), eq(tenantMemberships.status, 'ACTIVE')))
        .limit(1);
      if (!membership) {
        clearRefreshCookie(res);
        res.status(403).json({ error: 'Faol tenant biriktirilmagan.' });
        return;
      }
      tenantId = membership.tenantId;
    }

    const nextRawRefresh = generateOpaqueToken(32);
    const nextHash = sha256Hex(nextRawRefresh);
    const refreshDays = getRuntimeNumber('security.refresh_token_ttl_days', 7);
    const accessTtl = getRuntimeNumber('security.jwt_access_ttl_seconds', 900);
    const nextExpiry = new Date(Date.now() + refreshDays * 86400 * 1000);

    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date(), replacedByHash: nextHash })
      .where(eq(refreshTokens.id, existingToken.id));

    await db.insert(refreshTokens).values({
      sessionId: session.id,
      tokenHash: nextHash,
      expiresAt: nextExpiry,
    });

    await db
      .update(authSessions)
      .set({ refreshTokenHash: nextHash, expiresAt: nextExpiry })
      .where(eq(authSessions.id, session.id));

    const accessToken = signAccessToken(
      {
        sub: user.id,
        login: user.login,
        role: user.role as 'SUPER_ADMIN' | 'CLIENT_ADMIN',
        tenant_id: tenantId,
        session_id: session.id,
      },
      accessTtl,
    );

    setRefreshCookie(res, nextRawRefresh);
    res.json({ accessToken });
  } catch (error) {
    console.error('Refresh error:', error);
    res.status(500).json({ error: 'Sessiyani yangilab bo‘lmadi.' });
  }
});

// Logout
router.post('/logout', requireAdminAuth, async (req: AuthedRequest, res) => {
  try {
    await db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(eq(authSessions.id, req.auth!.sessionId));
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(refreshTokens.sessionId, req.auth!.sessionId));
    await db.insert(authAuditLogs).values({
      userId: req.auth!.userId,
      tenantId: req.auth!.tenantId,
      loginAttempted: req.auth!.login,
      action: 'LOGOUT',
      ipAddress: clientIp(req),
      details: 'Foydalanuvchi tizimdan chiqdi.',
    });
    clearRefreshCookie(res);
    res.json({ ok: true });
  } catch (error) {
    console.error('Logout error:', error);
    clearRefreshCookie(res);
    res.json({ ok: true });
  }
});

// Current profile + attached tenant/bot metadata
router.get('/me', requireAdminAuth, async (req: AuthedRequest, res) => {
  try {
    const [user] = await db
      .select({
        id: adminUsers.id,
        login: adminUsers.login,
        fullName: adminUsers.fullName,
        role: adminUsers.role,
        status: adminUsers.status,
        mustChangePassword: adminUsers.mustChangePassword,
        email: adminUsers.email,
        phone: adminUsers.phone,
        telegramAdminId: adminUsers.telegramAdminId,
        lastLoginAt: adminUsers.lastLoginAt,
        createdAt: adminUsers.createdAt,
      })
      .from(adminUsers)
      .where(eq(adminUsers.id, req.auth!.userId))
      .limit(1);

    if (!user) {
      res.status(404).json({ error: 'Profil topilmadi.' });
      return;
    }

    let tenantInfo: Record<string, unknown> | null = null;
    if (req.auth!.tenantId) {
      const [tenant] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.id, req.auth!.tenantId))
        .limit(1);
      const [bot] = await db
        .select({
          botName: telegramBots.botName,
          botUsername: telegramBots.botUsername,
          status: telegramBots.status,
          webhookActive: telegramBots.webhookActive,
        })
        .from(telegramBots)
        .where(eq(telegramBots.tenantId, req.auth!.tenantId))
        .limit(1);
      const [sub] = await db
        .select()
        .from(tenantSubscriptions)
        .where(eq(tenantSubscriptions.tenantId, req.auth!.tenantId))
        .orderBy(desc(tenantSubscriptions.endsAt))
        .limit(1);

      if (tenant) {
        tenantInfo = {
          id: tenant.id,
          slug: tenant.slug,
          name: tenant.name,
          plan: tenant.plan,
          status: tenant.status,
          botName: bot?.botName || null,
          botUsername: bot?.botUsername || null,
          botStatus: bot?.status || null,
          subscriptionEndsAt: sub?.endsAt || null,
        };
      }
    }

    res.json({
      user,
      tenant: tenantInfo,
      sessionId: req.auth!.sessionId,
    });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({ error: 'Profilni yuklab bo‘lmadi.' });
  }
});

// Active sessions list
router.get('/sessions', requireAdminAuth, async (req: AuthedRequest, res) => {
  try {
    const rows = await db
      .select({
        id: authSessions.id,
        userAgent: authSessions.userAgent,
        ipAddress: authSessions.ipAddress,
        expiresAt: authSessions.expiresAt,
        createdAt: authSessions.createdAt,
      })
      .from(authSessions)
      .where(and(eq(authSessions.userId, req.auth!.userId), isNull(authSessions.revokedAt)))
      .orderBy(desc(authSessions.createdAt));

    res.json({
      sessions: rows.map((r) => ({ ...r, isCurrent: r.id === req.auth!.sessionId })),
    });
  } catch (error) {
    console.error('List sessions error:', error);
    res.status(500).json({ error: 'Sessiyalarni yuklab bo‘lmadi.' });
  }
});

router.delete('/sessions/:sessionId', requireAdminAuth, async (req: AuthedRequest, res) => {
  const targetId = req.params['sessionId'] || '';
  try {
    await db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(authSessions.id, targetId), eq(authSessions.userId, req.auth!.userId)));
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(refreshTokens.sessionId, targetId));
    res.json({ ok: true });
  } catch (error) {
    console.error('Revoke session error:', error);
    res.status(500).json({ error: 'Sessiyani bekor qilib bo‘lmadi.' });
  }
});

// Change password (revokes all OTHER active sessions)
router.post('/change-password', requireAdminAuth, async (req: AuthedRequest, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Parol ma’lumotlari noto‘g‘ri.' });
    return;
  }

  try {
    const [user] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.id, req.auth!.userId))
      .limit(1);

    if (!user || !verifyPassword(parsed.data.currentPassword, user.passwordHash)) {
      res.status(400).json({ error: 'Joriy parol noto‘g‘ri kiritildi.' });
      return;
    }

    if (parsed.data.currentPassword === parsed.data.newPassword) {
      res.status(400).json({ error: 'Yangi parol eski paroldan farq qilishi kerak.' });
      return;
    }

    const pwdCheck = validatePasswordByPolicy(parsed.data.newPassword);
    if (!pwdCheck.ok) {
      res.status(400).json({ error: pwdCheck.error });
      return;
    }

    const prevHashes = await db
      .select({ passwordHash: passwordHistory.passwordHash })
      .from(passwordHistory)
      .where(eq(passwordHistory.userId, user.id))
      .orderBy(desc(passwordHistory.createdAt))
      .limit(5);

    for (const h of prevHashes) {
      if (verifyPassword(parsed.data.newPassword, h.passwordHash)) {
        res.status(400).json({ error: 'Oxirgi 5 ta paroldan birini qayta ishlatib bo‘lmaydi.' });
        return;
      }
    }

    const nextHash = hashPassword(parsed.data.newPassword);
    await db
      .update(adminUsers)
      .set({
        passwordHash: nextHash,
        mustChangePassword: false,
        updatedAt: new Date(),
      })
      .where(eq(adminUsers.id, user.id));

    await db.insert(passwordHistory).values({
      userId: user.id,
      passwordHash: nextHash,
    });

    // Revoke all other active sessions
    await db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(authSessions.userId, user.id),
          ne(authSessions.id, req.auth!.sessionId),
          isNull(authSessions.revokedAt),
        ),
      );

    await db.insert(authAuditLogs).values({
      userId: user.id,
      tenantId: req.auth!.tenantId,
      loginAttempted: user.login,
      action: 'PASSWORD_CHANGED',
      ipAddress: clientIp(req),
      details: 'Parol yangilandi va boshqa barcha sessiyalar bekor qilindi.',
    });

    res.json({ ok: true, message: 'Parol muvaffaqiyatli almashtirildi. Boshqa sessiyalar bekor qilindi.' });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ error: 'Parolni almashtirishda server xatoligi.' });
  }
});

export default router;
