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
import { getListingTypeToken, WEBAPP_HELP_COPY } from './webapp-tokens.ts';
import { WebAppHelpButton } from './WebAppHelpButton.tsx';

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
    <div className="relative flex-1 min-w-0">
      <Search
        className="pointer-events-none h-4 w-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2"
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label="E’lon qidirish"
        className="wa-input h-11 sm:h-12 w-full rounded-xl pl-10 pr-11 text-sm"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Qidiruvni tozalash"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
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
    <div className="flex items-center gap-2 min-w-0">
      <div className="wa-scroll-fade-x flex-1 min-w-0">
        <div
          role="group"
          aria-label="Kategoriyalar bo‘yicha filtrlash"
          className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar snap-x snap-mandatory pr-8 py-0.5"
        >
          <button
            type="button"
            aria-pressed={isAllActive}
            onClick={() => {
              onSelectFilterType('ALL');
              if (onlyExchange) onToggleExchange();
            }}
            className={`snap-start min-h-[40px] shrink-0 rounded-full px-4 text-[13px] font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
              isAllActive ? 'wa-chip-active shadow-sm' : 'wa-chip'
            }`}
          >
            Barchasi
          </button>

          <button
            type="button"
            aria-pressed={filterType === 'SELL'}
            onClick={() => onSelectFilterType(filterType === 'SELL' ? 'ALL' : 'SELL')}
            className={`snap-start min-h-[40px] shrink-0 inline-flex items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
              filterType === 'SELL' ? 'wa-chip-active shadow-sm' : 'wa-chip'
            }`}
          >
            <Gamepad2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Sotish
          </button>

          <button
            type="button"
            aria-pressed={filterType === 'BUY'}
            onClick={() => onSelectFilterType(filterType === 'BUY' ? 'ALL' : 'BUY')}
            className={`snap-start min-h-[40px] shrink-0 inline-flex items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/45 ${
              filterType === 'BUY' ? 'wa-chip-buy-active shadow-sm' : 'wa-chip'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Sotib olish
          </button>

          <span
            aria-hidden="true"
            className="h-5 w-px shrink-0 bg-slate-200 dark:bg-white/12 mx-0.5"
          />

          <button
            type="button"
            aria-pressed={onlyExchange}
            onClick={onToggleExchange}
            className={`snap-start min-h-[40px] shrink-0 inline-flex items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
              onlyExchange ? 'wa-chip-exchange-active' : 'wa-chip'
            }`}
          >
            <Repeat className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Obmen
          </button>
        </div>
      </div>

      <WebAppHelpButton
        title={WEBAPP_HELP_COPY.marketFilters.title}
        description={WEBAPP_HELP_COPY.marketFilters.description}
      />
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
      <div className="h-6 w-2/5 rounded-lg wa-skeleton" />
      <div className="flex gap-2 pt-2">
        <div className="h-6 w-16 rounded-full wa-skeleton" />
        <div className="h-6 w-16 rounded-full wa-skeleton" />
      </div>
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

  // Stitch v3 Buyer Request Card (clean Indigo accent, zero heavy placeholder box)
  if (isBuy) {
    return (
      <button
        type="button"
        onClick={() => onClick(item)}
        className="wa-card wa-card-interactive group w-full text-left p-4 flex flex-col gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="wa-indigo-pill inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none shadow-sm">
            <ShoppingBag className="h-3 w-3 shrink-0" aria-hidden="true" />
            Sotib olish
          </span>
          {item.teamStrength ? (
            <span className="wa-indigo-soft rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold leading-none tabular-nums">
              {item.teamStrength}+ OVR
            </span>
          ) : (
            <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              {formatShortDate(item.createdAt)}
            </span>
          )}
        </div>

        <p className="text-[14px] leading-relaxed text-slate-900 dark:text-slate-100 line-clamp-3 min-h-[3.75rem]">
          {displayTitle}
        </p>

        <div className="mt-auto flex items-baseline justify-between gap-2 pt-1">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">Budjet:</span>
            <span className="font-mono text-[17px] font-bold tracking-tight tabular-nums text-indigo-700 dark:text-indigo-300 truncate">
              {formatUzs(item.priceUzs)}
            </span>
          </div>
          <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
            {item.listingCode}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-100 dark:border-white/8">
          {item.googleLinked && (
            <span className="wa-indigo-soft inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
              <Check className="h-3 w-3" aria-hidden="true" /> Google
            </span>
          )}
          {item.gameCenterLinked && (
            <span className="wa-indigo-soft inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
              <Check className="h-3 w-3" aria-hidden="true" /> Game Center
            </span>
          )}
          {exchangeBadge && (
            <span className="wa-brand-soft inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
              <Repeat className="h-3 w-3" aria-hidden="true" /> {exchangeBadge}
            </span>
          )}
          {!item.googleLinked && !item.gameCenterLinked && !exchangeBadge && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Erkin talablar · {formatShortDate(item.createdAt)}
            </span>
          )}
        </div>
      </button>
    );
  }

  // Stitch v3 Sell Listing Card (16:10 cover, Emerald badge, crisp monospace price)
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
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/65 via-slate-950/15 to-transparent" />

        {/* Top-left Sell + optional Exchange pills */}
        <div className="absolute top-3 left-3 flex items-center gap-1.5">
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none shadow-sm ${typeMeta.badgeClass}`}>
            <Gamepad2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            Sotish
          </span>
          {exchangeBadge && (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-950/68 backdrop-blur-md px-2.5 py-1 text-[11px] font-semibold leading-none text-white">
              <Repeat className="h-3 w-3 shrink-0" aria-hidden="true" />
              {isExchangeOnly ? 'Faqat obmen' : 'Obmen'}
            </span>
          )}
        </div>

        {/* Bottom-right OVR + Image count */}
        <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
          {item.teamStrength ? (
            <span className="rounded-full bg-slate-950/72 backdrop-blur-md px-2.5 py-0.5 font-mono text-[11px] font-semibold leading-none tabular-nums text-white">
              {item.teamStrength} OVR
            </span>
          ) : null}
          {item.images.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-950/72 backdrop-blur-md px-2 py-0.5 font-mono text-[11px] font-semibold leading-none tabular-nums text-white">
              <Camera className="h-3 w-3 text-white/90" aria-hidden="true" />
              {item.images.length}
            </span>
          )}
        </div>
      </div>

      {/* Card Body */}
      <div className="p-4 flex-1 flex flex-col gap-3 min-w-0">
        <h3 className="font-display text-[15px] font-bold leading-snug text-slate-900 dark:text-slate-50 line-clamp-2 min-h-[2.5rem]">
          {displayTitle}
        </h3>

        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[18px] font-bold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-300">
            {item.exchangeOnly ? 'Faqat obmen' : formatUzs(item.priceUzs)}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
            {item.listingCode}
          </span>
        </div>

        {/* Clean Attribute Tags */}
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-100 dark:border-white/8">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              item.googleLinked
                ? 'wa-indigo-soft'
                : 'wa-subtle-surface text-slate-500 dark:text-slate-400'
            }`}
          >
            {item.googleLinked ? (
              <Check className="h-3 w-3" aria-hidden="true" />
            ) : (
              <X className="h-3 w-3" aria-hidden="true" />
            )}
            Google
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              item.gameCenterLinked
                ? 'wa-brand-soft'
                : 'wa-subtle-surface text-slate-500 dark:text-slate-400'
            }`}
          >
            {item.gameCenterLinked ? (
              <Check className="h-3 w-3" aria-hidden="true" />
            ) : (
              <X className="h-3 w-3" aria-hidden="true" />
            )}
            Game Center
          </span>
          <span className="ml-auto font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
            {formatShortDate(item.createdAt)}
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
      className="wa-nav-surface fixed bottom-0 inset-x-0 z-30 backdrop-blur-xl pb-[max(env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px))] md:hidden"
    >
      <div className={`grid ${gridColsClass} h-16 max-w-lg mx-auto px-2 items-center gap-1`}>
        {items.map(({ key, label, Icon, badgeCount }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelect(key)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center min-h-[48px] gap-0.5 rounded-xl px-1 py-1.5 text-[11px] whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/45 ${
                active
                  ? 'wa-nav-active wa-nav-active-icon font-semibold'
                  : 'wa-nav-inactive font-medium hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span className={`relative inline-flex items-center justify-center ${active ? 'wa-nav-active-pop' : ''}`}>
                <Icon className="h-[20px] w-[20px]" strokeWidth={active ? 2.35 : 1.85} />
                {typeof badgeCount === 'number' && badgeCount > 0 && (
                  <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-[9px] font-mono font-bold leading-none text-white flex items-center justify-center tabular-nums shadow-sm">
                    {badgeCount > 9 ? '9+' : badgeCount}
                  </span>
                )}
              </span>
              <span className="leading-none tracking-tight">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
