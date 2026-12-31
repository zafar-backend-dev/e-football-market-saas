import { Router, type Request } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  paymentCallbacks,
  telegramBots,
  tenants,
  tenantSettings,
  tenantUsers,
} from '../db/schema.ts';
import { decryptSecret, verifyAccessToken, verifyTelegramInitData } from '../lib/crypto.ts';
import {
  HamyonCallbackService,
  PaymentOrchestrator,
  type HamyonCallbackInput,
} from '../lib/hamyon-engine.ts';

const router = Router();

// ==================== HAMYON OFFICIAL CALLBACKS ====================
// No JWT — authenticated strictly via MD5 signature (md5(shop_id + payment_id + amount + shop_key))
// with constant-time compare and DB-resolved order/tenant binding.

router.post('/webhooks/hamyon/prepare', async (req, res) => {
  try {
    const out = await HamyonCallbackService.processCallback(
      'PREPARE',
      (req.body || {}) as HamyonCallbackInput,
    );
    res.status(out.httpStatus).json(out.body);
  } catch (error) {
    console.error('Hamyon prepare callback error:', error);
    res.status(500).json({ error: 'internal' });
  }
});

router.post('/webhooks/hamyon/complete', async (req, res) => {
  try {
    const out = await HamyonCallbackService.processCallback(
      'COMPLETE',
      (req.body || {}) as HamyonCallbackInput,
    );
    res.status(out.httpStatus).json(out.body);
  } catch (error) {
    console.error('Hamyon complete callback error:', error);
    res.status(500).json({ error: 'internal' });
  }
});

// ==================== UNIFIED PAYMENT API ====================
// Supports authenticated Admin JWT (SUPER_ADMIN or tenant-scoped CLIENT_ADMIN)
// OR verified Telegram WebApp initData (scoped by tenantSlug).

async function resolvePaymentCaller(req: Request): Promise<{
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'WEBAPP_USER';
  tenantId: number | null;
  userId: number | null;
} | null> {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    try {
      const payload = verifyAccessToken(authHeader.slice(7).trim());
      if (payload?.role === 'SUPER_ADMIN') {
        return { role: 'SUPER_ADMIN', tenantId: null, userId: null };
      }
      if (payload?.role === 'CLIENT_ADMIN' && payload.tenant_id) {
        return { role: 'CLIENT_ADMIN', tenantId: payload.tenant_id, userId: null };
      }
    } catch {
      // fall through to WebApp check
    }
  }

  const slug = String(req.headers['x-tenant-slug'] || req.body?.tenantSlug || req.query['tenantSlug'] || '').trim();
  const initData = String(req.headers['x-telegram-init-data'] || '').trim();
  if (!slug || !initData) return null;

  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug)).limit(1);
  if (!tenant || tenant.status === 'BLOCKED') return null;

  const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.tenantId, tenant.id)).limit(1);
  if (!bot?.encryptedToken) return null;

  const token = decryptSecret(bot.encryptedToken);
  const tgUser = verifyTelegramInitData(initData, token);
  if (!tgUser?.id) return null;

  const [u] = await db
    .select({ id: tenantUsers.id })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.telegramId, String(tgUser.id))))
    .limit(1);
  if (!u) return null;

  return { role: 'WEBAPP_USER', tenantId: tenant.id, userId: u.id };
}

function serializeOrderPublic(order: Record<string, unknown>) {
  // Never expose any secret values — only safe payment display metadata
  return {
    id: order['id'],
    tenantId: order['tenantId'],
    botId: order['botId'],
    userId: order['userId'],
    listingId: order['listingId'],
    orderCode: order['orderCode'],
    paymentId: order['providerTxId'] || null,
    providerTxId: order['providerTxId'] || null,
    providerName: order['providerName'] || 'HAMYON',
    paymentType: order['paymentType'],
    baseAmountUzs: order['baseAmountUzs'],
    paymentAdjustmentUzs: order['paymentAdjustmentUzs'] || 0,
    uniqueAmountUzs: order['uniqueAmountUzs'],
    currency: order['currency'] || 'UZS',
    status: order['status'],
    providerStatus: order['providerStatus'] || null,
    cardNumber: order['cardNumber'] || '',
    cardHolder: order['cardHolder'] || '',
    providerMetadata: order['providerMetadata'] || null,
    expiresAt: order['expiresAt'],
    paidAt: order['paidAt'] || null,
    cancelledAt: order['cancelledAt'] || null,
    cancelReason: order['cancelReason'] || null,
    lastError: order['lastError'] || null,
    createdAt: order['createdAt'],
  };
}

