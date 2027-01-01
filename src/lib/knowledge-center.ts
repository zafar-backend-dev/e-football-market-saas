import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { integrationSettings, systemSettings } from '../db/schema.ts';
import { HELP_REGISTRY } from './help-registry.ts';
import { scrubSecretsFromText } from './ai-assistant.ts';

export const KNOWLEDGE_VERSION = 'v2.35.3';
export const KNOWLEDGE_LAST_UPDATED = '2027-01-01';

export type KnowledgeCategory = 'ARXITEKTURA' | 'TEXNIK' | 'TARIX' | 'NAZORAT';
export type KnowledgeVerificationStatus = 'VERIFIED' | 'PARTIAL' | 'UNVERIFIED';

export interface KnowledgeSection {
  id: string;
  order: number;
  title: string;
  shortTitle: string;
  category: KnowledgeCategory;
  summary: string;
  verificationStatus: KnowledgeVerificationStatus;
  verifiedAt: string;
  sourceFiles: string[];
  tags: string[];
  contentMarkdown: string;
}

export interface ScannedFile {
  path: string;
  lines: number;
  bytes: number;
  group: string;
  purpose: string;
}

export interface ScannedEndpoint {
  method: string;
  fullPath: string;
  file: string;
  line: number;
  authLevel: string;
  purpose: string;
}

export interface ScannedTable {
  name: string;
  exportName: string;
  columnsCount: number;
  indexesCount: number;
  foreignKeys: string[];
  liveExists: boolean;
  liveRows: number | null;
  group: string;
}

export interface DiscrepancyItem {
  id: string;
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  area: string;
  title: string;
  detail: string;
  recommendation: string;
}

export interface KnowledgeSnapshot {
  version: string;
  projectName: string;
  lastUpdated: string;
  lastSyncedAt: string;
  syncStatus: 'OK' | 'DRIFT_DETECTED' | 'PARTIAL';
  sectionsCount: number;
  verifiedSectionsCount: number;
  unverifiedSections: string[];
  codeStats: {
    filesCount: number;
    totalLines: number;
    endpointsCount: number;
    dbTablesInSchema: number;
    dbTablesLive: number | null;
    dependenciesCount: number;
    devDependenciesCount: number;
    systemSettingsCount: number;
    integrationsCount: number;
    helpRegistryCount: number;
  };
  undocumentedItems: {
    files: string[];
    endpoints: string[];
    tables: string[];
  };
  discrepancies: DiscrepancyItem[];
  sections: KnowledgeSection[];
  fullMarkdownSizeBytes: number;
  copyChunksCount: number;
  dbConnected: boolean;
}

const FILE_PURPOSES: Record<string, { group: string; purpose: string }> = {
  'server.ts': { group: 'Backend Core', purpose: 'Asosiy Express + HTTP + WebSocket (ws) + Vite middleware server kirish nuqtasi, DB-driven bootstrap va startup Menu Button sinxronizatsiyasi.' },
  'index.html': { group: 'Frontend Core', purpose: 'HTML entry point: lang="uz", Google Fonts (Plus Jakarta Sans, DM Sans, JetBrains Mono), Telegram WebApp SDK va SEO meta teglari.' },
  'vite.config.ts': { group: 'Config & Build', purpose: 'Vite konfiguratsiyasi, Tailwind v4 plugin, React pre-bundle va src/assets ni dist/src/assets ga nusxalash.' },
  'tsconfig.json': { group: 'Config & Build', purpose: 'TypeScript kompilyator konfiguratsiyasi.' },
  'package.json': { group: 'Config & Build', purpose: 'Skriptlar (dev, start, build, lint) va barcha runtime/dev dependency ro‘yxati.' },
  'metadata.json': { group: 'Config & Build', purpose: 'Loyiha nomi, tavsifi va server-side Gemini API qobiliyati metadatalari.' },
  '.env.example': { group: 'Config & Build', purpose: 'Faqat infratuzilma bootstrap o‘zgaruvchilari namunasi (maxfiy qiymatlarsiz).' },
  'AGENTS.md': { group: 'Standart & Xotira', purpose: 'Kelajakdagi barcha AI agentlar va dasturchilar uchun majburiy Project Knowledge Center va xavfsizlik qoidalari.' },
  'firebase-applet-config.json': { group: 'Legacy / Unused', purpose: 'Shablondan qolgan Firebase konfiguratsiya fayli (joriy runtime Cloud SQL PostgreSQL dan foydalanadi).' },
  'src/main.tsx': { group: 'Frontend Core', purpose: 'React 19 root mount nuqtasi.' },
  'src/App.tsx': { group: 'Frontend Core', purpose: 'React Router v7 marshrutlari va role-based route guard komponentlari (ProtectedSuperAdmin, ProtectedClientAdmin, ProtectedPasswordChange).' },
  'src/index.css': { group: 'Dizayn tizimi', purpose: 'Tailwind CSS v4 @import, class-based dark variant, font o‘zgaruvchilari, --ca-* (Client Admin) va Stitch v3 --wa-* (WebApp Marketplace) Light/Dark tokenlari, .wa-glass/.wa-card/.wa-card-3d/.wa-skeleton/.wa-stagger/.wa-input va prefers-reduced-motion stillari.' },
  'src/contexts/AuthContext.tsx': { group: 'Frontend Context', purpose: 'Yagona Auth holati: JWT access token xotirada, cookie refresh, theme (light/dark), authFetch va WebSocket ulanishi.' },
  'src/contexts/HelpContext.tsx': { group: 'Frontend Context', purpose: 'Kontekstli "Bu nima?" AI yordamchi holati, SSE streaming (/chat/stream), suhbatlar tarixi va AbortController boshqaruvi.' },
  'src/components/ui.tsx': { group: 'UI Komponentlar', purpose: 'Umumiy UI primitive’lar: ToastHost, useToasts, Modal, ImageWithFallback (normalizeMediaUrl, fallbackSrc, finite 1-step fallback, onLoadSuccess, Qayta yuklash retry, compact rejimi), EmptyState, TableSkeleton, StatCard.' },
  'src/components/HelpButton.tsx': { group: 'UI Komponentlar', purpose: 'Har bir element yonidagi ixcham ? tugmasi va jadval ustunlari uchun ColLabel komponenti.' },
  'src/components/AiChatDrawer.tsx': { group: 'AI Assistant UI', purpose: 'O‘ng tomondan ochiladigan kontekstli AI chat drawer: Qisqa ma’lumot, streaming javob, tarix, tezkor savollar va sozlanmagan API ogohlantirishi.' },
  'src/components/AiSettingsTab.tsx': { group: 'Super Admin UI', purpose: 'Super Admin → Tizim sozlamalari → AI Assistant tabi: kalit (maskalangan), model presetlari, prompt versiyalari, timeout va jonli test.' },
  'src/components/SystemSettingsPanel.tsx': { group: 'Super Admin UI', purpose: 'DB-driven Tizim sozlamalari paneli (7 ta ichki tab: Platforma, Telegram botlar, Hamyon API, AI Assistant, Xavfsizlik, Biznes, Tarix va versiyalar).' },
  'src/components/HamyonSettingsTab.tsx': { group: 'Super Admin UI', purpose: 'Super Admin → Tizim sozlamalari → Hamyon API tabi: DB-driven Shop ID, maskalangan AES-256-GCM Shop Key (Replace Secret), Base URL, prepare/complete callback URL nusxalash va read-only ulanish testi.' },
  'src/components/HamyonMonitoringPanel.tsx': { group: 'Super Admin UI', purpose: 'Super Admin → Hamyon to‘lovlari sahifasi: KPI kartalar, tenant kesimida tushum, filtrlar, callback tarixi drawer va asosli izohli reconciliation.' },
  'src/components/ProjectKnowledgeCenter.tsx': { group: 'Super Admin UI', purpose: 'Loyiha xotirasi (Project Knowledge Center): 16 bo‘lim, qidiruv, filtr, safe Markdown ko‘rish oynasi, bir bosishda/bo‘laklab nusxalash va eksport.' },
  'src/components/ImageUploader.tsx': { group: 'UI Komponentlar', purpose: 'useStableLocalMediaPreviews hooki (yagona blob URL registry), LocalImageUploader va ServerImageUploader (darhol local preview, status/spinner, retry, AbortController + deleted ID race guard, canonical imageIds reorder, Asosiy rasm, ‹/›/×, MediaLightbox) hamda ListingImageGallery.' },
  'src/components/webapp/MediaLightbox.tsx': { group: 'WebApp UI', purpose: 'Fullscreen MediaLightbox: Escape / ArrowLeft / ArrowRight, touch swipe, prev/next tugmalari, index/total hisoblagich, GIF badge, fallbackUrl, auto-close empty items, normalizeMediaUrl, video URL fallback va body scroll-lock.' },
  'src/components/webapp/wa-primitives.tsx': { group: 'WebApp UI', purpose: 'Yagona Telegram Mini App UI primitive’lari (v2.35.0): WaCard (24px radius, scale 0.97), WaButton (>=46px, 16px radius, sheen yorug‘lik effekti), WaChip, WaStatusPill (pulse qo‘llab-quvvatlovi bilan) va WaFreeBadge (0 so‘m bepul tariflar uchun yaltiroq yorliq).' },
  'src/components/webapp/MarketplaceCards.tsx': { group: 'WebApp UI', purpose: 'Bozor e’lon kartalari (v2.35.0, Stitch «Zafar Bot — Bozor»): MarketplaceSearch («O‘yinchi ID yoki kod...»), fade-scroll MarketplaceCategoryFilter, MarketplaceCardSkeleton, rasmsiz BUY kartasi (.wa-price-box, copyable ID, Platforma, Ayirboshlash mumkin, Sotib oluvchiga yozish → E’lon berish → Garant bilan bog‘lanish), SELL kartasi (16:10 rasm tepada + .wa-price-box + 3-tugmali footer) va solid 4-tab MarketplaceBottomNavigation.' },
  'src/lib/listing-validation.ts': { group: 'Yordamchi modullar', purpose: 'Client va server uchun yagona e’lon sarlavhasi / BUY tavsif validatori (v2.34.0): o‘zbekcha lotin, kirill, raqam, bo‘shliq, asosiy tinish belgilari, minimal uzunlik va kamida 2 ta harf tekshiruvi.' },
  'src/components/webapp/MyListingCard.tsx': { group: 'WebApp UI', purpose: '«Mening e’lonlarim» Stitch v3 1:1 kartasi (v2.31.0): uploader karta ichida yo‘q (faqat Tahrirlash modalida), SELL 16:10 cover / BUY ixcham Indigo top-row, --wa-status-* va --wa-type-* pillari, real rasm soni, grid-cols-3 >=44px amallar.' },
  'src/components/webapp/webapp-tokens.ts': { group: 'Dizayn tizimi', purpose: 'WebApp holat/tur rang token mapping jadvali (raw hex kodlarsiz) va o‘zbekcha WEBAPP_HELP_COPY lug‘ati.' },
  'src/components/webapp/WebAppHelpButton.tsx': { group: 'WebApp UI', purpose: 'Admin JWT talab qilmaydigan sibling «?» yordam tugmasi va Accessible dialog modali (v2.35.1, Stitch --wa-* tokenlari, nested <button> va <form> siz).' },
  'src/components/webapp/ListingEditorComponents.tsx': { group: 'WebApp UI', purpose: 'Stitch v3 WebApp e’lon yaratish komponentlari (v2.31.0): vertikal flex-col ListingTypeSelector (SELL Emerald / BUY Indigo), PaymentSummaryCard (narx/balans/qoldiq + onOpenPrices Tariflar havolasi) va LiveListingPreviewCard (ImageWithFallback + canonical obmen badge).' },
  'src/pages/LoginPage.tsx': { group: 'Sahifalar', purpose: 'Super Admin va Client Admin uchun yagona Login sahifasi (username/parol, parolni ko‘rsatish/yashirish, avtomatik rol yo‘naltirish).' },
  'src/pages/SetupPage.tsx': { group: 'Sahifalar', purpose: 'Birinchi marta ishga tushirishda Super Admin va platformani DB-driven sozlash ustasi.' },
  'src/pages/ForceChangePasswordPage.tsx': { group: 'Sahifalar', purpose: 'mustChangePassword = true bo‘lganda majburiy yangi parol o‘rnatish sahifasi.' },
  'src/pages/SuperAdminLayout.tsx': { group: 'Sahifalar', purpose: 'Obsidian/Indigo mavzudagi Super Admin paneli: Umumiy ko‘rinish, Bot Constructor, Client Adminlar, Tizim sozlamalari, Global shablonlar, Monitoring, Loyiha xotirasi.' },
  'src/pages/ClientAdminLayout.tsx': { group: 'Sahifalar', purpose: 'Emerald mavzudagi Client Admin paneli: Dashboard, E’lonlar (+ ko‘p rasmli galereya va ImageUploader), Narx tariflari, Foydalanuvchilar, To‘lovlar, Telegram sozlamalari, Broadcast, Sozlamalar va profil.' },
  'src/pages/WebAppMarketplace.tsx': { group: 'Sahifalar', purpose: 'Telegram User WebApp (/webapp/:slug): ← login tugmasiz, initData avto-auth, 6 bo‘lim, premium Dark/Light Marketplace UI (v2.26.0), universal FileReader.readAsDataURL local preview (useLocalMediaPreviewController, HEIC/HEIF/AVIF Canvas JPEG konvertatsiya, GIF animatsiya himoyasi), AbortController + sequence guard + pagination bilan DB-filtered bozor, to‘liq Obmen (create/edit/filter/detail/confirm), MediaLightbox, READY_TO_SUBMIT tasdiqlash modali va multipart rasm yuklash (1–8, JPG/PNG/WebP/GIF).' },
  'src/db/index.ts': { group: 'Database', purpose: 'Cloud SQL PostgreSQL connection pool (pg) va Drizzle ORM db instansiyasi.' },
  'src/db/drizzle.config.ts': { group: 'Database', purpose: 'Drizzle Kit migratsiya konfiguratsiyasi (PostgreSQL, public sxema).' },
  'src/db/schema.ts': { group: 'Database', purpose: 'Barcha 43 ta PostgreSQL jadvalining to‘liq Drizzle ORM sxemasi (listing_images BYTEA, telegram_processed_updates va telegram_media_group_buffer bilan).' },
  'drizzle/0001_media_bytea_and_bot_fsm.sql': { group: 'Database Migration', purpose: 'Idempotent PostgreSQL migratsiya: listing_images BYTEA ustunlari/indeksi, telegram_processed_updates va telegram_media_group_buffer.' },
  'drizzle/0002_per_tenant_hamyon_api.sql': { group: 'Database Migration', purpose: 'Idempotent PostgreSQL migratsiya: global HAMYON_API ni faolsizlantirish va integration_settings partial unique indexlari.' },
  'drizzle/0003_buy_sell_indexes.sql': { group: 'Database Migration', purpose: 'Idempotent PostgreSQL migratsiya: listings_tenant_type_status_idx kompozit indeksi va NULL/bo‘sh type qiymatlarini SELL ga normallashtirish.' },
  'drizzle/0004_ready_to_submit.sql': { group: 'Database Migration', purpose: 'Idempotent PostgreSQL migratsiya: listings.status READY_TO_SUBMIT kommentari va listings_tenant_status_idx / listings_tenant_type_status_idx indekslari.' },
  'drizzle/0005_universal_media_storage.sql': { group: 'Database Migration', purpose: 'Idempotent PostgreSQL migratsiya: media_assets (UUID PK, BYTEA, telegram_file_id, sha256_hash, dedup indekslari), listing_images.media_asset_id ustunlari va platform.media_storage_channel_id system_settings yozuvi.' },
  'drizzle/0005_universal_media_storage.down.sql': { group: 'Database Migration', purpose: '0005 migratsiyasini toza orqaga qaytaruvchi rollback SQL.' },
  'drizzle/0006_media_storage_bot_token.sql': { group: 'Database Migration', purpose: 'Idempotent PostgreSQL migratsiya: system_settings ga platform.media_storage_bot_token (secret, is_sensitive=true) yozuvini qo‘shadi.' },
  'drizzle/0006_media_storage_bot_token.down.sql': { group: 'Database Migration', purpose: '0006 migratsiyasini toza orqaga qaytaruvchi rollback SQL.' },
  'src/middleware/auth.ts': { group: 'Backend Auth', purpose: 'JWT tekshiruvi, DB sessiya tekshiruvi, CSRF check, login rate limit, tenant spoofing himoyasi, requireRole va requireClientTenant middleware’lari.' },
  'src/lib/crypto.ts': { group: 'Backend Security', purpose: 'scrypt parol hash, AES-256-GCM shifrlash/deshifrlash, HMAC-SHA256 JWT, SHA-256 opaque token hash, qat’iy verifyTelegramInitData va secret maskalash yordamchilari.' },
  'src/lib/multipart.ts': { group: 'Backend Media', purpose: 'Zero-dependency RFC 7578 multipart/form-data parseri (maxFiles, maxFileBytes, maxTotalBytes limitlari bilan).' },
  'src/lib/image-storage.ts': { group: 'Backend Media', purpose: 'PostgreSQL BYTEA rasm saqlash, MIME + magic-bytes tekshiruvi (SVG/HTML bloklanadi), HMAC signed URL tokenlari, tartiblash/o‘chirish va Telegram uchun binary loader.' },
  'src/lib/media-service.ts': { group: 'Backend Media', purpose: 'Yagona Universal MediaService: Private Channel Bridge (sendPhoto/sendAnimation/sendDocument -> getFile -> download -> PostgreSQL media_assets), Bot photo/GIF ingest, ownership tekshiruvli listing link va inFlightHealMap deduplikatsiyalangan self-healing.' },
  'src/lib/media-url.ts': { group: 'Shared Media', purpose: 'Browser va Node uchun umumiy media URL normallashtirish (relative/absolute/protocol-relative/blob/HTTPS upgrade, double-prefix va xavfli sxema himoyasi), HMAC-safe retry URL builder va GIF/video aniqlagichlar.' },
  'src/lib/exchange.ts': { group: 'Shared Business Logic', purpose: 'Obmen (Exchange) uchun yagona kanonik holat modeli va invariant helperlar: parseBooleanField, normalizeExchangeState, validateExchangeInput, toggleExchangeAllowed, toggleExchangeOnly, isExchangeEnabled, getExchangeBadgeLabel.' },
  'src/lib/config-store.ts': { group: 'Backend Core', purpose: 'DB-driven konfiguratsiya kesh ombori, 27 ta SETTING_DEFINITIONS, audit log, versiyalash va PostgreSQL LISTEN/NOTIFY sinxronizatsiyasi.' },
  'src/lib/hamyon-engine.ts': { group: 'Backend Integrations', purpose: 'Rasmiy Hamyon API (hamyon-api.uz) Payment Engine: form-urlencoded klient, MD5 constant-time imzo tekshiruvi, pg_advisory_xact_lock anti-collision (+1..+99), atomar fulfillment, prepare/complete callback dedup va reconciliation.' },
  'src/lib/payments.ts': { group: 'Backend Integrations', purpose: 'Hamyon Payment Engine uchun yupqa moslik fasadi (delegates to hamyon-engine.ts).' },
  'src/lib/telegram.ts': { group: 'Backend Integrations', purpose: 'Telegram Bot API wrapper: getMe, setWebhook, getFile, downloadFile (timeout/retry/token scrub), sendPhoto/sendMediaGroup multipart binary, answerCallbackQuery, editMessageText, Menu Button va kanal tekshiruvi.' },
  'src/lib/telegram-bot-engine.ts': { group: 'Backend Integrations', purpose: 'To‘liq chat-first Telegram Bot FSM dvigateli: 10-bosqichli e’lon yaratish, Media Group DB buffer + 1.25s debounce, update_id dedup, Elonlarim filter/pagination, Hamyon top-up, Adminlar va Narxlar.' },
  'src/lib/telegram-menu-button.ts': { group: 'Backend Integrations', purpose: 'Markazlashtirilgan TelegramMenuButtonService: default va chat-specific setChatMenuButton, verifyMenuButton, ensureMenuButtonOnStart (cooldown bilan), syncAllActiveBots (per-bot izolyatsiya), markOutdatedIfChanged, retry/backoff va token scrubbing.' },
  'src/lib/ws.ts': { group: 'Backend Core', purpose: 'WebSocket server (/ws): JWT va tenantSlug autentifikatsiyasi, 30s heartbeat ping/pong, broadcastToTenant va broadcastToSuperAdmin.' },
  'src/lib/ai-assistant.ts': { group: 'Backend AI', purpose: 'Gemini API (@google/genai Interactions API) integratsiyasi: SSE streaming, thinking_level=minimal optimizatsiyasi, secret scrubbing, role isolation va timeout.' },
  'src/lib/help-registry.ts': { group: 'Backend / Shared', purpose: 'Asosiy UI elementlari uchun rolga bog‘langan statik yordam ma’lumotlari reyestri (HELP_REGISTRY).' },
  'src/lib/knowledge-center.ts': { group: 'Backend Core', purpose: 'Loyiha xotirasi dvigateli: real kod bazasini skanerlash, 16 ta hujjat bo‘limini yig‘ish, drift aniqlash va Markdown/JSON eksport.' },
  'src/lib/seed.ts': { group: 'Database Seed', purpose: 'Dastlabki tariflar (pricing tiers), shablonlar va demo/namuna ma’lumotlarni xavfsiz yaratish helperlari.' },
  'src/lib/format.ts': { group: 'Shared Utils', purpose: 'O‘zbek formatlash yordamchilari: formatUzs, formatShortDate, formatDateTime va holat label/rang lug‘atlari.' },
  'src/routes/setup.ts': { group: 'API Routes', purpose: '/api/v1/setup — birinchi o‘rnatish holati va boshlang‘ich Super Admin yaratish endpointlari.' },
  'src/routes/auth.ts': { group: 'API Routes', purpose: '/api/v1/auth — bootstrap, claim-super-admin, login, refresh rotation, logout, me, sessions va change-password.' },
  'src/routes/super-admin.ts': { group: 'API Routes', purpose: '/api/v1/super-admin — STRICT SUPER_ADMIN middleware bilan himoyalangan barcha platforma, bot, Menu Button, Hamyon sozlama/monitoring, AI va Knowledge Center endpointlari.' },
  'src/routes/client-admin.ts': { group: 'API Routes', purpose: '/api/v1/admin — requireClientTenant bilan izolyatsiyalangan e’lonlar, BYTEA multi-image kanalga joylash, tariflar, foydalanuvchilar, ledger, to‘lovlar, Telegram sozlamalari, garant adminlar va broadcast.' },
  'src/routes/media.ts': { group: 'API Routes', purpose: '/api/v1/listings/:listingId/images va /api/v1/listing-images/:imageId — tenant-izolyatsiyalangan rasm yuklash, ro‘yxat, tartiblash, uzatish (ETag/Cache-Control/nosniff) va o‘chirish.' },
  'src/routes/payments.ts': { group: 'API Routes', purpose: '/api/v1/webhooks/hamyon/* (MD5 imzoli rasmiy prepare/complete callbacklar) va yagona autentifikatsiyalangan /api/v1/payments/* endpointlari.' },
  'src/routes/webapp.ts': { group: 'API Routes', purpose: '/api/v1/webapp/* va /api/v1/webhooks/telegram/:tenantId — kriptografik Telegram initData auth (/api/v1 cookie), multipart e’lon yaratish va chat-first webhook fast-ACK handler.' },
  'src/routes/ai-assistant.ts': { group: 'API Routes', purpose: '/api/v1/ai-assistant — kontekstli AI chat, SSE streaming (/chat/stream) va suhbatlar tarixi API.' },
  'PROJECT_MASTER.md': { group: 'Standart & Xotira', purpose: 'Loyihaning umumiy arxitektura va modul hujjati.' },
  'PROGRESS.md': { group: 'Standart & Xotira', purpose: 'Bajarilgan tuzatishlar va joriy test holati jurnali.' },
  'DECISIONS.md': { group: 'Standart & Xotira', purpose: 'Qabul qilingan arxitektura va xavfsizlik qarorlari (ADR).' },
  'ROADMAP.md': { group: 'Standart & Xotira', purpose: 'Jonli muhit tekshiruvlari va keyingi rivojlanish bosqichlari.' },
};

const ROUTE_MOUNTS: Record<string, string> = {
  'src/routes/setup.ts': '/api/v1/setup',
  'src/routes/auth.ts': '/api/v1/auth',
  'src/routes/super-admin.ts': '/api/v1/super-admin',
  'src/routes/client-admin.ts': '/api/v1/admin',
  'src/routes/ai-assistant.ts': '/api/v1/ai-assistant',
  'src/routes/payments.ts': '/api/v1',
  'src/routes/webapp.ts': '/api/v1',
  'src/routes/media.ts': '/api/v1',
};

const TABLE_GROUPS: Record<string, string> = {
  admin_roles: 'Auth & RBAC',
  admin_permissions: 'Auth & RBAC',
  admin_role_permissions: 'Auth & RBAC',
  admin_users: 'Auth & RBAC',
  auth_sessions: 'Auth & RBAC',
  refresh_tokens: 'Auth & RBAC',
  password_history: 'Auth & RBAC',
  auth_audit_logs: 'Auth & RBAC',
  tenants: 'Multi-Tenant Core',
  tenant_memberships: 'Multi-Tenant Core',
  tenant_subscriptions: 'Multi-Tenant Core',
  tenant_settings: 'Multi-Tenant Core',
  tenant_domains: 'Multi-Tenant Core',
  telegram_bots: 'Telegram',
  telegram_channels: 'Telegram',
  telegram_processed_updates: 'Telegram (FSM & Dedup)',
  telegram_media_group_buffer: 'Telegram (Media Group)',
  tenant_guarantor_admins: 'Telegram (Dynamic)',
  guarantor_admins: 'Telegram (Legacy)',
  tenant_users: 'Marketplace',
  webapp_sessions: 'Telegram WebApp',
  pricing_tiers: 'Marketplace',
  listings: 'Marketplace',
  listing_images: 'Marketplace (BYTEA Media)',
  listing_status_history: 'Marketplace',
  balances: 'Ledger & Payments',
  balance_ledger: 'Ledger & Payments',
  payment_orders: 'Ledger & Payments',
  payment_transactions: 'Ledger & Payments',
  payment_callbacks: 'Ledger & Payments',
  system_bootstrap: 'DB-Driven Config',
  system_settings: 'DB-Driven Config',
  integration_settings: 'DB-Driven Config',
  configuration_audit_logs: 'DB-Driven Config',
  configuration_versions: 'DB-Driven Config',
  platform_configs: 'Legacy / Global Config',
  global_templates: 'Global Templates',
  broadcast_campaigns: 'Broadcast',
  broadcast_messages: 'Broadcast',
  webhook_logs: 'Monitoring',
  system_logs: 'Monitoring',
  notifications: 'Monitoring',
  ai_conversations: 'AI Assistant',
  ai_messages: 'AI Assistant',
};

