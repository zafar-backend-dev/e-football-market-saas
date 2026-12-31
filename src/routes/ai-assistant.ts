import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { aiConversations, aiMessages, systemLogs } from '../db/schema.ts';
import {
  buildQuickQuestions,
  buildSystemInstruction,
  generateAiResponse,
  generateAiStreamResponse,
  getAiSettings,
  isClientAdminBlockedPrompt,
  pruneExpiredAiConversations,
  sanitizeContextForRole,
  scrubSecretsFromText,
} from '../lib/ai-assistant.ts';
import { type AuthedRequest, requireAdminAuth } from '../middleware/auth.ts';

const router = Router();
router.use(requireAdminAuth);

const contextSchema = z.object({
  contextKey: z.string().trim().max(100).optional(),
  page: z.string().trim().max(100).optional(),
  section: z.string().trim().max(120).optional(),
  elementType: z
    .enum(['MENU', 'PAGE', 'SECTION', 'STAT', 'TABLE_COLUMN', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'CHECKBOX', 'MODAL'])
    .optional(),
  field: z.string().trim().max(120).optional(),
  fieldKey: z.string().trim().max(80).optional(),
  description: z.string().trim().max(500).optional(),
  validation: z.string().trim().max(300).optional(),
  example: z.string().trim().max(200).optional(),
  currentValue: z.union([z.string().max(300), z.number(), z.boolean(), z.null()]).optional(),
  language: z.string().trim().max(16).optional(),
});

const chatSchema = z.object({
  conversationId: z.number().int().positive().nullable().optional(),
  message: z.string().trim().min(1, 'Savol matnini kiriting.').max(2000, 'Savol juda uzun (maks. 2000 belgi).'),
  context: contextSchema.optional(),
});

// Resolve & validate current element context (server-side role check)
router.post('/context', async (req: AuthedRequest, res) => {
  const parsed = contextSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Kontekst ma’lumotlari noto‘g‘ri.' });
    return;
  }

  // Strictly use authenticated DB-verified role from middleware — NEVER trust frontend role/tenant_id
  const verifiedRole = req.auth!.role;
  const aiCfg = await getAiSettings();
  const enabledForRole =
    aiCfg.isEnabled && (verifiedRole === 'SUPER_ADMIN' ? aiCfg.superAdminEnabled : aiCfg.clientAdminEnabled);

  const sanitized = sanitizeContextForRole(parsed.data, verifiedRole);
  if (!sanitized.ok || !sanitized.context) {
    res.status(403).json({
      error: sanitized.error || 'Bu bo‘lim haqida ma’lumot olishga ruxsatingiz yo‘q.',
    });
    return;
  }

  res.json({
    enabled: enabledForRole,
    configured: aiCfg.apiKeySet,
    context: sanitized.context,
    quickQuestions: buildQuickQuestions(sanitized.context),
  });
});

