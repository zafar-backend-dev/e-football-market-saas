import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import authRoutes from './src/routes/auth.ts';
import setupRoutes from './src/routes/setup.ts';
import superAdminRoutes from './src/routes/super-admin.ts';
import clientAdminRoutes from './src/routes/client-admin.ts';
import webappRoutes from './src/routes/webapp.ts';
import mediaRoutes from './src/routes/media.ts';
import paymentsRoutes from './src/routes/payments.ts';
import aiAssistantRoutes from './src/routes/ai-assistant.ts';
import {
  checkDatabaseHealth,
  ensureSystemSettingsSeeded,
  registerConfigReloadListener,
  reloadConfigFromDb,
  startConfigListener,
} from './src/lib/config-store.ts';
import { ensureAiIntegrationSeeded, reloadAiSettingsFromDb } from './src/lib/ai-assistant.ts';
import { TelegramMenuButtonService } from './src/lib/telegram-menu-button.ts';
import { sweepStaleMediaGroupBuffers } from './src/lib/telegram-bot-engine.ts';
import { attachWebSocketServer } from './src/lib/ws.ts';

dotenv.config();

const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // Basic security headers (do not set X-Frame-Options because AI Studio renders in an iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // Guard API routes cleanly when PostgreSQL / Cloud SQL is not yet configured
  app.use('/api/v1', (req, res, next) => {
    if (process.env['SQL_HOST']) {
      next();
      return;
    }
    // Allow bootstrap status & silent refresh probes to return their own contract
    if (
      req.path === '/setup/status' ||
      req.path === '/auth/bootstrap-status' ||
      req.path === '/auth/refresh'
    ) {
      next();
      return;
    }
    res.status(503).json({
      dbAvailable: false,
      setupRequired: false,
      setupStatus: 'DB_UNAVAILABLE',
      error: 'Ma’lumotlar bazasi bilan ulanish mavjud emas. Iltimos, Cloud SQL (PostgreSQL) ulanishini sozlang.',
    });
  });

  // API v1 routers
  app.use('/api/v1/setup', setupRoutes);
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/super-admin', superAdminRoutes);
  app.use('/api/v1/admin', clientAdminRoutes);
  app.use('/api/v1/ai-assistant', aiAssistantRoutes);
  app.use('/api/v1', paymentsRoutes);
  app.use('/api/v1', mediaRoutes);
  app.use('/api/v1', webappRoutes);

  // Unknown API route returns JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint topilmadi.' });
  });

  // JSON error handler for API routes
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    console.error('Unhandled API error:', req.method, req.originalUrl, err instanceof Error ? err.message : err);
    if (req.originalUrl.startsWith('/api')) {
      res.status(500).json({ error: 'Serverda kutilmagan xatolik yuz berdi.' });
      return;
    }
    next(err);
  });

  const server = http.createServer(app);
  attachWebSocketServer(server);

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`eFootball Market SaaS server running on http://0.0.0.0:${PORT}`);
    if (!process.env['SQL_HOST']) {
      console.warn('SQL_HOST is not set — running without database until Cloud SQL is configured.');
      return;
    }
    // Hydrate DB-driven runtime configuration without blocking HTTP startup
    void (async () => {
      try {
        const dbHealthy = await checkDatabaseHealth();
        if (!dbHealthy) {
          console.warn('Database temporarily unavailable at startup — running with safe defaults.');
          return;
        }
        await ensureSystemSettingsSeeded();
        await ensureAiIntegrationSeeded();
        registerConfigReloadListener(reloadAiSettingsFromDb);
        const res = await reloadConfigFromDb();
        await reloadAiSettingsFromDb();
        if (!res.ok) {
          console.warn('Config reload warning:', res.error);
        }
        await startConfigListener();
        // Sync Telegram Menu Button ("Ilovani ochish") for all active bots independently
        void TelegramMenuButtonService.syncAllActiveBots().catch((err) => {
          console.warn('MenuButton startup sync warning:', err instanceof Error ? err.message : err);
        });
        // Sweep any orphaned Telegram Media Group buffers left by a prior restart
        void sweepStaleMediaGroupBuffers();
        setInterval(() => {
          void sweepStaleMediaGroupBuffers();
        }, 15_000);
      } catch (err) {
        console.warn('Non-fatal config bootstrap warning:', err instanceof Error ? err.message : err);
      }
    })();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