const ENDPOINT_PURPOSES: Record<string, string> = {
  'GET /api/health': 'Server sog‘lig‘ini (liveness) tekshirish.',
  'GET /api/v1/setup/status': 'Birinchi o‘rnatish (setup) yakunlanganmi yoki yo‘qligini qaytaradi.',
  'POST /api/v1/setup/initialize': 'Birinchi Super Admin va platforma bazaviy sozlamalarini DB ga yozadi.',
  'GET /api/v1/auth/bootstrap-status': 'Bootstrap va Super Admin mavjudligi holatini qaytaradi.',
  'POST /api/v1/auth/claim-super-admin': 'Faqat hali Super Admin mavjud bo‘lmaganda birinchi Super Adminni biriktiradi.',
  'POST /api/v1/auth/login': 'Umumiy login: scrypt parol tekshiruvi, lockout, JWT access + HttpOnly refresh cookie.',
  'POST /api/v1/auth/refresh': 'Refresh token rotation va yangi JWT access token berish.',
  'POST /api/v1/auth/logout': 'Joriy sessiyani bekor qilish va refresh cookie’ni tozalash.',
  'GET /api/v1/auth/me': 'Joriy autentifikatsiya qilingan admin va uning tenant ma’lumotlarini qaytaradi.',
  'GET /api/v1/auth/sessions': 'Foydalanuvchining barcha aktiv sessiyalarini ro‘yxatlaydi.',
  'DELETE /api/v1/auth/sessions/:sessionId': 'Tanlangan sessiyani masofadan yopadi.',
  'POST /api/v1/auth/change-password': 'Joriy parolni tekshirib yangi parol o‘rnatadi va password_history ga yozadi.',
  'GET /api/v1/super-admin/dashboard': 'Platforma bo‘yicha KPI, 7 kunlik to‘lov dinamikasi, komponent holatlari va so‘nggi loglar.',
  'GET /api/v1/super-admin/clients': 'Barcha tenantlar, ularning botlari, obunalari, adminlari va metrikalari.',
  'GET /api/v1/super-admin/clients/:clientId': 'Bitta tenant/client haqida batafsil ma’lumot.',
  'POST /api/v1/super-admin/clients': 'Bot Constructor: yangi tenant, bot (shifrlangan token + webhook), obuna va Client Admin yaratish.',
  'PUT /api/v1/super-admin/clients/:clientId': 'Mijoz/tenant ma’lumotlari va rejasini tahrirlash.',
  'POST /api/v1/super-admin/clients/:clientId/reset-password': 'Client Admin parolini yangilash va barcha aktiv sessiyalarini bekor qilish.',
  'POST /api/v1/super-admin/clients/:clientId/block': 'Faqat Client Admin akkauntini bloklash (bot tokeni saqlanadi).',
  'POST /api/v1/super-admin/clients/:clientId/unblock': 'Client Admin akkauntini qayta faollashtirish.',
  'POST /api/v1/super-admin/tenants/:tenantId/status': 'Tenant/bot holatini o‘zgartirish (ACTIVE/SUSPENDED/BLOCKED).',
  'POST /api/v1/super-admin/tenants/:tenantId/renew': 'Tenant obunasini uzaytirish.',
  'POST /api/v1/super-admin/tenants/:tenantId/reconnect-webhook': 'Tenant Telegram webhook’ini qayta ulash.',
  'DELETE /api/v1/super-admin/tenants/:tenantId': 'Tenantni o‘chirish (cascade bog‘liq yozuvlar bilan).',
  'GET /api/v1/super-admin/settings': 'Barcha 27 ta DB-driven tizim sozlamalari va maskalangan holatlari.',
  'PUT /api/v1/super-admin/settings': 'Ko‘p sozlamalarni validatsiya, audit va versiyalash bilan yangilash.',
  'GET /api/v1/super-admin/settings/:key': 'Bitta sozlamani kalit bo‘yicha olish.',
  'PUT /api/v1/super-admin/settings/:key': 'Bitta sozlamani yangilash va reload signal yuborish.',
  'POST /api/v1/super-admin/settings/test-connection': 'PostgreSQL va konfiguratsiya ulanishini jonli tekshirish.',
  'POST /api/v1/super-admin/bots/:botId/verify-token': 'Bot tokenini Telegram getMe API orqali tekshirish.',
  'PUT /api/v1/super-admin/bots/:botId/token': 'Bot tokenini yangilash (AES-256-GCM bilan shifrlash).',
  'PUT /api/v1/super-admin/bots/:botId/webhook': 'Bot webhook URL va secretini yangilash.',
  'POST /api/v1/super-admin/bots/:botId/webhook/verify': 'Telegram getWebhookInfo orqali webhook holatini tekshirish.',
  'PUT /api/v1/super-admin/bots/:botId/menu-button': 'Telegram setChatMenuButton (Ilovani ochish) HTTPS User WebApp URL va matnini sozlash (admin panel URLlari bloklanadi).',
  'POST /api/v1/super-admin/bots/:botId/menu-button/verify': 'Telegram getChatMenuButton orqali real Menu Button holatini tekshirish.',
  'POST /api/v1/super-admin/bots/:botId/status': 'Bot holatini almashtirish.',
  'GET /api/v1/super-admin/integrations': 'Hamyon API va Gemini AI integratsiyalarining maskalangan holati.',
  'PUT /api/v1/super-admin/integrations/:integrationId': 'Integratsiya URL, metadata va shifrlangan kalitlarni saqlash.',
  'POST /api/v1/super-admin/integrations/:integrationId/test': 'Tashqi integratsiyaga jonli test so‘rov yuborish.',
  'GET /api/v1/super-admin/hamyon/settings': 'Rasmiy Hamyon API DB-driven sozlamalarini maskalangan shop_key bilan qaytaradi.',
  'PUT /api/v1/super-admin/hamyon/settings': 'Shop ID, shifrlangan Shop Key (bo‘sh qiymat eskisini o‘chirmaydi), Base URL va callback URLlarni saqlaydi hamda reload qiladi.',
  'POST /api/v1/super-admin/hamyon/test-connection': 'Read-only GET /payment/status orqali Hamyon serverga ulanishni sinaydi (alohida auth-ping rasmiy hujjatda yo‘q).',
  'GET /api/v1/super-admin/hamyon/payments': 'Barcha tenantlar bo‘yicha Hamyon to‘lovlari, KPI statistikasi va tenant tushumini qaytaradi.',
  'GET /api/v1/super-admin/hamyon/payments/:paymentId': 'Bitta to‘lov tafsiloti va to‘liq callback tarixini qaytaradi.',
  'POST /api/v1/super-admin/hamyon/payments/:paymentId/reconcile': 'Asosli izoh bilan qo‘lda reconciliation (APPROVE_PAID / MARK_CANCELLED) va audit log.',
  'GET /api/v1/super-admin/ai/settings': 'AI Assistant sozlamalarini maskalangan API kalit bilan qaytaradi.',
  'PUT /api/v1/super-admin/ai/settings': 'AI model, kalit, timeout, prompt va rol ruxsatlarini saqlash (versiyalab).',
  'POST /api/v1/super-admin/ai/test-connection': 'Gemini API ulanishini qisqa jonli so‘rov bilan sinash.',
  'POST /api/v1/super-admin/ai/test-prompt': 'System Prompt ni sinov savol bilan tekshirish.',
  'GET /api/v1/super-admin/config-audit': 'Konfiguratsiya audit loglari va versiya snapshotlarini olish.',
  'GET /api/v1/super-admin/templates': 'Global shablonlar ro‘yxatini olish.',
  'PUT /api/v1/super-admin/templates/:key': 'Global shablonni yangilash.',
  'GET /api/v1/super-admin/monitoring': 'Auth audit, Telegram webhook va tizim loglarini qaytaradi.',
  'GET /api/v1/super-admin/knowledge': 'Project Knowledge Center: barcha 16 bo‘lim, kod skaneri statistikasi va drift nazorati.',
  'POST /api/v1/super-admin/knowledge/refresh': 'Kod bazasi va DB holatini qayta skanerlab, Knowledge Center keshini yangilaydi.',
  'GET /api/v1/super-admin/knowledge/export/markdown': 'Barcha 16 bo‘limni bitta to‘liq Markdown fayl sifatida eksport qiladi.',
  'GET /api/v1/super-admin/knowledge/export/json': 'Knowledge Center ma’lumotlarini to‘liq JSON formatda eksport qiladi.',
  'GET /api/v1/super-admin/knowledge/sections/:sectionId': 'Bitta Knowledge Center bo‘limining batafsil ma’lumotini qaytaradi.',
  'POST /api/v1/ai-assistant/context': 'Bosilgan UI elementining rolga mos xavfsiz kontekstini va tezkor savollarini qaytaradi.',
  'POST /api/v1/ai-assistant/chat': 'Kontekstli AI chat (non-streaming, DB ga saqlanadi).',
  'POST /api/v1/ai-assistant/chat/stream': 'Kontekstli AI chat real-time SSE streaming (meta/delta/done/error).',
  'GET /api/v1/ai-assistant/conversations': 'Foydalanuvchining AI suhbatlari ro‘yxati (tenant izolyatsiyasi bilan).',
  'GET /api/v1/ai-assistant/conversations/:conversationId': 'Bitta suhbat xabarlarini yuklash.',
  'DELETE /api/v1/ai-assistant/conversations/:conversationId': 'Suhbatni o‘chirish.',
  'GET /api/v1/admin/dashboard': 'Client Admin KPI, grafiklar (7/14/30 kun) va so‘nggi to‘lovlar.',
  'GET /api/v1/admin/listings': 'Tenant e’lonlarini status va qidiruv bo‘yicha olish.',
  'PUT /api/v1/admin/listings/:id': 'E’lon sarlavhasi, narxi, kuchi, ulanishlari va tavsifini tahrirlash.',
  'POST /api/v1/admin/listings/:id/approve': 'E’lonni tasdiqlash va Telegram kanalga dinamik garant adminlar bilan joylash.',
  'POST /api/v1/admin/listings/:id/reject': 'E’lonni sabab bilan rad etish.',
  'POST /api/v1/admin/listings/:id/status': 'E’lon holatini yangilash (SOLD, EXCHANGED, DELETED).',
  'GET /api/v1/admin/pricing-tiers': 'Tenant narx tariflarini olish.',
  'POST /api/v1/admin/pricing-tiers': 'Yangi narx diapazoni qo‘shish (overlap backendda bloklanadi).',
  'PUT /api/v1/admin/pricing-tiers/:id': 'Narx diapazonini tahrirlash.',
  'DELETE /api/v1/admin/pricing-tiers/:id': 'Narx diapazonini o‘chirish.',
  'GET /api/v1/admin/users': 'Tenant Telegram foydalanuvchilari va ularning balanslari.',
  'GET /api/v1/admin/users/:id': 'Bitta foydalanuvchi profili va ledger tarixi.',
  'POST /api/v1/admin/users/:id/block': 'Foydalanuvchini bloklash.',
  'POST /api/v1/admin/users/:id/unblock': 'Foydalanuvchini blokdan chiqarish.',
  'POST /api/v1/admin/users/:id/adjust-balance': 'Audit sababi bilan ledger asosida balansni ± o‘zgartirish.',
  'GET /api/v1/admin/payments': 'Tenant to‘lov buyurtmalari va Hamyon API holati.',
  'GET /api/v1/admin/payment-statistics': 'Faqat joriy tenant bo‘yicha to‘lov statistikasi (tushum, PAID/PENDING/CANCELLED).',
  'GET /api/v1/admin/payments/:paymentId': 'Faqat joriy tenantga tegishli bitta to‘lov tafsiloti.',
  'POST /api/v1/admin/payments/:orderId/reconcile': 'To‘lovni qo‘lda tasdiqlash (ledger kredit) yoki rad etish.',
  'GET /api/v1/admin/settings': 'Tenant marketplace va karta sozlamalarini olish.',
  'PUT /api/v1/admin/settings': 'Tenant marketplace va karta sozlamalarini saqlash.',
  'GET /api/v1/admin/telegram-settings': 'Read-only bot info, kanal sozlamasi va garant adminlar ro‘yxati.',
  'PUT /api/v1/admin/telegram-settings': 'Kanal username yoki ID sini saqlash.',
  'POST /api/v1/admin/telegram-settings/verify': 'Botning kanalga post joylash huquqini Telegram API orqali jonli tekshirish.',
  'GET /api/v1/admin/channels': 'Tenant Telegram kanallari ro‘yxati.',
  'GET /api/v1/admin/guarantors': 'Dinamik garant adminlar ro‘yxati (sortOrder bo‘yicha).',
  'POST /api/v1/admin/guarantors': 'Yangi garant admin qo‘shish.',
  'PUT /api/v1/admin/guarantors/:id': 'Garant admin ma’lumotlarini tahrirlash.',
  'POST /api/v1/admin/guarantors/:id/toggle': 'Garant adminni faol/nofaol qilish.',
  'POST /api/v1/admin/guarantors/reorder': 'Garant adminlar chiqish tartibini saqlash.',
  'DELETE /api/v1/admin/guarantors/:id': 'Garant adminni o‘chirish.',
  'GET /api/v1/admin/broadcasts': 'Broadcast kampaniyalar tarixi.',
  'POST /api/v1/admin/broadcasts': 'Barcha faol foydalanuvchilarga broadcast xabar yuborishni boshlash.',
  'POST /api/v1/admin/broadcasts/:id/cancel': 'Bajarilayotgan broadcastni bekor qilish.',
  'GET /api/v1/webapp/tenants': 'Ochiq marketplace tenantlari ro‘yxati.',
  'GET /api/v1/webapp/:slug/bootstrap': 'WebApp boshlang‘ich ma’lumotlari (nomi, banner, garantlar, tariflar).',
  'GET /api/v1/webapp/:slug/listings': 'Ochiq faol e’lonlar katalogi (filtr/qidiruv bilan).',
  'POST /api/v1/webapp/:slug/calculate-fee': 'Server tomonida e’lon narxiga qarab komissiyani hisoblash.',
  'POST /api/v1/webapp/:slug/auth/telegram': 'Telegram.WebApp.initData ni bot tokeni bilan kriptografik tekshirib, foydalanuvchini avto-ro‘yxatdan o‘tkazadi va webapp_sessions yaratadi.',
  'POST /api/v1/webapp/:slug/auth/logout': 'Joriy User WebApp sessiyasini bekor qiladi va cookie’ni tozalaydi.',
  'GET /api/v1/webapp/:slug/me': 'Faqat tasdiqlangan WebApp sessiyasi uchun profil, balans, e’lonlar, ledger va buyurtmalar (aks holda bo‘sh).',
  'POST /api/v1/webapp/:slug/listings': 'WebApp orqali yangi e’lon yaratish (auth talab etiladi, dublikat himoyali).',
  'PUT /api/v1/webapp/:slug/listings/:listingId': 'Foydalanuvchining o‘z e’lonini ruxsat etilgan holatlarda tahrirlashi.',
  'POST /api/v1/webapp/:slug/listings/:listingId/cancel': 'Foydalanuvchining o‘z e’lonini bekor qilishi.',
  'POST /api/v1/webapp/:slug/listings/:listingId/pay-balance': 'Foydalanuvchining yetarli balansidan tranzaksiya (SELECT ... FOR UPDATE) orqali e’lon to‘lovini yechib, PAID order yaratish va e’lonni READY_TO_SUBMIT holatiga o‘tkazish.',
  'POST /api/v1/webapp/:slug/listings/:listingId/submit': 'To‘langan READY_TO_SUBMIT e’lonni foydalanuvchi tasdig‘i bilan PENDING_MODERATION holatiga o‘tkazish va Client Adminga xabar yuborish.',
  'POST /api/v1/webapp/:slug/listings/:listingId/sold': 'Foydalanuvchining o‘z e’lonini sotilgan/yakunlangan (`SOLD`) deb belgilashi va Telegram kanal postini `✅ #SOTILDI` ga yangilashi.',
  'POST /api/v1/webapp/:slug/topup': 'Balans to‘ldirish buyurtmasi (unique reference/amount, dublikat himoyali).',
  'POST /api/v1/webapp/:slug/payments/:orderId/check': 'Hamyon API orqali to‘lovni tekshirish (kalit yo‘q bo‘lsa PENDING/RECONCILIATION_REQUIRED).',
  'POST /api/v1/webapp/:slug/payments/:orderId/cancel': 'Foydalanuvchi to‘lovni bekor qilishi (/payment/cancel va race-safe status tekshiruvi bilan).',
  'POST /api/v1/webhooks/hamyon/prepare': 'Rasmiy Hamyon API prepare_url callback (form-urlencoded, MD5 imzo, constant-time tekshiruv).',
  'POST /api/v1/webhooks/hamyon/complete': 'Rasmiy Hamyon API complete_url callback (paid/cancel, dedup va idempotency).',
  'POST /api/v1/payments/create': 'Yagona autentifikatsiyalangan to‘lov yaratish endpointi (Admin JWT yoki Telegram initData).',
  'GET /api/v1/payments/:paymentId': 'Yagona to‘lov tafsilotini olish (tenant izolyatsiyasi bilan).',
  'POST /api/v1/payments/:paymentId/check': 'Hamyon API /payment/status orqali to‘lovni tekshirish.',
  'POST /api/v1/payments/:paymentId/cancel': 'Hamyon API /payment/cancel orqali to‘lovni bekor qilish.',
  'POST /api/v1/listings/:listingId/images': 'E’longa 1–8 ta haqiqiy rasm faylini multipart/form-data orqali BYTEA sifatida yuklash (MIME + magic-bytes tekshiruvi bilan).',
  'GET /api/v1/listings/:listingId/images': 'E’lon rasmlari metadata va xavfsiz URL ro‘yxatini tartiblangan holda qaytarish.',
  'PUT /api/v1/listings/:listingId/images/reorder': 'E’lon rasmlarining ko‘rsatish tartibini (sort_order) atomar yangilash.',
  'GET /api/v1/listing-images/:imageId': 'PostgreSQL BYTEA rasmni magic-bytes → DB mimeType → filename extension tartibidagi Content-Type, Content-Disposition: inline, ETag, Cache-Control (ACTIVE immutable / private max-age=600), Content-Length, CORP va nosniff bilan uzatish.',
  'GET /api/v1/media/:imageId': 'GET /api/v1/listing-images/:imageId uchun kanonik alias: ochiq ACTIVE rasmlar Bearer tokensiz to‘g‘ridan-to‘g‘ri <img> da o‘qiladi, private/non-active rasmlar HMAC yoki sessiya bilan himoyalangan.',
  'DELETE /api/v1/listing-images/:imageId': 'E’lon rasmini tenant/egalik tekshiruvi bilan o‘chirish va qolgan tartibni normallashtirish.',
  'POST /api/v1/webhooks/telegram/:tenantId': 'Har bir tenant Telegram botining webhook yangilanishlarini fast-ACK bilan qabul qilish va telegram-bot-engine ga uzatish.',
};

let cachedSnapshot: KnowledgeSnapshot | null = null;

function walkSourceFiles(rootDir: string): ScannedFile[] {
  const results: ScannedFile[] = [];
  const rootFiles = [
    'server.ts',
    'index.html',
    'vite.config.ts',
    'tsconfig.json',
    'package.json',
    'metadata.json',
    '.env.example',
    'AGENTS.md',
    'firebase-applet-config.json',
  ];

  const pushFile = (relPath: string) => {
    const abs = path.join(rootDir, relPath);
    if (!fs.existsSync(abs)) return;
    const stat = fs.statSync(abs);
    if (!stat.isFile()) return;
    const content = fs.readFileSync(abs, 'utf8');
    const lines = content.split(/\r?\n/).length;
    const meta = FILE_PURPOSES[relPath];
    results.push({
      path: relPath,
      lines,
      bytes: stat.size,
      group: meta?.group || (relPath.startsWith('src/components/') ? 'UI Komponentlar' : relPath.startsWith('src/lib/') ? 'Backend Lib' : 'Boshqa'),
      purpose: meta?.purpose || 'Hujjatlashtirilmagan fayl — tekshirish tavsiya etiladi.',
    });
  };

  for (const rf of rootFiles) pushFile(rf);

  const walk = (dirRel: string) => {
    const absDir = path.join(rootDir, dirRel);
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const childRel = `${dirRel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === 'assets' || entry.name === 'node_modules' || entry.name === 'dist') continue;
        walk(childRel);
      } else if (/\.(ts|tsx|css|md|json)$/.test(entry.name)) {
        pushFile(childRel);
      }
    }
  };
  walk('src');

  return results.sort((a, b) => a.path.localeCompare(b.path));
}

function scanEndpoints(rootDir: string): ScannedEndpoint[] {
  const endpoints: ScannedEndpoint[] = [];
  const serverPath = path.join(rootDir, 'server.ts');
  if (fs.existsSync(serverPath)) {
    const lines = fs.readFileSync(serverPath, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const m = line.match(/app\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/);
      if (m && m[1] && m[2] && m[2].startsWith('/api')) {
        const key = `${m[1].toUpperCase()} ${m[2]}`;
        endpoints.push({
          method: m[1].toUpperCase(),
          fullPath: m[2],
          file: 'server.ts',
          line: idx + 1,
          authLevel: 'Public',
          purpose: ENDPOINT_PURPOSES[key] || 'Hujjatlashtirilmagan endpoint.',
        });
      }
    });
  }

  for (const [relFile, mount] of Object.entries(ROUTE_MOUNTS)) {
    const abs = path.join(rootDir, relFile);
    if (!fs.existsSync(abs)) continue;
    const raw = fs.readFileSync(abs, 'utf8');
    const routerHasSuper = /router\.use\([^)]*requireRole\(['"]SUPER_ADMIN['"]\)/.test(raw);
    const routerHasClient = /router\.use\([^)]*requireClientTenant/.test(raw);
    const routerHasAuth = /router\.use\([^)]*requireAdminAuth/.test(raw);
    const lines = raw.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const m = line.match(/router\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"](.*)/);
      if (!m || !m[1] || !m[2]) return;
      const method = m[1].toUpperCase();
      const subPath = m[2] === '/' ? '' : m[2];
      const fullPath = `${mount}${subPath}`;
      const rest = m[3] || '';
      let authLevel = 'Public';
      if (routerHasSuper) authLevel = 'SUPER_ADMIN (RBAC)';
      else if (routerHasClient) authLevel = 'CLIENT_ADMIN + Tenant Isolation';
      else if (routerHasAuth || rest.includes('requireAdminAuth')) authLevel = 'Admin Auth (JWT)';
      if (fullPath.includes('/webhooks/telegram/')) authLevel = 'Telegram Webhook Secret';
      const key = `${method} ${fullPath}`;
      endpoints.push({
        method,
        fullPath,
        file: relFile,
        line: idx + 1,
        authLevel,
        purpose: ENDPOINT_PURPOSES[key] || 'Hujjatlashtirilmagan endpoint — API hujjatini yangilang.',
      });
    });
  }

  return endpoints;
}

function scanSchemaTables(rootDir: string, liveMap: Map<string, number | null>, dbConnected: boolean): ScannedTable[] {
  const schemaPath = path.join(rootDir, 'src/db/schema.ts');
  if (!fs.existsSync(schemaPath)) return [];
  const raw = fs.readFileSync(schemaPath, 'utf8');
  const tables: ScannedTable[] = [];
  const regex = /export const (\w+)\s*=\s*pgTable\(\s*'([^']+)'\s*,\s*\{([\s\S]*?)\n\s*\}(?:,\s*\(table\)\s*=>\s*\[([\s\S]*?)\],?\s*)?\);/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const exportName = match[1] || '';
    const tableName = match[2] || '';
    const body = match[3] || '';
    const idxBlock = match[4] || '';
    const columnsCount = (body.match(/^\s{2,}[a-zA-Z0-9_]+:\s*(serial|integer|text|boolean|timestamp|jsonb)\(/gm) || []).length;
    const indexesCount = (idxBlock.match(/(?:uniqueIndex|index)\(/g) || []).length;
    const fkMatches = Array.from(body.matchAll(/\.references\(\(\)\s*=>\s*(\w+)\./g)).map((m) => m[1] || '').filter(Boolean);
    tables.push({
      name: tableName,
      exportName,
      columnsCount,
      indexesCount,
      foreignKeys: Array.from(new Set(fkMatches)),
      liveExists: dbConnected ? liveMap.has(tableName) : false,
      liveRows: dbConnected ? (liveMap.get(tableName) ?? null) : null,
      group: TABLE_GROUPS[tableName] || 'Noma’lum / Yangi',
    });
  }
  return tables.sort((a, b) => a.name.localeCompare(b.name));
}

function readEnvExampleKeys(rootDir: string): string[] {
  const p = path.join(rootDir, '.env.example');
  if (!fs.existsSync(p)) return [];
  return fs
    .readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => l.split('=')[0]?.trim() || '')
    .filter(Boolean);
}

function readPackageInfo(rootDir: string): {
  name: string;
  scripts: Record<string, string>;
  deps: Record<string, string>;
  devDeps: Record<string, string>;
} {
  const p = path.join(rootDir, 'package.json');
  if (!fs.existsSync(p)) {
    return { name: 'eFootball Market SaaS', scripts: {}, deps: {}, devDeps: {} };
  }
  const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as {
    name?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  return {
    name: parsed.name || 'eFootball Market SaaS',
    scripts: parsed.scripts || {},
    deps: parsed.dependencies || {},
    devDeps: parsed.devDependencies || {},
  };
}

async function fetchSafeLiveDbMeta(): Promise<{
  connected: boolean;
  liveTables: Map<string, number | null>;
  settingsRows: Array<{ key: string; category: string; description: string; isSensitive: boolean }>;
  integrations: Array<{ type: string; isEnabled: boolean; connectionStatus: string; lastVerifiedAt: string | null }>;
}> {
  const liveTables = new Map<string, number | null>();
  try {
    const tRes = await db.execute(
      sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    );
    const tableNames = (tRes.rows as Array<{ tablename?: string }>)
      .map((r) => String(r.tablename || ''))
      .filter(Boolean);
    for (const name of tableNames) {
      liveTables.set(name, null);
    }

    // Safe aggregate counts only — zero secret/credential columns are ever read.
    const countRows = await db.execute(sql`
      SELECT
        (SELECT count(*)::int FROM tenants) AS tenants,
        (SELECT count(*)::int FROM admin_users) AS admin_users,
        (SELECT count(*)::int FROM telegram_bots) AS telegram_bots,
        (SELECT count(*)::int FROM listings) AS listings,
        (SELECT count(*)::int FROM tenant_users) AS tenant_users,
        (SELECT count(*)::int FROM payment_orders) AS payment_orders,
        (SELECT count(*)::int FROM system_settings) AS system_settings,
        (SELECT count(*)::int FROM integration_settings) AS integration_settings,
        (SELECT count(*)::int FROM tenant_guarantor_admins) AS tenant_guarantor_admins,
        (SELECT count(*)::int FROM guarantor_admins) AS guarantor_admins,
        (SELECT count(*)::int FROM global_templates) AS global_templates,
        (SELECT count(*)::int FROM ai_conversations) AS ai_conversations,
        (SELECT count(*)::int FROM ai_messages) AS ai_messages
    `);
    const counts = (countRows.rows[0] || {}) as Record<string, number>;
    for (const [k, v] of Object.entries(counts)) {
      if (liveTables.has(k)) liveTables.set(k, Number(v));
    }

    const sRows = await db
      .select({
        key: systemSettings.settingKey,
        category: systemSettings.category,
        description: systemSettings.description,
        isSensitive: systemSettings.isSensitive,
      })
      .from(systemSettings);

    const iRows = await db
      .select({
        type: integrationSettings.integrationType,
        isEnabled: integrationSettings.isEnabled,
        connectionStatus: integrationSettings.connectionStatus,
        lastVerifiedAt: integrationSettings.lastVerifiedAt,
      })
      .from(integrationSettings);

    return {
      connected: true,
      liveTables,
      settingsRows: sRows,
      integrations: iRows.map((i) => ({
        type: i.type,
        isEnabled: i.isEnabled,
        connectionStatus: i.connectionStatus,
        lastVerifiedAt: i.lastVerifiedAt ? i.lastVerifiedAt.toISOString() : null,
      })),
    };
  } catch {
    return {
      connected: false,
      liveTables,
      settingsRows: [],
      integrations: [],
    };
  }
}

export async function buildKnowledgeSnapshot(forceRefresh = false): Promise<KnowledgeSnapshot> {
  if (cachedSnapshot && !forceRefresh) return cachedSnapshot;

  const rootDir = process.cwd();
  const pkg = readPackageInfo(rootDir);
  const envKeys = readEnvExampleKeys(rootDir);
  const files = walkSourceFiles(rootDir);
  const endpoints = scanEndpoints(rootDir);
  const dbMeta = await fetchSafeLiveDbMeta();
  const tables = scanSchemaTables(rootDir, dbMeta.liveTables, dbMeta.connected);

  const totalLines = files.reduce((acc, f) => acc + f.lines, 0);
  const helpRegistryCount = Object.keys(HELP_REGISTRY).length;

  const undocFiles = files.filter((f) => !FILE_PURPOSES[f.path]).map((f) => f.path);
  const undocEndpoints = endpoints
    .filter((e) => !ENDPOINT_PURPOSES[`${e.method} ${e.fullPath}`])
    .map((e) => `${e.method} ${e.fullPath} (${e.file}:${e.line})`);
  const undocTables = tables.filter((t) => !TABLE_GROUPS[t.name]).map((t) => t.name);

  // Real verified discrepancies discovered from codebase + DB audit
  const discrepancies: DiscrepancyItem[] = [];
  const legacyGuarantorCount = dbMeta.liveTables.get('guarantor_admins') ?? 0;
  const dynamicGuarantorCount = dbMeta.liveTables.get('tenant_guarantor_admins') ?? 0;
  if (legacyGuarantorCount > 0 && dynamicGuarantorCount === 0) {
    discrepancies.push({
      id: 'legacy-guarantors',
      severity: 'HIGH',
      area: 'Database / Telegram',
      title: 'Ikki xil garant admin jadvali mavjud (legacy vs dynamic)',
      detail: `PostgreSQL da eski \`guarantor_admins\` jadvalida ${legacyGuarantorCount} ta yozuv bor, yangi \`tenant_guarantor_admins\` jadvalida esa 0 ta yozuv. Client Admin API faqat \`tenant_guarantor_admins\` dan o‘qiydi.`,
      recommendation: 'Eski `guarantor_admins` ma’lumotlarini tekshirib `tenant_guarantor_admins` ga migratsiya qiling yoki eski jadvalni arxivlang.',
    });
  }

  if (pkg.deps['firebase'] || pkg.deps['firebase-admin']) {
    discrepancies.push({
      id: 'unused-firebase',
      severity: 'INFO',
      area: 'Dependencies',
      title: 'Firebase paketlari o‘rnatilgan, lekin asosiy DB — Cloud SQL PostgreSQL',
      detail: '`package.json` da `firebase` va `firebase-admin` mavjud, ildizda `firebase-applet-config.json` bor. Amaldagi autentifikatsiya (scrypt + JWT) va barcha ma’lumotlar Cloud SQL PostgreSQL da ishlaydi.',
      recommendation: 'Agar Firebase ishlatilmasa, kelajakda keraksiz dependencylarni tozalash bundle va install hajmini kamaytiradi.',
    });
  }

  const aiInt = dbMeta.integrations.find((i) => i.type === 'GEMINI_AI');
  if (aiInt && aiInt.connectionStatus === 'NOT_CONFIGURED') {
    discrepancies.push({
      id: 'ai-not-configured',
      severity: 'MEDIUM',
      area: 'AI Assistant',
      title: 'Gemini AI API kaliti hali sozlanmagan (NOT_CONFIGURED)',
      detail: '`integration_settings` jadvalida `GEMINI_AI` yoqilgan, lekin API kalit kiritilmagan. "?" tugmasi bosilganda Qisqa ma’lumot darhol chiqadi, lekin jonli AI javobi kalit kiritilgach ishlaydi.',
      recommendation: 'Super Admin → Tizim sozlamalari → AI Assistant bo‘limida haqiqiy Gemini API kalitini saqlab test qiling.',
    });
  }

  const hamyonInt = dbMeta.integrations.find((i) => i.type === 'HAMYON_API');
  if (hamyonInt && hamyonInt.connectionStatus === 'NOT_CONFIGURED') {
    discrepancies.push({
      id: 'hamyon-not-configured',
      severity: 'MEDIUM',
      area: 'To‘lov tizimi',
      title: 'Hamyon API kalitlari kiritilmagan (qo‘lda tekshirish rejimi)',
      detail: '`integration_settings` da `HAMYON_API` sozlanmagan. `verifyPaymentWithHamyon()` hech qachon soxta tasdiqlamaydi va buyurtmalarni `REVIEW_REQUIRED` ga yuboradi.',
      recommendation: 'Avtomatik to‘lov uchun Super Admin → Tizim sozlamalari → Hamyon API bo‘limida URL va API kalitni sozlang.',
    });
  }

  discrepancies.push({
    id: 'ephemeral-crypto-fallback',
    severity: 'MEDIUM',
    area: 'Xavfsizlik',
    title: 'Dev muhitda JWT_SECRET / ENCRYPTION_MASTER_KEY bo‘sh bo‘lsa ephemeral kalit yaratiladi',
    detail: '`src/lib/crypto.ts` env da kalit bo‘lmaganda `crypto.randomBytes(32)` ishlatadi. Server qayta ishga tushganda eski JWT va shifrlangan yozuvlarni ochish imkonsiz bo‘lib qoladi.',
    recommendation: 'Production muhitda har doim doimiy `JWT_SECRET` va `ENCRYPTION_MASTER_KEY` ni secret manager orqali bering.',
  });

  discrepancies.push({
    id: 'legacy-platform-configs',
    severity: 'INFO',
    area: 'Database',
    title: '`platform_configs` jadvali yangi `system_settings` bilan yonma-yon mavjud',
    detail: 'Eski `platform_configs` jadvali sxemada qolgan, ammo joriy DB-driven konfiguratsiya `system_settings` (27 kalit) va `integration_settings` dan foydalanadi.',
    recommendation: 'Migratsiya to‘liq tasdiqlangach `platform_configs` ni deprecated deb belgilang.',
  });

  if (undocEndpoints.length > 0 || undocFiles.length > 0 || undocTables.length > 0) {
    discrepancies.push({
      id: 'scanner-drift',
      severity: 'HIGH',
      area: 'Hujjatlar sinxronizatsiyasi',
      title: 'Kod bazasida hujjatlashtirilmagan elementlar aniqlandi',
      detail: `Yangi fayllar: ${undocFiles.length}, hujjatlashtirilmagan endpointlar: ${undocEndpoints.length}, jadvallar: ${undocTables.length}.`,
      recommendation: '`src/lib/knowledge-center.ts` dagi xaritalarni va tegishli bo‘limlarni yangilang.',
    });
  }

  const nowIso = new Date().toISOString();

  const endpointTableMd = [
    '| Method | Endpoint | Himoya darajasi | Fayl | Vazifasi |',
    '| :--- | :--- | :--- | :--- | :--- |',
    ...endpoints.map((e) => `| \`${e.method}\` | \`${e.fullPath}\` | ${e.authLevel} | \`${e.file}:${e.line}\` | ${e.purpose} |`),
  ].join('\n');

  const tablesTableMd = [
    '| Jadval | Drizzle export | Ustunlar | Indekslar | Bog‘lanishlar (FK) | Jonli qatorlar | Guruh |',
    '| :--- | :--- | ---: | ---: | :--- | ---: | :--- |',
    ...tables.map(
      (t) =>
        `| \`${t.name}\` | \`${t.exportName}\` | ${t.columnsCount} | ${t.indexesCount} | ${t.foreignKeys.join(', ') || '—'} | ${t.liveRows !== null ? t.liveRows : (t.liveExists ? 'mavjud' : 'noma’lum')} | ${t.group} |`,
    ),
  ].join('\n');

  const filesTableMd = [
    '| Fayl | Qatorlar | Hajm | Guruh | Vazifasi |',
    '| :--- | ---: | ---: | :--- | :--- |',
    ...files.map((f) => `| \`${f.path}\` | ${f.lines} | ${(f.bytes / 1024).toFixed(1)} KB | ${f.group} | ${f.purpose} |`),
  ].join('\n');

  const depsMd = Object.entries(pkg.deps)
    .map(([k, v]) => `- \`${k}\`: \`${v}\``)
    .join('\n');
  const devDepsMd = Object.entries(pkg.devDeps)
    .map(([k, v]) => `- \`${k}\`: \`${v}\``)
    .join('\n');

  const settingsListMd = dbMeta.settingsRows.length
    ? dbMeta.settingsRows
        .map((s) => `- \`${s.key}\` (\`${s.category}\`)${s.isSensitive ? ' — **[MAXFIY]**' : ''}: ${s.description}`)
        .join('\n')
    : '- Bazaga ulanish mavjud emas yoki `system_settings` bo‘sh.';

  const integrationsStatusMd = dbMeta.integrations.length
    ? dbMeta.integrations
        .map(
          (i) =>
            `- **\`${i.type}\`**: yoqilgan = \`${i.isEnabled}\`, holat = \`${i.connectionStatus}\`, oxirgi tekshiruv = \`${i.lastVerifiedAt || 'hali yo‘q'}\``,
        )
        .join('\n')
    : '- Integratsiya qatorlari topilmadi.';

  const sections: KnowledgeSection[] = [
    {
      id: 'loyiha-haqida',
      order: 1,
      title: '1. Loyiha haqida',
      shortTitle: 'Loyiha haqida',
      category: 'ARXITEKTURA',
      summary: 'eFootball Market SaaS — multi-tenant marketplace bot constructor platformasining maqsadi, texnologiya steki va umumiy arxitekturasi.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['metadata.json', 'package.json', 'server.ts', 'src/App.tsx'],
      tags: ['saas', 'multi-tenant', 'efootball', 'arxitektura'],
      contentMarkdown: `# 1. Loyiha haqida — eFootball Market SaaS

## Maqsad
**eFootball Market SaaS** — eFootball (PES) akkauntlarini sotish, sotib olish va obmen qilish uchun mo‘ljallangan **ko‘p-tenantli (Multi-Tenant) Bot Constructor Platformasi**. Bitta markaziy backend bir vaqtning o‘zida ko‘plab mijozlarning (tenantlarning) mustaqil Telegram botlari, WebApp marketplace’lari va admin panellarini xavfsiz izolyatsiya bilan boshqaradi.

## Asosiy qismlar (6 modul)
1. **Central Backend** (\`server.ts\`, Express 4 + TypeScript + \`tsx\`) — yagona REST API (\`/api/v1/*\`) va WebSocket (\`/ws\`).
2. **Telegram Bot Engine** (\`src/lib/telegram.ts\`, \`POST /api/v1/webhooks/telegram/:tenantId\`) — har bir tenant uchun alohida token, webhook secret va dinamik garant adminlar bilan HTML post generatori.
3. **Telegram WebApp Marketplace** (\`/webapp/:slug\`) — mijozlar katalogi, e’lon berish, server-side komissiya hisoblash va balans to‘ldirish.
4. **Client Admin Web Panel** (\`/admin/*\`) — Emerald mavzudagi mustaqil biznes boshqaruv paneli (qat’iy tenant izolyatsiyasi bilan).
5. **Super Admin Web Panel** (\`/super-admin/*\`) — Obsidian/Indigo mavzudagi global boshqaruv markazi, Bot Constructor, DB-driven konfiguratsiya va **Project Knowledge Center**.
6. **Payment & Ledger Engine** (\`src/lib/payments.ts\`, \`balance_ledger\`, \`payment_orders\`) — Hamyon API adapteri va auditli ichki balans daftari.

## Texnologiya steki (real \`package.json\` asosida)
- **Frontend**: React 19, Vite 8, React Router v7, Tailwind CSS v4 (\`@tailwindcss/vite\`), Lucide React, Recharts 3.
- **Backend**: Node.js 22, Express 4, \`ws\` (WebSocket), \`zod\` v4 (input validatsiya), \`tsx\` runtime.
- **Database**: Cloud SQL (PostgreSQL) + Drizzle ORM (\`drizzle-orm/pg-core\`) + \`pg\` pool (\`${tables.length}\` jadval).
- **AI**: \`@google/genai\` SDK (Interactions API, SSE streaming, DB-driven kalit).

## Runtime Dependencylar
${depsMd}

## Dev Dependencylar
${devDepsMd}

## Asosiy skriptlar
${Object.entries(pkg.scripts).map(([k, v]) => `- \`npm run ${k}\` → \`${v}\``).join('\n')}