// Context-aware multi-turn chat endpoint
router.post('/chat', async (req: AuthedRequest, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'So‘rov ma’lumotlari noto‘g‘ri.' });
    return;
  }

  const userId = req.auth!.userId;
  const verifiedRole = req.auth!.role;
  const tenantId = verifiedRole === 'CLIENT_ADMIN' ? req.auth!.tenantId : null;

  const aiCfg = await getAiSettings();
  if (!aiCfg.isEnabled) {
    res.status(503).json({
      error: 'AI yordamchi hozircha Super Admin tomonidan o‘chirilgan.',
      errorCode: 'DISABLED',
    });
    return;
  }
  if (verifiedRole === 'CLIENT_ADMIN' && !aiCfg.clientAdminEnabled) {
    res.status(403).json({
      error: 'Client Admin paneli uchun AI yordamchi vaqtincha o‘chirilgan.',
      errorCode: 'DISABLED',
    });
    return;
  }
  if (verifiedRole === 'SUPER_ADMIN' && !aiCfg.superAdminEnabled) {
    res.status(403).json({
      error: 'Super Admin paneli uchun AI yordamchi vaqtincha o‘chirilgan.',
      errorCode: 'DISABLED',
    });
    return;
  }

  const sanitized = sanitizeContextForRole(parsed.data.context || {}, verifiedRole);
  if (!sanitized.ok || !sanitized.context) {
    res.status(403).json({
      error: sanitized.error || 'Ushbu element haqida so‘rov yuborishga ruxsatingiz yo‘q.',
    });
    return;
  }
  const activeContext = sanitized.context;
  const cleanUserMsg = scrubSecretsFromText(parsed.data.message);

  try {
    // Periodic retention cleanup (non-blocking)
    void pruneExpiredAiConversations(aiCfg.retentionDays);

    let conversationId = parsed.data.conversationId || null;

    if (conversationId) {
      const [existing] = await db
        .select()
        .from(aiConversations)
        .where(eq(aiConversations.id, conversationId))
        .limit(1);

      if (
        !existing ||
        existing.userId !== userId ||
        (verifiedRole === 'CLIENT_ADMIN' && existing.tenantId !== tenantId)
      ) {
        res.status(403).json({ error: 'Ushbu suhbatga kirish huquqingiz yo‘q.' });
        return;
      }

      await db
        .update(aiConversations)
        .set({
          currentPage: activeContext.page,
          currentElement: activeContext.field,
          contextMeta: activeContext,
          updatedAt: new Date(),
        })
        .where(eq(aiConversations.id, existing.id));
    } else {
      const [created] = await db
        .insert(aiConversations)
        .values({
          userId,
          role: verifiedRole,
          tenantId,
          currentPage: activeContext.page,
          currentElement: activeContext.field,
          contextMeta: activeContext,
        })
        .returning();
      if (!created) {
        res.status(500).json({ error: 'Suhbat yaratib bo‘lmadi.' });
        return;
      }
      conversationId = created.id;
    }

    // Store user message (scrubbed)
    await db.insert(aiMessages).values({
      conversationId,
      senderType: 'USER',
      message: cleanUserMsg,
      contextSnapshot: activeContext,
    });

    // Hard server-side refusal for forbidden Client Admin topics BEFORE calling AI provider
    if (isClientAdminBlockedPrompt(cleanUserMsg, verifiedRole)) {
      const refusal =
        'Kechirasiz, bu savol sizning vakolatingiz doirasida emas. Client Admin sifatida siz faqat o‘z botingizning biznes sozlamalari, e’lonlar, tariflar, foydalanuvchilar, to‘lovlar va kanal/garant boshqaruvi haqida ma’lumot olishingiz mumkin. Bot tokenlari, API kalitlar, global webhook va boshqa tenant ma’lumotlari yopiq hisoblanadi.';
      const [savedRefusal] = await db
        .insert(aiMessages)
        .values({
          conversationId,
          senderType: 'ASSISTANT',
          message: refusal,
          contextSnapshot: activeContext,
        })
        .returning();
      res.json({
        conversationId,
        context: activeContext,
        message: savedRefusal,
        blockedByPolicy: true,
      });
      return;
    }

    // Fetch prior messages for multi-turn context (excluding the message we just inserted)
    const recentRows = await db
      .select()
      .from(aiMessages)
      .where(eq(aiMessages.conversationId, conversationId))
      .orderBy(desc(aiMessages.createdAt))
      .limit(aiCfg.maxHistory + 1);

    const priorHistory = recentRows
      .slice(1) // skip the latest user message we just saved
      .reverse()
      .map((m) => ({
        senderType: m.senderType as 'USER' | 'ASSISTANT' | 'SYSTEM',
        message: m.message,
      }));

    const systemInstruction = buildSystemInstruction(aiCfg, verifiedRole, activeContext, tenantId);
    const aiResp = await generateAiResponse({
      settings: aiCfg,
      systemInstruction,
      history: priorHistory,
      userMessage: cleanUserMsg,
    });

    if (!aiResp.ok || !aiResp.text) {
      await db.insert(systemLogs).values({
        tenantId,
        level: 'WARN',
        category: 'AI_ASSISTANT',
        message: `AI so‘rov xatosi (${aiResp.errorCode || 'ERROR'}) — rol: ${verifiedRole}`,
        meta: { page: activeContext.page, element: activeContext.fieldKey },
      });
      res.status(aiResp.errorCode === 'NOT_CONFIGURED' ? 503 : aiResp.errorCode === 'QUOTA_EXCEEDED' ? 429 : 502).json({
        error: aiResp.error || 'AI javob olib bo‘lmadi.',
        errorCode: aiResp.errorCode,
        conversationId,
      });
      return;
    }

    const [savedAssistant] = await db
      .insert(aiMessages)
      .values({
        conversationId,
        senderType: 'ASSISTANT',
        message: aiResp.text,
        contextSnapshot: activeContext,
      })
      .returning();

    res.json({
      conversationId,
      context: activeContext,
      message: savedAssistant,
    });
  } catch (error) {
    console.error('AI assistant chat error:', error);
    res.status(500).json({ error: 'AI yordamchi bilan bog‘lanishda xatolik yuz berdi.' });
  }
});

