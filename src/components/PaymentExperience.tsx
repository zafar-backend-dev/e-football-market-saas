import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Loader2,
  RefreshCw,
  ShieldAlert,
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

function formatPlainSpacedUzs(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so‘m`;
}

function mapStatusToLabel(status: string): string {
  switch (status) {
    case 'PAID':
      return 'Tasdiqlandi';
    case 'CANCELLED':
      return 'Bekor qilindi';
    case 'EXPIRED':
      return 'Muddati tugadi';
    case 'RECONCILIATION_REQUIRED':
      return 'Tekshiruvda';
    case 'CANCEL_REQUESTED':
      return 'Bekor so‘ralgan';
    case 'FAILED':
      return 'Xatolik';
    case 'PREPARE':
      return 'Tayyorlanmoqda';
    case 'VERIFYING':
      return 'Tekshirilmoqda';
    default:
      return 'Kutilmoqda';
  }
}

function mapStatusBadgeClass(status: string): string {
  switch (status) {
    case 'PAID':
      return 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40';
    case 'CANCELLED':
    case 'FAILED':
      return 'bg-rose-500/20 text-rose-200 border border-rose-400/40';
    case 'EXPIRED':
      return 'bg-slate-500/25 text-slate-200 border border-slate-400/40';
    case 'RECONCILIATION_REQUIRED':
    case 'CANCEL_REQUESTED':
      return 'bg-sky-500/20 text-sky-200 border border-sky-400/40';
    default:
      return 'bg-amber-500/20 text-amber-200 border border-amber-400/40';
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

interface PaymentExperienceProps {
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
  onDoneNavigate: () => void;
  onNotify: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export function PaymentExperience({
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
  const [copiedField, setCopiedField] = useState<'card' | 'amount' | 'order' | 'pid' | null>(null);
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
    async (field: 'card' | 'amount' | 'order' | 'pid', value: string, toastMessage: string) => {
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
      } else if (res.ok || res.order?.status === 'CANCELLED') {
        triggerHaptic('warning');
        setStatusFeedback({ tone: 'info', text: res.message || 'To‘lov bekor qilindi.' });
        onNotify(res.message || 'To‘lov bekor qilindi.', 'info');
      } else {
        triggerHaptic('warning');
        setStatusFeedback({
          tone: 'warning',
          text: res.message || 'Bekor qilish tasdiqlanmadi — holat tekshiriladi.',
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

  // 1. LOADING STATE
  if (uiState === 'loading') {
    return (
      <div className="max-w-lg mx-auto space-y-4 animate-pulse" aria-busy="true">
        <div className="h-44 rounded-2xl bg-slate-200/80 dark:bg-slate-800/80" />
        <div className="h-36 rounded-2xl bg-slate-200/80 dark:bg-slate-800/80" />
        <div className="h-20 rounded-xl bg-slate-200/80 dark:bg-slate-800/80" />
        <div className="h-12 rounded-xl bg-slate-200/80 dark:bg-slate-800/80" />
      </div>
    );
  }

  // 2. ERROR / NOT FOUND STATE
  if (uiState === 'error' || !order) {
    return (
      <div className="max-w-lg mx-auto rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-900 p-6 text-center space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400">
          <XCircle className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
            To‘lov sahifasi ochilmadi
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {errorMessage || 'To‘lov buyurtmasi topilmadi yoki sizga tegishli emas.'}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
          {onReload && (
            <button
              type="button"
              onClick={onReload}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 active:scale-[0.99] transition"
            >
              <RefreshCw className="h-4 w-4" /> Qayta urinish
            </button>
          )}
          <button
            type="button"
            onClick={onDoneNavigate}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
          >
            <ArrowLeft className="h-4 w-4" /> Orqaga
          </button>
        </div>
      </div>
    );
  }

  const displayPaymentId = order.paymentId || order.providerTxId || null;
  const rawCard = (order.cardNumber || '').trim();
  const hasRealCard = rawCard.replace(/\D/g, '').length >= 8;
  const formattedCard = hasRealCard ? formatCardGroups(rawCard) : '';
  const cardDigitsOnly = hasRealCard ? rawCard.replace(/\D/g, '') : '';
  const hasCardHolder = Boolean((order.cardHolder || '').trim());
  const adjustment = Number(order.paymentAdjustmentUzs || 0);
  const baseAmount =
    typeof order.baseAmountUzs === 'number' && order.baseAmountUzs > 0
      ? order.baseAmountUzs
      : Math.max(0, order.uniqueAmountUzs - adjustment);

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');
  const progressPct = Math.max(0, Math.min(100, (remainingSec / totalWindowSec) * 100));
  const timerTone =
    remainingSec <= 30
      ? { text: 'text-rose-600 dark:text-rose-400', bar: 'bg-rose-500', border: 'border-rose-500/40' }
      : remainingSec <= 90
        ? { text: 'text-amber-600 dark:text-amber-400', bar: 'bg-amber-500', border: 'border-amber-500/40' }
        : { text: 'text-emerald-700 dark:text-emerald-400', bar: 'bg-emerald-500', border: 'border-emerald-500/30' };

  // 3. PAID SUCCESS SCREEN (strictly backend-verified!)
  if (isPaid) {
    const listingInModeration =
      listing && (listing.status === 'PENDING_MODERATION' || listing.status === 'ACTIVE');
    const successDesc =
      order.paymentType === 'BALANCE_TOPUP'
        ? `To‘lovingiz qabul qilindi. Balansingizga ${formatPlainSpacedUzs(baseAmount)} qo‘shildi.`
        : listingInModeration
          ? listing.status === 'ACTIVE'
            ? 'To‘lovingiz qabul qilindi. E’loningiz marketplace’da faol.'
            : 'To‘lovingiz qabul qilindi. E’lon moderatsiyaga yuborildi.'
          : 'To‘lovingiz qabul qilindi.';

    return (
      <div className="max-w-lg mx-auto space-y-4">
        <div className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900 p-6 text-center text-white shadow-lg space-y-4">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/20 ring-4 ring-emerald-500/20 text-emerald-300 shadow-[0_0_28px_rgba(16,185,129,0.35)]">
            <CheckCircle2 className="h-9 w-9" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-bold tracking-tight">
              To‘lov muvaffaqiyatli tasdiqlandi!
            </h2>
            <p className="text-sm text-emerald-100/85 leading-relaxed">{successDesc}</p>
          </div>
          <div className="pt-2 border-t border-white/10">
            <p className="text-[11px] text-emerald-200/70">Tasdiqlangan summa</p>
            <p className="font-mono text-2xl sm:text-3xl font-bold tabular-nums text-white mt-0.5">
              {formatPlainSpacedUzs(order.uniqueAmountUzs)}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs sm:text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Buyurtma raqami</span>
            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 select-all">
              {order.orderCode}
            </span>
          </div>
          {displayPaymentId && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Payment ID</span>
              <span className="font-mono text-slate-700 dark:text-slate-300 truncate max-w-[180px] select-all">
                {displayPaymentId}
              </span>
            </div>
          )}
          {listing && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">E’lon</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {listing.listingCode}
              </span>
            </div>
          )}
          {order.paidAt && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Tasdiqlangan vaqt</span>
              <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                {formatDateTime(order.paidAt)}
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onDoneNavigate}
          className="w-full min-h-[48px] rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-500 active:scale-[0.99] transition"
        >
          {order.paymentType === 'BALANCE_TOPUP' ? 'Balansga qaytish' : 'Mening e’lonlarimga o‘tish'}
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto space-y-4">
      {/* Compact Top Navigation Line (non-destructive back to list) */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onDoneNavigate}
          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition whitespace-nowrap"
        >
          <ArrowLeft className="h-4 w-4" />
          {order.paymentType === 'BALANCE_TOPUP' ? 'Balans' : 'Mening e’lonlarim'}
        </button>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums truncate">
          {order.orderCode}
        </span>
      </div>

      {/* 1. PREMIUM VISUAL BANK CARD */}
      <div className="rounded-2xl p-5 bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900 border border-emerald-500/30 shadow-lg text-white space-y-5 overflow-hidden">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-300">
              <CreditCard className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-sm font-bold tracking-wide leading-tight">HAMYON</p>
              <p className="text-[11px] text-emerald-100/70 leading-tight">To‘lov kartasi</p>
            </div>
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${mapStatusBadgeClass(order.status)}`}
          >
            {mapStatusToLabel(order.status)}
          </span>
        </div>

        {/* Card Number (ONLY real backend/Hamyon number — zero mocks!) */}
        <div className="space-y-2">
          {hasRealCard ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-lg sm:text-xl font-semibold tracking-wider tabular-nums text-white break-all select-all">
                {formattedCard}
              </p>
              <button
                type="button"
                onClick={() =>
                  void runCopy('card', cardDigitsOnly, 'Karta raqami nusxalandi')
                }
                className="min-h-[38px] shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 px-3 py-1.5 text-xs font-medium text-white transition active:scale-[0.98] whitespace-nowrap"
              >
                {copiedField === 'card' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-300" /> Nusxalandi ✓
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Nusxalash
                  </>
                )}
              </button>
            </div>
          ) : (
            <p className="text-xs text-emerald-100/75 leading-relaxed">
              Karta raqami provayderdan olinmadi. To‘lov rekvizitlari tayyor bo‘lganda shu yerda ko‘rsatiladi.
            </p>
          )}
        </div>

        {/* Card Holder */}
        <div className="pt-2 border-t border-white/10 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] tracking-wider text-emerald-100/60">KARTA EGASI</p>
            <p className="text-sm font-medium text-white truncate">
              {hasCardHolder ? order.cardHolder.trim() : 'Ma’lumot mavjud emas'}
            </p>
          </div>
          {listing && (
            <span className="shrink-0 font-mono text-[11px] text-emerald-200/80">
              {listing.listingCode}
            </span>
          )}
        </div>
      </div>

      {/* 2. EXACT PAYABLE AMOUNT HERO CARD */}
      <div className="rounded-2xl border border-emerald-500/40 bg-slate-900 text-white p-5 shadow-[0_0_24px_rgba(16,185,129,0.12)] space-y-3.5">
        <div className="text-center space-y-1">
          <p className="text-xs font-medium text-emerald-300/90">
            O‘tkazilishi kerak bo‘lgan ANIQ summa
          </p>
          <p className="font-mono text-3xl sm:text-4xl font-bold tracking-tight tabular-nums text-white break-words">
            {formatPlainSpacedUzs(order.uniqueAmountUzs)}
          </p>
          {adjustment > 0 && (
            <p className="text-[11px] text-slate-300 leading-snug pt-0.5">
              Asosiy summa: {formatUzs(baseAmount)}
              <span aria-hidden="true"> · </span>
              Anti-collision qo‘shimcha: <span className="font-mono font-semibold text-emerald-300">+{adjustment} so‘m</span>
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() =>
            void runCopy(
              'amount',
              String(order.uniqueAmountUzs),
              `Aniq summa nusxalandi: ${order.uniqueAmountUzs}`,
            )
          }
          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-400/40 px-4 py-2.5 text-sm font-semibold text-emerald-200 transition active:scale-[0.99] whitespace-nowrap"
        >
          {copiedField === 'amount' ? (
            <>
              <Check className="h-4 w-4 text-emerald-300" /> Nusxalandi ✓
            </>
          ) : (
            <>
              <Copy className="h-4 w-4" /> Summani nusxalash
            </>
          )}
        </button>
      </div>

      {/* 3. STRICT WARNING BANNER */}
      <div className="bg-amber-500/10 border border-amber-500/40 rounded-xl p-3.5 flex items-start gap-3">
        <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs leading-relaxed">
          <p className="font-bold text-amber-800 dark:text-amber-300">
            Muhim: Aynan shu summani yuboring!
          </p>
          <p className="text-amber-900/90 dark:text-amber-100/85">
            Ko‘rsatilgan miqdordan <strong>kam ham, ko‘p ham</strong> yubormang. Tizim to‘lovni faqat aynan shu{' '}
            <strong className="font-mono tabular-nums">{formatPlainSpacedUzs(order.uniqueAmountUzs)}</strong>{' '}
            summa orqali avtomatik aniqlaydi va tasdiqlaydi.
          </p>
        </div>
      </div>

      {/* 4. RECONCILIATION / CANCELLED / EXPIRED CALLOUT */}
      {isReconciling && (
        <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-3.5 flex items-start gap-3 text-xs text-sky-900 dark:text-sky-100 leading-relaxed">
          <ShieldAlert className="h-5 w-5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
          <p>
            <strong>To‘lov holati qo‘shimcha tekshiruvga yuborildi.</strong> Iltimos, qayta to‘lov qilmang.
          </p>
        </div>
      )}

      {(isCancelled || isExpired || isFailed) && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 flex items-start gap-3 text-xs text-rose-900 dark:text-rose-100 leading-relaxed">
          <XCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <p>
            {isCancelled
              ? 'To‘lov bekor qilingan.'
              : isExpired
                ? 'To‘lov muddati tugagan.'
                : order.lastError || 'To‘lov yaratishda xatolik yuz berdi.'}
          </p>
        </div>
      )}

      {/* 5. LIVE 5-MINUTE COUNTDOWN TIMER + PROGRESS BAR */}
      {isOpen && (
        <div className={`rounded-xl border ${timerTone.border} bg-white dark:bg-slate-900 p-3.5 space-y-2`}>
          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
              <Clock className={`h-4 w-4 shrink-0 ${timerTone.text}`} />
              To‘lov muddati:
            </span>
            <span className={`font-mono text-base font-bold tabular-nums ${timerTone.text}`}>
              {mm}:{ss}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className={`h-full rounded-full transition-all duration-700 ${timerTone.bar}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Dynamic check/cancel feedback */}
      {statusFeedback && (
        <div
          className={`rounded-xl border p-3 text-xs leading-relaxed ${
            statusFeedback.tone === 'error'
              ? 'border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
              : statusFeedback.tone === 'warning'
                ? 'border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                : statusFeedback.tone === 'success'
                  ? 'border-emerald-300 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
          }`}
        >
          {statusFeedback.text}
        </div>
      )}

      {/* 6. ORDER DETAILS CARD */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">Buyurtma raqami</span>
          <button
            type="button"
            onClick={() => void runCopy('order', order.orderCode, 'Buyurtma raqami nusxalandi')}
            className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-900 dark:text-slate-100 hover:text-emerald-600 dark:hover:text-emerald-400 transition"
          >
            <span className="truncate max-w-[160px]">{order.orderCode}</span>
            {copiedField === 'order' ? (
              <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            )}
          </button>
        </div>

        {displayPaymentId && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Payment ID</span>
            <button
              type="button"
              onClick={() => void runCopy('pid', displayPaymentId, 'Payment ID nusxalandi')}
              className="inline-flex items-center gap-1.5 font-mono text-slate-700 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 transition"
            >
              <span className="truncate max-w-[160px]">{displayPaymentId}</span>
              {copiedField === 'pid' ? (
                <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              )}
            </button>
          </div>
        )}

        {listing && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">E’lon</span>
            <span className="font-mono text-slate-700 dark:text-slate-300 truncate max-w-[180px]">
              {listing.listingCode}
            </span>
          </div>
        )}

        {order.createdAt && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Yaratilgan sana</span>
            <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
              {formatDateTime(order.createdAt)}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">Muddati</span>
          <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
            {formatDateTime(order.expiresAt)}
          </span>
        </div>
      </div>

      {/* Show real server error if present and not redundant */}
      {order.lastError && !isFailed && !isReconciling && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1 leading-relaxed">
          {order.lastError}
        </p>
      )}

      {/* 7. ACTION BUTTONS */}
      <div className="space-y-2.5 pt-1">
        {(isOpen || isReconciling) && (
          <button
            type="button"
            disabled={checking || cancelling}
            onClick={() => void handleCheck(false)}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 active:scale-[0.99] transition shadow-sm"
          >
            {checking ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Tekshirilmoqda...
              </>
            ) : (
              '✅ To‘lovni tekshirish'
            )}
          </button>
        )}

        {canCancel && (
          <button
            type="button"
            disabled={cancelling || checking}
            onClick={() => void handleCancel()}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 disabled:opacity-60 transition"
          >
            {cancelling ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Bekor qilinmoqda...
              </>
            ) : (
              'Bekor qilish'
            )}
          </button>
        )}

        {canRetry && (
          <button
            type="button"
            disabled={retrying}
            onClick={() => void handleRetry()}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 active:scale-[0.99] transition"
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
      </div>
    </div>
  );
}
