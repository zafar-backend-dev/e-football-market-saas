import {
  Camera,
  Check,
  Gamepad2,
  MessageCircle,
  PlusCircle,
  Repeat,
  Search,
  ShieldCheck,
  ShoppingBag,
  X,
  type LucideIcon,
} from 'lucide-react';
import { ImageWithFallback } from '../ui.tsx';
import { getExchangeBadgeLabel } from '../../lib/exchange.ts';
import { formatUzs } from '../../lib/format.ts';
import { getListingTypeToken, WEBAPP_HELP_COPY } from './webapp-tokens.ts';
import { WebAppHelpButton } from './WebAppHelpButton.tsx';
import { WaButton, WaCard, WaChip, WaStatusPill } from './wa-primitives.tsx';

export type MarketplaceTabKey = 'home' | 'add' | 'mine' | 'balance' | 'admins' | 'prices' | 'payment';
export type MarketplaceFilterType = 'ALL' | 'SELL' | 'BUY';

export interface MarketplaceCardListing {
  id: number;
  listingCode: string;
  type: 'SELL' | 'BUY' | string;
  title: string;
  priceUzs: number;
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
  googleLinked: boolean;
  gameCenterLinked: boolean;
  teamStrength?: number | null;
  description: string;
  ownerUsername?: string | null;
  status: string;
  createdAt: string;
  images: string[];
}

interface MarketplaceSearchProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}