## Kod bazasi statistikasi (jonli skan)
- Fayllar soni: **${files.length}** ta
- Jami kod qatorlari: **${totalLines.toLocaleString('en-US')}** qator
- Backend API endpointlar: **${endpoints.length}** ta
- Drizzle DB jadvallari: **${tables.length}** ta
- \`HELP_REGISTRY\` kontekst kalitlari: **${helpRegistryCount}** ta`,
    },
    {
      id: 'frontend',
      order: 2,
      title: '2. Frontend arxitekturasi',
      shortTitle: 'Frontend',
      category: 'ARXITEKTURA',
      summary: 'Barcha sahifalar, marshrutlar, layoutlar, kontekstlar, umumiy UI komponentlar va kontekstli AI "?" tugmalari.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['src/App.tsx', 'src/pages/SuperAdminLayout.tsx', 'src/pages/ClientAdminLayout.tsx', 'src/pages/WebAppMarketplace.tsx', 'src/pages/LoginPage.tsx'],
      tags: ['react', 'routing', 'components', 'ui'],
      contentMarkdown: `# 2. Frontend arxitekturasi

## Marshrutlar (\`src/App.tsx\`)
- \`/setup\` → \`SetupPage\` — birinchi ishga tushirish ustasi (DB-driven bootstrap).
- \`/login\` → \`LoginPage\` — Super Admin va Client Admin uchun yagona Login sahifasi (bot ID/tenant ID so‘ralmaydi).
- \`/change-password\` → \`ProtectedPasswordChange\` — \`mustChangePassword = true\` bo‘lganda majburiy parol almashtirish.
- \`/super-admin/*\` → \`ProtectedSuperAdmin\` — faqat \`SUPER_ADMIN\` uchun (\`CLIENT_ADMIN\` kelganda \`/admin/dashboard\` ga qaytariladi).
- \`/admin/*\` → \`ProtectedClientAdmin\` — faqat \`CLIENT_ADMIN\` uchun (\`SUPER_ADMIN\` kelganda \`/super-admin/dashboard\` ga qaytariladi).
- \`/webapp/:slug\` va \`/webapp\` → \`WebAppMarketplace\` — Telegram WebApp katalogi va foydalanuvchi oqimlari.
- \`*\` → \`/login\` ga redirect.

## Super Admin menyulari (\`SuperAdminLayout.tsx\`)
1. **Umumiy ko‘rinish** (\`/super-admin/dashboard\`) — KPI kartalar, 7 kunlik platforma dinamikasi (\`AreaChart\`), 4 ta komponent holati, so‘nggi tizim hodisalari.
2. **Bot Constructor** (\`/super-admin/bots\`) — Tenant/bot jadvali (8 ustun, \`ColLabel\`), yangi tenant+bot+obuna+admin yaratish modali (token shifrlash, sinov rejimi, izoh).
3. **Client Adminlar** (\`/super-admin/clients\`) — Akkauntlar jadvali (5 ustun), parolni reset qilish modali, mustaqil bloklash/faollashtirish.
4. **Tizim sozlamalari** (\`/super-admin/settings\`) — \`SystemSettingsPanel.tsx\` (7 ichki tab: Platforma, Telegram botlar, Hamyon API, AI Assistant, Xavfsizlik, Biznes, Tarix va versiyalar).
5. **Global shablonlar** (\`/super-admin/templates\`) — Barcha tenant botlari uchun standart shablon matnlarini tahrirlash.
6. **Monitoring va loglar** (\`/super-admin/monitoring\`) — 3 ichki tab: Auth audit loglari, Telegram webhooklar, Tizim loglari.
7. **📚 Loyiha xotirasi** (\`/super-admin/knowledge\`) — \`ProjectKnowledgeCenter.tsx\` (16 bo‘lim, qidiruv, filtr, to‘liq/bo‘laklab nusxalash, Markdown/JSON yuklab olish, qayta sinxronlash).

## Client Admin menyulari (\`ClientAdminLayout.tsx\`)
1. **Dashboard** (\`/admin/dashboard\`) — 7/14/30 kun filtri, KPI, Tushum dinamikasi (\`AreaChart\`), Sotish/olish nisbati (\`PieChart\`), E’lonlar/yangi userlar (\`BarChart\`), So‘nggi to‘lovlar.
2. **E’lonlar** (\`/admin/listings\`) — 5 holat filtri tab, qidiruv, 7 ustunli jadval, Moderatsiya oynasi (Ko‘rish, Tahrirlash, Tasdiqlash/Qayta joylash, Rad etish, Sotilgan, Obmen qilingan, O‘chirish), Tahrirlash modali, Rad etish modali.
3. **Narx tariflari** (\`/admin/pricing\`) — Overlap tekshiruvli yangi diapazon formasi, 4 ustunli jadval, o‘chirish.
4. **Foydalanuvchilar** (\`/admin/users\`) — Qidiruv, 6 ustunli jadval, Balans ± modali (audit sababi majburiy), Bloklash/Ochish.
5. **To‘lovlar** (\`/admin/payments\`) — Hamyon API holati banneri, 6 ustunli jadval, Tasdiqlash va Rad etish tugmalari.
6. **Telegram sozlamalari** (\`/admin/channel\` va \`/admin/telegram\`) — Read-only bot info, asosiy kanal username/ID va jonli tekshirish, Garant adminlar CRUD + tartib (yuqoriga/pastga) + jonli post namunasi.
7. **Broadcast** (\`/admin/broadcast\`) — Yangi kampaniya formasi (sarlavha, matn, inline tugma) va tarix.
8. **Sozlamalar va profil** (\`/admin/settings\`) — Marketplace va karta sozlamalari, Profil kartasi, Parolni almashtirish, Aktiv sessiyalar.

## Kontekstlar (\`src/contexts/\`)
- **\`AuthContext.tsx\`**: Access tokenni faqat React xotirada saqlaydi (\`localStorage\` da emas), refresh uchun HttpOnly cookie ishlatadi, \`authFetch\` 401 da avtomatik \`/api/v1/auth/refresh\` bajaradi, WebSocket (\`/ws\`) ga ulanib \`wsEvent\` tarqatadi, dark/light mavzuni boshqaradi.
- **\`HelpContext.tsx\`**: \`?\` tugmasi bosilganda darhol \`Qisqa ma’lumot\` ochadi, \`aiEnabled && aiConfigured\` bo‘lsa avtomatik \`POST /api/v1/ai-assistant/chat/stream\` (SSE) orqali tushuntirish yozadi, \`AbortController\` bilan eski streamni bekor qiladi.

## Umumiy UI komponentlar (\`src/components/ui.tsx\`)
- \`ToastHost\` / \`useToasts\` — ekran burchagidagi xabarnomalar.
- \`Modal\` — ESC va backdrop bilan yopiladigan responsiv oyna.
- \`ImageWithFallback\` — rasm yuklanmasa xavfsiz fallback ko‘rsatish.
- \`EmptyState\` — bo‘sh jadvallar uchun izohli blok.
- \`TableSkeleton\` — yuklanish skeletlari.
- \`StatCard\` — KPI karta (\`tabular-nums\`, ixtiyoriy \`helpKey\`).
- \`HelpButton\` & \`ColLabel\` — ixcham \`?\` tugmasi (nested button yaratmaydi).`,
    },
    {
      id: 'backend',
      order: 3,
      title: '3. Backend arxitekturasi',
      shortTitle: 'Backend',
      category: 'ARXITEKTURA',
      summary: 'Express server, marshrut modullari, servis qatlami, WebSocket real-time, DB-driven config store va biznes algoritmlari.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['server.ts', 'src/lib/config-store.ts', 'src/lib/telegram.ts', 'src/lib/payments.ts', 'src/lib/ws.ts', 'src/lib/ai-assistant.ts'],
      tags: ['express', 'websocket', 'services', 'algorithms'],
      contentMarkdown: `# 3. Backend arxitekturasi

## Ishga tushish oqimi (\`server.ts\`)
1. \`dotenv.config()\` faqat infratuzilma bootstrap o‘zgaruvchilarini (\`PORT\`, \`SQL_*\`, \`JWT_SECRET\`, \`ENCRYPTION_MASTER_KEY\`) yuklaydi.
2. Express \`trust proxy = 1\`, JSON limit \`5mb\`, xavfsizlik headerlari (\`X-Content-Type-Options: nosniff\`, \`Referrer-Policy: strict-origin-when-cross-origin\`). \`X-Frame-Options\` AI Studio iframe sababli qo‘yilmagan.
3. Marshrutlar ulanadi: \`/api/health\`, \`/api/v1/setup\`, \`/api/v1/auth\`, \`/api/v1/super-admin\`, \`/api/v1/admin\`, \`/api/v1/ai-assistant\`, \`/api/v1\` (webapp + webhook).
4. \`http.createServer(app)\` ga \`attachWebSocketServer(server)\` ulanadi (\`/ws\`).
5. Dev rejimda Vite \`middlewareMode: true\`, prod rejimda \`dist/\` statik fayllari va SPA fallback.
6. HTTP tinglash boshlangach, fon rejimida (blocking qilmasdan): \`checkDatabaseHealth()\`, \`ensureSystemSettingsSeeded()\`, \`ensureAiIntegrationSeeded()\`, \`reloadConfigFromDb()\`, \`reloadAiSettingsFromDb()\`, \`startConfigListener()\` (PostgreSQL \`LISTEN/NOTIFY\`).

## Asosiy biznes algoritmlari va servislar
- **Server-side komissiya hisoblash** (\`calculateTenantListingFee\`): Faqat backendda faol \`pricing_tiers\` dan hisoblanadi; bir-birini qoplaydigan (overlap) diapazonlar API da bloklanadi. Frontend narxi hech qachon ishonilmaydi.
- **Ledger asosidagi balans** (\`balances\` + \`balance_ledger\`): Har bir o‘zgarish (\`TOPUP\`, \`LISTING_FEE\`, \`ADMIN_CREDIT\`, \`ADMIN_DEBIT\`, \`REFUND\`) atomik yozuv va majburiy audit \`reason\` bilan amalga oshiriladi.
- **Dinamik Telegram kanal va garantlar** (\`src/lib/telegram.ts\`):
  - Kodda hech qanday kanal username, bot username yoki garant admin hardcode qilinmagan.
  - Kanalni faollashtirishdan oldin \`telegramCheckChannelPermission\` botning post joylash huquqini tekshiradi.
  - Post joylashda (\`POST /api/v1/admin/listings/:id/approve\`) faqat faol \`tenant_guarantor_admins\` tartiblangan holda HTML ga qo‘shiladi; \`publishLockedAt\` ikki marta yuborishni oldini oladi; xato bo‘lsa \`lastPublishError\` saqlanib e’lon \`PENDING_MODERATION\` da qoladi.
- **Hamyon API adapteri** (\`src/lib/payments.ts\`): 8s \`AbortController\` timeout. Kalit sozlanmagan yoki o‘chirilgan bo‘lsa soxta tasdiqlamaydi — \`REVIEW_REQUIRED\` qaytaradi.
- **Context-Aware AI Assistant** (\`src/lib/ai-assistant.ts\`):
  - \`@google/genai\` Interactions API (\`store: false\`, \`User-Agent: aistudio-build\`).
  - Tezlik optimizatsiyasi: \`thinking_level: 'minimal'\` (\`gemini-helium\`/\`flash-lite\`), \`maxOutputTokens: 700\`, \`timeoutMs: 15000\`, \`maxHistory: 6\`, SSE streaming (\`meta\`, \`delta\`, \`done\`, \`error\`).
  - \`gemini-helium\` va \`gemini-4-*\` modellariga \`temperature\`/\`top_p\` yuborilmaydi.
- **WebSocket Real-Time** (\`src/lib/ws.ts\`): \`/ws?token=<JWT>\` (admin) yoki \`/ws?tenantSlug=...&tenantId=...\` (public WebApp). Har 30 soniyada \`ping/pong\` heartbeat. \`broadcastToTenant\` va \`broadcastToSuperAdmin\` qat’iy rol/tenant izolyatsiyasini saqlaydi.
- **DB-driven Config Store** (\`src/lib/config-store.ts\`): 27 ta \`SETTING_DEFINITIONS\` bazada saqlanadi, o‘zgarganda versiyalanadi (\`configuration_versions\`), maskalangan audit log yoziladi va \`NOTIFY\` orqali reload qilinadi.`,
    },
    {
      id: 'api-hujjatlari',
      order: 4,
      title: '4. API hujjatlari',
      shortTitle: 'API hujjatlari',
      category: 'TEXNIK',
      summary: `Barcha ${endpoints.length} ta real Express endpointlari — method, URL, autentifikatsiya darajasi, fayl va vazifasi (koddan avtomatik skanerlangan).`,
      verificationStatus: undocEndpoints.length === 0 ? 'VERIFIED' : 'PARTIAL',
      verifiedAt: nowIso,
      sourceFiles: ['server.ts', 'src/routes/setup.ts', 'src/routes/auth.ts', 'src/routes/super-admin.ts', 'src/routes/client-admin.ts', 'src/routes/ai-assistant.ts', 'src/routes/webapp.ts'],
      tags: ['api', 'rest', 'endpoints', 'sse'],
      contentMarkdown: `# 4. API hujjatlari (koddan real skan)

Jami aniqlangan endpointlar: **${endpoints.length}** ta.
Hujjatlashtirilmagan endpointlar: **${undocEndpoints.length}** ta.

## Umumiy javob va xatolik formati
- Muvaffaqiyatli JSON: \`200 OK\` / \`201 Created\`
- Validatsiya xatosi (\`zod\`): \`400 Bad Request\` → \`{ "error": "O‘zbekcha aniq xabar" }\`
- Autentifikatsiya yo‘q/token eskirgan: \`401 Unauthorized\` → \`{ "error": "Avtorizatsiya talab qilinadi." }\`
- Ruxsat yo‘q / tenant spoofing: \`403 Forbidden\` → \`{ "error": "Ushbu bo‘limga kirish huquqingiz yo‘q." }\`
- Majburiy parol almashtirish: \`403 Forbidden\` → \`{ "error": "...", "code": "MUST_CHANGE_PASSWORD" }\`
- Topilmadi: \`404 Not Found\` → \`{ "error": "API endpoint topilmadi." }\`
- Server xatosi: \`500 Internal Server Error\`

## SSE Streaming formati (\`POST /api/v1/ai-assistant/chat/stream\`)
- \`Content-Type: text/event-stream\`
- Eventlar:
  - \`event: meta\` → \`{ conversationId, model, promptVersion }\`
  - \`event: delta\` → \`{ text }\`
  - \`event: done\` → \`{ conversationId, latencyMs, usage }\`
  - \`event: error\` → \`{ error, errorCode }\`

## To‘liq endpointlar jadvali
${endpointTableMd}`,
    },
    {
      id: 'database',
      order: 5,
      title: '5. Database (Cloud SQL PostgreSQL)',
      shortTitle: 'Database',
      category: 'TEXNIK',
      summary: `Barcha ${tables.length} ta Drizzle ORM jadvali, ustunlar soni, indekslar, foreign key bog‘lanishlari va jonli DB holati.`,
      verificationStatus: dbMeta.connected && undocTables.length === 0 ? 'VERIFIED' : 'PARTIAL',
      verifiedAt: nowIso,
      sourceFiles: ['src/db/schema.ts', 'src/db/index.ts', 'src/db/drizzle.config.ts'],
      tags: ['postgresql', 'drizzle', 'schema', 'tables'],
      contentMarkdown: `# 5. Database — Cloud SQL (PostgreSQL)

- **ORM**: Drizzle ORM (\`drizzle-orm/pg-core\`)
- **Sxema fayli**: \`src/db/schema.ts\`
- **Migratsiya konfiguratsiyasi**: \`src/db/drizzle.config.ts\` (\`dialect: postgresql\`, \`schemaFilter: ['public']\`)
- **Jonli DB ulanishi**: ${dbMeta.connected ? 'Ulangan (faol)' : 'Vaqtincha ulanmagan'}
- **Schema jadvallar soni**: **${tables.length}** ta
- **Jonli \`pg_tables\` soni**: **${dbMeta.connected ? dbMeta.liveTables.size : 'noma’lum'}** ta

## Muhim bog‘lanishlar va izolyatsiya qoidasi
- Deyarli barcha biznes jadvallar (\`tenant_users\`, \`listings\`, \`pricing_tiers\`, \`balances\`, \`balance_ledger\`, \`payment_orders\`, \`tenant_guarantor_admins\`, \`broadcast_campaigns\`) \`tenant_id\` FK orqali \`tenants.id\` ga (\`onDelete: 'cascade'\`) bog‘langan.
- \`tenant_guarantor_admins\` — faol dinamik garant adminlar jadvali (\`tenant_id, is_active, sort_order\` kompozit indeksi bilan).
- \`guarantor_admins\` — eski (legacy) jadval. Diqqat: nomuvofiqlik bo‘limiga qarang.
- \`system_settings\` — 27 ta DB-driven platforma sozlamalari; \`integration_settings\` — \`HAMYON_API\` va \`GEMINI_AI\` (shifrlangan kalitlar \`encrypted_credentials\` da).

## Barcha jadvallar ro‘yxati
${tablesTableMd}`,
    },
    {
      id: 'dizayn-tizimi',
      order: 6,
      title: '6. Dizayn tizimi (UI/UX)',
      shortTitle: 'Dizayn tizimi',
      category: 'TEXNIK',
      summary: 'Ranglar palitrasi (Obsidian/Indigo va Emerald), tipografiya, dark/light rejim, spacing, animatsiyalar va responsive standartlar.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['src/index.css', 'index.html', 'src/components/ui.tsx', 'src/pages/SuperAdminLayout.tsx', 'src/pages/ClientAdminLayout.tsx'],
      tags: ['tailwind', 'colors', 'fonts', 'dark-mode'],
      contentMarkdown: `# 6. Dizayn tizimi

## Shriftlar (\`index.html\` + \`src/index.css\`)
- \`--font-display\`: **"Plus Jakarta Sans"** — sarlavhalar, menyu brendi va KPI ko‘rsatkichlari (\`text-wrap: balance\`).
- \`--font-sans\`: **"DM Sans"** — asosiy interfeys va o‘qiladigan matnlar.
- \`--font-mono\`: **"JetBrains Mono"** — ID, login, URL, API endpoint, summa va vaqtlar (\`tabular-nums\`).

## Ranglar palitrasi (rol bo‘yicha ajratilgan)
- **Super Admin Panel**:
  - Sidebar: Obsidian \`bg-slate-950\` + \`border-slate-800\`
  - Asosiy aksent: Indigo \`bg-indigo-600\` / \`text-indigo-300\`
  - Kontent foni: \`bg-slate-50 dark:bg-slate-950\`, kartalar \`bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800\`
- **Client Admin Panel**:
  - Sidebar: yorug‘/dark sirt \`bg-white dark:bg-slate-900\`
  - Asosiy aksent: Emerald \`bg-emerald-600\` / \`text-emerald-700 dark:text-emerald-400\`
- **Semantik holat ranglari**:
  - Muvaffaqiyat/Faol: Emerald (\`emerald-600 / 700 / 400\`)
  - Ogohlantirish/Kutilmoqda: Amber (\`amber-500 / 600 / 700 / 400\`)
  - Xato/Bloklangan/Rad: Rose (\`rose-600 / 700 / 400\`)

## Dark / Light rejim
- Tailwind v4 \`@custom-variant dark (&:where(.dark, .dark *));\` orqali class-asosidagi rejim.
- Foydalanuvchi tanlovi \`AuthContext\` da saqlanadi va \`<html>\` elementiga \`.dark\` qo‘shiladi/olinadi.

## Spacing, chegara va scroll
- Kartalar: \`rounded-xl border p-5\` yoki \`p-6\`.
- Input/Select/Tugmalar: \`rounded-lg px-3 py-2 text-sm\` (yoki kompakt \`text-xs\`).
- Custom yupqa scrollbar: \`6px\`, yumshoq \`slate-400/35\` thumb.
- Responsive: mobil (\`lg:hidden\`) drawer sidebar + backdrop, jadvallarda \`overflow-x-auto\`, tugmalarda \`whitespace-nowrap shrink-0\`.
- Animatsiyalar: \`animate-spin\` (yuklanish), \`transition-colors\`, \`transition-transform\` (mobil drawer), skeleton pulse (\`TableSkeleton\`).

## Qat’iy UI qoidalari
- Barcha yozuvlar **100% O‘zbek (lotin)** tilida.
- Nested \`<button>\` elementlar taqiqlangan (\`HelpButton\` / \`WebAppHelpButton\` har doim sibling flex wrapper ichida turadi).
- \`dangerouslySetInnerHTML\` ishlatilmaydi — xavfsiz React komponentlari.
- **WebApp Dual Banner & Mening kartasi (v2.29.0 / ADR-035)**: \`public/assets/webapp/banner-light.webp\` (1280×640, 28 KB) va \`banner-dark.webp\` (1280×640, 32 KB) CSS \`:root\`/\`.dark\` \`--wa-banner-image\` orqali almashtiriladi; \`--wa-status-*\`, \`--wa-type-*\`, \`--wa-chip-*\`, \`--wa-placeholder-*\`, \`--wa-nav-*\` va \`--wa-btn-*\` tokenlari ishlatiladi; «Mening e’lonlarim» kartasida uploader bo‘lmaydi (faqat Tahrirlash modalida).
- **WebApp Stitch v3 Sports-Fintech (v2.30.0 / ADR-036)**: Light \`#F7F8FA\`/\`#FFFFFF\`, Dark \`#05080F\`/\`#121B2E\`, Emerald \`#10B981\`/\`#34D399\`, Royal Indigo \`#4F46E5\`/\`#818CF8\`, \`rounded-2xl\` kartalar, \`rounded-xl\` tugma/inputlar, \`rounded-full\` chiplar, \`wa-card-3d\` to‘lov kartasi, \`wa-skeleton\` shimmer va 4 tabli glass bottom nav (\`Bozor\`, \`Mening\`, \`Balans\`, \`Garant\`).
- **WebApp Stitch v3 1:1 \`max-w-md\` Shell (v2.31.0 / ADR-037)**: Barcha 7 ekran yagona \`max-w-md mx-auto min-h-screen sm:border-x\` shell ichida, kontekstual sticky glass header, \`.wa-hero-v3\` gradient hero, \`.wa-search-input\`, vertikal \`ListingTypeSelector\`, barcha kengliklarda ko‘rinadigan 4-tab bottom nav (\`wa-brand-soft\` aktiv kapsula) va legacy \`UZ | RU | EN\` blokisiz to‘liq Stitch tokenli \`PaymentExperience\`.
- **WebApp 3-tugmali karta va \`Wa*\` primitive’lar (v2.32.0 / ADR-038)**: \`WaCard\`, \`WaButton\` (\`>=46px\`, \`12px\` radius, \`sheen\`), \`WaChip\`, \`WaStatusPill\`; zich frosted header/nav (\`0.95\` opacity), loyqa rasmsiz Emerald hero, \`scale(0.97)\` bosish, \`40ms\` stagger, \`prefers-reduced-motion\` himoyasi va har bir Bozor kartasida doimiy 3 ta tugma (\`Sotuvchiga yozish\`, \`Garantga yozish\`, \`E’lon berish\`).
- **Bepul tarif (0 so‘m) to‘lovsiz oqimi va \`WaFreeBadge\` (v2.33.0 / ADR-039)**: Xizmat haqi \`0\` bo‘lganda na backendda (\`POST /listings\`, \`pay-balance\`, \`ensure-listing-order\`), na Telegram botda, na WebApp’da to‘lov oynasi ochiladi, balansdan yechilmaydi va buyurtma yaratilmaydi — e’lon to‘g‘ridan-to‘g‘ri \`READY_TO_SUBMIT\` holatiga o‘tadi va hamma joyda (\`Bozor\` hero, \`PaymentSummaryCard\`, \`MyListingCard\`, \`Narxlar\`, kalkulyator, \`confirmListing\`, \`PaymentExperience\`, Telegram bot va Client/Super Admin) \`Bepul\` (\`WaFreeBadge\` / \`formatFeeUzs\`) ko‘rsatiladi.`,
    },
    {
      id: 'rollar-va-ruxsatlar',
      order: 7,
      title: '7. Rollar va ruxsatlar (RBAC)',
      shortTitle: 'Rollar va ruxsatlar',
      category: 'ARXITEKTURA',
      summary: 'SUPER_ADMIN, CLIENT_ADMIN va END_USER vakolatlari, backend middleware tekshiruvlari va tenant izolyatsiyasi.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['src/middleware/auth.ts', 'src/routes/super-admin.ts', 'src/routes/client-admin.ts', 'src/routes/ai-assistant.ts'],
      tags: ['rbac', 'roles', 'permissions', 'isolation'],
      contentMarkdown: `# 7. Rollar va ruxsatlar (RBAC)

## 1. \`SUPER_ADMIN\`
- **Middleware**: \`router.use(requireAdminAuth, requireRole('SUPER_ADMIN'))\` (\`src/routes/super-admin.ts:77\`).
- **Imkoniyatlari**:
  - Barcha tenantlar va botlarni ko‘rish, yaratish (\`Bot Constructor\`), tahrirlash, to‘xtatish/yoqish, obuna uzaytirish, o‘chirish.
  - Client Admin akkauntlarini yaratish, parolini reset qilish, mustaqil bloklash/faollashtirish.
  - DB-driven \`Tizim sozlamalari\` (Platforma, Telegram botlar, Hamyon API, AI Assistant, Xavfsizlik, Biznes, Audit/versiyalar).
  - Global shablonlar va Monitoring/loglar.
  - **📚 Loyiha xotirasi (Project Knowledge Center)** — faqat Super Admin ko‘ra oladi va eksport qila oladi (\`CLIENT_ADMIN\` so‘rovi backendda **403** qaytaradi).
- **Cheklov**: Chat/AI va audit oynalarida ham ochiq API kalit, token yoki parollar hech qachon chiqarilmaydi (maskalanadi).

## 2. \`CLIENT_ADMIN\`
- **Middleware**: \`router.use(requireAdminAuth, requireClientTenant)\` (\`src/routes/client-admin.ts:43\`).
- **Tenant izolyatsiyasi**: \`tenantId\` faqat DB dagi \`tenant_memberships\` va JWT claims dan olinadi. So‘rov query/body/header orqali boshqa \`tenant_id\` yuborilsa **403 Forbidden** bilan bloklanadi.
- **Imkoniyatlari**: O‘z tenantining dashboardi, e’lonlar moderatsiyasi/tahrirlash/kanalga joylash, narx tariflari, foydalanuvchilar va ledger balans, to‘lovlar, Telegram kanal & garant adminlar, broadcast, marketplace/karta sozlamalari va profil.
- **Taqiqlangan**: \`BOT_TOKEN\`, Hamyon API kalitlari, Gemini API kaliti, boshqa tenantlar ma’lumotlari, global webhook/xavfsizlik sozlamalari, \`Loyiha xotirasi\`.

## 3. \`END_USER\` (Telegram foydalanuvchisi)
- Telegram bot va WebApp Marketplace (\`/webapp/:slug\`) orqali ishlaydi.
- Katalog ko‘radi, server-side komissiyani hisoblaydi, e’lon yaratadi va balans to‘ldirish buyurtmasini yuboradi.
- Admin panellariga kirish huquqi yo‘q.`,
    },
    {
      id: 'integratsiyalar',
      order: 8,
      title: '8. Integratsiyalar va konfiguratsiyalar',
      shortTitle: 'Integratsiyalar',
      category: 'TEXNIK',
      summary: 'Telegram Bot API, Hamyon API, Gemini AI (@google/genai), PostgreSQL DB-driven sozlamalar va .env.example kalit nomlari (qiymatlarsiz).',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['.env.example', 'src/lib/config-store.ts', 'src/lib/telegram.ts', 'src/lib/payments.ts', 'src/lib/ai-assistant.ts'],
      tags: ['telegram', 'hamyon', 'gemini', 'config'],
      contentMarkdown: `# 8. Integratsiyalar va konfiguratsiya nomlari

> Maxfiy qiymatlar (kalit, token, parol) HECH QACHON bu hujjatga kiritilmaydi.

## 1. Infratuzilma bootstrap o‘zgaruvchilari (\`.env.example\`)
${envKeys.map((k) => `- \`${k}\` — infratuzilma/secret manager orqali beriladi (qiymat eksport qilinmaydi).`).join('\n')}

