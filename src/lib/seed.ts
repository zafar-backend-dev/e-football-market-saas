import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adminPermissions,
  adminRolePermissions,
  adminRoles,
  balanceLedger,
  balances,
  globalTemplates,
  guarantorAdmins,
  listingImages,
  listings,
  listingStatusHistory,
  paymentOrders,
  paymentTransactions,
  pricingTiers,
  systemLogs,
  telegramBots,
  telegramChannels,
  tenantGuarantorAdmins,
  tenants,
  tenantSettings,
  tenantSubscriptions,
  tenantUsers,
  webhookLogs,
} from '../db/schema.ts';
import { encryptSecret, generateOpaqueToken, maskSecret, sha256Hex } from './crypto.ts';

const DEFAULT_ROLES = [
  { code: 'SUPER_ADMIN', name: 'Super Admin', description: 'Platforma bo‘yicha to‘liq nazorat va texnik sozlamalar' },
  { code: 'CLIENT_ADMIN', name: 'Client Admin', description: 'O‘z tenantiga tegishli marketplace boshqaruvi' },
  { code: 'END_USER', name: 'Foydalanuvchi', description: 'Telegram bot va WebApp marketplace foydalanuvchisi' },
];

const DEFAULT_PERMISSIONS = [
  { code: 'tenants.manage', name: 'Tenantlarni boshqarish', category: 'Platforma' },
  { code: 'clients.manage', name: 'Client Adminlarni boshqarish', category: 'Platforma' },
  { code: 'configs.manage', name: 'Global texnik sozlamalar', category: 'Xavfsizlik' },
  { code: 'monitoring.view', name: 'Monitoring va loglar', category: 'Platforma' },
  { code: 'listings.manage', name: 'E’lonlar moderatsiyasi', category: 'Biznes' },
  { code: 'pricing.manage', name: 'Narx tariflari', category: 'Biznes' },
  { code: 'users.manage', name: 'Foydalanuvchilar va balans', category: 'Biznes' },
  { code: 'payments.view', name: 'To‘lovlar va karta sozlamalari', category: 'Moliya' },
  { code: 'broadcast.send', name: 'Broadcast xabarlar', category: 'Marketing' },
  { code: 'settings.manage', name: 'Kanal va garant sozlamalari', category: 'Biznes' },
];

const DEFAULT_TEMPLATES = [
  {
    key: 'welcome_message',
    title: 'Bot salomlashuv matni',
    content:
      'Assalomu alaykum! eFootball Market botiga xush kelibsiz.\nBu yerda akkaunt sotish, sotib olish va xavfsiz obmen qilish mumkin.',
  },
  {
    key: 'listing_format',
    title: 'E’lon shabloni (Premium HTML)',
    content:
      '<b>#{type}</b>\n\n💵 <b>Narx:</b> {price}\n🔄 <b>Obmen ko‘rish:</b> {exchange}\n⚠️ <b>Google &amp; Game Center:</b> {security}\n☎️ <b>Murojaat:</b> {contact}\n\n📝 <b>Qo‘shilgan ma’lumot:</b>\n<blockquote>{description}</blockquote>\n\n<blockquote>♻️ <b>OLDI SOTDI GARANT ADMINLAR</b>\n{guarantors}\n\n🔻 <b>ELON BERISH UCHUN BOTIMIZ</b>\n{bot_username}</blockquote>',
  },
  {
    key: 'listing_custom_emojis',
    title: 'E’lon Custom Emoji ID lari (JSON)',
    content: '{}',
  },
  {
    key: 'guarantor_footer',
    title: 'Standart garant matni',
    content:
      'Diqqat! Pulni begonalarga o‘tkazmang. Barcha savdolar faqat rasmiy garant adminlar ishtirokida amalga oshiriladi.',
  },
  {
    key: 'payment_message',
    title: 'To‘lov yo‘riqnomasi',
    content:
      'Buyurtma #{order_code}\nKarta: {card_number}\nEgasi: {card_holder}\nAniq summa: {amount} so‘m\n⏳ Amal qilish muddati: 5 daqiqa',
  },
  {
    key: 'broadcast_default',
    title: 'Broadcast shabloni',
    content:
      '🔥 Yangi kuchli eFootball akkauntlar joylandi!\nEng so‘nggi takliflarni WebApp marketplace bo‘limida ko‘ring.',
  },
];

