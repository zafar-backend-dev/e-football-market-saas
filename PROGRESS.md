# PROGRESS.md — Tuzatishlar jurnali (v2.8.0)

## Bajarilgan (2026-12-31)
1. **WebApp navigatsiya va auth ajratilishi**: `WebAppMarketplace.tsx` dan `/login` ga olib boruvchi `←` tugmasi olib tashlandi; `efm_webapp_sid` cookie yo‘li `/api/v1` ga o‘zgartirildi.
2. **Chat-first Telegram bot FSM**: `src/lib/telegram-bot-engine.ts` yaratildi va `/api/v1/webhooks/telegram/:tenantId` fast-ACK orqali ulandi. Barcha majburiy WebApp matnlari olib tashlandi.
3. **Media Group & `file_id`/`getFile`**: Eng yuqori o‘lchamli rasm yuklab olinadi (`getFile` + timeout/retry/token scrub), `telegram_media_group_buffer` orqali 1.25s debounce, atomar claim, 8 rasm chegarasi va bitta umumiy javob.
4. **PostgreSQL `BYTEA` rasm saqlash va Media API**: `drizzle/0001_media_bytea_and_bot_fsm.sql`, `src/lib/multipart.ts`, `src/lib/image-storage.ts`, `src/routes/media.ts`.
5. **Haqiqiy rasm yuklash UI & galereya**: `src/components/ImageUploader.tsx` yaratildi, `WebAppMarketplace.tsx` va `ClientAdminLayout.tsx` ga ulandi.
6. **Telegram kanalga multi-image nashr**: `client-admin.ts` (`POST /listings/:id/approve`) endi 1 rasmni `telegramSendPhotoBinary`, 2–8 rasmni `telegramSendMediaGroupBinary` orqali va `ownerUsername` bilan yuboradi.
7. **Hujjatlar**: `AGENTS.md`, `src/lib/knowledge-center.ts` (v2.8.0), `PROJECT_MASTER.md`, `PROGRESS.md`, `DECISIONS.md`, `ROADMAP.md` yangilandi/yaratildi.

## Test holati
- **Avtomatlashtirilgan unit/mock testlar**: multipart parser, magic-bytes MIME tekshiruvi, narx parseri, HMAC signed URL tokenlari, Telegram binary senderlari (mocked `fetch`), `grep` audit, `tsc --noEmit` va production build tekshiriladi.
- **Jonli PostgreSQL / Telegram API**: Ushbu konteynerda `SQL_HOST` sozlanmaganligi sababli jonli migratsiya va real bot chat testlari alohida ish muhitida bajarilishi kerak.

## v2.9.0 — WebApp «Yangi e’lon joylash» Premium UI Redesign (2026-12-31)
1. **Dublikat submit tugmasi bartaraf etildi**: Telegram WebApp ichida faqat SDK `MainButton` ishlaydi (`submittingRef` + `submitListingRef` + unmount `hide()`), brauzerda esa faqat bitta fallback submit tugmasi.
2. **Server-only narx**: Hardcoded `3000` olib tashlandi; `calculatedFee: number | null` + `feeLoading`/`feeError` `/calculate-fee` API dan olinadi.
3. **Kartochkali Fintech + eFootball dizayn**: Segmented E’lon turi switch, `grid-cols-2` Narx/OVR, interaktiv toggle chiplar (Google, Game Center, Obmen mumkin, Faqat obmen), izoh counter (`1500`), radio-karta to‘lov usullari va Fintech receipt.
4. **ImageUploader qayta dizayni**: Dashed emerald dropzone, `0/8` badge, `grid-cols-4` kvadrat preview, touch-friendly o‘chirish/tartiblash va duplicate fayl tekshiruvi (`src/components/ImageUploader.tsx`).
5. **Live Preview & Safe-area**: `Tahrirlash | Ko‘rinishi` mobil switch, desktop sticky live preview karta, Telegram `safeAreaInset`/`contentSafeAreaInset` sinxronizatsiyasi (`offEvent` cleanup), `overflow-x-hidden` va `pb-28`+safe-area.
6. **Backend/Auth**: Hech bir backend API, multipart kontrakt, `efm_webapp_sid` yoki `initData` mantiqiga tegilmadi.

