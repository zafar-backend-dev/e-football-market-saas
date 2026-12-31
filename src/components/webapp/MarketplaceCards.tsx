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
  placeholder = 'eFootball akkaunt qidirish...',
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
        className="wa-input h-11 sm:h-12 w-full rounded-2xl pl-10 pr-11 text-sm"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Qidiruvni tozalash"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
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
            className={`snap-start min-h-[40px] sm:min-h-[42px] shrink-0 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
              isAllActive ? 'wa-chip-active shadow-sm shadow-emerald-600/20' : 'wa-chip'
            }`}
          >
            Barchasi
          </button>

          <button
            type="button"
            aria-pressed={filterType === 'SELL'}
            onClick={() => onSelectFilterType(filterType === 'SELL' ? 'ALL' : 'SELL')}
            className={`snap-start min-h-[40px] sm:min-h-[42px] shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
              filterType === 'SELL' ? 'wa-chip-active shadow-sm shadow-emerald-600/20' : 'wa-chip'
            }`}
          >
            <Gamepad2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Sotish
          </button>

          <button
            type="button"
            aria-pressed={filterType === 'BUY'}
            onClick={() => onSelectFilterType(filterType === 'BUY' ? 'ALL' : 'BUY')}
            className={`snap-start min-h-[40px] sm:min-h-[42px] shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/45 ${
              filterType === 'BUY' ? 'wa-chip-buy-active shadow-sm shadow-blue-600/20' : 'wa-chip'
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
            className={`snap-start min-h-[40px] sm:min-h-[42px] shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
              onlyExchange ? 'wa-chip-exchange-active' : 'wa-chip'
            }`}
          >
            <Repeat className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Obmen bor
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

  return (
    <button
      type="button"
      onClick={() => onClick(item)}
      className="wa-card wa-card-interactive wa-animate-in group w-full text-left overflow-hidden flex flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
    >
      {/* Media Area: 16:10 for SELL cards; compact token-styled placeholder for BUY cards */}
      <div
        className={`relative w-full overflow-hidden shrink-0 ${
          isBuy ? `h-28 sm:h-32 ${typeMeta.placeholderClass}` : `aspect-[16/10] ${typeMeta.placeholderClass}`
        }`}
      >
        {isBuy ? (
          <div className="relative h-full w-full flex flex-col items-center justify-center gap-1.5 px-4 py-3 text-center">
            <div className="wa-placeholder-buy-icon flex h-10 w-10 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105">
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="wa-placeholder-buy-text font-display text-xs font-semibold">
              Akkaunt sotib olinadi
            </p>
            {item.teamStrength ? (
              <p className="wa-placeholder-buy-subtext font-mono text-[11px] font-medium tabular-nums">
                OVR ≥ {item.teamStrength}
              </p>
            ) : null}
          </div>
        ) : (
          <>
            <ImageWithFallback
              src={hasImages ? item.images[0]! : ''}
              alt={item.title}
              className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.035]"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/60 via-slate-950/15 to-transparent" />
          </>
        )}

        {/* Theme-aware Type Badge (--wa-type-*) */}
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

        {/* OVR quiet tag on SELL media */}
        {!isBuy && item.teamStrength ? (
          <span className="absolute top-2.5 right-2.5 rounded-full bg-slate-950/70 backdrop-blur-md px-2 py-1 font-mono text-[10px] font-semibold leading-none tabular-nums text-white">
            OVR {item.teamStrength}
          </span>
        ) : null}

        {/* Real Image Count */}
        {!isBuy && item.images.length > 0 && (
          <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-slate-950/72 backdrop-blur-md px-2 py-1 font-mono text-[10px] font-semibold leading-none tabular-nums text-white">
            <Camera className="h-3 w-3 text-white/90" aria-hidden="true" />
            {item.images.length}
          </span>
        )}
      </div>

      {/* Card Body */}
      <div className="p-3.5 sm:p-4 flex-1 flex flex-col gap-2.5 min-w-0">
        <h3 className="font-display text-sm sm:text-[15px] font-semibold leading-snug text-slate-900 dark:text-slate-50 line-clamp-2 min-h-[2.5rem]">
          {displayTitle}
        </h3>

        <p className="font-mono text-base sm:text-lg font-extrabold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
          {isBuy
            ? `Budjet: ${formatUzs(item.priceUzs)}`
            : item.exchangeOnly
              ? 'Faqat obmen'
              : formatUzs(item.priceUzs)}
        </p>

        {/* Clean Account Attributes */}
        <div className="flex flex-wrap items-center gap-1.5">
          {isBuy ? (
            <>
              {item.googleLinked && (
                <span className="inline-flex items-center gap-1 rounded-md bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                  <Check className="h-3 w-3" aria-hidden="true" /> Google
                </span>
              )}
              {item.gameCenterLinked && (
                <span className="inline-flex items-center gap-1 rounded-md bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                  <Check className="h-3 w-3" aria-hidden="true" /> GC
                </span>
              )}
              {exchangeBadge && (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <Repeat className="h-3 w-3" aria-hidden="true" /> {exchangeBadge}
                </span>
              )}
              {!item.googleLinked && !item.gameCenterLinked && !exchangeBadge && (
                <span className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                  Erkin talablar
                </span>
              )}
            </>
          ) : (
            <>
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                  item.googleLinked
                    ? 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-500 dark:bg-[#172338] dark:text-[#64748B]'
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
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                  item.gameCenterLinked
                    ? 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-500 dark:bg-[#172338] dark:text-[#64748B]'
                }`}
              >
                {item.gameCenterLinked ? (
                  <Check className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <X className="h-3 w-3" aria-hidden="true" />
                )}
                GC
              </span>
              {exchangeBadge && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                    isExchangeOnly
                      ? 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : 'bg-blue-500/10 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                  }`}
                >
                  <Repeat className="h-3 w-3" aria-hidden="true" /> {exchangeBadge}
                </span>
              )}
            </>
          )}
        </div>

        {/* Metadata Footer (quiet unboxed text) */}
        <div className="mt-auto pt-2.5 border-t border-slate-100 dark:border-[#1E293B] flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-[#64748B]">
          <span className="font-mono tabular-nums truncate">{item.listingCode}</span>
          <span className="whitespace-nowrap shrink-0 tabular-nums">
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
  return (
    <nav
      aria-label="Asosiy navigatsiya"
      className="wa-nav-surface fixed bottom-0 inset-x-0 z-30 backdrop-blur-xl pb-[max(env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px))] md:hidden"
    >
      <div className="grid grid-cols-6 h-16 max-w-2xl mx-auto px-1">
        {items.map(({ key, label, Icon, badgeCount }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelect(key)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center min-h-[44px] gap-0.5 text-[10px] whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/45 ${
                active ? 'wa-nav-active font-bold' : 'wa-nav-inactive font-medium hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="wa-nav-indicator absolute top-0 left-1/2 -translate-x-1/2 h-[3px] w-7 rounded-b-full"
                />
              )}
              <span
                className={`relative flex h-7 w-10 items-center justify-center rounded-xl transition-colors ${
                  active ? 'wa-nav-active-icon' : ''
                }`}
              >
                <Icon className="h-[19px] w-[19px]" strokeWidth={active ? 2.35 : 1.9} />
                {typeof badgeCount === 'number' && badgeCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-4 px-1 rounded-full bg-emerald-600 text-[9px] font-mono font-bold leading-none text-white flex items-center justify-center tabular-nums shadow-sm">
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
