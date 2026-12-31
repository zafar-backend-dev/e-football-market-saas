import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Maximize2,
  Star,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { ImageWithFallback } from './ui.tsx';
import { MediaLightbox } from './webapp/MediaLightbox.tsx';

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

function isGifFile(file: File): boolean {
  return file.type.toLowerCase() === 'image/gif' || file.name.toLowerCase().endsWith('.gif');
}

function isGifUrl(url: string, mimeType?: string): boolean {
  if (mimeType?.toLowerCase() === 'image/gif') return true;
  return url.toLowerCase().split('?')[0]!.endsWith('.gif');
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
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const previews = useMemo(
    () =>
      files.map((file) => ({
        file,
        key: getFileSignature(file),
        url: URL.createObjectURL(file),
        isGif: isGifFile(file),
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

  const processSelectedFiles = (selected: File[]) => {
    if (selected.length === 0 || disabled) return;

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

  const handleFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    processSelectedFiles(selected);
  };

  const handleDragOver = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled && files.length < maxImages) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer?.files || []);
    processSelectedFiles(dropped);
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

  const setAsMain = (idx: number) => {
    if (idx <= 0 || idx >= files.length) return;
    const picked = files[idx]!;
    const rest = files.filter((_, i) => i !== idx);
    onChange([picked, ...rest]);
  };

  const remove = (idx: number) => {
    setLocalError('');
    setLightboxIdx(null);
    onChange(files.filter((_, i) => i !== idx));
  };

  const maxMb = Math.round(maxFileBytes / (1024 * 1024));
  const atLimit = files.length >= maxImages;
  const pct = Math.min(100, Math.round((files.length / maxImages) * 100));

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-500 dark:text-[#94A3B8]">
          Kamida 1 ta media · Birinchi rasm asosiy bo‘ladi
        </span>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
            atLimit
              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              : 'bg-emerald-500/12 text-emerald-700 dark:text-[#10B981]'
          }`}
        >
          {files.length}/{maxImages}
        </span>
      </div>

      {/* Subtle Progress Bar */}
      <div className="h-1 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-[#1E293B]">
        <div
          className={`h-full rounded-full transition-all duration-200 ${
            atLimit ? 'bg-amber-500' : 'bg-emerald-500'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        disabled={disabled || atLimit}
        onChange={handleFiles}
        className="sr-only"
        aria-label="Rasm yoki GIF fayllarini tanlash"
      />

      {!atLimit ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`group relative w-full flex flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-50 ${
            isDragging
              ? 'border-emerald-500 bg-emerald-500/12 scale-[1.01]'
              : 'border-slate-300 dark:border-[#243249] bg-slate-50/80 dark:bg-[#111C30]/80 hover:border-emerald-500/75 hover:bg-emerald-500/5 dark:hover:bg-emerald-500/10'
          }`}
        >
          <span
            className={`absolute top-3 right-3 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
              isDragging
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-slate-200/80 text-slate-600 dark:bg-[#172338] dark:text-[#94A3B8]'
            }`}
          >
            {files.length}/{maxImages}
          </span>

          <span
            className={`flex h-12 w-12 items-center justify-center rounded-2xl transition-transform duration-150 ${
              isDragging
                ? 'bg-emerald-500 text-slate-950 scale-110'
                : 'bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/15 dark:text-[#10B981] group-hover:scale-105'
            }`}
          >
            {isDragging ? (
              <UploadCloud className="h-6 w-6" aria-hidden="true" />
            ) : (
              <ImagePlus className="h-6 w-6" aria-hidden="true" />
            )}
          </span>
          <div className="space-y-1">
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
              {isDragging
                ? 'Fayllarni shu yerga qo‘yib yuboring'
                : files.length === 0
                  ? 'Rasm yoki GIF yuklang'
                  : 'Yana rasm yoki GIF qo‘shish'}
            </p>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
              Fayllarni shu yerga tashlang yoki tanlash uchun bosing
            </p>
            <p className="text-[11px] text-slate-400 dark:text-[#64748B]">
              JPG, PNG, WebP, GIF · Maks. {maxMb} MB / fayl · Bir nechta tanlash mumkin
            </p>
          </div>
        </button>
      ) : (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          Maksimal {maxImages} ta rasm chegarasiga yetdingiz. Yangi rasm qo‘shish uchun avval birortasini o‘chiring.
        </div>
      )}

      {previews.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {previews.map((item, idx) => (
            <div
              key={`${item.key}-${idx}`}
              className={`group relative aspect-square overflow-hidden rounded-xl border bg-slate-100 dark:bg-[#111C30] transition-all ${
                idx === 0
                  ? 'border-emerald-500/70 ring-1 ring-emerald-500/30'
                  : 'border-slate-200 dark:border-[#1E293B]'
              }`}
            >
              <button
                type="button"
                onClick={() => setLightboxIdx(idx)}
                aria-label={`${idx + 1}-rasmni katta ko‘rish`}
                className="h-full w-full block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500"
              >
                <img
                  src={item.url}
                  alt={`Rasm ${idx + 1}`}
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
              </button>

              {idx === 0 ? (
                <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-emerald-600/95 px-2 py-0.5 text-[10px] font-semibold leading-none text-white shadow-sm">
                  Asosiy
                </span>
              ) : (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setAsMain(idx)}
                  aria-label={`${idx + 1}-rasmni asosiy qilish`}
                  title="Asosiy qilish"
                  className="absolute top-1.5 left-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-emerald-600 disabled:opacity-40"
                >
                  <Star className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}

              {item.isGif && (
                <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none text-white backdrop-blur-sm">
                  GIF
                </span>
              )}

              <button
                type="button"
                disabled={disabled}
                onClick={() => remove(idx)}
                aria-label={`${idx + 1}-rasmni o‘chirish`}
                title="Rasmni o‘chirish"
                className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40"
              >
                <X className="h-3.5 w-3.5" />
              </button>

              {previews.length > 1 && (
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pt-4 pb-1.5">
                  <button
                    type="button"
                    disabled={disabled || idx === 0}
                    onClick={() => move(idx, -1)}
                    aria-label="Chapga surish"
                    title="Chapga surish"
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-emerald-600 disabled:opacity-25"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono text-[10px] font-semibold tabular-nums text-white/95">
                    {idx + 1}
                  </span>
                  <button
                    type="button"
                    disabled={disabled || idx === previews.length - 1}
                    onClick={() => move(idx, 1)}
                    aria-label="O‘ngga surish"
                    title="O‘ngga surish"
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-emerald-600 disabled:opacity-25"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {localError && (
        <p
          role="alert"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
        >
          {localError}
        </p>
      )}

      <MediaLightbox
        open={lightboxIdx !== null}
        initialIndex={lightboxIdx ?? 0}
        onClose={() => setLightboxIdx(null)}
        title="Yuklangan media"
        items={previews.map((p, i) => ({
          url: p.url,
          alt: `Rasm ${i + 1}`,
          mimeType: p.file.type,
          isGif: p.isGif,
        }))}
      />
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
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const doFetch = fetchFn || fetch;

  const buildHeaders = (json = false): HeadersInit => {
    const base = (getHeaders ? getHeaders() : {}) as Record<string, string>;
    if (json) {
      return { ...base, 'Content-Type': 'application/json' };
    }
    return base;
  };

  const uploadFiles = async (selected: File[]) => {
    if (selected.length === 0 || busy || disabled) return;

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

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    await uploadFiles(selected);
  };

  const handleDelete = async (imageId: number) => {
    if (busy) return;
    setBusy(true);
    setRemovingId(imageId);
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
      setLightboxIdx(null);
      if (body.images) onChange(body.images);
      else onChange(items.filter((i) => i.id !== imageId));
      onNotify?.('Rasm o‘chirildi.', 'success');
    } catch {
      onNotify?.('Rasm o‘chirishda tarmoq xatosi.', 'error');
    } finally {
      setBusy(false);
      setRemovingId(null);
    }
  };

  const persistOrder = async (copy: ListingImageItem[]) => {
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

  const handleReorder = async (idx: number, dir: -1 | 1) => {
    if (busy) return;
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    await persistOrder(copy);
  };

  const handleSetMain = async (idx: number) => {
    if (busy || idx <= 0 || idx >= items.length) return;
    const picked = items[idx]!;
    const rest = items.filter((_, i) => i !== idx);
    await persistOrder([picked, ...rest]);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
          E’lon rasmlari
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
          {busy && <Loader2 className="h-3 w-3 animate-spin" />}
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
        className="sr-only"
      />

      {items.length > 0 ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {items.map((item, idx) => {
            const isRemoving = removingId === item.id;
            const isGif = isGifUrl(item.url, item.mimeType);
            return (
              <div
                key={item.id}
                className={`group relative aspect-square overflow-hidden rounded-xl border bg-slate-100 dark:bg-[#111C30] transition-opacity ${
                  idx === 0
                    ? 'border-emerald-500/70 ring-1 ring-emerald-500/25'
                    : 'border-slate-200 dark:border-[#1E293B]'
                } ${isRemoving ? 'opacity-45' : 'opacity-100'}`}
              >
                <button
                  type="button"
                  onClick={() => setLightboxIdx(idx)}
                  aria-label={`${idx + 1}-rasmni katta ko‘rish`}
                  className="h-full w-full block"
                >
                  <ImageWithFallback
                    src={item.url}
                    alt={item.fileName || `Rasm ${idx + 1}`}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                </button>
                {idx === 0 ? (
                  <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-emerald-600/95 px-2 py-0.5 text-[10px] font-semibold leading-none text-white">
                    Asosiy
                  </span>
                ) : (
                  !disabled && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSetMain(idx)}
                      aria-label="Asosiy qilish"
                      title="Asosiy qilish"
                      className="absolute top-1.5 left-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm hover:bg-emerald-600 disabled:opacity-40"
                    >
                      <Star className="h-3.5 w-3.5" />
                    </button>
                  )
                )}
                {isGif && (
                  <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none text-white">
                    GIF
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
                      className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm hover:bg-rose-600 disabled:opacity-40"
                    >
                      {isRemoving ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                    </button>
                    {items.length > 1 && (
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pt-4 pb-1.5">
                        <button
                          type="button"
                          disabled={busy || idx === 0}
                          onClick={() => void handleReorder(idx, -1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-emerald-600 disabled:opacity-25"
                          title="Chapga surish"
                          aria-label="Chapga surish"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy || idx === items.length - 1}
                          onClick={() => void handleReorder(idx, 1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-emerald-600 disabled:opacity-25"
                          title="O‘ngga surish"
                          aria-label="O‘ngga surish"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-slate-500">Hozircha rasm yuklanmagan.</p>
      )}

      {!disabled && items.length < maxImages && (
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            if (!busy) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            void uploadFiles(Array.from(e.dataTransfer?.files || []));
          }}
          className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-dashed px-3 py-2.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
            isDragging
              ? 'border-emerald-500 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              : 'border-slate-300 dark:border-[#243249] bg-slate-50/70 dark:bg-[#111C30] text-slate-700 dark:text-slate-200 hover:border-emerald-500'
          }`}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin text-emerald-600 dark:text-emerald-400" />
          ) : (
            <ImagePlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          )}
          {busy ? 'Yuklanmoqda...' : `Rasm qo‘shish (${items.length}/${maxImages})`}
        </button>
      )}

      <MediaLightbox
        open={lightboxIdx !== null}
        initialIndex={lightboxIdx ?? 0}
        onClose={() => setLightboxIdx(null)}
        title="E’lon rasmlari"
        items={items.map((item, i) => ({
          url: item.url,
          alt: item.fileName || `Rasm ${i + 1}`,
          mimeType: item.mimeType,
          isGif: isGifUrl(item.url, item.mimeType),
        }))}
      />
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
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setActiveIdx(0);
  }, [images.length, alt]);

  if (images.length === 0) {
    return (
      <div className={`w-full rounded-2xl bg-slate-100 dark:bg-[#111C30] flex items-center justify-center text-xs text-slate-400 ${className}`}>
        Rasm mavjud emas
      </div>
    );
  }

  const safeIdx = Math.min(activeIdx, images.length - 1);
  const currentUrl = images[safeIdx] || '';

  return (
    <div className="space-y-2.5">
      <div className={`group relative w-full overflow-hidden rounded-2xl bg-slate-100 dark:bg-[#111C30] ${className}`}>
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label="Rasmni to‘liq ekranda ko‘rish"
          className="h-full w-full block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500"
        >
          <ImageWithFallback
            src={currentUrl}
            alt={`${alt} (${safeIdx + 1}/${images.length})`}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        </button>

        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label="To‘liq ekran"
          title="To‘liq ekran"
          className="absolute top-2.5 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-colors hover:bg-black/80"
        >
          <Maximize2 className="h-4 w-4" />
        </button>

        {isGifUrl(currentUrl) && (
          <span className="pointer-events-none absolute top-2.5 left-2.5 rounded-md bg-black/65 px-2 py-0.5 font-mono text-[10px] font-bold text-white backdrop-blur-md">
            GIF
          </span>
        )}

        {images.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => setActiveIdx((prev) => (prev - 1 + images.length) % images.length)}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-colors hover:bg-black/80"
              aria-label="Oldingi rasm"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveIdx((prev) => (prev + 1) % images.length)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-colors hover:bg-black/80"
              aria-label="Keyingi rasm"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
            <span className="pointer-events-none absolute bottom-2.5 right-2.5 rounded-full bg-black/65 px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-white backdrop-blur-md">
              {safeIdx + 1}/{images.length}
            </span>
          </>
        )}
      </div>

      {images.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {images.map((url, idx) => (
            <button
              key={`${url}-${idx}`}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`relative h-14 w-16 shrink-0 overflow-hidden rounded-xl border-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                idx === safeIdx
                  ? 'border-emerald-500 opacity-100'
                  : 'border-transparent opacity-60 hover:opacity-100'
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

      <MediaLightbox
        open={lightboxOpen}
        initialIndex={safeIdx}
        onClose={() => setLightboxOpen(false)}
        title={alt}
        items={images.map((url, i) => ({
          url,
          alt: `${alt} (${i + 1}/${images.length})`,
          isGif: isGifUrl(url),
        }))}
      />
    </div>
  );
}
