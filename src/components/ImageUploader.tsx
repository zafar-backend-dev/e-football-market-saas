import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Maximize2,
  RotateCcw,
  Star,
  UploadCloud,
  X,
} from 'lucide-react';
import { ImageWithFallback } from './ui.tsx';
import { MediaLightbox } from './webapp/MediaLightbox.tsx';
import { isGifMedia, normalizeMediaUrl } from '../lib/media-url.ts';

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

export type MediaUploadStatus = 'local-preview' | 'uploading' | 'uploaded' | 'failed' | 'removing';

export interface LocalMediaPreview {
  id: string;
  file: File;
  localPreviewUrl: string;
  mimeType: string;
  isGif: boolean;
  status: MediaUploadStatus;
}

interface PendingUploadEntry {
  id: string;
  file: File;
  localPreviewUrl: string;
  mimeType: string;
  isGif: boolean;
  status: 'local-preview' | 'uploading' | 'uploaded' | 'failed';
  error: string | null;
  serverId: number | null;
  serverUrl: string | null;
  serverImageVerified: boolean;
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

export function getFileSignature(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

function generateClientMediaId(prefix = 'media'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Stable Object URL registry hook for local File[] lists.
 * Creates EXACTLY ONE blob: URL per unique file signature, never recreates on
 * add/reorder/delete/setMain, and revokes ONLY when a file is removed or unmounted.
 */
export function useStableLocalMediaPreviews(files: File[]): LocalMediaPreview[] {
  const urlRegistryRef = useRef<Map<string, { url: string; id: string }>>(new Map());

  const previews = useMemo<LocalMediaPreview[]>(() => {
    const activeKeys = new Set<string>();
    const list: LocalMediaPreview[] = [];
    for (const file of files) {
      const sig = getFileSignature(file);
      activeKeys.add(sig);
      let entry = urlRegistryRef.current.get(sig);
      if (!entry) {
        entry = {
          url: URL.createObjectURL(file),
          id: generateClientMediaId('local'),
        };
        urlRegistryRef.current.set(sig, entry);
      }
      list.push({
        id: entry.id,
        file,
        localPreviewUrl: entry.url,
        mimeType: file.type || 'image/jpeg',
        isGif: isGifFile(file),
        status: 'local-preview',
      });
    }
    return list;
  }, [files]);

  // Revoke URLs strictly for removed files (never during render!)
  useEffect(() => {
    const activeKeys = new Set(files.map(getFileSignature));
    for (const [sig, entry] of urlRegistryRef.current.entries()) {
      if (!activeKeys.has(sig)) {
        URL.revokeObjectURL(entry.url);
        urlRegistryRef.current.delete(sig);
      }
    }
  }, [files]);

  // Revoke any remaining URLs on unmount
  useEffect(() => {
    const registry = urlRegistryRef.current;
    return () => {
      for (const entry of registry.values()) {
        URL.revokeObjectURL(entry.url);
      }
      registry.clear();
    };
  }, []);

  return previews;
}

interface LocalImageUploaderProps {
  files: File[];
  onChange: (next: File[]) => void;
  /** Optional externally managed previews (avoids creating duplicate blob URLs in parent). */
  previews?: LocalMediaPreview[];
  maxImages?: number;
  maxFileBytes?: number;
  onWarning?: (msg: string) => void;
  disabled?: boolean;
}

export function LocalImageUploader({
  files,
  onChange,
  previews: externalPreviews,
  maxImages = MAX_IMAGES_DEFAULT,
  maxFileBytes = MAX_BYTES_DEFAULT,
  onWarning,
  disabled = false,
}: LocalImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [localError, setLocalError] = useState<string>('');
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  // Only create internal object URLs if parent did not supply canonical previews
  const internalPreviews = useStableLocalMediaPreviews(externalPreviews ? [] : files);
  const previews = externalPreviews ?? internalPreviews;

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

  const moveById = (mediaId: string, dir: -1 | 1) => {
    const idx = previews.findIndex((p) => p.id === mediaId);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= files.length) return;
    const copy = [...files];
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    onChange(copy);
  };

  const setAsMainById = (mediaId: string) => {
    const idx = previews.findIndex((p) => p.id === mediaId);
    if (idx <= 0 || idx >= files.length) return;
    const picked = files[idx]!;
    const rest = files.filter((_, i) => i !== idx);
    onChange([picked, ...rest]);
  };

  const removeById = (mediaId: string) => {
    const idx = previews.findIndex((p) => p.id === mediaId);
    if (idx < 0) return;
    setLocalError('');
    setLightboxIdx((prev) => {
      if (prev === null) return null;
      const nextCount = files.length - 1;
      if (nextCount <= 0) return null;
      if (prev === idx) return Math.min(prev, nextCount - 1);
      if (prev > idx) return prev - 1;
      return prev;
    });
    onChange(files.filter((_, i) => i !== idx));
  };

  const maxMb = Math.round(maxFileBytes / (1024 * 1024));
  const atLimit = files.length >= maxImages;
  const pct = Math.min(100, Math.round((files.length / maxImages) * 100));

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-500 dark:text-[#94A3B8]">
          Kamida 1 ta rasm · Birinchi rasm asosiy bo‘ladi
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
              key={item.id}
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
                <ImageWithFallback
                  src={item.localPreviewUrl}
                  alt={`Rasm ${idx + 1}`}
                  compact
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
              </button>

              {idx === 0 ? (
                <span className="pointer-events-none absolute top-1.5 left-1.5 inline-flex items-center gap-0.5 rounded-full bg-emerald-600/95 px-2 py-0.5 text-[10px] font-semibold leading-none text-white shadow-sm">
                  ★ Asosiy
                </span>
              ) : (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setAsMainById(item.id)}
                  aria-label={`${idx + 1}-rasmni asosiy qilish`}
                  title="Asosiy qilish"
                  className="absolute top-1.5 left-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-emerald-600 disabled:opacity-40"
                >
                  <Star className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}

              {item.isGif && (
                <span className="pointer-events-none absolute bottom-8 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none text-white backdrop-blur-sm">
                  GIF
                </span>
              )}

              <button
                type="button"
                disabled={disabled}
                onClick={() => removeById(item.id)}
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
                    onClick={() => moveById(item.id, -1)}
                    aria-label="Oldingi pozitsiyaga surish"
                    title="Chapga surish"
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-emerald-600 disabled:opacity-25"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono text-[10px] font-semibold tabular-nums text-white/95">
                    {idx + 1}
                  </span>
                  <button
                    type="button"
                    disabled={disabled || idx === previews.length - 1}
                    onClick={() => moveById(item.id, 1)}
                    aria-label="Keyingi pozitsiyaga surish"
                    title="O‘ngga surish"
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-emerald-600 disabled:opacity-25"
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
          id: p.id,
          url: p.localPreviewUrl,
          alt: `Rasm ${i + 1}`,
          mimeType: p.mimeType,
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
  const [pendingEntries, setPendingEntries] = useState<PendingUploadEntry[]>([]);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [reordering, setReordering] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const deletedPendingIdsRef = useRef<Set<string>>(new Set());
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const pendingUrlsRef = useRef<Map<string, string>>(new Map());

  const doFetch = fetchFn || fetch;

  // Cleanup all in-flight uploads & pending object URLs on unmount
  useEffect(() => {
    mountedRef.current = true;
    const controllers = abortControllersRef.current;
    const urls = pendingUrlsRef.current;
    return () => {
      mountedRef.current = false;
      for (const ctrl of controllers.values()) {
        ctrl.abort();
      }
      controllers.clear();
      for (const u of urls.values()) {
        URL.revokeObjectURL(u);
      }
      urls.clear();
    };
  }, []);

  const revokePendingUrl = useCallback((entryId: string) => {
    const url = pendingUrlsRef.current.get(entryId);
    if (url) {
      URL.revokeObjectURL(url);
      pendingUrlsRef.current.delete(entryId);
    }
  }, []);

  const buildHeaders = (json = false): HeadersInit => {
    const base = (getHeaders ? getHeaders() : {}) as Record<string, string>;
    if (json) {
      return { ...base, 'Content-Type': 'application/json' };
    }
    return base;
  };

  const uploadSingleEntry = useCallback(
    async (entry: PendingUploadEntry) => {
      if (deletedPendingIdsRef.current.has(entry.id) || entry.serverId !== null) return;

      const controller = new AbortController();
      abortControllersRef.current.set(entry.id, controller);

      setPendingEntries((prev) =>
        prev.map((p) => (p.id === entry.id ? { ...p, status: 'uploading', error: null } : p)),
      );

      const formData = new FormData();
      formData.append('images', entry.file);

      try {
        const res = await doFetch(`/api/v1/listings/${listingId}/images`, {
          method: 'POST',
          credentials: 'include',
          headers: buildHeaders(false),
          body: formData,
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as {
          images?: ListingImageItem[];
          error?: string;
        };

        // Ignore late response if component unmounted or user deleted this media mid-flight
        if (!mountedRef.current || deletedPendingIdsRef.current.has(entry.id)) {
          return;
        }

        if (!res.ok) {
          setPendingEntries((prev) =>
            prev.map((p) =>
              p.id === entry.id
                ? { ...p, status: 'failed', error: body.error || 'Yuklab bo‘lmadi.' }
                : p,
            ),
          );
          onNotify?.(body.error || 'Rasmni yuklab bo‘lmadi.', 'error');
          return;
        }

        if (body.images && body.images.length > 0) {
          onChange(body.images);
          // Match the newest uploaded server image URL (preserve local URL as fallback until server <img> loads!)
          const newest = body.images[body.images.length - 1]!;
          setPendingEntries((prev) =>
            prev.map((p) =>
              p.id === entry.id
                ? {
                    ...p,
                    status: 'uploaded',
                    error: null,
                    serverId: newest.id,
                    serverUrl: normalizeMediaUrl(newest.url),
                  }
                : p,
            ),
          );
          onNotify?.('Rasm yuklandi.', 'success');
        } else {
          setPendingEntries((prev) =>
            prev.map((p) =>
              p.id === entry.id ? { ...p, status: 'failed', error: 'Server rasm URL qaytarmadi.' } : p,
            ),
          );
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (!mountedRef.current || deletedPendingIdsRef.current.has(entry.id)) return;
        setPendingEntries((prev) =>
          prev.map((p) =>
            p.id === entry.id ? { ...p, status: 'failed', error: 'Tarmoq xatosi.' } : p,
          ),
        );
        onNotify?.('Rasm yuklashda tarmoq xatosi yuz berdi.', 'error');
      } finally {
        abortControllersRef.current.delete(entry.id);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listingId, onChange, onNotify],
  );

  const enqueueFiles = (selected: File[]) => {
    if (selected.length === 0 || disabled) return;

    const maxMb = Math.round(maxFileBytes / (1024 * 1024));
    const activePendingCount = pendingEntries.filter((p) => p.status !== 'uploaded').length;
    const remaining = Math.max(0, maxImages - items.length - activePendingCount);
    if (remaining <= 0) {
      onNotify?.(`Maksimal ${maxImages} ta rasm qabul qilinadi.`, 'error');
      return;
    }

    const accepted: File[] = [];
    for (const file of selected) {
      if (!isAllowedImageFile(file)) {
        onNotify?.('Faqat JPG, PNG, WebP yoki GIF formatdagi rasmlarni yuklash mumkin.', 'error');
        continue;
      }
      if (file.size <= 0 || file.size > maxFileBytes) {
        onNotify?.(`Har bir rasm hajmi maksimal ${maxMb} MB bo‘lishi kerak.`, 'error');
        continue;
      }
      accepted.push(file);
    }

    const toAdd = accepted.slice(0, remaining);
    if (accepted.length > remaining) {
      onNotify?.(`Maksimal ${maxImages} ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.`, 'info');
    }
    if (toAdd.length === 0) return;

    const created: PendingUploadEntry[] = toAdd.map((file) => {
      const id = generateClientMediaId('up');
      const localPreviewUrl = URL.createObjectURL(file);
      pendingUrlsRef.current.set(id, localPreviewUrl);
      return {
        id,
        file,
        localPreviewUrl,
        mimeType: file.type || 'image/jpeg',
        isGif: isGifFile(file),
        status: 'local-preview',
        error: null,
        serverId: null,
        serverUrl: null,
        serverImageVerified: false,
      };
    });

    setPendingEntries((prev) => [...prev, ...created]);
    for (const entry of created) {
      void uploadSingleEntry(entry);
    }
  };

  // Once a server item is rendered and verified loaded, safely drop its matching pending entry & revoke blob URL
  const markServerImageLoaded = useCallback(
    (serverId: number) => {
      setPendingEntries((prev) => {
        const match = prev.find((p) => p.status === 'uploaded' && p.serverId === serverId);
        if (!match) return prev;
        revokePendingUrl(match.id);
        return prev.filter((p) => p.id !== match.id);
      });
    },
    [revokePendingUrl],
  );

  const getFallbackUrlForServerItem = (serverId: number): string | null => {
    const match = pendingEntries.find((p) => p.status === 'uploaded' && p.serverId === serverId);
    return match ? match.localPreviewUrl : null;
  };

  const removePendingEntry = (entryId: string) => {
    deletedPendingIdsRef.current.add(entryId);
    const ctrl = abortControllersRef.current.get(entryId);
    if (ctrl) {
      ctrl.abort();
      abortControllersRef.current.delete(entryId);
    }
    revokePendingUrl(entryId);
    setPendingEntries((prev) => prev.filter((p) => p.id !== entryId));
  };

  const handleUploadInput = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    enqueueFiles(selected);
  };

  const handleDeleteServerImage = async (imageId: number) => {
    if (removingId !== null || reordering) return;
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
      // Clean up any matching pending local fallback URL
      setPendingEntries((prev) => {
        const match = prev.find((p) => p.serverId === imageId);
        if (match) revokePendingUrl(match.id);
        return prev.filter((p) => p.serverId !== imageId);
      });
      setLightboxIdx(null);
      if (body.images) onChange(body.images);
      else onChange(items.filter((i) => i.id !== imageId));
      onNotify?.('Rasm o‘chirildi.', 'success');
    } catch {
      onNotify?.('Rasm o‘chirishda tarmoq xatosi.', 'error');
    } finally {
      setRemovingId(null);
    }
  };

  const persistOrder = async (copy: ListingImageItem[]) => {
    setReordering(true);
    try {
      const ids = copy.map((i) => i.id);
      const res = await doFetch(`/api/v1/listings/${listingId}/images/reorder`, {
        method: 'PUT',
        credentials: 'include',
        headers: buildHeaders(true),
        // Send canonical imageIds contract matching src/routes/media.ts
        body: JSON.stringify({ imageIds: ids }),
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
      setReordering(false);
    }
  };

  const handleReorder = async (idx: number, dir: -1 | 1) => {
    if (reordering || removingId !== null) return;
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    await persistOrder(copy);
  };

  const handleSetMain = async (idx: number) => {
    if (reordering || removingId !== null || idx <= 0 || idx >= items.length) return;
    const picked = items[idx]!;
    const rest = items.filter((_, i) => i !== idx);
    await persistOrder([picked, ...rest]);
  };

  const visiblePending = pendingEntries.filter((p) => p.status !== 'uploaded');
  const totalCount = items.length + visiblePending.length;
  const anyUploading = visiblePending.some((p) => p.status === 'uploading' || p.status === 'local-preview');
  const busy = reordering || removingId !== null;

  const lightboxItems = [
    ...items.map((item, i) => ({
      id: `srv_${item.id}`,
      url: item.url,
      fallbackUrl: getFallbackUrlForServerItem(item.id),
      alt: item.fileName || `Rasm ${i + 1}`,
      mimeType: item.mimeType,
      isGif: isGifMedia(item.url, item.mimeType),
    })),
    ...visiblePending.map((p, i) => ({
      id: p.id,
      url: p.localPreviewUrl,
      alt: `Yuklanayotgan rasm ${i + 1}`,
      mimeType: p.mimeType,
      isGif: p.isGif,
    })),
  ];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
          E’lon rasmlari
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
          {(busy || anyUploading) && <Loader2 className="h-3 w-3 animate-spin" />}
          {totalCount}/{maxImages}
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        disabled={disabled || totalCount >= maxImages}
        onChange={handleUploadInput}
        className="sr-only"
      />

      {totalCount > 0 ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {items.map((item, idx) => {
            const isRemoving = removingId === item.id;
            const isGif = isGifMedia(item.url, item.mimeType);
            const fallbackUrl = getFallbackUrlForServerItem(item.id);
            return (
              <div
                key={`srv_${item.id}`}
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
                    fallbackSrc={fallbackUrl}
                    alt={item.fileName || `Rasm ${idx + 1}`}
                    onLoadSuccess={() => markServerImageLoaded(item.id)}
                    compact
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                </button>
                {idx === 0 ? (
                  <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-emerald-600/95 px-2 py-0.5 text-[10px] font-semibold leading-none text-white">
                    ★ Asosiy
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
                  <span className="pointer-events-none absolute bottom-8 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none text-white">
                    GIF
                  </span>
                )}
                {!disabled && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteServerImage(item.id)}
                      aria-label="Rasmni o‘chirish"
                      title="O‘chirish"
                      className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm hover:bg-rose-600 disabled:opacity-40"
                    >
                      {isRemoving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <X className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {items.length > 1 && (
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pt-4 pb-1.5">
                        <button
                          type="button"
                          disabled={busy || idx === 0}
                          onClick={() => void handleReorder(idx, -1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-emerald-600 disabled:opacity-25"
                          title="Chapga surish"
                          aria-label="Chapga surish"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy || idx === items.length - 1}
                          onClick={() => void handleReorder(idx, 1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-emerald-600 disabled:opacity-25"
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

          {/* Pending / Uploading / Failed local previews (shown immediately!) */}
          {visiblePending.map((entry, pIdx) => (
            <div
              key={entry.id}
              className={`group relative aspect-square overflow-hidden rounded-xl border bg-slate-100 dark:bg-[#111C30] ${
                entry.status === 'failed'
                  ? 'border-rose-500/80 ring-1 ring-rose-500/30'
                  : 'border-slate-200 dark:border-[#1E293B]'
              }`}
            >
              <button
                type="button"
                onClick={() => setLightboxIdx(items.length + pIdx)}
                className="h-full w-full block"
                aria-label="Rasmni katta ko‘rish"
              >
                <img
                  src={entry.localPreviewUrl}
                  alt="Yuklanayotgan rasm"
                  className="h-full w-full object-cover opacity-85"
                />
              </button>

              {entry.status === 'uploading' || entry.status === 'local-preview' ? (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 backdrop-blur-[1px]">
                  <Loader2 className="h-5 w-5 animate-spin text-white" />
                </div>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/65 p-1.5 text-center text-white">
                  <AlertCircle className="h-4 w-4 text-rose-400" />
                  <span className="text-[9px] leading-tight line-clamp-2">
                    {entry.error || 'Xatolik'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void uploadSingleEntry(entry)}
                    className="mt-0.5 inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-500"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> Qayta
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => removePendingEntry(entry.id)}
                aria-label="Rasmni o‘chirish"
                className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white backdrop-blur-sm hover:bg-rose-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-500">Hozircha rasm yuklanmagan.</p>
      )}

      {!disabled && totalCount < maxImages && (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            enqueueFiles(Array.from(e.dataTransfer?.files || []));
          }}
          className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-dashed px-3 py-2.5 text-xs font-semibold transition-colors ${
            isDragging
              ? 'border-emerald-500 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              : 'border-slate-300 dark:border-[#243249] bg-slate-50/70 dark:bg-[#111C30] text-slate-700 dark:text-slate-200 hover:border-emerald-500'
          }`}
        >
          {anyUploading ? (
            <Loader2 className="h-4 w-4 animate-spin text-emerald-600 dark:text-emerald-400" />
          ) : (
            <ImagePlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          )}
          {anyUploading ? `Yuklanmoqda (${totalCount}/${maxImages})` : `Rasm qo‘shish (${totalCount}/${maxImages})`}
        </button>
      )}

      <MediaLightbox
        open={lightboxIdx !== null}
        initialIndex={lightboxIdx ?? 0}
        onClose={() => setLightboxIdx(null)}
        title="E’lon rasmlari"
        items={lightboxItems}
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
  const currentUrl = normalizeMediaUrl(images[safeIdx] || '');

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

        {isGifMedia(currentUrl) && (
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
                compact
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
          id: `gal_${i}_${url}`,
          url,
          alt: `${alt} (${i + 1}/${images.length})`,
          isGif: isGifMedia(url),
        }))}
      />
    </div>
  );
}
