import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Trash2,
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
    const accepted: File[] = [];
    let rejectedType = false;
    let rejectedSize = false;

    for (const file of selected) {
      if (!isAllowedImageFile(file)) {
        rejectedType = true;
        continue;
      }
      if (file.size <= 0 || file.size > maxFileBytes) {
        rejectedSize = true;
        continue;
      }
      accepted.push(file);
    }

    const remaining = Math.max(0, maxImages - files.length);
    const toAdd = accepted.slice(0, remaining);
    const overflowed = accepted.length > remaining;

    if (toAdd.length > 0) {
      onChange([...files, ...toAdd]);
    }

    if (overflowed) {
      notifyWarn(`⚠️ Maksimal ${maxImages} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`);
    } else if (rejectedType) {
      notifyWarn('Faqat JPEG, PNG, WebP yoki GIF formatdagi haqiqiy rasmlarni yuklash mumkin.');
    } else if (rejectedSize) {
      notifyWarn(`Har bir rasm hajmi maksimal ${maxMb} MB bo‘lishi kerak.`);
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

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
          Akkaunt rasmlari (1–{maxImages} ta haqiqiy rasm)
        </span>
        <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          {files.length}/{maxImages}
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        disabled={disabled || files.length >= maxImages}
        onChange={handleFiles}
        className="hidden"
      />

      {previews.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {previews.map((item, idx) => (
            <div
              key={`${item.file.name}-${idx}-${item.file.size}`}
              className="relative group rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 aspect-[4/3]"
            >
              <img
                src={item.url}
                alt={`Rasm ${idx + 1}`}
                className="h-full w-full object-cover"
              />
              {idx === 0 && (
                <span className="absolute top-1.5 left-1.5 rounded bg-emerald-600/95 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  Asosiy
                </span>
              )}
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-slate-950/75 px-1.5 py-1">
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={disabled || idx === 0}
                    onClick={() => move(idx, -1)}
                    className="rounded p-1 text-white/90 hover:bg-white/20 disabled:opacity-30"
                    title="Chapga surish"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={disabled || idx === previews.length - 1}
                    onClick={() => move(idx, 1)}
                    className="rounded p-1 text-white/90 hover:bg-white/20 disabled:opacity-30"
                    title="O‘ngga surish"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => remove(idx)}
                  className="rounded p-1 text-rose-300 hover:bg-rose-600/40"
                  title="Rasmni o‘chirish"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {files.length < maxImages && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className="w-full flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-4 py-5 text-xs text-slate-600 dark:text-slate-300 hover:border-emerald-500 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 transition-colors disabled:opacity-50"
        >
          <ImagePlus className="h-5 w-5 text-emerald-600" />
          <span className="font-medium">
            {files.length === 0
              ? 'Rasmlarni tanlang (bir nechta tanlash mumkin)'
              : 'Yana rasm qo‘shish'}
          </span>
          <span className="text-[11px] text-slate-400">
            JPEG, PNG, WebP yoki GIF · Maksimal {Math.round(maxFileBytes / (1024 * 1024))} MB
          </span>
        </button>
      )}

      {localError && (
        <p className="text-xs text-amber-700 dark:text-amber-400">{localError}</p>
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
    if (selected.length === 0) return;

    const maxMb = Math.round(maxFileBytes / (1024 * 1024));
    const accepted: File[] = [];
    for (const file of selected) {
      if (!isAllowedImageFile(file)) {
        onNotify?.('Faqat JPEG, PNG, WebP yoki GIF formatdagi rasmlarni yuklash mumkin.', 'error');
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
      onNotify?.(`⚠️ Maksimal ${maxImages} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`, 'error');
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
        onNotify?.(`⚠️ Maksimal ${maxImages} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`, 'info');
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
        <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {items.length}/{maxImages}
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        disabled={disabled || busy || items.length >= maxImages}
        onChange={(e) => void handleUpload(e)}
        className="hidden"
      />

      {items.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {items.map((item, idx) => (
            <div
              key={item.id}
              className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 aspect-[4/3]"
            >
              <ImageWithFallback
                src={item.url}
                alt={item.fileName || `Rasm ${idx + 1}`}
                className="h-full w-full object-cover"
              />
              {idx === 0 && (
                <span className="absolute top-1.5 left-1.5 rounded bg-emerald-600/95 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  Asosiy
                </span>
              )}
              {!disabled && (
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-slate-950/75 px-1.5 py-1">
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={busy || idx === 0}
                      onClick={() => void handleReorder(idx, -1)}
                      className="rounded p-1 text-white/90 hover:bg-white/20 disabled:opacity-30"
                      title="Chapga surish"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || idx === items.length - 1}
                      onClick={() => void handleReorder(idx, 1)}
                      className="rounded p-1 text-white/90 hover:bg-white/20 disabled:opacity-30"
                      title="O‘ngga surish"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(item.id)}
                    className="rounded p-1 text-rose-300 hover:bg-rose-600/40"
                    title="O‘chirish"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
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
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-500 transition-colors disabled:opacity-50"
        >
          <ImagePlus className="h-4 w-4 text-emerald-600" />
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
      <div className={`w-full rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs text-slate-400 ${className}`}>
        Rasm mavjud emas
      </div>
    );
  }

  const safeIdx = Math.min(activeIdx, images.length - 1);

  return (
    <div className="space-y-2">
      <div className={`relative w-full overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800 ${className}`}>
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
            <span className="absolute bottom-2 right-2 rounded bg-slate-950/75 px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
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
              className={`relative h-14 w-16 shrink-0 overflow-hidden rounded-md border-2 transition-all ${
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
