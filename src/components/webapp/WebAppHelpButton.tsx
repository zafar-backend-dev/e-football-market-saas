import { useEffect, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';

interface WebAppHelpButtonProps {
  title: string;
  description: string;
  className?: string;
}

/**
 * WebApp uchun xavfsiz, admin JWT talab qilmaydigan «?» yordam tugmasi.
 * Nested <button> ishlatilmaydi — har doim sibling element sifatida joylashtiring.
 */
export function WebAppHelpButton({ title, description, className = '' }: WebAppHelpButtonProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${title} haqida yordam`}
        title={`${title} haqida yordam`}
        className={`inline-flex h-8 w-8 min-h-[36px] min-w-[36px] items-center justify-center rounded-full border border-slate-200/90 bg-white/90 text-slate-600 transition-colors hover:border-emerald-500/60 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 dark:border-white/15 dark:bg-slate-900/90 dark:text-slate-300 dark:hover:border-emerald-400/60 dark:hover:text-emerald-300 shrink-0 ${className}`}
      >
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="presentation"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="wa-help-dialog-title"
            className="wa-card wa-animate-in w-full max-w-sm p-5 shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                  <HelpCircle className="h-4 w-4" aria-hidden="true" />
                </span>
                <h3
                  id="wa-help-dialog-title"
                  className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  {title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Yopish"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {description}
            </p>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="min-h-[44px] rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
              >
                Tushunarli
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
