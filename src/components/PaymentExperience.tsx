import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatDateTime, formatUzs } from '../lib/format.ts';

export interface PaymentOrderView {
  id: number;
  listingId?: number | null;
  orderCode: string;
  paymentType: string;
  paymentId?: string | null;
  providerTxId?: string | null;
  providerName?: string;
  baseAmountUzs?: number;
  paymentAdjustmentUzs?: number;
  uniqueAmountUzs: number;
  currency?: string;
  cardNumber: string;
  cardHolder: string;
  status: string;
  providerStatus?: string | null;
  cancelReason?: string | null;
  lastError?: string | null;
  expiresAt: string;
  paidAt?: string | null;
  cancelledAt?: string | null;
  createdAt?: string;
}

export interface PaymentListingSummary {
  id: number;
  listingCode: string;
  title: string;
  status: string;
  priceUzs: number;
  exchangeOnly: boolean;
  feeUzs: number;
}

export type PaymentUiState =
  | 'loading'
  | 'ready'
  | 'checking'
  | 'pending'
  | 'paid'
  | 'cancelling'
  | 'cancelled'
  | 'expired'
  | 'reconciliation_required'
  | 'error';

const OPEN_STATUSES = new Set([
  'CREATED',
  'PENDING',
  'WAITING',
  'PREPARE',
  'VERIFYING',
  'CANCEL_REQUESTED',
]);

const DEFAULT_WINDOW_SEC = 300;
const POLL_INTERVAL_MS = 6000;