## v2.9.1 — E’lon to‘lovi uchun yagona Telegram WebApp tugmasi (2026-12-31)
1. **«E’lon tayyor!» inline tugmalari**: `💰 Balansdan to‘lash (...)` va `💳 Hamyon API orqali to‘lash` tugmalari `sendListingPreview` dan olib tashlandi; o‘rniga faqat bitta `💳 To'lov qilish` inline `web_app` tugmasi va yangi izoh matni qo‘shildi. `🔙 Orqaga` (`fsm:back`) va `❌ Bekor qilish` (`fsm:cancel`) saqlandi.
2. **Dinamik URL va xavfsizlik**: `buildListingPaymentWebAppUrl` (`platform.frontend_public_url` → `platform.webapp_domain`), HTTPS/non-preview/slug validatsiyasi, tenant izolyatsiyasi (`/webapp/<slug>?tab=my&listingId=<id>` yoki `?tab=balance`). URL bo‘sh/noto‘g‘ri bo‘lsa `web_app` va eski tugmalar chiqarilmaydi, `webhookLogs` ga xavfsiz qayd yoziladi va FSM/qoralama saqlanadi.
3. **WebApp query navigatsiya**: `src/pages/WebAppMarketplace.tsx` `?tab=` va `?listingId=` ni o‘qiydi (auth uchun ishonilmaydi; faqat autentifikatsiyalangan foydalanuvchining o‘z e’loni ajratib ko‘rsatiladi).
4. **Mavjud to‘lov mantiqlari**: Balansdan to‘lash, Hamyon API, top-up va callback handlerlar o‘zgartirilmadi.
5. **Hujjatlar**: `AGENTS.md` (6-qoidaga tor istisno), `src/lib/knowledge-center.ts` (`v2.9.1`, `ADR-016`, `v2.7.0` eslatma), `PROGRESS.md`, `DECISIONS.md` yangilandi.

## v2.10.0 — Telegram WebApp Premium Payment Experience (2026-12-31)
1. **Direct bot→payment oqimi**: `buildListingPaymentWebAppUrl` endi `/webapp/<slug>?tab=payment&listingId=<id>[&orderId=<activeId>]` ga yo‘naltiradi; `sendListingPreview` faol orderni qidirib URL ga qo‘shadi.
2. **Backend xavfsiz reuse va lookup**: `PaymentOrchestrator.findActiveListingOrder` / `findBlockingListingOrder`, `GET /api/v1/webapp/:slug/payments/:orderId`, `POST /api/v1/webapp/:slug/payments/ensure-listing-order` (single-flight guard, `DRAFT` → `PENDING_PAYMENT`, server-side fee, duplicate/PAID/RECONCILIATION/CANCEL_REQUESTED bloklash). `check` va `cancel` javoblariga `listing` va `serverNow` qo‘shildi.
3. **Fintech PaymentExperience UI (`src/components/PaymentExperience.tsx`)**: Bank kartasi (soxta rekvizitsiz), aniq summa + anti-collision izohi + plain-integer copy, amber ogohlantirish banneri, server `expiresAt`/`serverNow` taymer va progress bar, `orderCode`/`paymentId` copy, 6s owner-scoped polling, `✅ To‘lovni tekshirish`, `Bekor qilish`, xavfsiz retry, `RECONCILIATION_REQUIRED` va backend-tasdiqlangan `PAID` muvaffaqiyat ekrani.
4. **WebApp integratsiyasi**: Eski modal olib tashlandi; `tab=payment` qo‘shildi; `Mening e’lonlarim` da `To‘lash` tugmasi; Hamyon e’loni, top-up va buyurtmalar to‘g‘ridan-to‘g‘ri `tab=payment` ga ochiladi; `BackButton` `PENDING` orderni saqlaydi.
5. **Saqlangan mexanizmlar**: Hamyon API, MD5 + `timingSafeEqual`, `pg_advisory_xact_lock`, anti-collision, callback dedup, reconciliation, `efm_webapp_sid` va `initData` o‘zgartirilmadi.

