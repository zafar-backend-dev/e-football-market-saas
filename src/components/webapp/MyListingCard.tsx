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
 * Stitch v3 «Mening e’lonlarim» kartasi:
 * - Karta ichida rasm yuklovchi (uploader) HECH QACHON bo‘lmaydi — u faqat Tahrirlash modalida.
 * - SELL uchun 16:10 cover rasm, BUY uchun toza Indigo matnli karta.
 * - Barcha tugmalar min-h-[44px] touch target bilan, nested <button> yo‘q.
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
      className={`wa-card wa-animate-in overflow-hidden flex flex-col ${
        isHighlighted ? 'ring-2 ring-emerald-500/60' : ''
      }`}
    >
      {/* SELL: 16:10 cover media (NO uploader inside card) */}
      {!isBuy && (
        <div className={`relative aspect-[16/10] w-full overflow-hidden shrink-0 ${typeMeta.placeholderClass}`}>
          <ImageWithFallback
            src={l.images[0] || ''}
            alt={l.title}
            className="h-full w-full object-cover"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/65 via-slate-950/20 to-transparent" />

          {/* Status Pill (top-left) */}
          <span
            className={`absolute top-3 left-3 inline-flex items-center gap-1 rounded-full backdrop-blur-md px-2.5 py-1 text-[11px] font-semibold leading-none shadow-sm ${statusMeta.chipClass}`}
          >
            {statusMeta.label}
          </span>

          {/* Type Pill (top-right) */}
          <span
            className={`absolute top-3 right-3 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none shadow-sm ${typeMeta.badgeClass}`}
          >
            <Gamepad2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            {typeMeta.label}
          </span>

          {isHighlighted && (
            <span className="absolute bottom-3 left-3 rounded-full bg-emerald-600/95 px-2.5 py-1 text-[10px] font-semibold leading-none text-white shadow-sm">
              To‘lov uchun tanlangan
            </span>
          )}

          {l.images.length > 0 && (
            <span className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full bg-slate-950/72 backdrop-blur-md px-2.5 py-1 font-mono text-[11px] font-semibold leading-none tabular-nums text-white">
              <Camera className="h-3 w-3 text-white/90" aria-hidden="true" />
              {l.images.length}
            </span>
          )}
        </div>
      )}

      {/* Card Body */}
      <div className="p-4 flex-1 flex flex-col gap-3 min-w-0">
        {/* BUY: Clean top row with Status + Type pills (Stitch v3 style) */}
        {isBuy && (
          <div className="flex items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none ${statusMeta.chipClass}`}
            >
              {statusMeta.label}
            </span>
            <span className="wa-indigo-soft inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none">
              <ShoppingBag className="h-3 w-3 shrink-0" aria-hidden="true" />
              {typeMeta.label}
            </span>
          </div>
        )}

        {/* Metadata line */}
        <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
          <span className="truncate">{l.listingCode}</span>
          <span className="shrink-0">{formatShortDate(l.createdAt)}</span>
        </div>

        {/* Title + Price */}
        <div className="flex flex-col gap-1 min-w-0">
          <h3 className="font-display text-[15px] font-bold leading-snug text-slate-900 dark:text-slate-50 line-clamp-2">
            {isBuy ? l.description || l.title : l.title}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`font-mono text-[17px] font-bold tracking-tight tabular-nums ${
                isBuy
                  ? 'text-indigo-700 dark:text-indigo-300'
                  : 'text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {isBuy
                ? `Budjet: ${formatUzs(l.priceUzs)}`
                : l.exchangeOnly
                  ? 'Faqat obmen'
                  : formatUzs(l.priceUzs)}
            </span>
            {exchangeBadge && (
              <span className="wa-brand-soft inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold">
                <Repeat className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                {exchangeBadge}
              </span>
            )}
          </div>
          {isBuy && isHighlighted && (
            <span className="inline-flex w-fit rounded-full bg-emerald-600/95 px-2.5 py-0.5 text-[10px] font-semibold text-white">
              To‘lov uchun tanlangan
            </span>
          )}
        </div>

        {/* Actions Footer — Stitch v3 clean 3-slot layout, >= 44px touch targets */}
        {hasActions && (
          <div className="mt-auto pt-2.5 border-t border-slate-100 dark:border-white/8 space-y-2">
            {l.status === 'READY_TO_SUBMIT' && (
              <button
                type="button"
                disabled={busy || confirmSubmitting}
                onClick={onConfirmSubmit}
                className="wa-btn wa-brand-pill w-full inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-bold shadow-sm hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                Tasdiqlash (Moderatsiyaga yuborish)
              </button>
            )}

            {(l.status === 'PENDING_PAYMENT' || l.status === 'DRAFT') &&
              (typeof l.feeUzs === 'number' && balanceUzs >= l.feeUzs ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onPayFromBalance}
                  className="wa-btn wa-brand-pill w-full inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-bold shadow-sm hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60"
                >
                  <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Balansdan to‘lash ({formatUzs(l.feeUzs)})
                </button>
              ) : (
                <button
                  type="button"
                  disabled={paymentLoading}
                  onClick={onPayOrder}
                  className="wa-btn wa-brand-pill w-full inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-bold shadow-sm hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60"
                >
                  <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
                  To‘lov qilish
                </button>
              ))}

            {(canEdit || l.status === 'ACTIVE' || canCancel) && (
              <div className="flex items-center gap-2">
                {canEdit && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onEdit}
                    className="wa-btn wa-btn-secondary flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Tahrir
                  </button>
                )}
                {l.status === 'ACTIVE' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onMarkSold}
                    className="wa-btn wa-brand-soft flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-2 text-xs font-semibold hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 disabled:opacity-60 whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {isBuy ? 'Yakun' : 'Sotildi'}
                  </button>
                )}
                {canCancel && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onCancel}
                    className="wa-btn wa-btn-danger flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-2 text-xs font-semibold disabled:opacity-60 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Bekor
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