function formatCardGroups(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return raw.trim();
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

function detectCardNetwork(cardDigits: string): 'Uzcard' | 'Humo' | 'BANK KARTASI' {
  if (cardDigits.startsWith('8600') || cardDigits.startsWith('5614')) return 'Uzcard';
  if (cardDigits.startsWith('9860')) return 'Humo';
  return 'BANK KARTASI';
}

const TECHNICAL_ERROR_PATTERN =
  /hamyon|provider|provayder|gateway|\bapi\b|anti[\s-]?collision|payment[\s_-]?id|providertxid|tx[\s_-]?id|webhook|stack|sql|fetch|econn|timeout|http\s*\d{3}|\b5\d{2}\b/i;

function neutralizePaymentText(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw || '').trim();
  if (!cleaned || TECHNICAL_ERROR_PATTERN.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

function closePaymentWindow(): void {
  try {
    const wa = window.Telegram?.WebApp as { close?: () => void } | undefined;
    if (typeof wa?.close === 'function') {
      wa.close();
      return;
    }
  } catch {
    // Ignore close errors in restricted WebViews
  }
  try {
    window.close();
  } catch {
    // Browser may block closing tabs not opened by script; keep final screen visible
  }
}

function formatPlainSpacedUzs(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so‘m`;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = String(safe % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function mapWaitingText(status: string): string {
  switch (status) {
    case 'CANCEL_REQUESTED':
      return 'Bekor qilish tekshirilmoqda...';
    case 'VERIFYING':
      return 'To‘lov tekshirilmoqda...';
    case 'PREPARE':
      return 'To‘lov tayyorlanmoqda...';
    default:
      return 'To‘lovni kutyapmiz...';
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback for restricted WebViews
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function triggerHaptic(type: 'light' | 'success' | 'warning' | 'error') {
  const hf = window.Telegram?.WebApp?.HapticFeedback;
  if (!hf) return;
  if (type === 'light') hf.impactOccurred?.('light');
  else hf.notificationOccurred?.(type);
}

/**
 * Decorative geometric star/lattice watermark SVG placed safely behind card content.
 */
function CardGeometricPattern() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 200"
      fill="none"
      className="pointer-events-none select-none absolute -bottom-10 -right-10 h-44 w-44 opacity-20"
    >
      <g stroke="currentColor" strokeWidth="1.2">
        <circle cx="100" cy="100" r="82" />
        <circle cx="100" cy="100" r="62" />
        <circle cx="100" cy="100" r="40" />
        <rect x="42" y="42" width="116" height="116" rx="4" />
        <rect
          x="42"
          y="42"
          width="116"
          height="116"
          rx="4"
          transform="rotate(45 100 100)"
        />
        <rect
          x="58"
          y="58"
          width="84"
          height="84"
          rx="2"
          transform="rotate(22.5 100 100)"
        />
        <rect
          x="58"
          y="58"
          width="84"
          height="84"
          rx="2"
          transform="rotate(67.5 100 100)"
        />
      </g>
    </svg>
  );
}

interface PaymentExperienceProps {
  tenantName?: string;
  standaloneMode?: boolean;
  order: PaymentOrderView | null;
  listing: PaymentListingSummary | null;
  serverNowIso: string | null;
  loading: boolean;
  errorMessage: string | null;
  onOrderUpdated: (
    order: PaymentOrderView,
    listing: PaymentListingSummary | null,
    serverNowIso?: string | null,
  ) => void;
  onCheckStatus: (
    orderId: number,
    options?: { silent?: boolean },
  ) => Promise<{
    order?: PaymentOrderView;
    listing?: PaymentListingSummary | null;
    verified?: boolean;
    message?: string;
    serverNow?: string;
  } | null>;
  onPollStatus: (orderId: number) => Promise<{
    order?: PaymentOrderView;
    listing?: PaymentListingSummary | null;
    serverNow?: string;
  } | null>;
  onCancelOrder: (orderId: number) => Promise<{
    ok?: boolean;
    status?: string;
    order?: PaymentOrderView;
    listing?: PaymentListingSummary | null;
    message?: string;
    serverNow?: string;
  } | null>;
  onRetryPayment: (() => Promise<void>) | null;
  onReload: (() => void) | null;
  onConfirmSubmitListing?: ((listingId: number) => Promise<void>) | null;
  confirmSubmitting?: boolean;
  onDoneNavigate: () => void;
  onNotify: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export function PaymentExperience({
  tenantName,
  standaloneMode = false,
  order,
  listing,
  serverNowIso,
  loading,
  errorMessage,
  onOrderUpdated,
  onCheckStatus,
  onPollStatus,
  onCancelOrder,
  onRetryPayment,
  onReload,
  onConfirmSubmitListing,
  confirmSubmitting = false,
  onDoneNavigate,
  onNotify,
}: PaymentExperienceProps) {
  const [checking, setChecking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<{
    tone: 'info' | 'warning' | 'success' | 'error';
    text: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<'card' | 'amount' | 'order' | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const actionBusyRef = useRef(false);
  const pollingBusyRef = useRef(false);
  const expiryCheckedForRef = useRef<string | null>(null);

  // Track server clock offset so device time drift never corrupts countdown
  const serverOffsetMsRef = useRef<number>(0);
  useEffect(() => {
    if (!serverNowIso) return;
    const serverMs = new Date(serverNowIso).getTime();
    if (Number.isFinite(serverMs)) {
      serverOffsetMsRef.current = serverMs - Date.now();
    }
  }, [serverNowIso]);

  const [remainingSec, setRemainingSec] = useState<number>(0);

  const totalWindowSec = useMemo(() => {
    if (!order?.expiresAt || !order?.createdAt) return DEFAULT_WINDOW_SEC;
    const start = new Date(order.createdAt).getTime();
    const end = new Date(order.expiresAt).getTime();
    const diff = Math.round((end - start) / 1000);
    if (Number.isFinite(diff) && diff >= 30 && diff <= 3600) return diff;
    return DEFAULT_WINDOW_SEC;
  }, [order?.createdAt, order?.expiresAt]);

  const isOpen = Boolean(order && OPEN_STATUSES.has(order.status));
  const isPaid = order?.status === 'PAID';
  const isCancelled = order?.status === 'CANCELLED';
  const isExpired = order?.status === 'EXPIRED';
  const isFailed = order?.status === 'FAILED';
  const isReconciling = order?.status === 'RECONCILIATION_REQUIRED';
  const canCancel = Boolean(order && OPEN_STATUSES.has(order.status));
  const canRetry = Boolean(
    onRetryPayment &&
      order &&
      (order.status === 'CANCELLED' || order.status === 'EXPIRED' || order.status === 'FAILED') &&
      (!listing || listing.status === 'PENDING_PAYMENT' || listing.status === 'DRAFT'),
  );

  // Compute UI state name for consistent rendering
  const uiState: PaymentUiState = useMemo(() => {
    if (loading) return 'loading';
    if (errorMessage || !order) return 'error';
    if (isPaid) return 'paid';
    if (isReconciling) return 'reconciliation_required';
    if (isCancelled) return 'cancelled';
    if (isExpired) return 'expired';
    if (cancelling) return 'cancelling';
    if (checking) return 'checking';
    if (order.status === 'PENDING' || order.status === 'WAITING' || order.status === 'PREPARE') {
      return 'pending';
    }
    return 'ready';
  }, [loading, errorMessage, order, isPaid, isReconciling, isCancelled, isExpired, cancelling, checking]);

  const runCopy = useCallback(
    async (field: 'card' | 'amount' | 'order', value: string, toastMessage: string) => {
      if (!value) return;
      const ok = await copyTextSafe(value);
      if (!ok) {
        onNotify('Nusxalab bo‘lmadi. Qiymatni qo‘lda belgilab nusxalang.', 'error');
        return;
      }
      triggerHaptic('light');
      setCopiedField(field);
      onNotify(toastMessage, 'success');
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2200);
    },
    [onNotify],
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCheck = useCallback(
    async (silent = false) => {
      if (!order || actionBusyRef.current) return;
      actionBusyRef.current = true;
      setChecking(true);
      try {
        const res = await onCheckStatus(order.id, { silent });
        if (!res) {
          if (!silent) {
            setStatusFeedback({
              tone: 'error',
              text: 'Server bilan bog‘lanishda xatolik. Birozdan so‘ng qayta tekshiring.',
            });
          }
          return;
        }
        if (res.order) {
          onOrderUpdated(res.order, res.listing ?? listing, res.serverNow);
          const nextStatus = res.order.status;
          if (nextStatus === 'PAID') {
            triggerHaptic('success');
            setStatusFeedback(null);
          } else if (nextStatus === 'RECONCILIATION_REQUIRED') {
            triggerHaptic('warning');
            setStatusFeedback({
              tone: 'warning',
              text: 'To‘lov holati qo‘shimcha tekshiruvga yuborildi. Iltimos, qayta to‘lov qilmang.',
            });
          } else if (nextStatus === 'CANCELLED') {
            setStatusFeedback({ tone: 'error', text: 'To‘lov bekor qilingan.' });
          } else if (nextStatus === 'EXPIRED') {
            setStatusFeedback({ tone: 'warning', text: 'To‘lov muddati tugagan.' });
          } else if (!silent) {
            triggerHaptic('light');
            setStatusFeedback({
              tone: 'info',
              text: 'To‘lov hali aniqlanmadi. Birozdan so‘ng qayta tekshiring.',
            });
          }
        }
      } finally {
        actionBusyRef.current = false;
        setChecking(false);
      }
    },
    [order, listing, onCheckStatus, onOrderUpdated],
  );

  // Server-anchored countdown timer (survives refresh & background tabs)
  useEffect(() => {
    if (!order || !isOpen) {
      setRemainingSec(0);
      return;
    }
    const expiryMs = new Date(order.expiresAt).getTime();
    if (!Number.isFinite(expiryMs)) {
      setRemainingSec(0);
      return;
    }

    const computeLeft = () => {
      const syncedNow = Date.now() + serverOffsetMsRef.current;
      return Math.max(0, Math.floor((expiryMs - syncedNow) / 1000));
    };

    const tick = () => {
      const left = computeLeft();
      setRemainingSec(left);
      const key = `${order.id}:${order.expiresAt}`;
      if (left <= 0 && expiryCheckedForRef.current !== key) {
        expiryCheckedForRef.current = key;
        void handleCheck(true);
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [order?.id, order?.expiresAt, isOpen, handleCheck]);

  // Careful owner-scoped polling while open (stops on PAID/CANCELLED/EXPIRED/RECONCILIATION_REQUIRED/unmount)
  useEffect(() => {
    if (!order || !isOpen) return;
    let disposed = false;

    const poll = async () => {
      if (disposed || document.visibilityState !== 'visible') return;
      if (actionBusyRef.current || pollingBusyRef.current) return;
      pollingBusyRef.current = true;
      try {
        const res = await onPollStatus(order.id);
        if (disposed || !res?.order) return;
        if (
          res.order.status !== order.status ||
          res.order.cardNumber !== order.cardNumber ||
          res.order.uniqueAmountUzs !== order.uniqueAmountUzs ||
          res.order.expiresAt !== order.expiresAt ||
          res.order.paymentId !== order.paymentId
        ) {
          onOrderUpdated(res.order, res.listing ?? listing, res.serverNow);
          if (res.order.status === 'PAID') triggerHaptic('success');
        }
      } finally {
        pollingBusyRef.current = false;
      }
    };

    const id = window.setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS);
    return () => {
      disposed = true;
      window.clearInterval(id);
    };
  }, [
    order?.id,
    order?.status,
    order?.cardNumber,
    order?.uniqueAmountUzs,
    order?.expiresAt,
    order?.paymentId,
    isOpen,
    listing,
    onPollStatus,
    onOrderUpdated,
  ]);

  const handleCancel = useCallback(async () => {
    if (!order || !canCancel || actionBusyRef.current) return;
    actionBusyRef.current = true;
    setCancelling(true);
    try {
      const res = await onCancelOrder(order.id);
      if (!res) {
        setStatusFeedback({
          tone: 'error',
          text: 'Bekor qilish so‘rovini yuborib bo‘lmadi. Qayta urinib ko‘ring.',
        });
        return;
      }
      if (res.order) {
        onOrderUpdated(res.order, res.listing ?? listing, res.serverNow);
      }
      if (res.status === 'PAID' || res.order?.status === 'PAID') {
        triggerHaptic('success');
        setStatusFeedback(null);
        onNotify('To‘lov shu orada tushib ulgurgan — tasdiqlandi!', 'success');
      } else if (res.order?.status === 'CANCELLED') {
        triggerHaptic('warning');
        setStatusFeedback(null);
        onNotify('To‘lov bekor qilindi.', 'info');
      } else {
        triggerHaptic('warning');
        setStatusFeedback({
          tone: 'warning',
          text: neutralizePaymentText(
            res.message,
            'Bekor qilish tasdiqlanmadi. Iltimos, to‘lov holatini tekshiring.',
          ),
        });
      }
    } finally {
      actionBusyRef.current = false;
      setCancelling(false);
    }
  }, [order, canCancel, listing, onCancelOrder, onOrderUpdated, onNotify]);

  const handleRetry = useCallback(async () => {
    if (!onRetryPayment || actionBusyRef.current) return;
    actionBusyRef.current = true;
    setRetrying(true);
    try {
      setStatusFeedback(null);
      await onRetryPayment();
    } finally {
      actionBusyRef.current = false;
      setRetrying(false);
    }
  }, [onRetryPayment]);

  const resolvedTenantName = (tenantName || '').trim();
  const headerBrand = resolvedTenantName || 'To‘lov';

  const renderHeader = () => (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="wa-indigo-soft flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <span className="block font-display text-[15px] font-bold text-slate-900 dark:text-slate-100 truncate">
            {headerBrand}
          </span>
          {order?.orderCode && (
            <span className="block font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {order.orderCode}
            </span>
          )}
        </div>
      </div>
      {/* Visual language indicator (no i18n backend yet — UZ is active) */}
      <div
        aria-label="Til: UZ"
        className="wa-card shrink-0 inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold tracking-wide select-none"
      >
        <span className="text-indigo-700 dark:text-indigo-300">UZ</span>
        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">|</span>
        <span className="text-slate-400 dark:text-slate-500">RU</span>
        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">|</span>
        <span className="text-slate-400 dark:text-slate-500">EN</span>
      </div>
    </div>
  );

  // 1. LOADING STATE
  if (uiState === 'loading') {
    return (
      <div className="max-w-md mx-auto px-4 py-6 space-y-5 text-slate-900 dark:text-slate-100" aria-busy="true">
        {renderHeader()}
        <div className="space-y-4 animate-pulse">
          <div className="space-y-2 py-2">
            <div className="h-3.5 w-36 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="h-9 w-48 rounded-lg bg-slate-200 dark:bg-slate-800" />
          </div>
          <div className="h-44 rounded-2xl bg-slate-200 dark:bg-slate-800" />
          <div className="h-24 rounded-2xl bg-slate-200 dark:bg-slate-800" />
          <div className="h-20 rounded-xl bg-slate-200 dark:bg-slate-800" />
        </div>
      </div>
    );
  }

  // 2. ERROR / NOT FOUND STATE
  if (uiState === 'error' || !order) {
    return (
      <div className="max-w-md mx-auto px-4 py-6 space-y-5 text-slate-900 dark:text-slate-100">
        {renderHeader()}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#1e293b] shadow-sm p-6 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400">
            <XCircle className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              To‘lov sahifasi ochilmadi
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {neutralizePaymentText(
                errorMessage,
                'To‘lovni yaratib bo‘lmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
              )}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
            {onReload && (
              <button
                type="button"
                onClick={onReload}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 dark:bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-600 dark:hover:bg-blue-500 active:scale-[0.99] transition"
              >
                <RefreshCw className="h-4 w-4" /> Qayta urinish
              </button>
            )}
            {standaloneMode ? (
              <button
                type="button"
                onClick={closePaymentWindow}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Oynani yopish
              </button>
            ) : (
              <button
                type="button"
                onClick={onDoneNavigate}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <ArrowLeft className="h-4 w-4" /> Orqaga
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const rawCard = (order.cardNumber || '').trim();
  const cardDigitsOnly = rawCard.replace(/\D/g, '');
  const hasRealCard = cardDigitsOnly.length >= 8;
  const formattedCard = hasRealCard ? formatCardGroups(rawCard) : '';
  const cardNetwork = hasRealCard ? detectCardNetwork(cardDigitsOnly) : 'BANK KARTASI';
  const hasCardHolder = Boolean((order.cardHolder || '').trim());
  const adjustment = Number(order.paymentAdjustmentUzs || 0);
  const baseAmount =
    typeof order.baseAmountUzs === 'number' && order.baseAmountUzs > 0
      ? order.baseAmountUzs
      : Math.max(0, order.uniqueAmountUzs - adjustment);
  const amountIntegerString = String(Math.round(order.uniqueAmountUzs));

  const progressPct = Math.max(0, Math.min(100, (remainingSec / totalWindowSec) * 100));

  // 3. PAID SUCCESS SCREEN (strictly backend-verified!)
  if (isPaid) {
    const isReadyToSubmit =
      order.paymentType === 'LISTING_PAYMENT' && listing?.status === 'READY_TO_SUBMIT';
    const listingInModeration =
      listing && (listing.status === 'PENDING_MODERATION' || listing.status === 'ACTIVE');
    const successDesc =
      order.paymentType === 'BALANCE_TOPUP'
        ? `Balansingizga ${formatPlainSpacedUzs(baseAmount)} qo‘shildi.`
        : isReadyToSubmit
          ? 'To‘lov tasdiqlandi! E’loningizni moderatsiyaga yuborish uchun ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.'
          : listingInModeration
            ? listing.status === 'ACTIVE'
              ? 'E’loningiz bozorda faol holatda joylashtirildi.'
              : 'E’loningiz tekshiruvga yuborildi.'
            : 'To‘lovingiz muvaffaqiyatli qabul qilindi.';

    return (
      <div className="max-w-md mx-auto px-4 py-6 space-y-5 text-slate-900 dark:text-slate-100">
        {renderHeader()}

        <div className="rounded-2xl p-6 bg-white dark:bg-[#1e293b] border border-emerald-200 dark:border-emerald-800/60 shadow-sm text-center space-y-4">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-9 w-9" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              To‘lov tasdiqlandi!
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {successDesc}
            </p>
          </div>
        </div>

        {isReadyToSubmit && listing && (
          <div className="rounded-2xl p-4 bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-sky-700 dark:text-sky-300">
                E’lon ma’lumotlari
              </span>
              <span className="font-mono text-sky-700 dark:text-sky-300">
                #{listing.listingCode}
              </span>
            </div>
            <p className="font-semibold text-slate-900 dark:text-white line-clamp-2">
              {listing.title}
            </p>
            <p className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {listing.exchangeOnly ? 'Faqat obmen' : formatPlainSpacedUzs(listing.priceUzs)}
            </p>
          </div>
        )}

        <div className="rounded-2xl p-4 bg-white dark:bg-[#1e293b] shadow-sm border border-slate-200 dark:border-slate-700/60 space-y-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">Buyurtma №</span>
            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 select-all">
              {order.orderCode}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">To‘langan summa</span>
            <span className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatPlainSpacedUzs(order.uniqueAmountUzs)}
            </span>
          </div>
          {order.paidAt && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/50 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Tasdiqlangan vaqt</span>
              <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                {formatDateTime(order.paidAt)}
              </span>
            </div>
          )}
        </div>

        <div className="space-y-2.5">
          {isReadyToSubmit && listing && onConfirmSubmitListing && (
            <button
              type="button"
              disabled={confirmSubmitting}
              onClick={() => void onConfirmSubmitListing(listing.id)}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-3 text-sm font-semibold text-white active:scale-[0.99] transition shadow-sm disabled:opacity-60"
            >
              {confirmSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              Tasdiqlash (Moderatsiyaga yuborish)
            </button>
          )}
          <button
            type="button"
            onClick={closePaymentWindow}
            className={`w-full min-h-[48px] rounded-xl px-5 py-3 text-sm font-semibold active:scale-[0.99] transition shadow-sm ${
              isReadyToSubmit && onConfirmSubmitListing
                ? 'border border-slate-200 dark:border-slate-700 bg-transparent text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            Oynani yopish
          </button>
          {!standaloneMode && (
            <button
              type="button"
              onClick={onDoneNavigate}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition"
            >
              <ArrowLeft className="h-4 w-4" />
              {order.paymentType === 'BALANCE_TOPUP' ? 'Balansga qaytish' : 'Mening e’lonlarimga o‘tish'}
            </button>
          )}
        </div>

        <div className="border-t border-slate-200/80 dark:border-slate-700/60 pt-4 text-center">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Bu sahifa hech qachon karta ma’lumotlaringiz yoki SMS kodni so‘ramaydi.
          </p>
        </div>
      </div>
    );
  }

  // 4. CANCELLED TERMINAL SCREEN (strictly backend-confirmed!)
  if (isCancelled) {
    return (
      <div className="max-w-md mx-auto px-4 py-6 space-y-5 text-slate-900 dark:text-slate-100">
        {renderHeader()}

        <div className="rounded-2xl p-6 bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 shadow-sm text-center space-y-4">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400">
            <XCircle className="h-9 w-9" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              To‘lov bekor qilindi
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Buyurtma №{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {order.orderCode}
              </span>
            </p>
          </div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={closePaymentWindow}
            className="w-full min-h-[48px] rounded-xl bg-blue-700 dark:bg-blue-600 hover:bg-blue-600 dark:hover:bg-blue-500 px-5 py-3 text-sm font-semibold text-white active:scale-[0.99] transition shadow-sm"
          >
            Oynani yopish
          </button>
          {!standaloneMode && canRetry && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetry()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1e293b] px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 transition"
            >
              {retrying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Yangi buyurtma yaratilmoqda...
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4" /> Qayta to‘lov yaratish
                </>
              )}
            </button>
          )}
          {!standaloneMode && (
            <button
              type="button"
              onClick={onDoneNavigate}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition"
            >
              <ArrowLeft className="h-4 w-4" />
              {order.paymentType === 'BALANCE_TOPUP' ? 'Balans' : 'Orqaga'}
            </button>
          )}
        </div>

        <div className="border-t border-slate-200/80 dark:border-slate-700/60 pt-4 text-center">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Bu sahifa hech qachon karta ma’lumotlaringiz yoki SMS kodni so‘ramaydi.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 py-5 space-y-4 wa-page-enter text-slate-900 dark:text-slate-100">
      {/* 1. COMPACT HEADER */}
      {renderHeader()}

      {/* 2. ORDER & PAYABLE AMOUNT CARD (STITCH v3) */}
      <div className="wa-card p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="truncate">
            {resolvedTenantName ? `${resolvedTenantName} uchun aniq summa` : 'O‘tkaziladigan aniq summa'}
          </span>
          <button
            type="button"
            onClick={() => void runCopy('order', order.orderCode, 'Buyurtma raqami nusxalandi')}
            className="font-mono font-semibold text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-300 transition shrink-0"
          >
            № {order.orderCode}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <p className="font-mono text-[26px] font-extrabold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
            {formatPlainSpacedUzs(order.uniqueAmountUzs)}
          </p>
          <button
            type="button"
            onClick={() =>
              void runCopy(
                'amount',
                amountIntegerString,
                `Summa nusxalandi: ${amountIntegerString}`,
              )
            }
            className="wa-btn wa-subtle-surface shrink-0 inline-flex items-center gap-1.5 border px-3.5 text-[13px] font-semibold text-slate-800 dark:text-slate-100 hover:border-indigo-500/50 whitespace-nowrap"
          >
            {copiedField === 'amount' ? (
              <>
                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Nusxalandi
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                Nusxa
              </>
            )}
          </button>
        </div>

        {adjustment > 0 && (
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Asosiy summa: {formatUzs(baseAmount)} · Qo‘shimcha: +{adjustment} so‘m
          </p>
        )}

        <p className="text-xs font-medium text-amber-700 dark:text-amber-300 leading-relaxed">
          Aynan shu summani o‘tkazing — aks holda to‘lov o‘zi tasdiqlanmaydi.
        </p>
      </div>

      {/* 3. PREMIUM 3D-TILT INDIGO BANK CARD (STITCH v3) */}
      <div
        className="wa-card-3d rounded-2xl p-5 text-white shadow-xl relative overflow-hidden"
        style={{ background: 'linear-gradient(135deg, #1E3A8A 0%, #4F46E5 55%, #0F172A 100%)' }}
      >
        <CardGeometricPattern />
        <div className="relative z-10 space-y-6">
          {/* Top row: tenant name & BIN-detected card network */}
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 font-display text-[15px] font-bold tracking-wide truncate">
              <ShieldCheck className="h-5 w-5 shrink-0 text-indigo-100" />
              {headerBrand}
            </span>
            <span className="shrink-0 font-display text-xs font-bold tracking-wider text-blue-100">
              {cardNetwork}
            </span>
          </div>

          {/* Center: 4-digit grouped REAL card number */}
          <div className="min-h-[32px] flex items-center">
            {hasRealCard ? (
              <p className="text-[17px] min-[360px]:text-xl sm:text-2xl font-bold font-mono tracking-wider tabular-nums text-white select-all leading-tight break-words">
                {formattedCard}
              </p>
            ) : (
              <p className="text-xs sm:text-sm text-blue-100/90 leading-relaxed">
                To‘lov kartasi tayyorlanmoqda. Iltimos, birozdan so‘ng qayta tekshiring.
              </p>
            )}
          </div>

          {/* Bottom row: uppercase card holder & copy button */}
          <div className="flex items-end justify-between gap-3 pt-1">
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-wider opacity-90 truncate">
                {hasCardHolder ? order.cardHolder.trim().toUpperCase() : 'MA’LUMOT MAVJUD EMAS'}
              </p>
            </div>
            {hasRealCard && (
              <button
                type="button"
                onClick={() =>
                  void runCopy('card', cardDigitsOnly, 'Karta raqami nusxalandi')
                }
                className="min-h-[36px] shrink-0 inline-flex items-center gap-1.5 bg-white/20 hover:bg-white/30 backdrop-blur-sm rounded-lg px-3.5 py-1.5 text-sm font-medium text-white active:scale-[0.98] transition whitespace-nowrap"
              >
                {copiedField === 'card' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-200" />
                    Nusxalandi ✓
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Nusxalash
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 4. REMAINING TIME & STATUS CARD (STITCH v3) */}
      {isOpen && (
        <div className="wa-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-slate-600 dark:text-slate-300">
              Qolgan vaqt
            </span>
            <span className="font-mono text-base font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
              {formatCountdown(remainingSec)}
            </span>
          </div>

          <div className="wa-subtle-surface h-2 w-full overflow-hidden rounded-full">
            <div
              className="h-full rounded-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-700"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span>{mapWaitingText(order.status)}</span>
          </div>
        </div>
      )}

      {/* SPECIAL STATUS CALLOUTS */}
      {isReconciling && (
        <div className="rounded-2xl p-4 bg-white dark:bg-[#1e293b] shadow-sm border border-sky-300/70 dark:border-sky-500/40 flex items-start gap-3 text-xs sm:text-sm text-sky-900 dark:text-sky-100 leading-relaxed">
          <ShieldAlert className="h-5 w-5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
          <p>
            <strong>To‘lov qo‘shimcha tekshiruvga yuborildi.</strong> Iltimos, qayta to‘lov qilmang — natija tekshirilmoqda.
          </p>
        </div>
      )}

      {(isExpired || isFailed) && (
        <div className="rounded-2xl p-4 bg-white dark:bg-[#1e293b] shadow-sm border border-rose-300/70 dark:border-rose-500/40 flex items-start gap-3 text-xs sm:text-sm text-rose-800 dark:text-rose-200 leading-relaxed">
          <XCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <p>
            {isExpired
              ? 'To‘lov muddati tugagan. Yangi to‘lov buyurtmasi yarating.'
              : 'To‘lovni yaratib bo‘lmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.'}
          </p>
        </div>
      )}

      {/* Dynamic check/cancel feedback */}
      {statusFeedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
            statusFeedback.tone === 'error'
              ? 'border-rose-300/80 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
              : statusFeedback.tone === 'warning'
                ? 'border-amber-300/80 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                : statusFeedback.tone === 'success'
                  ? 'border-emerald-300/80 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200/80 dark:border-slate-700/60 bg-white dark:bg-[#1e293b] text-slate-700 dark:text-slate-300'
          }`}
        >
          {statusFeedback.text}
        </div>
      )}

      {/* 5. THREE-STEP INSTRUCTIONS (STITCH v3 CARD) */}
      {isOpen && (
        <section className="wa-card p-4 space-y-3">
          <h2 className="font-display text-[15px] font-bold text-slate-900 dark:text-white">
            To‘lov tartibi
          </h2>
          <ol className="space-y-2.5">
            {[
              'Karta raqami va summani nusxalang.',
              'Bank ilovangizda shu kartaga aynan shu summani o‘tkazing.',
              'Sahifani yopmang — to‘lov o‘zi tasdiqlanadi.',
            ].map((stepText, idx) => (
              <li key={idx} className="flex items-center gap-2.5 text-[13px] text-slate-600 dark:text-slate-300 leading-snug">
                <span className="wa-indigo-soft flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold tabular-nums">
                  {idx + 1}
                </span>
                <span>{stepText}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* 6. ACTION BUTTONS (STITCH v3) */}
      <div className="space-y-2.5 pt-1">
        {(isOpen || isReconciling) && (
          <button
            type="button"
            disabled={checking || cancelling}
            onClick={() => void handleCheck(false)}
            className="wa-btn wa-indigo-pill w-full inline-flex items-center justify-center gap-2 px-4 text-sm font-bold shadow-sm hover:opacity-95 disabled:opacity-60"
          >
            {checking ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Tekshirilmoqda...
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" /> To‘lovni tekshirish
              </>
            )}
          </button>
        )}

        {canRetry && (
          <button
            type="button"
            disabled={retrying}
            onClick={() => void handleRetry()}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 dark:bg-blue-600 hover:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm disabled:opacity-60 active:scale-[0.99] transition"
          >
            {retrying ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Yangi buyurtma yaratilmoqda...
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" /> Qayta to‘lov yaratish
              </>
            )}
          </button>
        )}

        <div className="flex items-center gap-2.5">
          {canCancel && (
            <button
              type="button"
              disabled={cancelling || checking}
              onClick={() => void handleCancel()}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1e293b] px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 disabled:opacity-60 transition"
            >
              {cancelling ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Bekor qilinmoqda...
                </>
              ) : (
                'To‘lovni bekor qilish'
              )}
            </button>
          )}
          {standaloneMode && !canCancel && (
            <button
              type="button"
              onClick={closePaymentWindow}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1e293b] px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              Oynani yopish
            </button>
          )}
          {!standaloneMode && (
            <button
              type="button"
              onClick={onDoneNavigate}
              className={`${canCancel ? 'shrink-0' : 'w-full'} min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent px-4 py-2 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition whitespace-nowrap`}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {order.paymentType === 'BALANCE_TOPUP' ? 'Balans' : 'Orqaga'}
            </button>
          )}
        </div>
      </div>

      {/* 7. SECURITY NOTE */}
      <div className="border-t border-slate-200/80 dark:border-slate-700/60 pt-4 text-center">
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          Bu sahifa hech qachon karta ma’lumotlaringiz yoki SMS kodni so‘ramaydi.
        </p>
      </div>
    </div>
  );
}