## v2.11.0 — Global Hamyon API → Per-Tenant Hamyon API Migration (2026-12-31)
1. **Global Hamyon API faolsizlantirildi**: `drizzle/0002_per_tenant_hamyon_api.sql` va `src/lib/config-store.ts` global (`tenant_id IS NULL`) `HAMYON_API` yozuvini o‘chirmasdan `is_enabled = false` qiladi; eski to‘lov tarixi, global shifrlangan kalit va mavjud tenant sozlamalari saqlanadi; global kalit runtime snapshotga yuklanmaydi va tenantlarga ko‘chirilmaydi.
2. **Nol global fallback & `getTenantHamyonConfig(tenantId)`**: `src/lib/hamyon-engine.ts` va `src/lib/payments.ts` dan barcha `tenant ?? global` fallbacklari olib tashlandi. `CONFIGURED`, `DISABLED`, `NOT_CONFIGURED`, `INVALID_CONFIGURATION` va `DECRYPTION_FAILED` holatlari aniq ajratiladi. `HamyonCallbackService` mavjud buyurtmada faqat `order.tenantId` konfiguratsiyasidan foydalanadi.
3. **Partial unique index va yagona karta manbasi**: `integration_settings` jadvaliga `integration_settings_tenant_type_uniq` va `integration_settings_global_type_uniq` qo‘shildi. `tenant_settings` dagi namuna (`8600 0000 0000 0000` / `KARTA EGASI`) defaultlari olib tashlandi; Hamyon karta raqami (16 raqam) va egasi faqat shu tenantning `HAMYON_API` metadata’sida saqlanadi.
4. **Super Admin API va RBAC**: `GET /tenants/hamyon-list`, `GET/PUT /tenants/:tenantId/hamyon-settings`, `POST /tenants/:tenantId/hamyon-settings/test` (`SUPER_ADMIN` only, `CLIENT_ADMIN` → `403`, unauth → `401`). Legacy global PUT/test/diagnostics `410`/`GLOBAL_DISABLED` qaytaradi. `shopKey` AES-256-GCM bilan shifrlanadi va javoblarda hech qachon ochiq qaytmaydi.
5. **Super Admin UI**: `src/components/HamyonSettingsTab.tsx` global faolsizlantirish banneri, `Tenantni tanlang` selektori, status badge’lar, maskalangan `Shop Key`, 16 xonali karta inputi, read-only `Prepare`/`Complete` URL va `Ulanishni tekshirish` tugmasi bilan qayta yozildi. `Bot Constructor` va `Client Adminlar` jadvallariga `Hamyon API` tugmasi va modal qo‘shildi.
6. **PaymentExperience va tenant status**: `webapp.ts` va `client-admin.ts` endi tenantga mos `getTenantHamyonStatus(tenantId)` qaytaradi; `PaymentExperience.tsx` faqat order/tenantga tegishli real karta rekvizitlarini ko‘rsatadi.

## v2.12.0 — Telegram kanal e’lonlari uchun OLIGARCHBOI • SHOP Premium HTML shabloni (2026-12-31)
1. **Yagona HTML builder (`src/lib/telegram.ts`)**: `buildTelegramListingHtml(...)` yaratildi (`buildDynamicListingPostHtml` alias sifatida saqlandi). Exact struktura: `<b>#SOTILADI</b>`, `Narx`, `Obmen ko‘rish`, `Google &amp; Game Center`, `Murojaat`, ixtiyoriy izoh `<blockquote>` (bo‘sh bo‘lsa chiqmaydi) va garant adminlar + bot username umumiy `<blockquote>`.
2. **`<tg-emoji>` va xavfsiz fallback**: `renderTelegramEmoji`, `parseCustomEmojiMap`, `stripCustomEmojiTags`, `isValidCustomEmojiId` qo‘shildi. `src/lib/listing-template-config.ts` mavjud `global_templates` jadvalidan sxema migratsiyasisiz `listing_custom_emojis:<tenantId>` → `listing_custom_emojis` o‘qiydi. Telegram `CUSTOM_EMOJI` / entity xatosida `sendMessage`, `sendPhoto`, `sendPhotoBinary` va `sendMediaGroupBinary` oddiy emoji bilan bir marta avtomatik qayta urinadi.
3. **1024 ko‘rinadigan belgili caption himoyasi**: `telegramVisibleLength` va `ensureSafeTelegramCaptionHtml` raw HTML uzunligi emas, Telegram hisoblaydigan ko‘rinadigan matn uzunligini tekshiradi. Uzun izoh faqat birinchi `<blockquote>` ichida qisqartiriladi, teglar buzilmaydi.
4. **Preview va Publish birxilligi**: `src/lib/telegram-bot-engine.ts` (`sendListingPreview`) va `src/routes/client-admin.ts` (`POST /listings/:id/approve`) endi aynan bir xil builder va custom emoji loader’dan foydalanadi. Qo‘shimcha `GET /api/v1/admin/listings/:id/preview` endpointi va `GET /telegram-settings` `previewHtml` qo‘shildi. `ClientAdminLayout.tsx` dagi namuna karta ham yangi 2-blockquote ko‘rinishga o‘tkazildi.
5. **Seed va xavfsizlik**: `src/lib/seed.ts` da `listing_format` va `listing_custom_emojis` yangilandi; tokenlar loglardan `[REDACTED]` bilan tozalanadi; publish xatosida e’lon `ACTIVE` holatiga o‘tkazilmaydi.

