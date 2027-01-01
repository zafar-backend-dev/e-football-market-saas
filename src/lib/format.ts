export function formatUzs(amount: number | null | undefined): string {
  const num = Number(amount ?? 0);
  return `${Math.round(num).toLocaleString('uz-UZ').replace(/,/g, ' ')} so‘m`;
}

export function isFreeFee(feeUzs: number | null | undefined): boolean {
  return typeof feeUzs === 'number' && Number.isFinite(feeUzs) && feeUzs <= 0;
}

export function formatFeeUzs(feeUzs: number | null | undefined): string {
  if (isFreeFee(feeUzs)) return 'Bepul';
  return formatUzs(feeUzs);
}

export function formatShortDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('uz-UZ', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '—';
  return `${formatShortDate(d)} ${d.toLocaleTimeString('uz-UZ', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

export const LISTING_STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Qoralama',
  PENDING_PAYMENT: 'To‘lov kutilmoqda',
  READY_TO_SUBMIT: 'Tasdiqlash kutilmoqda',
  PAYMENT_CONFIRMED: 'To‘lov tasdiqlangan',
  PENDING_MODERATION: 'Moderatsiyada',
  ACTIVE: 'Faol',
  REJECTED: 'Rad etilgan',
  SOLD: 'Sotilgan',
  EXCHANGED: 'Obmen qilingan',
  EXPIRED: 'Muddati tugagan',
  DELETED: 'O‘chirilgan',
};

export const PAYMENT_STATUS_LABEL: Record<string, string> = {
  CREATED: 'Kutilmoqda',
  PREPARE: 'Kutilmoqda',
  PENDING: 'Kutilmoqda',
  WAITING: 'Kutilmoqda',
  PROCESSING: 'Kutilmoqda',
  VERIFYING: 'Tekshirilmoqda',
  CANCEL_REQUESTED: 'Bekor qilinmoqda',
  PAID: 'Tasdiqlangan',
  FAILED: 'Xatolik',
  EXPIRED: 'Muddati tugagan',
  CANCELLED: 'Bekor qilingan',
  REFUNDED: 'Qaytarilgan',
  REVIEW_REQUIRED: 'Tekshiruv talab etiladi',
};

export const TENANT_STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Faol',
  SUSPENDED: 'To‘xtatilgan',
  BLOCKED: 'Bloklangan',
  EXPIRED: 'Muddati tugagan',
  SETUP_PENDING: 'Sozlash kutilmoqda',
};

export function statusTextColor(status: string): string {
  switch (status) {
    case 'ACTIVE':
    case 'PAID':
    case 'COMPLETED':
    case 'SOLD':
    case 'EXCHANGED':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'READY_TO_SUBMIT':
    case 'PAYMENT_CONFIRMED':
      return 'text-sky-700 dark:text-sky-400';
    case 'PENDING_MODERATION':
    case 'CREATED':
    case 'PREPARE':
    case 'PENDING':
    case 'WAITING':
    case 'PROCESSING':
    case 'VERIFYING':
    case 'CANCEL_REQUESTED':
    case 'REVIEW_REQUIRED':
    case 'SETUP_PENDING':
    case 'SUSPENDED':
    case 'PENDING_PAYMENT':
    case 'RUNNING':
      return 'text-amber-700 dark:text-amber-400';
    case 'REJECTED':
    case 'BLOCKED':
    case 'FAILED':
    case 'EXPIRED':
    case 'CANCELLED':
    case 'DELETED':
      return 'text-rose-700 dark:text-rose-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}
