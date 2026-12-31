# DECISIONS.md — Muhim arxitektura qarorlari

- **ADR-010 — Chat-first bot va qat’iy auth ajratilishi**: Telegram bot WebApp’siz to‘liq chat ichida ishlaydi (`src/lib/telegram-bot-engine.ts`). User WebApp (`initData` server tekshiruvi) va Admin Panel (JWT + cookie login) bir-biridan to‘liq ajratildi.
- **ADR-011 — Zero-dependency multipart parser**: `multer` qo‘shmasdan, `src/lib/multipart.ts` RFC 7578 parseri qat’iy fayl soni va hajmi limitlari bilan amalga oshirildi.
- **ADR-012 — PostgreSQL `BYTEA` va HMAC-signed private URL**: Haqiqiy e’lon rasmlari `listing_images.image_data BYTEA` da saqlanadi. `ACTIVE` e’lonlar ochiq uzatiladi; xususiy/moderatsiyadagi e’lon rasmlari esa `<img>` teglari JWT yubora olmasligi sababli qisqa muddatli HMAC token (`?exp=...&sig=...`) yoki session cookie orqali himoyalanadi.
- **ADR-013 — Persistent Media Group debouncing**: Ko‘p rasmli albomlarni bir nechta webhook chaqiruvlarida to‘g‘ri birlashtirish uchun `telegram_media_group_buffer` DB jadvali, 1.25s debounce, `telegram_message_id` tartiblash va atomar claim ishlatiladi; fon sweeper (`server.ts`) yarim qolgan buferlarni ham tozalaydi.
- **ADR-014 — Nol inline `web_app` tugma**: Faqat chap pastdagi Telegram Menu Button (`Ilovani ochish`) `web_app` turidan foydalanadi; chat xabarlari va inline tugmalar oddiy `callback_data` / `url` bilan ishlaydi.
- **ADR-015 — WebApp yagona submit CTA va server-only narx (v2.9.0)**: Telegram WebApp ichida (`initData` + `MainButton`) forma ichidagi dublikat submit tugmasi o‘chiriladi va `MainButton` yagona primary CTA sifatida ishlaydi (`submittingRef` double-submit himoyasi va unmount cleanup). E’lon narxi hech qachon frontendda boshlang‘ich `3000` kabi hardcode qilinmaydi — faqat server `/calculate-fee` javobiga tayaniladi.

