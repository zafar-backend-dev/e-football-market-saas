import {
  Camera,
  CheckCircle2,
  CreditCard,
  Pencil,
  Repeat,
  ShoppingBag,
  Sparkles,
  Trash2,
  Wallet,
} from 'lucide-react';
import { ImageWithFallback } from '../ui.tsx';
import { getExchangeBadgeLabel } from '../../lib/exchange.ts';
import { formatShortDate, formatUzs, isFreeFee } from '../../lib/format.ts';
import { WaFreeBadge } from './wa-primitives.tsx';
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
  const isFree = isFreeFee(l.feeUzs);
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

          {/* Status Pill (top-left) */}
          <span
            className={`absolute top-3 left-3 inline-flex items-center gap-1 rounded-full backdrop-blur-md px-2.5 py-1 text-[11px] font-semibold leading-none ${statusMeta.chipClass} ${
              statusMeta.tone === 'pending' || statusMeta.tone === 'waiting' ? 'wa-status-pulse' : ''
            }`}
          >
            {statusMeta.label}
          </span>

          {isHighlighted && (
            <span className="absolute bottom-3 left-3 rounded-full bg-emerald-600/95 px-2.5 py-1 text-[10px] font-semibold leading-none text-white shadow-sm">
              To‘lov uchun tanlangan
            </span>
          )}

          {l.images.length > 0 && (
            <span className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full bg-[#05080f]/72 backdrop-blur-md px-2.5 py-1 font-mono text-[11px] font-medium leading-none tabular-nums text-white">
              <Camera className="h-[13px] w-[13px] text-white/90" aria-hidden="true" />
              {l.images.length}
            </span>
          )}
        </div>
      )}

      {/* Card Body */}
      <div className="p-4 flex-1 flex flex-col gap-3 min-w-0">
        {/* BUY: Clean top row with Status + Type pills (Stitch v3 style) */}
        {isBuy ? (
          <div className="flex items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none ${statusMeta.chipClass} ${
                statusMeta.tone === 'pending' || statusMeta.tone === 'waiting' ? 'wa-status-pulse' : ''
              }`}
            >
              {statusMeta.label}
            </span>
            <span className="wa-indigo-soft inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none">
              <ShoppingBag className="h-[13px] w-[13px] shrink-0" aria-hidden="true" />
              Sotib olish
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[var(--wa-text-muted)]">
            <span className="truncate">{l.listingCode}</span>
            <span className="shrink-0">{formatShortDate(l.createdAt)}</span>
          </div>
        )}

        {/* Title + Price */}
        <div className="flex flex-col gap-1 min-w-0">
          <h3 className="font-display text-[15px] font-bold leading-snug text-[var(--wa-text-primary)] line-clamp-2">
            {isBuy ? l.description || l.title : l.title}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`font-mono text-[17px] font-bold tracking-tight tabular-nums ${
                isBuy
                  ? 'text-[var(--wa-indigo-soft-text)]'
                  : 'text-[var(--wa-accent-soft-text)]'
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

        {/* Actions Footer — Stitch v3 exact 3-slot bar */}
        {hasActions && (
          <div className="mt-auto pt-2 border-t border-[var(--wa-border)] space-y-2">
            {l.status === 'READY_TO_SUBMIT' && (
              <div className="space-y-1.5">
                {isFree && (
                  <div className="flex items-center justify-between gap-2">
                    <WaFreeBadge label="Bepul" />
                    <WebAppHelpButton
                      title={WEBAPP_HELP_COPY.freeListing.title}
                      description={WEBAPP_HELP_COPY.freeListing.description}
                    />
                  </div>
                )}
                <button
                  type="button"
                  disabled={busy || confirmSubmitting}
                  onClick={onConfirmSubmit}
                  className="wa-btn wa-btn-sheen wa-brand-pill w-full inline-flex items-center justify-center gap-1.5 px-3.5 text-[12px] font-semibold shadow-sm hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60"
                >
                  {isFree ? (
                    <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <span className="whitespace-nowrap">
                    {isFree ? 'Bepul tasdiqlash' : 'Tasdiqlab yuborish'}
                  </span>
                </button>
              </div>
            )}

            {(l.status === 'PENDING_PAYMENT' || l.status === 'DRAFT') &&
              (isFree ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onPayFromBalance}
                    className="wa-btn wa-btn-sheen wa-free-badge flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 text-[12px] font-bold hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60"
                  >
                    <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Bepul joylashtirish
                  </button>
                  <WebAppHelpButton
                    title={WEBAPP_HELP_COPY.freeListing.title}
                    description={WEBAPP_HELP_COPY.freeListing.description}
                  />
                </div>
              ) : typeof l.feeUzs === 'number' && balanceUzs >= l.feeUzs ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onPayFromBalance}
                  className="wa-btn wa-brand-pill w-full inline-flex items-center justify-center gap-1.5 px-3.5 text-[12px] font-semibold shadow-sm hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60"
                >
                  <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Balansdan to‘lash ({formatUzs(l.feeUzs)})
                </button>
              ) : (
                <button
                  type="button"
                  disabled={paymentLoading}
                  onClick={onPayOrder}
                  className="wa-btn wa-brand-pill w-full inline-flex items-center justify-center gap-1.5 px-3.5 text-[12px] font-semibold shadow-sm hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:opacity-60"
                >
                  <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
                  To‘lov qilish
                </button>
              ))}

            {(canEdit || l.status === 'ACTIVE' || canCancel) && (
              <div className="flex items-center gap-2">
                <div className="flex-1 grid grid-cols-3 gap-2">
                  {canEdit && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onEdit}
                      className="wa-btn wa-subtle-surface border py-2 px-1.5 text-[12px] font-semibold text-[var(--wa-text-primary)] inline-flex items-center justify-center gap-1 disabled:opacity-60 whitespace-nowrap"
                    >
                      <Pencil className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
                      Tahrir
                    </button>
                  )}
                  {l.status === 'ACTIVE' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onMarkSold}
                      className="wa-btn wa-brand-soft py-2 px-1.5 text-[12px] font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-60 whitespace-nowrap"
                    >
                      <CheckCircle2 className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
                      {isBuy ? 'Yakun' : 'Sotildi'}
                    </button>
                  )}
                  {canCancel && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onCancel}
                      className="wa-btn wa-btn-danger py-2 px-1.5 text-[12px] font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-60 whitespace-nowrap"
                    >
                      <Trash2 className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
                      Bekor
                    </button>
                  )}
                </div>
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
