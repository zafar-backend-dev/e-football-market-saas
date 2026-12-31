import { Router } from 'express';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  adminUsers,
  authAuditLogs,
  authSessions,
  configurationAuditLogs,
  configurationVersions,
  passwordHistory,
  refreshTokens,
  systemBootstrap,
  systemSettings,
} from '../db/schema.ts';
import {
  bumpConfigVersion,
  ensureSystemSettingsSeeded,
  getBootstrapState,
  getSettingDefinition,
  isValidDomainFormat,
  notifyConfigChanged,
  validatePasswordByPolicy,
} from '../lib/config-store.ts';
import { generateOpaqueToken, hashPassword, sha256Hex, signAccessToken } from '../lib/crypto.ts';
import { seedInitialMarketplaceIfEmpty } from '../lib/seed.ts';
import {
  type AuthedRequest,
  checkLoginRateLimit,
  checkSameOriginCsrf,
  setRefreshCookie,
} from '../middleware/auth.ts';

const router = Router();

const ADVISORY_SETUP_LOCK_ID = 6026001;

const urlOrEmptySchema = z
  .string()
  .trim()
  .max(255)
  .refine(
    (v) => {
      if (!v) return true;
      try {
        const u = new URL(v);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        return false;
      }
    },
    'URL faqat https:// yoki http:// formatida bo‘lishi kerak.',
  );

const domainOrEmptySchema = z
  .string()
  .trim()
  .max(253)
  .refine((v) => isValidDomainFormat(v), 'Domen formati noto‘g‘ri (masalan: market.example.uz).');

const initializeSchema = z
  .object({
    login: z
      .string()
      .trim()
      .min(3, 'Login kamida 3 ta belgidan iborat bo‘lsin.')
      .max(40)
      .regex(/^[a-zA-Z0-9._-]+$/, 'Login faqat lotin harflari, raqamlar va . _ - dan iborat bo‘lsin.'),
    fullName: z.string().trim().min(2, 'Ism va familiyani kiriting.').max(80),
    password: z.string().min(8, 'Parol kamida 8 ta belgidan iborat bo‘lsin.').max(128),
    confirmPassword: z.string().min(1, 'Parolni tasdiqlang.'),
    platformName: z.string().trim().min(2, 'Platforma nomini kiriting.').max(80),
    mainDomain: domainOrEmptySchema.optional().default(''),
    webappDomain: domainOrEmptySchema.optional().default(''),
    backendPublicUrl: urlOrEmptySchema.optional().default(''),
    frontendPublicUrl: urlOrEmptySchema.optional().default(''),
    timezone: z.string().trim().min(2).max(60).optional().default('Asia/Tashkent'),
    defaultLanguage: z.enum(['uz', 'ru', 'en']).optional().default('uz'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Parol va parolni tasdiqlash mos kelmadi.',
    path: ['confirmPassword'],
  });

function clientIp(req: AuthedRequest): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string') return xff.split(',')[0]?.trim() || 'unknown';
  return req.socket.remoteAddress || 'unknown';
}

// Public bootstrap readiness check (never leaks secrets or DB credentials)
router.get('/status', async (_req, res) => {
  const state = await getBootstrapState();
  if (!state.dbAvailable) {
    res.status(503).json({
      dbAvailable: false,
      setupRequired: false,
      setupStatus: 'DB_UNAVAILABLE',
      error: 'Ma’lumotlar bazasi bilan ulanish vaqtincha mavjud emas. Qayta urinib ko‘ring.',
    });
    return;
  }
  res.json(state);
});

