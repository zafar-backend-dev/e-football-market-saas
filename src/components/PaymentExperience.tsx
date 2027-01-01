import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Gift,
  Loader2,
  Moon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  XCircle,
} from 'lucide-react';
import { formatDateTime, formatUzs, isFreeFee } from '../lib/format.ts';
import { WaFreeBadge } from './webapp/wa-primitives.tsx';
import { WebAppHelpButton } from './webapp/WebAppHelpButton.tsx';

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
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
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
  theme,
  onToggleTheme,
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
    <header className="sticky top-0 z-30 wa-glass -mx-4 px-4 py-3 border-b border-[var(--wa-border)] flex items-center justify-between gap-2">
      <div className="flex items-center gap-2.5 min-w-0">
        {!standaloneMode ? (
          <button
            type="button"
            onClick={onDoneNavigate}
            aria-label="Orqaga"
            className="w-9 h-9 rounded-xl border border-[var(--wa-border)] bg-[var(--wa-card)] text-[var(--wa-text-primary)] flex items-center justify-center shrink-0 hover:border-indigo-500/40 transition-colors"
          >
            <ArrowLeft className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        ) : (
          <div className="wa-indigo-soft flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
        )}
        <div className="flex flex-col min-w-0">
          <span className="font-display font-bold text-[15px] leading-tight text-[var(--wa-text-primary)] truncate">
            Karta orqali to‘lov
          </span>
          <span className="font-mono text-[11px] text-[var(--wa-text-muted)] tabular-nums truncate">
            {order?.orderCode || headerBrand}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <WebAppHelpButton
          title="Karta orqali to‘lov"
          description="Karta raqami va aniq summani nusxalab, bank ilovangizdan o‘tkazing. To‘lov avtomatik tekshiriladi."
        />
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Mavzuni almashtirish"
            className="w-9 h-9 rounded-xl border border-[var(--wa-border)] bg-[var(--wa-card)] text-[var(--wa-text-muted)] flex items-center justify-center hover:border-emerald-500/40 transition-colors"
          >
            {theme === 'dark' ? (
              <Sun className="h-[18px] w-[18px]" aria-hidden="true" />
            ) : (
              <Moon className="h-[18px] w-[18px]" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    </header>
  );

  // 1. LOADING STATE
  if (uiState === 'loading') {
    return (
      <div className="max-w-md mx-auto px-4 pb-8 flex flex-col gap-4 text-[var(--wa-text-primary)]" aria-busy="true">
        {renderHeader()}
        <div className="flex flex-col gap-4 pt-1">
          <div className="wa-card p-4 space-y-2.5">
            <div className="h-3.5 w-36 rounded-lg wa-skeleton" />
            <div className="h-8 w-48 rounded-lg wa-skeleton" />
          </div>
          <div className="h-44 rounded-2xl wa-skeleton" />
          <div className="h-24 rounded-2xl wa-skeleton" />
          <div className="h-24 rounded-2xl wa-skeleton" />
        </div>
      </div>
    );
  }

  // 2. ERROR / NOT FOUND STATE
  if (uiState === 'error' || !order) {
    return (
      <div className="max-w-md mx-auto px-4 pb-8 flex flex-col gap-4 text-[var(--wa-text-primary)]">
        {renderHeader()}
        <div className="wa-card p-6 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/12 text-rose-600 dark:text-rose-400">
            <XCircle className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-bold text-[var(--wa-text-primary)]">
              To‘lov sahifasi ochilmadi
            </h2>
            <p className="text-[13px] text-[var(--wa-text-secondary)] leading-relaxed">
              {neutralizePaymentText(
                errorMessage,
                'To‘lovni yaratib bo‘lmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
              )}
            </p>
          </div>
          <div className="flex flex-col gap-2.5 pt-1">
            {onReload && (
              <button
                type="button"
                onClick={onReload}
                className="wa-btn wa-indigo-pill w-full inline-flex items-center justify-center gap-2 px-5 text-[14px] font-bold shadow-sm hover:opacity-95"
              >
                <RefreshCw className="h-4 w-4" /> Qayta urinish
              </button>
            )}
            {standaloneMode ? (
              <button
                type="button"
                onClick={closePaymentWindow}
                className="wa-btn w-full border border-[var(--wa-border)] bg-[var(--wa-card)] text-[var(--wa-text-primary)] inline-flex items-center justify-center gap-2 px-5 text-[13px] font-semibold"
              >
                Oynani yopish
              </button>
            ) : (
              <button
                type="button"
                onClick={onDoneNavigate}
                className="wa-btn w-full border border-[var(--wa-border)] bg-[var(--wa-card)] text-[var(--wa-text-primary)] inline-flex items-center justify-center gap-2 px-5 text-[13px] font-semibold"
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
  const cardBinPrefix = hasRealCard ? cardDigitsOnly.slice(0, 4) : '';
  const hasCardHolder = Boolean((order.cardHolder || '').trim());
  const adjustment = Number(order.paymentAdjustmentUzs || 0);
  const baseAmount =
    typeof order.baseAmountUzs === 'number' && order.baseAmountUzs > 0
      ? order.baseAmountUzs
      : Math.max(0, order.uniqueAmountUzs - adjustment);
  const amountIntegerString = String(Math.round(order.uniqueAmountUzs));

  const progressPct = Math.max(0, Math.min(100, (remainingSec / totalWindowSec) * 100));

  // Defensive guard: NEVER show card transfer UI for a free (0 so‘m) listing
  if (
    order.paymentType === 'LISTING_PAYMENT' &&
    (isFreeFee(baseAmount) || (listing && isFreeFee(listing.feeUzs)))
  ) {
    return (
      <div className="max-w-md mx-auto px-4 pb-8 flex flex-col gap-4 text-[var(--wa-text-primary)]">
        {renderHeader()}
        <div className="wa-free-card rounded-[20px] p-6 text-center space-y-4">
          <div className="wa-free-badge mx-auto flex h-16 w-16 items-center justify-center rounded-2xl">
            <Gift className="h-8 w-8" aria-hidden="true" />
          </div>
          <div className="flex justify-center">
            <WaFreeBadge label="Bepul" size="md" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-bold tracking-tight text-emerald-950 dark:text-emerald-100">
              Bu e’lon bepul!
            </h2>
            <p className="text-[13px] text-emerald-900/85 dark:text-emerald-100/85 leading-relaxed">
              Hech qanday to‘lov talab qilinmaydi. «Mening» bo‘limiga qaytib e’loningizni darhol tasdiqlashingiz mumkin.
            </p>
          </div>
          <button
            type="button"
            onClick={onDoneNavigate}
            className="wa-btn wa-btn-sheen wa-brand-pill w-full min-h-[46px] rounded-[12px] text-[13px] font-bold"
          >
            E’lonlarimga qaytish
          </button>
        </div>
      </div>
    );
  }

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
      <div className="max-w-md mx-auto px-4 pb-8 flex flex-col gap-4 text-[var(--wa-text-primary)]">
        {renderHeader()}

        <div className="wa-card p-6 border-emerald-500/35 text-center space-y-4">
          <div className="wa-brand-soft mx-auto flex h-16 w-16 items-center justify-center rounded-2xl">
            <CheckCircle2 className="h-9 w-9" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-bold tracking-tight text-[var(--wa-text-primary)]">
              To‘lov tasdiqlandi!
            </h2>
            <p className="text-[13px] text-[var(--wa-text-secondary)] leading-relaxed">
              {successDesc}
            </p>
          </div>
        </div>

        {isReadyToSubmit && listing && (
          <div className="wa-card p-4 border-indigo-500/30 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--wa-indigo-soft-text)]">
                E’lon ma’lumotlari
              </span>
              <span className="font-mono text-[var(--wa-indigo-soft-text)]">
                #{listing.listingCode}
              </span>
            </div>
            <p className="font-semibold text-[var(--wa-text-primary)] line-clamp-2">
              {listing.title}
            </p>
            <p className="font-mono font-bold tabular-nums text-[var(--wa-accent-soft-text)]">
              {listing.exchangeOnly ? 'Faqat obmen' : formatPlainSpacedUzs(listing.priceUzs)}
            </p>
          </div>
        )}

        <div className="wa-card p-4 space-y-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--wa-text-muted)]">Buyurtma №</span>
            <span className="font-mono font-semibold text-[var(--wa-text-primary)] select-all">
              {order.orderCode}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--wa-text-muted)]">To‘langan summa</span>
            <span className="font-mono font-bold tabular-nums text-[var(--wa-accent-soft-text)]">
              {formatPlainSpacedUzs(order.uniqueAmountUzs)}
            </span>
          </div>
          {order.paidAt && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--wa-border)] text-xs">
              <span className="text-[var(--wa-text-muted)]">Tasdiqlangan vaqt</span>
              <span className="font-mono text-[var(--wa-text-secondary)] tabular-nums">
                {formatDateTime(order.paidAt)}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2.5">
          {isReadyToSubmit && listing && onConfirmSubmitListing && (
            <button
              type="button"
              disabled={confirmSubmitting}
              onClick={() => void onConfirmSubmitListing(listing.id)}
              className="wa-btn wa-brand-pill w-full inline-flex items-center justify-center gap-2 px-5 text-[14px] font-bold shadow-sm hover:opacity-95 disabled:opacity-60"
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
            className={`wa-btn w-full px-5 text-[14px] font-bold shadow-sm ${
              isReadyToSubmit && onConfirmSubmitListing
                ? 'border border-[var(--wa-border)] bg-[var(--wa-card)] text-[var(--wa-text-primary)]'
                : 'wa-brand-pill hover:opacity-95'
            }`}
          >
            Oynani yopish
          </button>
          {!standaloneMode && (
            <button
              type="button"
              onClick={onDoneNavigate}
              className="wa-btn w-full inline-flex items-center justify-center gap-1.5 border border-[var(--wa-border)] bg-[var(--wa-card)] px-4 text-[13px] font-semibold text-[var(--wa-text-primary)]"
            >
              <ArrowLeft className="h-4 w-4" />
              {order.paymentType === 'BALANCE_TOPUP' ? 'Balansga qaytish' : 'Mening e’lonlarimga o‘tish'}
            </button>
          )}
        </div>

        <p className="text-[11px] text-center px-4 text-[var(--wa-text-muted)] leading-relaxed">
          Hech qachon karta PIN-kodi yoki SMS tasdiqlash kodini hech kimga bermang.
        </p>
      </div>
    );
  }

  // 4. CANCELLED TERMINAL SCREEN (strictly backend-confirmed!)
  if (isCancelled) {
    return (
      <div className="max-w-md mx-auto px-4 pb-8 flex flex-col gap-4 text-[var(--wa-text-primary)]">
        {renderHeader()}

        <div className="wa-card p-6 text-center space-y-4">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-500/12 text-rose-600 dark:text-rose-400">
            <XCircle className="h-9 w-9" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-bold tracking-tight text-[var(--wa-text-primary)]">
              To‘lov bekor qilindi
            </h2>
            <p className="text-[13px] text-[var(--wa-text-secondary)] leading-relaxed">
              Buyurtma №{' '}
              <span className="font-mono font-semibold text-[var(--wa-text-primary)]">
                {order.orderCode}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={closePaymentWindow}
            className="wa-btn wa-indigo-pill w-full px-5 text-[14px] font-bold shadow-sm hover:opacity-95"
          >
            Oynani yopish
          </button>
          {!standaloneMode && canRetry && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetry()}
              className="wa-btn w-full inline-flex items-center justify-center gap-2 border border-[var(--wa-border)] bg-[var(--wa-card)] px-4 text-[13px] font-semibold text-[var(--wa-text-primary)] disabled:opacity-60"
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
              className="wa-btn w-full inline-flex items-center justify-center gap-1.5 border border-[var(--wa-border)] bg-[var(--wa-card)] px-4 text-[13px] font-semibold text-[var(--wa-text-primary)]"
            >
              <ArrowLeft className="h-4 w-4" />
              {order.paymentType === 'BALANCE_TOPUP' ? 'Balansga qaytish' : 'Orqaga'}
            </button>
          )}
        </div>

        <p className="text-[11px] text-center px-4 text-[var(--wa-text-muted)] leading-relaxed">
          Hech qachon karta PIN-kodi yoki SMS tasdiqlash kodini hech kimga bermang.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 pb-8 flex flex-col gap-4 wa-page-enter text-[var(--wa-text-primary)]">
      {/* 1. CONTEXTUAL STICKY GLASS HEADER (STITCH v3) */}
      {renderHeader()}

      {/* 2. EXACT AMOUNT CARD (STITCH v3) */}
      <section className="wa-card p-4 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-[12px] text-[var(--wa-text-muted)] truncate">
              O‘tkaziladigan aniq summa
            </span>
            <p className="font-mono text-[26px] font-extrabold tabular-nums tracking-tight text-[var(--wa-text-primary)] leading-tight">
              {formatPlainSpacedUzs(order.uniqueAmountUzs)}
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              void runCopy(
                'amount',
                amountIntegerString,
                `Summa nusxalandi: ${amountIntegerString}`,
              )
            }
            className="wa-btn wa-subtle-surface shrink-0 inline-flex items-center gap-1.5 border px-3.5 text-[13px] font-semibold text-[var(--wa-text-primary)] hover:border-indigo-500/50 whitespace-nowrap"
          >
            {copiedField === 'amount' ? (
              <>
                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Olindi!
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 text-[var(--wa-text-muted)]" />
                Nusxa
              </>
            )}
          </button>
        </div>

        {adjustment > 0 && (
          <p className="text-[11px] text-[var(--wa-text-muted)] tabular-nums font-mono">
            Asosiy: {formatUzs(baseAmount)} · Qo‘shimcha: +{adjustment} so‘m
          </p>
        )}

        <p className="text-[12px] font-medium text-amber-700 dark:text-amber-300 leading-relaxed">
          Aynan shu summani o‘tkazing — aks holda to‘lov o‘zi tasdiqlanmaydi.
        </p>
      </section>

      {/* 3. PREMIUM 3D-TILT INDIGO BANK CARD (STITCH v3) */}
      <section
        className="wa-card-3d rounded-2xl p-5 text-white shadow-xl relative overflow-hidden flex flex-col gap-6"
        style={{ background: 'linear-gradient(135deg, #1E3A8A 0%, #4F46E5 55%, #0F172A 100%)' }}
      >
        <CardGeometricPattern />
        <div className="relative z-10 flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-display text-[15px] font-bold tracking-wide truncate">
            <ShieldCheck className="h-5 w-5 shrink-0 text-indigo-100" />
            {headerBrand}
          </span>
          <span className="shrink-0 rounded-full bg-white/18 px-2.5 py-1 font-mono text-[11px] font-bold tracking-wide text-white">
            {cardBinPrefix ? `${cardNetwork} · ${cardBinPrefix}` : cardNetwork}
          </span>
        </div>

        <div className="relative z-10 flex flex-col gap-1">
          <span className="text-[11px] opacity-75">Karta raqami</span>
          {hasRealCard ? (
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-[18px] min-[380px]:text-[20px] font-bold tracking-wider tabular-nums text-white select-all leading-tight break-words">
                {formattedCard}
              </p>
              <button
                type="button"
                onClick={() =>
                  void runCopy('card', cardDigitsOnly, 'Karta raqami nusxalandi')
                }
                className="shrink-0 inline-flex items-center gap-1 rounded-xl bg-white/20 hover:bg-white/30 backdrop-blur-sm px-2.5 py-1.5 text-[12px] font-semibold text-white transition whitespace-nowrap"
              >
                {copiedField === 'card' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-200" />
                    Olindi!
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Nusxa
                  </>
                )}
              </button>
            </div>
          ) : (
            <p className="text-xs sm:text-sm text-indigo-100/90 leading-relaxed">
              To‘lov kartasi tayyorlanmoqda. Iltimos, birozdan so‘ng qayta tekshiring.
            </p>
          )}
        </div>

        <div className="relative z-10 flex items-end justify-between gap-3 text-[12px]">
          <div className="flex flex-col min-w-0">
            <span className="text-[10px] opacity-70">Karta egasi</span>
            <span className="font-mono font-semibold uppercase tracking-wide truncate">
              {hasCardHolder ? order.cardHolder.trim().toUpperCase() : 'MA’LUMOT MAVJUD EMAS'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void runCopy('order', order.orderCode, 'Buyurtma raqami nusxalandi')}
            className="font-mono text-[11px] opacity-85 hover:opacity-100 shrink-0"
          >
            {order.orderCode}
          </button>
        </div>
      </section>

      {/* 4. TIMER PROGRESS BAR CARD (STITCH v3) */}
      {isOpen && (
        <section className="wa-card p-4 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[var(--wa-text-muted)]">
              Qolgan vaqt
            </span>
            <span className="font-mono text-[16px] font-bold tabular-nums text-[var(--wa-indigo-soft-text)]">
              {formatCountdown(remainingSec)}
            </span>
          </div>

          <div className="wa-subtle-surface h-2 w-full overflow-hidden rounded-full">
            <div
              className="h-full rounded-full transition-all duration-700"
              style={{ width: `${progressPct}%`, backgroundColor: 'var(--wa-indigo)' }}
            />
          </div>

          <div className="flex items-center gap-2 text-[12px] text-[var(--wa-text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--wa-indigo)] shrink-0" />
            <span>{mapWaitingText(order.status)}</span>
          </div>
        </section>
      )}

      {/* SPECIAL STATUS CALLOUTS */}
      {isReconciling && (
        <div className="wa-card p-4 border-indigo-500/35 flex items-start gap-3 text-[13px] text-[var(--wa-indigo-soft-text)] leading-relaxed">
          <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" />
          <p>
            <strong>To‘lov qo‘shimcha tekshiruvga yuborildi.</strong> Iltimos, qayta to‘lov qilmang — natija tekshirilmoqda.
          </p>
        </div>
      )}

      {(isExpired || isFailed) && (
        <div className="wa-card p-4 border-rose-500/35 flex items-start gap-3 text-[13px] text-rose-700 dark:text-rose-300 leading-relaxed">
          <XCircle className="h-5 w-5 shrink-0 mt-0.5" />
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
          className={`rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed ${
            statusFeedback.tone === 'error'
              ? 'wa-status-danger'
              : statusFeedback.tone === 'warning'
                ? 'wa-status-pending'
                : statusFeedback.tone === 'success'
                  ? 'wa-status-active'
                  : 'wa-card text-[var(--wa-text-secondary)]'
          }`}
        >
          {statusFeedback.text}
        </div>
      )}

      {/* 5. THREE-STEP GUIDE (STITCH v3) */}
      {isOpen && (
        <section className="wa-card p-4 flex flex-col gap-3">
          <h2 className="font-display text-[15px] font-bold text-[var(--wa-text-primary)]">
            To‘lov tartibi
          </h2>
          <ol className="flex flex-col gap-2.5 text-[13px] text-[var(--wa-text-muted)]">
            {[
              'Karta raqami va aniq summani nusxalang.',
              'Bank ilovangizda aynan shu summani o‘tkazing.',
              '«To‘lovni tekshirish» tugmasini bosing.',
            ].map((stepText, idx) => (
              <li key={idx} className="flex items-center gap-2.5 leading-snug">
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
      <div className="flex flex-col gap-2.5">
        {(isOpen || isReconciling) && (
          <button
            type="button"
            disabled={checking || cancelling}
            onClick={() => void handleCheck(false)}
            className="wa-btn wa-indigo-pill w-full inline-flex items-center justify-center gap-2 px-4 text-[14px] font-bold shadow-sm hover:opacity-95 disabled:opacity-60"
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
            className="wa-btn wa-indigo-pill w-full inline-flex items-center justify-center gap-2 px-4 text-[14px] font-bold shadow-sm hover:opacity-95 disabled:opacity-60"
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
            className="wa-btn w-full border border-[var(--wa-border)] bg-[var(--wa-card)] text-[var(--wa-text-primary)] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{order.paymentType === 'BALANCE_TOPUP' ? 'Balansga qaytish' : 'Orqaga'}</span>
          </button>
        )}

        {canCancel && (
          <button
            type="button"
            disabled={cancelling || checking}
            onClick={() => void handleCancel()}
            className="wa-btn wa-btn-danger w-full inline-flex items-center justify-center gap-1.5 px-4 text-[13px] font-semibold disabled:opacity-60"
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
            className="wa-btn w-full border border-[var(--wa-border)] bg-[var(--wa-card)] text-[var(--wa-text-primary)] inline-flex items-center justify-center gap-1.5 px-4 text-[13px] font-semibold"
          >
            Oynani yopish
          </button>
        )}
      </div>

      {/* 7. SECURITY NOTE */}
      <p className="text-[11px] text-center px-4 text-[var(--wa-text-muted)] leading-relaxed">
        Hech qachon karta PIN-kodi yoki SMS tasdiqlash kodini hech kimga bermang.
      </p>
    </div>
  );
}