## 2. Jonli tashqi integratsiyalar (\`integration_settings\` jadvali)
${integrationsStatusMd}

### Tafsilotlar:
- **Telegram Bot API** (\`src/lib/telegram.ts\`): Base URL DB dan (\`telegram.api_base_url\`, default \`https://api.telegram.org\`). Har bir bot tokeni \`telegram_bots.encrypted_token\` da AES-256-GCM bilan shifrlangan.
- **Hamyon API Payment Engine** (\`src/lib/payments.ts\`): Base URL, API key va Merchant ID Super Admin → Tizim sozlamalari → Hamyon API bo‘limida saqlanadi. Kalit bo‘lmasa qo‘lda tekshirish (\`REVIEW_REQUIRED\`).
- **Gemini AI Assistant** (\`src/lib/ai-assistant.ts\`): \`@google/genai\` Interactions API. Model presetlari: \`gemini-3.5-flash-lite\` (eng tez), \`gemini-helium\` (\`thinking_level: minimal\`). API kalit faqat DB da (\`integration_settings\`), \`src/components\`/\`src/pages\` da yo‘q.

## 3. DB-driven tizim sozlamalari (${dbMeta.settingsRows.length} ta kalit)
${settingsListMd}`,
    },
    {
      id: 'xavfsizlik',
      order: 9,
      title: '9. Xavfsizlik mexanizmlari',
      shortTitle: 'Xavfsizlik',
      category: 'TEXNIK',
      summary: 'Parol hashing, AES-256-GCM shifrlash, JWT + refresh rotation, CSRF, rate limit, tenant spoofing himoyasi va AI secret scrubbing.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['src/lib/crypto.ts', 'src/middleware/auth.ts', 'src/lib/ai-assistant.ts'],
      tags: ['security', 'scrypt', 'aes-256-gcm', 'jwt', 'csrf'],
      contentMarkdown: `# 9. Xavfsizlik mexanizmlari

- **Parol hashing**: Node \`crypto.scryptSync\` (16-bayt tasodifiy salt, 64-bayt derived key) + \`crypto.timingSafeEqual\`. Eski parollar \`password_history\` da tekshiriladi.
- **Maxfiy ma’lumotlarni shifrlash**: \`AES-256-GCM\` (12-bayt IV, authTag bilan) — Telegram bot tokenlari, webhook secretlar, Hamyon API kalitlari va Gemini API kaliti uchun.
- **Sessiya va tokenlar**:
  - Access JWT (\`HMAC-SHA256\`, default TTL 900s) faqat React xotirada saqlanadi.
  - Refresh token: opaque random token, DB da faqat \`SHA-256\` hash saqlanadi, \`HttpOnly; Secure; SameSite=None; Partitioned\` cookie orqali yuboriladi, har yangilanishda rotation qilinadi.
  - Parol reset yoki bloklashda barcha aktiv sessiyalar darhol bekor qilinadi.
- **Hujumlardan himoya**:
  - CSRF same-origin tekshiruvi (\`checkSameOriginCsrf\`).
  - Brute-force rate limiter (\`checkLoginRateLimit\`, 1 daqiqada 15 urinish).
  - Tenant spoofing himoyasi: query/body/header dagi begona \`tenant_id\` **403** bilan qaytariladi.
  - Security headerlar: \`X-Content-Type-Options: nosniff\`, \`Referrer-Policy: strict-origin-when-cross-origin\`.
  - AI Assistant: \`scrubSecretsFromText()\`, \`FORBIDDEN_FIELD_PATTERN\`, \`isClientAdminBlockedPrompt()\`, read-only tushuntirish rejimi.
  - Frontend: \`dangerouslySetInnerHTML\` umuman ishlatilmaydi.
  - Project Knowledge Center: backendda qat’iy \`requireRole('SUPER_ADMIN')\` va eksportda secret scrub.`,
    },
    {
      id: 'bajarilgan-ishlar',
      order: 10,
      title: '10. Bajarilgan ishlar',
      shortTitle: 'Bajarilgan ishlar',
      category: 'TARIX',
      summary: 'Loyihada hozirgacha to‘liq amalga oshirilgan va tekshirilgan barcha bosqichlar.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['server.ts', 'src/pages/SuperAdminLayout.tsx', 'src/pages/ClientAdminLayout.tsx', 'src/components/ProjectKnowledgeCenter.tsx'],
      tags: ['completed', 'milestones'],
      contentMarkdown: `# 10. Bajarilgan ishlar

1. **Multi-Tenant SaaS Core & Cloud SQL PostgreSQL**: 40 ta Drizzle jadvali, \`tenants\`, \`tenant_memberships\`, \`tenant_subscriptions\`, to‘liq tenant izolyatsiyasi.
2. **Yagona Authentication & RBAC**: Login sahifasi, \`/setup\` ustasi, majburiy parol almashtirish, scrypt hashing, JWT + refresh cookie rotation, sessiya boshqaruvi, audit loglar.
3. **Bot Constructor (Super Admin)**: Yangi tenant, bot, obuna va Client Admin yaratish, token shifrlash, webhook ulash, mustaqil bloklash/faollashtirish va parol reset.
4. **Client Admin Panel**: Dashboard grafiklari (7/14/30 kun), e’lonlar moderatsiyasi/tahrirlash/kanalga joylash, overlap-safe narx tariflari, foydalanuvchilar va ledger balans, to‘lovlar, broadcast va profil.
5. **Dinamik Telegram Kanal va Garant Adminlar (5.2)**: Hardcode username/ID lar olib tashlandi; jonli kanal huquq tekshiruvi, garant adminlar CRUD + tartib + jonli post namunasi.
6. **DB-Driven Configuration Architecture (6)**: 27 ta \`system_settings\`, \`integration_settings\`, audit loglar, versiya snapshotlar va \`LISTEN/NOTIFY\` reload.
7. **Context-Aware AI Assistant — "Bu nima?" (7)**: Super Admin va Client Admin panellaridagi barcha menyu, ichki tab, jadval ustunlari (\`ColLabel\`), grafik, input, checkbox va modallarga \`?\` tugmalari qo‘shildi; bosilganda darhol \`Qisqa ma’lumot\` + avtomatik SSE streaming AI javobi.
8. **AI Tezlik Optimizatsiyasi**: \`thinking_level: 'minimal'\`, real SSE streaming (\`/chat/stream\`), 15s timeout, 700 max tokens, 6 ta history turn, qisqa tizim prompti va \`gemini-3.5-flash-lite\` model preseti.
9. **Project Knowledge Center — 📚 Loyiha xotirasi**: Real kod bazasi skaneri, 16 ta bo‘lim, \`SUPER_ADMIN\` backend himoyasi, qidiruv/filtr, to‘liq/bo‘laklab nusxalash, Markdown/JSON eksport va \`AGENTS.md\` doimiy qoidasi.
10. **Zero Inline \`web_app\` Buttons + Central \`TelegramMenuButtonService\` (v2.7.0)**: Barcha Telegram bot xabarlaridan inline \`web_app\` tugmalari butunlay olib tashlandi; WebApp faqat chap pastdagi **«Ilovani ochish»** Menu Button orqali ochiladi. 4 ta lifecycle nuqtasida (backend startup, bot yaratish, webhook ulash/qayta ulash/token almashtirish, \`/start\`) avtomatik sinxronizatsiya va \`menu_button_type\`, \`menu_button_status\`, \`menu_button_config_version\` ustunlari joriy etildi.
11. **Chat-First Telegram Bot FSM, Media Group Buffering, BYTEA Image Storage & WebApp Nav Fix (v2.8.0)**: WebApp yuqori chap \`←\` tugmasi (/login) butunlay olib tashlandi; \`efm_webapp_sid\` cookie yo‘li \`/api/v1\` ga kengaytirildi. To‘liq chat ichida ishlaydigan 10-bosqichli \`➕ Elon berish\` FSM, \`📁 Elonlarim\` inline filter/pagination, \`💰 Balans\` + Hamyon top-up, \`👮 Adminlar\` va \`💰 Elon narxlari\` qo‘shildi. Haqiqiy rasmlar (1–8 ta, MIME + magic-bytes) PostgreSQL \`listing_images.image_data BYTEA\` ustunida saqlanadi, Media Group albomlari \`telegram_media_group_buffer\` orqali ~1.25s debounce bilan guruhlanadi, kanalga esa 1 rasm \`sendPhoto\` / 2–8 rasm \`sendMediaGroup\` multipart binary orqali joylanadi.
12. **E’lon to‘lovi uchun yagona Telegram WebApp tugmasi (v2.9.1)**: «E’lon tayyor!» xabaridagi 2 ta eski inline to‘lov tugmasi o‘rniga faqat bitta dinamik \`💳 To'lov qilish\` \`web_app\` tugmasi (\`platform.frontend_public_url\` → \`platform.webapp_domain\`, \`/webapp/<slug>?tab=my&listingId=<id>\` yoki \`?tab=balance\`) joriy etildi. Eski balans/Hamyon backend mantiqlari va callback handlerlar saqlanib qoldi.
13. **Telegram WebApp Premium Payment Experience (v2.10.0)**: Bank ilovasi darajasidagi Fintech to‘lov oynasi (\`src/components/PaymentExperience.tsx\`), botdan \`?tab=payment&listingId=<id>[&orderId=<activeId>]\` ga to‘g‘ridan-to‘g‘ri o‘tish, mavjud faol/PAID/RECONCILIATION orderlarni qayta ishlatish (\`findActiveListingOrder\`, \`findBlockingListingOrder\`, \`POST /webapp/:slug/payments/ensure-listing-order\`), owner-scoped \`GET /webapp/:slug/payments/:orderId\`, server vaqtiga bog‘langan 5 daqiqalik taymer, ehtiyotkor polling, \`✅ To‘lovni tekshirish\`, \`Bekor qilish\`, xavfsiz retry va haqiqiy backend holatiga asoslangan \`PAID\` muvaffaqiyat ekrani joriy etildi.
14. **Global Hamyon API → Per-Tenant Hamyon API Migration (v2.11.0)**: Global (\`tenant_id IS NULL\`) Hamyon API yozuvi o‘chirilmasdan \`is_enabled = false\` qilindi, barcha global fallbacklar olib tashlandi va \`getTenantHamyonConfig(tenantId)\` joriy etildi. \`integration_settings\` da partial unique indexlar qo‘shildi (\`drizzle/0002_per_tenant_hamyon_api.sql\`). Super Admin uchun per-tenant API (\`GET /tenants/hamyon-list\`, \`GET/PUT /tenants/:tenantId/hamyon-settings\`, \`POST .../test\`) va \`HamyonSettingsTab\` (global faolsiz banner, tenant selektor, AES-256-GCM \`shopKey\`, 16 xonali karta raqami va karta egasi, read-only \`Prepare\`/\`Complete\` URL) yaratildi; \`Bot Constructor\` va \`Client Adminlar\` jadvallariga \`Hamyon API\` tugmasi qo‘shildi.
15. **Telegram kanal e’lonlari uchun OLIGARCHBOI • SHOP Premium HTML shabloni (v2.12.0)**: \`buildTelegramListingHtml\` (\`src/lib/telegram.ts\`) preview va publish uchun yagona builder sifatida joriy etildi (\`buildDynamicListingPostHtml\` alias). \`<blockquote>\` (izoh + garant adminlar/bot), xavfsiz \`<tg-emoji emoji-id="...">fallback</tg-emoji>\` va avtomatik fallback retry, \`telegramVisibleLength\` 1024-belgi himoyasi, \`src/lib/listing-template-config.ts\` (sxema migratsiyasisiz \`global_templates\`), \`GET /api/v1/admin/listings/:id/preview\` va yangilangan \`ClientAdminLayout.tsx\` namunasi qo‘shildi.
16. **\`PaymentExperience.tsx\` TranzaksiyalarBot uslubidagi Fintech UI (v2.13.0)**: Light (\`bg-slate-50\` / \`bg-white\`) va Dark (\`bg-[#0f172a]\` / \`bg-[#1e293b]\`) to‘liq mosligi, \`ShieldCheck\` + \`tenant.name\` + vizual \`UZ | RU | EN\`, hero summa, BIN-aniqlovchi ko‘k gradient karta (\`Uzcard\`/\`Humo\`/\`CARD\`) + dekorativ geometrik SVG, server-sinxron \`Qolgan vaqt\` + ko‘k progress bar, 3 qadamli yo‘riqnoma va xavfsizlik eslatmasi. Barcha mavjud polling/taymer/API/idempotency mantiqlari o‘zgartirilmadi.
17. **«Akkaunt sotish» (\`SELL\`) va «Akkaunt sotib olish» (\`BUY\`) alohida oqimlari (v2.14.0)**: \`BUY\` uchun rasmsiz 4-bosqichli Telegram FSM (\`BUY_BUDGET\`, \`BUY_REQUIREMENTS\`, \`BUY_EXTRAS\`, \`LISTING_PREVIEW\`), alohida \`🛒 AKKAUNT SOTIB OLISH\` HTML shabloni (\`maxVisibleLength: 4096\`), matnli kanal nashri, WebApp rasmsiz forma/preview/katalog, Client Admin va Super Admin \`E’lonlar\` (\`GET /api/v1/super-admin/listings\`) filtrlari hamda \`drizzle/0003_buy_sell_indexes.sql\` qo‘shildi. \`SELL\` jarayoni (1–8 rasm, \`#SOTILADI\` HTML, album publish) to‘liq saqlandi.
18. **WebApp White-Label Payment Flow + Standalone Payment Mode (v2.15.0)**: Foydalanuvchiga ko‘rinadigan WebApp to‘lov UI (\`PaymentExperience.tsx\`, \`WebAppMarketplace.tsx\`) dan barcha texnik/provayder nomlari va \`Payment ID\` olib tashlandi; BIN prefiksi (\`5614\`/\`8600\` → \`Uzcard\`, \`9860\` → \`Humo\`, boshqa → \`BANK KARTASI\`), yagona \`To‘lov qilish\` tugmasi (\`ensure-listing-order\`, usul tanlashsiz), deep-link Standalone Payment Mode (navigatsiya/header/BackButton yashiriladi, \`Oynani yopish\`), yashil \`PAID\` va backend-tasdiqlangan \`CANCELLED\` ekranlari hamda Telegram \`colorScheme\` Light/Dark sinxronizatsiyasi qo‘shildi.
19. **Telegram Bot White-Label Payment Order UI Refactor (v2.16.0)**: \`src/lib/telegram-bot-engine.ts\` da \`sendHamyonOrderInstructions\` o‘rniga \`sendWhiteLabelPaymentOrder\`, \`buildWhiteLabelPaymentOrderHtml\`, \`buildWhiteLabelPaymentOrderMarkup\`, \`formatPaymentExpiryTime\` va \`sanitizeTelegramPaymentMessage\` joriy etildi. Qo‘lda kiritilgan summa, tayyor tugmalar (\`10 000\`–\`100 000\`) va legacy \`fsm:pay_hamyon:*\` yagona White-Label HTML xabar + aynan 2 ta inline tugma (\`💳 To‘lov qilish\` \`web_app\` + \`❌ Bekor qilish\` \`pay:cancel:<order.id>\`) yuboradi; \`Hamyon\`, \`Payment ID\`, karta va provayder tafsilotlari chatdan olib tashlandi. \`pay:cancel:\` va \`pay:check:\` qat’iy ownership, terminal guard, \`checkOrderStatus\` va \`editPaymentMessageSafe\` (\`MESSAGE_NOT_MODIFIED\` / \`MESSAGE_NOT_FOUND\`) bilan himoyalandi.
20. **Asosiy menyudagi \`📁 Elonlarim\` tugmasi WebApp’ga o‘tkazildi (v2.17.0)**: \`src/lib/telegram-bot-engine.ts\` da \`resolveValidatedWebAppBaseUrl\`, \`buildTenantWebAppTabUrl\`, \`buildMainReplyKeyboard\` va \`getMainReplyKeyboardForTenant\` qo‘shildi. \`📁 Elonlarim\` tugmasi HTTPS platform URL va tenant \`slug\` mavjud bo‘lganda \`web_app: { url: '<baseUrl>/webapp/<slug>?tab=my_listings' }\` bo‘lib chiqadi (aks holda xavfsiz matn tugmasi va eski chat/callback handler fallback). \`src/pages/WebAppMarketplace.tsx\` da \`my_listings\` → \`mine\` aliasi qo‘shildi.
21. **Kanal postlari ostidagi URL inline tugmalar va \`/start\` deep-linklar (v2.18.0)**: \`src/lib/telegram.ts\` da \`buildChannelListingInlineKeyboard\` (faqat \`url\`: \`💬 Sotuvchiga yozish\`, \`🛡 Garant orqali\`, \`➕ E’lon berish\`) va \`telegramSendMessage\` ga \`replyToMessageId\` qo‘shildi. \`src/routes/client-admin.ts\` (\`POST /listings/:id/approve\`) 0/1 rasmli postlarda tugmalarni bevosita, 2–8 rasmli \`sendMediaGroupBinary\` da esa \`reply_to_message_id\` bilan follow-up xabar orqali yuboradi. \`src/lib/telegram-bot-engine.ts\` da \`parseStartDeepLink\`, \`sendDeepLinkListingInfo\` (\`WebApp’da ko‘rish\` → \`?tab=home&listingId=<id>\`) va \`sendDeepLinkGarantInfo\` qo‘shildi; \`WebAppMarketplace.tsx\` mos e’lon modalini avtomatik ochadi.
22. **E’lon \`SOLD\` bo‘lganda kanal postini \`✅ #SOTILDI\` ga yangilash (v2.19.0)**: \`src/lib/telegram.ts\` da \`telegramEditMessageCaption\`, \`telegramDeleteMessage\`, \`buildChannelSoldInlineKeyboard\` (faqat \`➕ E’lon berish\`) va \`convertListingHtmlToSold\` qo‘shildi. \`src/lib/telegram-bot-engine.ts\` da \`markChannelListingAsSold\` (xavfsiz \`try/catch\`, ixtiyoriy \`deleteSoldFromChannel\` fallback) yaratilib, Client Admin \`POST /listings/:id/status\` va yangi WebApp \`POST /webapp/:slug/listings/:listingId/sold\` endpointlariga ulandi; \`WebAppMarketplace.tsx\` da \`ACTIVE\` e’lonlarga \`Sotildi\` / \`Yakunlandi\` tugmasi qo‘shildi.
23. **\`✅ #SOTILDI\` post ostida \`🛍 Boshqa e'lonlar\` Direct Link Mini App tugmasi (v2.20.0)**: \`buildChannelSoldInlineKeyboard(botUsername, miniAppShortName?)\` 2-qatorli tuzilishga o‘tkazildi: 1-qator \`🛍 Boshqa e'lonlar\` (\`https://t.me/<bot>/<shortName>\`, default \`market\`), 2-qator \`➕ E’lon berish\` (\`https://t.me/<bot>?start=new_listing\`). \`markChannelListingAsSold\` ixtiyoriy \`tenant.miniAppShortName\` ni uzatadi.
24. **Faol kanal e’lonlari ostida ham \`🛍 Boshqa e'lonlar\` Direct Link Mini App tugmasi (v2.21.0)**: \`buildChannelListingInlineKeyboard\` 3-qatorli qilindi: 1-qator \`💬 Sotuvchiga yozish\` | \`🛡 Garant orqali\`, 2-qator \`🛍 Boshqa e'lonlar\` (\`https://t.me/<bot>/<shortName>\`, default \`market\`), 3-qator \`➕ E’lon berish\`. \`buildChannelSoldInlineKeyboard\` o‘zgarishsiz qoldi.
25. **Client Admin Dashboard Premium SaaS Design System & Responsive UI/UX (v2.22.0)**: \`src/index.css\` da \`--ca-*\` Light/Dark tokenlari, \`.ca-card\`/\`.ca-kpi-card\` va \`prefers-reduced-motion\` qo‘shildi. \`src/components/client-admin/ClientAdminDashboard.tsx\` da rangli ikonka konteynerli 4 KPI karta, qorong‘i rejimdagi oq tooltip xatosini tuzatuvchi \`DashboardChartTooltip\`, Emerald gradient \`Tushum dinamikasi\`, markaziy \`Jami\` ko‘rsatkichli \`Sotish va olish nisbati\` DonutChart, yumshoq cursorli \`E’lonlar va yangi foydalanuvchilar\` BarChart, Stripe-uslubidagi \`So‘nggi to‘lovlar\` (xavfsiz status pill mapping), \`DashboardSkeleton\`, retry error state va klaviatura-mos \`7/14/30 kun\` filter yaratildi. \`src/pages/ClientAdminLayout.tsx\` da sticky sidebar (\`lg:sticky lg:h-screen\`), chap indikator chiziqli aktiv menyu, translucent header va ARIA/Escape/scroll-lock bilan \`<1024px\` mobil drawer joriy etildi. \`src/lib/format.ts\` ga \`PREPARE\`/\`PENDING\`/\`PROCESSING\`/\`CANCEL_REQUESTED\` label/ranglari qo‘shildi.
26. **To‘lovdan keyin va balansdan to‘lashda \`READY_TO_SUBMIT\` preview + \`✅ Tasdiqlash\` bosqichi (v2.23.0)**: Hamyon API callback (\`src/lib/hamyon-engine.ts\`) va balansdan to‘lov (\`src/lib/telegram-bot-engine.ts\`, \`src/routes/webapp.ts\`) endi e’lonni avtomatik \`PENDING_MODERATION\` ga o‘tkazmaydi — avval \`READY_TO_SUBMIT\` holatiga o‘tkazib, to‘liq preview hamda \`✅ Tasdiqlash (Moderatsiyaga yuborish)\`, \`✏️ Tahrirlash\` va \`❌ Bekor qilish\` tugmalarini ko‘rsatadi. Botda \`pay_listing_balance:<code>\`, \`confirm_submit_listing:<code>\`, \`edit_ready_listing:<code>\`, \`cancel_ready_listing:<code>\` callback handlerlari, \`sendPaidListingConfirmPreview\` va \`notifyTenantAdminPendingModeration\` qo‘shildi. WebApp’da \`POST /api/v1/webapp/:slug/listings/:listingId/pay-balance\` va \`POST /api/v1/webapp/:slug/listings/:listingId/submit\`, balans yetarli bo‘lganda \`Balansdan to‘lash\` asosiy tugmasi, \`PaymentExperience\` muvaffaqiyat ekranida va \`Mening e’lonlarim\` bo‘limida \`Tasdiqlash (Moderatsiyaga yuborish)\` tugmasi hamda tasdiqlash preview modali joriy etildi. \`drizzle/0004_ready_to_submit.sql\` idempotent migratsiyasi va Super Admin status filtri yangilandi.
27. **WebApp Marketplace Premium UI/UX Transformation (v2.24.0)**: Backend, DB, auth, \`READY_TO_SUBMIT\` va to‘lov biznes-mantiqlariga tegmasdan \`src/index.css\` ga \`--wa-*\` Dark/Light tokenlari (\`#070B14\`/\`#0F172A\`/\`#111C30\`/\`#172338\` va \`#F4F6FA\`/\`#FFFFFF\`), 3 ta yangi modulli komponent (\`src/components/webapp/MediaLightbox.tsx\`, \`src/components/webapp/MarketplaceCards.tsx\`, \`src/components/webapp/ListingEditorComponents.tsx\`), yangilangan drag-and-drop \`ImageUploader.tsx\` (progress bar, \`0/8\`, GIF badge, Asosiy rasm, touch-friendly o‘chirish, lightbox; backend JPG/PNG/WebP/GIF va 5 MB / 8 fayl limitlari o‘zgartirilmadi) hamda \`WebAppMarketplace.tsx\` dagi barcha 6 tab (Bozor, Yangi e’lon, Mening, Balans, Adminlar, Narxlar) va glassmorphic bottom navigation to‘liq yangilandi.
28. **WebApp Media Preview Repair + Complete Exchange (\`Obmen\`) Implementation (v2.25.0)**: Shared \`src/lib/media-url.ts\` (URL normallashtirish, mixed-content/double-prefix/unsafe scheme himoyasi, HMAC-safe retry) va \`src/lib/exchange.ts\` (kanonik \`exchangeAllowed\`/\`exchangeOnly\` invariantlari) yaratildi. \`ImageWithFallback\`, \`MediaLightbox\`, \`ImageUploader\` (\`useStableLocalMediaPreviews\`, darhol local preview, retry, \`AbortController\` + deleted-ID race guard, kanonik \`imageIds\` reorder) va \`src/routes/media.ts\` (\`imageIds\`/\`orderedIds\` mosligi, \`Cross-Origin-Resource-Policy: cross-origin\`) ta’mirlandi. \`src/routes/webapp.ts\` da \`GET /webapp/:slug/listings\` SQL \`WHERE\` + \`ilike\` + \`page/limit/total/hasMore\` paginatsiyaga o‘tkazildi, \`POST\`/\`PUT\` va \`client-admin.ts\` da qat’iy obmen invariant validatsiyasi qo‘shildi, \`POST\`/\`PUT\`/\`pay-balance\` javoblari signed image URL lar bilan to‘ldirildi. \`WebAppMarketplace.tsx\`, \`MarketplaceCards.tsx\` va \`ListingEditorComponents.tsx\` da \`AbortController\` + sequence guard, \`Yana yuklash\`/\`Filtrlarni tozalash\`, edit modalda \`Faqat obmen\` hamda barcha kartalarda/modallarda aniq \`Faqat obmen\` / \`Obmen mumkin\` badgelari ulandi.
29. **Universal WebApp Media Preview, Upload va Lightbox ta’miri (v2.26.0)**: Android/iOS Telegram WebView va Desktop brauzerlarida \`URL.createObjectURL\` asosidagi broken-image muammosini bartaraf etish uchun \`ImageUploader.tsx\` to‘liq \`FileReader.readAsDataURL(file)\` (\`useLocalMediaPreviewController\`) ga o‘tkazildi. \`src/lib/media-url.ts\` faqat xavfsiz raster \`data:image/(jpeg|jpg|png|webp|gif|avif|heic|heif);base64,...\` URI larni ruxsat etadigan qilib yangilandi (\`data:image/svg+xml\`, \`data:text/html\`, \`javascript:\`, \`vbscript:\`, \`file:\` qat’iy bloklangan), bo‘sh \`file.type\` uchun kengaytma bo‘yicha MIME aniqlash va log truncation qo‘shildi. GIF animatsiyasi Canvas’siz 100% saqlanadi; HEIC/HEIF/AVIF faqat brauzer haqiqiy dekod qila olsa real JPEG \`File\` ga o‘giriladi. \`ServerImageUploader\` yuklash tugagandan keyin ham \`localPreview\` ni saqlaydi (\`src={localPreview || item.url}\`), pre-upload ID diff / \`body.uploaded[0]\` bilan aniq moslaydi va hamma joyda \`ImageWithFallback\` ishlatadi. \`src/routes/media.ts\` ga \`GET /api/v1/media/:imageId\` aliasi, magic-bytes → DB mimeType → filename extension tartibi, \`Content-Disposition: inline\` va public ACTIVE uchun \`immutable\` cache qo‘shildi. \`ImageWithFallback\` diagnostik \`console.error\`, \`Rasmni ko‘rsatib bo‘lmadi\` va \`Qayta yuklash\` tugmasi bilan kuchaytirildi; \`MediaLightbox\` da rasmga bosish modalni yopmaydigan qilindi.
30. **Universal Telegram Media Storage — Private Channel Bridge + Bot API \`file_id\` + PostgreSQL BYTEA (v2.27.0)**: Super Admin uchun \`platform.media_storage_channel_id\` sozlamasi (faqat PostgreSQL \`system_settings\`, \`.env\` emas, \`Media saqlash kanali ID (Private Channel)\`, placeholder \`-1001234567890\`), \`media_assets\` (UUID PK, tenant/bot/uploader FKs, \`telegram_file_id\`, \`sha256_hash\`, \`data BYTEA\`, partial unique dedup indekslari), \`drizzle/0005_universal_media_storage.sql\` + \`.down.sql\`, yagona \`MediaService\` (\`src/lib/media-service.ts\`), Bot \`photo\` (\`pickLargestTelegramPhoto\`) + GIF \`animation\` ingest, rate-limited \`POST /api/v1/webapp/:slug/media/upload\` Private Channel Bridge (WebP \`sendDocument\` fallback, aniq \`503\` xatosi: \`Media saqlash kanali sozlanmagan yoki bot kanalda admin emas\`), \`GET\`/\`HEAD /api/v1/media/:id\` (UUID + legacy integer + \`inFlightHealMap\` self-healing) hamda WebApp fon yuklash + \`mediaIds\` JSON yuborish amalga oshirildi.
31. **Light Mode WebApp UI Fixes + Centralized Media Storage Bot Token (v2.28.0)**: \`MarketplaceCategoryFilter\` mobil 320–430px da \`flex-wrap\` bilan qirqilishsiz ko‘rinadigan qilindi, hero banner overlay \`bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-slate-950/20\` ga kuchaytirildi, rasmsiz \`BUY\` kartasi \`h-28 sm:h-32\` ga ixchamlashtirildi. PostgreSQL \`system_settings\` ga AES-256-GCM shifrlangan \`platform.media_storage_bot_token\` (\`drizzle/0006_media_storage_bot_token.sql\` + \`.down.sql\`), Super Admin password/toggle/clear UI, \`DELETE /api/v1/super-admin/settings/platform.media_storage_bot_token\`, yagona token invariantli \`getMediaStorageBotToken\` va legacy egasi-tenant 1-marta fallbackli \`healMediaBinaryWithTokenFallback\` qo‘shildi.
32. **Android Telegram WebView \`NotReadableError\` preview/upload ajratilishi (v2.28.1)**: \`ImageUploader.tsx\` da \`arrayBuffer\` va \`FileReader.readAsDataURL\` xatolari alohida \`try/catch\` ga olindi; preview o‘qish yiqilsa ham asl \`File\` saqlanadi, \`ImageWithFallback\` chiqadi va \`FormData\` yuklash (\`/media/upload\`) to‘xtatilmaydi. \`UNIVERSAL_IMAGE_ACCEPT\` \`image/jpeg,image/png,image/webp,image/gif\` ga toraytirildi, HTTP \`400\`/\`413\`/\`415\`/\`503\` uchun aniq o‘zbekcha \`formatMediaUploadHttpError\` va \`Qayta\` tugmasi qo‘shildi, \`revokeIfBlobUrl\` bilan \`blob:\` tozalash kiritildi. \`WebAppMarketplace.tsx\` da \`localPreview || url\` zaxira ko‘rsatish va serverga allaqachon yuklangan \`serverMediaId\` elementlarini client MIME guarddan o‘tkazish yoqildi (server kontraktlari va \`src/lib/media-url.ts\` xavfsizlik qoidalari o‘zgartirilmadi).
33. **WebApp «Mening e’lonlarim» qayta loyihalash va Bozor Light/Dark dual-banner UI (v2.29.0)**: \`public/assets/webapp/banner-light.webp\` (28 KB) va \`banner-dark.webp\` (32 KB) CSS \`:root\`/\`.dark\` \`--wa-banner-image\` orqali ulandi, \`src/index.css\` da to‘liq \`--wa-status-*\`, \`--wa-type-*\`, \`--wa-chip-*\`, \`--wa-placeholder-*\`, \`--wa-nav-*\`, \`--wa-btn-*\` tokenlari qo‘shildi. \`webapp-tokens.ts\`, \`WebAppHelpButton.tsx\` va \`MyListingCard.tsx\` (uploader yo‘q, cover 16:10 / BUY placeholder, >=44px tugmalar) yaratildi; filtr chiplari bitta snap-scroll qatorda guruhlandi, fade-scroll holat tablari va kuchaytirilgan Bottom Nav faol indikatori qo‘shildi.
34. **Google Stitch v3 Sports-Fintech WebApp UI/UX integratsiyasi (v2.30.0)**: Stitch \`Mobile UI UX Design\` loyihasining 14 ta Light/Dark \`v3\` ekrani va \`DESIGN.md\` tokenlari API/DB/auth/upload/obmen mantiqlariga tegmasdan \`src/index.css\`, \`MarketplaceCards.tsx\`, \`MyListingCard.tsx\`, \`ListingEditorComponents.tsx\`, \`PaymentExperience.tsx\` va \`WebAppMarketplace.tsx\` ga to‘liq integratsiya qilindi (4 tabli glass bottom nav, header kalkulyator tugmasi, \`MarketplaceCardSkeleton\`, Indigo \`BUY\` kartasi, 3-bosqichli \`Yangi e’lon\` stepperi, 3D Royal Indigo to‘lov kartasi, Emerald gradient \`Balans\` hero, initials avatarli \`Garant\` kartalari).
35. **Google Stitch v3 1:1 WebApp \`max-w-md\` Shell va ekranlar moslashtiruvi (v2.31.0)**: Desktop va mobilda 1:1 ko‘rinish uchun \`max-w-7xl\` ko‘p ustunli layout olib tashlanib yagona \`max-w-md mx-auto\` shell, \`.wa-hero-v3\` gradient hero, \`.wa-search-input\`, kontekstual per-screen sticky glass headerlar, vertikal \`ListingTypeSelector\`, barcha kengliklarda ko‘rinadigan 4-tab bottom nav (\`wa-brand-soft\` aktiv kapsula) va legacy \`UZ | RU | EN\` / \`bg-blue-700\` dan tozalangan \`PaymentExperience.tsx\` joriy etildi; vaqtinchalik \`.stitch_tmp/\` o‘chirildi.
36. **3-tugmali Mobil E’lon Kartasi, \`Wa*\` primitive’lar va zich frosted UI (v2.32.0)**: \`src/components/webapp/wa-primitives.tsx\` (\`WaCard\`, \`WaButton\`, \`WaChip\`, \`WaStatusPill\`), \`0.95\` zich frosted header/nav, sof Emerald hero karta, \`40ms\` stagger, \`scale(0.97)\`, tugma \`sheen\` effekti, \`status-pulse\` hamda har bir \`Bozor\` kartasi va detal modalida doimiy 3 ta tugma (\`Sotuvchiga yozish\`, \`Garantga yozish\`, \`E’lon berish\`) + sibling \`?\` yordam tugmalari joriy etildi.
37. **Bepul tarif (0 so‘m) to‘lovsiz oqimi va yaltiroq \`Bepul\` dizayni (v2.33.0)**: \`isFreeFee\`/\`formatFeeUzs\` (\`src/lib/format.ts\`), \`WaFreeBadge\` va \`.wa-free-card\`/\`.wa-free-badge\` (\`src/index.css\`), backend (\`webapp.ts\`) va bot (\`telegram-bot-engine.ts\`) da \`feeUzs <= 0\` bo‘lganda to‘lov buyurtmasi yaratmasdan va balansdan yechmasdan \`READY_TO_SUBMIT\` ga o‘tkazish, WebApp va Admin panellarida hamma joyda \`Bepul\` ko‘rsatish joriy etildi.
38. **Tasdiqlash modali qayta dizayni va \`WaFreeBadge\` kesilish tuzatishi (v2.33.1)**: Android WebView skrinshotida \`WaFreeBadge\` \`BE\` ga qisilib qolgan xatolik (\`shrink-0 flex-none min-w-fit\`) tuzatildi; \`Modal\` (\`src/components/ui.tsx\`) mobil uchun \`rounded-[20px]\` va ixcham padding bilan yangilandi; \`confirmListing\` modali (\`WebAppMarketplace.tsx\`) toza bir qatorli sarlavha, \`WaStatusPill\` + kod satri, to‘liq \`WaFreeBadge\` banneri, \`Asosiy\` belgili rasmlar, \`--wa-*\` tokenli xulosa kartasi (\`WaChip\`) va bitta qatorli \`WaButton\` tugmalarga (\`Bepul joylashtirish\` / \`Tasdiqlab yuborish\`, \`Tahrirlash\`, \`Bekor qilish\`) o‘tkazildi; \`MyListingCard\` tasdiqlash tugmasi qisqa bir qatorli qilindi.
39. **Bozor «Sotib olish» (\`BUY\`) kartasi o‘zbekcha matnlari, qidiruv va sarlavha validatsiyasi (v2.34.0)**: \`src/lib/listing-validation.ts\` (o‘zbekcha lotin, kirill, raqam, bo‘shliq, asosiy tinish belgilari, min 4 belgi va kamida 2 harf) yaratilib client (\`WebAppMarketplace.tsx\`) va server (\`src/routes/webapp.ts\` \`POST\`/\`PUT\`) ga ulandi. \`BUY\` kartasida (\`MarketplaceCards.tsx\` va detal modali) \`Rasm mavjud emas\`, \`Narx:\`, \`Platforma\`, \`Ayirboshlash mumkin\`, keng bir qatorli \`Sotib oluvchiga yozish\` va \`Garant bilan bog‘lanish\` joriy etilib, \`E’lon berish\` tugmasi karta ichidan chiqarildi; \`Bozor\` hero tugmasi \`Yangi e’lon berish\` (to‘liq kenglik) va qidiruv placeholderi \`O‘yinchi ID yoki kod...\` ga yangilandi. \`Sotish\`/\`Obmen\` kartalari, narx formati, ID, balans va navigatsiya o‘zgartirilmadi.
40. **Stitch «Zafar Bot — Bozor» dizayni integratsiyasi (v2.35.0)**: Mint-tinted Light (\`#f6fbf5\` / \`#005d42\` / \`#4b41e1\`) va Dark (\`#101412\` / \`#7bd8b1\` / \`#c3c0ff\`) tokenlar (\`src/index.css\`), \`.wa-shell\` bilan chegaralangan Stitch shriftlari (\`Wix Madefor Display\`, \`Radio Canada Big\`, \`Red Hat Mono\` — \`index.html\`), \`24px\` karta / \`16px\` tugma radiuslari (\`wa-primitives.tsx\`), rasmsiz \`BUY\` kartasi (\`.wa-price-box\`, bosiladigan nusxalanuvchi ID, \`PLATFORMA\`, \`Ayirboshlash mumkin\`, \`Sotib oluvchiga yozish\` → \`E’lon berish\` → \`Garant bilan bog‘lanish\`), yangilangan \`SELL\` kartasi (16:10 rasm tepada + \`.wa-price-box\` + 3 tugma), hero o‘rniga pulsatsiyalanuvchi \`Faol e’lonlar (N)\` bo‘lim satri va aylanuvchi \`Yangilash\` tugmasi, hamda qattiq (solid) sticky header va bottom nav joriy etildi (\`WebAppMarketplace.tsx\`, \`MarketplaceCards.tsx\`, \`webapp-tokens.ts\`). Backend API, DB, auth, qidiruv/filtrlar va \`validateListingTitle\` o‘zgartirilmadi; vaqtinchalik \`.stitch_tmp/\` o‘chirildi.
41. **Stitch «Zafar Bot — Bozor» 1:1 animatsiya, \`WebAppHelpButton\` va 360px auditi (v2.35.1)**: \`src/index.css\` ga \`wa-anim-float\`, \`wa-anim-nudge\` va \`wa-anim-shimmer\` (\`prefers-reduced-motion\` himoyasi bilan) qo‘shildi; \`MarketplaceCards.tsx\` da asosiy CTA shimmer, \`Repeat\` ikon nudge, footer \`?\` tugmasi \`h-11 w-11\` va 360px da \`Garant bilan bog‘lanish\` kesilmasligi uchun \`px-2.5 text-[13px]\` berildi; \`WebAppMarketplace.tsx\` header brend ikonkasi \`w-10 h-10 wa-anim-float\`, balans pill \`px-3 py-1.5\` va mavzu tugmasi kalkulyator tugmasi bilan birxillashtirildi; \`WebAppHelpButton.tsx\` va \`WaChip\` to‘liq \`--wa-*\` tokenlariga o‘tkazildi.
42. **Pastki navigatsiyaga markaziy \`+\` (\`E’lon\`) tugmasi qo‘shildi va konteynerga tekislandi (v2.35.2–v2.35.3)**: \`MarketplaceBottomNavigation\` (\`src/components/webapp/MarketplaceCards.tsx\`) va \`WebAppMarketplace.tsx\` endi 5-tab (\`Bozor\`, \`Mening\`, markaziy \`+\` \`E’lon\`, \`Balans\`, \`Garant\`) ko‘rinishida ishlaydi; real Android skrinshotidagi chiqib qolgan dumaloq tugma o‘rniga barcha tablar bilan bir xil balandlik va \`16px\` radiusli \`wa-brand-pill\` tugma qo‘yildi.`,
    },
    {
      id: 'qarorlar-tarixi',
      order: 11,
      title: '11. Qarorlar tarixi (ADR)',
      shortTitle: 'Qarorlar tarixi',
      category: 'TARIX',
      summary: 'Qabul qilingan muhim texnik, arxitekturaviy va biznes qarorlari hamda ularning sabablari.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['AGENTS.md', 'src/db/schema.ts', 'src/lib/config-store.ts', 'src/lib/ai-assistant.ts'],
      tags: ['adr', 'decisions', 'architecture'],
      contentMarkdown: `# 11. Qarorlar tarixi (Architecture Decision Records)

- **ADR-001 — Bitta markaziy backend, ko‘plab botlar**: Har bir mijozga alohida server ko‘tarmasdan, \`tenant_id\` izolyatsiyasi bilan bitta backend orqali barcha botlarni boshqarish (masshtablash va texnik xizmat qulayligi).
- **ADR-002 — Cloud SQL PostgreSQL + Drizzle ORM**: Moliyaviy ledger, multi-tenant bog‘lanishlar va konfiguratsiya versiyalari uchun qat’iy relyatsion yaxlitlik (ACID).
- **ADR-003 — DB-Driven Configuration (No \`.env\` business secrets)**: \`BOT_TOKEN\`, Hamyon API, Gemini API kaliti va biznes parametrlari \`.env\` ga emas, AES-256-GCM bilan shifrlangan holda PostgreSQL ga saqlanadi. \`.env\` da faqat infratuzilma bootstrap parametrlari qoladi.
- **ADR-004 — Soxta AI va soxta to‘lov tasdiqlash taqiqi**: Kalit kiritilmagan bo‘lsa Hamyon \`REVIEW_REQUIRED\` qaytaradi, AI esa ochiq \`NOT_CONFIGURED\` xabarini ko‘rsatadi. Statik \`Qisqa ma’lumot\` interaktiv AI dan alohida yorliq bilan ajratiladi.
- **ADR-005 — Memory-only Access JWT + Partitioned Refresh Cookie**: XSS dan himoya va AI Studio iframe muhitida ishonchli sessiya saqlash uchun \`SameSite=None; Secure; Partitioned; HttpOnly\`.
- **ADR-006 — Super Admin vs Client Admin vizual ajratish**: Super Admin (Obsidian/Indigo) va Client Admin (Emerald) rang tizimlari adashib ketishni oldini olish uchun ajratildi.
- **ADR-007 — AI Latency uchun SSE Streaming + \`thinking_level: minimal\`**: Oldingi 4–5 daqiqalik kutishlarni bartaraf etish uchun streaming va qisqa prompt joriy qilindi.
- **ADR-008 — Doimiy Project Knowledge Center + \`AGENTS.md\`**: Loyiha xotirasi faqat Super Admin uchun yopiq, real koddan skanerlanadi va har bir o‘zgarishda yangilanishi majburiy.
- **ADR-009 — WebApp faqat Telegram Menu Button orqali ochiladi**: Bot xabarlaridagi barcha inline \`web_app\` tugmalari olib tashlandi; barcha \`setChatMenuButton\` chaqiruvlari markazlashtirilgan \`TelegramMenuButtonService\` orqali webhook holatidan mustaqil boshqariladi.
- **ADR-010 — Chat-first bot va qat’iy User WebApp / Admin login ajratilishi**: Bot barcha amallarni WebApp’siz chat ichida bajaradi; WebApp’da \`/login\` ga redirect yoki \`←\` tugma bo‘lmaydi.
- **ADR-011 — Zero-dependency multipart + PostgreSQL BYTEA media saqlash**: Tashqi \`multer\`/S3 qaramliksiz haqiqiy rasmlar \`listing_images.image_data BYTEA\` ga yoziladi, private rasmlar qisqa muddatli HMAC token (\`?exp=...&sig=...\`) orqali uzatiladi.
- **ADR-016 — «E’lon tayyor!» uchun yagona \`web_app\` to‘lov tugmasi (ADR-009 ga tor istisno)**: Umumiy inline \`web_app\` taqiqi saqlanadi; faqat «E’lon tayyor!» bosqichidagi \`💳 To'lov qilish\` tugmasi o‘z tenantining User WebApp sahifasini dinamik platform URL (\`platform.frontend_public_url\` → \`platform.webapp_domain\`) bilan ochadi.
- **ADR-017 — Direct WebApp to‘lov oqimi va dublikat buyurtma himoyasi (v2.10.0)**: Bot «E’lon tayyor!» bosqichida oldindan Hamyon \`/payment/create\` chaqirmaydi; faqat mavjud faol \`orderId\` ni URL ga biriktirib \`?tab=payment\` ga yo‘naltiradi. WebApp autentifikatsiyadan so‘ng \`ensure-listing-order\` orqali faol, \`PAID\`, \`CANCEL_REQUESTED\` yoki \`RECONCILIATION_REQUIRED\` orderlarni qayta ishlatadi, \`DRAFT\` e’lonni \`PENDING_PAYMENT\` ga o‘tkazadi va barcha to‘lov qarorlarini serverda qabul qiladi.
- **ADR-018 — Global Hamyon API → Per-Tenant Hamyon API migratsiyasi (v2.11.0)**: \`HAMYON_API endilikda global konfiguratsiyadan foydalanmaydi. Har bir tenant mustaqil Hamyon API sozlamasiga ega. Global konfiguratsiyaga fallback taqiqlanadi.\` Global yozuv o‘chirilmasdan \`is_enabled = false\` holatiga o‘tkaziladi; \`shopKey\` AES-256-GCM bilan shifrlanib faqat backendda decrypt qilinadi; karta rekvizitlari uchun yagona manba shu tenantning \`HAMYON_API\` metadata’si.
- **ADR-019 — Telegram kanal e’lonlari uchun yagona Premium HTML shablon va \`<tg-emoji>\` fallback (v2.12.0)**: Preview va publish aynan bitta \`buildTelegramListingHtml\` builderidan foydalanadi. Ikki \`<blockquote>\`, qat’iy HTML escape, 1024 ko‘rinadigan belgili caption chegarasi va noto‘g‘ri custom emoji ID kelganda oddiy emojiga avtomatik fallback. Ixtiyoriy Custom Emoji ID lar mavjud \`global_templates\` jadvalida DB migratsiyasisiz saqlanadi.
- **ADR-020 — \`SELL\` va \`BUY\` e’lonlarini alohida FSM, HTML format, API va admin filtrlariga ajratish (v2.14.0)**: Yangi jadval ochmasdan mavjud \`listings\` jadvali qayta ishlatiladi (\`BUY\` da \`priceUzs\` = UZS budjet, \`description\` = majburiy talab, \`exchangeOnly = false\`). \`BUY\` e’lonlarida hech qayerda rasm so‘ralmaydi/yuborilmaydi; \`SELL\` oqimi o‘zgarmaydi. \`drizzle/0003_buy_sell_indexes.sql\` kompozit indeks qo‘shadi; Super Admin’ga \`GET /api/v1/super-admin/listings\` va \`/super-admin/listings\` ko‘rinishi qo‘shildi.
- **ADR-021 — WebApp White-Label to‘lov oqimi va Standalone Payment Mode (v2.15.0)**: Foydalanuvchiga ko‘rinadigan WebApp to‘lov UI dan texnik/provayder nomlari (\`Hamyon\`, \`API\`, \`Provider\`, \`Payment ID\`, \`providerTxId\`, \`Anti-collision\`, xom xatolar) yashirilib, \`Buyurtma № {orderCode}\` va \`Uzcard\`/\`Humo\`/\`BANK KARTASI\` ishlatiladi. To‘lov usuli tanlash olib tashlanib yagona \`To‘lov qilish\` oqimi qoldi; bot deep-linklari faqat UI-rejim belgisi sifatida navigatsiyasiz Standalone Payment Mode’ni yoqadi (server auth va ownership tekshiruvlari o‘zgarmadi).
- **ADR-022 — Telegram bot balans to‘ldirish to‘lov buyurtmasi White-Label HTML UI va tor \`web_app\` kengaytmasi (v2.16.0)**: ADR-016 dagi tor \`web_app\` istisnosi \`BALANCE_TOPUP\` / to‘lov buyurtmasi xabaridagi bitta \`💳 To‘lov qilish\` tugmasiga ham kengaytirildi (\`/webapp/<slug>?tab=payment&orderId=<id>[&listingId=<id>]\`). Xabar \`orderCode\`, \`formatUzs(order.uniqueAmountUzs)\` va real \`expiresAt\` (\`Asia/Tashkent\`) bilan yuboriladi; \`Hamyon\`, \`Payment ID\`, karta va provayder tafsilotlari chatda ko‘rsatilmaydi; \`❌ Bekor qilish\` (\`pay:cancel:<order.id>\`) ownership, terminal guard va \`checkOrderStatus\` bilan ishlaydi.
- **ADR-023 — Asosiy menyudagi \`📁 Elonlarim\` reply-keyboard tugmasi WebApp’ga o‘tkazildi (v2.17.0)**: \`buildMainReplyKeyboard\` orqali \`📁 Elonlarim\` tugmasi HTTPS platform URL mavjud bo‘lganda \`web_app: { url: '<baseUrl>/webapp/<slug>?tab=my_listings' }\` bo‘lib chiqadi (\`WebAppMarketplace.tsx\` da \`my_listings\` → \`mine\` aliasi). URL yo‘q/noto‘g‘ri bo‘lsa Telegram 400 xatosidan qochish uchun oddiy matn tugmasi va eski chat/callback handler fallback saqlanadi.
- **ADR-024 — Kanal postlari uchun URL-only inline tugmalar, \`sendMediaGroup\` follow-up va \`/start\` deep-linklar (v2.18.0)**: Kanal postlarida \`web_app\` ishlamagani uchun \`buildChannelListingInlineKeyboard\` faqat \`url\` tugmalaridan foydalanadi. 2–8 rasmli albomlardan keyin \`reply_to_message_id\` bilan qisqa follow-up xabar yuboriladi. Bot \`/start\` da \`new_listing\`, \`listing_<code>\` (tenant-scoped, \`ACTIVE\`) va \`garant_<code>\` qayta ishlanadi.
- **ADR-025 — \`SOLD\` holatida Telegram kanal postini avtomatik \`✅ #SOTILDI\` ga yangilash (v2.19.0)**: \`markChannelListingAsSold\` Client Admin \`POST /listings/:id/status\` va WebApp \`POST /webapp/:slug/listings/:listingId/sold\` endpointlarida DB yangilangandan keyin chaqiriladi. Rasmli postda \`editMessageCaption\`, matnlida \`editMessageText\`; faqat \`➕ E’lon berish\` tugmasi qoladi; xatolik bo‘lsa log yoziladi va ixtiyoriy \`deleteSoldFromChannel\` fallback ishlaydi.
- **ADR-026 — \`✅ #SOTILDI\` post ostida \`🛍 Boshqa e'lonlar\` Direct Link Mini App tugmasi (v2.20.0)**: \`buildChannelSoldInlineKeyboard\` 2-qatorli tuzilishga o‘tkazildi — 1-qator \`🛍 Boshqa e'lonlar\` (\`https://t.me/<bot>/<shortName>\`, default \`market\`), 2-qator \`➕ E’lon berish\`. \`botUsername\` dan \`@\` olib tashlanadi va \`miniAppShortName\` validatsiyadan o‘tadi.
- **ADR-027 — Faol kanal e’lonlari ostida ham \`🛍 Boshqa e'lonlar\` Direct Link Mini App tugmasi (v2.21.0)**: \`buildChannelListingInlineKeyboard\` 3-qatorli tuzilishga o‘tkazildi — 1-qator \`💬 Sotuvchiga yozish\` | \`🛡 Garant orqali\`, 2-qator \`🛍 Boshqa e'lonlar\` (\`https://t.me/<bot>/<shortName>\`, default \`market\`), 3-qator \`➕ E’lon berish\`.
- **ADR-028 — Client Admin Dashboard SaaS Design System va theme-aware Recharts tooltip (v2.22.0)**: API/DB/biznes-mantiqqa tegmasdan \`--ca-*\` tokenlar, modulli \`ClientAdminDashboard.tsx\`, \`DashboardChartTooltip\` (Light/Dark), yumshoq BarChart cursor, markaziy \`Jami\` DonutChart, xavfsiz to‘lov status pillari, sticky desktop sidebar va ARIA mobil drawer joriy etildi.
- **ADR-029 — To‘lovdan keyin majburiy \`READY_TO_SUBMIT\` tasdiqlash bosqichi va balansdan bir bosishda to‘lash (v2.23.0)**: Hamyon API callback va balansdan to‘lov e’lonni to‘g‘ridan-to‘g‘ri \`PENDING_MODERATION\` ga yubormaydi; \`READY_TO_SUBMIT\` holati oraliq tasdiqlash bosqichi sifatida kiritildi (\`listings.status\` TEXT bo‘lgani uchun enum migratsiya shart emas, \`drizzle/0004_ready_to_submit.sql\` indekslar va ustun izohini yangilaydi). Balansdan yechish DB tranzaksiya va \`SELECT ... FOR UPDATE\` (ham \`listings\`, ham \`balances\`) bilan himoyalangan; moderatsiyaga yuborishdan oldin \`READY_TO_SUBMIT\` + haqiqiy to‘lov (\`PAID\` order, \`LISTING_FEE\` ledger yoki \`feeUzs <= 0\`) serverda tekshiriladi.
- **ADR-030 — WebApp Marketplace Premium UI/UX va modulli komponentlar arxitekturasi (v2.24.0)**: Faqat frontend UI/UX doirasida \`src/index.css\` dagi \`--wa-*\` Dark/Light tokenlari va \`src/components/webapp/*\` modullari joriy etildi. Backend route, DB sxema, Telegram \`initData\` auth, \`READY_TO_SUBMIT\` oqimi va balansdan to‘lash mantiqlari o‘zgartirilmadi. Backend (\`src/lib/image-storage.ts\`) faqat JPG/PNG/WebP/GIF (max 8 ta, 5 MB) qabul qilgani uchun yuklash inputlariga video MIME qo‘shilmadi; \`MediaLightbox\` esa video URL uzatilganda ham ijro eta oladi.
- **ADR-031 — Yagona media URL / blob lifecycle va kanonik \`Obmen\` invariantlari (v2.25.0)**: Broken image sabablari (reorder API \`orderedIds\` vs \`imageIds\` nomuvofiqligi, uch karra \`URL.createObjectURL\` qayta yaratish, \`ImageWithFallback\` eski failure holati reset qilinmasligi va create/pay-balance javoblarida rasmlar yo‘qligi) ildizidan tuzatildi; \`src/lib/media-url.ts\` va \`useStableLocalMediaPreviews\` joriy etildi. Mavjud \`exchange_allowed\` va \`exchange_only\` DB ustunlari sxema migratsiyasisiz saqlanib, \`src/lib/exchange.ts\` orqali \`exchangeOnly=true => exchangeAllowed=true\`, \`exchangeAllowed=false => exchangeOnly=false\` va \`BUY => exchangeOnly=false\` invariantlari UI, API (\`webapp.ts\`, \`client-admin.ts\`) va SQL filtrlarida yagona tarzda majburlanadigan qilindi.
- **ADR-032 — Universal \`FileReader.readAsDataURL\` local preview, \`localPreview\` retention va \`GET /api/v1/media/:id\` (v2.26.0)**: Android/iOS Telegram WebView muhitida \`URL.createObjectURL\` tez-tez \`<img>\` \`onError\` qaytarishi va oldingi \`normalizeMediaUrl\` barcha \`data:\` URI larni bloklagani sababli local preview to‘liq \`FileReader.readAsDataURL\` + 16-bayt magic-bytes tekshiruviga o‘tkazildi. \`src/lib/media-url.ts\` faqat xavfsiz raster base64 \`data:image/*\` ni ruxsat etadi (SVG/HTML/JS qat’iy bloklangan). Serverga yuklash muvaffaqiyatli tugaganda ham \`localPreview\` o‘chirilmaydi (faqat delete/reset/unmount), GIF fayllar hech qachon Canvas bilan o‘girilmaydi, HEIC/HEIF/AVIF esa MIME spoofing’siz faqat real dekod ishlaganda JPEG \`File\` ga o‘giriladi. Backend \`listing_images\` yozuvlari o‘zgarmas (append/delete-only) bo‘lgani uchun ochiq \`ACTIVE\` rasmlarga \`Cache-Control: public, max-age=31536000, immutable\` va \`Content-Disposition: inline\` qo‘llaniladi.
- **ADR-033 — Universal Telegram Media Storage: Private Channel Bridge + Bot API \`file_id\` + PostgreSQL \`media_assets BYTEA\` (v2.27.0)**: Mavjud \`listing_images.listing_id\` \`NOT NULL\` bo‘lgani uchun e’lon yaratishdan oldingi WebApp media yuklashlarni va Bot photo/GIF fayllarni yagona arxitekturaga birlashtirish maqsadida \`media_assets\` (UUID PK, tenant/bot/uploader FKs, \`telegram_file_id\`, \`telegram_file_unique_id\`, \`sha256_hash\`, \`data BYTEA\`) jadvali va yagona \`MediaService\` (\`src/lib/media-service.ts\`) kiritildi. Telegram Private Channel faqat vaqtinchalik transport va \`file_id\` manbai (\`platform.media_storage_channel_id\` faqat PostgreSQL \`system_settings\` da, \`.env\` emas). Permanent binary ombor PostgreSQL bo‘lgani uchun \`/api/v1/media/<uuid>\` hech qachon Telegram URL muddati tugashiga bog‘lanib qolmaydi; DB \`data\` bo‘sh bo‘lganda \`inFlightHealMap\` bilan deduplikatsiyalangan self-healing bajariladi.
- **ADR-034 — Markazlashtirilgan Media Storage Bot Token (\`platform.media_storage_bot_token\`) va yagona token invariantlari (v2.28.0)**: Har bir tenant botini private storage kanalga admin qilib qo‘shish o‘rniga AES-256-GCM shifrlangan \`platform.media_storage_bot_token\` (\`system_settings\`, \`.env\` emas) kiritildi; API hech qachon plaintext/hint qaytarmaydi. Upload boshida token bir marta aniqlanib (\`platform\` → \`tenant\` fallback) barcha \`send*\`/\`getFile\`/\`downloadFile\` bosqichlarida almashtirilmaydi; self-healing esa Storage Bot → egasi bo‘lgan tenant bot tokeni (1 marta) tartibida ishlaydi.
- **ADR-035 — Light/Dark alohida banner va «Mening e’lonlarim» kartasi dizayn tizimi (v2.29.0)**: Bozor Light rejimida matn kontrastini saqlash va ikkala rasmni birdan yuklamaslik uchun \`banner-light.webp\` (28 KB) va \`banner-dark.webp\` (32 KB) CSS \`:root\`/\`.dark\` \`--wa-banner-image\` + \`--wa-banner-overlay\` orqali almashtiriladi. «Mening e’lonlarim» alohida \`MyListingCard.tsx\` ga ajratildi (uploader faqat Tahrirlash modalida), barcha ranglar \`--wa-*\` tokenlariga markazlashtirildi va admin JWT talab qilmaydigan \`WebAppHelpButton\` (\`?\`) qo‘shildi.
- **ADR-036 — Google Stitch v3 Sports-Fintech WebApp UI/UX integratsiyasi (v2.30.0)**: Telegram User WebApp frontend ko‘rinishi backend API, DB sxema, \`initData\` auth, \`READY_TO_SUBMIT\`, to‘lov/polling/taymer, \`ImageUploader\` va \`exchange.ts\` ga tegmasdan Stitch v3 \`Mobile UI UX Design\` tokenlari va layoutiga o‘tkazildi; mobil pastki navigatsiya 4 tab (\`Bozor\`, \`Mening\`, \`Balans\`, \`Garant\`) ga ixchamlashtirildi (\`Yangi e’lon\` va \`Narxlar\` 1 bosishda ochiladi), API kaliti loyihaga kiritilmadi.
- **ADR-037 — Stitch v3 \`max-w-md\` 1:1 Shell, kontekstual headerlar va to‘lov UI tozalash (v2.31.0)**: Desktop va mobilda dizayn farqini keltirib chiqargan \`max-w-7xl\` layout, og‘ir banner foni, umumiy header, \`md:hidden\` bottom nav va \`PaymentExperience\` dagi legacy \`UZ | RU | EN\` / \`bg-blue-700\` bloklari bartaraf etildi. Butun WebApp yagona \`max-w-md mx-auto\` Stitch v3 shelliga, \`.wa-hero-v3\` gradient kartaga, vertikal \`ListingTypeSelector\` ga va to‘liq Stitch tokenli \`PaymentExperience\` ga o‘tkazildi; API/DB/auth/upload/payment/exchange mantiqlari o‘zgartirilmadi.
- **ADR-038 — Bozor 3-tugmali e’lon kartasi, \`Wa*\` primitive’lar va zich frosted navigatsiya (v2.32.0)**: Real Android skrinshotlardagi shaffof header/nav va hero xiraligi bartaraf etilib \`wa-primitives.tsx\` (\`WaCard\`, \`WaButton\`, \`WaChip\`, \`WaStatusPill\`), \`0.95\` zich frosted yuza, \`40ms\` stagger, \`scale(0.97)\`, \`sheen\` effekti hamda har bir \`Bozor\` kartasi/modalida 3 ta majburiy tugma (\`Sotuvchiga yozish\` 50%, \`Garantga yozish\` 50%, \`E’lon berish\` 100%) joriy etildi. Backend/DB/auth/exchange mantiqlari o‘zgarmadi.
- **ADR-039 — Bepul tarif (\`feeUzs <= 0\`) uchun nol-to‘lov arxitekturasi va \`WaFreeBadge\` (v2.33.0)**: Server (\`webapp.ts\`) va Telegram bot (\`telegram-bot-engine.ts\`) da xizmat haqi \`0\` bo‘lganda \`paymentOrders\`, \`balances\` va \`balanceLedger\` yozuvlari umuman yaratilmaydi; e’lon to‘g‘ridan-to‘g‘ri \`READY_TO_SUBMIT\` holatiga o‘tadi va hech qanday to‘lov oynasi ochilmaydi. Barcha interfeyslarda (WebApp, Bot, Client/Super Admin) \`0 so‘m\` o‘rniga \`Bepul\` ko‘rsatiladi.
- **ADR-040 — Bozor \`BUY\` kartasida alohida kontekstual o‘zbekcha matnlar va yagona sarlavha validatsiyasi (v2.34.0)**: \`Sotish\` va \`Obmen\` kartalarini o‘zgartirmagan holda \`Bozor\` → \`Sotib olish\` kartasida \`360px\`/\`412px\` ekranlarda ikki qatorga bo‘linmasligi uchun \`Sotib oluvchiga yozish\` va \`Garant bilan bog‘lanish\` tugmalari to‘liq kenglikda joylashtirildi, \`Yangi e’lon berish\` esa hero bo‘limga chiqarildi. \`validateListingTitle\` client va serverda umumiy ishlatiladi; mavjud test e’lon (\`EF-72K88CA218\`) jonli DB da bo‘lgani uchun egasi tasdiqlamaguncha o‘chirilmaydi.
- **ADR-041 — Google Stitch «Zafar Bot — Bozor» dizayn tizimi integratsiyasi (v2.35.0)**: Loyiha \`10863621411113296355\` dagi \`Zafar Bot — Bozor\` ekrani tokenlari va layouti faqat \`Bozor\` ko‘rinishiga ko‘chirildi (Admin panellari \`--ca-*\` va shriftlari daxlsiz qoldi, Stitch shriftlari \`.wa-shell\` ga scoped). Rasmsiz \`BUY\` kartasida \`.wa-price-box\`, nusxalanuvchi ID va \`Sotib oluvchiga yozish\` → \`E’lon berish\` → \`Garant bilan bog‘lanish\` tartibi tiklandi; katta hero o‘rniga ixcham \`Faol e’lonlar\` satri qo‘yildi va mavjud qidiruv/filtrlar to‘liq saqlandi. API kaliti loyihaga kiritilmadi.
- **ADR-042 — Foydalanuvchi talabi bilan pastki navigatsiyaga markaziy \`+\` (\`E’lon\`) tugmasi qo‘shildi (v2.35.2)**: Oldingi 4-tab qaror (\`ADR-036\`/\`ADR-037\`) foydalanuvchining bevosita so‘roviga ko‘ra 5-tab (\`Bozor\`, \`Mening\`, \`+\` \`E’lon\`, \`Balans\`, \`Garant\`) ga yangilandi; markaziy tugma Stitch \`wa-brand-pill\` tokenlari bilan ko‘tarilgan dumaloq \`+\` sifatida chizildi.`,
    },
    {
      id: 'xatolar-va-tuzatishlar',
      order: 12,
      title: '12. Xatolar va tuzatishlar',
      shortTitle: 'Xatolar va tuzatishlar',
      category: 'TARIX',
      summary: 'Ishlab chiqish jarayonida topilgan texnik xatolar, sabablari va qilingan yechimlar.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['src/lib/ai-assistant.ts', 'src/pages/ClientAdminLayout.tsx', 'src/components/SystemSettingsPanel.tsx'],
      tags: ['bugfixes', 'optimizations'],
      contentMarkdown: `# 12. Xatolar va tuzatishlar

1. **AI juda sekin javob berishi (4–5 daqiqa)** → *Sabab*: \`thinking_level: 'low'\`, uzun tizim prompti, 20s+ timeout, non-streaming kutish va 10 ta history turn. *Yechim*: SSE streaming (\`/chat/stream\`), \`thinking_level: 'minimal'\`, 700 max tokens, 15s timeout, 6 history turn va \`gemini-3.5-flash-lite\` preseti.
2. **"?" tugmasi bosilganda AI avtomatik tushuntirmasligi** → *Sabab*: Faqat statik kartochka ochilib, foydalanuvchi qo‘lda savol yozishini kutardi. *Yechim*: \`HelpContext.tsx\` da kalit ulangan bo‘lsa avtomatik streaming so‘rov yuborish qo‘shildi.
3. **Ichki tablar va jadval ustunlarida \`?\` tugmasi yo‘qligi** → *Yechim*: \`ColLabel\` helperi yaratilib Super Admin va Client Admin panellaridagi barcha \`<th>\`, tab, filtr, grafik, modal input va checkboxlarga qo‘shildi.
4. **Nested \`<button>\` HTML ogohlantirishi** → *Sabab*: \`HelpButton\` ba’zi tab tugmalari ichida joylashgandi. *Yechim*: Flex wrapper ichida sibling tugmalarga o‘tkazildi.
5. **TypeScript \`elementType\` xatosi (\`ClientAdminLayout.tsx\`)** → *Sabab*: \`"STATUS"\` va \`"FIELD"\` ruxsat etilgan enumda yo‘q edi. *Yechim*: \`"STAT"\` ga tuzatildi (\`tsc --noEmit\` 0 xato).
6. **Cloud SQL \`GEMINI_AI\` eski metadata qolib ketishi** → *Sabab*: \`ensureAiIntegrationSeeded()\` mavjud qatorni qayta yozmasdi. *Yechim*: \`connection_status = 'NOT_CONFIGURED'\` holatidagi qator yangi tezkor qiymatlar bilan yangilandi.
7. **Skrenshotdagi \`API kalit sozlanmagan\` tushunmovchiligi** → *Tushuntirish*: Bu DB-driven arxitekturaning kutilgan holati; Super Admin → Tizim sozlamalari → AI Assistant da kalit kiritilgach yo‘qoladi.
8. **WebApp \`←\` tugmasi \`/login\` ga olib borishi** → *Yechim*: \`WebAppMarketplace.tsx\` headeridagi \`<Link to="/login"><ArrowLeft /></Link>\` olib tashlandi; auth xatolarda faqat Telegram bot ichidan qayta ochish yo‘riqnomasi beriladi.
9. **\`efm_webapp_sid\` cookie \`/api/v1/listing-images/:id\` ga yuborilmasligi** → *Sabab*: Cookie \`path\` faqat \`/api/v1/webapp\` edi. *Yechim*: Cookie \`path\` \`/api/v1\` ga kengaytirildi.
10. **Telegram bot matnlari foydalanuvchini WebApp’ga majburlashi** → *Yechim*: Barcha majburiy matnlar olib tashlanib, to‘liq chat-first FSM va inline handlerlar (\`src/lib/telegram-bot-engine.ts\`) ulandi.
11. **Kanalga faqat 1 ta rasm URL yuborilishi** → *Yechim*: \`client-admin.ts\` da \`loadListingImageBinariesForTelegram\` orqali 1 rasm \`telegramSendPhotoBinary\`, 2–8 rasm \`telegramSendMediaGroupBinary\` multipart yuborishga o‘tkazildi.
12. **WebApp «Yangi e’lon joylash» da dublikat submit tugmalari** → *Sabab*: Forma ichidagi yashil \`<button type="submit">\` va Telegram SDK \`MainButton\` bir vaqtda ko‘rinardi, unmount’da \`MainButton\` yashirilmasdi. *Yechim*: \`hasTelegramMainButton\` aniqlash, \`submitListingRef\` + \`submittingRef\` double-submit himoyasi, unmount’da \`hide()\` va browser-only fallback tugma.
13. **Frontendda \`calculatedFee\` dastlab \`3000\` deb hardcode qilinganligi** → *Yechim*: \`calculatedFee: number | null\` + \`feeLoading\`/\`feeError\` ga o‘tkazilib, faqat server \`/calculate-fee\` javobi ko‘rsatiladigan bo‘ldi.
14. **Client Admin Dashboard qorong‘i rejimida oq Recharts tooltip, qattiq kulrang BarChart cursor va \`PREPARE\` xom holati (v2.22.0)** → *Yechim*: Maxsus Light/Dark \`DashboardChartTooltip\`, \`cursor={{ fill: 'rgba(148,163,184,0.08)' }}\`, \`PAYMENT_STATUS_LABEL\` va \`getOrderStatusStyle\` status pillari joriy etildi; sticky desktop sidebar orqali pastki bo‘shliq bartaraf etildi.
15. **Android Telegram WebView’da \`NotReadableError: The requested file could not be read\` sababli rasm yuklash to‘xtab qolishi (v2.28.1)** → *Sabab*: \`detectFileMagicMime\` (\`file.slice(0, 16).arrayBuffer()\`) va \`readFileAsDataUrl\` (\`FileReader.readAsDataURL(file)\`) \`content://\` URI ruxsati bekor bo‘lganda yiqilib, \`previewStatus === 'failed'\` holati \`startBackgroundUpload\` ni bloklar, \`Qayta\` tugmasini yashirar va \`accept\` da \`image/avif,image/heic,image/heif\` Android tanlagichda ziddiyat keltirardi. *Yechim*: Preview o‘qish va upload oqimi ajratildi, asl \`File\` saqlanib \`FormData\` bilan \`/media/upload\` ga yuboriladi, yuklangach \`item.url\` ko‘rsatiladi, \`accept="image/jpeg,image/png,image/webp,image/gif"\`, HTTP \`400\`/\`413\`/\`415\`/\`503\` o‘zbekcha xabarlar va \`revokeIfBlobUrl\` qo‘shildi.`,
    },
    {
      id: 'tugallanmagan-ishlar',
      order: 13,
      title: '13. Tugallanmagan ishlar va cheklovlar',
      shortTitle: 'Tugallanmagan ishlar',
      category: 'NAZORAT',
      summary: 'Hali sozlanmagan tashqi kalitlar, legacy jadval migratsiyasi va ma’lum texnik cheklovlar.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['src/lib/crypto.ts', 'src/db/schema.ts', 'src/lib/payments.ts'],
      tags: ['todo', 'limitations', 'pending'],
      contentMarkdown: `# 13. Tugallanmagan ishlar va mavjud cheklovlar

- **[SOZLASH KUTILMOQDA] Gemini AI API kaliti**: Super Admin → Tizim sozlamalari → AI Assistant bo‘limida haqiqiy kalit kiritilmagan (\`NOT_CONFIGURED\`).
- **[SOZLASH KUTILMOQDA] Hamyon API kalitlari**: Real avtomatik to‘lov tekshiruvi uchun endpoint URL, API key va Merchant ID kiritilishi kerak (\`NOT_CONFIGURED\`).
- **[MIGRATSIYA] \`guarantor_admins\` → \`tenant_guarantor_admins\`**: Eski jadvalda ${legacyGuarantorCount} ta yozuv bor, yangi dinamik jadvalda ${dynamicGuarantorCount} ta.
- **[TOZALASH] Keraksiz dependencylar**: \`package.json\` da ishlatilmayotgan \`firebase\`, \`firebase-admin\` paketlari va \`firebase-applet-config.json\` faylini ko‘rib chiqish.
- **[XAVFSIZLIK] Production secretlar**: \`JWT_SECRET\` va \`ENCRYPTION_MASTER_KEY\` dev rejimda ephemeral fallback ishlatadi — productionda majburiy doimiy qiymat berilishi shart.
- **[ARXITEKTURA] Rate limiter**: \`loginAttempts\` Map xotirada ishlaydi; bir nechta server instansiya (horizontal scaling) bo‘lsa Redis/DB ga o‘tkazish kerak.
- **[ARXITEKTURA] Telegram real bot polling/webhook testi**: Real Telegram bot tokeni va HTTPS public webhook URL ulanganda to‘liq end-to-end post joylash tekshiruvini yakunlash kerak.
- **[TEKSHIRILMAGAN] Media yuklash CDN/S3**: Hozir e’lon rasmlari URL yoki local assetlardan olinadi; ko‘p tenantli real rasm saqlash (S3/GCS) alohida qo‘shilishi kerak.`,
    },
    {
      id: 'roadmap',
      order: 14,
      title: '14. Roadmap (kelajakdagi rejalar)',
      shortTitle: 'Roadmap',
      category: 'NAZORAT',
      summary: 'Platformani kengaytirish bo‘yicha bosqichma-bosqich rivojlanish rejasi.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['AGENTS.md'],
      tags: ['roadmap', 'future'],
      contentMarkdown: `# 14. Roadmap — Kelajakdagi rejalar

## 1-bosqich: Production ishga tushirishga tayyorlik
- Doimiy \`JWT_SECRET\` va \`ENCRYPTION_MASTER_KEY\` ni secret manager da belgilash.
- \`guarantor_admins\` → \`tenant_guarantor_admins\` ma’lumotlarini migratsiya qilish va eski jadvalni arxivlash.
- Haqiqiy Gemini AI va Hamyon API kalitlarini ulab jonli E2E testlardan o‘tkazish.
- Real Telegram botlar bilan kanalga post joylash, edit va delete siklini jonli tekshirish.

## 2-bosqich: Kengaytirish va avtomatlashtirish
- Obuna tugashidan 3 kun va 1 kun oldin Client Adminga Telegram orqali avtomatik eslatma.
- Media storage (Cloud Storage / S3) va rasm optimizatsiyasi (WebP siqish).
- WebSocket va rate limiter uchun Redis pub/sub adapteri (multi-instance masshtablash).
- Broadcast navbati (background worker + Telegram rate limit 30 msg/sec).

## 3-bosqich: Analitika va monetizatsiya
- Tenantlar kesimida SaaS tarif billing va avtomatik to‘lov qabul qilish.
- Ko‘p tillilik (O‘zbek / Rus / Ingliz) to‘liq i18n lug‘ati.
- Garant adminlar samaradorligi va bitimlar statistikasi.
- Ikki faktorli autentifikatsiya (TOTP MFA) ni \`security.mfa_mode\` asosida yoqish.`,
    },
    {
      id: 'fayllar-xaritasi',
      order: 15,
      title: '15. Fayllar xaritasi',
      shortTitle: 'Fayllar xaritasi',
      category: 'TEXNIK',
      summary: `Loyihadagi barcha ${files.length} ta muhim fayl, qatorlar soni, hajmi va vazifasi (diskdan avtomatik skan).`,
      verificationStatus: undocFiles.length === 0 ? 'VERIFIED' : 'PARTIAL',
      verifiedAt: nowIso,
      sourceFiles: ['server.ts', 'AGENTS.md'],
      tags: ['files', 'map', 'structure'],
      contentMarkdown: `# 15. Fayllar xaritasi (real disk skani)

Jami: **${files.length}** ta fayl, **${totalLines.toLocaleString('en-US')}** qator kod.
Hujjatlashtirilmagan fayllar: **${undocFiles.length}** ta.

${filesTableMd}`,
    },
    {
      id: 'ozgarishlar-tarixi',
      order: 16,
      title: '16. O‘zgarishlar tarixi (Changelog)',
      shortTitle: 'O‘zgarishlar tarixi',
      category: 'TARIX',
      summary: 'Har bir yirik o‘zgarishning sanasi, versiyasi, tavsifi va tegishli fayllari.',
      verificationStatus: 'VERIFIED',
      verifiedAt: nowIso,
      sourceFiles: ['AGENTS.md', 'src/lib/knowledge-center.ts'],
      tags: ['changelog', 'history', 'versions'],
      contentMarkdown: `# 16. O‘zgarishlar tarixi (Changelog)

## ${KNOWLEDGE_VERSION} — ${KNOWLEDGE_LAST_UPDATED}
- **3-tugmali Mobil E’lon Kartasi, \`Wa*\` primitive’lar va zich frosted UI**:
  - **Komponentlar (\`src/components/webapp/wa-primitives.tsx\`, \`MarketplaceCards.tsx\`, \`MyListingCard.tsx\`, \`webapp-tokens.ts\`)**: \`WaCard\`, \`WaButton\` (\`>=46px\`, \`12px\` radius, \`sheen\`), \`WaChip\`, \`WaStatusPill\` (\`pulse\`); har bir \`SELL\`/\`BUY\` kartasida \`16:10\` cover/placeholder, tur+kod+\`?\`, mono narx+belgilar+\`?\` va doimiy 3 ta tugma (\`Sotuvchiga yozish\` 50%, \`Garantga yozish\` 50%, \`E’lon berish\` 100% + sibling \`?\`).
  - **Tokenlar & Animatsiya (\`src/index.css\`, \`WebAppMarketplace.tsx\`)**: \`--wa-glass\`/\`--wa-nav-bg\` \`0.95\` zich yuza, sof Emerald \`.wa-hero-v3\` (loyqa stadion rasmsiz), \`scale(0.97)\`, \`40ms\` \`wa-stagger\`, \`.wa-btn-sheen\`, \`prefers-reduced-motion\`, \`openTelegramExternalUrl\` (\`window.open\` siz) va detal modalida 3 ta amal tugmasi.
  - **Tekshiruv**: \`compile_applet\`, \`lint_applet\` (\`tsc --noEmit\`), xavfsizlik grep va pure Node assertionlar bajariladi; real Android Telegram WebView va live \`SQL_HOST\` sinovi konteynerda mavjud emas.

## v2.31.0 — 2026-12-31
- **Google Stitch v3 1:1 WebApp \`max-w-md\` Shell va ekranlar moslashtiruvi**:
  - **Shell & Tokenlar (\`src/index.css\`, \`WebAppMarketplace.tsx\`)**: \`max-w-7xl\` ko‘p ustunli layout olib tashlanib barcha 7 ekran yagona \`max-w-md mx-auto min-h-screen sm:border-x\` shell, kontekstual per-screen sticky glass headerlar, \`.wa-hero-v3\` gradient hero va \`.wa-search-input\` ga o‘tkazildi.
  - **Komponentlar (\`MarketplaceCards.tsx\`, \`MyListingCard.tsx\`, \`ListingEditorComponents.tsx\`, \`PaymentExperience.tsx\`)**: Barcha kengliklarda ko‘rinadigan 4-tab bottom nav (\`wa-brand-soft\` aktiv kapsula), vertikal \`ListingTypeSelector\`, uploader’siz \`MyListingCard\`, \`theme\`/\`onToggleTheme\` prop va legacy \`UZ | RU | EN\` / \`bg-blue-700\` dan tozalangan 1:1 Stitch v3 to‘lov ekrani.
  - **Tozalash & Tekshiruv**: Vaqtinchalik \`.stitch_tmp/\` o‘chirildi; \`tsc --noEmit\`, \`vite build\`, grep audit va pure Node unit assertionlar tekshiriladi; Stitch API kaliti loyihaga kiritilmadi; real Android Telegram WebView va live \`SQL_HOST\` qurilma tekshiruvi konteynerda mavjud emas.

## v2.30.0 — 2026-12-31
- **Google Stitch v3 Sports-Fintech WebApp UI/UX integratsiyasi**:
  - **Tokenlar & Motion (\`src/index.css\`)**: Stitch v3 Light (\`#F7F8FA\`/\`#FFFFFF\`/Emerald \`#10B981\`/Royal Indigo \`#4F46E5\`) va Dark (\`#05080F\`/\`#121B2E\`/Emerald \`#34D399\`/Indigo \`#818CF8\`), \`.wa-glass\`, \`.wa-card-3d\`, \`.wa-skeleton\`, \`.wa-stagger\`, \`.wa-nav-active-pop\`; \`--ca-*\` va dual bannerlar saqlandi.
  - **Barcha 7 WebApp ko‘rinishi (\`MarketplaceCards.tsx\`, \`MyListingCard.tsx\`, \`ListingEditorComponents.tsx\`, \`PaymentExperience.tsx\`, \`WebAppMarketplace.tsx\`)**: 4 tabli glass bottom nav + header kalkulyator tugmasi, Indigo \`BUY\` kartasi, shimmer skeleton, 3-bosqichli \`Yangi e’lon\` stepperi, 3D Royal Indigo to‘lov kartasi, Emerald gradient \`Balans\` hero + 2×2 preset grid, initials avatarli \`Garant\` kartalari va \`Narxlar\` kalkulyatori.
  - **Xavfsizlik va o‘zgartirilmagan doira**: Backend API, DB sxema, auth, \`READY_TO_SUBMIT\`, to‘lov/polling/taymer, \`ImageUploader\` va \`exchange.ts\` o‘zgartirilmadi; Stitch API kaliti loyihaga yozilmadi.
  - **Tekshiruv holati**: \`tsc --noEmit\`, \`vite build\`, grep audit va unit assertionlar bajariladi; real Android Telegram WebView va live \`SQL_HOST\` qurilma tekshiruvi konteynerda mavjud emas.

## v2.29.0 — 2026-12-31
- **WebApp «Mening e’lonlarim» qayta loyihalash va Bozor Light/Dark dual-banner UI**:
  - **Banner assetlari**: \`public/assets/webapp/banner-light.webp\` (1280×640, 28 KB) va \`banner-dark.webp\` (1280×640, 32 KB); CSS \`:root\`/\`.dark\` \`--wa-banner-image\` + \`--wa-banner-overlay\` orqali faqat faol mavzu yuklanadi.
  - **Tokenlar & Komponentlar (\`src/index.css\`, \`webapp-tokens.ts\`, \`WebAppHelpButton.tsx\`, \`MyListingCard.tsx\`, \`MarketplaceCards.tsx\`, \`ListingEditorComponents.tsx\`, \`WebAppMarketplace.tsx\`)**: Markazlashtirilgan \`--wa-status-*\`, \`--wa-type-*\`, \`--wa-chip-*\` (Emerald active), \`--wa-placeholder-*\`, \`--wa-nav-*\`, \`--wa-btn-*\`, snap-scroll filtr chiplari va holat tablari (fade-edge), uploader’siz \`MyListingCard\`, \`>=44px\` tugmalar va \`EmptyState\` CTA.
  - **Tekshiruv holati**: \`tsc --noEmit\`, \`vite build\` va pure Node media/exchange tekshiruvlari bajariladi; real Android Telegram WebView (320/375/430px Light/Dark) screenshot tekshiruvi konteynerda mavjud emas.

## v2.28.1 — 2026-12-31
- **Android Telegram WebView \`NotReadableError\` preview/upload ajratilishi**:
  - **Uploader (\`src/components/ImageUploader.tsx\`)**: \`detectFileMagicMime\` (\`arrayBuffer\`) va \`readFileAsDataUrl\` (\`readAsDataURL\`) alohida \`try/catch\` bilan himoyalandi; preview yiqilsa ham asl \`File\` saqlanadi, \`ImageWithFallback\` chiqadi va \`FormData\` yuklash (\`/media/upload\`) ishlaydi. \`UNIVERSAL_IMAGE_ACCEPT\` \`image/jpeg,image/png,image/webp,image/gif\` ga toraytirildi, \`formatMediaUploadHttpError\` (\`400\`/\`413\`/\`415\`/\`503\`) va \`revokeIfBlobUrl\` qo‘shildi; GIF Canvas’ga o‘tkazilmaydi, \`ImageUploader\` props va server kontraktlari o‘zgartirilmadi.
  - **WebApp (\`src/pages/WebAppMarketplace.tsx\`)**: Preview va \`MediaLightbox\` da \`localPreview || url\` zaxirasi, \`submitListingCore\` da \`400\`/\`413\`/\`415\`/\`503\` o‘zbekcha xabarlar hamda \`serverMediaId\` mavjud elementlar uchun client MIME guard istisnosi qo‘shildi.
  - **Tekshiruv holati**: Statik \`tsc --noEmit\`, \`vite build\` va pure Node media tekshiruvlari bajariladi; real Android Telegram WebView (\`content://\` URI), jonli \`SQL_HOST\` va Telegram Private Channel yuklash bu muhitda tekshirilmagan.

## v2.28.0 — 2026-12-31
- **Light Mode WebApp UI Fixes + Centralized Media Storage Bot Token**:
  - **Light Mode WebApp UI (\`src/components/webapp/MarketplaceCards.tsx\`, \`src/pages/WebAppMarketplace.tsx\`)**: 4 ta filtr tugmasi \`flex-wrap\` bilan 320–430px da to‘liq ko‘rinadi, hero gradient \`from-slate-950/90 via-slate-950/55 to-slate-950/20\`, rasmsiz \`BUY\` kartasi \`h-28 sm:h-32\`.
  - **DB & Super Admin API (\`drizzle/0006_media_storage_bot_token.sql\`, \`.down.sql\`, \`src/lib/config-store.ts\`, \`src/routes/super-admin.ts\`)**: \`platform.media_storage_bot_token\` (AES-256-GCM, \`is_sensitive=true\`, \`.env\` emas), format validatsiyasi, \`maskAlwaysHidden\`, bo‘sh saqlashda himoya, \`DELETE /settings/platform.media_storage_bot_token\`, \`getFreshMediaStorageBotToken\`.
  - **Super Admin UI & Media Service (\`src/components/SystemSettingsPanel.tsx\`, \`src/lib/media-service.ts\`, \`src/routes/webapp.ts\`)**: Password + show/hide toggle + \`Sozlangan\` badji + 2-bosqichli o‘chirish, \`getMediaStorageBotToken\`, upload yagona-token qat’iyati va legacy owner-tenant fallbackli \`healMediaBinaryWithTokenFallback\`.
  - **Tekshiruv**: 10 ta unit/mock test (\`ALL_10_STORAGE_BOT_TOKEN_TESTS_PASSED\`), \`npm run lint\` (\`tsc --noEmit\`) va \`npm run build\` (\`vite build\`). Jonli \`SQL_HOST\`, real Telegram Storage Bot va real mobil screenshot testlari bajarilmagan.

## v2.27.0 — 2026-12-31
- **Universal Telegram Media Storage — Private Channel Bridge + Bot API \`file_id\` + PostgreSQL BYTEA**:
  - **Super Admin Setting & DB (\`src/lib/config-store.ts\`, \`src/components/SystemSettingsPanel.tsx\`, \`src/db/schema.ts\`, \`drizzle/0005_universal_media_storage.sql\`, \`.down.sql\`)**: \`platform.media_storage_channel_id\` (PostgreSQL \`system_settings\`, \`.env\` emas), \`media_assets\` (UUID PK, BYTEA, \`telegram_file_id\`, \`sha256_hash\`, tenant-scoped dedup indekslari) va \`listing_images.media_asset_id\` bog‘lanishi.
  - **Yagona \`MediaService\` & Bot/API (\`src/lib/media-service.ts\`, \`src/lib/telegram.ts\`, \`src/lib/telegram-bot-engine.ts\`, \`src/routes/media.ts\`, \`src/routes/webapp.ts\`)**: \`pickLargestTelegramPhoto\`, Bot \`photo\` + GIF \`animation\` ingest, WebP \`sendDocument\` fallback, rate-limited \`POST /api/v1/webapp/:slug/media/upload\`, \`POST /webapp/:slug/listings\` \`mediaIds\` JSON + multipart fallback, \`GET\`/\`HEAD /api/v1/media/:id\` (UUID + legacy integer + \`inFlightHealMap\` self-healing) va token scrubbing.
  - **Frontend (\`src/components/ImageUploader.tsx\`, \`src/pages/WebAppMarketplace.tsx\`)**: Darhol \`FileReader.readAsDataURL\` preview + fonda Private Channel Bridge upload + \`Qayta\` tugmasi + inline mobil xato + abort cleanup + \`mediaIds\` JSON submit.
  - **Tekshiruv**: 12 ta unit/mock test (\`ALL_12_UNIVERSAL_MEDIA_TESTS_PASSED\`), \`npm run lint\` (\`tsc --noEmit\`) va \`npm run build\` (\`vite build\`) o‘tdi. Jonli \`SQL_HOST\` va real Telegram Private Channel testlari bajarilmagan.

## v2.26.0 — 2026-12-31
- **Universal WebApp Media Preview, Upload va Lightbox ta’miri**: \`FileReader.readAsDataURL\` (\`useLocalMediaPreviewController\`), xavfsiz raster \`data:image/*\` allowlist (\`src/lib/media-url.ts\`), GIF animatsiya himoyasi, HEIC/HEIF/AVIF real JPEG konvertatsiya, \`localPreview\` retention, \`GET /api/v1/media/:imageId\` alias, magic-bytes MIME tartibi, \`immutable\` cache va \`MediaLightbox\` \`stopPropagation\`.

## v2.25.0 — 2026-12-31
- **WebApp Media Preview Repair + Complete Exchange (\`Obmen\`) Implementation (Full-Stack)**:
  - **Media URL & Preview (\`src/lib/media-url.ts\`, \`src/components/ui.tsx\`, \`src/components/ImageUploader.tsx\`, \`src/components/webapp/MediaLightbox.tsx\`, \`src/routes/media.ts\`)**: Yagona \`normalizeMediaUrl\` / \`buildRetryMediaUrl\`, finite fallback (\`serverUrl\` → \`localPreviewUrl\` → placeholder + \`Qayta yuklash\`), \`useStableLocalMediaPreviews\` (yagona \`blob:\` URL registry), \`ServerImageUploader\` immediate local preview + retry + \`AbortController\`/deleted-ID guard, reorder \`imageIds\`/\`orderedIds\` mosligi va \`Cross-Origin-Resource-Policy: cross-origin\`.
  - **Complete Exchange & SQL Filtering (\`src/lib/exchange.ts\`, \`src/routes/webapp.ts\`, \`src/routes/client-admin.ts\`, \`src/components/webapp/MarketplaceCards.tsx\`, \`src/components/webapp/ListingEditorComponents.tsx\`, \`src/pages/WebAppMarketplace.tsx\`)**: Kanonik \`exchangeAllowed\`/\`exchangeOnly\` invariantlari, strict \`POST\`/\`PUT\` validatsiyasi, signed image hydration (\`POST\`/\`PUT\`/\`pay-balance\`), SQL \`WHERE\` + \`ilike\` + \`page/limit/total/hasMore\` paginatsiyasi, race-safe \`loadListings\` (\`AbortController\` + sequence guard), edit modalda \`Faqat obmen\`, va barcha kartalar/modallarda \`Faqat obmen\` / \`Obmen mumkin\` badgelari.
  - **Tekshiruv**: \`media-url.ts\` va \`exchange.ts\` uchun pure Node unit testlar (\`ALL_UNIT_TESTS_PASSED\`), \`tsc --noEmit\` va \`vite build\` muvaffaqiyatli. Eslatma: \`SQL_HOST\` bu muhitda berilmagani uchun jonli PostgreSQL / Telegram E2E alohida muhitda tekshirilishi kerak.

## v2.24.0 — 2026-12-31
- **WebApp Marketplace Premium UI/UX Transformation (Dark + Light, Mobile-First)**:
  - **Design Tokenlar (\`src/index.css\`)**: \`--wa-*\` Light/Dark rang tokenlari, \`.wa-card\`, \`.wa-card-interactive\`, \`.wa-input\`, \`.no-scrollbar\`, kirish animatsiyalari va \`prefers-reduced-motion\`.
  - **Yangi modullar (\`src/components/webapp/\`)**: \`MediaLightbox.tsx\` (klaviatura/swipe/thumbnail/GIF/video fallback), \`MarketplaceCards.tsx\` (qidiruv, gorizontal kategoriya chip, 16:10 karta, glassmorphic bottom nav), \`ListingEditorComponents.tsx\` (\`ListingTypeSelector\`, Stripe-uslubidagi \`PaymentSummaryCard\`, \`LiveListingPreviewCard\`).
  - **Media & WebApp (\`src/components/ImageUploader.tsx\`, \`src/pages/WebAppMarketplace.tsx\`)**: Drag-and-drop progress bar, \`0/8\` badge, Asosiy rasm tanlash, touch-friendly o‘chirish, click-to-lightbox, barcha 6 tab va tasdiqlash modalining yagona dizayn tizimi, \`overflow-x-clip\`, ortiqcha importlar tozalandi. Backend, auth, \`READY_TO_SUBMIT\`, balansdan to‘lash va JPG/PNG/WebP/GIF limitlari 100% o‘zgartirilmadi.

## v2.23.0 — 2026-12-31
- **To‘lovdan keyin va balans yetarli bo‘lganda \`READY_TO_SUBMIT\` preview + \`✅ Tasdiqlash\` bosqichi (Bot + WebApp)**:
  - **Hamyon callback (\`src/lib/hamyon-engine.ts\`)**: \`LISTING_PAYMENT\` tasdiqlanganda e’lon \`PENDING_MODERATION\` o‘rniga \`READY_TO_SUBMIT\` ga o‘tadi va foydalanuvchiga Telegram orqali to‘liq preview + \`✅ Tasdiqlash (Moderatsiyaga yuborish)\`, \`✏️ Tahrirlash\`, \`❌ Bekor qilish\` tugmalari yuboriladi.
  - **Telegram Bot (\`src/lib/telegram-bot-engine.ts\`)**: \`user.balance >= listingFee\` bo‘lsa asosiy tugma \`💳 Balansdan to‘lash (<summa>)\`, aks holda yetishmayotgan summa va \`💳 To‘lov qilish\`. Yangi callbacklar: \`pay_listing_balance:<code>\`, \`confirm_submit_listing:<code>\`, \`edit_ready_listing:<code>\`, \`cancel_ready_listing:<code>\`. \`notifyTenantAdminPendingModeration\` va \`sendPaidListingConfirmPreview\` export qilindi.
  - **WebApp Backend & UI (\`src/routes/webapp.ts\`, \`src/routes/media.ts\`, \`src/pages/WebAppMarketplace.tsx\`, \`src/components/PaymentExperience.tsx\`)**: Yangi \`POST /api/v1/webapp/:slug/listings/:listingId/pay-balance\` va \`POST /api/v1/webapp/:slug/listings/:listingId/submit\` endpointlari (\`SELECT ... FOR UPDATE\`, ownership va to‘lov tekshiruvi bilan). WebApp yaratish, \`PaymentExperience\` \`PAID\` ekrani va \`Mening e’lonlarim\` bo‘limida \`Balansdan to‘lash\` / \`Tasdiqlash (Moderatsiyaga yuborish)\` tugmalari hamda preview modali qo‘shildi.
  - **DB & Admin (\`src/db/schema.ts\`, \`drizzle/0004_ready_to_submit.sql\`, \`src/lib/format.ts\`, \`src/pages/SuperAdminLayout.tsx\`)**: \`READY_TO_SUBMIT\` izohi, label/ranglari, idempotent migratsiya va Super Admin status filtri qo‘shildi.

## v2.22.0 — 2026-12-31
- **Client Admin Dashboard Premium SaaS Design System & Responsive UI/UX**: \`src/index.css\` \`--ca-*\` tokenlar, \`src/components/client-admin/ClientAdminDashboard.tsx\`, \`DashboardChartTooltip\`, sticky sidebar va ARIA mobil drawer.

## v2.21.0 — 2026-12-31
- **Faol kanal e’lonlari ostida \`🛍 Boshqa e'lonlar\` Direct Link Mini App tugmasi**:
  - \`buildChannelListingInlineKeyboard\` (\`src/lib/telegram.ts\`) 3 qatorli tuzilishga o‘tkazildi: 1-qator \`💬 Sotuvchiga yozish\` | \`🛡 Garant orqali\`, 2-qator \`🛍 Boshqa e'lonlar\` (\`https://t.me/<bot>/<shortName>\`, default \`market\`), 3-qator \`➕ E’lon berish\`. \`buildChannelSoldInlineKeyboard\` o‘zgarishsiz qoldi.

## v2.20.0 — 2026-12-31
- **\`✅ #SOTILDI\` post ostiga \`🛍 Boshqa e'lonlar\` Direct Link Mini App tugmasi**:
  - \`buildChannelSoldInlineKeyboard(botUsername, miniAppShortName?)\` (\`src/lib/telegram.ts\`) 2 qatorli bo‘ldi: 1-qator \`🛍 Boshqa e'lonlar\` (\`https://t.me/<bot>/<shortName>\`, default \`market\`), 2-qator \`➕ E’lon berish\` (\`https://t.me/<bot>?start=new_listing\`). \`markChannelListingAsSold\` (\`src/lib/telegram-bot-engine.ts\`) ixtiyoriy \`tenant.miniAppShortName\` ni uzatadi.

## v2.19.0 — 2026-12-31
- **E’lon \`SOLD\` bo‘lganda Telegram kanal postini avtomatik \`✅ #SOTILDI\` ga yangilash**:
  - **Telegram helpers (\`src/lib/telegram.ts\`, \`src/lib/telegram-bot-engine.ts\`)**: \`telegramEditMessageCaption\`, \`telegramDeleteMessage\`, \`buildChannelSoldInlineKeyboard\`, \`convertListingHtmlToSold\` va \`markChannelListingAsSold(listing, tenant)\` qo‘shildi. Sotuvchi/garant tugmalari olib tashlanib faqat \`➕ E’lon berish\` qoldiriladi; xatolikda server yiqilmaydi va \`deleteSoldFromChannel: true\` bo‘lsa \`deleteMessage\` fallback ishlaydi.
  - **Endpointlar & UI (\`src/routes/client-admin.ts\`, \`src/routes/webapp.ts\`, \`src/pages/WebAppMarketplace.tsx\`)**: Client Admin \`POST /listings/:id/status\` va yangi WebApp \`POST /webapp/:slug/listings/:listingId/sold\` DB yangilangach \`markChannelListingAsSold\` ni chaqiradi; WebApp **«Mening e’lonlarim»** dagi \`ACTIVE\` e’lonlarga \`Sotildi\` / \`Yakunlandi\` tugmasi qo‘shildi.

## v2.18.0 — 2026-12-31
- **Kanal postlari ostidagi URL inline tugmalar va \`/start\` deep-linklar**:
  - **Inline tugmalar (\`src/lib/telegram.ts\`, \`src/routes/client-admin.ts\`)**: \`buildChannelListingInlineKeyboard\` (\`💬 Sotuvchiga yozish\` | \`🛡 Garant orqali\`, 2-qator: \`➕ E’lon berish\`) faqat \`url\` tugmalari bilan. \`telegramSendMessage\` ga ixtiyoriy \`replyToMessageId\` qo‘shildi; 2–8 rasmli \`sendMediaGroupBinary\` dan keyin \`reply_to_message_id\` bilan qisqa follow-up xabar yuboriladi.
  - **\`/start\` deep-linklar (\`src/lib/telegram-bot-engine.ts\`, \`src/pages/WebAppMarketplace.tsx\`)**: \`new_listing\`, \`listing_<code>\` (\`WebApp’da ko‘rish\` → \`?tab=home&listingId=<id>\`) va \`garant_<code>\` handlerlari qo‘shildi; WebApp \`home\` tabida mos e’lon modalini avtomatik ochadi.

## v2.17.0 — 2026-12-31
- **Asosiy menyudagi \`📁 Elonlarim\` tugmasini WebApp (\`?tab=my_listings\`) ga o‘tkazish**:
  - **Dinamik Reply Keyboard (\`src/lib/telegram-bot-engine.ts\`)**: \`resolveValidatedWebAppBaseUrl\`, \`buildTenantWebAppTabUrl\`, \`buildMainReplyKeyboard\` va \`getMainReplyKeyboardForTenant\` qo‘shildi. \`📁 Elonlarim\` tugmasi validatsiyadan o‘tgan HTTPS URL (\`platform.frontend_public_url\` → \`platform.webapp_domain\`) bilan \`web_app: { url: '<baseUrl>/webapp/<slug>?tab=my_listings' }\` ko‘rinishida yuboriladi; URL yo‘q/noto‘g‘ri bo‘lsa oddiy matn fallback. Barcha menyu qaytaruvchi joylar yangilandi; \`editPaymentMessageSafe\` fallbackida eski reply keyboard ustiga yozilmaydi.
  - **WebApp tab alias (\`src/pages/WebAppMarketplace.tsx\`)**: \`resolveTabFromQuery\` da \`my_listings\` → \`mine\` qo‘shildi.

## v2.16.0 — 2026-12-31
- **Telegram Bot — White-Label Payment Order UI Refactor**:
  - **Yagona White-Label xabar (\`src/lib/telegram-bot-engine.ts\`)**: \`sendHamyonOrderInstructions\` o‘rniga \`sendWhiteLabelPaymentOrder\`, \`buildWhiteLabelPaymentOrderHtml\`, \`buildWhiteLabelPaymentOrderMarkup\`, \`formatPaymentExpiryTime\` va \`sanitizeTelegramPaymentMessage\` qo‘shildi. Qo‘lda kiritilgan summa, tayyor tugmalar (\`10 000\`, \`25 000\`, \`50 000\`, \`100 000\`) va legacy \`fsm:pay_hamyon:*\` bir xil HTML shablon (\`orderCode\`, \`formatUzs(order.uniqueAmountUzs)\`, \`expiresAt\` \`Asia/Tashkent\`) va aynan 2 ta inline tugma (\`💳 To‘lov qilish\` \`web_app\` + \`❌ Bekor qilish\` \`pay:cancel:<order.id>\`) bilan yuboriladi.
  - **Xavfsiz bekor qilish va xatolik boshqaruvi (\`src/lib/telegram-bot-engine.ts\`, \`src/lib/telegram.ts\`)**: \`pay:cancel:\` va \`pay:check:\` qat’iy ownership tekshiruvi, kontekstli \`answerCallbackQuery\` toast, terminal guardlar (\`PAID\` rad, \`CANCELLED\` idempotent, \`EXPIRED\` tugagan), noaniq/processing buyurtmalarda \`checkOrderStatus\` va \`editPaymentMessageSafe\` (\`MESSAGE_NOT_MODIFIED\` / \`MESSAGE_NOT_FOUND\`) bilan yangilandi. Backend \`hamyon-engine.ts\`, MD5 imzolar, anti-collision, callback dedup va admin sozlamalari o‘zgartirilmadi.

## v2.15.0 — 2026-12-31
- **WebApp Payment Flow — White-Label + Standalone Payment Mode + Light/Dark UI**:
  - **White-Label (\`src/components/PaymentExperience.tsx\`, \`src/pages/WebAppMarketplace.tsx\`)**: \`Hamyon\`, \`Hamyon API\`, \`Anti-collision\`, \`Provider\`, \`API\`, \`gateway\`, \`Payment ID\`, \`providerTxId\` va xom \`order.lastError\` foydalanuvchi UI dan olib tashlandi (\`neutralizePaymentText\` / \`sanitizeUserPaymentError\`). Karta yuqorisida chapda \`{tenant.name}\`, o‘ngda \`Uzcard\` / \`Humo\` / \`BANK KARTASI\`.
  - **Yagona \`To‘lov qilish\` tugmasi**: E’lon qo‘shish formasidan \`Balansdan\` / \`Hamyon API\` usul tanlash olib tashlandi; e’lon yaratilgach to‘g‘ridan-to‘g‘ri \`PaymentExperience\` ochiladi (\`paymentOrder\` yoki \`ensure-listing-order\`). \`Mening e’lonlarim\` da \`To‘lov qilish\` (\`ensureFlightRef\` himoyasi), \`Balansni to‘ldirish\` va buyurtmalarda \`To‘lov qilish\` / \`Ko‘rish\`.
  - **Standalone Payment Mode va yakuniy ekranlar**: \`pay=1\`/\`true\`, \`startapp\`/\`start_param\`, \`Telegram.WebApp.initDataUnsafe.start_param\` va \`tab=payment&orderId=...&listingId=...\` orqali yoqiladi (auth/ownership o‘zgarmadi); header, browser notice, 6-tab bottom bar va \`BackButton\` yashiriladi. Yashil \`PAID\` va backend-tasdiqlangan \`CANCELLED\` ekranlarida \`Oynani yopish\` (\`Telegram.WebApp.close()\` → \`window.close()\`). Telegram \`colorScheme\` Light/Dark sinxronizatsiyasi qo‘shildi. Backend \`hamyon-engine.ts\` va \`webapp.ts\` to‘lov logikasi o‘zgartirilmadi.

## v2.14.0 — 2026-12-31
- **«Akkaunt sotish» (\`SELL\`) va «Akkaunt sotib olish» (\`BUY\`) alohida oqimlarga ajratildi**:
  - **DB & migratsiya (\`src/db/schema.ts\`, \`drizzle/0003_buy_sell_indexes.sql\`)**: Yangi jadvalsiz mavjud \`listings\` jadvali kengaytirildi; \`listings_tenant_type_status_idx\` indeksi va NULL/bo‘sh \`type\` normallashtirish.
  - **Telegram HTML & Bot FSM (\`src/lib/telegram.ts\`, \`src/lib/telegram-bot-engine.ts\`)**: \`BUY\` uchun rasmsiz 4-bosqichli FSM (\`BUY_BUDGET\`, \`BUY_REQUIREMENTS\`, \`BUY_EXTRAS\`, \`LISTING_PREVIEW\`), rasm rad etish, \`assembleBuyListingHtml\` (\`🛒 AKKAUNT SOTIB OLISH\`, \`💵 BUDJET:\`, \`📝 TALAB:\`, \`maxVisibleLength: 4096\`), \`draftListingId\` dublikat himoyasi va \`SELL ↔ BUY\` qoralama tozalash. \`SELL\` jarayoni o‘zgartirilmadi.
  - **API (\`src/routes/client-admin.ts\`, \`src/routes/webapp.ts\`, \`src/routes/super-admin.ts\`)**: Client Admin \`?type=SELL|BUY\`, matnli \`BUY\` publish; WebApp \`POST/PUT\` \`BUY\` rasmsiz validatsiyasi; Super Admin yangi \`GET /api/v1/super-admin/listings\`.
  - **UI (\`src/pages/WebAppMarketplace.tsx\`, \`src/pages/ClientAdminLayout.tsx\`, \`src/pages/SuperAdminLayout.tsx\`, \`src/lib/help-registry.ts\`)**: Ikkala admin panelda \`Barchasi\` / \`Akkaunt sotish\` / \`Akkaunt sotib olish\` filtrlari; \`BUY\` da rasmsiz badge/preview/modal/edit forma; Super Admin’da yangi \`E’lonlar\` (\`/super-admin/listings\`, \`sa.nav.listings\`) bo‘limi.

## v2.13.1 — 2026-12-31
- **AI Studio GitHub Import Migratsiyasi**: \`/bun.lock\` o‘chirildi (\`npm\`), \`vite.config.ts\` ga \`host: '0.0.0.0'\`, \`port: 3000\`, \`allowedHosts: true as const\` qo‘shildi, \`.env.example\` ga \`GEMINI_API_KEY\` va \`MAX_LISTING_IMAGE_BYTES\` qo‘shildi, \`src/lib/config-store.ts\` da \`!SQL_HOST\` short-circuit qo‘shildi.

## v2.13.0 — 2026-12-31
- **\`PaymentExperience.tsx\` — TranzaksiyalarBot uslubidagi Fintech UI (Light + Dark Mode)**:
  - **Dizayn tizimi (\`src/components/PaymentExperience.tsx\`, \`src/pages/WebAppMarketplace.tsx\`)**: \`max-w-md mx-auto px-4 py-6\`, Light (\`bg-slate-50\`, \`bg-white\`, \`border-slate-200/60\`) va Dark (\`bg-[#0f172a]\`, \`bg-[#1e293b]\`, \`border-slate-700/50\`) juftliklari \`@custom-variant dark\` orqali qayta yuklanmasdan almashadi.
  - **UI elementlari**: \`ShieldCheck\` + real \`tenant.name\` + vizual \`UZ | RU | EN\` (\`UZ\` faol; i18n hali yo‘q), \`Buyurtma №\`, katta \`tabular-nums\` summa + butun son copy, ko‘k gradient bank kartasi (\`Uzcard\`/\`Humo\`/\`CARD\` BIN tahlili, real 4-xonali karta raqami, uppercase egasi, \`backdrop-blur-sm\` nusxalash, \`opacity-20\` geometrik SVG), \`Qolgan vaqt\` + ko‘k progress bar, 3 qadamli yo‘riqnoma, yordamchi amallar va xavfsizlik eslatmasi.
  - **Saqlangan mantiq**: \`inFlightListingOrders\`, 6s polling, server-anchored taymer, \`handleCheck\`, \`handleCancel\`, \`handleRetry\`, API endpointlari va status transition qoidalari 100% o‘zgarmadi.

## v2.12.0 — 2026-12-31
- **Telegram kanal e’lonlari uchun OLIGARCHBOI • SHOP Premium HTML shabloni**:
  - **Yagona HTML Builder (\`src/lib/telegram.ts\`)**: \`buildTelegramListingHtml\` yaratildi (\`buildDynamicListingPostHtml\` alias sifatida qoldi). Struktura: \`<b>#SOTILADI</b>\`, \`Narx\`, \`Obmen ko‘rish\`, \`Google &amp; Game Center\`, \`Murojaat\`, ixtiyoriy izoh \`<blockquote>\` (bo‘sh bo‘lsa sarlavha ham chiqmaydi) va garant adminlar + bot username umumiy \`<blockquote>\`.
  - **\`<tg-emoji>\` va fallback retry (\`src/lib/telegram.ts\`, \`src/lib/listing-template-config.ts\`)**: \`renderTelegramEmoji\`, \`parseCustomEmojiMap\`, \`stripCustomEmojiTags\`, \`isValidCustomEmojiId\`. Mavjud \`global_templates\` jadvalidan sxema migratsiyasisiz \`listing_custom_emojis:<tenantId>\` → \`listing_custom_emojis\` o‘qiladi. Telegram \`CUSTOM_EMOJI\` / entity xatosida oddiy emoji bilan 1 marta avtomatik qayta uriniladi; \`botToken\` barcha log va xatolardan \`[REDACTED]\` bilan tozalanadi.
  - **Caption chegarasi**: \`telegramVisibleLength\` va \`ensureSafeTelegramCaptionHtml\` 1024-belgi limitini ko‘rinadigan matn bo‘yicha tekshiradi; uzun izoh faqat birinchi \`<blockquote>\` ichida teglarni buzmasdan qisqartiriladi.
  - **Preview & Publish integratsiyasi (\`src/lib/telegram-bot-engine.ts\`, \`src/routes/client-admin.ts\`, \`src/pages/ClientAdminLayout.tsx\`, \`src/lib/seed.ts\`)**: \`sendListingPreview\` va \`POST /listings/:id/approve\` yagona builderdan foydalanadi; \`GET /api/v1/admin/listings/:id/preview\` va \`GET /telegram-settings\` \`previewHtml\` qo‘shildi; Client Admin preview kartasi yangi 2-blockquote ko‘rinishga o‘tkazildi; publish xatosida e’lon \`ACTIVE\` ga o‘tmaydi.

## v2.11.0 — 2026-12-31
- **Global Hamyon API → Per-Tenant Hamyon API Migration**:
  - **Migratsiya va DB (\`drizzle/0002_per_tenant_hamyon_api.sql\`, \`src/db/schema.ts\`, \`src/lib/config-store.ts\`)**: Global \`HAMYON_API\` yozuvi o‘chirilmasdan \`is_enabled = false\` qilindi, runtime snapshotga global kalitlar yuklanmaydi va tenantlarga ko‘chirilmaydi. \`integration_settings\` jadvalida partial unique indexlar (\`integration_settings_tenant_type_uniq\`, \`integration_settings_global_type_uniq\`) qo‘shildi. \`tenant_settings\` namuna karta defaultlari olib tashlandi.
  - **Strict Per-Tenant Engine (\`src/lib/hamyon-engine.ts\`, \`src/lib/payments.ts\`)**: \`getTenantHamyonConfig(tenantId)\` va \`getTenantHamyonStatusSummary(tenantId)\` qo‘shildi; barcha \`tenant ?? global\` fallbacklari olib tashlandi; \`HamyonCallbackService\` mavjud orderda faqat \`order.tenantId\` sozlamasidan foydalanadi; \`HamyonApiClient.testConnection\` endi faqat aniq berilgan tenant credentiallarini tekshiradi (HTTPS + SSRF himoya).
  - **Super Admin API va RBAC (\`src/routes/super-admin.ts\`)**: \`GET /tenants/hamyon-list\`, \`GET/PUT /tenants/:tenantId/hamyon-settings\`, \`POST /tenants/:tenantId/hamyon-settings/test\` (\`SUPER_ADMIN\` majburiy; \`CLIENT_ADMIN\` → \`403\`). Legacy global \`PUT /hamyon/settings\` va \`POST /hamyon/test-connection\` \`410 Gone\` qaytaradi; global \`GET\` maxfiy kalitsiz \`globalDisabled: true\` qaytaradi.
  - **Super Admin UI va WebApp (\`src/components/HamyonSettingsTab.tsx\`, \`src/pages/SuperAdminLayout.tsx\`, \`src/routes/webapp.ts\`, \`src/routes/client-admin.ts\`, \`src/routes/payments.ts\`, \`src/lib/telegram-bot-engine.ts\`)**: Global faolsiz banner, \`Tenantni tanlang\` selektori, status badge’lar, AES-256-GCM maskalangan \`Shop Key\` (bo‘sh input eskisini o‘chirmaydi), 16 xonali karta raqami va karta egasi, read-only \`Prepare\`/\`Complete\` URL va \`Ulanishni tekshirish\`. \`Bot Constructor\` va \`Client Adminlar\` jadvallariga \`Hamyon API\` tugmasi qo‘shildi.
  - *Cheklov*: Jonli PostgreSQL migratsiyasi va real Hamyon API ulanish testi ushbu muhitda \`SQL_HOST\` va real Hamyon kalitlari yo‘qligi sababli \`NOT RUN\`.

## v2.10.0 — 2026-12-31
- **Telegram WebApp Premium Payment Experience (Hamyon API | Aniq summa | Anti-collision | Real-time status)**:
  - **Botdan to‘g‘ridan-to‘g‘ri to‘lov oynasiga o‘tish**: \`src/lib/telegram-bot-engine.ts\` da \`buildListingPaymentWebAppUrl\` endi \`/webapp/<slug>?tab=payment&listingId=<id>[&orderId=<activeId>]\` formatida URL yaratadi. \`sendListingPreview\` mavjud faol orderni (\`PaymentOrchestrator.findActiveListingOrder\`) qidirib URL ga qo‘shadi; ortiqcha menyulardan o‘tish talab qilinmaydi.
  - **Backend lookup & dublikat buyurtma himoyasi**: \`src/lib/hamyon-engine.ts\` ga \`findActiveListingOrder\` va \`findBlockingListingOrder\` qo‘shildi (mavjud \`createOrder\`, \`fulfillPaidOrderAtomic\`, MD5 imzo, \`timingSafeEqual\`, \`pg_advisory_xact_lock\`, callback dedup va reconciliation mantiqlari o‘zgartirilmadi). \`src/routes/webapp.ts\` ga owner/tenant-scoped \`GET /api/v1/webapp/:slug/payments/:orderId\` va \`POST /api/v1/webapp/:slug/payments/ensure-listing-order\` (single-flight himoya, \`DRAFT\` → \`PENDING_PAYMENT\` atomar o‘tish, server-side fee hisoblash, \`PAID\` / \`RECONCILIATION_REQUIRED\` / \`CANCEL_REQUESTED\` / faol order reuse) qo‘shildi; \`check\` va \`cancel\` javoblariga \`listing\` va \`serverNow\` qo‘shildi.
  - **Premium Fintech UI (\`src/components/PaymentExperience.tsx\`)**: Visual bank kartasi (\`HAMYON\`, real karta raqami guruhlangan holda + \`Nusxalash\`, soxta karta raqamisiz, real karta egasi yoki \`Ma’lumot mavjud emas\`), katta emerald glow aniq summa kartasi (anti-collision qo‘shimchasi bilan, \`Summani nusxalash\` plain integer), amber ogohlantirish banneri, server \`expiresAt\` + \`serverNow\` ga asoslangan 5 daqiqalik taymer va progress bar (refresh & background tab’dan tiklanadi, tugaganda server check yuboradi), buyurtma ma’lumotlari (\`orderCode\`, \`paymentId\` + copy), ehtiyotkor 6s owner-scoped polling (terminal status / hidden tab / unmount’da to‘xtaydi), \`✅ To‘lovni tekshirish\`, \`Bekor qilish\`, xavfsiz retry (faqat \`CANCELLED\`/\`EXPIRED\`/\`FAILED\` va ruxsat etilgan listing holatida), \`RECONCILIATION_REQUIRED\` va haqiqiy backend holatiga asoslangan \`PAID\` muvaffaqiyat ekrani.
  - **WebApp integratsiyasi (\`src/pages/WebAppMarketplace.tsx\`)**: \`tab=payment\` to‘liq ekranli to‘lov ko‘rinishi qo‘shildi, eski modal olib tashlandi; \`Mening e’lonlarim\` ga \`PENDING_PAYMENT\`/\`DRAFT\` uchun \`To‘lash\` tugmasi qo‘shildi; yangi Hamyon e’loni, top-up va buyurtmalar ro‘yxati to‘g‘ridan-to‘g‘ri \`tab=payment\` ga yo‘naltiriladi; Telegram \`BackButton\` \`PENDING\` orderni buzmasdan orqaga qaytadi.
  - *Xavfsizlik*: \`tenant_id\`, \`user_id\`, \`listing_id\`, \`order_id\` barchasi serverda tekshiriladi; \`efm_webapp_sid\` va \`initData\` autentifikatsiyasi saqlanadi; token/shopKey frontendga chiqmaydi.
  - *Fayllar*: \`src/lib/hamyon-engine.ts\`, \`src/routes/webapp.ts\`, \`src/lib/telegram-bot-engine.ts\`, \`src/components/PaymentExperience.tsx\`, \`src/pages/WebAppMarketplace.tsx\`, \`AGENTS.md\`, \`src/lib/knowledge-center.ts\`, \`PROGRESS.md\`, \`DECISIONS.md\`.
  - *Cheklov*: Jonli PostgreSQL va real Hamyon API integratsiya testlari ushbu muhitda \`SQL_HOST\` va production Hamyon credentiallari bo‘lmagani sababli \`NOT RUN\`.

## v2.9.1 — 2026-12-31
- **E’lon to‘lovi uchun yagona Telegram WebApp tugmasi (\`💳 To'lov qilish\`)**:
  - \`src/lib/telegram-bot-engine.ts\`: \`sendListingPreview\` («E’lon tayyor!») xabaridan \`💰 Balansdan to‘lash (...)\` va \`💳 Hamyon API orqali to‘lash\` inline tugmalari olib tashlandi; o‘rniga faqat bitta \`💳 To'lov qilish\` inline \`web_app\` tugmasi qo‘shildi. To‘lov izoh matni aniq \`"To'lovni amalga oshirish uchun quyidagi «To'lov qilish» tugmasini bosing. To'lov tasdiqlangach e'loningiz moderatsiyaga yuboriladi."\` ga o‘zgartirildi. \`🔙 Orqaga\` (\`fsm:back\`) va \`❌ Bekor qilish\` (\`fsm:cancel\`) tugmalari hamda barcha mavjud to‘lov backend mantiqlari/handlerlari saqlanib qoldi.
  - **Dinamik URL builder (\`buildListingPaymentWebAppUrl\`)**: (1) \`platform.frontend_public_url\`, (2) fallback \`platform.webapp_domain\` (sxema yo‘q bo‘lsa \`https://\`). HTTPS, preview/local host rad etish (\`isPreviewOnlyHost\`), \`tenant.slug\` format validatsiyasi va trailing slash normallashtirish. \`listingId\` mavjud bo‘lsa \`/webapp/<slug>?tab=my&listingId=<id>\`, aks holda \`/webapp/<slug>?tab=balance\`. URL yoki tenant noto‘g‘ri/bo‘sh bo‘lsa \`web_app\` tugmasi ham, eski to‘lov tugmalari ham chiqarilmaydi; \`webhookLogs\` ga maxfiy ma’lumotlarsiz xato yoziladi (\`webapp_payment_url_missing\`), FSM holati va qoralama e’lon saqlanadi.
  - \`src/pages/WebAppMarketplace.tsx\`: \`useSearchParams\` orqali \`?tab=my|mine|balance|...\` va \`?listingId=<id>\` qo‘llab-quvvatlandi (autentifikatsiya uchun query param’larga ishonilmaydi; faqat joriy autentifikatsiyalangan foydalanuvchining \`meData.listings\` dagi o‘z e’loni ajratib ko‘rsatiladi).
  - *Tor istisno*: Bu \`v2.7.0\` dagi umumiy inline \`web_app\` taqiqiga yagona tor istisno (faqat «E’lon tayyor!» bosqichidagi \`💳 To'lov qilish\` tugmasi). Boshqa bot xabarlari uchun umumiy ruxsat berilmaydi.
  - *Fayllar*: \`src/lib/telegram-bot-engine.ts\`, \`src/pages/WebAppMarketplace.tsx\`, \`AGENTS.md\`, \`src/lib/knowledge-center.ts\`, \`PROGRESS.md\`, \`DECISIONS.md\`.
  - *Tekshiruv*: Unit testlar (\`npx tsx -e\`), \`npm run lint\`, \`npx tsc --noEmit\`, \`npm run build\`. Jonli PostgreSQL/Telegram API testlari ushbu muhitda \`SQL_HOST\` yo‘qligi sababli \`NOT RUN\`.

## v2.9.0 — 2026-12-31
- **WebApp «Yangi e’lon joylash» Premium Fintech + eFootball Marketplace UI Redesign**:
  - **Dizayn o‘zgarishlari**: Uzun bitta forma o‘rniga ixcham \`rounded-2xl\` kartochkali tuzilma (E’lon turi segmented switch, Asosiy ma’lumotlar \`grid-cols-2\` Narx/OVR, Akkaunt xususiyatlari interaktiv toggle chiplar \`Google / Game Center / Obmen mumkin / Faqat obmen\`, Rasmlar, Qo‘shimcha izoh \`rows=3\` va counter, To‘lov usuli radio-kartalar + Fintech receipt). Header \`py-2.5 px-4\` va balans pill bilan ixchamlashtirildi.
  - **Submit tugmalari dublikati bartaraf etildi**: Telegram WebApp ichida (\`initData\` + SDK \`MainButton\` faol) forma ichidagi ichki submit tugmasi olib tashlandi; faqat \`MainButton\` ishlaydi (\`submittingRef\` double-submit himoyasi, \`submitListingRef\` orqali Tahrirlash va Ko‘rinishi rejimlari ikkalasidan ham yuborish, unmount’da \`hide()\`). Browser fallback uchun alohida bitta submit tugmasi qoldirildi.
  - **Server-only narx**: Dastlabki hardcoded \`3000\` olib tashlandi; \`calculatedFee: number | null\` + \`feeLoading\`/\`feeError\` faqat \`POST /api/v1/webapp/:slug/calculate-fee\` javobidan olinadi.
  - **ImageUploader yaxshilanishlari**: \`LocalImageUploader\` va \`ServerImageUploader\` dashed emerald dropzone, \`0/8\` badge, \`grid-cols-4 gap-2\` kvadrat preview, touch-friendly o‘chirish/tartiblash tugmalari, aniq \`accept="image/jpeg,image/png,image/webp,image/gif"\` va duplicate fayl himoyasi bilan yangilandi. Barcha multipart fieldlar va validatsiya saqlandi.
  - **Live Preview & Tahrirlash/Ko‘rinishi**: Mobil ekranlarda ixcham \`Tahrirlash | Ko‘rinishi\` switch, desktop \`lg:\` da 2-ustunli sticky real vaqt Marketplace/Telegram preview kartasi (rasm yo‘qligida gradient placeholder, rasm bo‘lsa cover + count, OVR, narx \`tabular-nums\`, Google/GC/Obmen va ixtiyoriy izoh).
  - **Safe-area va responsive**: Telegram \`safeAreaInset\` / \`contentSafeAreaInset\` eventlari CSS o‘zgaruvchilarga bog‘landi (unmount’da \`offEvent\`), asosiy kontentda \`pb-[calc(7rem+safe-area)]\`, bottom navda \`pb-[safe-area]\` va \`overflow-x-hidden\` qo‘llandi.
  - *Backend/Auth*: Backend API kontraktlari, multipart upload, \`efm_webapp_sid\` va \`initData\` autentifikatsiyasiga tegilmadi.
  - *Fayllar*: \`src/components/ImageUploader.tsx\`, \`src/pages/WebAppMarketplace.tsx\`, \`AGENTS.md\`, \`src/lib/knowledge-center.ts\`, \`PROGRESS.md\`, \`DECISIONS.md\`.
  - *Tekshiruvlar*: \`npm run lint\` (\`tsc --noEmit\`) va \`npm run build\` natijalari yakuniy hisobotda qayd etilgan.

## v2.8.0 — 2026-12-31
- **Telegram Bot Chat-First FSM, Media Group Buffering, BYTEA Image Upload & WebApp Navigation Fix**:
  - WebApp yuqori chap \`←\` (\`/login\`) tugmasi olib tashlandi; ichki navigatsiya faqat 6 bo‘lim orasida ishlaydi; \`efm_webapp_sid\` cookie yo‘li \`/api/v1\` ga o‘zgartirildi.
  - \`src/lib/telegram-bot-engine.ts\`: barcha majburiy WebApp matnlari olib tashlandi; to‘liq 10-bosqichli \`➕ Elon berish\` FSM (\`🔙 Orqaga\`, \`❌ Bekor qilish\`), \`📁 Elonlarim\` inline filter/pagination (\`🤷‍♂️ Sizda aktiv elon topilmadi!\`), \`💰 Balans\` + Hamyon top-up, \`👮 Adminlar\`, \`💰 Elon narxlari\`, persistent \`telegram_processed_updates\` dedup va \`telegram_media_group_buffer\` (~1.25s debounce, atomar claim, \`message_id\` tartiblash, 8-rasm chegarasi).
  - \`src/lib/multipart.ts\`, \`src/lib/image-storage.ts\`, \`src/routes/media.ts\`, \`drizzle/0001_media_bytea_and_bot_fsm.sql\`: haqiqiy rasmlarni PostgreSQL \`BYTEA\` da saqlash, MIME + magic-bytes tekshiruvi, SVG/HTML rad etish, HMAC signed URLlar, tartiblash/o‘chirish API.
  - \`src/components/ImageUploader.tsx\`, \`src/pages/WebAppMarketplace.tsx\`, \`src/pages/ClientAdminLayout.tsx\`: URL kiritish o‘rniga haqiqiy fayl yuklash (1–8 ta, preview/delete/reorder) va ko‘p rasmli galereya (\`ListingImageGallery\`). Kanalga tasdiqlashda \`sendPhoto\` / \`sendMediaGroup\` multipart binary va \`ownerUsername\` qo‘shildi.
  - *Fayllar*: \`drizzle/0001_media_bytea_and_bot_fsm.sql\`, \`src/db/schema.ts\`, \`src/lib/multipart.ts\`, \`src/lib/image-storage.ts\`, \`src/lib/telegram.ts\`, \`src/lib/telegram-bot-engine.ts\`, \`src/routes/media.ts\`, \`src/routes/webapp.ts\`, \`src/routes/client-admin.ts\`, \`server.ts\`, \`src/components/ImageUploader.tsx\`, \`src/pages/WebAppMarketplace.tsx\`, \`src/pages/ClientAdminLayout.tsx\`, \`AGENTS.md\`, \`src/lib/knowledge-center.ts\`, \`PROJECT_MASTER.md\`, \`PROGRESS.md\`, \`DECISIONS.md\`, \`ROADMAP.md\`.

## v2.7.0 — 2026-12-31
- **Barcha inline \`web_app\` tugmalari olib tashlandi va markaziy \`TelegramMenuButtonService\` joriy etildi** (*Izoh: v2.9.1 / ADR-016 da faqat «E’lon tayyor!» bosqichidagi \`💳 To'lov qilish\` tugmasi uchun yagona tor istisno kiritilgan*): Telegram botning barcha xabarlaridan (\`/start\`, \`/help\`, \`➕ Elon berish\`, \`📁 Elonlarim\`, \`👮 Adminlar\`, \`💰 Balans\`, \`💰 Elon narxlari\`) inline \`web_app\` tugmalari butunlay olib tashlandi; oddiy biznes tugmalari (masalan, broadcast \`url:\`) va 3 qatorli Reply Keyboard (5 ta tugma) to‘liq saqlandi. \`src/lib/telegram-menu-button.ts\` servisi yaratildi (retry/backoff, 1.5s rate guard, 60s \`/start\` cooldown, token scrubbing, admin-path va cross-tenant URL himoyasi, per-bot izolyatsiya). \`telegram_bots\` jadvaliga \`menu_button_type\`, \`menu_button_status\`, \`menu_button_config_version\` ustunlari qo‘shildi. \`setChatMenuButton\` barcha 4 ta hayot sikli nuqtasida chaqiriladi: (1) backend startup (\`syncAllActiveBots\`), (2) yangi bot yaratish, (3) webhook ulash/qayta ulash/token almashtirish (webhook holatidan mustaqil), (4) \`/start\` komandasi (\`ensureMenuButtonOnStart\`). *Cheklov*: Telegram Bot API da \`message_id\` saqlanmagan tarixiy eski xabarlarni ommaviy tahrirlab bo‘lmaydi; \`telegramEditMessageReplyMarkup\` yordamchisi qo‘shildi.
- *Fayllar*: \`src/db/schema.ts\`, \`src/lib/telegram.ts\`, \`src/lib/telegram-menu-button.ts\`, \`src/routes/webapp.ts\`, \`src/routes/super-admin.ts\`, \`server.ts\`, \`src/components/SystemSettingsPanel.tsx\`, \`AGENTS.md\`, \`src/lib/knowledge-center.ts\`.

## v2.6.0 — 2026-12-31
- **Telegram Menu Button («Ilovani ochish») va User WebApp oqimi (2.1-bo‘lim)**: Har bir tenant botiga \`setChatMenuButton\` (\`type: 'web_app'\`, \`text: 'Ilovani ochish'\`) avtomatik ulanadi va Super Admin → Telegram botlar bo‘limidan boshqariladi/tekshiriladi (\`getChatMenuButton\`). Oddiy foydalanuvchilar uchun login/parol/SMS yo‘q — backend \`Telegram.WebApp.initData\` HMAC-SHA256 + \`auth_date\` kriptografik tekshiruvidan so‘ng alohida \`webapp_sessions\` jadvalida (SHA-256 hash) HttpOnly cookie (\`efm_webapp_sid\`) + xotiradagi \`X-WebApp-Session\` yaratadi. \`GET /me\` tasdiqlanmagan brauzerga shaxsiy ma’lumot qaytarmaydi; barcha private POST/PUT endpointlar \`401\` va tenant/bot bloklanganda \`403\` bilan himoyalangan. Chatdagi barcha 5 Reply Keyboard tugmasi saqlanib, real DB bilan sinxron ishlaydi. WebApp 6 bo‘lim bilan kengaytirildi (Bozor, E’lon berish, E’lonlarim + tahrirlash/bekor qilish, Balans + buyurtmalar tarixi, Adminlar, Narxlar + kalkulyator) va Telegram SDK (\`BackButton\`, \`MainButton\`, \`themeParams\`, \`HapticFeedback\`) ulandi.
- *Fayllar*: \`src/db/schema.ts\`, \`src/lib/crypto.ts\`, \`src/lib/telegram.ts\`, \`src/routes/webapp.ts\`, \`src/routes/super-admin.ts\`, \`src/components/SystemSettingsPanel.tsx\`, \`src/pages/WebAppMarketplace.tsx\`, \`src/lib/knowledge-center.ts\`.

## v2.5.0 — 2026-12-31
- **Rasmiy Hamyon API (\`hamyon-api.uz\`) to‘liq integratsiyasi**: \`src/lib/hamyon-engine.ts\` moduli yaratildi (\`application/x-www-form-urlencoded\`, \`POST /payment/create\`, \`GET /payment/status\`, \`POST /payment/cancel\`, MD5 imzo \`md5(shop_id + payment_id + amount + shop_key)\` + \`timingSafeEqual\`). \`payment_callbacks\` jadvali va \`payment_orders\`/\`payment_transactions\` kengaytmalari Cloud SQL da qo‘llandi. \`pg_advisory_xact_lock\` bilan atomar anti-collision (\`+1..+99 so‘m\`), idempotent retry dedup, kechikkan \`paid\` → \`RECONCILIATION_REQUIRED\`, Super Admin monitoring paneli (\`/super-admin/hamyon\`), \`HamyonSettingsTab\` (AES-256-GCM Replace Secret), Client Admin tenant-isolated to‘lov statistikasi va WebApp 5 daqiqalik taymer + \`Bekor qilish\` tugmasi qo‘shildi. *Cheklov*: rasmiy hujjatda alohida auth-ping va create-idempotency key ko‘rsatilmagani uchun ulanish testi read-only \`GET /payment/status\` orqali bajariladi, timeout holatida esa qayta yaratish o‘rniga \`RECONCILIATION_REQUIRED\` belgilanadi.
- *Fayllar*: \`src/db/schema.ts\`, \`src/lib/config-store.ts\`, \`src/lib/hamyon-engine.ts\`, \`src/lib/payments.ts\`, \`src/routes/payments.ts\`, \`src/routes/super-admin.ts\`, \`src/routes/client-admin.ts\`, \`src/routes/webapp.ts\`, \`src/components/HamyonSettingsTab.tsx\`, \`src/components/HamyonMonitoringPanel.tsx\`, \`src/components/SystemSettingsPanel.tsx\`, \`src/pages/SuperAdminLayout.tsx\`, \`src/pages/WebAppMarketplace.tsx\`, \`server.ts\`, \`src/lib/help-registry.ts\`, \`src/lib/knowledge-center.ts\`.

## v2.4.1 — 2026-12-31
- **Telegram webhook va bot javoblarini mustahkamlash**: \`isPreviewOnlyHost\` / \`getRequestBaseUrl\` qo‘shildi; \`reconnect-webhook\` endi eski \`ais-dev-\` preview URL o‘rniga haqiqiy HTTPS domenga yangilaydi, \`getMe\` orqali o‘zgargan bot nomini sinxronlaydi va \`lastErrorMessage\` ni haqiqatda saqlaydi. Token almashtirilganda webhook avtomatik qayta ulanadi. Webhook handler \`/start <payload>\`, \`/help\`, HTML/WebApp fallback va xatolarni \`webhook_logs\` / \`lastError\` ga yozishni qo‘llab-quvvatlaydi. Super Admin **Bot Constructor** jadvalida preview URL ogohlantirishi va xato matni ko‘rsatiladi.
- *Fayllar*: \`src/lib/config-store.ts\`, \`src/routes/super-admin.ts\`, \`src/routes/webapp.ts\`, \`src/pages/SuperAdminLayout.tsx\`, \`src/lib/knowledge-center.ts\`.

## v2.4.0 — 2026-12-31
- **Project Knowledge Center (\`📚 Loyiha xotirasi\`)** qo‘shildi: faqat \`SUPER_ADMIN\` uchun backend/frontend darajada himoyalangan 16 bo‘limli texnik xotira, jonli kod/DB skaneri, nomuvofiqliklar nazorati, qidiruv, to‘liq/bo‘laklab nusxalash, Markdown & JSON eksport.
- **\`AGENTS.md\`** doimiy majburiy qoidalar fayli yaratildi.
- *Fayllar*: \`AGENTS.md\`, \`src/lib/knowledge-center.ts\`, \`src/components/ProjectKnowledgeCenter.tsx\`, \`src/routes/super-admin.ts\`, \`src/pages/SuperAdminLayout.tsx\`, \`src/lib/help-registry.ts\`.

## v2.3.0 — 2026-12-31
- **AI tezlik va SSE streaming**: \`POST /api/v1/ai-assistant/chat/stream\`, \`thinking_level: minimal\`, 15s timeout, 700 token, 6 history turn, \`gemini-3.5-flash-lite\` preseti.
- **Avtomatik AI tushuntirish + 100% qamrov**: Super Admin va Client Admin panellaridagi barcha ichki tab, jadval ustuni (\`ColLabel\`), grafik, modal input va checkboxlarga \`?\` tugmalari qo‘shildi.
- *Fayllar*: \`src/lib/ai-assistant.ts\`, \`src/routes/ai-assistant.ts\`, \`src/contexts/HelpContext.tsx\`, \`src/components/AiChatDrawer.tsx\`, \`src/components/AiSettingsTab.tsx\`, \`src/components/HelpButton.tsx\`, \`src/pages/SuperAdminLayout.tsx\`, \`src/pages/ClientAdminLayout.tsx\`.

## v2.2.0 — 2026-12-31
- **Context-Aware AI Assistant (7-bo‘lim)** dastlabki versiyasi: \`ai_conversations\`, \`ai_messages\`, \`HELP_REGISTRY\`, \`HelpButton\`, \`AiChatDrawer\`, \`AiSettingsTab\`.
- *Fayllar*: \`src/db/schema.ts\`, \`src/lib/ai-assistant.ts\`, \`src/lib/help-registry.ts\`, \`src/routes/ai-assistant.ts\`.

## v2.1.0 — 2026-12-31
- **DB-Driven Configuration (6-bo‘lim)**: 27 ta \`system_settings\`, \`integration_settings\`, audit loglar, versiyalar va \`SystemSettingsPanel.tsx\`.
- **Dinamik Telegram kanal va garant adminlar (5.2-bo‘lim)**: \`tenant_guarantor_admins\`, jonli \`getChatMember\` tekshiruvi va dinamik HTML post generatori.

## v2.0.0 — 2026-12-31
- **Auth & RBAC (2-qism)** va **Multi-Tenant eFootball Market SaaS (1-qism)** to‘liq bazasi: 40 ta PostgreSQL jadvali, Bot Constructor, Client Admin panel, WebApp Marketplace, Hamyon adapteri va WebSocket.`,
    },
  ];

  const verifiedSectionsCount = sections.filter((s) => s.verificationStatus === 'VERIFIED').length;
  const unverifiedSections = sections
    .filter((s) => s.verificationStatus !== 'VERIFIED')
    .map((s) => `${s.title} (${s.verificationStatus})`);

  const syncStatus: KnowledgeSnapshot['syncStatus'] = !dbMeta.connected
    ? 'PARTIAL'
    : discrepancies.some((d) => d.severity === 'HIGH') || undocEndpoints.length > 0 || undocFiles.length > 0 || undocTables.length > 0
      ? 'DRIFT_DETECTED'
      : 'OK';

  const tempSnapshot: KnowledgeSnapshot = {
    version: KNOWLEDGE_VERSION,
    projectName: 'eFootball Market SaaS',
    lastUpdated: KNOWLEDGE_LAST_UPDATED,
    lastSyncedAt: nowIso,
    syncStatus,
    sectionsCount: sections.length,
    verifiedSectionsCount,
    unverifiedSections,
    codeStats: {
      filesCount: files.length,
      totalLines,
      endpointsCount: endpoints.length,
      dbTablesInSchema: tables.length,
      dbTablesLive: dbMeta.connected ? dbMeta.liveTables.size : null,
      dependenciesCount: Object.keys(pkg.deps).length,
      devDependenciesCount: Object.keys(pkg.devDeps).length,
      systemSettingsCount: dbMeta.settingsRows.length,
      integrationsCount: dbMeta.integrations.length,
      helpRegistryCount,
    },
    undocumentedItems: {
      files: undocFiles,
      endpoints: undocEndpoints,
      tables: undocTables,
    },
    discrepancies,
    sections,
    fullMarkdownSizeBytes: 0,
    copyChunksCount: 1,
    dbConnected: dbMeta.connected,
  };

  const fullMd = buildFullMarkdown(tempSnapshot);
  const chunks = buildMarkdownCopyChunks(tempSnapshot);
  tempSnapshot.fullMarkdownSizeBytes = Buffer.byteLength(fullMd, 'utf8');
  tempSnapshot.copyChunksCount = chunks.length;

  cachedSnapshot = tempSnapshot;
  return cachedSnapshot;
}

