import {
  Camera,
  Check,
  Gamepad2,
  Repeat,
  Search,
  ShoppingBag,
  X,
  type LucideIcon,
} from 'lucide-react';
import { ImageWithFallback } from '../ui.tsx';
import { getExchangeBadgeLabel } from '../../lib/exchange.ts';
import { formatShortDate, formatUzs } from '../../lib/format.ts';
import { getListingTypeToken } from './webapp-tokens.ts';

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
  placeholder = 'O‘yinchi, OVR yoki kod...',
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
    <div
      role="group"
      aria-label="Kategoriyalar bo‘yicha filtrlash"
      className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar pb-0.5"
    >
      <button
        type="button"
        aria-pressed={isAllActive}
        onClick={() => {
          onSelectFilterType('ALL');
          if (onlyExchange) onToggleExchange();
        }}
        className={`shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
          isAllActive ? 'wa-chip-active shadow-sm' : 'wa-chip'
        }`}
      >
        Barchasi
      </button>

      <button
        type="button"
        aria-pressed={filterType === 'SELL'}
        onClick={() => onSelectFilterType(filterType === 'SELL' ? 'ALL' : 'SELL')}
        className={`shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
          filterType === 'SELL' ? 'wa-chip-active shadow-sm' : 'wa-chip'
        }`}
      >
        Sotish
      </button>

      <button
        type="button"
        aria-pressed={filterType === 'BUY'}
        onClick={() => onSelectFilterType(filterType === 'BUY' ? 'ALL' : 'BUY')}
        className={`shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/45 ${
          filterType === 'BUY' ? 'wa-chip-buy-active shadow-sm' : 'wa-chip'
        }`}
      >
        Sotib olish
      </button>

      <button
        type="button"
        aria-pressed={onlyExchange}
        onClick={onToggleExchange}
        className={`shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
          onlyExchange ? 'wa-chip-active shadow-sm' : 'wa-chip'
        }`}
      >
        Obmen
      </button>
    </div>
  );
}

/**
 * Stitch v3 Shimmer Skeleton card for Bozor feed loading states.
 */
export function MarketplaceCardSkeleton() {
  return (
    <div className="wa-card overflow-hidden p-4 flex flex-col gap-3" aria-hidden="true">
      <div className="w-full aspect-[16/10] rounded-xl wa-skeleton" />
      <div className="h-5 w-3/4 rounded-lg wa-skeleton" />
      <div className="h-6 w-1/3 rounded-lg wa-skeleton" />
    </div>
  );
}

interface MarketplaceListingCardProps {
  item: MarketplaceCardListing;
  onClick: (item: MarketplaceCardListing) => void;
}

