# AGENTS.md — eFootball Market SaaS Doimiy Ishlab Chiqish Standarti

Ushbu fayl ushbu loyihada ishlaydigan barcha AI agentlar va dasturchilar uchun **majburiy doimiy qoida** hisoblanadi.

## MAJBURIY QOIDA: Project Knowledge Center (`📚 Loyiha xotirasi`)

**Har safar** loyihada:
- yangi funksiya yaratilganda,
- mavjud funksiya o‘zgartirilganda,
- dizayn yoki UI/UX yangilanganda,
- yangi API endpoint qo‘shilganda yoki o‘zgartirilganda,
- database jadvali/ustuni/indeksi o‘zgarganda,
- xatolik tuzatilganda yoki optimallashtirish qilinganda,
- texnik yoki biznes qaror qabul qilinganda

**Project Knowledge Center (`src/lib/knowledge-center.ts`) ham yangilanishi SHART.**

### Har bir o‘zgarishdan keyingi majburiy 9 qadam:
1. Tegishli hujjat bo‘limlarini yangila.
2. Yangi API endpoint bo‘lsa, `API hujjatlari` bo‘limiga qo‘sh (va scanner real koddan avtomatik tekshiradi).
3. Yangi sahifa yoki komponent bo‘lsa, `Frontend` va `Dizayn tizimi` bo‘limlariga qo‘sh.
4. Database o‘zgarsa, `Database` bo‘limini yangila (`src/db/schema.ts` bilan 100% mos bo‘lsin).
5. Texnik yoki biznes qaror qabul qilinsa, `Qarorlar tarixi` bo‘limiga yoz.
6. `Bajarilgan ishlar` va `O‘zgarishlar tarixi` bo‘limlariga sana, tavsif va tegishli fayllarni qo‘sh.
7. `Tugallanmagan ishlar` va `Roadmap` ro‘yxatlarini yangila.
8. Super Admin → **Loyiha xotirasi** sahifasida **Hujjatlarni yangilash** tugmasi orqali real kod bilan sinxronlashtir.
9. Hujjatlar va real kod o‘rtasidagi nomuvofiqliklar yo‘qligini tekshir.

> Hujjatlar yangilanmagan bo‘lsa, vazifani to‘liq yakunlangan deb hisoblama.

