# ROADMAP.md — Keyingi qadamlar

## 1. Jonli muhitga chiqarishdan oldin
- PostgreSQL bazani ulash (`SQL_HOST` va bootstrap o‘zgaruvchilari) va idempotent migratsiyalarni ketma-ket bajarish:
  - `drizzle/0001_media_bytea_and_bot_fsm.sql`
  - `drizzle/0002_per_tenant_hamyon_api.sql`
  - `drizzle/0003_buy_sell_indexes.sql`
  - `drizzle/0004_ready_to_submit.sql`
  - `drizzle/0005_universal_media_storage.sql` (bekor qilish uchun: `drizzle/0005_universal_media_storage.down.sql`)
  - `drizzle/0006_media_storage_bot_token.sql` (bekor qilish uchun: `drizzle/0006_media_storage_bot_token.down.sql`)
- Haqiqiy Telegram bot tokeni va HTTPS domen bilan end-to-end test:
  - **Private Channel Bridge & Storage Bot (`v2.27.0`–`v2.28.0`)**: Telegramda yopiq kanal yaratib, bitta markaziy Storage Botni admin (post yuborish huquqi bilan) qilib qo‘shish, Super Admin → **Tizim sozlamalari** → `Media saqlash kanali ID (Private Channel)` (`-100...`) va `Media saqlash bot tokeni (Storage Bot Token)` maydonlariga kiritish; WebApp dan JPEG/PNG/WebP/GIF yuklab `POST /api/v1/webapp/:slug/media/upload`, `GET`/`HEAD /api/v1/media/<uuid>`, tokenni o‘zgartirish/bo‘sh saqlash/o‘chirish, legacy self-healing fallback va 320–430px Light Mode filtr/hero/BUY karta vizual tekshiruvlarini jonli muhitda bajarish.
  - `SELL` oqimi (`🔺 Akkaunt sotish`, 1/7–7/7): bitta rasm va 2–8 rasmli albom, kanalga `sendPhoto`/`sendMediaGroup` bilan `#SOTILADI` Premium HTML nashr.
  - `BUY` oqimi (`🔻 Akkaunt sotib olish`, 1/4–4/4): rasm so‘ralmasligi, rasm yuborilganda rad etilishi, budjet parse (`.`, `,`, bo‘sh joy), talab va ixtiyoriy qo‘shimcha parametrlar, kanalga matnli `🛒 AKKAUNT SOTIB OLISH` nashr.
  - `SELL ↔ BUY` almashtirishda eski qoralama tozalanishi va dublikat qoralama yaratilmasligi.
  - Client Admin va Super Admin `E’lonlar` sahifalarida `Barchasi` / `Akkaunt sotish` / `Akkaunt sotib olish` filtrlarini jonli DB bilan tekshirish.
  - `📁 Elonlarim`, `💰 Balans` + per-tenant Hamyon API to‘ldirish/tekshirish, `👮 Adminlar`, `💰 Elon narxlari`.
  - Telegram ichidan WebApp ochib `←` tugmasi yo‘qligi va `SELL` rasm yuklash / `BUY` rasmsiz yaratishni tekshirish.
  - White-Label & Standalone Payment Mode E2E: bot `💳 To'lov qilish` deep-linkidan navigatsiyasiz ochilishi, refreshda saqlanishi, `ensure-listing-order` dublikatsiz reuse, `PAID`/`CANCELLED` ekranlarida `Oynani yopish` (`Telegram.WebApp.close()`), cross-user `orderId` rad etilishi.
  - Telegram bot balans to‘ldirish White-Label E2E (`v2.16.0`): qo‘lda summa va tayyor tugmalar (`10 000`, `25 000`, `50 000`, `100 000`) bir xil White-Label HTML xabar + aynan 2 ta inline tugma (`💳 To‘lov qilish` `web_app` va `❌ Bekor qilish`) chiqarishi; `pay:cancel:` holatlar bo‘yicha (`PENDING`, `PAID`, `EXPIRED`, processing/noaniq, takroriy bosish, boshqa foydalanuvchi) xavfsiz ishlashi va eski tugmalarni olib tashlashi.
  - Asosiy menyu `📁 Elonlarim` (`v2.17.0`): jonli botda tugma bosilganda to‘g‘ridan-to‘g‘ri `/webapp/<slug>?tab=my_listings` (**«Mening e’lonlarim»**) ochilishi va `Adminlar`/`Narxlari`/`Bekor qilish` xabarlaridan keyin ham `web_app` holatini saqlab qolishini tekshirish.
  - Kanal inline tugmalari va `/start` deep-linklar (`v2.18.0` / `v2.21.0`): 0/1 rasmli postda 3-qatorli inline tugmalar (`💬 Sotuvchiga yozish` | `🛡 Garant orqali`, `🛍 Boshqa e'lonlar`, `➕ E’lon berish`) bevosita, 2–8 rasmli albomda `reply_to_message_id` follow-up xabari bilan chiqishi; `start=new_listing`, `start=listing_<code>` (`WebApp’da ko‘rish` → e’lon modali) va `start=garant_<code>` jonli botda tekshirilishi.
  - `SOLD` kanal sinxronizatsiyasi (`v2.19.0` / `v2.20.0`): Client Admin va WebApp (`Sotildi` / `Yakunlandi`) orqali e’lon `SOLD` qilinganda kanal postida `✅ #SOTILDI` chiqishi, `💬 Sotuvchiga yozish` va `🛡 Garant orqali` yo‘qolib **`🛍 Boshqa e'lonlar`** (`https://t.me/<bot>/<shortName>`) va **`➕ E’lon berish`** tugmalari qolishi.
  - Client Admin Dashboard visual QA (`v2.22.0`): `SQL_HOST` ulangan jonli muhitda `/admin/dashboard` sahifasini Light/Dark rejimda va 320px–1920px o‘lchamlarda (tooltip kontrasti, BarChart cursor, DonutChart markaziy `Jami`, `So‘nggi to‘lovlar` status pillari, mobil drawer) vizual tekshirish.
  - `READY_TO_SUBMIT` tasdiqlash oqimi E2E (`v2.23.0`): Hamyon callback va balansdan to‘lashdan so‘ng e’lon avtomatik `PENDING_MODERATION` ga o‘tmasligi, bot va WebApp’da preview + `✅ Tasdiqlash` / `✏️ Tahrirlash` / `❌ Bekor qilish` ishlashi va faqat tasdiqlangach Client Adminga bildirishnoma kelishini jonli DB bilan tekshirish.
  - WebApp Marketplace visual QA (`v2.24.0`): `SQL_HOST` va real Telegram Mini App ulangan muhitda **Mobile (320–430px) / Desktop (1024–1920px) × Light / Dark** bo‘yicha `Bozor` qidiruv/filtr/kartalar, `Yangi e’lon` (`Tahrirlash`/`Ko‘rinishi`, drag-and-drop progress, `0/8` limit, Asosiy rasm, GIF badge, `PaymentSummaryCard`), `MediaLightbox` (swipe/Escape/Arrow), `confirmListing` modali va glassmorphic bottom nav (safe-area + `Mening` real badge) ni vizual tekshirish.
  - Media Preview & Exchange E2E (`v2.25.0`–`v2.27.0`): `SQL_HOST` ulangan muhitda va real Android/iOS Telegram WebView qurilmalarida `FileReader.readAsDataURL` preview (`3/8`, GIF animatsiya, HEIC/HEIF/AVIF fallback), `GET`/`HEAD /api/v1/media/:imageId` va `GET`/`HEAD /api/v1/listing-images/:imageId` (`Content-Disposition: inline`, magic-bytes MIME, cache headerlar, self-healing), 1–8 ta rasm yuklash/reorder/retry, Lightbox swipe/Escape/scroll-lock, signed URL orqali `READY_TO_SUBMIT` preview hamda `Obmen mumkin` / `Faqat obmen` / `Obmen bor` SQL filtr + paginatsiya testlarini bajarish.
- Super Admin → **Loyiha xotirasi** sahifasida **Hujjatlarni yangilash** tugmasini bosish.

## 2. Kelajakdagi kengaytirishlar
- Rasm hajmini kichraytirish/WebP optimizatsiyasi yoki katta yuklamada S3/GCS ga ko‘chirish adapteri.
- Bir nechta server instansiya uchun rate limit va Media Group sweeper lockini Redis/PostgreSQL advisory lock bilan yanada kuchaytirish.
- Avtomatik obuna eslatmalari va to‘liq ko‘p tillilik (UZ/RU/EN).
