import {
  Camera,
  Check,
  Gamepad2,
  Gift,
  Image as ImageIcon,
  Repeat,
  ShoppingBag,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { ImageWithFallback } from '../ui.tsx';
import { getExchangeBadgeLabel } from '../../lib/exchange.ts';
import { formatUzs, isFreeFee } from '../../lib/format.ts';
import { WaFreeBadge } from './wa-primitives.tsx';
import { WebAppHelpButton } from './WebAppHelpButton.tsx';
import { getListingTypeToken, WEBAPP_HELP_COPY } from './webapp-tokens.ts';

interface ListingTypeSelectorProps {
  value: 'SELL' | 'BUY';
  onChange: (next: 'SELL' | 'BUY') => void;
}

export function ListingTypeSelector({ value, onChange }: ListingTypeSelectorProps) {
  return (
    <div className="flex flex-col gap-2.5" role="radiogroup" aria-label="E’lon turi">
      <button
        type="button"
        role="radio"
        aria-checked={value === 'SELL'}
        onClick={() => onChange('SELL')}
        className={`relative flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
          value === 'SELL'
            ? 'border-emerald-500 bg-emerald-500/10 shadow-[0_8px_24px_-12px_rgba(16,185,129,0.4)] dark:bg-emerald-500/14'
            : 'border-slate-200/80 bg-slate-50/70 hover:border-slate-300 dark:border-white/10 dark:bg-[#0B1220] dark:hover:border-white/20'
        }`}
      >
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors ${
            value === 'SELL'
              ? 'wa-brand-pill shadow-sm'
              : 'bg-slate-200/80 text-slate-600 dark:bg-[#17233B] dark:text-slate-400'
          }`}
        >
          <Gamepad2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 pr-5">
          <p className="font-display text-[15px] font-bold text-slate-900 dark:text-[#F8FAFC]">
            Akkaunt sotish
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-[#94A3B8]">
            Rasm/GIF va obmen bilan sotuvga qo‘yish
          </p>
        </div>
        <span
          className={`absolute top-3.5 right-3.5 flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
            value === 'SELL'
              ? 'border-emerald-500 bg-emerald-500 text-white dark:bg-emerald-400 dark:border-emerald-400 dark:text-slate-950'
              : 'border-slate-300 dark:border-slate-600'
          }`}
          aria-hidden="true"
        >
          {value === 'SELL' && <Check className="h-3 w-3" strokeWidth={3} />}
        </span>
      </button>

      <button
        type="button"
        role="radio"
        aria-checked={value === 'BUY'}
        onClick={() => onChange('BUY')}
        className={`relative flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 ${
          value === 'BUY'
            ? 'border-indigo-500 bg-indigo-500/10 shadow-[0_8px_24px_-12px_rgba(79,70,229,0.4)] dark:bg-indigo-500/14'
            : 'border-slate-200/80 bg-slate-50/70 hover:border-slate-300 dark:border-white/10 dark:bg-[#0B1220] dark:hover:border-white/20'
        }`}
      >
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors ${
            value === 'BUY'
              ? 'wa-indigo-pill shadow-sm'
              : 'wa-indigo-soft'
          }`}
        >
          <ShoppingBag className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 pr-5">
          <p className="font-display text-[15px] font-bold text-slate-900 dark:text-[#F8FAFC]">
            Akkaunt sotib olish
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-[#94A3B8]">
            Kerakli tarkib va budjetni e’lon qilish
          </p>
        </div>
        <span
          className={`absolute top-3.5 right-3.5 flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
            value === 'BUY'
              ? 'border-indigo-500 bg-indigo-500 text-white dark:bg-indigo-400 dark:border-indigo-400 dark:text-slate-950'
              : 'border-slate-300 dark:border-slate-600'
          }`}
          aria-hidden="true"
        >
          {value === 'BUY' && <Check className="h-3 w-3" strokeWidth={3} />}
        </span>
      </button>
    </div>
  );
}

interface PaymentSummaryCardProps {
  feeLoading: boolean;
  feeError: boolean;
  calculatedFee: number | null;
  balanceUzs: number;
  onOpenPrices?: () => void;
}