export function MarketplaceSearch({
  value,
  onChange,
  placeholder = 'O‘yinchi ID yoki kod...',
}: MarketplaceSearchProps) {
  return (
    <div className="relative flex-1 min-w-0 flex items-center">
      <Search
        className="pointer-events-none h-[18px] w-[18px] text-[var(--wa-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label="E’lon qidirish"
        className="wa-search-input h-11 w-full rounded-xl pl-10 pr-10 text-[14px]"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Qidiruvni tozalash"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--wa-text-muted)] transition-colors hover:bg-slate-200/70 hover:text-[var(--wa-text-primary)] dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

interface MarketplaceCategoryFilterProps {
  filterType: MarketplaceFilterType;
  onlyExchange: boolean;
  onSelectFilterType: (next: MarketplaceFilterType) => void;
  onToggleExchange: () => void;
}

export function MarketplaceCategoryFilter({
  filterType,
  onlyExchange,
  onSelectFilterType,
  onToggleExchange,
}: MarketplaceCategoryFilterProps) {
  const isAllActive = filterType === 'ALL' && !onlyExchange;

  return (
    <div className="wa-scroll-fade-x">
      <div
        role="group"
        aria-label="Kategoriyalar bo‘yicha filtrlash"
        className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 pr-5"
      >
        <button
          type="button"
          aria-pressed={isAllActive}
          onClick={() => {
            onSelectFilterType('ALL');
            if (onlyExchange) onToggleExchange();
          }}
          className={`shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
            isAllActive ? 'wa-chip-active shadow-xs' : 'wa-chip'
          }`}
        >
          Barchasi
        </button>

        <button
          type="button"
          aria-pressed={filterType === 'SELL'}
          onClick={() => onSelectFilterType(filterType === 'SELL' ? 'ALL' : 'SELL')}
          className={`shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
            filterType === 'SELL' ? 'wa-chip-active shadow-xs' : 'wa-chip'
          }`}
        >
          Sotish
        </button>

        <button
          type="button"
          aria-pressed={filterType === 'BUY'}
          onClick={() => onSelectFilterType(filterType === 'BUY' ? 'ALL' : 'BUY')}
          className={`shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/45 ${
            filterType === 'BUY' ? 'wa-chip-buy-active shadow-xs' : 'wa-chip'
          }`}
        >
          Sotib olish
        </button>

        <button
          type="button"
          aria-pressed={onlyExchange}
          onClick={onToggleExchange}
          className={`shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
            onlyExchange ? 'wa-chip-active shadow-xs' : 'wa-chip'
          }`}
        >
          Obmen
        </button>
      </div>
    </div>
  );
}

/**
 * Stitch v3 Shimmer Skeleton card for Bozor feed loading states.
 */
export function MarketplaceCardSkeleton() {
  return (
    <WaCard className="p-5 flex flex-col gap-4" aria-hidden="true">
      <div className="flex items-center justify-between gap-2">
        <div className="h-6 w-24 rounded-full wa-skeleton" />
        <div className="h-6 w-28 rounded-full wa-skeleton" />
      </div>
      <div className="h-6 w-4/5 rounded-lg wa-skeleton" />
      <div className="h-14 w-full rounded-[16px] wa-skeleton" />
      <div className="flex items-center gap-2">
        <div className="h-6 w-20 rounded-full wa-skeleton" />
        <div className="h-6 w-24 rounded-full wa-skeleton" />
      </div>
      <div className="h-[46px] w-full rounded-[16px] wa-skeleton" />
      <div className="h-[46px] w-full rounded-[16px] wa-skeleton" />
    </WaCard>
  );
}

interface MarketplaceListingCardProps {
  item: MarketplaceCardListing;
  sellerUrl: string;
  garantUrl: string;
  onClick: (item: MarketplaceCardListing) => void;
  onOpenExternal: (url: string) => void;
  onContactGarantFallback: () => void;
  onCreateListing: () => void;
  onCopyCode?: (code: string) => void;
}

/**
 * Telegram Mini App mobil e’lon kartasi — «Zafar Bot — Bozor» (Stitch, Light & Dark):
 * - Sotib olish (BUY): rasmsiz toza tartib, indigo pill, nusxalanadigan ID,
 *   sarlavha, ajratilgan narx qutisi («Narx:»), «PLATFORMA» bo‘limi, «Ayirboshlash mumkin»,
 *   tugmalar tartibi: Sotib oluvchiga yozish -> E’lon berish -> Garant bilan bog‘lanish + «?».
 * - Sotish (SELL): 16:10 rasm + 1/N hisoblagich, emerald pill, nusxalanadigan ID,
 *   sarlavha, ajratilgan narx qutisi («Narx:»), chiplar («Obmen mumkin»),
 *   tugmalar: Sotuvchiga yozish | Garantga yozish, pastda E’lon berish + «?».
 */
export function MarketplaceListingCard({
  item,
  sellerUrl,
  garantUrl,
  onClick,
  onOpenExternal,
  onContactGarantFallback,
  onCreateListing,
  onCopyCode,
}: MarketplaceListingCardProps) {
  const typeMeta = getListingTypeToken(item.type);
  const isBuy = typeMeta.isBuy;
  const hasImages = !isBuy && item.images.length > 0;
  const displayTitle = isBuy ? item.description || item.title : item.title;
  const exchangeBadge = getExchangeBadgeLabel(item, item.type);

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    e.stopPropagation();
    if (!url) {
      e.preventDefault();
      onContactGarantFallback();
      return;
    }
    e.preventDefault();
    onOpenExternal(url);
  };

  const handleCopyId = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (onCopyCode) {
      onCopyCode(item.listingCode);
      return;
    }
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(item.listingCode).catch(() => {});
    }
  };

  const priceDisplay = !isBuy && item.exchangeOnly ? 'Faqat obmen' : formatUzs(item.priceUzs);

  const metaRow = (
    <div className="flex items-center justify-between gap-2">
      <WaStatusPill tone={isBuy ? 'buy' : 'sell'} className="px-3 py-1.5 text-[12px]">
        {isBuy ? (
          <ShoppingBag className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
        ) : (
          <Gamepad2 className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
        )}
        {typeMeta.label}
      </WaStatusPill>

      <div className="flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          onClick={handleCopyId}
          aria-label={`E’lon kodini nusxalash: ${item.listingCode}`}
          className="wa-card-press rounded-full wa-subtle-surface border px-3 py-1 font-mono text-[11.5px] font-medium tabular-nums text-[var(--wa-text-secondary)] truncate transition-colors hover:border-[var(--wa-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wa-accent)]"
        >
          {item.listingCode}
        </button>
        <WebAppHelpButton
          title={WEBAPP_HELP_COPY.cardTypeCode.title}
          description={WEBAPP_HELP_COPY.cardTypeCode.description}
        />
      </div>
    </div>
  );

  const priceBox = (
    <div className="wa-price-box px-4 py-3 flex items-baseline justify-between gap-2">
      <span className="text-[13.5px] font-medium text-[var(--wa-text-secondary)] shrink-0">
        Narx:
      </span>
      <span className="font-display text-[24px] font-bold leading-tight tracking-tight tabular-nums text-[var(--wa-accent)] text-right truncate">
        {priceDisplay}
      </span>
    </div>
  );

  if (isBuy) {
    return (
      <WaCard className="p-5 flex flex-col gap-4 hover:-translate-y-0.5">
        {metaRow}

        <button
          type="button"
          onClick={() => onClick(item)}
          className="flex flex-col gap-3 text-left rounded-[16px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wa-accent)]"
        >
          <h3 className="font-display text-[21px] font-bold leading-snug tracking-tight text-[var(--wa-text-primary)] line-clamp-2 text-balance">
            {displayTitle}
          </h3>
          {priceBox}
        </button>

        <div className="flex flex-col gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--wa-text-secondary)]">
            Platforma
          </span>

          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <WaChip tone={item.googleLinked ? 'indigo' : 'muted'} className="px-3 py-1.5 text-[12px]">
                {item.googleLinked && <Check className="h-[13px] w-[13px]" aria-hidden="true" />}
                {item.googleLinked ? 'Google' : 'Google yo‘q'}
              </WaChip>
              <WaChip tone={item.gameCenterLinked ? 'indigo' : 'muted'} className="px-3 py-1.5 text-[12px]">
                {item.gameCenterLinked && <Check className="h-[13px] w-[13px]" aria-hidden="true" />}
                {item.gameCenterLinked ? 'Game Center' : 'GC yo‘q'}
              </WaChip>
            </div>
            <WebAppHelpButton
              title={WEBAPP_HELP_COPY.cardAttributes.title}
              description={WEBAPP_HELP_COPY.cardAttributes.description}
            />
          </div>

          {exchangeBadge && (
            <div className="pt-0.5">
              <WaChip tone="emerald" className="px-3 py-1.5 text-[12px]">
                <Repeat className="h-[13px] w-[13px] wa-anim-nudge" aria-hidden="true" />
                Ayirboshlash mumkin
              </WaChip>
            </div>
          )}
        </div>

        <footer className="flex flex-col gap-2 pt-1">
          {sellerUrl ? (
            <WaButton
              variant="primary"
              href={sellerUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => handleLinkClick(e, sellerUrl)}
              className="w-full min-w-0 whitespace-nowrap wa-anim-shimmer"
            >
              <MessageCircle className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Sotib oluvchiga yozish</span>
            </WaButton>
          ) : (
            <WaButton
              variant="primary"
              onClick={() => onClick(item)}
              className="w-full min-w-0 whitespace-nowrap wa-anim-shimmer"
            >
              <MessageCircle className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Sotib oluvchiga yozish</span>
            </WaButton>
          )}

          <WaButton
            variant="softFull"
            onClick={onCreateListing}
            className="w-full min-w-0 whitespace-nowrap"
          >
            <PlusCircle className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">E’lon berish</span>
          </WaButton>

          <div className="flex items-center gap-2">
            {garantUrl ? (
              <WaButton
                variant="outline"
                href={garantUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => handleLinkClick(e, garantUrl)}
                className="flex-1 min-w-0 px-2.5 text-[13px] whitespace-nowrap"
              >
                <ShieldCheck className="h-[17px] w-[17px] shrink-0" aria-hidden="true" />
                <span className="truncate">Garant bilan bog‘lanish</span>
              </WaButton>
            ) : (
              <WaButton
                variant="outline"
                onClick={onContactGarantFallback}
                className="flex-1 min-w-0 px-2.5 text-[13px] whitespace-nowrap"
              >
                <ShieldCheck className="h-[17px] w-[17px] shrink-0" aria-hidden="true" />
                <span className="truncate">Garant bilan bog‘lanish</span>
              </WaButton>
            )}
            <WebAppHelpButton
              title={WEBAPP_HELP_COPY.buyCardActions.title}
              description={WEBAPP_HELP_COPY.buyCardActions.description}
              className="h-11 w-11 bg-[var(--wa-card)]"
            />
          </div>
        </footer>
      </WaCard>
    );
  }

  return (
    <WaCard className="p-5 flex flex-col gap-4 hover:-translate-y-0.5">
      {/* 1. Cover rasm 16:10 (rasm yo‘q bo‘lsa toza placeholder) */}
      <button
        type="button"
        onClick={() => onClick(item)}
        aria-label={`${displayTitle} tafsilotini ochish`}
        className={`wa-card-press relative aspect-[16/10] w-full overflow-hidden rounded-[16px] border border-[var(--wa-border)] shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wa-accent)] ${typeMeta.placeholderClass}`}
      >
        {hasImages ? (
          <ImageWithFallback
            src={item.images[0]!}
            alt={item.title}
            className="wa-cover-img h-full w-full object-cover"
          />
        ) : (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2 px-4 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl wa-placeholder-sell-icon">
              <Gamepad2 className="h-6 w-6" aria-hidden="true" />
            </span>
            <span className="text-[12px] font-semibold wa-placeholder-sell-text">
              Rasm yuklanmagan
            </span>
          </div>
        )}

        {(item.teamStrength || item.images.length > 0) && (
          <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
            {item.teamStrength ? (
              <span className="rounded-full bg-[#181d1a]/85 dark:bg-[#313633]/90 backdrop-blur-sm px-2.5 py-1 font-mono text-[11px] font-medium leading-none tabular-nums text-[#edf2ed] shadow-sm">
                {item.teamStrength} OVR
              </span>
            ) : null}
            {item.images.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#181d1a]/85 dark:bg-[#313633]/90 backdrop-blur-sm px-2.5 py-1 font-mono text-[11px] font-medium leading-none tabular-nums text-[#edf2ed] shadow-sm">
                <Camera className="h-3 w-3 opacity-90" aria-hidden="true" />
                1 / {item.images.length}
              </span>
            )}
          </div>
        )}
      </button>

      {/* 2. Tur belgisi va nusxalanadigan ID */}
      {metaRow}

      {/* 3. Sarlavha va ajratilgan Narx qutisi */}
      <button
        type="button"
        onClick={() => onClick(item)}
        className="flex flex-col gap-3 text-left rounded-[16px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wa-accent)]"
      >
        <h3 className="font-display text-[17.5px] font-bold leading-snug tracking-tight text-[var(--wa-text-primary)] line-clamp-2 text-balance">
          {displayTitle}
        </h3>
        {priceBox}
      </button>

      {/* 4. Platforma va Obmen chiplari + «?» */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <WaChip tone={item.googleLinked ? 'default' : 'muted'} className="px-3 py-1.5 text-[12px]">
            {item.googleLinked && <Check className="h-[13px] w-[13px] text-[var(--wa-accent)]" aria-hidden="true" />}
            {item.googleLinked ? 'Google' : 'Google yo‘q'}
          </WaChip>
          <WaChip tone={item.gameCenterLinked ? 'default' : 'muted'} className="px-3 py-1.5 text-[12px]">
            {item.gameCenterLinked && <Check className="h-[13px] w-[13px] text-[var(--wa-accent)]" aria-hidden="true" />}
            {item.gameCenterLinked ? 'Game Center' : 'GC yo‘q'}
          </WaChip>
          {exchangeBadge && (
            <WaChip tone="emerald" className="px-3 py-1.5 text-[12px]">
              <Repeat className="h-[13px] w-[13px] wa-anim-nudge" aria-hidden="true" />
              {exchangeBadge}
            </WaChip>
          )}
        </div>
        <WebAppHelpButton
          title={WEBAPP_HELP_COPY.cardAttributes.title}
          description={WEBAPP_HELP_COPY.cardAttributes.description}
        />
      </div>

      {/* 5. Sotish kartasi tugmalari (o‘zgarmagan 3-tugmali tartib) */}
      <footer className="flex flex-col gap-2 pt-1">
        <div className="grid grid-cols-2 gap-2">
          {sellerUrl ? (
            <WaButton
              variant="primary"
              href={sellerUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => handleLinkClick(e, sellerUrl)}
              className="w-full min-w-0 px-2.5 text-[12.5px] wa-anim-shimmer"
            >
              <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Sotuvchiga yozish</span>
            </WaButton>
          ) : (
            <WaButton
              variant="primary"
              onClick={() => onClick(item)}
              className="w-full min-w-0 px-2.5 text-[12.5px] wa-anim-shimmer"
            >
              <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Sotuvchiga yozish</span>
            </WaButton>
          )}

          {garantUrl ? (
            <WaButton
              variant="outline"
              href={garantUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => handleLinkClick(e, garantUrl)}
              className="w-full min-w-0 px-2.5 text-[12.5px]"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Garantga yozish</span>
            </WaButton>
          ) : (
            <WaButton
              variant="outline"
              onClick={onContactGarantFallback}
              className="w-full min-w-0 px-2.5 text-[12.5px]"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Garantga yozish</span>
            </WaButton>
          )}
        </div>

        <div className="flex items-center gap-2">
          <WaButton
            variant="softFull"
            onClick={onCreateListing}
            className="flex-1 min-w-0"
          >
            <PlusCircle className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
            <span>E’lon berish</span>
          </WaButton>
          <WebAppHelpButton
            title={WEBAPP_HELP_COPY.cardActions.title}
            description={WEBAPP_HELP_COPY.cardActions.description}
            className="h-11 w-11 bg-[var(--wa-card)]"
          />
        </div>
      </footer>
    </WaCard>
  );
}

