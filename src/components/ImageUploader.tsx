import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { ImageWithFallback } from './ui.tsx';

export interface ListingImageItem {
  id: number;
  url: string;
  mimeType: string;
  fileName: string | null;
  fileSize: number;
  sortOrder: number;
  hasBinary?: boolean;
  isBinary?: boolean;
}

const MAX_IMAGES_DEFAULT = 8;
const MAX_BYTES_DEFAULT = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function isAllowedImageFile(file: File): boolean {
  if (ALLOWED_MIME_TYPES.has(file.type)) return true;
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.png') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.gif')
  );
}

function getFileSignature(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

interface LocalImageUploaderProps {
  files: File[];
  onChange: (next: File[]) => void;
  maxImages?: number;
  maxFileBytes?: number;
  onWarning?: (msg: string) => void;
  disabled?: boolean;
}

export function LocalImageUploader({
  files,
  onChange,
  maxImages = MAX_IMAGES_DEFAULT,
  maxFileBytes = MAX_BYTES_DEFAULT,
  onWarning,
  disabled = false,
}: LocalImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [localError, setLocalError] = useState<string>('');

  const previews = useMemo(
    () =>
      files.map((file) => ({
        file,
        key: getFileSignature(file),
        url: URL.createObjectURL(file),
      })),
    [files],
  );

  useEffect(() => {
    return () => {
      for (const p of previews) {
        URL.revokeObjectURL(p.url);
      }
    };
  }, [previews]);

  const notifyWarn = (msg: string) => {
    setLocalError(msg);
    onWarning?.(msg);
  };

  const handleFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    if (selected.length === 0) return;

    setLocalError('');
    const maxMb = Math.round(maxFileBytes / (1024 * 1024));
    const existingKeys = new Set(files.map(getFileSignature));
    const accepted: File[] = [];
    let rejectedType = false;
    let rejectedSize = false;
    let skippedDuplicate = false;

    for (const file of selected) {
      if (!isAllowedImageFile(file)) {
        rejectedType = true;
        continue;
      }
      if (file.size <= 0 || file.size > maxFileBytes) {
        rejectedSize = true;
        continue;
      }
      const sig = getFileSignature(file);
      if (existingKeys.has(sig)) {
        skippedDuplicate = true;
        continue;
      }
      existingKeys.add(sig);
      accepted.push(file);
    }

    const remaining = Math.max(0, maxImages - files.length);
    const toAdd = accepted.slice(0, remaining);
    const overflowed = accepted.length > remaining;

    if (toAdd.length > 0) {
      onChange([...files, ...toAdd]);
    }

    if (overflowed) {
      notifyWarn(`Maksimal ${maxImages} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`);
    } else if (rejectedType) {
      notifyWarn('Faqat JPG, PNG, WebP yoki GIF formatdagi haqiqiy rasmlarni yuklash mumkin.');
    } else if (rejectedSize) {
      notifyWarn(`Har bir rasm hajmi maksimal ${maxMb} MB bo‘lishi kerak.`);
    } else if (skippedDuplicate) {
      notifyWarn('Takroriy rasm o‘tkazib yuborildi.');
    }
  };

  const move = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= files.length) return;
    const copy = [...files];
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    onChange(copy);
  };

  const remove = (idx: number) => {
    setLocalError('');
    onChange(files.filter((_, i) => i !== idx));
  };

  const maxMb = Math.round(maxFileBytes / (1024 * 1024));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
          Kamida 1 ta rasm · Birinchi rasm asosiy bo‘ladi
        </span>
        <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
          {files.length}/{maxImages}
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        disabled={disabled || files.length >= maxImages}
        onChange={handleFiles}
        className="hidden"
      />

      {files.length < maxImages && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className="group relative w-full flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/60 px-4 py-5 text-center transition-colors hover:border-emerald-500/70 hover:bg-emerald-500/5 dark:hover:bg-emerald-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 disabled:opacity-50"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400 transition-transform duration-150 group-hover:scale-105">
            <ImagePlus className="h-5 w-5" />
          </span>
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              {files.length === 0 ? 'Rasmlarni tanlash' : 'Yana rasm qo‘shish'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              JPG, PNG, WebP, GIF · Maks. {maxMb} MB · Bir nechta tanlash mumkin
            </p>
          </div>
        </button>
      )}

      {previews.length > 0 && (
        <div className="grid grid-cols-4 gap-2">
          {previews.map((item, idx) => (
            <div
              key={`${item.key}-${idx}`}
              className="relative aspect-square overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-950"
            >
              <img
                src={item.url}
                alt={`Rasm ${idx + 1}`}
                className="h-full w-full object-cover"
              />

              {idx === 0 && (
                <span className="absolute top-1 left-1 rounded-md bg-emerald-600/95 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                  Asosiy
                </span>
              )}

              <button
                type="button"
                disabled={disabled}
                onClick={() => remove(idx)}
                aria-label={`${idx + 1}-rasmni o‘chirish`}
                title="Rasmni o‘chirish"
                className="absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded-lg bg-slate-950/80 text-white backdrop-blur-sm transition-colors hover:bg-rose-600 disabled:opacity-40"
              >
                <X className="h-3.5 w-3.5" />
              </button>

              {previews.length > 1 && (
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-slate-950/90 via-slate-950/60 to-transparent px-1 pt-3 pb-1">
                  <button
                    type="button"
                    disabled={disabled || idx === 0}
                    onClick={() => move(idx, -1)}
                    aria-label="Chapga surish"
                    title="Chapga surish"
                    className="flex h-5 w-5 items-center justify-center rounded bg-slate-950/60 text-white/95 hover:bg-emerald-600 disabled:opacity-25"
                  >
                    <ChevronLeft className="h-3 w-3" />
                  </button>
                  <span className="font-mono text-[10px] font-semibold tabular-nums text-white/90">
                    {idx + 1}
                  </span>
                  <button
                    type="button"
                    disabled={disabled || idx === previews.length - 1}
                    onClick={() => move(idx, 1)}
                    aria-label="O‘ngga surish"
                    title="O‘ngga surish"
                    className="flex h-5 w-5 items-center justify-center rounded bg-slate-950/60 text-white/95 hover:bg-emerald-600 disabled:opacity-25"
                  >
                    <ChevronRight className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {localError && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {localError}
        </p>
      )}
    </div>
  );
}

interface ServerImageUploaderProps {
  listingId: number;
  items: ListingImageItem[];
  onChange: (next: ListingImageItem[]) => void;
  getHeaders?: () => HeadersInit;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  maxImages?: number;
  maxFileBytes?: number;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
  disabled?: boolean;
}

export function ServerImageUploader({
  listingId,
  items,
  onChange,
  getHeaders,
  fetchFn,
  maxImages = MAX_IMAGES_DEFAULT,
  maxFileBytes = MAX_BYTES_DEFAULT,
  onNotify,
  disabled = false,
}: ServerImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  const doFetch = fetchFn || fetch;

  const buildHeaders = (json = false): HeadersInit => {
    const base = (getHeaders ? getHeaders() : {}) as Record<string, string>;
    if (json) {
      return { ...base, 'Content-Type': 'application/json' };
    }
    return base;
  };

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    if (selected.length === 0 || busy) return;

    const maxMb = Math.round(maxFileBytes / (1024 * 1024));
    const accepted: File[] = [];
    for (const file of selected) {
      if (!isAllowedImageFile(file)) {
        onNotify?.('Faqat JPG, PNG, WebP yoki GIF formatdagi rasmlarni yuklash mumkin.', 'error');
        return;
      }
      if (file.size <= 0 || file.size > maxFileBytes) {
        onNotify?.(`Har bir rasm hajmi maksimal ${maxMb} MB bo‘lishi kerak.`, 'error');
        return;
      }
      accepted.push(file);
    }

    const remaining = Math.max(0, maxImages - items.length);
    if (remaining <= 0) {
      onNotify?.(`Maksimal ${maxImages} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`, 'error');
      return;
    }

    const toUpload = accepted.slice(0, remaining);
    const overflowed = accepted.length > remaining;

    const formData = new FormData();
    for (const file of toUpload) {
      formData.append('images', file);
    }

    setBusy(true);
    try {
      const res = await doFetch(`/api/v1/listings/${listingId}/images`, {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(false),
        body: formData,
      });
      const body = (await res.json().catch(() => ({}))) as {
        images?: ListingImageItem[];
        error?: string;
      };
      if (!res.ok) {
        onNotify?.(body.error || 'Rasmlarni yuklab bo‘lmadi.', 'error');
        return;
      }
      if (body.images) {
        onChange(body.images);
      }
      if (overflowed) {
        onNotify?.(`Maksimal ${maxImages} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`, 'info');
      } else {
        onNotify?.(`${toUpload.length} ta rasm yuklandi.`, 'success');
      }
    } catch {
      onNotify?.('Rasm yuklashda tarmoq xatosi yuz berdi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (imageId: number) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await doFetch(`/api/v1/listing-images/${imageId}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: buildHeaders(false),
      });
      const body = (await res.json().catch(() => ({}))) as {
        images?: ListingImageItem[];
        error?: string;
      };
      if (!res.ok) {
        onNotify?.(body.error || 'Rasmni o‘chirib bo‘lmadi.', 'error');
        return;
      }
      if (body.images) onChange(body.images);
      else onChange(items.filter((i) => i.id !== imageId));
      onNotify?.('Rasm o‘chirildi.', 'success');
    } catch {
      onNotify?.('Rasm o‘chirishda tarmoq xatosi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReorder = async (idx: number, dir: -1 | 1) => {
    if (busy) return;
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;

    setBusy(true);
    try {
      const res = await doFetch(`/api/v1/listings/${listingId}/images/reorder`, {
        method: 'PUT',
        credentials: 'include',
        headers: buildHeaders(true),
        body: JSON.stringify({ orderedIds: copy.map((i) => i.id) }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        images?: ListingImageItem[];
        error?: string;
      };
      if (!res.ok) {
        onNotify?.(body.error || 'Rasm tartibini yangilab bo‘lmadi.', 'error');
        return;
      }
      if (body.images) onChange(body.images);
      else onChange(copy);
    } catch {
      onNotify?.('Tartibni saqlashda tarmoq xatosi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
          E’lon rasmlari
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {items.length}/{maxImages}
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        disabled={disabled || busy || items.length >= maxImages}
        onChange={(e) => void handleUpload(e)}
        className="hidden"
      />

      {items.length > 0 ? (
        <div className="grid grid-cols-4 gap-2">
          {items.map((item, idx) => (
            <div
              key={item.id}
              className="relative aspect-square overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-900"
            >
              <ImageWithFallback
                src={item.url}
                alt={item.fileName || `Rasm ${idx + 1}`}
                className="h-full w-full object-cover"
              />
              {idx === 0 && (
                <span className="absolute top-1 left-1 rounded-md bg-emerald-600/95 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                  Asosiy
                </span>
              )}
              {!disabled && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(item.id)}
                    aria-label="Rasmni o‘chirish"
                    title="O‘chirish"
                    className="absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded-lg bg-slate-950/80 text-white hover:bg-rose-600 disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                  {items.length > 1 && (
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-transparent px-1 pt-3 pb-1">
                      <button
                        type="button"
                        disabled={busy || idx === 0}
                        onClick={() => void handleReorder(idx, -1)}
                        className="flex h-5 w-5 items-center justify-center rounded bg-slate-950/60 text-white/95 hover:bg-emerald-600 disabled:opacity-25"
                        title="Chapga surish"
                      >
                        <ChevronLeft className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busy || idx === items.length - 1}
                        onClick={() => void handleReorder(idx, 1)}
                        className="flex h-5 w-5 items-center justify-center rounded bg-slate-950/60 text-white/95 hover:bg-emerald-600 disabled:opacity-25"
                        title="O‘ngga surish"
                      >
                        <ChevronRight className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-500">Hozircha rasm yuklanmagan.</p>
      )}

      {!disabled && items.length < maxImages && (
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-500 transition-colors disabled:opacity-50"
        >
          <ImagePlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          Rasm qo‘shish ({items.length}/{maxImages})
        </button>
      )}
    </div>
  );
}

interface ListingImageGalleryProps {
  images: string[];
  alt: string;
  className?: string;
}

export function ListingImageGallery({
  images,
  alt,
  className = 'h-60',
}: ListingImageGalleryProps) {
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    setActiveIdx(0);
  }, [images.length, alt]);

  if (images.length === 0) {
    return (
      <div className={`w-full rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs text-slate-400 ${className}`}>
        Rasm mavjud emas
      </div>
    );
  }

  const safeIdx = Math.min(activeIdx, images.length - 1);

  return (
    <div className="space-y-2">
      <div className={`relative w-full overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800 ${className}`}>
        <ImageWithFallback
          src={images[safeIdx] || ''}
          alt={`${alt} (${safeIdx + 1}/${images.length})`}
          className="h-full w-full object-cover"
        />
        {images.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => setActiveIdx((prev) => (prev - 1 + images.length) % images.length)}
              className="absolute left-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full bg-slate-950/65 text-white hover:bg-slate-950/85"
              aria-label="Oldingi rasm"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setActiveIdx((prev) => (prev + 1) % images.length)}
              className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full bg-slate-950/65 text-white hover:bg-slate-950/85"
              aria-label="Keyingi rasm"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="absolute bottom-2 right-2 rounded bg-slate-950/75 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-white">
              {safeIdx + 1}/{images.length}
            </span>
          </>
        )}
      </div>

      {images.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {images.map((url, idx) => (
            <button
              key={`${url}-${idx}`}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`relative h-14 w-16 shrink-0 overflow-hidden rounded-lg border-2 transition-all ${
                idx === safeIdx
                  ? 'border-emerald-500 opacity-100'
                  : 'border-transparent opacity-65 hover:opacity-100'
              }`}
            >
              <ImageWithFallback
                src={url}
                alt={`${alt} miniatura ${idx + 1}`}
                className="h-full w-full object-cover"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