export function MarketplaceListingCard({ item, onClick }: MarketplaceListingCardProps) {
  const typeMeta = getListingTypeToken(item.type);
  const isBuy = typeMeta.isBuy;
  const hasImages = !isBuy && item.images.length > 0;
  const displayTitle = isBuy ? item.description || item.title : item.title;
  const exchangeBadge = getExchangeBadgeLabel(item, item.type);
  const isExchangeOnly = !isBuy && item.exchangeOnly;

  // Stitch v3 Buyer Request Card (Indigo accent, clean card without cover box)
  if (isBuy) {
    return (
      <button
        type="button"
        onClick={() => onClick(item)}
        className="wa-card wa-card-interactive group w-full text-left p-4 flex flex-col gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="wa-indigo-pill inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none shadow-sm">
            <ShoppingBag className="h-[13px] w-[13px] shrink-0" aria-hidden="true" />
            Sotib olish
          </span>
          {item.teamStrength ? (
            <span className="wa-indigo-soft rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold leading-none tabular-nums">
              {item.teamStrength}+ OVR
            </span>
          ) : (
            <span className="font-mono text-[11px] text-[var(--wa-text-muted)] tabular-nums">
              {formatShortDate(item.createdAt)}
            </span>
          )}
        </div>

        <p className="text-[14px] leading-relaxed text-[var(--wa-text-primary)] line-clamp-3">
          {displayTitle}
        </p>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="text-[12px] text-[var(--wa-text-muted)] shrink-0">Budjet:</span>
            <span className="font-mono text-[17px] font-bold tracking-tight tabular-nums text-[var(--wa-indigo-soft-text)] truncate">
              {formatUzs(item.priceUzs)}
            </span>
          </div>
          <span className="font-mono text-[11px] text-[var(--wa-text-muted)] tabular-nums shrink-0">
            {item.listingCode}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--wa-border)]">
          {item.googleLinked && (
            <span className="wa-indigo-soft inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold">
              Google
            </span>
          )}
          {item.gameCenterLinked && (
            <span className="wa-indigo-soft inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold">
              Game Center
            </span>
          )}
          {exchangeBadge && (
            <span className="wa-brand-soft inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold">
              <Repeat className="h-3 w-3" aria-hidden="true" /> {exchangeBadge}
            </span>
          )}
          {!item.googleLinked && !item.gameCenterLinked && !exchangeBadge && (
            <span className="text-[11px] text-[var(--wa-text-muted)]">
              Erkin talablar · {formatShortDate(item.createdAt)}
            </span>
          )}
        </div>
      </button>
    );
  }

  // Stitch v3 Sell Listing Card (16:10 cover, Emerald badge, monospace price)
  return (
    <button
      type="button"
      onClick={() => onClick(item)}
      className="wa-card wa-card-interactive group w-full text-left overflow-hidden flex flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
    >
      <div className={`relative aspect-[16/10] w-full overflow-hidden shrink-0 ${typeMeta.placeholderClass}`}>
        <ImageWithFallback
          src={hasImages ? item.images[0]! : ''}
          alt={item.title}
          className="wa-cover-img h-full w-full object-cover"
        />

        {/* Top-left Sell + optional Exchange pills */}
        <div className="absolute top-3 left-3 flex items-center gap-1.5">
          <span className="wa-brand-pill inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none shadow-sm">
            <Gamepad2 className="h-[13px] w-[13px] shrink-0" aria-hidden="true" />
            Sotish
          </span>
          {exchangeBadge && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#05080f]/68 backdrop-blur-md px-2.5 py-1 text-[11px] font-semibold leading-none text-white">
              <Repeat className="h-[13px] w-[13px] shrink-0" aria-hidden="true" />
              {isExchangeOnly ? 'Faqat obmen' : 'Obmen'}
            </span>
          )}
        </div>

        {/* Bottom-right OVR + Photo count */}
        <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
          {item.teamStrength ? (
            <span className="rounded-full bg-[#05080f]/72 backdrop-blur-md px-2 py-0.5 font-mono text-[11px] font-medium leading-none tabular-nums text-white">
              {item.teamStrength} OVR
            </span>
          ) : null}
          {item.images.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#05080f]/72 backdrop-blur-md px-2 py-0.5 font-mono text-[11px] font-medium leading-none tabular-nums text-white">
              <Camera className="h-3 w-3 text-white/90" aria-hidden="true" />
              {item.images.length}
            </span>
          )}
        </div>
      </div>

      {/* Card Body */}
      <div className="p-4 flex flex-col gap-3 min-w-0">
        <h3 className="font-display text-[15px] font-bold leading-snug text-[var(--wa-text-primary)] line-clamp-2">
          {displayTitle}
        </h3>

        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[18px] font-bold tracking-tight tabular-nums text-[var(--wa-accent-soft-text)]">
            {item.exchangeOnly ? 'Faqat obmen' : formatUzs(item.priceUzs)}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[var(--wa-text-muted)] shrink-0">
            {item.listingCode}
          </span>
        </div>

        {/* Clean Attribute Tags */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--wa-border)]">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              item.googleLinked
                ? 'wa-indigo-soft'
                : 'wa-subtle-surface text-[var(--wa-text-muted)]'
            }`}
          >
            {item.googleLinked && <Check className="h-[13px] w-[13px]" aria-hidden="true" />}
            {item.googleLinked ? 'Google' : 'Google yo‘q'}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              item.gameCenterLinked
                ? 'wa-brand-soft'
                : 'wa-subtle-surface text-[var(--wa-text-muted)]'
            }`}
          >
            {item.gameCenterLinked && <Check className="h-[13px] w-[13px]" aria-hidden="true" />}
            {item.gameCenterLinked ? 'Game Center' : 'Game Center yo‘q'}
          </span>
        </div>
      </div>
    </button>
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
      className="wa-glass fixed bottom-0 inset-x-0 z-30 border-t border-[var(--wa-border)] pb-[max(env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px))]"
    >
      <div className={`max-w-md mx-auto grid ${gridColsClass} h-16 items-center px-2`}>
        {items.map(({ key, label, Icon, badgeCount }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelect(key)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/45 ${
                active
                  ? 'wa-brand-soft font-semibold'
                  : 'text-[var(--wa-text-muted)] font-medium hover:text-[var(--wa-text-primary)]'
              }`}
            >
              <span className={`relative inline-flex items-center justify-center ${active ? 'wa-nav-active-pop' : ''}`}>
                <Icon className="h-[21px] w-[21px]" strokeWidth={active ? 2.2 : 1.8} />
                {typeof badgeCount === 'number' && badgeCount > 0 && (
                  <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-[9px] font-mono font-bold leading-none text-white flex items-center justify-center tabular-nums shadow-sm">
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
