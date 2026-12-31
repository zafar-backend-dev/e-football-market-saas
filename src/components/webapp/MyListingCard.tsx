import {
  Camera,
  CheckCircle2,
  CreditCard,
  Gamepad2,
  Pencil,
  Repeat,
  ShoppingBag,
  Trash2,
  Wallet,
} from 'lucide-react';
import { ImageWithFallback } from '../ui.tsx';
import { getExchangeBadgeLabel } from '../../lib/exchange.ts';
import { formatShortDate, formatUzs } from '../../lib/format.ts';
import { getListingStatusToken, getListingTypeToken, WEBAPP_HELP_COPY } from './webapp-tokens.ts';
import { WebAppHelpButton } from './WebAppHelpButton.tsx';

export interface MyListingCardData {
  id: number;
  listingCode: string;
  type: 'SELL' | 'BUY' | string;
  title: string;
  priceUzs: number;
  feeUzs?: number;
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
  teamStrength?: number | null;
  description: string;
  status: string;
  createdAt: string;
  images: string[];
}

interface MyListingCardProps {
  listing: MyListingCardData;
  balanceUzs: number;
  isHighlighted: boolean;
  canEdit: boolean;
  canCancel: boolean;
  busy: boolean;
  confirmSubmitting: boolean;
  paymentLoading: boolean;
  onConfirmSubmit: () => void;
  onMarkSold: () => void;
  onPayFromBalance: () => void;
  onPayOrder: () => void;
  onEdit: () => void;
  onCancel: () => void;
}

/**
 * «Mening e’lonlarim» kartasi:
 * - Karta ichida rasm yuklovchi (uploader) HECH QACHON bo‘lmaydi — u faqat Tahrirlash modalida.
 * - Faqat 16:10 cover rasm (yoki BUY placeholder), status chipi, rasm soni badge'i, sarlavha, narx va tur.
 * - Barcha tugmalar min-h-[44px] touch target bilan, nested <button> ishlatilmaydi.
 */