// Low-latency SSE streaming chat endpoint
router.post('/chat/stream', async (req: AuthedRequest, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'So‘rov ma’lumotlari noto‘g‘ri.' });
    return;
  }

  const userId = req.auth!.userId;
  const verifiedRole = req.auth!.role;
  const tenantId = verifiedRole === 'CLIENT_ADMIN' ? req.auth!.tenantId : null;

  const aiCfg = await getAiSettings();
  if (!aiCfg.isEnabled) {
    res.status(503).json({
      error: 'AI yordamchi hozircha Super Admin tomonidan o‘chirilgan.',
      errorCode: 'DISABLED',
    });
    return;
  }
  if (verifiedRole === 'CLIENT_ADMIN' && !aiCfg.clientAdminEnabled) {
    res.status(403).json({
      error: 'Client Admin paneli uchun AI yordamchi vaqtincha o‘chirilgan.',
      errorCode: 'DISABLED',
    });
    return;
  }
  if (verifiedRole === 'SUPER_ADMIN' && !aiCfg.superAdminEnabled) {
    res.status(403).json({
      error: 'Super Admin paneli uchun AI yordamchi vaqtincha o‘chirilgan.',
      errorCode: 'DISABLED',
    });
    return;
  }

  const sanitized = sanitizeContextForRole(parsed.data.context || {}, verifiedRole);
  if (!sanitized.ok || !sanitized.context) {
    res.status(403).json({
      error: sanitized.error || 'Ushbu element haqida so‘rov yuborishga ruxsatingiz yo‘q.',
    });
    return;
  }
  const activeContext = sanitized.context;
  const cleanUserMsg = scrubSecretsFromText(parsed.data.message);

  let conversationId = parsed.data.conversationId || null;
  try {
    void pruneExpiredAiConversations(aiCfg.retentionDays);

    if (conversationId) {
      const [existing] = await db
        .select()
        .from(aiConversations)
        .where(eq(aiConversations.id, conversationId))
        .limit(1);

      if (
        !existing ||
        existing.userId !== userId ||
        (verifiedRole === 'CLIENT_ADMIN' && existing.tenantId !== tenantId)
      ) {
        res.status(403).json({ error: 'Ushbu suhbatga kirish huquqingiz yo‘q.' });
        return;
      }

      await db
        .update(aiConversations)
        .set({
          currentPage: activeContext.page,
          currentElement: activeContext.field,
          contextMeta: activeContext,
          updatedAt: new Date(),
        })
        .where(eq(aiConversations.id, existing.id));
    } else {
      const [created] = await db
        .insert(aiConversations)
        .values({
          userId,
          role: verifiedRole,
          tenantId,
          currentPage: activeContext.page,
          currentElement: activeContext.field,
          contextMeta: activeContext,
        })
        .returning();
      if (!created) {
        res.status(500).json({ error: 'Suhbat yaratib bo‘lmadi.' });
        return;
      }
      conversationId = created.id;
    }

    await db.insert(aiMessages).values({
      conversationId,
      senderType: 'USER',
      message: cleanUserMsg,
      contextSnapshot: activeContext,
    });
  } catch (error) {
    console.error('AI stream setup error:', error);
    res.status(500).json({ error: 'Suhbatni tayyorlashda xatolik yuz berdi.' });
    return;
  }

  // Switch to SSE stream
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  sendEvent('meta', { conversationId, context: activeContext });

  if (isClientAdminBlockedPrompt(cleanUserMsg, verifiedRole)) {
    const refusal =
      'Kechirasiz, bu savol sizning vakolatingiz doirasida emas. Client Admin sifatida siz faqat o‘z botingizning biznes sozlamalari, e’lonlar, tariflar, foydalanuvchilar, to‘lovlar va kanal/garant boshqaruvi haqida ma’lumot olishingiz mumkin.';
    const [savedRefusal] = await db
      .insert(aiMessages)
      .values({
        conversationId,
        senderType: 'ASSISTANT',
        message: refusal,
        contextSnapshot: activeContext,
      })
      .returning();
    sendEvent('delta', { text: refusal });
    sendEvent('done', { conversationId, message: savedRefusal, blockedByPolicy: true });
    res.end();
    return;
  }

  const clientAbort = new AbortController();
  req.on('close', () => clientAbort.abort());

  try {
    const recentRows = await db
      .select()
      .from(aiMessages)
      .where(eq(aiMessages.conversationId, conversationId))
      .orderBy(desc(aiMessages.createdAt))
      .limit(aiCfg.maxHistory + 1);

    const priorHistory = recentRows
      .slice(1)
      .reverse()
      .map((m) => ({
        senderType: m.senderType as 'USER' | 'ASSISTANT' | 'SYSTEM',
        message: m.message,
      }));

    const systemInstruction = buildSystemInstruction(aiCfg, verifiedRole, activeContext, tenantId);
    const aiResp = await generateAiStreamResponse({
      settings: aiCfg,
      systemInstruction,
      history: priorHistory,
      userMessage: cleanUserMsg,
      externalSignal: clientAbort.signal,
      onDelta: (chunk) => {
        sendEvent('delta', { text: chunk });
      },
    });

    if (!aiResp.ok || !aiResp.text) {
      await db.insert(systemLogs).values({
        tenantId,
        level: 'WARN',
        category: 'AI_ASSISTANT',
        message: `AI stream xatosi (${aiResp.errorCode || 'ERROR'}, ${aiResp.latencyMs ?? 0}ms) — rol: ${verifiedRole}`,
        meta: { page: activeContext.page, element: activeContext.fieldKey, latencyMs: aiResp.latencyMs ?? 0 },
      });
      sendEvent('error', {
        error: aiResp.error || 'AI javob olib bo‘lmadi.',
        errorCode: aiResp.errorCode,
        conversationId,
      });
      res.end();
      return;
    }

    const [savedAssistant] = await db
      .insert(aiMessages)
      .values({
        conversationId,
        senderType: 'ASSISTANT',
        message: aiResp.text,
        contextSnapshot: activeContext,
      })
      .returning();

    sendEvent('done', { conversationId, message: savedAssistant, latencyMs: aiResp.latencyMs });
    res.end();
  } catch (error) {
    console.error('AI stream runtime error:', error);
    sendEvent('error', { error: 'AI javob uzatishda xatolik yuz berdi.', conversationId });
    res.end();
  }
});