## Xavfsizlik va Arxitektura Qat’iy Qoidalari
1. **Hech qachon maxfiy qiymat yozma**: API kalitlar, `BOT_TOKEN`, `JWT_SECRET`, `ENCRYPTION_MASTER_KEY`, parol hashlar, DB parollari na kodga, na `.env` biznes bo‘limiga, na Knowledge Center eksportiga kiritilmasin. Faqat ularning nomi, vazifasi va qayerda sozlanishi yozilsin.
2. **RBAC server darajasida majburiy**: Super Admin endpointlari (`src/routes/super-admin.ts`) har doim `requireAdminAuth` va `requireRole('SUPER_ADMIN')` middleware’laridan o‘tsin. Client Admin endpointlari `requireClientTenant` bilan tenant izolyatsiyasini ta’minlasin.
3. **100% O‘zbek (lotin) interfeys**: UI yozuvlari, xatolik xabarlari va hujjatlar sodda va aniq o‘zbek tilida bo‘lsin.
4. **Har bir yangi UI elementida `?` yordam tugmasi (`HelpButton`)**: Yangi menyu, tab, jadval ustuni (`ColLabel`), input, checkbox va tugmalar kontekstli AI yordamchiga ulanishi kerak.
5. **Eski tarixni o‘chirma**: `O‘zgarishlar tarixi`, `Qarorlar tarixi` va `Xatolar va tuzatishlar` yozuvlarini sababsiz o‘chirma — versiyalab bor.
6. **Inline `web_app` tugma cheklovi (tor istisnolar) va markaziy `TelegramMenuButtonService`**: Telegram bot xabarlarida (`InlineKeyboardMarkup`) `web_app` tugmasi umumiy holatda taqiqlanadi va WebApp chap pastdagi **`Ilovani ochish`** Telegram Menu Button (`src/lib/telegram-menu-button.ts`) orqali ochiladi. **Tor istisnolar (v2.9.1 / v2.10.0 / v2.16.0 / v2.17.0 / v2.18.0 / ADR-016 / ADR-017 / ADR-022 / ADR-023 / ADR-024)**: (a) e’lon yaratish FSM yakuniy **«E’lon tayyor!»** va White-Label to‘lov buyurtmasi (`BALANCE_TOPUP` / legacy `fsm:pay_hamyon:*`) xabarlaridagi bitta **`💳 To‘lov qilish`** inline tugmasi (`/webapp/<slug>?tab=payment&orderId=<id>[&listingId=<id>]` yoki `?tab=balance`), (b) asosiy reply keyboarddagi **`📁 Elonlarim`** tugmasi (`/webapp/<slug>?tab=my_listings`, HTTPS platform URL mavjud bo‘lganda; aks holda oddiy matn fallback), hamda (c) `/start listing_<code>` deep-link javobidagi **`🌐 WebApp’da ko‘rish`** tugmasi (`/webapp/<slug>?tab=home&listingId=<id>`). Kanal postlarida (`sendPhoto`/`sendMessage`/`sendMediaGroup` follow-up) `web_app` taqiqlanadi va faqat `url` tugmalari ishlatiladi.
7. **Chat-first Telegram bot va qat’iy WebApp navigatsiya ajratish**: Telegram botning barcha asosiy funksiyalari (`➕ Elon berish` 10-bosqichli FSM, `📁 Elonlarim`, `👮 Adminlar`, `💰 Balans` + Hamyon top-up, `💰 Elon narxlari`) WebApp’siz to‘liq chat ichida ishlasin va hech bir xabarda WebApp ochishga majburlovchi matn bo‘lmasin. User WebApp (`initData` server tekshiruvi) ichida `/login` ga olib boruvchi `←` tugma yoki redirect bo‘lishi qat’iyan taqiqlanadi.
8. **Haqiqiy rasmlar (`BYTEA`) va Media Group standartlari**: E’lon rasmlari PostgreSQL `listing_images.image_data BYTEA` ustunida saqlansin (1–8 ta rasm, MIME + magic-bytes tekshiruvi, SVG/HTML taqiqlangan, `tenant_id` izolyatsiyasi). Telegram albomlari `telegram_media_group_buffer` orqali ~1.25s debounce va atomar claim bilan guruhlansin; kanalga 1 rasm `sendPhoto`, 2–8 rasm `sendMediaGroup` multipart binary orqali yuborilsin.
9. **WebApp e’lon yaratish UI va yagona submit tugmasi standarti**: Telegram WebApp ichida (`initData` + SDK `MainButton` faol bo‘lganda) dublikat inline submit tugmasi ko‘rsatilmasin — faqat `MainButton` (unmount’da `hide()`, `submittingRef` double-submit himoyasi) ishlatilsin; browser fallbackda faqat bitta oddiy submit tugmasi ko‘rsatilsin. E’lon joylash narxi hech qachon frontendda hardcode qilinmasin (`/calculate-fee` server manbasi). Telegram `safeAreaInset` / `contentSafeAreaInset` va bottom navigation to‘qnashmasligi saqlansin.
10. **Per-Tenant Hamyon API va nol global fallback standarti (`v2.11.0` / `ADR-018`)**:
    - Hamyon API konfiguratsiyasi **faqat tenant scope’da** (`getTenantHamyonConfig(tenantId)`) olinadi.
    - Global konfiguratsiyaga (`tenant_id IS NULL` yoki runtime snapshot) fallback **qat’iyan taqiqlanadi**.
    - `shopKey` faqat backendda **AES-256-GCM** (`src/lib/crypto.ts`) bilan shifrlanadi va decrypt qilinadi; frontendga, API javoblariga yoki loglarga hech qachon ochiq qaytarilmaydi.
    - Karta rekvizitlari (`cardNumber`, `cardHolder`) faqat tegishli tenantning `HAMYON_API` konfiguratsiyasidan olinadi; soxta/namuna karta raqamlariga ruxsat berilmaydi.
    - Super Admin barcha tenant Hamyon sozlamalarini boshqaradi (`GET/PUT /api/v1/super-admin/tenants/:tenantId/hamyon-settings`, `POST .../test`).
    - `CLIENT_ADMIN` boshqa tenantga yoki Super Admin endpointlariga kira olmaydi (`403 Forbidden`); barcha payment order tenant ownership tekshiruvlari serverda majburiy.
11. **Telegram kanal e’lonlari uchun yagona Premium HTML shablon (`v2.12.0` / `ADR-019`)**:
    - Preview va channel publish jarayonlari **faqat bitta** `buildTelegramListingHtml` (`src/lib/telegram.ts`) funksiyasidan foydalanadi (`buildDynamicListingPostHtml` shu funksiyaga alias).
    - `parse_mode: 'HTML'`, ikkita `<blockquote>` (ixtiyoriy izoh + majburiy garant adminlar/bot) va ixtiyoriy `<tg-emoji emoji-id="...">fallback</tg-emoji>` ishlatiladi; bo‘sh izohda sarlavha ham, bo‘sh `<blockquote>` ham chiqarilmaydi.
    - Barcha dinamik qiymatlar qat’iy HTML escape qilinadi; custom emoji ID lar `/^\d{10,25}$/` tekshiruvidan o‘tadi va Telegram rad etsa oddiy emoji fallback bilan bir marta avtomatik qayta uriniladi.
    - `global_templates` dagi `listing_custom_emojis` (yoki tenantga xos `listing_custom_emojis:<tenantId>`) sxema migratsiyasisiz ishlatiladi.
    - Publish xatolik qaytarsa `listings.status` `ACTIVE` holatiga o‘tkazilmaydi; barcha tokenlar log va xatolardan `[REDACTED]` bilan tozalanadi.
