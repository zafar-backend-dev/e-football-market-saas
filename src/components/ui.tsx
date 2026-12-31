import { useEffect, useState, type ReactNode } from 'react';
import { ImageOff, RotateCcw, X } from 'lucide-react';
import HelpButton from './HelpButton.tsx';
import { buildRetryMediaUrl, normalizeMediaUrl } from '../lib/media-url.ts';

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4">
      <div
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg`}
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
            aria-label="Yopish"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

export function ImageWithFallback({
  src,
  fallbackSrc,
  alt,
  className = '',
  onLoadSuccess,
  onRetry,
  compact = false,
}: {
  src: string;
  fallbackSrc?: string | null;
  alt: string;
  className?: string;
  onLoadSuccess?: () => void;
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

  const handleImageError = () => {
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
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-slate-100 dark:bg-[#111C30] text-slate-400 dark:text-slate-500 p-2 text-center ${className}`}
      >
        <ImageOff className={compact ? 'h-4 w-4 opacity-70' : 'h-6 w-6 opacity-70'} aria-hidden="true" />
        {!compact && (
          <span className="text-[11px] leading-tight text-slate-500 dark:text-slate-400 max-w-[140px] line-clamp-2">
            {normalizedPrimary || normalizedFallback ? 'Rasm yuklanmadi' : alt || 'Rasm yo‘q'}
          </span>
        )}
        {(normalizedPrimary || normalizedFallback || onRetry) && !compact && (
          <button
            type="button"
            onClick={handleRetryClick}
            className="mt-0.5 inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 px-2.5 py-1 text-[10px] font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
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