// List only the authenticated user's own conversations (strict tenant & user isolation)
router.get('/conversations', async (req: AuthedRequest, res) => {
  const userId = req.auth!.userId;
  const verifiedRole = req.auth!.role;
  const tenantId = verifiedRole === 'CLIENT_ADMIN' ? req.auth!.tenantId : null;

  try {
    const whereClause =
      verifiedRole === 'CLIENT_ADMIN' && tenantId !== null
        ? and(eq(aiConversations.userId, userId), eq(aiConversations.tenantId, tenantId))
        : eq(aiConversations.userId, userId);

    const rows = await db
      .select()
      .from(aiConversations)
      .where(whereClause)
      .orderBy(desc(aiConversations.updatedAt))
      .limit(30);

    res.json({ conversations: rows });
  } catch (error) {
    console.error('List AI conversations error:', error);
    res.status(500).json({ error: 'Suhbatlar tarixini yuklab bo‘lmadi.' });
  }
});

// Get messages inside a single owned conversation
router.get('/conversations/:conversationId', async (req: AuthedRequest, res) => {
  const convId = Number(req.params['conversationId']);
  if (!Number.isInteger(convId) || convId <= 0) {
    res.status(400).json({ error: 'Suhbat ID noto‘g‘ri.' });
    return;
  }

  const userId = req.auth!.userId;
  const verifiedRole = req.auth!.role;
  const tenantId = verifiedRole === 'CLIENT_ADMIN' ? req.auth!.tenantId : null;

  try {
    const [conv] = await db
      .select()
      .from(aiConversations)
      .where(eq(aiConversations.id, convId))
      .limit(1);

    if (
      !conv ||
      conv.userId !== userId ||
      (verifiedRole === 'CLIENT_ADMIN' && conv.tenantId !== tenantId)
    ) {
      res.status(404).json({ error: 'Suhbat topilmadi.' });
      return;
    }

    const messages = await db
      .select()
      .from(aiMessages)
      .where(eq(aiMessages.conversationId, conv.id))
      .orderBy(asc(aiMessages.createdAt));

    res.json({ conversation: conv, messages });
  } catch (error) {
    console.error('Get AI conversation error:', error);
    res.status(500).json({ error: 'Suhbatni yuklab bo‘lmadi.' });
  }
});

// Delete owned conversation
router.delete('/conversations/:conversationId', async (req: AuthedRequest, res) => {
  const convId = Number(req.params['conversationId']);
  if (!Number.isInteger(convId) || convId <= 0) {
    res.status(400).json({ error: 'Suhbat ID noto‘g‘ri.' });
    return;
  }

  const userId = req.auth!.userId;
  const verifiedRole = req.auth!.role;
  const tenantId = verifiedRole === 'CLIENT_ADMIN' ? req.auth!.tenantId : null;

  try {
    const whereClause =
      verifiedRole === 'CLIENT_ADMIN' && tenantId !== null
        ? and(
            eq(aiConversations.id, convId),
            eq(aiConversations.userId, userId),
            eq(aiConversations.tenantId, tenantId),
          )
        : and(eq(aiConversations.id, convId), eq(aiConversations.userId, userId));

    const deleted = await db
      .delete(aiConversations)
      .where(whereClause)
      .returning({ id: aiConversations.id });

    if (deleted.length === 0) {
      res.status(404).json({ error: 'Suhbat topilmadi.' });
      return;
    }

    res.json({ ok: true });
  } catch (error) {
    console.error('Delete AI conversation error:', error);
    res.status(500).json({ error: 'Suhbatni o‘chirib bo‘lmadi.' });
  }
});

export default router;
