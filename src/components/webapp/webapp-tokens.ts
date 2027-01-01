import { LISTING_STATUS_LABEL } from '../../lib/format.ts';

export type ListingStatusTone = 'pending' | 'active' | 'waiting' | 'ready' | 'closed' | 'danger';

export interface ListingStatusTokenMeta {
  tone: ListingStatusTone;
  label: string;
  chipClass: string;
}

export interface ListingTypeTokenMeta {
  isBuy: boolean;
  label: string;
  badgeClass: string;
  cardAccentClass: string;
  placeholderClass: string;
}

const STATUS_CLASS_BY_TONE: Record<ListingStatusTone, string> = {
  pending: 'wa-status-pending',
  active: 'wa-status-active',
  waiting: 'wa-status-waiting',
  ready: 'wa-status-ready',
  closed: 'wa-status-closed',
  danger: 'wa-status-danger',
};

/**
 * Markazlashtirilgan holat token jadvali (raw hex kodlarsiz — faqat --wa-status-* tokenlari).
 */
export function getListingStatusToken(status: string, type?: string): ListingStatusTokenMeta {
  const isBuy = type === 'BUY';
  switch (status) {
    case 'ACTIVE':
      return {
        tone: 'active',
        label: LISTING_STATUS_LABEL[status] || 'Faol',
        chipClass: STATUS_CLASS_BY_TONE.active,
      };
    case 'PENDING_MODERATION':
    case 'VERIFYING':
      return {
        tone: 'pending',
        label: 'Tekshiruvda',
        chipClass: STATUS_CLASS_BY_TONE.pending,
      };
    case 'PENDING_PAYMENT':
    case 'DRAFT':
      return {
        tone: 'waiting',
        label: status === 'DRAFT' ? 'Qoralama' : 'To‘lov kutilmoqda',
        chipClass: STATUS_CLASS_BY_TONE.waiting,
      };
    case 'READY_TO_SUBMIT':
    case 'PAYMENT_CONFIRMED':
      return {
        tone: 'ready',
        label: LISTING_STATUS_LABEL[status] || 'Tasdiqlash kutilmoqda',
        chipClass: STATUS_CLASS_BY_TONE.ready,
      };
    case 'SOLD':
    case 'EXCHANGED':
    case 'EXPIRED':
    case 'DELETED':
      return {
        tone: 'closed',
        label:
          isBuy && status === 'SOLD'
            ? 'Yakunlandi'
            : status === 'SOLD'
              ? 'Yakunlandi'
              : LISTING_STATUS_LABEL[status] || 'Yakunlangan',
        chipClass: STATUS_CLASS_BY_TONE.closed,
      };
    case 'REJECTED':
      return {
        tone: 'danger',
        label: LISTING_STATUS_LABEL[status] || 'Rad etilgan',
        chipClass: STATUS_CLASS_BY_TONE.danger,
      };
    default:
      return {
        tone: 'closed',
        label: LISTING_STATUS_LABEL[status] || status,
        chipClass: STATUS_CLASS_BY_TONE.closed,
      };
  }
}

/**
 * Markazlashtirilgan e’lon turi token jadvali (SELL / BUY).
 */
export function getListingTypeToken(type: string): ListingTypeTokenMeta {
  const isBuy = type === 'BUY';
  if (isBuy) {
    return {
      isBuy: true,
      label: 'Sotib olish',
      badgeClass: 'wa-type-buy',
      cardAccentClass: 'wa-card-buy-accent',
      placeholderClass: 'wa-placeholder-buy',
    };
  }
  return {
    isBuy: false,
    label: 'Sotish',
    badgeClass: 'wa-type-sell',
    cardAccentClass: 'wa-card-sell-accent',
    placeholderClass: 'wa-placeholder-sell',
  };
}

export const WEBAPP_HELP_COPY = {
  heroCta: {
    title: 'Bozor banneri va e’lon joylash',
    description:
      'Banner Light va Dark rejimga mos ravishda avtomatik o‘zgaradi. «E’lon joylash» tugmasi sizni yangi sotish yoki sotib olish e’lonini yaratish bo‘limiga olib boradi.',
  },
  marketHeader: {
    title: 'Bozor katalogi',
    description:
      'Bu bo‘limda faqat moderatsiyadan o‘tgan faol e’lonlar va ularning jami soni ko‘rsatiladi. Yangi e’lon berish uchun o‘ng tomondagi tugmani bosing.',
  },
  marketFilters: {
    title: 'Kategoriya va obmen filtrlari',
    description:
      'Tur bo‘yicha (Barchasi, Sotish, Sotib olish) va xususiyat bo‘yicha (Obmen bor) e’lonlarni saralang. Qatorni barmoq bilan chapga-o‘ngga surishingiz mumkin.',
  },
  mineHeader: {
    title: 'Mening e’lonlarim',
    description:
      'Siz yaratgan barcha e’lonlar holat bo‘yicha shu yerda ko‘rinadi. Rasm yuklash va tartiblash faqat «Tahrirlash» oynasi ichida amalga oshiriladi.',
  },
  mineTabs: {
    title: 'Holat bo‘yicha saralash',
    description:
      'Hammasi, Tekshiruvda, Faol, To‘lov kutilmoqda va Yakunlangan bo‘limlari o‘rtasida almashing. Chiplar qatori mobil ekranda gorizontal suriladi.',
  },
  mineCardActions: {
    title: 'E’lon amallari',
    description:
      '«Tahrirlash» orqali ma’lumot va rasmlarni yangilashingiz, «Yakunlandi» / «Sotildi» orqali savdoni yopishingiz yoki «Bekor qilish» orqali e’lonni to‘xtatishingiz mumkin.',
  },
  bottomNav: {
    title: 'Asosiy navigatsiya',
    description:
      'Pastki panel orqali Bozor, Mening, Balans va Garant bo‘limlariga, yuqori tugmalar orqali esa Yangi e’lon va Narxlar bo‘limlariga tez o‘ting.',
  },
  cardTypeCode: {
    title: 'E’lon turi va kodi',
    description:
      '«Sotish» — akkaunt sotuvga qo‘yilgan, «Sotib olish» — xaridor qidirayotgan e’lon. Kodni qidiruvga yozib yoki garantga yuborib tez topishingiz mumkin.',
  },
  cardAttributes: {
    title: 'Bog‘lanish va obmen belgilari',
    description:
      'Google va Game Center — akkaunt qaysi tizimga ulanganini ko‘rsatadi. «Obmen mumkin» bo‘lsa boshqa akkauntga almashtirish ham kelishiladi.',
  },
  cardActions: {
    title: 'E’lon kartasidagi 3 ta amal',
    description:
      '«Sotuvchiga yozish» — e’lon egasi bilan bevosita bog‘lanish. «Garantga yozish» — rasmiy garant orqali xavfsiz savdo. «E’lon berish» — yangi e’lon yaratish oynasini ochadi.',
  },
  buyCardActions: {
    title: 'Sotib olish e’lonidagi amallar',
    description:
      '«Sotib oluvchiga yozish» — so‘rov egasi bilan bevosita bog‘lanish. «Garant bilan bog‘lanish» — rasmiy garant orqali xavfsiz kelishuv. Yangi e’lonni Bozor tepasidagi tugmadan yarating.',
  },
  freeListing: {
    title: 'Bepul e’lon joylash',
    description:
      'Ushbu narx oralig‘i uchun xizmat haqi 0 so‘m. To‘lov oynasi ochilmaydi va balansdan pul yechilmaydi — e’loningiz darhol tasdiqlash bosqichiga o‘tadi.',
  },
} as const;