export function MyListingCard({
  listing: l,
  balanceUzs,
  isHighlighted,
  canEdit,
  canCancel,
  busy,
  confirmSubmitting,
  paymentLoading,
  onConfirmSubmit,
  onMarkSold,
  onPayFromBalance,
  onPayOrder,
  onEdit,
  onCancel,
}: MyListingCardProps) {
  const statusMeta = getListingStatusToken(l.status, l.type);
  const typeMeta = getListingTypeToken(l.type);
  const isBuy = typeMeta.isBuy;
  const exchangeBadge = getExchangeBadgeLabel(l, l.type);
  const hasPrimaryAction =
    l.status === 'READY_TO_SUBMIT' ||
    l.status === 'ACTIVE' ||
    l.status === 'PENDING_PAYMENT' ||
    l.status === 'DRAFT';
  const hasActions = hasPrimaryAction || canEdit || canCancel;

  return (
    <article
      className={`wa-card wa-card-interactive wa-animate-in overflow-hidden flex flex-col ${typeMeta.cardAccentClass} ${
        isHighlighted ? 'ring-2 ring-emerald-500/60' : ''
      }`}
    >
      {/* Cover media area (16:10 for SELL, compact placeholder for BUY — NO uploader!) */}
      <div
        className={`relative w-full overflow-hidden shrink-0 ${
          isBuy ? `h-28 sm:h-32 ${typeMeta.placeholderClass}` : `aspect-[16/10] ${typeMeta.placeholderClass}`
        }`}
      >
        {isBuy ? (
          <div className="h-full w-full flex flex-col items-center justify-center gap-1.5 px-4 py-3 text-center">
            <div className="wa-placeholder-buy-icon flex h-10 w-10 items-center justify-center rounded-xl">
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="wa-placeholder-buy-text font-display text-xs font-semibold">
              Akkaunt sotib olinadi
            </p>
            {l.teamStrength ? (
              <p className="wa-placeholder-buy-subtext font-mono text-[11px] font-medium tabular-nums">
                OVR ≥ {l.teamStrength}
              </p>
            ) : null}
          </div>
        ) : (
          <>
            <ImageWithFallback
              src={l.images[0] || ''}
              alt={l.title}
              className="h-full w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/65 via-slate-950/20 to-transparent" />
          </>
        )}

        {/* High-contrast Status Chip */}
        <span
          className={`absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none shadow-sm ${statusMeta.chipClass}`}
        >
          {statusMeta.label}
        </span>

        {/* Theme-aware Type Label */}
        <span
          className={`absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full backdrop-blur-md px-2.5 py-1 text-[11px] font-semibold leading-none shadow-sm ${typeMeta.badgeClass}`}
        >
          {isBuy ? (
            <ShoppingBag className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : (
            <Gamepad2 className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
          {typeMeta.label}
        </span>

        {/* Highlight indicator */}
        {isHighlighted && (
          <span className="absolute bottom-2.5 left-2.5 rounded-full bg-emerald-600/95 px-2.5 py-1 text-[10px] font-semibold leading-none text-white shadow-sm">
            To‘lov uchun tanlangan
          </span>
        )}

        {/* Exact real photo count badge */}
        {!isBuy && l.images.length > 0 && (
          <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-slate-950/75 backdrop-blur-md px-2 py-1 font-mono text-[10px] font-semibold leading-none tabular-nums text-white">
            <Camera className="h-3 w-3 text-white/90" aria-hidden="true" />
            {l.images.length}
          </span>
        )}
      </div>

      {/* Card Body */}
      <div className="p-4 flex-1 flex flex-col gap-2.5 min-w-0">
        {/* Quiet unboxed metadata line */}
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="font-mono tabular-nums">{l.listingCode}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formatShortDate(l.createdAt)}</span>
          {exchangeBadge && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                <Repeat className="h-3 w-3 shrink-0" aria-hidden="true" />
                {exchangeBadge}
              </span>
            </>
          )}
        </div>

        <h3 className="font-display text-[15px] font-semibold leading-snug text-slate-900 dark:text-slate-50 line-clamp-2 min-h-[2.5rem]">
          {isBuy ? l.description || l.title : l.title}
        </h3>

        <p className="font-mono text-lg font-extrabold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
          {isBuy
            ? `Budjet: ${formatUzs(l.priceUzs)}`
            : l.exchangeOnly
              ? 'Faqat obmen'
              : formatUzs(l.priceUzs)}
        </p>

        {/* Actions Footer — distinct heights/radii, all >= 44px touch targets */}
        {hasActions && (
          <div className="mt-auto pt-3 border-t border-slate-100 dark:border-white/10 space-y-2">
            {l.status === 'READY_TO_SUBMIT' && (
              <button
                type="button"
                disabled={busy || confirmSubmitting}
                onClick={onConfirmSubmit}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                Tasdiqlash (Moderatsiyaga yuborish)
              </button>
            )}

            {l.status === 'ACTIVE' && (
              <button
                type="button"
                disabled={busy}
                onClick={onMarkSold}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                {isBuy ? 'Yakunlandi' : 'Sotildi'}
              </button>
            )}

            {(l.status === 'PENDING_PAYMENT' || l.status === 'DRAFT') && (
              typeof l.feeUzs === 'number' && balanceUzs >= l.feeUzs ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onPayFromBalance}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
                >
                  <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Balansdan to‘lash ({formatUzs(l.feeUzs)})
                </button>
              ) : (
                <button
                  type="button"
                  disabled={paymentLoading}
                  onClick={onPayOrder}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
                >
                  <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
                  To‘lov qilish
                </button>
              )
            )}

            {(canEdit || canCancel) && (
              <div className="flex items-center gap-2">
                {canEdit && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onEdit}
                    className="wa-btn-secondary flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-2xl px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Tahrirlash
                  </button>
                )}
                {canCancel && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onCancel}
                    className="wa-btn-danger flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-60 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Bekor qilish
                  </button>
                )}
                <WebAppHelpButton
                  title={WEBAPP_HELP_COPY.mineCardActions.title}
                  description={WEBAPP_HELP_COPY.mineCardActions.description}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