// Atomic one-time first-run Super Admin + initial Platform Settings setup
router.post('/initialize', async (req: AuthedRequest, res) => {
  if (!checkSameOriginCsrf(req)) {
    res.status(403).json({ error: 'Ruxsat etilmagan manba (CSRF himoyasi).' });
    return;
  }

  const ip = clientIp(req);
  if (!checkLoginRateLimit(`setup:${ip}`)) {
    res.status(429).json({ error: 'Juda ko‘p urinish. Bir daqiqadan so‘ng qayta urinib ko‘ring.' });
    return;
  }

  const parsed = initializeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Kiritilgan ma’lumotlar noto‘g‘ri.' });
    return;
  }

  const d = parsed.data;
  const pwdCheck = validatePasswordByPolicy(d.password);
  if (!pwdCheck.ok) {
    res.status(400).json({ error: pwdCheck.error });
    return;
  }

  const normalizedLogin = d.login.toLowerCase();
  const reqOrigin = `${req.protocol}://${req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000'}`.replace(/\/+$/, '');
  const backendUrl = (d.backendPublicUrl || reqOrigin).replace(/\/+$/, '');
  const frontendUrl = (d.frontendPublicUrl || backendUrl).replace(/\/+$/, '');

  try {
    // Ensure schema defaults exist before transaction lock
    await ensureSystemSettingsSeeded();

    const result = await db.transaction(async (tx) => {
      // Serialize concurrent first-run setup calls at PostgreSQL level
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_SETUP_LOCK_ID})`);

      const [boot] = await tx
        .select()
        .from(systemBootstrap)
        .where(eq(systemBootstrap.id, 1))
        .limit(1);

      const existingSuper = await tx
        .select({ id: adminUsers.id })
        .from(adminUsers)
        .where(eq(adminUsers.role, 'SUPER_ADMIN'))
        .limit(1);

      if (boot?.setupStatus === 'COMPLETED' || existingSuper.length > 0) {
        return { conflict: true as const };
      }

      const existingLogin = await tx
        .select({ id: adminUsers.id })
        .from(adminUsers)
        .where(eq(adminUsers.login, normalizedLogin))
        .limit(1);
      if (existingLogin.length > 0) {
        return { loginTaken: true as const };
      }

      const passwordHash = hashPassword(d.password);
      const [createdAdmin] = await tx
        .insert(adminUsers)
        .values({
          login: normalizedLogin,
          fullName: d.fullName,
          passwordHash,
          role: 'SUPER_ADMIN',
          status: 'ACTIVE',
          mustChangePassword: false,
          lastLoginAt: new Date(),
        })
        .returning();

      if (!createdAdmin) {
        throw new Error('Super Admin akkauntini yaratib bo‘lmadi.');
      }

      await tx.insert(passwordHistory).values({
        userId: createdAdmin.id,
        passwordHash,
      });

      const initialSettings: Record<string, string> = {
        'platform.name': d.platformName,
        'platform.main_domain': d.mainDomain,
        'platform.webapp_domain': d.webappDomain,
        'platform.backend_public_url': backendUrl,
        'platform.frontend_public_url': frontendUrl,
        'platform.webhook_base_url': backendUrl,
        'platform.timezone': d.timezone,
        'platform.default_language': d.defaultLanguage,
        'platform.status': 'ACTIVE',
      };

      for (const [key, value] of Object.entries(initialSettings)) {
        const def = getSettingDefinition(key);
        await tx
          .insert(systemSettings)
          .values({
            settingKey: key,
            category: def?.category || 'PLATFORM',
            settingValue: value,
            valueType: def?.valueType || 'string',
            isSensitive: false,
            description: def?.description || key,
            updatedBy: createdAdmin.id,
          })
          .onConflictDoUpdate({
            target: systemSettings.settingKey,
            set: {
              settingValue: value,
              updatedBy: createdAdmin.id,
              updatedAt: new Date(),
            },
          });
      }

      await tx
        .insert(systemBootstrap)
        .values({
          id: 1,
          setupStatus: 'COMPLETED',
          initializedByUserId: createdAdmin.id,
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: systemBootstrap.id,
          set: {
            setupStatus: 'COMPLETED',
            initializedByUserId: createdAdmin.id,
            completedAt: new Date(),
            updatedAt: new Date(),
          },
        });

      await tx.insert(configurationAuditLogs).values({
        actorId: createdAdmin.id,
        settingKey: 'system.bootstrap',
        scopeType: 'SETUP',
        scopeId: '1',
        action: 'INITIAL_SETUP_COMPLETED',
        oldValueMasked: 'NOT_CONFIGURED',
        newValueMasked: `COMPLETED (${d.platformName})`,
        ipAddress: ip,
      });

      await tx.insert(configurationVersions).values({
        scopeType: 'SETUP',
        scopeId: '1',
        version: 1,
        changedBy: createdAdmin.id,
        snapshotMasked: initialSettings,
      });

      await tx.insert(authAuditLogs).values({
        userId: createdAdmin.id,
        loginAttempted: createdAdmin.login,
        action: 'SUPER_ADMIN_INITIALIZED',
        ipAddress: ip,
        details: 'Birinchi martalik /setup orqali Super Admin va platforma sozlamalari yaratildi.',
      });

      const sessionId = generateOpaqueToken(16);
      const rawRefreshToken = generateOpaqueToken(32);
      const refreshHash = sha256Hex(rawRefreshToken);
      const expiresAt = new Date(Date.now() + 7 * 86400 * 1000);

      await tx.insert(authSessions).values({
        id: sessionId,
        userId: createdAdmin.id,
        tenantId: null,
        refreshTokenHash: refreshHash,
        userAgent: (req.headers['user-agent'] || '').slice(0, 240),
        ipAddress: ip,
        expiresAt,
      });

      await tx.insert(refreshTokens).values({
        sessionId,
        tokenHash: refreshHash,
        expiresAt,
      });

      return {
        conflict: false as const,
        loginTaken: false as const,
        createdAdmin,
        sessionId,
        rawRefreshToken,
      };
    });

    if (result.conflict) {
      res.status(409).json({
        error: 'Tizim allaqachon sozlangan. Login sahifasi orqali kiring.',
        redirectTo: '/login',
      });
      return;
    }

    if (result.loginTaken) {
      res.status(409).json({ error: 'Ushbu login allaqachon band.' });
      return;
    }

    // Seed RBAC templates and initial multi-tenant workspace (idempotent)
    await seedInitialMarketplaceIfEmpty(backendUrl);
    await bumpConfigVersion({
      scopeType: 'GLOBAL',
      scopeId: 'global',
      changedBy: result.createdAdmin.id,
      snapshotMasked: { 'platform.name': d.platformName, 'platform.main_domain': d.mainDomain },
    });
    await notifyConfigChanged('SETUP', 'initial');

    const accessToken = signAccessToken({
      sub: result.createdAdmin.id,
      login: result.createdAdmin.login,
      role: 'SUPER_ADMIN',
      tenant_id: null,
      session_id: result.sessionId,
    });

    setRefreshCookie(res, result.rawRefreshToken);
    res.status(201).json({
      accessToken,
      user: {
        id: result.createdAdmin.id,
        login: result.createdAdmin.login,
        fullName: result.createdAdmin.fullName,
        role: 'SUPER_ADMIN',
        status: result.createdAdmin.status,
        mustChangePassword: false,
        tenantId: null,
        redirectTo: '/super-admin/dashboard',
      },
    });
  } catch (error) {
    console.error('Setup initialize error:', error);
    res.status(503).json({
      error: 'Ma’lumotlar bazasi bilan bog‘lanishda xatolik yuz berdi. Keyinroq qayta urinib ko‘ring.',
    });
  }
});

export default router;