router.post('/payments/create', async (req, res) => {
  const caller = await resolvePaymentCaller(req);
  if (!caller || !caller.tenantId) {
    res.status(401).json({ error: 'Avtorizatsiya talab qilinadi.' });
    return;
  }

  const parsed = z
    .object({
      paymentType: z.enum(['LISTING_PAYMENT', 'BALANCE_TOPUP']),
      amount: z.number().int().min(1000).max(50_000_000),
      listingId: z.number().int().positive().optional(),
      userId: z.number().int().positive().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'To‘lov parametrlari noto‘g‘ri.' });
    return;
  }

  const targetUserId = caller.role === 'WEBAPP_USER' ? caller.userId : parsed.data.userId;
  if (!targetUserId) {
    res.status(400).json({ error: 'Foydalanuvchi aniqlanmadi.' });
    return;
  }

  try {
    const [settings] = await db
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, caller.tenantId))
      .limit(1);

    const created = await PaymentOrchestrator.createOrder({
      tenantId: caller.tenantId,
      userId: targetUserId,
      paymentType: parsed.data.paymentType,
      baseAmountUzs: parsed.data.amount,
      listingId: parsed.data.listingId ?? null,
      fallbackCardNumber: settings?.cardNumber || '',
      fallbackCardHolder: settings?.cardHolder || '',
    });

    res.status(created.ok ? 201 : 502).json({
      ok: created.ok,
      payment: serializeOrderPublic(created.order as unknown as Record<string, unknown>),
      adjustmentUzs: created.adjustmentUzs,
      providerMode: created.providerMode,
      message: created.message,
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'AMOUNT_COLLISION_EXHAUSTED') {
      res.status(409).json({
        error: 'Hozirda bir xil summadagi ochiq to‘lovlar juda ko‘p. Bir necha daqiqadan so‘ng urinib ko‘ring.',
      });
      return;
    }
    console.error('Unified create payment error:', error);
    res.status(500).json({ error: 'To‘lov yaratishda xatolik yuz berdi.' });
  }
});

router.get('/payments/:paymentId', async (req, res) => {
  const caller = await resolvePaymentCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Avtorizatsiya talab qilinadi.' });
    return;
  }

  try {
    const order = await PaymentOrchestrator.findOrderByIdentifier(
      String(req.params['paymentId'] || ''),
      caller.tenantId ?? undefined,
    );
    if (!order || (caller.role === 'WEBAPP_USER' && order.userId !== caller.userId)) {
      res.status(404).json({ error: 'To‘lov topilmadi.' });
      return;
    }

    const callbacks =
      caller.role === 'SUPER_ADMIN'
        ? await db
            .select()
            .from(paymentCallbacks)
            .where(eq(paymentCallbacks.paymentOrderId, order.id))
        : [];

    res.json({
      payment: serializeOrderPublic(order as unknown as Record<string, unknown>),
      ...(caller.role === 'SUPER_ADMIN' ? { callbacks } : {}),
    });
  } catch (error) {
    console.error('Get payment error:', error);
    res.status(500).json({ error: 'To‘lovni yuklab bo‘lmadi.' });
  }
});

router.post('/payments/:paymentId/check', async (req, res) => {
  const caller = await resolvePaymentCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Avtorizatsiya talab qilinadi.' });
    return;
  }

  try {
    const order = await PaymentOrchestrator.findOrderByIdentifier(
      String(req.params['paymentId'] || ''),
      caller.tenantId ?? undefined,
    );
    if (!order || (caller.role === 'WEBAPP_USER' && order.userId !== caller.userId)) {
      res.status(404).json({ error: 'To‘lov topilmadi.' });
      return;
    }

    const out = await PaymentOrchestrator.checkOrderStatus(order);
    res.json({
      payment: serializeOrderPublic(out.order as unknown as Record<string, unknown>),
      verified: out.verified,
      message: out.message,
    });
  } catch (error) {
    console.error('Check payment error:', error);
    res.status(500).json({ error: 'To‘lov holatini tekshirib bo‘lmadi.' });
  }
});

router.post('/payments/:paymentId/cancel', async (req, res) => {
  const caller = await resolvePaymentCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Avtorizatsiya talab qilinadi.' });
    return;
  }

  try {
    const order = await PaymentOrchestrator.findOrderByIdentifier(
      String(req.params['paymentId'] || ''),
      caller.tenantId ?? undefined,
    );
    if (!order || (caller.role === 'WEBAPP_USER' && order.userId !== caller.userId)) {
      res.status(404).json({ error: 'To‘lov topilmadi.' });
      return;
    }

    const out = await PaymentOrchestrator.cancelOrder(order, 'merchant');
    res.json({
      ok: out.ok,
      status: out.status,
      payment: serializeOrderPublic(out.order as unknown as Record<string, unknown>),
      message: out.message,
    });
  } catch (error) {
    console.error('Cancel payment error:', error);
    res.status(500).json({ error: 'To‘lovni bekor qilib bo‘lmadi.' });
  }
});

export default router;