export function PaymentSummaryCard({
  feeLoading,
  feeError,
  calculatedFee,
  balanceUzs,
  onOpenPrices,
}: PaymentSummaryCardProps) {
  const hasFee = !feeLoading && !feeError && calculatedFee !== null;
  const isFree = hasFee && isFreeFee(calculatedFee);
  const isSufficient = hasFee && balanceUzs >= calculatedFee;
  const afterBalance = isSufficient ? balanceUzs - calculatedFee : null;
  const missingAmount = hasFee && !isSufficient ? Math.max(0, calculatedFee - balanceUzs) : 0;

  if (isFree) {
    return (
      <section className="wa-free-card rounded-[20px] p-4 sm:p-5 space-y-3 wa-animate-in">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="wa-free-badge flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
              <Gift className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="font-display text-[14px] font-bold text-emerald-950 dark:text-emerald-100 leading-tight">
                E’lon joylash narxi
              </p>
              <p className="text-[11px] font-medium text-emerald-800/80 dark:text-emerald-200/80">
                To‘lov talab qilinmaydi
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <WaFreeBadge label="Bepul" size="md" />
            <WebAppHelpButton
              title={WEBAPP_HELP_COPY.freeListing.title}
              description={WEBAPP_HELP_COPY.freeListing.description}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-white/75 dark:bg-[#0B1220]/65 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-emerald-900 dark:text-emerald-200">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>To‘lov oynasi ochilmaydi</span>
          </span>
          <span className="font-mono text-[13px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
            0 so‘m
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 text-[11.5px] text-emerald-900/85 dark:text-emerald-100/85">
          <span>Balansingizdan mablag‘ yechilmaydi — e’loningiz darhol tasdiqlashga o‘tadi.</span>
          {onOpenPrices && (
            <button
              type="button"
              onClick={onOpenPrices}
              className="shrink-0 font-semibold text-emerald-700 underline hover:no-underline dark:text-emerald-300"
            >
              Tariflar
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="wa-card p-4 sm:p-5 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <span className="wa-brand-soft flex h-7 w-7 items-center justify-center rounded-lg">
            <Wallet className="h-4 w-4" aria-hidden="true" />
          </span>
          To‘lov xulosasi
        </span>
        {onOpenPrices ? (
          <button
            type="button"
            onClick={onOpenPrices}
            className="text-xs font-semibold text-indigo-700 underline hover:no-underline dark:text-indigo-300"
          >
            Tariflar
          </button>
        ) : (
          <span className="font-mono text-[11px] font-medium text-slate-400 dark:text-[#64748B]">
            Server tarifi
          </span>
        )}
      </div>

      <div className="wa-subtle-surface rounded-xl border p-3.5 space-y-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-[#94A3B8]">E’lon joylash to‘lovi</span>
          <span className="font-mono text-lg font-extrabold tabular-nums text-emerald-600 dark:text-[#10B981]">
            {feeLoading
              ? 'Hisoblanmoqda...'
              : feeError || calculatedFee === null
                ? '—'
                : formatUzs(calculatedFee)}
          </span>
        </div>

        <div className="border-t border-slate-200/70 dark:border-[#1E293B] pt-2.5 flex items-center justify-between gap-3 text-xs">
          <span className="text-slate-500 dark:text-[#94A3B8]">Joriy balansingiz</span>
          <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-[#F8FAFC]">
            {formatUzs(balanceUzs)}
          </span>
        </div>

        {isSufficient && afterBalance !== null && (
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-slate-500 dark:text-[#94A3B8]">To‘lovdan keyingi balans</span>
            <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
              {formatUzs(afterBalance)}
            </span>
          </div>
        )}

        {hasFee && !isSufficient && (
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-amber-700 dark:text-amber-300 font-medium">
              Yetishmayotgan summa
            </span>
            <span className="font-mono font-bold tabular-nums text-amber-700 dark:text-amber-300">
              {formatUzs(missingAmount)}
            </span>
          </div>
        )}
      </div>

      {feeError ? (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
          Narxni serverdan olib bo‘lmadi. Internetni tekshiring yoki yuborishdan oldin qayta urinib ko‘ring.
        </p>
      ) : isSufficient ? (
        <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200 leading-relaxed">
          Balansingiz yetarli. To‘lov balansdan yechiladi va moderatsiyaga yuborishdan oldin «Tasdiqlash» oynasi ochiladi.
        </p>
      ) : hasFee ? (
        <p className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
          Balansingizda yetarli mablag‘ yo‘q. E’lon yaratilgach to‘lov sahifasi ochiladi va to‘lov tasdiqlangach «Tasdiqlash» tugmasi chiqadi.
        </p>
      ) : (
        <p className="text-xs text-slate-500 dark:text-[#94A3B8] leading-relaxed">
          To‘lov tasdiqlangach ma’lumotlarni yana bir bor tekshirib, moderatsiyaga yuborasiz.
        </p>
      )}
    </section>
  );
}

interface LiveListingPreviewCardProps {
  type: 'SELL' | 'BUY';
  title: string;
  parsedPrice: number;
  teamStrength: string;
  description: string;
  googleLinked: boolean;
  gameCenterLinked: boolean;
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
  previewUrl: string | null;
  mediaCount: number;
  username?: string | null;
  onOpenPreviewMedia?: () => void;
}

export function LiveListingPreviewCard({
  type,
  title,
  parsedPrice,
  teamStrength,
  description,
  googleLinked,
  gameCenterLinked,
  exchangeAllowed,
  exchangeOnly,
  previewUrl,
  mediaCount,
  username,
  onOpenPreviewMedia,
}: LiveListingPreviewCardProps) {
  const typeMeta = getListingTypeToken(type);
  const isBuy = typeMeta.isBuy;
  const exchangeBadge = getExchangeBadgeLabel({ exchangeAllowed, exchangeOnly }, type);

  return (
    <div className="wa-card overflow-hidden">
      {/* Media Header */}
      <div className={`relative aspect-[16/10] w-full overflow-hidden ${typeMeta.placeholderClass}`}>
        {isBuy ? (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2 px-4 text-center">
            <div className="wa-placeholder-buy-icon flex h-12 w-12 items-center justify-center rounded-2xl">
              <ShoppingBag className="h-6 w-6" aria-hidden="true" />
            </div>
            <p className="wa-placeholder-buy-text font-display text-xs font-semibold">
              Akkaunt sotib olinadi
            </p>
            {teamStrength.trim() && (
              <p className="wa-placeholder-buy-subtext font-mono text-[11px] font-medium tabular-nums">
                OVR ≥ {teamStrength.trim()}
              </p>
            )}
          </div>
        ) : previewUrl ? (
          <button
            type="button"
            onClick={onOpenPreviewMedia}
            className="group relative h-full w-full block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500"
            aria-label="Asosiy rasmni katta ko‘rish"
          >
            <ImageWithFallback
              src={previewUrl}
              alt={title || 'E’lon rasmi'}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-950/65 to-transparent" />
          </button>
        ) : (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2 px-4 text-center">
            <span className="wa-placeholder-sell-icon flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200/80 dark:border-white/10">
              <ImageIcon className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="wa-placeholder-sell-text text-xs font-medium">
              Asosiy rasm bu yerda ko‘rinadi
            </span>
          </div>
        )}

        <span
          className={`absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full backdrop-blur-md px-2.5 py-1 text-[11px] font-semibold leading-none shadow-sm ${typeMeta.badgeClass}`}
        >
          {isBuy ? (
            <ShoppingBag className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : (
            <Gamepad2 className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
          {typeMeta.label}
        </span>

        {!isBuy && teamStrength.trim() && (
          <span className="absolute top-2.5 right-2.5 rounded-full bg-black/55 backdrop-blur-md px-2 py-1 font-mono text-[10px] font-semibold leading-none tabular-nums text-white">
            OVR {teamStrength.trim()}
          </span>
        )}

        {!isBuy && mediaCount > 0 && (
          <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-black/60 backdrop-blur-md px-2 py-1 font-mono text-[10px] font-semibold leading-none tabular-nums text-white">
            <Camera className="h-3 w-3" aria-hidden="true" />
            {mediaCount}
          </span>
        )}
      </div>

      {/* Body */}
      <div className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-[#94A3B8]">
          <span>{isBuy ? 'Xaridor talabi' : 'Sotuv e’loni'}</span>
          {username && (
            <span className="font-mono text-[11px] truncate max-w-[150px]">@{username}</span>
          )}
        </div>

        <h3 className="font-display text-base font-semibold leading-snug text-slate-900 dark:text-[#F8FAFC] line-clamp-2 min-h-[2.75rem]">
          {isBuy
            ? description.trim() || 'Qanday akkaunt kerakligi shu yerda ko‘rinadi'
            : title.trim() || 'Akkaunt sarlavhasi shu yerda ko‘rinadi'}
        </h3>

        <p className="font-mono text-xl font-extrabold tracking-tight tabular-nums text-emerald-600 dark:text-[#10B981]">
          {isBuy
            ? `Budjet: ${formatUzs(parsedPrice)}`
            : exchangeOnly
              ? 'Faqat obmen'
              : formatUzs(parsedPrice)}
        </p>

        {!isBuy && description.trim() && (
          <p className="text-xs leading-relaxed text-slate-600 dark:text-[#94A3B8] line-clamp-3 border-t border-slate-100 dark:border-[#1E293B] pt-3">
            {description.trim()}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 dark:border-[#1E293B] pt-3">
          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
              googleLinked
                ? 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'bg-slate-100 text-slate-500 dark:bg-[#172338] dark:text-[#64748B]'
            }`}
          >
            {googleLinked ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
            {isBuy ? (googleLinked ? 'Google kerak' : 'Google') : 'Google'}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
              gameCenterLinked
                ? 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'bg-slate-100 text-slate-500 dark:bg-[#172338] dark:text-[#64748B]'
            }`}
          >
            {gameCenterLinked ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
            GC
          </span>
          {exchangeBadge && (
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                !isBuy && exchangeOnly
                  ? 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                  : 'bg-blue-500/10 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
              }`}
            >
              <Repeat className="h-3 w-3" />
              {exchangeBadge}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