export async function ensureRbacAndTemplatesSeeded(): Promise<void> {
  for (const role of DEFAULT_ROLES) {
    await db
      .insert(adminRoles)
      .values(role)
      .onConflictDoNothing({ target: adminRoles.code });
  }
  for (const perm of DEFAULT_PERMISSIONS) {
    await db
      .insert(adminPermissions)
      .values(perm)
      .onConflictDoNothing({ target: adminPermissions.code });
  }
  const rolesRows = await db.select().from(adminRoles);
  const permsRows = await db.select().from(adminPermissions);
  const superRole = rolesRows.find((r) => r.code === 'SUPER_ADMIN');
  const clientRole = rolesRows.find((r) => r.code === 'CLIENT_ADMIN');
  const clientPermCodes = new Set([
    'listings.manage',
    'pricing.manage',
    'users.manage',
    'payments.view',
    'broadcast.send',
    'settings.manage',
  ]);

  if (superRole) {
    for (const p of permsRows) {
      await db
        .insert(adminRolePermissions)
        .values({ roleId: superRole.id, permissionId: p.id })
        .onConflictDoNothing();
    }
  }
  if (clientRole) {
    for (const p of permsRows) {
      if (clientPermCodes.has(p.code)) {
        await db
          .insert(adminRolePermissions)
          .values({ roleId: clientRole.id, permissionId: p.id })
          .onConflictDoNothing();
      }
    }
  }

  for (const tpl of DEFAULT_TEMPLATES) {
    await db
      .insert(globalTemplates)
      .values(tpl)
      .onConflictDoNothing({ target: globalTemplates.key });
  }
}

export async function createDefaultPricingTiers(tenantId: number): Promise<void> {
  const existing = await db.select().from(pricingTiers).where(eq(pricingTiers.tenantId, tenantId));
  if (existing.length > 0) return;
  await db.insert(pricingTiers).values([
    { tenantId, minPriceUzs: 0, maxPriceUzs: 500000, feeUzs: 3000, isActive: true, sortOrder: 1 },
    { tenantId, minPriceUzs: 500001, maxPriceUzs: 999999, feeUzs: 4000, isActive: true, sortOrder: 2 },
    { tenantId, minPriceUzs: 1000000, maxPriceUzs: 100000000, feeUzs: 5000, isActive: true, sortOrder: 3 },
  ]);
}