export function buildFullMarkdown(snapshot: KnowledgeSnapshot): string {
  const header = `# ${snapshot.projectName} — TO‘LIQ TEXNIK XOTIRA (PROJECT KNOWLEDGE CENTER)

- **Versiya**: \`${snapshot.version}\`
- **Oxirgi yangilanish**: \`${snapshot.lastUpdated}\`
- **Oxirgi sinxronizatsiya**: \`${snapshot.lastSyncedAt}\`
- **Sinxronizatsiya holati**: \`${snapshot.syncStatus}\`
- **Bo‘limlar soni**: ${snapshot.sectionsCount} (tasdiqlangan: ${snapshot.verifiedSectionsCount})
- **Real kod statistikasi**: ${snapshot.codeStats.filesCount} fayl | ${snapshot.codeStats.totalLines.toLocaleString('en-US')} qator | ${snapshot.codeStats.endpointsCount} API endpoint | ${snapshot.codeStats.dbTablesInSchema} DB jadval | ${snapshot.codeStats.dependenciesCount} dependency
- **Xavfsizlik eslatmasi**: Hech qanday maxfiy API kalit, token, parol yoki secret qiymati eksport qilinmagan.

---
`;

  const discrepanciesBlock = snapshot.discrepancies.length
    ? `\n## Aniqlangan nomuvofiqliklar va nazorat eslatmalari (${snapshot.discrepancies.length})\n` +
      snapshot.discrepancies
        .map(
          (d) =>
            `- **[${d.severity}] ${d.area} — ${d.title}**: ${d.detail} *Tavsiya*: ${d.recommendation}`,
        )
        .join('\n') +
      '\n\n---\n'
    : '';

  const body = snapshot.sections.map((s) => s.contentMarkdown).join('\n\n---\n\n');
  return scrubSecretsFromText(`${header}${discrepanciesBlock}\n${body}\n`);
}

