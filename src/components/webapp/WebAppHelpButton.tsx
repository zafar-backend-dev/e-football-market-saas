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
        className={`inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--wa-border)] bg-[var(--wa-surface-subtle)] text-[var(--wa-text-secondary)] transition-transform duration-150 hover:border-[var(--wa-accent)] hover:text-[var(--wa-accent)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wa-accent)] shrink-0 ${className}`}
      >
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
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
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="wa-brand-soft flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px]">
                  <HelpCircle className="h-4 w-4" aria-hidden="true" />
                </span>
                <h3
                  id="wa-help-dialog-title"
                  className="font-display text-[15px] font-bold text-[var(--wa-text-primary)]"
                >
                  {title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Yopish"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] text-[var(--wa-text-secondary)] transition-colors hover:bg-[var(--wa-surface-subtle)] hover:text-[var(--wa-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wa-accent)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <p className="text-[13.5px] leading-relaxed text-[var(--wa-text-secondary)]">
              {description}
            </p>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="wa-btn wa-brand-pill min-h-[44px] rounded-[16px] px-5 text-[13.5px] font-semibold transition-transform hover:opacity-90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wa-accent)]"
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