## v2.13.0 — `PaymentExperience.tsx` TranzaksiyalarBot uslubidagi Fintech UI (Light + Dark Mode) (2026-12-31)
1. **Minimal Fintech dizayn (`src/components/PaymentExperience.tsx`)**: `max-w-md mx-auto px-4 py-6`, Light (`bg-slate-50`, `bg-white`, `border-slate-200/60`) va Dark (`bg-[#0f172a]`, `bg-[#1e293b]`, `border-slate-700/50`) rejimlariga to‘liq moslashtirildi.
2. **Header va summa**: `ShieldCheck` + `tenant.name`, vizual `UZ | RU | EN` ko‘rsatkichi (i18n backend mavjud emasligi sababli `UZ` faol vizual indikator sifatida), `Buyurtma №`, `text-3xl font-extrabold tabular-nums` summa va butun sonni (`5000`) nusxalaydigan `Nusxalash` tugmasi.
3. **Premium ko‘k bank kartasi**: `from-[#1d4ed8] via-[#1e40af] to-[#172554]`, BIN prefiksi (`8600`/`5614` → `Uzcard`, `9860` → `Humo`, boshqasi → `CARD`), 4 xonali guruhlangan real karta raqami, katta harfli karta egasi, `backdrop-blur-sm` nusxalash tugmasi va o‘ng pastki dekorativ geometrik SVG (`opacity-20 pointer-events-none`).
4. **Taymer, 3 qadam va yordamchi amallar**: Mavjud server-anchored taymer va 6s polling o‘zgartirilmadi; `Qolgan vaqt` (`4:30`), `bg-blue-700 dark:bg-blue-500` progress bar, `To‘lovni kutyapmiz...`, 3 qadamli ko‘k raqamli yo‘riqnoma, `To‘lovni tekshirish`, `Bekor qilish`, `Qayta to‘lov yaratish` va xavfsizlik eslatmasi.
5. **WebApp ulanishi (`src/pages/WebAppMarketplace.tsx`)**: `tenantName` prop uzatildi va `tab === 'payment'` da sahifa dark foni `#0f172a` bilan sinxronlandi. Backend/API/polling mantiqlariga tegilmadi.

## v2.13.1 — AI Studio GitHub Import Migratsiyasi (2026-12-31)
1. **Paket menejeri standartlashtirildi**: `/bun.lock` o‘chirilib, `npm` ga o‘tkazildi.
2. **Vite proxy mosligi (`vite.config.ts`)**: `host: '0.0.0.0'`, `port: 3000`, `allowedHosts: true as const` qo‘shilib AI Studio preview HTTP 403 `Blocked request` bartaraf etildi.
3. **Environment shabloni (`.env.example`)**: `GEMINI_API_KEY=` va `MAX_LISTING_IMAGE_BYTES=` qatorlari qo‘shildi (hech qanday maxfiy qiymatsiz).
4. **DB yo‘qligida tezkor degraded javob (`src/lib/config-store.ts`)**: `SQL_HOST` berilmaganda `checkDatabaseHealth()` va `getBootstrapState()` darhol `false` / `DB_UNAVAILABLE` qaytaradi.