12. **Client Admin SaaS Design System va Theme-Aware Grafik Standarti (`v2.22.0` / `ADR-028`)**:
    - Client Admin yuzalari `src/index.css` dagi `--ca-*` tokenlaridan (`#F8FAFC`/`#FFFFFF` Light, `#0B1120`/`#0F172A`/`#111827`/`#172033` Dark) va Emerald accent identifikatsiyasidan foydalanadi.
    - Barcha Recharts grafiklarida default oq tooltip ishlatilmaydi — faqat Light/Dark mos `DashboardChartTooltip` (`backdrop-blur-md`) ishlatiladi; BarChart hover cursor `rgba(148,163,184,0.08)` bilan beriladi.
    - To‘lov holat pillari hech qachon noma’lum status kodlarini `PAID` deb ko‘rsatmaydi; `HelpButton` (`?`) barcha KPI/grafik/filtr/navigatsiya elementlarida saqlanadi.
13. **Universal Telegram Media Storage standarti (`v2.27.0` / `ADR-033`)**:
    - Bot va WebApp orqali yuklangan barcha rasm/GIF fayllar **yagona** `MediaService` (`src/lib/media-service.ts`) orqali qayta ishlanadi; parallel/dublikat media servis yaratilmasin.
    - Private Channel ID faqat PostgreSQL `system_settings` da (`platform.media_storage_channel_id`, Super Admin → Tizim sozlamalari) saqlansin — **hech qachon `.env` ga yozilmasin**. Bot kanalda admin bo‘lishi va post yuborish huquqiga ega bo‘lishi shart; aks holda `Media saqlash kanali sozlanmagan yoki bot kanalda admin emas` xatosi (`503`) qaytariladi.
    - Permanent binary ombor: PostgreSQL `media_assets.data BYTEA` (UUID PK) + `listing_images.media_asset_id`. Brauzer har doim `/api/v1/media/<id>` orqali yuklaydi (Telegram URL yoki bot token frontend/loglarga hech qachon chiqmaydi).
    - `GET` va `HEAD /api/v1/media/:id` UUID (`media_assets`) va eski butun son (`listing_images`, HMAC/session bilan) ID larini qo‘llab-quvvatlaydi hamda DB `data` bo‘sh bo‘lsa `telegram_file_id` dan deduplikatsiyalangan self-healing bajaradi.
14. **Markazlashtirilgan Media Storage Bot Token standarti (`v2.28.0` / `ADR-034`)**:
    - `platform.media_storage_bot_token` faqat PostgreSQL `system_settings` da AES-256-GCM bilan shifrlangan holda saqlansin (**hech qachon `.env` ga yozilmasin**, `GET` API javobida na plaintext, na qisman hint qaytmasin).
    - Bo‘sh qiymat bilan saqlash mavjud tokenni o‘chirmaydi; tozalash faqat Super Admin `DELETE /api/v1/super-admin/settings/platform.media_storage_bot_token` orqali bajariladi.
    - Private Channel Bridge yuklash boshida `getMediaStorageBotToken` orqali bitta token tanlaydi (`platform` → `tenant` fallback) va `sendPhoto`/`sendAnimation`/`sendDocument`, `getFile`, `downloadFile` bosqichlarining barchasida o‘zgartirmasdan o‘sha tokenni ishlatadi.
    - Self-healing avval Storage Bot tokeni bilan urinadi; muvaffaqiyatsiz bo‘lsa eski media mosligi uchun faqat egasi bo‘lgan tenant bot tokeni bilan 1 marta fallback qiladi (boshqa tenant tokeni hech qachon ishlatilmaydi).
15. **WebApp Light/Dark Dual Banner va «Mening e’lonlarim» UI standarti (`v2.29.0` / `ADR-035`)**:
    - Hero banner ikki alohida WebP assetdan (`public/assets/webapp/banner-light.webp` va `banner-dark.webp`, 1280×640, <200 KB) CSS `:root` / `.dark` `--wa-banner-image` + `--wa-banner-overlay` orqali almashtiriladi (brauzer faqat faol mavzu rasmini yuklaydi).
    - **«Mening e’lonlarim»** kartasida (`MyListingCard.tsx`) rasm yuklovchi (uploader) ko‘rsatilmaydi — uploader faqat **Tahrirlash** modalida (`ServerImageUploader`) joylashadi. Kartada faqat cover rasm (`aspect-[16/10]` yoki `BUY` placeholder), holat chipi, tur yorlig‘i, real rasm soni, narx (`tabular-nums`) va `min-h-[44px]` touch targetli amallar chiqadi.
    - Holat/tur/chip/placeholder/nav/tugma ranglari markazlashtirilgan `--wa-*` CSS tokenlaridan (`src/index.css`, `src/components/webapp/webapp-tokens.ts`) olinadi; kartalarda raw hex kodlar ishlatilmaydi.
    - Telegram WebApp `HelpProvider` tashqarisida ishlagani uchun interaktiv elementlarda sibling `WebAppHelpButton` (`?`) ishlatiladi (nested `<button>` va `<form>` yo‘q).
