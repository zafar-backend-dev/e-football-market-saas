import { useEffect, useState, type ReactNode } from 'react';
import { ImageOff, RotateCcw, X } from 'lucide-react';
import HelpButton from './HelpButton.tsx';
import { buildRetryMediaUrl, formatUrlForLog, normalizeMediaUrl } from '../lib/media-url.ts';

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'error' | 'info';
}

export function ToastHost({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm shadow-sm transition-all ${
            t.tone === 'success'
              ? 'border-emerald-200 bg-white text-emerald-900 dark:border-emerald-900/60 dark:bg-slate-900 dark:text-emerald-200'
              : t.tone === 'error'
                ? 'border-rose-200 bg-white text-rose-900 dark:border-rose-900/60 dark:bg-slate-900 dark:text-rose-200'
                : 'border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
          }`}
        >
          <span className="leading-snug">{t.text}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
            aria-label="Yopish"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function useToasts() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const push = (text: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  };
  const dismiss = (id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  };
  return { toasts, push, dismiss };
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-3 sm:p-4">
      <div
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col overflow-hidden rounded-[20px] border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0f172a] shadow-2xl`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 dark:border-white/10 px-4 py-3.5 sm:px-6 sm:py-4">
          <h2 className="font-display text-[17px] sm:text-lg font-bold tracking-tight text-slate-900 dark:text-[#f8fafc] truncate min-w-0">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200 transition-colors"
            aria-label="Yopish"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">{children}</div>
      </div>
    </div>
  );
}

export function ImageWithFallback({
  src,
  fallbackSrc,
  alt,
  className = '',
  mediaId,
  fileName,
  sourceKind,
  fallbackKind,
  onLoadSuccess,
  onImageError,
  onRetry,
  compact = false,
}: {
  src: string;
  fallbackSrc?: string | null;
  alt: string;
  className?: string;
  mediaId?: string | number;
  fileName?: string | null;
  sourceKind?: 'localPreview' | 'serverUrl';
  fallbackKind?: 'localPreview' | 'serverUrl';
  onLoadSuccess?: () => void;
  onImageError?: (info: { stage: 'primary' | 'fallback'; url: string }) => void;
  onRetry?: () => void;
  compact?: boolean;
}) {
  const [phase, setPhase] = useState<'primary' | 'fallback' | 'error'>('primary');
  const [retryAttempt, setRetryAttempt] = useState(0);

  const normalizedPrimary = normalizeMediaUrl(src);
  const normalizedFallback = normalizeMediaUrl(fallbackSrc);

  // Reset error/fallback state cleanly whenever the image source changes
  useEffect(() => {
    setPhase('primary');
    setRetryAttempt(0);
  }, [normalizedPrimary, normalizedFallback]);

  const activeUrl =
    phase === 'primary'
      ? retryAttempt > 0
        ? buildRetryMediaUrl(normalizedPrimary, retryAttempt)
        : normalizedPrimary
      : phase === 'fallback'
        ? normalizedFallback
        : '';

  const activeSourceKind: 'localPreview' | 'serverUrl' =
    phase === 'primary'
      ? sourceKind || (normalizedPrimary.startsWith('data:') || normalizedPrimary.startsWith('blob:') ? 'localPreview' : 'serverUrl')
      : fallbackKind || (normalizedFallback.startsWith('data:') || normalizedFallback.startsWith('blob:') ? 'localPreview' : 'serverUrl');

  const handleImageError = () => {
    const failedStage = phase === 'primary' ? 'primary' : 'fallback';
    console.error('[MediaPreview] Image load failed', {
      mediaId: mediaId ?? null,
      fileName: fileName ?? null,
      url: formatUrlForLog(activeUrl),
      sourceKind: activeSourceKind,
      errorStage: failedStage,
      retryAttempt,
      reason: 'Browser decode or network error (HTTP status is not exposed by <img> onError)',
    });
    onImageError?.({ stage: failedStage, url: activeUrl });

    if (phase === 'primary') {
      if (normalizedFallback && normalizedFallback !== normalizedPrimary) {
        setPhase('fallback');
        return;
      }
      setPhase('error');
      return;
    }
    setPhase('error');
  };

  const handleRetryClick = (e: { stopPropagation: () => void; preventDefault: () => void }) => {
    e.stopPropagation();
    e.preventDefault();
    if (onRetry) {
      onRetry();
    }
    if (normalizedPrimary) {
      setRetryAttempt((prev) => prev + 1);
      setPhase('primary');
    } else if (normalizedFallback) {
      setPhase('fallback');
    }
  };

  if (!activeUrl || phase === 'error') {
    const canRetry = Boolean(normalizedPrimary || normalizedFallback || onRetry);
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-slate-100 dark:bg-[#111C30] text-slate-400 dark:text-slate-500 p-2 text-center ${className}`}
      >
        <ImageOff className={compact ? 'h-4 w-4 opacity-75' : 'h-6 w-6 opacity-75'} aria-hidden="true" />
        <span
          className={
            compact
              ? 'text-[9px] leading-tight text-slate-500 dark:text-slate-400 line-clamp-2'
              : 'text-[11px] leading-tight text-slate-500 dark:text-slate-400 max-w-[160px] line-clamp-2'
          }
        >
          {normalizedPrimary || normalizedFallback ? 'Rasmni ko‘rsatib bo‘lmadi' : alt || 'Rasm yo‘q'}
        </span>
        {canRetry && (
          <button
            type="button"
            onClick={handleRetryClick}
            className={
              compact
                ? 'mt-0.5 inline-flex items-center gap-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-1.5 py-0.5 text-[9px] font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors'
                : 'mt-0.5 inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 px-2.5 py-1 text-[10px] font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors'
            }
          >
            <RotateCcw className={compact ? 'h-2.5 w-2.5' : 'h-3 w-3'} aria-hidden="true" />
            Qayta yuklash
          </button>
        )}
      </div>
    );
  }

  return (
    <img
      src={activeUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      onLoad={() => {
        if (phase === 'primary') onLoadSuccess?.();
      }}
      onError={handleImageError}
      className={className}
    />
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-6 py-12 text-center">
      <p className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
        {title}
      </p>
      <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-10 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/70"
        />
      ))}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  helpKey,
}: {
  label: string;
  value: string | number;
  hint?: string;
  helpKey?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
        {helpKey && <HelpButton contextKey={helpKey} currentValue={value} />}
      </div>
      <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums">
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}
