# ROADMAP.md — Keyingi qadamlar

## 1. Jonli muhitga chiqarishdan oldin
- PostgreSQL bazani ulash (`SQL_HOST` va bootstrap o‘zgaruvchilari) va idempotent migratsiyalarni ketma-ket bajarish:
  - `drizzle/0001_media_bytea_and_bot_fsm.sql`
  - `drizzle/0002_per_tenant_hamyon_api.sql`
  - `drizzle/0003_buy_sell_indexes.sql`
- Haqiqiy Telegram bot tokeni va HTTPS domen bilan end-to-end test:
  - `SELL` oqimi (`🔺 Akkaunt sotish`, 1/7–7/7): bitta rasm va 2–8 rasmli albom, kanalga `sendPhoto`/`sendMediaGroup` bilan `#SOTILADI` Premium HTML nashr.
  - `BUY` oqimi (`🔻 Akkaunt sotib olish`, 1/4–4/4): rasm so‘ralmasligi, rasm yuborilganda rad etilishi, budjet parse (`.`, `,`, bo‘sh joy), talab va ixtiyoriy qo‘shimcha parametrlar, kanalga matnli `🛒 AKKAUNT SOTIB OLISH` nashr.
  - `SELL ↔ BUY` almashtirishda eski qoralama tozalanishi va dublikat qoralama yaratilmasligi.
  - Client Admin va Super Admin `E’lonlar` sahifalarida `Barchasi` / `Akkaunt sotish` / `Akkaunt sotib olish` filtrlarini jonli DB bilan tekshirish.
  - `📁 Elonlarim`, `💰 Balans` + per-tenant Hamyon API to‘ldirish/tekshirish, `👮 Adminlar`, `💰 Elon narxlari`.
  - Telegram ichidan WebApp ochib `←` tugmasi yo‘qligi va `SELL` rasm yuklash / `BUY` rasmsiz yaratishni tekshirish.
  - White-Label & Standalone Payment Mode E2E: bot `💳 To'lov qilish` deep-linkidan navigatsiyasiz ochilishi, refreshda saqlanishi, `ensure-listing-order` dublikatsiz reuse, `PAID`/`CANCELLED` ekranlarida `Oynani yopish` (`Telegram.WebApp.close()`), cross-user `orderId` rad etilishi.
- Super Admin → **Loyiha xotirasi** sahifasida **Hujjatlarni yangilash** tugmasini bosish.

## 2. Kelajakdagi kengaytirishlar
- Rasm hajmini kichraytirish/WebP optimizatsiyasi yoki katta yuklamada S3/GCS ga ko‘chirish adapteri.
- Bir nechta server instansiya uchun rate limit va Media Group sweeper lockini Redis/PostgreSQL advisory lock bilan yanada kuchaytirish.
- Avtomatik obuna eslatmalari va to‘liq ko‘p tillilik (UZ/RU/EN).