export function buildMarkdownCopyChunks(snapshot: KnowledgeSnapshot, maxChars = 42000): string[] {
  const full = buildFullMarkdown(snapshot);
  if (full.length <= maxChars) return [full];

  const chunks: string[] = [];
  let current = `# ${snapshot.projectName} — Texnik Xotira (${snapshot.version}) [1-qism]\n\n`;
  for (const section of snapshot.sections) {
    const addition = `${section.contentMarkdown}\n\n---\n\n`;
    if (current.length + addition.length > maxChars && current.length > 200) {
      chunks.push(scrubSecretsFromText(current));
      current = `# ${snapshot.projectName} — Texnik Xotira (${snapshot.version}) [${chunks.length + 1}-qism]\n\n`;
    }
    current += addition;
  }
  if (current.trim().length > 0) chunks.push(scrubSecretsFromText(current));
  return chunks;
}

export function buildExportJson(snapshot: KnowledgeSnapshot) {
  return {
    meta: {
      projectName: snapshot.projectName,
      version: snapshot.version,
      lastUpdated: snapshot.lastUpdated,
      lastSyncedAt: snapshot.lastSyncedAt,
      syncStatus: snapshot.syncStatus,
      sectionsCount: snapshot.sectionsCount,
      verifiedSectionsCount: snapshot.verifiedSectionsCount,
      unverifiedSections: snapshot.unverifiedSections,
      secretValuesIncluded: false,
    },
    codeStats: snapshot.codeStats,
    undocumentedItems: snapshot.undocumentedItems,
    discrepancies: snapshot.discrepancies,
    sections: snapshot.sections.map((s) => ({
      ...s,
      contentMarkdown: scrubSecretsFromText(s.contentMarkdown),
    })),
  };
}
