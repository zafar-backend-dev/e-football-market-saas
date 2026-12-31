import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { ImageWithFallback } from '../ui.tsx';
import { isGifMedia, isVideoMedia, normalizeMediaUrl } from '../../lib/media-url.ts';

export interface LightboxMediaItem {
  id?: string | number;
  url: string;
  fallbackUrl?: string | null;
  alt?: string;
  fileName?: string | null;
  mimeType?: string;
  isGif?: boolean;
}

interface MediaLightboxProps {
  items: LightboxMediaItem[];
  initialIndex?: number;
  open: boolean;
  onClose: () => void;
  title?: string;
}

export function MediaLightbox({
  items,
  initialIndex = 0,
  open,
  onClose,
  title,
}: MediaLightboxProps) {
  const [index, setIndex] = useState(initialIndex);
  const touchStartXRef = useRef<number | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  // Sync initial index when opened
  useEffect(() => {
    if (open) {
      setIndex(Math.max(0, Math.min(initialIndex, Math.max(0, items.length - 1))));
    }
  }, [open, initialIndex, items.length]);

  // Auto-close gracefully if all items are removed while Lightbox is open
  useEffect(() => {
    if (open && items.length === 0) {
      onClose();
    }
  }, [open, items.length, onClose]);

  const goPrev = useCallback(() => {
    if (items.length <= 1) return;
    setIndex((prev) => (prev - 1 + items.length) % items.length);
  }, [items.length]);

  const goNext = useCallback(() => {
    if (items.length <= 1) return;
    setIndex((prev) => (prev + 1) % items.length);
  }, [items.length]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtnRef.current?.focus();

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose, goPrev, goNext]);

  if (!open || items.length === 0) return null;

  const safeIndex = Math.max(0, Math.min(index, items.length - 1));
  const current = items[safeIndex]!;
  const currentUrl = normalizeMediaUrl(current.url);
  const currentFallback = normalizeMediaUrl(current.fallbackUrl);
  const displayUrl = currentUrl || currentFallback;
  const isVideo = isVideoMedia(displayUrl, current.mimeType);
  const isGif = Boolean(current.isGif || isGifMedia(displayUrl, current.mimeType));

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const startX = touchStartXRef.current;
    touchStartXRef.current = null;
    if (startX === null || items.length <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? startX;
    const delta = endX - startX;
    if (Math.abs(delta) < 42) return;
    if (delta > 0) goPrev();
    else goNext();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Media ko‘rish oynasi'}
      className="fixed inset-0 z-[80] flex flex-col bg-[#04070d]/92 backdrop-blur-xl wa-animate-in pt-[max(0.75rem,env(safe-area-inset-top,0px),var(--tg-safe-area-inset-top,0px))] pb-[max(0.75rem,env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px))]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-mono text-xs font-semibold tabular-nums text-white/90">
            {safeIndex + 1} / {items.length}
          </span>
          {isGif && (
            <span className="rounded-md bg-white/15 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-white">
              GIF
            </span>
          )}
          {title && (
            <span className="text-xs font-medium text-slate-300 truncate max-w-[50vw]">
              {title}
            </span>
          )}
        </div>
        <button
          ref={closeBtnRef}
          type="button"
          onClick={onClose}
          aria-label="Yopish"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Main Media Viewport */}
      <div
        className="relative flex-1 flex items-center justify-center px-3 sm:px-14 min-h-0 select-none"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {items.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            aria-label="Oldingi media"
            className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md border border-white/15 transition-colors hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        <div
          className="max-h-full max-w-full flex items-center justify-center overflow-hidden rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {isVideo ? (
            <video
              key={displayUrl}
              src={displayUrl}
              controls
              playsInline
              className="max-h-[76vh] max-w-full rounded-2xl bg-black object-contain"
            />
          ) : (
            <ImageWithFallback
              key={`${current.id ?? safeIndex}-${currentUrl.slice(0, 80)}`}
              src={current.url}
              fallbackSrc={current.fallbackUrl}
              mediaId={current.id ?? safeIndex}
              fileName={current.fileName ?? current.alt}
              alt={current.alt || title || `Media ${safeIndex + 1}`}
              className="max-h-[76vh] max-w-full w-auto h-auto rounded-2xl object-contain"
            />
          )}
        </div>

        {items.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            aria-label="Keyingi media"
            className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md border border-white/15 transition-colors hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Thumbnail Strip */}
      {items.length > 1 && (
        <div className="shrink-0 px-4 pt-3 pb-1 flex items-center justify-center gap-2 overflow-x-auto no-scrollbar">
          {items.map((item, idx) => (
            <button
              key={item.id ?? `${item.url}-${idx}`}
              type="button"
              onClick={() => setIndex(idx)}
              aria-label={`${idx + 1}-mediani ko‘rish`}
              aria-current={idx === safeIndex ? 'true' : undefined}
              className={`relative h-12 w-14 shrink-0 overflow-hidden rounded-xl border-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                idx === safeIndex
                  ? 'border-emerald-400 opacity-100 scale-105'
                  : 'border-white/10 opacity-55 hover:opacity-90'
              }`}
            >
              <ImageWithFallback
                src={item.url}
                fallbackSrc={item.fallbackUrl}
                mediaId={item.id ?? idx}
                fileName={item.fileName ?? item.alt}
                alt={item.alt || `Miniatura ${idx + 1}`}
                compact
                className="h-full w-full object-cover"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
