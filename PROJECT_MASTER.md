# PROJECT_MASTER.md — eFootball Market SaaS

Ko‘p-tenantli eFootball (PES) akkaunt savdo platformasi (React 19 + Vite 8 + Express 4 + Drizzle ORM + PostgreSQL).

## Asosiy modullar
- **User WebApp (`/webapp/:slug`)**: Telegram `initData` orqali server-tekshirilgan autentifikatsiya, `/login` ga olib boruvchi `←` tugmasiz 6 ta ichki bo‘lim (`Bozor`, `E’lon`, `Mening`, `Balans`, `Admin`, `Narx`), haqiqiy multipart rasm yuklash (1–8 ta) va ko‘p rasmli galereya.
- **Chat-First Telegram Bot (`src/lib/telegram-bot-engine.ts`)**: WebApp’siz to‘liq chat ichida ishlaydigan 10-bosqichli `➕ Elon berish` FSM, `📁 Elonlarim` (inline filtr/pagination), `👮 Adminlar`, `💰 Balans` (+ Hamyon API to‘ldirish), `💰 Elon narxlari`. Menu Button («Ilovani ochish») faqat ixtiyoriy qo‘shimcha sifatida saqlanadi.
- **Haqiqiy rasm saqlash (`BYTEA` + Media API)**: `src/lib/multipart.ts`, `src/lib/image-storage.ts`, `src/routes/media.ts`. PostgreSQL `listing_images.image_data BYTEA` ustuni, MIME + magic-bytes tekshiruvi, SVG/HTML bloklanadi, `tenant_id` izolyatsiyasi, `ETag` va `Cache-Control`.
- **Media Group albom buferlash**: `telegram_media_group_buffer` jadvali orqali `(tenant_id, chat_id, media_group_id)` bo‘yicha ~1.25 soniya debounce, `telegram_message_id` tartibi, atomar claim va maksimal 8 ta rasm nazorati.
- **Client Admin & Super Admin**: Client Admin moderatsiya/tahrirlash modallarida barcha rasmlarni ko‘rish/yuklash/tartiblash/o‘chirish (`src/components/ImageUploader.tsx`), kanalga tasdiqlashda `sendPhoto` (1 rasm) yoki `sendMediaGroup` (2–8 rasm) multipart binary yuborish.
- **To‘lovlar (`src/lib/hamyon-engine.ts`)**: Rasmiy Hamyon API (`create`, `status`, `cancel`, MD5 callbacklar, anti-collision, idempotency, reconciliation).