export interface BottomNavItem {
  key: Exclude<MarketplaceTabKey, 'payment'>;
  label: string;
  Icon: LucideIcon;
  badgeCount?: number;
}

interface MarketplaceBottomNavigationProps {
  items: BottomNavItem[];
  activeTab: MarketplaceTabKey;
  onSelect: (tab: Exclude<MarketplaceTabKey, 'payment'>) => void;
}

export function MarketplaceBottomNavigation({
  items,
  activeTab,
  onSelect,
}: MarketplaceBottomNavigationProps) {
  const gridColsClass = items.length === 4 ? 'grid-cols-4' : items.length === 5 ? 'grid-cols-5' : 'grid-cols-6';

  return (
    <nav
      aria-label="Asosiy navigatsiya"
      className="fixed bottom-0 inset-x-0 z-30 bg-[var(--wa-nav-bg)] border-t border-[var(--wa-nav-border)] pb-[max(env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px))]"
    >
      <div className={`max-w-md mx-auto grid ${gridColsClass} items-end gap-1 px-2.5 py-2`}>
        {items.map(({ key, label, Icon, badgeCount }) => {
          const active = activeTab === key;
          const isCenterAdd = key === 'add';

          if (isCenterAdd) {
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelect(key)}
                aria-label="E’lon berish"
                title="E’lon berish"
                aria-current={active ? 'page' : undefined}
                className="group relative flex flex-col items-center justify-end gap-1 pt-0 pb-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wa-accent)] rounded-[16px]"
              >
                <span className="wa-brand-pill wa-btn-sheen -mt-6 flex h-12 w-12 items-center justify-center rounded-full border-4 border-[var(--wa-nav-bg)] shadow-[0_8px_20px_-6px_rgba(0,93,66,0.5)] dark:shadow-[0_8px_20px_-6px_rgba(123,216,177,0.4)] transition-transform duration-150 group-hover:scale-105 group-active:scale-95">
                  <Icon className="h-[24px] w-[24px]" strokeWidth={2.5} aria-hidden="true" />
                </span>
                <span className="text-[11px] font-semibold leading-tight text-[var(--wa-accent)]">
                  {label}
                </span>
              </button>
            );
          }

          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelect(key)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-2 rounded-[16px] transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--wa-accent)] ${
                active
                  ? 'wa-brand-soft font-semibold'
                  : 'text-[var(--wa-nav-inactive)] font-medium hover:bg-[var(--wa-surface-subtle)]'
              }`}
            >
              <span className={`relative inline-flex items-center justify-center ${active ? 'wa-nav-active-pop' : ''}`}>
                <Icon className="h-[20px] w-[20px]" strokeWidth={active ? 2.2 : 1.8} />
                {typeof badgeCount === 'number' && badgeCount > 0 && (
                  <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full wa-brand-pill text-[9px] font-mono font-bold leading-none flex items-center justify-center tabular-nums shadow-sm">
                    {badgeCount > 9 ? '9+' : badgeCount}
                  </span>
                )}
              </span>
              <span className="text-[11px] leading-tight">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