## v2.14.0 — «Akkaunt sotish» (SELL) va «Akkaunt sotib olish» (BUY) alohida oqimlarga ajratildi (2026-12-31)
1. **DB va migratsiya (`src/db/schema.ts`, `drizzle/0003_buy_sell_indexes.sql`)**: Yangi jadval ochilmadi — mavjud `listings` jadvalidan foydalanildi (`type`: `'SELL' | 'BUY'`, `BUY` uchun `priceUzs` budjet sifatida, `description` xaridor talabi sifatida). Idempotent `listings_tenant_type_status_idx` indeksi va NULL/bo‘sh `type` → `'SELL'` normallashtirish migratsiyasi qo‘shildi.
2. **Alohida HTML shablon (`src/lib/telegram.ts`)**: `buildTelegramListingHtml` ichida `BUY` tarmog‘i qo‘shildi (`assembleBuyListingHtml`): `🛒 AKKAUNT SOTIB OLISH`, `💵 BUDJET:`, `📝 TALAB:` `<blockquote>`, ixtiyoriy `📌 Qo‘shimcha talablar:`, `📞 MUROJAAT:` va garant adminlar/bot `<blockquote>`. `BUY` matnli xabarlar uchun `maxVisibleLength: 4096`. `SELL` formati (`#SOTILADI`) o‘zgartirilmadi.
3. **Telegram Bot FSM (`src/lib/telegram-bot-engine.ts`)**:
   - `SELL` (1/7 → 7/7): 1–8 ta majburiy rasm, narx / faqat obmen, OVR, tavsif, Google/GC, obmen mantiqlari to‘liq saqlandi.
   - `BUY` (1/4 → 4/4): **Rasm yuklash bosqichi butunlay olib tashlandi** (`handleIncomingPhoto` `BUY` holatida rasm qabul qilmaydi va tushuntiruvchi xabar beradi). Bosqichlar: `1/4` Budjet (`BUY_BUDGET`, `.`, `,`, bo‘sh joy parseri) → `2/4` Talab (`BUY_REQUIREMENTS`, majburiy) → `3/4` Qo‘shimcha talablar (`BUY_EXTRAS`, ixtiyoriy OVR/Google/GC/Obmen togglelari) → `4/4` Tasdiqlash (`LISTING_PREVIEW`, matnli preview, `✅ E’lonni joylashtirish` to‘lov `web_app` tugmasi, `✏️ Tahrirlash`, `❌ Bekor qilish`). Telegram username avtomatik olinadi.
   - `LISTING_TYPE` da `SELL ↔ BUY` almashtirilsa eski qoralama tozalanadi; `sendListingPreview` `draftListingId` ni FSM ga qayta yozadi (dublikat qoralama oldi olinadi).
   - Tugmalar: `🔺 Akkaunt sotish`, `🔻 Akkaunt sotib olish` (eski `Sotish eloni` / `Olish eloni` ham qabul qilinadi).
4. **Backend API (`src/routes/client-admin.ts`, `src/routes/webapp.ts`, `src/routes/super-admin.ts`)**:
   - `Client Admin`: `GET /listings?type=SELL|BUY`, `PUT /listings/:id` (`BUY`: `exchangeOnly = false`, `priceUzs > 0`, `description >= 3`), `POST /listings/:id/approve` (`BUY` faqat matnli `telegramSendMessage`), `GET /listings/:id/preview` (`maxVisibleLength: 4096`).
   - `WebApp`: `POST /webapp/:slug/listings` va `PUT /webapp/:slug/listings/:listingId` — `BUY` da rasm majburiy emas va saqlanmaydi, `exchangeOnly = false`, musbat budjet va talab tekshiriladi.
   - `Super Admin`: Yangi `GET /api/v1/super-admin/listings` endpointi (`?type=`, `?status=`, `?tenantId=`, `?search=`).
5. **UI (`src/pages/WebAppMarketplace.tsx`, `src/pages/ClientAdminLayout.tsx`, `src/pages/SuperAdminLayout.tsx`, `src/lib/help-registry.ts`)**:
   - `WebApp`: `Barchasi` / `Akkaunt sotish` / `Akkaunt sotib olish` filtrlari; `BUY` qo‘shish formasida rasm yuklovchi va `Faqat obmen` yashirilgan, `Budjet` / `Qanday akkaunt kerak?` / ixtiyoriy talab chiplari; alohida matnli `BUY` Live Preview va katalog/Mening e’lonlarim/detail/edit modallari.
   - `Client Admin`: `typeFilter` (`Barchasi`, `Akkaunt sotish`, `Akkaunt sotib olish`), `BUY` uchun rasmsiz badge/modal/edit forma va `Yakunlangan` status tugmasi.
   - `Super Admin`: Yangi `E’lonlar` menyu bo‘limi (`/super-admin/listings`, `sa.nav.listings`) va `SuperListingsView` (`?` yordam tugmalari, `Jami`/`SELL`/`BUY` statistikasi, tenant/holat/tur filtrlari, detail modal).
