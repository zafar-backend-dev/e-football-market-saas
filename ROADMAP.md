# ROADMAP.md — Keyingi qadamlar

## 1. Jonli muhitga chiqarishdan oldin
- PostgreSQL bazani ulash (`SQL_HOST` va bootstrap o‘zgaruvchilari) va `drizzle/0001_media_bytea_and_bot_fsm.sql` migratsiyasini bajarish.
- Haqiqiy Telegram bot tokeni va HTTPS domen bilan end-to-end test:
  - `➕ Elon berish` 10-bosqichli FSM (bitta rasm va 2–8 rasmli albom).
  - `📁 Elonlarim`, `💰 Balans` + Hamyon API to‘ldirish/tekshirish, `👮 Adminlar`, `💰 Elon narxlari`.
  - Admin tasdiqlagandan keyin kanalga `sendMediaGroup` albom tushishini tekshirish.
  - Telegram ichidan WebApp ochib `←` tugmasi yo‘qligi va rasm yuklash/galereyani tekshirish.
- Super Admin → **Loyiha xotirasi** sahifasida **Hujjatlarni yangilash** tugmasini bosish.

## 2. Kelajakdagi kengaytirishlar
- Rasm hajmini kichraytirish/WebP optimizatsiyasi yoki katta yuklamada S3/GCS ga ko‘chirish adapteri.
- Bir nechta server instansiya uchun rate limit va Media Group sweeper lockini Redis/PostgreSQL advisory lock bilan yanada kuchaytirish.
- Avtomatik obuna eslatmalari va to‘liq ko‘p tillilik (UZ/RU/EN).