16. **WebApp Stitch v3 Sports-Fintech dizayn standarti (`v2.30.0` / `ADR-036`)**:
    - Telegram User WebApp barcha 7 ko‘rinishi (`Bozor`, `Yangi e’lon`, `Mening e’lonlarim`, `Balans`, `Uzcard/Humo To‘lov`, `Garant Adminlar`, `Narxlar`) Stitch v3 `Mobile UI UX Design` tokenlariga (Light `#F7F8FA`/`#FFFFFF`, Dark `#05080F`/`#121B2E`, Emerald `#10B981`/`#34D399`, Royal Indigo `#4F46E5`/`#818CF8`, `rounded-2xl` kartalar, `rounded-xl` input/tugmalar, `rounded-full` filtr/holat chiplari) moslashtirildi.
    - Mobil pastki navigatsiya 4 ta asosiy tab (`Bozor`, `Mening`, `Balans`, `Garant`) ko‘rinishida ishlaydi; `Yangi e’lon` hero/Mening/Narxlar tugmalari orqali, `Narxlar` esa headerdagi kalkulyator ikonasi va `Tariflar` havolasi orqali 1 bosishda ochiladi.
    - To‘lov kartasi (`PaymentExperience.tsx`) 3D perspektiva (`wa-card-3d`) va Royal Indigo gradientga ega; barcha backend API, DB sxema, `initData` auth, polling, taymer, `READY_TO_SUBMIT`, `exchange.ts` va `ImageUploader` mantiqlari o‘zgartirilmagan.
17. **WebApp Stitch v3 `max-w-md` 1:1 Shell va Kontekstual Header standarti (`v2.31.0` / `ADR-037`)**:
    - Telegram User WebApp barcha 7 ekranda (`Bozor`, `Yangi e’lon`, `Mening e’lonlarim`, `Balans`, `Karta orqali to‘lov`, `Garant Adminlar`, `Narxlar`) desktop va mobilda ham yagona markazlashtirilgan `max-w-md mx-auto min-h-screen sm:border-x` shell ichida ishlaydi (`max-w-7xl` ko‘p ustunli layout olib tashlandi).
    - Har bir ekranda kontekstual sticky glass header, `Bozor` da `.wa-hero-v3` gradient hero karta, `Yangi e’lon` da vertikal `SELL`/`BUY` tur kartalari, `PaymentExperience` da legacy `UZ | RU | EN` blokisiz yagona Stitch v3 tokenlari (`theme`/`onToggleTheme` prop bilan) ishlatiladi.
    - 4-tab pastki navigatsiya barcha ekran kengliklarida (`md:hidden` siz) `home`, `mine`, `balance`, `admins`, `prices` da ko‘rinadi (`add` va `payment` da yashiriladi); faol tab `wa-brand-soft` kapsulaga ega.
18. **Bozor 3-tugmali e’lon kartasi va `Wa*` komponentlar standarti (`v2.32.0` / `ADR-038`)**:
    - `src/components/webapp/wa-primitives.tsx` yagona UI primitive’larni eksport qiladi: `WaCard` (`20px` radius, `scale 0.97` bosish), `WaButton` (`>=46px`, `12px` radius, `sheen` yorug‘lik effekti), `WaChip`, `WaStatusPill` (`pulse` qo‘llab-quvvatlovi bilan).
    - `Bozor` bo‘limidagi **har bir** (`SELL` va `BUY`) e’lon kartasi pastida **3 ta tugma** majburiy va doim ko‘rinadigan bo‘ladi: 1-qator 50/50 **`Sotuvchiga yozish`** (to‘ldirilgan primary) | **`Garantga yozish`** (kontur outline), 2-qator 100% **`E’lon berish`** (yumshoq soft-full) + sibling `WebAppHelpButton` (`?`).
    - Sticky header va bottom nav zich frosted yuza (`0.95` opacity, `blur(18px)`) bilan ishlaydi; `Bozor` hero kartasida loyqa stadion rasmi ishlatilmaydi; `stagger` `40ms` kechikish va `prefers-reduced-motion` himoyasi majburiy.


