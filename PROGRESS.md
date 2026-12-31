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