export async function seedInitialMarketplaceIfEmpty(appUrl: string): Promise<void> {
  await ensureRbacAndTemplatesSeeded();
  const existingTenants = await db.select().from(tenants);
  if (existingTenants.length > 0) return;

  const now = new Date();
  const plusDays = (d: number) => new Date(now.getTime() + d * 86400000);
  const minusDays = (d: number) => new Date(now.getTime() - d * 86400000);

  // Tenant A: Toshkent eFootball Market
  const [tenantA] = await db
    .insert(tenants)
    .values({
      slug: 'efootball-market-uz',
      name: 'Toshkent eFootball Market',
      clientName: 'Sardor Karimov',
      clientTelegramId: '104882910',
      clientPhone: '+998 90 123 45 67',
      clientEmail: 'sardor@market.uz',
      plan: 'PRO',
      status: 'ACTIVE',
      notes: 'Asosiy Toshkent eFootball marketplace tenanti.',
    })
    .returning();

  // Tenant B: Pro Squad Arena
  const [tenantB] = await db
    .insert(tenants)
    .values({
      slug: 'pro-squad-arena',
      name: 'Pro Squad Arena',
      clientName: 'Jasur Alimov',
      clientTelegramId: '209114732',
      clientPhone: '+998 93 555 22 11',
      clientEmail: 'jasur@prosquad.uz',
      plan: 'ENTERPRISE',
      status: 'ACTIVE',
      notes: 'Samarqand va vodiy auditoriyasi uchun alohida bozor.',
    })
    .returning();

  if (!tenantA || !tenantB) return;

  const secretA = generateOpaqueToken(16);
  const secretB = generateOpaqueToken(16);
  const baseUrl = (appUrl || 'https://example.uz').replace(/\/+$/, '');

  await db.insert(tenantSubscriptions).values([
    { tenantId: tenantA.id, plan: 'PRO', startsAt: minusDays(12), endsAt: plusDays(18), priceUzs: 350000, status: 'ACTIVE' },
    { tenantId: tenantB.id, plan: 'ENTERPRISE', startsAt: minusDays(25), endsAt: plusDays(5), priceUzs: 600000, status: 'ACTIVE' },
  ]);

  const [botA] = await db
    .insert(telegramBots)
    .values({
      tenantId: tenantA.id,
      telegramBotId: '7012938401',
      botUsername: 'EfootballMarketA_bot',
      botName: 'eFootball Market A',
      encryptedToken: encryptSecret('placeholder_configure_via_bot_constructor_A'),
      tokenHint: maskSecret('7012938401:A-kiritilmagan'),
      status: 'ACTIVE',
      webhookUrl: `${baseUrl}/api/v1/webhooks/telegram/${tenantA.id}`,
      encryptedWebhookSecret: encryptSecret(secretA),
      webhookSecretHash: sha256Hex(secretA),
      webhookActive: false,
      isVerifiedLive: false,
    })
    .returning();

  await db.insert(telegramBots).values({
    tenantId: tenantB.id,
    telegramBotId: '7098123456',
    botUsername: 'ProSquadArena_bot',
    botName: 'Pro Squad Arena Bot',
    encryptedToken: encryptSecret('placeholder_configure_via_bot_constructor_B'),
    tokenHint: maskSecret('7098123456:B-kiritilmagan'),
    status: 'ACTIVE',
    webhookUrl: `${baseUrl}/api/v1/webhooks/telegram/${tenantB.id}`,
    encryptedWebhookSecret: encryptSecret(secretB),
    webhookSecretHash: sha256Hex(secretB),
    webhookActive: false,
    isVerifiedLive: false,
  });

  await db.insert(tenantSettings).values([
    {
      tenantId: tenantA.id,
      marketplaceTitle: 'Toshkent eFootball Market',
      botDescription: 'Tekshirilgan Epic, Legend va ShowTime eFootball akkauntlari.',
      welcomeMessage: 'Assalomu alaykum! Toshkent eFootball Market botiga xush kelibsiz.',
      bannerUrl: '/src/assets/images/efootball_squad_hero_1798723394821.jpg',
      accentColor: '#059669',
      ownerName: 'Sardor Karimov',
      ownerUsername: 'sardor_efootball',
      ownerContactUrl: 'https://t.me/sardor_efootball',
      channelUsername: '@efootball_market_uz',
      targetChannelId: '-1001928374650',
      channelVerified: false,
      channelVerifiedAt: null,
      cardNumber: '8600 4920 1122 3344',
      cardHolder: 'SARDOR KARIMOV',
      bankName: 'Uzcard · Kapitalbank',
    },
    {
      tenantId: tenantB.id,
      marketplaceTitle: 'Pro Squad Arena',
      botDescription: 'Yuqori reytingli Division 1 akkauntlari savdo maydoni.',
      welcomeMessage: 'Assalomu alaykum! Pro Squad Arena bozoriga xush kelibsiz.',
      bannerUrl: '/src/assets/images/efootball_squad_hero_1798723394821.jpg',
      accentColor: '#0284c7',
      ownerName: 'Jasur Alimov',
      ownerUsername: 'jasur_arena',
      ownerContactUrl: 'https://t.me/jasur_arena',
      channelUsername: '@prosquad_arena',
      targetChannelId: '-1002019283746',
      channelVerified: false,
      channelVerifiedAt: null,
      cardNumber: '9860 1201 7788 9900',
      cardHolder: 'JASUR ALIMOV',
      bankName: 'Humo · TBC Bank',
    },
  ]);

  await createDefaultPricingTiers(tenantA.id);
  await createDefaultPricingTiers(tenantB.id);

  await db.insert(telegramChannels).values([
    {
      tenantId: tenantA.id,
      channelUsername: '@efootball_market_uz',
      channelId: '-1001928374650',
      title: 'eFootball Market UZ Rasmiy',
      canPost: false,
      isPrimary: true,
    },
    {
      tenantId: tenantB.id,
      channelUsername: '@prosquad_arena',
      channelId: '-1002019283746',
      title: 'Pro Squad Arena Kanal',
      canPost: false,
      isPrimary: true,
    },
  ]);

  await db.insert(tenantGuarantorAdmins).values([
    {
      tenantId: tenantA.id,
      name: 'Aziz Garant',
      telegramUsername: '@aziz_garant',
      profileUrl: 'https://t.me/aziz_garant',
      isActive: true,
      sortOrder: 1,
    },
    {
      tenantId: tenantA.id,
      name: 'Bekzod Admin',
      telegramUsername: '@bekzod_efootball',
      profileUrl: 'https://t.me/bekzod_efootball',
      isActive: true,
      sortOrder: 2,
    },
    {
      tenantId: tenantB.id,
      name: 'Doston Garant',
      telegramUsername: '@doston_garant',
      profileUrl: 'https://t.me/doston_garant',
      isActive: true,
      sortOrder: 1,
    },
  ]);

  await db.insert(guarantorAdmins).values([
    { tenantId: tenantA.id, displayName: 'Aziz Garant', username: '@aziz_garant', telegramUrl: 'https://t.me/aziz_garant', sortOrder: 1 },
    { tenantId: tenantA.id, displayName: 'Bekzod Admin', username: '@bekzod_efootball', telegramUrl: 'https://t.me/bekzod_efootball', sortOrder: 2 },
    { tenantId: tenantB.id, displayName: 'Doston Garant', username: '@doston_garant', telegramUrl: 'https://t.me/doston_garant', sortOrder: 1 },
  ]);

  const [uA1, uA2, uA3] = await db
    .insert(tenantUsers)
    .values([
      { tenantId: tenantA.id, telegramId: '501122334', username: 'dilshod_pes', firstName: 'Dilshod', lastName: 'Rustamov', phone: '+998 90 441 12 10', createdAt: minusDays(9) },
      { tenantId: tenantA.id, telegramId: '501998877', username: 'umid_fc', firstName: 'Umid', lastName: 'Sobirov', phone: '+998 97 332 10 99', createdAt: minusDays(4) },
      { tenantId: tenantA.id, telegramId: '502334455', username: 'shohruh_div1', firstName: 'Shohruh', lastName: 'Nazarov', createdAt: now },
    ])
    .returning();

  const [uB1] = await db
    .insert(tenantUsers)
    .values([
      { tenantId: tenantB.id, telegramId: '601223344', username: 'temur_epic', firstName: 'Temur', lastName: 'Xolmatov', createdAt: minusDays(6) },
    ])
    .returning();

  if (!uA1 || !uA2 || !uA3 || !uB1) return;

  await db.insert(balances).values([
    { tenantId: tenantA.id, userId: uA1.id, amountUzs: 45000 },
    { tenantId: tenantA.id, userId: uA2.id, amountUzs: 18000 },
    { tenantId: tenantA.id, userId: uA3.id, amountUzs: 5000 },
    { tenantId: tenantB.id, userId: uB1.id, amountUzs: 30000 },
  ]);

  await db.insert(balanceLedger).values([
    { tenantId: tenantA.id, userId: uA1.id, entryType: 'TOPUP', amountUzs: 50000, balanceAfterUzs: 50000, referenceId: 'ORD-INIT01', reason: 'Hamyon orqali balans to‘ldirish', createdAt: minusDays(6) },
    { tenantId: tenantA.id, userId: uA1.id, entryType: 'LISTING_FEE', amountUzs: -5000, balanceAfterUzs: 45000, referenceId: 'EF-1001', reason: 'E’lon joylash komissiyasi', createdAt: minusDays(5) },
    { tenantId: tenantA.id, userId: uA2.id, entryType: 'TOPUP', amountUzs: 22000, balanceAfterUzs: 22000, referenceId: 'ORD-INIT02', reason: 'Balans to‘ldirish', createdAt: minusDays(3) },
    { tenantId: tenantA.id, userId: uA2.id, entryType: 'LISTING_FEE', amountUzs: -4000, balanceAfterUzs: 18000, referenceId: 'EF-1002', reason: 'E’lon joylash komissiyasi', createdAt: minusDays(2) },
  ]);

  const insertedListings = await db
    .insert(listings)
    .values([
      {
        tenantId: tenantA.id,
        userId: uA1.id,
        listingCode: 'EF-1001',
        type: 'SELL',
        title: 'Epic Messi + Gullit · 3190 kuchli tarkib',
        priceUzs: 1450000,
        exchangeAllowed: true,
        exchangeOnly: false,
        googleLinked: true,
        gameCenterLinked: false,
        teamStrength: 3190,
        description: 'Konami ID toza, pochta bilan topshiriladi. Big Time Messi, Gullit, Vieira va Maldini mavjud. Div 1 ga 6 marta chiqqan.',
        feeUzs: 5000,
        status: 'ACTIVE',
        telegramChannelId: '-1001928374650',
        telegramMessageId: '412',
        publishedAt: minusDays(4),
        createdAt: minusDays(4),
      },
      {
        tenantId: tenantA.id,
        userId: uA2.id,
        listingCode: 'EF-1002',
        type: 'SELL',
        title: 'ShowTime Haaland + Mbappe asosiy tarkib',
        priceUzs: 780000,
        exchangeAllowed: true,
        exchangeOnly: false,
        googleLinked: false,
        gameCenterLinked: true,
        teamStrength: 3145,
        description: 'Jamoa balansi zo‘r, 240 ta zaxira o‘yinchi, 1200 tanga bor. Faqat garant orqali sotiladi.',
        feeUzs: 4000,
        status: 'ACTIVE',
        telegramChannelId: '-1001928374650',
        telegramMessageId: '415',
        publishedAt: minusDays(2),
        createdAt: minusDays(2),
      },
      {
        tenantId: tenantA.id,
        userId: uA3.id,
        listingCode: 'EF-1003',
        type: 'SELL',
        title: 'Oltin Legend kolleksiyasi · 3110',
        priceUzs: 420000,
        exchangeAllowed: false,
        exchangeOnly: false,
        googleLinked: false,
        gameCenterLinked: false,
        teamStrength: 3110,
        description: 'Hech narsaga ulanmagan toza akkaunt. Tezkor sotuv uchun qulay narx.',
        feeUzs: 3000,
        status: 'PENDING_MODERATION',
        createdAt: minusDays(0),
      },
      {
        tenantId: tenantA.id,
        userId: uA1.id,
        listingCode: 'EF-1004',
        type: 'BUY',
        title: '3150+ kuchli Konami ID akkaunt sotib olaman',
        priceUzs: 900000,
        exchangeAllowed: false,
        exchangeOnly: false,
        googleLinked: false,
        gameCenterLinked: false,
        teamStrength: 3150,
        description: 'Toza Konami ID bo‘lsin, gullit yoki vieira bo‘lsa yaxshi. Byudjet 900 ming so‘mgacha.',
        feeUzs: 4000,
        status: 'ACTIVE',
        telegramChannelId: '-1001928374650',
        telegramMessageId: '419',
        publishedAt: minusDays(1),
        createdAt: minusDays(1),
      },
      {
        tenantId: tenantA.id,
        userId: uA2.id,
        listingCode: 'EF-1005',
        type: 'SELL',
        title: 'Klassik starter akkaunt · 3040',
        priceUzs: 250000,
        exchangeAllowed: true,
        exchangeOnly: false,
        googleLinked: true,
        gameCenterLinked: false,
        teamStrength: 3040,
        description: 'Yangi boshlovchilar uchun tayyor asosiy tarkib. Obmen ham ko‘rib chiqiladi.',
        feeUzs: 3000,
        status: 'SOLD',
        publishedAt: minusDays(7),
        createdAt: minusDays(7),
      },
      {
        tenantId: tenantB.id,
        userId: uB1.id,
        listingCode: 'EF-2001',
        type: 'SELL',
        title: 'Arena Div 1 full Epic tarkib · 3210',
        priceUzs: 1850000,
        exchangeAllowed: false,
        exchangeOnly: false,
        googleLinked: true,
        gameCenterLinked: true,
        teamStrength: 3210,
        description: 'Pro Arena tenanti uchun alohida joylangan premium akkaunt.',
        feeUzs: 5000,
        status: 'ACTIVE',
        createdAt: minusDays(1),
      },
    ])
    .returning();

  const imgMap = [
    '/src/assets/images/efootball_card_legend_1798723395465.jpg',
    '/src/assets/images/efootball_card_epic_1798723396641.jpg',
    '/src/assets/images/efootball_card_pro_1798723397173.jpg',
    '/src/assets/images/efootball_card_starter_1798723397403.jpg',
    '/src/assets/images/efootball_card_starter_1798723397403.jpg',
    '/src/assets/images/efootball_card_legend_1798723395465.jpg',
  ];

  for (let i = 0; i < insertedListings.length; i++) {
    const row = insertedListings[i];
    if (!row) continue;
    await db.insert(listingImages).values({
      tenantId: row.tenantId,
      listingId: row.id,
      url: imgMap[i % imgMap.length] || imgMap[0]!,
      sortOrder: 0,
    });
    await db.insert(listingStatusHistory).values({
      tenantId: row.tenantId,
      listingId: row.id,
      fromStatus: 'DRAFT',
      toStatus: row.status,
      note: 'Boshlang‘ich holat yaratildi',
    });
  }

  const [order1, order2] = await db
    .insert(paymentOrders)
    .values([
      {
        tenantId: tenantA.id,
        userId: uA1.id,
        listingId: insertedListings[0]?.id ?? null,
        orderCode: 'ORD-A1001',
        paymentType: 'BALANCE_TOPUP',
        baseAmountUzs: 50000,
        uniqueAmountUzs: 50000,
        currency: 'UZS',
        uniqueReference: 'REF-A1001-U',
        status: 'PAID',
        providerName: 'HAMYON_API',
        providerTxId: 'HMY-882910',
        cardNumber: '8600 4920 1122 3344',
        cardHolder: 'SARDOR KARIMOV',
        expiresAt: minusDays(5),
        paidAt: minusDays(6),
        createdAt: minusDays(6),
      },
      {
        tenantId: tenantA.id,
        userId: uA3.id,
        listingId: insertedListings[2]?.id ?? null,
        orderCode: 'ORD-A1002',
        paymentType: 'LISTING_PAYMENT',
        baseAmountUzs: 3000,
        uniqueAmountUzs: 3000,
        currency: 'UZS',
        uniqueReference: 'REF-A1002-U',
        status: 'REVIEW_REQUIRED',
        providerName: 'HAMYON_API',
        cardNumber: '8600 4920 1122 3344',
        cardHolder: 'SARDOR KARIMOV',
        expiresAt: plusDays(1),
        createdAt: minusDays(0),
      },
      {
        tenantId: tenantB.id,
        userId: uB1.id,
        listingId: insertedListings[5]?.id ?? null,
        orderCode: 'ORD-B2001',
        paymentType: 'LISTING_PAYMENT',
        baseAmountUzs: 5000,
        uniqueAmountUzs: 5000,
        currency: 'UZS',
        uniqueReference: 'REF-B2001-U',
        status: 'PAID',
        providerName: 'HAMYON_API',
        providerTxId: 'HMY-991042',
        cardNumber: '9860 1201 7788 9900',
        cardHolder: 'JASUR ALIMOV',
        expiresAt: minusDays(1),
        paidAt: minusDays(1),
        createdAt: minusDays(1),
      },
    ])
    .returning();

  if (order1) {
    await db.insert(paymentTransactions).values({
      tenantId: tenantA.id,
      paymentOrderId: order1.id,
      providerTxId: 'HMY-882910',
      amountUzs: 50000,
      status: 'PAID',
      reconciled: true,
      rawMeta: { note: 'Boshlang‘ich tranzaksiya' },
    });
  }
  if (order2) {
    await db.insert(paymentTransactions).values({
      tenantId: tenantA.id,
      paymentOrderId: order2.id,
      providerTxId: 'HMY-PEND-1002',
      amountUzs: 3000,
      status: 'REVIEW_REQUIRED',
      reconciled: false,
      rawMeta: { note: 'Hamyon API kalitlari kiritilmagan — qo‘lda tekshirish kutilmoqda' },
    });
  }

  await db.insert(webhookLogs).values([
    {
      tenantId: tenantA.id,
      botId: botA?.id ?? null,
      eventType: 'setup_init',
      statusCode: 200,
      payloadSummary: 'Tenant @EfootballMarketA_bot konfiguratsiyasi tayyorlandi.',
    },
  ]);

  await db.insert(systemLogs).values([
    {
      tenantId: null,
      level: 'INFO',
      category: 'BACKEND',
      message: 'Multi-tenant markaziy SaaS sxemasi va RBAC rollari ishga tushirildi.',
    },
    {
      tenantId: tenantA.id,
      level: 'WARN',
      category: 'PAYMENT',
      message: 'Hamyon API kalitlari kiritilmagan — to‘lov tekshiruvi REVIEW_REQUIRED rejimida.',
    },
  ]);
}
